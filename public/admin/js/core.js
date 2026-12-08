const state = {
  workerUrl: localStorage.getItem('hydra_worker_url') || window.location.origin,
  token: localStorage.getItem('hydra_admin_token') || '',
  tgInitData: (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) || '',
  auth: { userId: 1000000, role: 'SUPERADMIN', isSuperAdmin: true, authMethod: 'master_token' },
  activeTab: 'overview',
  overview: { activeSubscriptions: 0, activeChannels: 0, backfillRules: 0, liveRules: 0, errorRules: 0, adsSentToday: 0 },
  rejectionBreakdown: [],
  rules: [],
  channels: [],
  users: [],
  plans: [],
  logs: [],
  leads: [],
  erroredRules: []
};

if (window.Telegram && window.Telegram.WebApp) {
  try {
    window.Telegram.WebApp.ready();
    window.Telegram.WebApp.expand();
  } catch (_) {}
}

function hasCredentials() {
  return Boolean(state.token || state.tgInitData);
}

function escapeHtml(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeExternalUrl(url) {
  const s = String(url || '').trim();
  return /^https?:\/\//i.test(s) ? escapeHtml(s) : '#';
}

function notify(msg) {
  const el = document.getElementById('toast-region');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => { el.style.display = 'none'; }, 4000);
}

function initTheme() {
  const saved = localStorage.getItem('hydra_theme') ||
    (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  setTheme(saved);
}

function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('hydra_theme', theme);
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.textContent = theme === 'dark' ? '☀️' : '🌙';
    btn.title = theme === 'dark' ? 'تغییر به حالت روشن' : 'تغییر به حالت تاریک';
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  setTheme(current === 'dark' ? 'light' : 'dark');
}

function openAuthDialog() {
  document.getElementById('cfg-worker-url').value = state.workerUrl;
  document.getElementById('cfg-admin-token').value = state.token;
  document.getElementById('auth-dialog').showModal();
}

async function saveAuthConfig() {
  state.workerUrl = document.getElementById('cfg-worker-url').value.replace(/\/$/, '');
  state.token = document.getElementById('cfg-admin-token').value.trim();
  localStorage.setItem('hydra_worker_url', state.workerUrl);
  if (state.token) localStorage.setItem('hydra_admin_token', state.token);
  else localStorage.removeItem('hydra_admin_token');
  document.getElementById('auth-dialog').close();
  await fetchCurrentTabData();
  notify('تنظیمات اتصال سرور و توکن ذخیره شد.');
}

async function apiCall(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(state.token ? { 'Authorization': 'Bearer ' + state.token } : {}),
    ...(state.tgInitData ? { 'X-Telegram-Init-Data': state.tgInitData } : {}),
    ...(options.headers || {})
  };
  const res = await fetch(state.workerUrl + path, { ...options, headers });
  if (!res.ok) {
    let errText = 'HTTP ' + res.status;
    try {
      const errJson = await res.json();
      if (errJson.error) errText = errJson.error;
    } catch (_) {}
    if (res.status === 401 && !state.tgInitData) {
      openAuthDialog();
    }
    throw new Error(errText);
  }
  return res.json();
}

function applyRoleVisibility() {
  const isSuper = state.auth?.isSuperAdmin !== false;
  const subTab = document.getElementById('tab-subscriptions');
  const logsTab = document.getElementById('tab-logs');
  if (subTab) subTab.style.display = isSuper ? '' : 'none';
  if (logsTab) logsTab.style.display = isSuper ? '' : 'none';
}

async function triggerCronTick() {
  try {
    notify('در حال ارسال درخواست اجرای Cron Tick...');
    await apiCall('/api/internal/cron-tick', { method: 'POST' });
    notify('✅ اجرای کرون با موفقیت آغاز شد.');
    setTimeout(fetchCurrentTabData, 2500);
  } catch (e) {
    notify('خطا در اجرای کرون: ' + e.message);
  }
}

function switchTab(tabId) {
  if (window.HydraOverviewCleanup) window.HydraOverviewCleanup();
  state.activeTab = tabId;
  document.querySelectorAll('nav[role="tablist"] button').forEach(b => {
    b.setAttribute('aria-selected', b.id === 'tab-' + tabId ? 'true' : 'false');
  });
  fetchCurrentTabData();
}

async function fetchCurrentTabData() {
  const badge = document.getElementById('api-connection-badge');
  if (!hasCredentials()) {
    badge.textContent = 'نیازمند ورود توکن ادمین';
    badge.className = 'badge badge-warn';
    renderActiveTab();
    openAuthDialog();
    return;
  }

  try {
    if (state.activeTab === 'overview') {
      const data = await apiCall('/api/admin/overview');
      if (data.auth) state.auth = data.auth;
      state.overview = data.overview || state.overview;
      state.rules = data.rules || [];
      state.rejectionBreakdown = data.rejectionBreakdown || [];
      applyRoleVisibility();
    } else if (state.activeTab === 'rules') {
      const [rulesData, chData] = await Promise.all([
        apiCall('/api/admin/rules'),
        apiCall('/api/admin/channels')
      ]);
      state.rules = rulesData.rules || [];
      state.channels = chData.channels || [];
    } else if (state.activeTab === 'channels') {
      const data = await apiCall('/api/admin/channels');
      state.channels = data.channels || [];
    } else if (state.activeTab === 'subscriptions') {
      const data = await apiCall('/api/admin/subscriptions');
      state.users = data.users || [];
      state.plans = data.plans || [];
    } else if (state.activeTab === 'simulator') {
      if (state.rules.length === 0) {
        const data = await apiCall('/api/admin/rules');
        state.rules = data.rules || [];
      }
    } else if (state.activeTab === 'logs') {
      const data = await apiCall('/api/admin/logs');
      state.logs = data.logs || [];
      state.erroredRules = data.erroredRules || [];
      state.leads = data.leads || [];
    }
    badge.textContent = state.auth?.authMethod === 'telegram_webapp'
      ? 'متصل از طریق مینی‌اپ تلگرام (' + escapeHtml(state.auth.role) + ')'
      : 'متصل به سرور و دیتابیس D1';
    badge.className = 'badge badge-live';
  } catch (err) {
    badge.textContent = 'خطا در ارتباط: ' + err.message;
    badge.className = 'badge badge-danger';
  }
  renderActiveTab();
}

function renderActiveTab() {
  const container = document.getElementById('main-content');
  if (state.activeTab === 'overview') renderOverviewTab(container);
  else if (state.activeTab === 'rules') renderRulesTab(container);
  else if (state.activeTab === 'channels') renderChannelsTab(container);
  else if (state.activeTab === 'subscriptions') renderSubscriptionsTab(container);
  else if (state.activeTab === 'simulator') renderSimulatorTab(container);
  else if (state.activeTab === 'logs') renderLogsTab(container);
}
