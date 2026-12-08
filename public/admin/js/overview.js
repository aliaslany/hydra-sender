let activityState = {
  offset: 0,
  limit: 20,
  total: 0,
  hasMore: true,
  isLoading: false,
  filter: 'ALL',
  latestDiscovered: 0,
  items: []
};
let activityObserver = null;
let livePollTimer = null;

window.HydraOverviewCleanup = function () {
  if (livePollTimer) {
    clearInterval(livePollTimer);
    livePollTimer = null;
  }
  if (activityObserver) {
    activityObserver.disconnect();
    activityObserver = null;
  }
};

function renderActivityRow(item, isNew = false) {
  const postToken = String(item.post_token || '');
  const isSheypoor = postToken.startsWith('sp_');
  const cleanId = postToken.replace(/^sp_/, '');
  const directUrl = isSheypoor
    ? 'https://www.sheypoor.com/v/' + encodeURIComponent(cleanId)
    : 'https://divar.ir/v/' + encodeURIComponent(postToken);
  const sourceBadge = isSheypoor
    ? '<span class="badge badge-sheypoor">🔵 شیپور</span>'
    : '<span class="badge badge-divar">🟢 دیوار</span>';

  let statusBadge = '';
  if (item.status === 'SENT') statusBadge = '<span class="badge badge-live">🟢 ارسال‌شده</span>';
  else if (item.status === 'QUEUED') statusBadge = '<span class="badge badge-backfill">🟡 در صف ارسال</span>';
  else if (item.status === 'SKIPPED') statusBadge = '<span class="badge badge-muted">⚪ رد شده</span>';
  else statusBadge = '<span class="badge badge-danger">🔴 ناموفق</span>';

  const priceDropBadge = Number(item.price_drop_pct) >= 5
    ? ' <span class="badge badge-live">📉 -' + Number(item.price_drop_pct) + '٪ کاهش قیمت</span>'
    : '';

  const errHtml = item.last_error_msg
    ? '<div class="error-subtext" style="' + (item.status === 'SKIPPED' ? 'color:var(--text-muted);' : '') + '">' + escapeHtml(item.last_error_msg) + '</div>'
    : '';
  const retryBtn = item.status === 'FAILED'
    ? ' <button class="btn btn-outline btn-sm" style="margin-top:4px;" onclick="retrySingleFailed(\'' + escapeHtml(item.rule_id) + '\', \'' + escapeHtml(postToken) + '\')">🔄 تلاش مجدد</button>'
    : '';

  const score = Number(item.match_score) || 0;
  const scoreBadge = score >= 80
    ? '<span class="badge badge-live">' + score + '٪</span>'
    : (score >= 65 ? '<span class="badge badge-warn">' + score + '٪</span>' : '<span class="badge badge-danger">' + score + '٪</span>');

  const timeSec = item.sent_at || item.discovered_at || 0;
  const timeStr = timeSec > 0
    ? new Date(timeSec * 1000).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '-';

  const newClass = isNew ? ' class="activity-row-new"' : '';

  return '<tr' + newClass + ' data-status="' + escapeHtml(item.status) + '">' +
    '<td>' + sourceBadge + '</td>' +
    '<td><a href="' + directUrl + '" target="_blank" rel="noopener noreferrer" style="color:var(--primary); text-decoration:underline; font-weight:600;"><code>' + escapeHtml(postToken) + '</code> ↗</a></td>' +
    '<td>' + escapeHtml(item.rule_name || '-') + '</td>' +
    '<td><code>' + escapeHtml(item.chat_id || '-') + '</code></td>' +
    '<td>' + scoreBadge + '</td>' +
    '<td>' + escapeHtml(timeStr) + '</td>' +
    '<td>' + statusBadge + priceDropBadge + errHtml + retryBtn + '</td>' +
  '</tr>';
}

function renderActivitiesTable() {
  const tbody = document.getElementById('activity-table-body');
  if (!tbody) return;
  if (activityState.items.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-state">هیچ فعالیتی با وضعیت انتخاب‌شده ثبت نشده است.</td></tr>';
  } else {
    tbody.innerHTML = activityState.items.map(item => renderActivityRow(item)).join('');
  }
}

function setActivityFilter(filterName) {
  activityState.filter = filterName;
  document.querySelectorAll('.filter-chip').forEach(c => {
    c.classList.toggle('active', c.id === 'chip-' + filterName);
  });
  reloadActivities();
}

async function loadMoreActivities(isInitial = false) {
  if (activityState.isLoading || (!activityState.hasMore && !isInitial)) return;
  if (!hasCredentials()) return;
  activityState.isLoading = true;
  const sentinel = document.getElementById('activity-sentinel');
  if (sentinel) sentinel.innerHTML = '<span class="live-pulse-dot" style="margin-left:6px;"></span> در حال بارگذاری فعالیت‌های بیشتر...';

  try {
    const statusParam = activityState.filter !== 'ALL' ? '&status=' + encodeURIComponent(activityState.filter) : '';
    const data = await apiCall('/api/admin/activities?offset=' + activityState.offset + '&limit=' + activityState.limit + statusParam);
    const newItems = data.activities || [];
    activityState.total = data.total || 0;
    activityState.hasMore = data.hasMore === true;
    activityState.offset += newItems.length;

    for (const item of newItems) {
      if (!activityState.items.some(x => x.rule_id === item.rule_id && x.post_token === item.post_token)) {
        activityState.items.push(item);
        if (item.discovered_at > activityState.latestDiscovered) {
          activityState.latestDiscovered = item.discovered_at;
        }
      }
    }

    renderActivitiesTable();

    const counter = document.getElementById('activity-total-counter');
    if (counter) counter.textContent = activityState.items.length + ' از ' + activityState.total + ' فعالیت';

    if (sentinel) {
      sentinel.textContent = activityState.hasMore
        ? '⬇️ برای مشاهده موارد بیشتر اسکرول کنید'
        : '✅ تمامی فعالیت‌ها بارگذاری شدند (پایان لیست)';
    }
  } catch (err) {
    if (sentinel) sentinel.textContent = 'خطا در بارگذاری فعالیت‌ها: ' + err.message;
  } finally {
    activityState.isLoading = false;
  }
}

async function pollNewActivities() {
  if (state.activeTab !== 'overview' || activityState.isLoading || !hasCredentials()) return;
  if (activityState.latestDiscovered <= 0) return;

  try {
    const statusParam = activityState.filter !== 'ALL' ? '&status=' + encodeURIComponent(activityState.filter) : '';
    const data = await apiCall('/api/admin/activities?since=' + activityState.latestDiscovered + statusParam);
    const fresh = data.activities || [];
    if (fresh.length > 0) {
      let added = 0;
      const tbody = document.getElementById('activity-table-body');
      for (const item of fresh.reverse()) {
        if (!activityState.items.some(x => x.rule_id === item.rule_id && x.post_token === item.post_token)) {
          activityState.items.unshift(item);
          if (item.discovered_at > activityState.latestDiscovered) {
            activityState.latestDiscovered = item.discovered_at;
          }
          if (tbody) {
            if (activityState.items.length === 1) tbody.innerHTML = '';
            const tempBody = document.createElement('tbody');
            tempBody.innerHTML = renderActivityRow(item, true);
            if (tbody.firstChild) tbody.insertBefore(tempBody.firstChild, tbody.firstChild);
            else tbody.appendChild(tempBody.firstChild);
          }
          added++;
        }
      }
      if (added > 0) {
        activityState.total += added;
        const counter = document.getElementById('activity-total-counter');
        if (counter) counter.textContent = activityState.items.length + ' از ' + activityState.total + ' فعالیت';
      }
    }
  } catch (_) {}
}

function reloadActivities() {
  activityState.offset = 0;
  activityState.total = 0;
  activityState.hasMore = true;
  activityState.items = [];
  activityState.latestDiscovered = 0;
  loadMoreActivities(true);
}

async function retrySingleFailed(ruleId, postToken) {
  try {
    await apiCall('/api/admin/activities/retry-failed', {
      method: 'POST',
      body: JSON.stringify({ rule_id: ruleId, post_token: postToken })
    });
    notify('🔄 آگهی در صف ارسال مجدد قرار گرفت.');
    reloadActivities();
  } catch (e) {
    notify('خطا: ' + e.message);
  }
}

async function retryAllRecentFailed() {
  try {
    const res = await apiCall('/api/admin/activities/retry-failed', { method: 'POST', body: '{}' });
    notify('🔄 تعداد ' + (res.requeued || 0) + ' آگهی ناموفق در صف ارسال مجدد قرار گرفتند.');
    if (state.activeTab === 'overview') reloadActivities();
    else fetchCurrentTabData();
  } catch (e) {
    notify('خطا: ' + e.message);
  }
}

function renderRejectionBreakdownCard() {
  const rows = state.rejectionBreakdown || [];
  if (rows.length === 0) return '';
  const chips = rows.map(r =>
    '<span class="badge badge-muted" style="padding:0.35rem 0.7rem;">' +
      escapeHtml(r.reason) + ' <strong>(' + Number(r.cnt) + ')</strong>' +
    '</span>'
  ).join('');
  return `
    <div class="card">
      <h3 style="margin:0 0 0.65rem 0;">📊 دلایل رد شدن آگهی‌ها در ۷ روز اخیر</h3>
      <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">${chips}</div>
    </div>
  `;
}

function renderOverviewTab(container) {
  const cronBtnHtml = state.auth?.isSuperAdmin !== false
    ? '<button class="btn btn-outline" onclick="triggerCronTick()">⚡ اجرای فوری پایش دیوار و شیپور</button>'
    : '';

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="card kpi-card">
        <div class="kpi-title">کاربران دارای اشتراک فعال</div>
        <div class="kpi-val">${Number(state.overview.activeSubscriptions) || 0}</div>
      </div>
      <div class="card kpi-card">
        <div class="kpi-title">کانال‌های متصل (@channel)</div>
        <div class="kpi-val">${Number(state.overview.activeChannels) || 0}</div>
      </div>
      <div class="card kpi-card">
        <div class="kpi-title">فیلترهای لحظه‌ای فعال (LIVE)</div>
        <div class="kpi-val">${Number(state.overview.liveRules) || 0}</div>
      </div>
      <div class="card kpi-card">
        <div class="kpi-title">فیلترهای در حال آرشیو (BACKFILL)</div>
        <div class="kpi-val">${Number(state.overview.backfillRules) || 0}</div>
      </div>
      <div class="card kpi-card">
        <div class="kpi-title">آگهی‌های ارسالی امروز (۲۴ ساعت)</div>
        <div class="kpi-val">${Number(state.overview.adsSentToday) || 0}</div>
      </div>
    </div>

    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1rem;">
        <h3 style="margin:0;">🚀 عملیات سریع سیستم</h3>
        <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
          <button class="btn" onclick="openCreateRuleModal()">➕ تعریف فیلتر دو مرحله‌ای جدید</button>
          ${cronBtnHtml}
          <button class="btn btn-outline" onclick="retryAllRecentFailed()">🔄 ارسال مجدد ناموفق‌ها</button>
        </div>
      </div>
      <p style="color:var(--text-muted); font-size:0.875rem; margin:0;">
        سیستم به صورت خودکار هر ۱ دقیقه یک‌بار آگهی‌های جدید دیوار و شیپور را استخراج و پس از فیلتر نقشه، حذف دلال‌ها، کنترل کاهش قیمت و حذف تکرار بین دو پلتفرم به کانال تلگرام ارسال می‌کند.
      </p>
    </div>

    ${renderRejectionBreakdownCard()}

    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; margin-bottom:1rem; border-bottom:1px solid var(--border); padding-bottom:0.75rem;">
        <div style="display:flex; align-items:center; gap:0.6rem;">
          <span class="live-pulse-dot"></span>
          <h3 style="margin:0;">📋 جریان زنده و آخرین فعالیت‌های ربات (Endless Feed)</h3>
          <span id="activity-total-counter" class="badge badge-live">در حال بارگذاری...</span>
        </div>
        <div style="display:flex; gap:0.4rem; align-items:center; flex-wrap:wrap;">
          <button class="filter-chip ${activityState.filter === 'ALL' ? 'active' : ''}" id="chip-ALL" onclick="setActivityFilter('ALL')">همه</button>
          <button class="filter-chip ${activityState.filter === 'SENT' ? 'active' : ''}" id="chip-SENT" onclick="setActivityFilter('SENT')">🟢 ارسال‌شده</button>
          <button class="filter-chip ${activityState.filter === 'QUEUED' ? 'active' : ''}" id="chip-QUEUED" onclick="setActivityFilter('QUEUED')">🟡 در صف</button>
          <button class="filter-chip ${activityState.filter === 'SKIPPED' ? 'active' : ''}" id="chip-SKIPPED" onclick="setActivityFilter('SKIPPED')">⚪ رد شده</button>
          <button class="filter-chip ${activityState.filter === 'FAILED' ? 'active' : ''}" id="chip-FAILED" onclick="setActivityFilter('FAILED')">🔴 ناموفق</button>
          <button class="btn btn-outline btn-sm" onclick="reloadActivities()" title="بروزرسانی مجدد">🔄 تازه‌سازی</button>
        </div>
      </div>

      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>سامانه</th>
              <th>آگهی و لینک مستقیم</th>
              <th>نام فیلتر</th>
              <th>کانال مقصد</th>
              <th>درصد تطابق</th>
              <th>زمان</th>
              <th>وضعیت و جزئیات</th>
            </tr>
          </thead>
          <tbody id="activity-table-body"></tbody>
        </table>
      </div>
      <div id="activity-sentinel" style="padding:1rem; text-align:center; color:var(--text-muted); font-size:0.85rem;">
        در حال بارگذاری فعالیت‌ها...
      </div>
    </div>
  `;

  reloadActivities();

  if (activityObserver) activityObserver.disconnect();
  activityObserver = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && activityState.hasMore && !activityState.isLoading) {
      loadMoreActivities();
    }
  }, { threshold: 0.1 });

  const sentinel = document.getElementById('activity-sentinel');
  if (sentinel) activityObserver.observe(sentinel);

  if (livePollTimer) clearInterval(livePollTimer);
  livePollTimer = setInterval(pollNewActivities, 6500);
}
