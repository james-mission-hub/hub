(() => {
  'use strict';

  /**
   * 專案與指令狀態對應設定（繁體中文）
   */
  const PROJECT_STATUS_META = {
    live: {
      dotClass: 'status-dot--live',
      badgeClass: 'status-badge--live',
      label: '上線中'
    },
    pending: {
      dotClass: 'status-dot--pending',
      badgeClass: 'status-badge--pending',
      label: '待處理'
    },
    auto: {
      dotClass: 'status-dot--auto',
      badgeClass: 'status-badge--auto',
      label: '自動執行'
    },
    building: {
      dotClass: 'status-dot--pending',
      badgeClass: 'status-badge--pending',
      label: '建置中'
    },
    hidden: {
      dotClass: 'status-dot--pending',
      badgeClass: 'status-badge--pending',
      label: '已封存'
    }
  };

  const COMMAND_STATUS_META = {
    waiting: { badgeClass: 'status-badge--waiting', label: '等待中' },
    running: { badgeClass: 'status-badge--running', label: '執行中' },
    done: { badgeClass: 'status-badge--done', label: '完成' },
    confirm: { badgeClass: 'status-badge--confirm', label: '需要你確認' },
    error: { badgeClass: 'status-badge--error', label: '失敗' },
    cancelled: { badgeClass: 'status-badge--waiting', label: '已取消' }
  };

  const DONUT_PALETTE = [
    '#22d3ee',
    '#3b82f6',
    '#a78bfa',
    '#10b981',
    '#94a3b8'
  ];

  const SESSION_AUTH_KEY = 'pastor_command_hub_auth';

  const state = {
    data: null,
    error: null,
    mobileDrawerOpen: false,
    commandFilter: 'all',
    checkedTodos: new Set(),
    projectCommandNotice: null
  };

  /* =========================================================
   * 資料層：之後串接資料庫時，只需修改此函式
   * ========================================================= */
  const sb = window.supabase.createClient(window.HUB_CONFIG.supabaseUrl, window.HUB_CONFIG.supabaseKey);
  let session = null;

  async function loadData() {
    const since = new Date(Date.now() + 8 * 3600e3 - 31 * 86400e3).toISOString().slice(0, 10);
    const [p, l, u, sc, c] = await Promise.all([
      sb.from('hub_projects').select('*').order('sort').order('name'),
      sb.from('hub_log').select('*').order('t', { ascending: false }).limit(400),
      sb.from('hub_usage').select('*').gte('day', since),
      sb.from('hub_schedules').select('*').order('sort'),
      sb.from('hub_commands').select('*').order('created_at', { ascending: false }).limit(60)
    ]);
    const err = [p, l, u, sc, c].find((x) => x.error);
    if (err) throw new Error('資料讀取失敗：' + err.error.message);
    const logs = l.data || [];
    const projects = (p.data || []).map((x) => ({
      id: x.id, name: x.name, icon: x.icon, status: x.status, statusText: x.status_text, summary: x.summary,
      url: x.url || undefined, admin: x.admin || undefined, repo: x.repo || undefined, folder: x.folder || undefined,
      updated: x.updated_at, todos: x.todos || [],
      log: logs.filter((g) => g.project_id === x.id).map((g) => ({ t: g.t, text: g.text }))
    }));
    const rows = (u.data || []).map((r) => ({ ...r, day: String(r.day).slice(0, 10) }));
    const names = Object.fromEntries(projects.map((x) => [x.id, x.name]));
    const days7 = (src, field) => seriesOf(rows, src, field, 7).map(([d, v]) => [d.slice(5), v]);
    const byProj = {};
    rows.filter((r) => r.source === 'claude' && r.day >= taipeiDay(6)).forEach((r) => { byProj[r.project] = (byProj[r.project] || 0) + Number(r.tokens || 0); });
    return {
      projects,
      schedules: (sc.data || []).map((x) => ({ name: x.when_text ? x.name : x.name, when: x.when_text, last: x.last_run, ok: x.ok !== false })),
      usageRows: rows,
      usage: {
        claude: { unit: 'tokens', days: days7('claude', 'tokens'), byProject: Object.entries(byProj).sort((a, b) => b[1] - a[1]).map(([k, v]) => [names[k] || '其他／綜合', v]) },
        gemini: { unit: 'tokens', days: days7('gemini', 'tokens'), note: '講道分析轉逐字稿' },
        antigravity: { unit: '件', tasks: rows.filter((r) => r.source === 'antigravity').map((r) => ({ t: r.day + 'T12:00:00+08:00', title: `${names[r.project] || '其他'}：${r.tasks} 件`, minutes: r.minutes })) }
      },
      commands: (c.data || []).map((x) => ({ id: x.id, project: x.project_id || null, text: x.text, status: x.status, created: x.created_at, result: x.result || undefined }))
    };
  }

  async function addCommand(projectId, text) {
    const email = session?.user?.email || '';
    const { error } = await sb.from('hub_commands').insert({ project_id: projectId || '', text, created_by: email });
    if (error) throw error;
  }

  /* =========================================================
   * 共用工具函式
   * ========================================================= */
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTokens(num) {
    const value = Number(num) || 0;
    if (value === 0) return '0';
    if (value >= 1_000_000) {
      return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
    }
    if (value >= 1_000) {
      return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
    }
    return String(value);
  }

  function formatDateTime(isoString) {
    if (!isoString) return '—';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return escapeHtml(isoString);

    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Taipei',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(date);

    const map = {};
    for (const part of parts) {
      map[part.type] = part.value;
    }
    const hour = map.hour === '24' ? '00' : map.hour;
    return `${map.month}/${map.day} ${hour}:${map.minute}`;
  }

  function formatShortDate(mmdd) {
    return String(mmdd || '').replace('-', '/');
  }

  function getProjectStatusMeta(status) {
    return PROJECT_STATUS_META[status] || PROJECT_STATUS_META.pending;
  }

  function getCommandStatusMeta(status) {
    return COMMAND_STATUS_META[status] || COMMAND_STATUS_META.waiting;
  }

  function getPendingCommandCount(data) {
    if (!data || !Array.isArray(data.commands)) return 0;
    return data.commands.filter(
      (cmd) => cmd.status === 'waiting' || cmd.status === 'running' || cmd.status === 'confirm'
    ).length;
  }

  function getNextCommandId(commands) {
    const maxNum = (commands || []).reduce((max, cmd) => {
      const match = /^c(\d+)$/i.exec(cmd.id || '');
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
    return `c${maxNum + 1}`;
  }

  function createTaipeiIsoNow() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(now);

    const map = {};
    for (const part of parts) {
      map[part.type] = part.value;
    }
    const hour = map.hour === '24' ? '00' : map.hour;
    return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}:${map.second}+08:00`;
  }

  function isAuthenticated() {
    return !!session;
  }

  /* =========================================================
   * 路由解析與導覽
   * ========================================================= */
  function parseRoute() {
    const rawHash = window.location.hash.replace(/^#/, '').trim();
    if (!rawHash) {
      return isAuthenticated() ? { view: 'overview' } : { view: 'login' };
    }
    if (rawHash === 'login') return { view: 'login' };
    if (rawHash === 'overview') return { view: 'overview' };
    if (rawHash === 'usage') return { view: 'usage' };
    if (rawHash === 'commands') return { view: 'commands' };
    if (rawHash === 'new') return { view: 'new' };

    if (rawHash.startsWith('project/')) {
      const projectId = decodeURIComponent(rawHash.slice('project/'.length));
      return { view: 'project', projectId };
    }

    return { view: 'overview' };
  }

  function navigate(hash) {
    state.mobileDrawerOpen = false;
    if (window.location.hash === hash) {
      renderCurrentRoute();
    } else {
      window.location.hash = hash;
    }
  }

  /* =========================================================
   * 導覽圖示（內嵌 SVG）
   * ========================================================= */
  function navIconSvg(kind) {
    const icons = {
      crest: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><circle cx="12" cy="12" r="2.5"/></svg>`,
      overview: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/></svg>`,
      usage: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h16"/><path d="M7 16V10"/><path d="M12 16V5"/><path d="M17 16v-7"/></svg>`,
      commands: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><path d="m7 10 3 2-3 2"/><path d="M13 14h4"/></svg>`,
      projects: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/></svg>`
    };
    return icons[kind] || '';
  }

  /* =========================================================
   * 畫面 1：登入畫面
   * ========================================================= */
  function renderLogin() {
    return `
      <main class="login-page">
        <section class="glass-card hud-corner login-card" aria-labelledby="login-heading">
          <div class="login-emblem">${navIconSvg('crest')}</div>
          <h1 id="login-heading" class="login-title">專案指揮中心</h1>
          <p class="login-subtitle">私人 AI 專案總覽、排程監控與指令控制台</p>

          <form id="login-form" class="login-form" novalidate>
            <div class="field-group">
              <label class="field-label" for="login-email">電子郵件（Email）</label>
              <input
                id="login-email"
                class="hud-input"
                type="email"
                autocomplete="email"
                placeholder="請輸入您的 Email"
              >
            </div>

            <div class="field-group">
              <label class="field-label" for="login-password">密碼</label>
              <input
                id="login-password"
                class="hud-input"
                type="password"
                autocomplete="current-password"
                placeholder="請輸入密碼"
              >
            </div>

            <button type="submit" class="btn btn-primary">登入指揮中心</button>
          </form>

          <p class="login-hint" id="login-msg" role="status" aria-live="polite">使用 AI 助理網站同一組帳號密碼登入。</p>
        </section>
      </main>
    `;
  }

  /* =========================================================
   * 畫面 2：左側導覽列與手機底部分頁列
   * ========================================================= */
  function renderSidebar(data, route) {
    const pendingCmds = getPendingCommandCount(data);
    const projects = data.projects || [];

    const projectLinks = projects
      .map((proj) => {
        const meta = getProjectStatusMeta(proj.status);
        const isActive = route.view === 'project' && route.projectId === proj.id;
        return `
          <a
            href="#project/${encodeURIComponent(proj.id)}"
            class="nav-item ${isActive ? 'is-active' : ''}"
            title="${escapeHtml(proj.name)}（${escapeHtml(proj.statusText || meta.label)}）"
          >
            <span class="nav-item-icon" aria-hidden="true">${escapeHtml(proj.icon || '📁')}</span>
            <span class="nav-item-label">${escapeHtml(proj.name)}</span>
            <span class="status-dot ${meta.dotClass}" aria-label="${escapeHtml(meta.label)}"></span>
          </a>
        `;
      })
      .join('');

    return `
      <aside class="sidebar" aria-label="主導覽列">
        <div class="brand-box">
          <div class="brand-icon">${navIconSvg('crest')}</div>
          <div>
            <p class="brand-title">專案指揮中心</p>
            <div class="brand-status">
              <span class="status-dot status-dot--live" aria-hidden="true"></span>
              <span>系統連線中</span>
            </div>
          </div>
        </div>

        <nav class="nav-section" aria-label="核心功能">
          <p class="nav-section-title">核心功能</p>
          <div class="nav-list">
            <a href="#overview" class="nav-item ${route.view === 'overview' ? 'is-active' : ''}">
              <span class="nav-item-icon">${navIconSvg('overview')}</span>
              <span class="nav-item-label">總覽</span>
            </a>
            <a href="#usage" class="nav-item ${route.view === 'usage' ? 'is-active' : ''}">
              <span class="nav-item-icon">${navIconSvg('usage')}</span>
              <span class="nav-item-label">AI 用量</span>
            </a>
            <a href="#commands" class="nav-item ${route.view === 'commands' ? 'is-active' : ''}">
              <span class="nav-item-icon">${navIconSvg('commands')}</span>
              <span class="nav-item-label">指令匣</span>
              ${pendingCmds > 0 ? `<span class="nav-badge" aria-label="待處理指令數">${pendingCmds}</span>` : ''}
            </a>
          </div>
        </nav>

        <nav class="nav-section" aria-label="專案清單">
          <p class="nav-section-title">
            <span>所有專案</span>
            <span class="mono">${projects.length}</span>
          </p>
          <div class="nav-list">
            ${projectLinks}
            <a href="#new" class="nav-item nav-item--new ${route.view === 'new' ? 'is-active' : ''}">
              <span class="nav-item-icon" aria-hidden="true">＋</span>
              <span class="nav-item-label">開新專案</span>
            </a>
          </div>
        </nav>

        <div class="sidebar-footer">
          <div class="user-pill">
            <span>牧師控制台</span>
            <span class="mono">v1.0</span>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-action="logout">
            登出／鎖定畫面
          </button>
        </div>
      </aside>
    `;
  }

  function renderMobileNav(data, route) {
    const pendingCmds = getPendingCommandCount(data);
    const projects = data.projects || [];

    const drawerLinks = projects
      .map((proj) => {
        const meta = getProjectStatusMeta(proj.status);
        const isActive = route.view === 'project' && route.projectId === proj.id;
        return `
          <a
            href="#project/${encodeURIComponent(proj.id)}"
            class="nav-item ${isActive ? 'is-active' : ''}"
            data-action="close-drawer"
          >
            <span class="nav-item-icon" aria-hidden="true">${escapeHtml(proj.icon || '📁')}</span>
            <span class="nav-item-label">${escapeHtml(proj.name)}</span>
            <span class="status-badge ${meta.badgeClass}">
              <span class="status-dot ${meta.dotClass}" aria-hidden="true"></span>
              <span>${escapeHtml(meta.label)}</span>
            </span>
          </a>
        `;
      })
      .join('');

    return `
      <header class="mobile-topbar">
        <a href="#overview" class="mobile-brand">
          <span class="brand-icon">${navIconSvg('crest')}</span>
          <span class="mobile-brand-title">專案指揮中心</span>
        </a>
        <button type="button" class="btn btn-ghost btn-sm" data-action="logout">鎖定</button>
      </header>

      <div
        id="mobile-project-drawer"
        class="mobile-drawer-backdrop"
        ${state.mobileDrawerOpen ? '' : 'hidden'}
        data-action="drawer-backdrop"
      >
        <section class="glass-card mobile-drawer" aria-label="專案快速切換">
          <div class="mobile-drawer-header">
            <h2 class="mobile-drawer-title">選擇專案（${projects.length}）</h2>
            <button type="button" class="btn btn-ghost btn-sm" data-action="close-drawer">關閉</button>
          </div>
          <div class="mobile-project-list">
            <a href="#new" class="nav-item nav-item--new" data-action="close-drawer">
              <span class="nav-item-icon" aria-hidden="true">＋</span>
              <span class="nav-item-label">開新專案</span>
            </a>
            ${drawerLinks}
          </div>
        </section>
      </div>

      <nav class="mobile-bottom-nav" aria-label="手機版主導覽列">
        <a href="#overview" class="mobile-tab ${route.view === 'overview' ? 'is-active' : ''}">
          ${navIconSvg('overview')}
          <span>總覽</span>
        </a>
        <button
          type="button"
          class="mobile-tab ${route.view === 'project' || state.mobileDrawerOpen ? 'is-active' : ''}"
          data-action="toggle-drawer"
          aria-expanded="${state.mobileDrawerOpen ? 'true' : 'false'}"
          aria-controls="mobile-project-drawer"
        >
          ${navIconSvg('projects')}
          <span>專案</span>
        </button>
        <a href="#usage" class="mobile-tab ${route.view === 'usage' ? 'is-active' : ''}">
          ${navIconSvg('usage')}
          <span>AI 用量</span>
        </a>
        <a href="#commands" class="mobile-tab ${route.view === 'commands' ? 'is-active' : ''}">
          ${navIconSvg('commands')}
          <span>指令匣</span>
          ${pendingCmds > 0 ? `<span class="mobile-tab-badge">${pendingCmds}</span>` : ''}
        </a>
      </nav>
    `;
  }

  function renderAppShell(data, route, contentHtml) {
    return `
      <div class="app-shell">
        ${renderSidebar(data, route)}
        <div class="main-column">
          ${renderMobileNav(data, route)}
          <main class="main-workspace">
            <div class="view-container">
              ${contentHtml}
            </div>
          </main>
        </div>
      </div>
    `;
  }

  /* =========================================================
   * 畫面 3：總覽
   * ========================================================= */
  function renderOverview(data) {
    const projects = (data.projects || []).filter((p) => p.status !== 'hidden');
    const schedules = data.schedules || [];
    const liveCount = projects.filter((p) => p.status === 'live').length;
    const totalTodos = projects.reduce((sum, p) => sum + (p.todos ? p.todos.length : 0), 0);
    const pendingCmds = getPendingCommandCount(data);

    const claudeDays = data.usage?.claude?.days || [];
    const latestClaudeDay = claudeDays[claudeDays.length - 1] || ['—', 0];

    // AI 用量指針儀表板
    const rows = data.usageRows || [];
    const sumU = (src, field, days) => seriesOf(rows, src, field, days).reduce((s, d) => s + d[1], 0);
    const c14 = seriesOf(rows, 'claude', 'tokens', 14);
    const g14 = seriesOf(rows, 'gemini', 'tokens', 14);
    const a14 = seriesOf(rows, 'antigravity', 'tasks', 14);
    const c30 = seriesOf(rows, 'claude', 'tokens', 30);
    const g30 = seriesOf(rows, 'gemini', 'tokens', 30);
    const cToday = c14[13][1], gToday = g14[13][1];
    const a7 = sumU('antigravity', 'tasks', 7);
    const aMin7 = sumU('antigravity', 'minutes', 7);
    const fmtN = (v) => (v >= 10 ? formatTokens(v) : String(Math.round(v * 10) / 10));
    const fmtI = (v) => String(Math.round(v));
    const ovGauges = [
      { id: 'ogc', title: 'Claude', sub: '今日', value: cToday, max: niceMax(Math.max(...c30.map((d) => d[1]), cToday) * 1.05), unit: 'tokens', fmt: fmtN, c1: '#22d3ee', c2: '#38bdf8',
        foot: `近 7 天 ${formatTokens(sumU('claude', 'tokens', 7))}`, spark: sparkSvg(c14, '#22d3ee') },
      { id: 'ogg', title: 'Gemini', sub: '今日', value: gToday, max: niceMax(Math.max(...g30.map((d) => d[1]), gToday, 1000) * 1.05), unit: 'tokens', fmt: fmtN, c1: '#818cf8', c2: '#a78bfa',
        foot: `近 7 天 ${formatTokens(sumU('gemini', 'tokens', 7))}`, spark: sparkSvg(g14, '#a78bfa') },
      { id: 'oga', title: 'Antigravity', sub: '近 7 天', value: a7, max: niceMax(Math.max(5, a7 * 1.3)), unit: '件工作', fmt: fmtI, c1: '#10b981', c2: '#34d399',
        foot: `共 ${Math.round(aMin7)} 分鐘`, spark: sparkSvg(a14, '#34d399') }
    ];
    const ovGaugesHtml = ovGauges.map((g) => `
      <article class="glass-card hud-corner gauge-card">
        <div class="gauge-head"><span class="gauge-title">${g.title}</span><span class="gauge-sub">${g.sub}</span></div>
        ${gaugeSvg(g)}
        <div class="gauge-foot mono">${escapeHtml(g.foot)}</div>
        <div class="gauge-spark"><span>近 14 天</span>${g.spark}</div>
      </article>`).join('');

    const mergedLogs = projects
      .flatMap((proj) =>
        (proj.log || []).map((entry) => ({
          projectId: proj.id,
          projectName: proj.name,
          projectIcon: proj.icon || '📁',
          t: entry.t,
          text: entry.text
        }))
      )
      .sort((a, b) => new Date(b.t) - new Date(a.t));

    const projectCardsHtml = projects
      .map((proj) => {
        const meta = getProjectStatusMeta(proj.status);
        const todoCount = (proj.todos || []).length;
        return `
          <article class="glass-card glass-card--interactive project-card">
            <div class="project-card-top">
              <div class="project-identity">
                <div class="project-emoji" aria-hidden="true">${escapeHtml(proj.icon || '📁')}</div>
                <div>
                  <h3 class="project-name">
                    <a href="#project/${encodeURIComponent(proj.id)}" class="project-name-link">
                      ${escapeHtml(proj.name)}
                    </a>
                  </h3>
                  <span class="meta-time mono">更新：${formatDateTime(proj.updated)}</span>
                </div>
              </div>
              <span class="status-badge ${meta.badgeClass}">
                <span class="status-dot ${meta.dotClass}" aria-hidden="true"></span>
                <span>${escapeHtml(proj.statusText || meta.label)}</span>
              </span>
            </div>

            <p class="project-summary">${escapeHtml(proj.summary)}</p>

            <div class="project-meta-row">
              <span class="meta-time">
                ${todoCount > 0 ? `待辦 ${todoCount} 項` : '目前無待辦'}
              </span>
              <div class="project-actions">
                ${
                  proj.url
                    ? `<a href="${escapeHtml(proj.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">開啟網站 ↗</a>`
                    : ''
                }
                <a href="#project/${encodeURIComponent(proj.id)}" class="btn btn-primary btn-sm">查看詳情</a>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    const schedulesHtml = schedules
      .map(
        (sch) => `
          <div class="schedule-item">
            <div>
              <p class="schedule-name">${escapeHtml(sch.name)}</p>
              <div class="schedule-meta">排程：${escapeHtml(sch.when)}</div>
              <div class="schedule-meta mono">上次執行：${formatDateTime(sch.last)}</div>
            </div>
            <span class="status-badge ${sch.ok ? 'status-badge--live' : 'status-badge--error'}">
              <span class="status-dot ${sch.ok ? 'status-dot--live' : ''}" aria-hidden="true"></span>
              <span>${sch.ok ? '正常運作' : '需檢查'}</span>
            </span>
          </div>
        `
      )
      .join('');

    const feedHtml = mergedLogs
      .map(
        (item) => `
          <a href="#project/${encodeURIComponent(item.projectId)}" class="feed-item">
            <span class="feed-icon" aria-hidden="true">${escapeHtml(item.projectIcon)}</span>
            <div class="feed-body">
              <div class="feed-header">
                <span class="feed-project">${escapeHtml(item.projectName)}</span>
                <span class="meta-time mono">${formatDateTime(item.t)}</span>
              </div>
              <p class="feed-text">${escapeHtml(item.text)}</p>
            </div>
          </a>
        `
      )
      .join('');

    return `
      <header class="page-header">
        <div>
          <h1 class="page-title">指揮中心總覽</h1>
          <p class="page-subtitle">掌握所有 AI 開發專案進度、自動排程狀態與最新更新紀錄</p>
        </div>
        <div class="header-actions"><a href="#new" class="btn">＋ 開新專案</a><a href="#commands" class="btn btn-primary">前往指令匣</a></div>
      </header>

      <section class="kpi-grid" aria-label="關鍵數據指標">
        <article class="glass-card hud-corner kpi-card">
          <span class="kpi-label">專案總數</span>
          <span class="kpi-value display-num">${projects.length}</span>
          <span class="kpi-note">網站與自動排程任務</span>
        </article>

        <article class="glass-card hud-corner kpi-card">
          <span class="kpi-label">上線中</span>
          <span class="kpi-value kpi-value--green display-num">${liveCount}</span>
          <span class="kpi-note">目前可公開存取服務</span>
        </article>

        <article class="glass-card hud-corner kpi-card">
          <span class="kpi-label">待處理事項</span>
          <span class="kpi-value kpi-value--amber display-num">${totalTodos}</span>
          <span class="kpi-note">另有指令待處理 ${pendingCmds} 筆</span>
        </article>

        <article class="glass-card hud-corner kpi-card">
          <span class="kpi-label">今日 Claude 用量</span>
          <span class="kpi-value kpi-value--purple display-num">${formatTokens(latestClaudeDay[1])}</span>
          <span class="kpi-note mono">${formatShortDate(latestClaudeDay[0])} tokens</span>
        </article>
      </section>

      <section class="section-block" aria-labelledby="overview-ai-title">
        <div class="section-heading">
          <h2 id="overview-ai-title" class="section-title">AI 用量</h2>
          <a href="#usage" class="btn btn-sm">完整儀表板 →</a>
        </div>
        <div class="gauge-grid">
          ${ovGaugesHtml}
        </div>
      </section>

      <section class="section-block" aria-labelledby="overview-projects-title">
        <div class="section-heading">
          <h2 id="overview-projects-title" class="section-title">專案卡片牆</h2>
        </div>
        <div class="projects-grid">
          ${projectCardsHtml}
        </div>
      </section>

      <section class="overview-split">
        <article class="glass-card panel-card" aria-labelledby="overview-schedules-title">
          <div class="section-heading">
            <h2 id="overview-schedules-title" class="section-title">排程狀態列表</h2>
          </div>
          <div class="schedule-list">
            ${schedulesHtml}
          </div>
        </article>

        <article class="glass-card panel-card" aria-labelledby="overview-feed-title">
          <div class="section-heading">
            <h2 id="overview-feed-title" class="section-title">最近更新動態</h2>
          </div>
          <div class="feed-list">
            ${feedHtml}
          </div>
        </article>
      </section>
    `;
  }

  /* =========================================================
   * 畫面 4：專案頁
   * ========================================================= */
  function renderProject(data, projectId) {
    const project = (data.projects || []).find((p) => p.id === projectId);

    if (!project) {
      return `
        <section class="glass-card panel-card">
          <h1 class="page-title">找不到這個專案</h1>
          <p class="page-subtitle">指定的專案代號不存在，請回到總覽選擇其他專案。</p>
          <div style="margin-top: 18px;">
            <a href="#overview" class="btn btn-primary">回到總覽</a>
          </div>
        </section>
      `;
    }

    const meta = getProjectStatusMeta(project.status);
    const todos = project.todos || [];
    const logs = [...(project.log || [])].sort((a, b) => new Date(b.t) - new Date(a.t));

    const linksHtml = [
      project.url
        ? `<a href="${escapeHtml(project.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">前往網站 ↗</a>`
        : '',
      project.admin
        ? `<a href="${escapeHtml(project.admin)}" target="_blank" rel="noopener noreferrer" class="btn">開啟後台管理 ↗</a>`
        : '',
      project.repo
        ? `<a href="https://github.com/${escapeHtml(project.repo)}" target="_blank" rel="noopener noreferrer" class="btn">GitHub 程式碼庫 ↗</a>`
        : ''
    ]
      .filter(Boolean)
      .join('');

    const todosHtml =
      todos.length > 0
        ? `<ul class="todo-list">
            ${todos
              .map((todo, idx) => {
                const key = `${project.id}:${idx}`;
                const checked = state.checkedTodos.has(key);
                return `
                  <li class="todo-item ${checked ? 'is-checked' : ''}">
                    <input
                      type="checkbox"
                      class="todo-checkbox"
                      id="todo-${escapeHtml(project.id)}-${idx}"
                      data-todo-key="${escapeHtml(key)}"
                      ${checked ? 'checked' : ''}
                    >
                    <label for="todo-${escapeHtml(project.id)}-${idx}">${escapeHtml(todo)}</label>
                  </li>
                `;
              })
              .join('')}
          </ul>`
        : `<p class="empty-note">目前沒有待辦事項，運作狀態良好。</p>`;

    const timelineHtml =
      logs.length > 0
        ? `<div class="timeline">
            ${logs
              .map(
                (entry) => `
                  <article class="timeline-item">
                    <time class="timeline-time mono" datetime="${escapeHtml(entry.t)}">${formatDateTime(entry.t)}</time>
                    <p class="timeline-text">${escapeHtml(entry.text)}</p>
                  </article>
                `
              )
              .join('')}
          </div>`
        : `<p class="empty-note">尚無更新紀錄。</p>`;

    const noticeHtml =
      state.projectCommandNotice && state.projectCommandNotice.projectId === project.id
        ? `
          <div class="feedback-banner" role="status">
            <span>已將指令送入「指令匣」：${escapeHtml(state.projectCommandNotice.text)}</span>
            <a href="#commands" class="btn btn-sm">前往指令匣查看</a>
          </div>
        `
        : '';

    return `
      <div class="breadcrumb-row">
        <a href="#overview" class="btn btn-ghost btn-sm">← 回到總覽</a>
      </div>

      <section class="glass-card hud-corner project-hero">
        <div class="project-hero-top">
          <div class="project-hero-title-wrap">
            <div class="project-hero-icon" aria-hidden="true">${escapeHtml(project.icon || '📁')}</div>
            <div>
              <h1 class="page-title">${escapeHtml(project.name)}</h1>
              <span class="meta-time mono">最後更新：${formatDateTime(project.updated)}</span>
            </div>
          </div>

          <span class="status-badge ${meta.badgeClass}">
            <span class="status-dot ${meta.dotClass}" aria-hidden="true"></span>
            <span>${escapeHtml(project.statusText || meta.label)}</span>
          </span>
        </div>

        <p class="project-hero-summary">${escapeHtml(project.summary)}</p>

        <div class="project-tech-meta">
          ${
            project.folder
              ? `<span class="tech-pill">本機資料夾：<span class="mono">${escapeHtml(project.folder)}</span></span>`
              : ''
          }
          ${
            project.repo
              ? `<span class="tech-pill">程式碼庫：<span class="mono">${escapeHtml(project.repo)}</span></span>`
              : ''
          }
        </div>

        <div class="project-links-bar">
          ${
            linksHtml ||
            `<span class="meta-time">此專案為本機資料夾或自動排程任務，沒有對外網站連結。</span>`
          }
        </div>
      </section>

      <section class="project-detail-grid">
        <article class="glass-card panel-card" aria-labelledby="project-todos-title">
          <div class="section-heading">
            <h2 id="project-todos-title" class="section-title">待辦清單</h2>
            <span class="meta-time mono">${todos.length} 項</span>
          </div>
          ${todosHtml}
        </article>

        <article class="glass-card panel-card" aria-labelledby="project-log-title">
          <div class="section-heading">
            <h2 id="project-log-title" class="section-title">更新紀錄時間軸</h2>
            <span class="meta-time mono">${logs.length} 筆</span>
          </div>
          ${timelineHtml}
        </article>
      </section>

      <section class="glass-card hud-corner project-command-box" aria-labelledby="project-cmd-title">
        <div class="section-heading">
          <h2 id="project-cmd-title" class="section-title">對「${escapeHtml(project.name)}」下指令</h2>
        </div>
        <form id="project-command-form" class="inline-command-form" data-project-id="${escapeHtml(project.id)}">
          <label class="field-label" for="project-command-input" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);">
            輸入給此專案的指令
          </label>
          <input
            id="project-command-input"
            class="hud-input"
            type="text"
            placeholder="例如：幫我檢查一下首頁文字大小，或調整截止日期…"
            required
          >
          <button type="submit" class="btn btn-primary">送出指令</button>
        </form>
        ${noticeHtml}
      </section>
    `;
  }

  /* =========================================================
   * 純 SVG 圖表輔助函式（不使用任何圖表套件）
   * ========================================================= */
  function buildBarChartSvg({ days, gradientId, startColor, endColor, capColor, ariaLabel }) {
    const width = 560;
    const height = 240;
    const padLeft = 58;
    const padRight = 18;
    const padTop = 32;
    const padBottom = 38;
    const plotWidth = width - padLeft - padRight;
    const plotHeight = height - padTop - padBottom;

    const maxRaw = Math.max(...days.map((d) => Number(d[1]) || 0), 1);
    const niceCeiling = getNiceCeiling(maxRaw);
    const tickCount = 4;

    const gridLines = [];
    for (let i = 0; i <= tickCount; i += 1) {
      const ratio = i / tickCount;
      const y = padTop + plotHeight - ratio * plotHeight;
      const tickValue = niceCeiling * ratio;
      gridLines.push(`
        <line
          x1="${padLeft}" y1="${y.toFixed(1)}"
          x2="${width - padRight}" y2="${y.toFixed(1)}"
          stroke="rgba(148, 163, 184, 0.18)"
          stroke-dasharray="${i === 0 ? 'none' : '4 4'}"
        />
        <text
          x="${padLeft - 10}" y="${(y + 5).toFixed(1)}"
          text-anchor="end"
          fill="#94a3b8"
          class="svg-axis-label mono"
        >${formatTokens(tickValue)}</text>
      `);
    }

    const colWidth = plotWidth / Math.max(days.length, 1);
    const barWidth = Math.min(40, colWidth * 0.56);

    const bars = days
      .map(([dateStr, rawVal], index) => {
        const value = Number(rawVal) || 0;
        const barHeight = value === 0 ? 3 : Math.max(6, (value / niceCeiling) * plotHeight);
        const cx = padLeft + colWidth * index + colWidth / 2;
        const x = cx - barWidth / 2;
        const y = padTop + plotHeight - barHeight;
        const labelY = Math.max(16, y - 8);

        return `
          <g class="svg-bar-group">
            <title>${formatShortDate(dateStr)}：${formatTokens(value)} tokens</title>
            <rect
              x="${x.toFixed(1)}"
              y="${y.toFixed(1)}"
              width="${barWidth.toFixed(1)}"
              height="${barHeight.toFixed(1)}"
              rx="6"
              fill="url(#${gradientId})"
              opacity="${value === 0 ? '0.35' : '0.92'}"
            />
            ${
              value > 0
                ? `<rect
                    x="${x.toFixed(1)}"
                    y="${y.toFixed(1)}"
                    width="${barWidth.toFixed(1)}"
                    height="3"
                    rx="1.5"
                    fill="${capColor}"
                  />`
                : ''
            }
            <text
              x="${cx.toFixed(1)}"
              y="${labelY.toFixed(1)}"
              text-anchor="middle"
              fill="#e2e8f0"
              class="svg-value-label mono"
            >${formatTokens(value)}</text>
            <text
              x="${cx.toFixed(1)}"
              y="${height - 10}"
              text-anchor="middle"
              fill="#cbd5e1"
              class="svg-axis-label mono"
            >${formatShortDate(dateStr)}</text>
          </g>
        `;
      })
      .join('');

    return `
      <svg
        class="svg-chart"
        viewBox="0 0 ${width} ${height}"
        role="img"
        aria-label="${escapeHtml(ariaLabel)}"
      >
        <defs>
          <linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${startColor}" />
            <stop offset="100%" stop-color="${endColor}" stop-opacity="0.35" />
          </linearGradient>
        </defs>
        ${gridLines.join('')}
        ${bars}
      </svg>
    `;
  }

  function getNiceCeiling(value) {
    if (value <= 0) return 100;
    const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
    const normalized = value / magnitude;
    if (normalized <= 1) return 1 * magnitude;
    if (normalized <= 1.2) return 1.2 * magnitude;
    if (normalized <= 2) return 2 * magnitude;
    if (normalized <= 5) return 5 * magnitude;
    return 10 * magnitude;
  }

  function buildDonutSvg(byProject, total) {
    const size = 200;
    const cx = 100;
    const cy = 100;
    const radius = 72;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;

    const segments = byProject
      .map(([name, rawVal], idx) => {
        const value = Number(rawVal) || 0;
        const share = total > 0 ? value / total : 0;
        const dash = share * circumference;
        const color = DONUT_PALETTE[idx % DONUT_PALETTE.length];
        const seg = `
          <circle
            cx="${cx}"
            cy="${cy}"
            r="${radius}"
            fill="none"
            stroke="${color}"
            stroke-width="20"
            stroke-dasharray="${dash.toFixed(2)} ${(circumference - dash).toFixed(2)}"
            stroke-dashoffset="${(-offset).toFixed(2)}"
            transform="rotate(-90 ${cx} ${cy})"
          >
            <title>${escapeHtml(name)}：${formatTokens(value)}</title>
          </circle>
        `;
        offset += dash;
        return seg;
      })
      .join('');

    return `
      <svg class="donut-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="Claude 依專案用量分布圓環圖">
        <circle
          cx="${cx}"
          cy="${cy}"
          r="${radius}"
          fill="none"
          stroke="rgba(148, 163, 184, 0.14)"
          stroke-width="20"
        />
        ${segments}
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="#f1f5f9" font-family="Space Grotesk, sans-serif" font-size="24" font-weight="700">
          ${formatTokens(total)}
        </text>
        <text x="${cx}" y="${cy + 18}" text-anchor="middle" fill="#94a3b8" font-family="Noto Sans TC, sans-serif" font-size="13">
          7日合計
        </text>
      </svg>
    `;
  }

  /* =========================================================
   * 畫面 5：AI 用量
   * ========================================================= */
  /* ---------- AI 用量：儀表板（指針式） ---------- */
  function taipeiDay(offset = 0) {
    const d = new Date(Date.now() + 8 * 3600e3 - offset * 86400e3);
    return d.toISOString().slice(0, 10);
  }
  function niceMax(v) {
    if (!(v > 0)) return 10;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  function seriesOf(rows, source, field, days) {
    const out = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = taipeiDay(i);
      out.push([d, rows.filter((r) => r.source === source && r.day === d).reduce((s, r) => s + (Number(r[field]) || 0), 0)]);
    }
    return out;
  }
  function gaugeSvg({ value, max, label, unit, fmt, id, c1, c2 }) {
    const cx = 120, cy = 118, R = 88, a0 = 135, sweep = 270;
    const frac = Math.max(0, Math.min(1, max ? value / max : 0));
    const pt = (deg, r) => { const t = (deg * Math.PI) / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; };
    const arc = (from, to, r) => { const [x1, y1] = pt(from, r), [x2, y2] = pt(to, r); const large = to - from > 180 ? 1 : 0; return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`; };
    let ticks = '';
    for (let i = 0; i <= 20; i++) {
      const deg = a0 + (sweep * i) / 20, major = i % 5 === 0;
      const [x1, y1] = pt(deg, R - 16), [x2, y2] = pt(deg, R - (major ? 27 : 21));
      ticks += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="g-tick${major ? ' g-tick--major' : ''}"/>`;
      if (major) { const [lx, ly] = pt(deg, R - 40); ticks += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" class="g-tick-label">${escapeHtml(fmt((max * i) / 20))}</text>`; }
    }
    const needleDeg = a0 + sweep * frac;
    const [nx, ny] = pt(needleDeg, R - 30);
    const valueArc = frac > 0.002 ? `<path d="${arc(a0, a0 + sweep * frac, R)}" class="g-value" stroke="url(#${id}-grad)" filter="url(#${id}-glow)"/>` : '';
    return `
      <svg class="gauge-svg" viewBox="0 0 240 210" role="img" aria-label="${escapeHtml(label)}：${escapeHtml(fmt(value))} ${escapeHtml(unit)}（刻度上限 ${escapeHtml(fmt(max))}）">
        <defs>
          <linearGradient id="${id}-grad" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
          <filter id="${id}-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
        </defs>
        <path d="${arc(a0, a0 + sweep, R)}" class="g-track"/>
        <path d="${arc(a0 + sweep * 0.8, a0 + sweep, R + 9)}" class="g-redline"/>
        ${valueArc}
        ${ticks}
        <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" class="g-needle" style="color:${c2}"/>
        <circle cx="${cx}" cy="${cy}" r="9" class="g-hub"/><circle cx="${cx}" cy="${cy}" r="3.5" fill="${c2}"/>
        <text x="${cx}" y="${cy + 62}" class="g-value-text">${escapeHtml(fmt(value))}</text>
        <text x="${cx}" y="${cy + 80}" class="g-unit-text">${escapeHtml(unit)}</text>
      </svg>`;
  }
  function sparkSvg(series, color) {
    const w = 220, h = 44, max = Math.max(1, ...series.map((d) => d[1]));
    const pts = series.map((d, i) => [(i / Math.max(1, series.length - 1)) * (w - 8) + 4, h - 6 - (d[1] / max) * (h - 14)]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const area = `${line} L${pts[pts.length - 1][0].toFixed(1)} ${h} L${pts[0][0].toFixed(1)} ${h} Z`;
    const last = pts[pts.length - 1];
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${area}" fill="${color}" opacity=".12"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3" fill="${color}"/></svg>`;
  }
  function renderUsage(data) {
    const rows = data.usageRows || [];
    const names = Object.fromEntries((data.projects || []).map((p) => [p.id, p.name]));
    names.other = '其他／綜合';
    const sum = (src, field, days) => seriesOf(rows, src, field, days).reduce((s, d) => s + d[1], 0);
    const c14 = seriesOf(rows, 'claude', 'tokens', 14), g14 = seriesOf(rows, 'gemini', 'tokens', 14), a14 = seriesOf(rows, 'antigravity', 'tasks', 14);
    const c30 = seriesOf(rows, 'claude', 'tokens', 30), g30 = seriesOf(rows, 'gemini', 'tokens', 30);
    const cToday = c14[13][1], gToday = g14[13][1], a7 = sum('antigravity', 'tasks', 7), aMin7 = sum('antigravity', 'minutes', 7);
    const fmtN = (v) => (v >= 10 ? formatTokens(v) : String(Math.round(v * 10) / 10));
    const fmtI = (v) => String(Math.round(v));
    const gauges = [
      { id: 'gc', title: 'Claude', sub: '今日', value: cToday, max: niceMax(Math.max(...c30.map((d) => d[1]), cToday) * 1.05), unit: 'tokens', fmt: fmtN, c1: '#22d3ee', c2: '#38bdf8',
        foot: `近 7 天 ${formatTokens(sum('claude', 'tokens', 7))}｜近 30 天 ${formatTokens(sum('claude', 'tokens', 30))}`, spark: sparkSvg(c14, '#22d3ee') },
      { id: 'gg', title: 'Gemini', sub: '今日', value: gToday, max: niceMax(Math.max(...g30.map((d) => d[1]), gToday, 1000) * 1.05), unit: 'tokens', fmt: fmtN, c1: '#818cf8', c2: '#a78bfa',
        foot: `近 7 天 ${formatTokens(sum('gemini', 'tokens', 7))}｜講道分析轉逐字稿`, spark: sparkSvg(g14, '#a78bfa') },
      { id: 'ga', title: 'Antigravity', sub: '近 7 天', value: a7, max: niceMax(Math.max(5, a7 * 1.3)), unit: '件工作', fmt: fmtI, c1: '#10b981', c2: '#34d399',
        foot: `近 7 天共 ${Math.round(aMin7)} 分鐘｜外觀設計等`, spark: sparkSvg(a14, '#34d399') }
    ];
    const byProj = {};
    rows.filter((r) => r.source === 'claude' && r.day >= taipeiDay(6)).forEach((r) => { byProj[r.project] = (byProj[r.project] || 0) + (Number(r.tokens) || 0); });
    const projList = Object.entries(byProj).sort((a, b) => b[1] - a[1]);
    const pMax = Math.max(1, ...projList.map((p) => p[1]));
    const meters = projList.map(([pid, v], idx) => {
      const segs = 24, on = Math.max(v > 0 ? 1 : 0, Math.round((v / pMax) * segs));
      const color = DONUT_PALETTE[idx % DONUT_PALETTE.length];
      return `<div class="meter-row"><div class="meter-head"><span>${escapeHtml(names[pid] || pid)}</span><span class="mono">${formatTokens(v)}</span></div>
        <div class="meter-segs" aria-hidden="true">${Array.from({ length: segs }, (_, i) => `<i class="${i < on ? 'on' : ''}" style="${i < on ? `background:${color};box-shadow:0 0 8px ${color}` : ''}"></i>`).join('')}</div></div>`;
    }).join('') || '<p class="muted-text">近 7 天還沒有資料。</p>';
    const cache7 = rows.filter((r) => r.source === 'claude' && r.day >= taipeiDay(6)).reduce((s, r) => s + (Number(r.cache_tokens) || 0), 0);
    return `
      <header class="page-header">
        <div><h1 class="page-title">AI 用量儀表板</h1><p class="page-subtitle">即時掌握 Claude、Gemini、Antigravity 的工作量（每 30 分鐘更新）</p></div>
      </header>
      <section class="gauge-grid">
        ${gauges.map((g) => `
          <article class="glass-card hud-corner gauge-card">
            <div class="gauge-head"><span class="gauge-title">${g.title}</span><span class="gauge-sub">${g.sub}</span></div>
            ${gaugeSvg(g)}
            <div class="gauge-foot mono">${escapeHtml(g.foot)}</div>
            <div class="gauge-spark"><span>近 14 天</span>${g.spark}</div>
          </article>`).join('')}
      </section>
      <section class="glass-card hud-corner meter-card">
        <h2 class="section-title">Claude 近 7 天・各專案用量</h2>
        ${meters}
        <p class="muted-text small-note">說明：Claude 數字包含輸入、輸出與新寫入快取的 tokens；重複讀取的快取（近 7 天 ${formatTokens(cache7)}）較便宜，另計不列入。專案歸屬依對話內容自動判斷，僅供參考。</p>
      </section>
    `;
  }

  /* =========================================================
   * 畫面 6：指令匣
   * ========================================================= */
  function renderNewProject() {
    const icons = ['📁','🌐','📱','📊','🎓','⛪','🙏','🎙️','📝','🧭','🎨','🛠️'];
    const access = ['需登入（只有我）','需登入（我和同工）','公開給拿到網址的人','先不用上線，我自己看就好'];
    return `
      <header class="page-header"><div><h1 class="page-title">開新專案</h1>
        <p class="page-subtitle">寫下想做的東西，AI 會建立專案資料夾、加進指揮中心，然後開始動工。</p></div></header>
      <section class="glass-card hud-corner panel-card new-project-card">
        <form id="new-project-form" novalidate>
          <div class="field-group"><label class="field-label" for="np-name">專案名稱 *</label>
            <input id="np-name" class="hud-input" type="text" maxlength="40" placeholder="例如：小組長牧養紀錄 App"></div>
          <div class="field-group"><span class="field-label">圖示</span>
            <div class="icon-choices">${icons.map((i, n) => `<button type="button" class="icon-choice" aria-pressed="${n === 0}">${i}</button>`).join('')}</div>
            <input type="hidden" id="np-icon" value="📁"></div>
          <div class="field-group"><label class="field-label" for="np-goal">想做什麼？ *</label>
            <textarea id="np-goal" class="hud-input" rows="6" placeholder="越具體越好：要解決什麼問題、有哪些功能、手機還是電腦用、有沒有參考的網站或檔案（檔案可以之後在 Claude App 傳）。"></textarea></div>
          <div class="field-group"><label class="field-label" for="np-users">給誰用？</label>
            <input id="np-users" class="hud-input" type="text" placeholder="例如：自己、學生事工同工、小組長、家長"></div>
          <div class="field-group"><span class="field-label">網址與權限</span>
            <div class="radio-list">${access.map((a, n) => `<label class="radio-row"><input type="radio" name="np-access" value="${a}" ${n === 0 ? 'checked' : ''}> ${a}</label>`).join('')}</div></div>
          <p class="muted-text small-note">送出後約 2 分鐘內開始。AI 會先建好資料夾並把專案加到左邊清單；第一次把網站公開上線前，會先停下來請你確認。</p>
          <p id="np-msg" class="form-msg" role="status" aria-live="polite"></p>
          <button type="submit" class="btn btn-primary">建立新專案</button>
        </form>
      </section>`;
  }

  function renderCommands(data) {
    const projects = data.projects || [];
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const allCommands = [...(data.commands || [])].sort(
      (a, b) => new Date(b.created) - new Date(a.created)
    );

    const filtered = allCommands.filter((cmd) => {
      if (state.commandFilter === 'pending') {
        return cmd.status === 'waiting' || cmd.status === 'running' || cmd.status === 'confirm';
      }
      if (state.commandFilter === 'done') {
        return cmd.status === 'done' || cmd.status === 'error';
      }
      return true;
    });

    const projectOptions = projects
      .map(
        (p) =>
          `<option value="${escapeHtml(p.id)}">${escapeHtml(p.icon || '📁')} ${escapeHtml(p.name)}</option>`
      )
      .join('');

    const commandsHtml =
      filtered.length > 0
        ? filtered
            .map((cmd) => {
              const proj = cmd.project ? projectMap.get(cmd.project) : null;
              const statusMeta = getCommandStatusMeta(cmd.status);
              const showResult =
                cmd.result &&
                (cmd.status === 'done' || cmd.status === 'confirm' || cmd.status === 'error');
              const resultVariant =
                cmd.status === 'confirm'
                  ? 'command-result--confirm'
                  : cmd.status === 'error'
                  ? 'command-result--error'
                  : '';
              const resultHeading =
                cmd.status === 'confirm'
                  ? '需要您確認'
                  : cmd.status === 'error'
                  ? '執行異常訊息'
                  : '執行結果';

              return `
                <article class="glass-card command-card">
                  <div class="command-card-top">
                    <span class="command-project-tag">
                      ${
                        proj
                          ? `<span aria-hidden="true">${escapeHtml(proj.icon || '📁')}</span><span>${escapeHtml(proj.name)}</span>`
                          : `<span aria-hidden="true">🌐</span><span>全域／未指定專案</span>`
                      }
                    </span>

                    <span class="status-badge ${statusMeta.badgeClass}">
                      <span>${escapeHtml(statusMeta.label)}</span>
                    </span>
                  </div>

                  <p class="command-text">${escapeHtml(cmd.text)}</p>

                  ${
                    showResult
                      ? `
                        <div class="command-result ${resultVariant}">
                          <span class="command-result-label">${resultHeading}</span>
                          <span>${escapeHtml(cmd.result)}</span>
                          ${cmd.status === 'confirm' ? `<div class="confirm-actions"><button type="button" class="btn btn-primary btn-sm" data-action="confirm-cmd" data-id="${escapeHtml(cmd.id)}">確認，繼續做</button><span class="muted-text">按下後會送出一筆「同意」指令接著執行</span></div>` : ''}
                        </div>
                      `
                      : ''
                  }

                  <div class="command-meta">
                    <span class="mono">建立時間：${formatDateTime(cmd.created)}</span>
                    <span class="mono">編號：${escapeHtml(cmd.id)}</span>
                  </div>
                </article>
              `;
            })
            .join('')
        : `<p class="empty-note">此篩選分類目前沒有指令紀錄。</p>`;

    return `
      <header class="page-header">
        <div>
          <h1 class="page-title">指令匣</h1>
          <p class="page-subtitle">隨時寫下修改需求交給 AI 處理，並追蹤確認與執行狀態</p>
        </div>
      </header>

      <section class="glass-card hud-corner command-composer" aria-labelledby="composer-title">
        <h2 id="composer-title" class="section-title">新增指令給 AI</h2>
        <form id="command-composer-form">
          <div class="composer-grid">
            <div class="field-group">
              <label class="field-label" for="command-project-select">指定專案（可選）</label>
              <select id="command-project-select" class="hud-select">
                <option value="">🌐 全域／不指定專案</option>
                ${projectOptions}
              </select>
            </div>

            <div class="field-group">
              <label class="field-label" for="command-text-input">指令內容</label>
              <textarea
                id="command-text-input"
                class="hud-textarea"
                placeholder="例如：幫我把「同工年度評比」的說明文字改得更親切一點…"
                required
              ></textarea>
            </div>
          </div>

          <div class="composer-actions">
            <span class="meta-time">送出後約 2 分鐘內開始執行，完成會推播到你的 iPhone；刪除、付款、寄信、第一次發布等會先停下來等你確認。</span>
            <button type="submit" class="btn btn-primary">送出指令</button>
          </div>
        </form>
      </section>

      <section class="section-block" aria-labelledby="command-list-title">
        <div class="section-heading" style="flex-wrap: wrap;">
          <h2 id="command-list-title" class="section-title">指令列表（${filtered.length}）</h2>
          <div class="filter-pills" role="group" aria-label="篩選指令狀態">
            <button
              type="button"
              class="filter-pill ${state.commandFilter === 'all' ? 'is-active' : ''}"
              data-action="filter-commands"
              data-filter="all"
            >全部</button>
            <button
              type="button"
              class="filter-pill ${state.commandFilter === 'pending' ? 'is-active' : ''}"
              data-action="filter-commands"
              data-filter="pending"
            >等待／需確認</button>
            <button
              type="button"
              class="filter-pill ${state.commandFilter === 'done' ? 'is-active' : ''}"
              data-action="filter-commands"
              data-filter="done"
            >已完成／失敗</button>
          </div>
        </div>

        <div class="command-list">
          ${commandsHtml}
        </div>
      </section>
    `;
  }

  /* =========================================================
   * 畫面組合與事件綁定
   * ========================================================= */
  function renderCurrentRoute() {
    const root = document.getElementById('app');
    if (!root) return;

    if (state.error) {
      root.innerHTML = `
        <main class="error-state">
          <section class="glass-card panel-card" style="max-width:460px;">
            <h1 class="page-title">資料讀取失敗</h1>
            <p class="page-subtitle">${escapeHtml(state.error)}</p>
            <button type="button" class="btn btn-primary" data-action="reload" style="margin-top:16px;">重新載入</button>
          </section>
        </main>
      `;
      bindEvents();
      return;
    }

    const route = parseRoute();

    if (!session || route.view === 'login') {
      root.innerHTML = renderLogin();
      bindEvents();
      return;
    }

    if (!state.data) return;

    let screenHtml = '';
    if (route.view === 'overview') {
      screenHtml = renderOverview(state.data);
    } else if (route.view === 'project') {
      screenHtml = renderProject(state.data, route.projectId);
    } else if (route.view === 'usage') {
      screenHtml = renderUsage(state.data);
    } else if (route.view === 'commands') {
      screenHtml = renderCommands(state.data);
    } else if (route.view === 'new') {
      screenHtml = renderNewProject();
    } else {
      screenHtml = renderOverview(state.data);
    }

    root.innerHTML = renderAppShell(state.data, route, screenHtml);
    bindEvents();
  }

  function bindEvents() {
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const btn = loginForm.querySelector('button[type=submit]'), msg = document.getElementById('login-msg');
        const email = document.getElementById('login-email').value.trim(), password = document.getElementById('login-password').value;
        if (!email || !password) { msg.textContent = '請輸入 Email 和密碼'; return; }
        btn.disabled = true; btn.textContent = '登入中…';
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        btn.disabled = false; btn.textContent = '登入指揮中心';
        if (error) { msg.textContent = '登入失敗：Email 或密碼不對。'; return; }
        session = data.session;
        await init();
        navigate('#overview');
      });
    }

    const projectCmdForm = document.getElementById('project-command-form');
    if (projectCmdForm) {
      projectCmdForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const input = document.getElementById('project-command-input');
        const text = input ? input.value.trim() : '';
        const projectId = projectCmdForm.getAttribute('data-project-id');
        if (!text || !projectId) return;

        const btn = projectCmdForm.querySelector('button[type=submit]');
        if (btn) { btn.disabled = true; btn.textContent = '送出中…'; }
        addCommand(projectId, text).then(async () => {
          state.projectCommandNotice = { projectId, text };
          await refresh();
        }).catch((e) => { alert('送出失敗：' + (e.message || e)); if (btn) { btn.disabled = false; btn.textContent = '送出指令'; } });
      });
    }

    const newForm = document.getElementById('new-project-form');
    if (newForm) {
      document.querySelectorAll('.icon-choice').forEach((b) => b.addEventListener('click', () => {
        document.querySelectorAll('.icon-choice').forEach((x) => x.setAttribute('aria-pressed', 'false'));
        b.setAttribute('aria-pressed', 'true'); document.getElementById('np-icon').value = b.textContent.trim();
      }));
      newForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const v = (id) => (document.getElementById(id)?.value || '').trim();
        const name = v('np-name'), goal = v('np-goal'), users = v('np-users'), icon = v('np-icon') || '📁';
        const access = newForm.querySelector('input[name=np-access]:checked')?.value || '需登入（只有我）';
        const msg = document.getElementById('np-msg');
        if (!name || !goal) { msg.textContent = '請填「專案名稱」和「想做什麼」。'; return; }
        const btn = newForm.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = '送出中…';
        const text = `【新專案】\n名稱：${name}\n圖示：${icon}\n想做什麼：${goal}\n給誰用：${users || '（未填）'}\n網址與權限：${access}`;
        try {
          await addCommand('', text);
          await refresh();
          navigate('#commands');
        } catch (e) {
          msg.textContent = '送出失敗：' + (e.message || e); btn.disabled = false; btn.textContent = '建立新專案';
        }
      });
    }

    const composerForm = document.getElementById('command-composer-form');
    if (composerForm) {
      composerForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const select = document.getElementById('command-project-select');
        const input = document.getElementById('command-text-input');
        const text = input ? input.value.trim() : '';
        if (!text) return;

        const btn = composerForm.querySelector('button[type=submit]');
        if (btn) { btn.disabled = true; btn.textContent = '送出中…'; }
        addCommand(select && select.value ? select.value : '', text).then(async () => {
          state.commandFilter = 'all';
          await refresh();
        }).catch((e) => { alert('送出失敗：' + (e.message || e)); if (btn) { btn.disabled = false; btn.textContent = '送出指令'; } });
      });
    }

    document.querySelectorAll('.todo-checkbox').forEach((checkbox) => {
      checkbox.addEventListener('change', () => {
        const key = checkbox.getAttribute('data-todo-key');
        if (!key) return;
        if (checkbox.checked) {
          state.checkedTodos.add(key);
        } else {
          state.checkedTodos.delete(key);
        }
        const item = checkbox.closest('.todo-item');
        if (item) {
          item.classList.toggle('is-checked', checkbox.checked);
        }
      });
    });

    document.querySelectorAll('[data-action]').forEach((el) => {
      el.addEventListener('click', (event) => {
        const action = el.getAttribute('data-action');
        if (action === 'logout') {
          sb.auth.signOut().finally(() => { session = null; state.data = null; navigate('#login'); });
        } else if (action === 'toggle-drawer') {
          state.mobileDrawerOpen = !state.mobileDrawerOpen;
          renderCurrentRoute();
        } else if (action === 'close-drawer') {
          state.mobileDrawerOpen = false;
          const drawer = document.getElementById('mobile-project-drawer');
          if (drawer) drawer.setAttribute('hidden', '');
        } else if (action === 'drawer-backdrop') {
          if (event.target === el) {
            state.mobileDrawerOpen = false;
            renderCurrentRoute();
          }
        } else if (action === 'filter-commands') {
          state.commandFilter = el.getAttribute('data-filter') || 'all';
          renderCurrentRoute();
        } else if (action === 'confirm-cmd') {
          const c = (state.data?.commands || []).find((x) => x.id === el.getAttribute('data-id'));
          if (!c) return;
          if (!confirm('確定同意 AI 執行這一步嗎？')) return;
          el.disabled = true; el.textContent = '送出中…';
          addCommand(c.project || '', `【確認】我同意上一筆需要確認的動作，請繼續執行。\n原本的指令：${c.text}\n你當時的回報：${(c.result || '').slice(0, 1500)}`)
            .then(() => refresh()).catch((e) => { alert('送出失敗：' + (e.message || e)); el.disabled = false; el.textContent = '確認，繼續做'; });
        } else if (action === 'reload') {
          init();
        }
      });
    });
  }

  /* =========================================================
   * 啟動程式
   * ========================================================= */
  async function init() {
    state.error = null;
    if (!session) { const r = await sb.auth.getSession(); session = r.data.session; }
    if (session) {
      try {
        state.data = await loadData();
      } catch (err) {
        state.error = err instanceof Error ? err.message : '未知錯誤';
      }
    }
    renderCurrentRoute();
  }

  // 重新讀資料；使用者正在輸入時不重畫，避免打字被清掉
  async function refresh(force = true) {
    if (!session) return;
    const ae = document.activeElement;
    if (!force && ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName) && ae.value) return;
    try { state.data = await loadData(); state.error = null; } catch (e) { return; }
    const y = window.scrollY; renderCurrentRoute(); window.scrollTo(0, y);
  }
  // 有等待中／執行中的指令時每 20 秒更新，其餘每 2 分鐘
  setInterval(() => {
    if (!session || document.hidden) return;
    const busy = (state.data?.commands || []).some((c) => c.status === 'waiting' || c.status === 'running');
    const now = Date.now();
    if (busy || !refresh.last || now - refresh.last > 120000) { refresh.last = now; refresh(false); }
  }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(false); });

  window.addEventListener('hashchange', () => {
    state.mobileDrawerOpen = false;
    state.projectCommandNotice = null;
    renderCurrentRoute();
    window.scrollTo({ top: 0, behavior: 'auto' });
  });

  window.addEventListener('DOMContentLoaded', init);
})();
