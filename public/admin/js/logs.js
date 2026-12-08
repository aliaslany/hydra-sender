function renderLogsTab(container) {
  const errRulesRows = (state.erroredRules || []).map(er => `
    <tr>
      <td><strong>${escapeHtml(er.name)}</strong><br/><code>${escapeHtml(er.chat_id || er.id)}</code></td>
      <td><span class="badge ${er.is_auto_paused ? 'badge-danger' : 'badge-warn'}">${escapeHtml(er.phase)} (${Number(er.consecutive_errors) || 0} خطا)</span></td>
      <td><span class="error-subtext">${escapeHtml(er.last_error_msg || '-')}</span></td>
      <td>${er.next_retry_at ? escapeHtml(new Date(er.next_retry_at * 1000).toLocaleTimeString('fa-IR')) : '-'}</td>
      <td>
        <button class="btn btn-success btn-sm" onclick="resumeRule('${escapeHtml(er.id)}')">▶️ رفع خطا و ادامه</button>
      </td>
    </tr>
  `).join('');

  const logRows = (state.logs || []).map(l => {
    const levelClass = l.level === 'ERROR' ? 'badge-danger' : (l.level === 'WARN' ? 'badge-warn' : 'badge-muted');
    return `
      <tr>
        <td><span class="badge ${levelClass}">${escapeHtml(l.level)}</span></td>
        <td><code>${escapeHtml(l.component)}</code></td>
        <td>${escapeHtml(l.rule_name || l.rule_id || '-')}</td>
        <td style="max-width:420px; word-break:break-word;">${escapeHtml(l.message)}</td>
        <td>${l.created_at ? escapeHtml(new Date(l.created_at * 1000).toLocaleString('fa-IR')) : '-'}</td>
      </tr>
    `;
  }).join('');

  const leadRows = (state.leads || []).map(ld => `
    <tr>
      <td><span class="badge badge-backfill">${escapeHtml(ld.source || 'web')}</span></td>
      <td><code>${escapeHtml(ld.plan_id || '-')}</code></td>
      <td><code>${escapeHtml(ld.city_id || '-')}</code></td>
      <td><code>${escapeHtml(ld.channel_chat_id || ld.contact_phone || ld.telegram_id || '-')}</code></td>
      <td>${ld.created_at ? escapeHtml(new Date(ld.created_at * 1000).toLocaleString('fa-IR')) : '-'}</td>
    </tr>
  `).join('');

  container.innerHTML = `
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1rem;">
        <div>
          <h3 style="margin:0;">🩺 سلامت فیلترها و خطاهای همگام‌سازی</h3>
          <p style="font-size:0.85rem; color:var(--text-muted); margin:0.25rem 0 0 0;">
            فیلترهای دارای خطای متوالی با زمان‌بندی بازگشت تدریجی (Exponential Backoff) محافظت می‌شوند.
          </p>
        </div>
        <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
          <button class="btn btn-outline btn-sm" onclick="retryAllRecentFailed()">🔄 ارسال مجدد آگهی‌های ناموفق</button>
          <button class="btn btn-danger btn-sm" onclick="clearSystemLogs()">🧹 پاکسازی گزارش‌ها</button>
        </div>
      </div>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>فیلتر و کانال</th>
              <th>فاز / تعداد خطا</th>
              <th>آخرین خطا</th>
              <th>تلاش بعدی</th>
              <th>عملیات</th>
            </tr>
          </thead>
          <tbody>
            ${errRulesRows || '<tr><td colspan="5" class="empty-state">✅ تمام فیلترهای سیستم بدون خطا در حال کار هستند.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 1rem 0;">🌟 درخواست‌های جدید ثبت‌نام (وب‌سایت و تلگرام)</h3>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>منبع</th>
              <th>پلن</th>
              <th>شهر</th>
              <th>کانال / تماس / شناسه</th>
              <th>زمان ثبت</th>
            </tr>
          </thead>
          <tbody>
            ${leadRows || '<tr><td colspan="5" class="empty-state">هنوز درخواستی ثبت نشده است.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 1rem 0;">🪵 آخرین گزارش‌های ثبت‌شده سیستم (System Logs)</h3>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>سطح</th>
              <th>بخش</th>
              <th>فیلتر</th>
              <th>پیام</th>
              <th>زمان</th>
            </tr>
          </thead>
          <tbody>
            ${logRows || '<tr><td colspan="5" class="empty-state">هیچ گزارش خطایی ثبت نشده است.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

async function clearSystemLogs() {
  if (!confirm('آیا تمام لاگ‌های خطا پاک شوند؟')) return;
  try {
    await apiCall('/api/admin/logs/clear', { method: 'POST' });
    notify('🧹 گزارش‌های سیستم پاکسازی شدند.');
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا: ' + err.message);
  }
}

initTheme();
fetchCurrentTabData();
