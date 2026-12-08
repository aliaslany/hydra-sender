function renderChannelsTab(container) {
  const isSuper = state.auth?.isSuperAdmin !== false;
  const rows = (state.channels || []).map(ch => {
    const contactSummary = [ch.contact_mobile, ch.contact_phone].filter(Boolean).join(' / ') || 'پیش‌فرض';
    const testBtn = isSuper
      ? `<button class="btn btn-outline btn-sm" onclick="testChannelSend('${escapeHtml(ch.chat_id)}')">📨 تست ارسال</button>`
      : '';
    return `
      <tr>
        <td>
          <strong>${escapeHtml(ch.title || ch.chat_id)}</strong>
          <br/><code>${escapeHtml(ch.chat_id)}</code>
        </td>
        <td>${escapeHtml(ch.owner_name || ch.owner_username || ('ID: ' + ch.owner_user_id))}</td>
        <td>
          <div style="font-size:0.8rem;">📞 ${escapeHtml(contactSummary)}</div>
          <div style="font-size:0.74rem; color:var(--text-muted);">${escapeHtml((ch.office_address || '').slice(0, 50))}</div>
        </td>
        <td>${Number(ch.rule_count) || 0} فیلتر</td>
        <td>
          <span class="badge ${ch.bot_is_admin ? 'badge-live' : 'badge-danger'}">
            ${ch.bot_is_admin ? 'ادمین است' : 'نیازمند ادمین'}
          </span>
        </td>
        <td>
          <span class="badge ${ch.is_enabled ? 'badge-live' : 'badge-muted'}">
            ${ch.is_enabled ? 'فعال' : 'غیرفعال'}
          </span>
        </td>
        <td>
          <div class="actions-cell">
            <button class="btn btn-outline btn-sm" onclick="openEditChannelModal('${escapeHtml(ch.id)}')">✏️ برندینگ</button>
            <button class="btn btn-outline btn-sm" onclick="toggleChannel('${escapeHtml(ch.id)}')">
              ${ch.is_enabled ? '⏸ غیرفعال' : '▶️ فعال'}
            </button>
            ${testBtn}
            <button class="btn btn-danger btn-sm" onclick="deleteChannel('${escapeHtml(ch.id)}')">🗑</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1rem;">
        <div>
          <h3 style="margin:0;">📢 کانال‌های متصل تلگرام و تنظیمات برندینگ اختصاصی</h3>
          <p style="font-size:0.85rem; color:var(--text-muted); margin:0.25rem 0 0 0;">
            مدیریت کانال‌ها، شماره تماس، آدرس دفتر و هشتگ‌های برند اختصاصی هر کانال.
          </p>
        </div>
        <button class="btn" onclick="openCreateChannelModal()">➕ اتصال کانال جدید</button>
      </div>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>کانال تلگرام</th>
              <th>مالک کانال</th>
              <th>تماس و برندینگ</th>
              <th>فیلترها</th>
              <th>دسترسی ربات</th>
              <th>وضعیت</th>
              <th>عملیات</th>
            </tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="7" class="empty-state">هنوز هیچ کانالی متصل نشده است.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function openCreateChannelModal() {
  document.getElementById('channel-dialog-title').textContent = 'اتصال کانال تلگرام جدید';
  document.getElementById('ch-edit-id').value = '';
  document.getElementById('ch-chat-id').readOnly = false;
  document.getElementById('ch-chat-id').value = '';
  document.getElementById('ch-title').value = '';
  document.getElementById('ch-mobile').value = '';
  document.getElementById('ch-phone').value = '';
  document.getElementById('ch-address').value = '';
  document.getElementById('ch-hashtags').value = '';
  document.getElementById('btn-save-channel').textContent = 'ثبت و اتصال کانال';
  document.getElementById('channel-dialog').showModal();
}

function openEditChannelModal(chId) {
  const ch = (state.channels || []).find(x => x.id === chId);
  if (!ch) return;
  let tags = [];
  try { tags = JSON.parse(ch.brand_hashtags_json || '[]'); } catch (_) {}

  document.getElementById('channel-dialog-title').textContent = 'ویرایش برندینگ کانال: ' + (ch.chat_id || '');
  document.getElementById('ch-edit-id').value = ch.id;
  document.getElementById('ch-chat-id').readOnly = true;
  document.getElementById('ch-chat-id').value = ch.chat_id || '';
  document.getElementById('ch-title').value = ch.title || '';
  document.getElementById('ch-mobile').value = ch.contact_mobile || '';
  document.getElementById('ch-phone').value = ch.contact_phone || '';
  document.getElementById('ch-address').value = ch.office_address || '';
  document.getElementById('ch-hashtags').value = tags.join(', ');
  document.getElementById('btn-save-channel').textContent = '💾 ذخیره برندینگ';
  document.getElementById('channel-dialog').showModal();
}

async function submitChannelForm(e) {
  e.preventDefault();
  const editId = document.getElementById('ch-edit-id').value;
  const hashtags = document.getElementById('ch-hashtags').value
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  const payload = {
    chat_id: document.getElementById('ch-chat-id').value.trim(),
    title: document.getElementById('ch-title').value.trim(),
    contact_mobile: document.getElementById('ch-mobile').value.trim(),
    contact_phone: document.getElementById('ch-phone').value.trim(),
    office_address: document.getElementById('ch-address').value.trim(),
    brand_hashtags: hashtags
  };

  try {
    if (editId) {
      await apiCall('/api/admin/channels/' + editId, { method: 'PUT', body: JSON.stringify(payload) });
      notify('✅ برندینگ و اطلاعات کانال بروزرسانی شد.');
    } else {
      await apiCall('/api/admin/channels', { method: 'POST', body: JSON.stringify(payload) });
      notify('✅ کانال با موفقیت متصل شد.');
    }
    document.getElementById('channel-dialog').close();
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا در ذخیره کانال: ' + err.message);
  }
}

async function toggleChannel(chId) {
  try {
    await apiCall('/api/admin/channels/' + chId + '/toggle', { method: 'POST' });
    notify('وضعیت کانال تغییر یافت.');
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا: ' + err.message);
  }
}

async function deleteChannel(chId) {
  if (!confirm('آیا از حذف این کانال اطمینان دارید؟')) return;
  try {
    await apiCall('/api/admin/channels/' + chId, { method: 'DELETE' });
    notify('🗑 کانال با موفقیت حذف شد.');
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا: ' + err.message);
  }
}

async function testChannelSend(chatId) {
  if (!confirm('آیا می‌خواهید یک پیام آزمایشی به کانال ' + chatId + ' ارسال کنید؟')) return;
  try {
    notify('در حال ارسال پیام تست به ' + chatId + '...');
    const res = await apiCall('/api/admin/test-channel-message', {
      method: 'POST',
      body: JSON.stringify({ chat_id: chatId })
    });
    if (res.ok) notify('✅ پیام تست با موفقیت به کانال ارسال شد!');
    else notify('❌ خطا در ارسال تلگرام: ' + (res.result?.description || 'نامشخص'));
  } catch (err) {
    notify('❌ خطا: ' + err.message);
  }
}

function renderSubscriptionsTab(container) {
  const rows = (state.users || []).map(u => `
    <tr>
      <td>
        <strong>${escapeHtml(u.full_name || 'کاربر')}</strong>
        <div style="font-size:0.75rem; color:var(--text-muted);">ID: <code>${Number(u.telegram_id)}</code> ${u.username ? '@' + escapeHtml(u.username) : ''}</div>
      </td>
      <td><span class="badge ${u.role === 'SUPERADMIN' ? 'badge-danger' : (u.role === 'ADMIN' ? 'badge-warn' : 'badge-muted')}">${escapeHtml(u.role)}</span></td>
      <td><strong>${escapeHtml(u.plan_name || 'فاقد اشتراک فعال')}</strong></td>
      <td>
        <span class="badge ${u.sub_status === 'ACTIVE' ? 'badge-live' : 'badge-danger'}">
          ${u.sub_status === 'ACTIVE' ? 'فعال' : 'منقضی / نامشخص'}
        </span>
      </td>
      <td>${Number(u.searches_used_today) || 0} / ${Number(u.daily_ad_quota) || 0}</td>
      <td>${u.expires_at ? escapeHtml(new Date(u.expires_at * 1000).toLocaleDateString('fa-IR')) : '-'}</td>
      <td>
        <span class="badge ${u.is_banned ? 'badge-danger' : 'badge-live'}">
          ${u.is_banned ? 'مسدود شده' : 'مجاز'}
        </span>
      </td>
      <td>
        <div class="actions-cell">
          <button class="btn btn-outline btn-sm" onclick="openGrantSubModal(${Number(u.telegram_id)}, '${escapeHtml(u.role)}')">💎 اعطای اشتراک</button>
          <button class="btn btn-outline btn-sm" onclick="toggleUserBan(${Number(u.telegram_id)})">
            ${u.is_banned ? '🟢 رفع مسدودیت' : '🔴 مسدود'}
          </button>
        </div>
      </td>
    </tr>
  `).join('');

  container.innerHTML = `
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1rem;">
        <div>
          <h3 style="margin:0;">💎 مدیریت کاربران، نقش‌ها و اشتراک‌ها</h3>
          <p style="font-size:0.85rem; color:var(--text-muted); margin:0.25rem 0 0 0;">
            اعطای دستی اشتراک به مشاورین، تعیین دسترسی ادمین و مدیریت مسدودیت.
          </p>
        </div>
        <button class="btn" onclick="openGrantSubModal('', 'USER')">➕ اعطای اشتراک دستی به کاربر جدید</button>
      </div>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>مشخصات کاربر</th>
              <th>نقش سیستم</th>
              <th>پلن اشتراک</th>
              <th>وضعیت اشتراک</th>
              <th>مصرف / سهمیه روزانه</th>
              <th>تاریخ انقضا</th>
              <th>وضعیت دسترسی</th>
              <th>عملیات</th>
            </tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="8" class="empty-state">هنوز کاربری ثبت نشده است.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function openGrantSubModal(tgId, currentRole) {
  document.getElementById('sub-tg-id').value = tgId || '';
  document.getElementById('sub-role').value = currentRole || 'USER';
  document.getElementById('sub-dialog').showModal();
}

async function submitSubForm(e) {
  e.preventDefault();
  const payload = {
    telegram_id: Number(document.getElementById('sub-tg-id').value),
    role: document.getElementById('sub-role').value,
    plan_id: document.getElementById('sub-plan-id').value,
    duration_days: Number(document.getElementById('sub-duration-days').value)
  };
  try {
    await apiCall('/api/admin/subscriptions', { method: 'POST', body: JSON.stringify(payload) });
    notify('✅ اشتراک و دسترسی کاربر با موفقیت ثبت شد.');
    document.getElementById('sub-dialog').close();
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا در اعطای اشتراک: ' + err.message);
  }
}

async function toggleUserBan(userId) {
  try {
    await apiCall('/api/admin/users/' + userId + '/toggle-ban', { method: 'POST' });
    notify('وضعیت مسدودیت کاربر به روز شد.');
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا: ' + err.message);
  }
}
