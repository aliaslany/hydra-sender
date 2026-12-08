let ruleMap = null;
let rulePolygonLayer = null;
let rulePoints = [];

function renderRulesTab(container) {
  const rows = (state.rules || []).map(r => {
    let polyCount = 0;
    let distList = [];
    try {
      const p = JSON.parse(r.geo_polygon_json || '[]');
      if (Array.isArray(p)) polyCount = p.length;
    } catch (_) {}
    try {
      const d = JSON.parse(r.districts_json || '[]');
      if (Array.isArray(d)) distList = d;
    } catch (_) {}

    let sourceBadges = '';
    if (r.source_divar !== 0) sourceBadges += '<span class="badge badge-divar" style="margin-left:4px;">🟢 دیوار</span>';
    if (r.source_sheypoor !== 0) sourceBadges += '<span class="badge badge-sheypoor">🔵 شیپور</span>';
    if (!sourceBadges) sourceBadges = '<span class="badge badge-danger">بدون منبع!</span>';

    const budgetLabel = r.deal_type === 'RENT'
      ? 'رهن: ' + (r.max_budget ? Math.round(r.max_budget / 1000000).toLocaleString('fa-IR') + ' م' : 'آزاد')
      : 'بودجه: ' + (r.max_budget ? Math.round(r.max_budget / 1000000).toLocaleString('fa-IR') + ' م' : 'آزاد');

    const healthHtml = Number(r.is_auto_paused) === 1
      ? '<div class="error-subtext">⛔ توقف خودکار (' + Number(r.consecutive_errors || 0) + ' خطا)</div>'
      : (r.last_error_msg ? '<div class="error-subtext">' + escapeHtml(r.last_error_msg) + '</div>' : '');

    return `
      <tr>
        <td>
          <strong>${escapeHtml(r.name)}</strong>
          <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">شهر: ${escapeHtml(r.city_ids_json === '["823"]' ? 'علی‌آباد کتول' : r.city_ids_json)}${distList.length > 0 ? ' · محله: ' + escapeHtml(distList.join('، ')) : ''}</div>
          <div style="display:flex; gap:4px; margin-top:4px; flex-wrap:wrap;">${sourceBadges}</div>
        </td>
        <td><code>${escapeHtml(r.chat_id || r.channel_id)}</code></td>
        <td><code>${escapeHtml(r.divar_category_slug)}</code></td>
        <td>
          ${escapeHtml(budgetLabel)}
          <br/><span style="font-size:0.78rem; color:var(--text-muted);">${Number(r.min_area) || 0} تا ${r.max_area ? Number(r.max_area) : '∞'} متر</span>
        </td>
        <td>
          ${polyCount >= 3 ? '<span class="badge badge-live">📍 مرزبندی (' + polyCount + ' نقطه)</span>' : '<span class="badge badge-muted">کل شهر</span>'}
          <br/>
          ${r.exclude_agency !== 0 ? '<span class="badge badge-warn" style="margin-top:0.2rem;">🚫 حذف املاک</span>' : '<span class="badge badge-muted">همه آگهی‌ها</span>'}
        </td>
        <td>
          <span class="badge ${r.phase === 'ERROR' ? 'badge-danger' : (r.phase === 'LIVE' ? 'badge-live' : 'badge-backfill')}">${escapeHtml(r.phase || 'BACKFILL')}</span>
          <div style="font-size:0.75rem; color:var(--text-muted);">سقف سن: ${Number(r.max_post_age_hours) || 24} ساعت</div>
          ${healthHtml}
        </td>
        <td>
          <span class="badge ${r.is_active ? 'badge-live' : 'badge-danger'}">${r.is_active ? 'فعال' : 'غیرفعال'}</span>
        </td>
        <td>
          <div class="actions-cell">
            <button class="btn btn-outline btn-sm" onclick="toggleRuleActive('${escapeHtml(r.id)}')">
              ${r.is_active ? '⏸ غیرفعال' : '▶️ فعال'}
            </button>
            <button class="btn btn-outline btn-sm" onclick="openEditRuleModal('${escapeHtml(r.id)}')">✏️ ویرایش</button>
            <button class="btn btn-outline btn-sm" onclick="resetRuleBackfill('${escapeHtml(r.id)}')">🔄 ریست آرشیو</button>
            ${(Number(r.is_auto_paused) === 1 || Number(r.consecutive_errors) > 0) ? '<button class="btn btn-success btn-sm" onclick="resumeRule(\'' + escapeHtml(r.id) + '\')">▶️ رفع خطا</button>' : ''}
            <button class="btn btn-danger btn-sm" onclick="deleteRule('${escapeHtml(r.id)}')">🗑</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1rem;">
        <div>
          <h3 style="margin:0;">🎯 لیست فیلترهای استخراج و ارسال هوشمند</h3>
          <p style="font-size:0.85rem; color:var(--text-muted); margin:0.25rem 0 0 0;">
            پایش همزمان دیوار و شیپور بر اساس بودجه، متراژ، محله، امکانات، محدوده نقشه و حذف خودکار املاک.
          </p>
        </div>
        <button class="btn" onclick="openCreateRuleModal()">➕ تعریف فیلتر دو مرحله‌ای جدید</button>
      </div>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>نام فیلتر و منابع</th>
              <th>کانال مقصد</th>
              <th>دسته</th>
              <th>بودجه و متراژ</th>
              <th>محدوده و فیلتر مشاور</th>
              <th>فاز و سلامت</th>
              <th>وضعیت</th>
              <th>عملیات</th>
            </tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="8" class="empty-state">هنوز فیلتری تعریف نشده است.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function initRuleMap(initialPoints = []) {
  const container = document.getElementById('rule-map');
  if (!container) return;

  if (!ruleMap) {
    ruleMap = L.map('rule-map').setView([36.9025, 54.8558], 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap'
    }).addTo(ruleMap);

    ruleMap.on('click', function (e) {
      const lat = parseFloat(e.latlng.lat.toFixed(6));
      const lng = parseFloat(e.latlng.lng.toFixed(6));
      rulePoints.push([lat, lng]);
      updatePolygonDisplay();
    });
  }

  rulePoints = initialPoints;
  updatePolygonDisplay();

  setTimeout(() => {
    if (ruleMap) ruleMap.invalidateSize();
  }, 250);
}

function updatePolygonDisplay() {
  if (!ruleMap) return;
  if (rulePolygonLayer) {
    ruleMap.removeLayer(rulePolygonLayer);
    rulePolygonLayer = null;
  }

  const badge = document.getElementById('polygon-status-badge');
  const textarea = document.getElementById('r-polygon-json');

  if (rulePoints.length >= 3) {
    rulePolygonLayer = L.polygon(rulePoints, {
      color: '#2563eb',
      weight: 3,
      fillColor: '#3b82f6',
      fillOpacity: 0.25
    }).addTo(ruleMap);
    ruleMap.fitBounds(rulePolygonLayer.getBounds(), { padding: [20, 20] });
    if (badge) {
      badge.textContent = '📍 ' + rulePoints.length + ' نقطه مرزبندی فعال';
      badge.className = 'badge badge-live';
    }
    if (textarea) textarea.value = JSON.stringify(rulePoints);
  } else if (rulePoints.length > 0) {
    rulePolygonLayer = L.polyline(rulePoints, { color: '#ea580c', weight: 2, dashArray: '5, 5' }).addTo(ruleMap);
    if (badge) {
      badge.textContent = rulePoints.length + ' نقطه تعیین شده (حداقل ۳ رأس نیاز است)';
      badge.className = 'badge badge-warn';
    }
    if (textarea) textarea.value = JSON.stringify(rulePoints);
  } else {
    if (badge) {
      badge.textContent = 'بدون مرزبندی (کل شهر)';
      badge.className = 'badge badge-muted';
    }
    if (textarea) textarea.value = '';
  }
}

function clearRulePolygon() {
  rulePoints = [];
  updatePolygonDisplay();
}

function centerMapOnAliabad() {
  if (ruleMap) ruleMap.setView([36.9025, 54.8558], 13);
}

function updateChannelDatalist() {
  const dl = document.getElementById('channel-datalist');
  if (!dl) return;
  dl.innerHTML = (state.channels || []).map(ch =>
    '<option value="' + escapeHtml(ch.chat_id) + '">' + escapeHtml(ch.title || ch.chat_id) + '</option>'
  ).join('');
}

function setCheckboxGroup(name, selectedValues) {
  const set = new Set((Array.isArray(selectedValues) ? selectedValues : []).map(String));
  document.querySelectorAll('input[name="' + name + '"]').forEach(el => {
    el.checked = set.has(String(el.value));
  });
}

function getCheckboxGroupValues(name, asNumbers = false) {
  const vals = [];
  document.querySelectorAll('input[name="' + name + '"]:checked').forEach(el => {
    vals.push(asNumbers ? Number(el.value) : el.value);
  });
  return vals;
}

function firstArrayValue(val) {
  if (Array.isArray(val) && val.length > 0) return String(val[0]);
  if (typeof val === 'string') return val;
  return '';
}

function openCreateRuleModal() {
  updateChannelDatalist();
  document.getElementById('rule-dialog-title').textContent = 'تعریف فیلتر دو مرحله‌ای هوشمند (دیوار و شیپور)';
  document.getElementById('r-edit-id').value = '';
  document.getElementById('r-name').value = '';
  document.getElementById('r-channel').value = (state.channels && state.channels.length > 0) ? state.channels[0].chat_id : '@aliabadmelk';
  document.getElementById('r-city-id').value = '823';
  const distInput = document.getElementById('r-districts');
  if (distInput) distInput.value = '';
  document.getElementById('r-max-budget').value = '10000000000';
  document.getElementById('r-max-rent').value = '0';
  document.getElementById('r-min-area').value = '75';
  document.getElementById('r-max-area').value = '250';
  document.getElementById('r-tolerance').value = '0.15';
  document.getElementById('r-min-score').value = '65';
  document.getElementById('r-max-age').value = '24';
  document.getElementById('r-exclude-agency').checked = true;
  document.getElementById('r-negative-words').value = 'املاک, مشاور, مشاورین, بنگاه, دپارتمان, دفتر املاک, همکار, همکاران, کمیسیون, آژانس املاک, کارگزاری';
  document.getElementById('r-parking').checked = true;
  document.getElementById('r-elevator').checked = true;
  document.getElementById('r-storage').checked = true;
  document.getElementById('r-balcony').checked = false;
  document.getElementById('r-skeleton').value = '';
  document.getElementById('r-direction').value = '';
  document.getElementById('r-min-build-year').value = '';
  document.getElementById('r-min-floor').value = '';
  document.getElementById('r-max-floor').value = '';
  setCheckboxGroup('r-bedrooms', []);
  setCheckboxGroup('r-cabinet', []);
  setCheckboxGroup('r-cooling', []);
  setCheckboxGroup('r-heating', []);
  document.getElementById('r-source-divar').checked = true;
  document.getElementById('r-source-sheypoor').checked = true;
  document.getElementById('r-btn-divar').checked = true;
  document.getElementById('r-btn-map').checked = true;
  document.getElementById('r-btn-score').checked = true;
  document.getElementById('r-btn-contact').checked = true;
  document.getElementById('r-album-followup').checked = false;
  document.getElementById('btn-save-rule').textContent = '🚀 ذخیره فیلتر و شروع پایش';

  document.getElementById('rule-dialog').showModal();
  initRuleMap([]);
}

function openEditRuleModal(ruleId) {
  updateChannelDatalist();
  const r = (state.rules || []).find(x => x.id === ruleId);
  if (!r) return;

  document.getElementById('rule-dialog-title').textContent = 'ویرایش فیلتر: ' + r.name;
  document.getElementById('r-edit-id').value = r.id;
  document.getElementById('r-name').value = r.name || '';
  document.getElementById('r-channel').value = r.chat_id || r.channel_id || '';

  const selectCat = document.getElementById('r-category');
  const targetVal = (r.divar_category_slug || '') + '|' + (r.deal_type || '') + '|' + (r.property_type || '');
  for (let i = 0; i < selectCat.options.length; i++) {
    if (selectCat.options[i].value === targetVal) selectCat.selectedIndex = i;
  }

  let cityIds = ['823'];
  try { cityIds = JSON.parse(r.city_ids_json || '["823"]'); } catch (_) {}
  document.getElementById('r-city-id').value = cityIds.join(',');

  let districts = [];
  try { districts = JSON.parse(r.districts_json || '[]'); } catch (_) {}
  const distInput = document.getElementById('r-districts');
  if (distInput) distInput.value = Array.isArray(districts) ? districts.join(', ') : '';

  document.getElementById('r-max-budget').value = r.max_budget || 0;
  document.getElementById('r-max-rent').value = r.max_rent || 0;
  document.getElementById('r-min-area').value = r.min_area || 0;
  document.getElementById('r-max-area').value = r.max_area || 0;
  document.getElementById('r-tolerance').value = String(r.tolerance_pct || 0.15);
  document.getElementById('r-min-score').value = r.min_match_score || 65;
  document.getElementById('r-max-age').value = r.max_post_age_hours || 24;

  document.getElementById('r-exclude-agency').checked = r.exclude_agency !== 0;
  let negWords = [];
  try { negWords = JSON.parse(r.negative_keywords_json || '[]'); } catch (_) {}
  document.getElementById('r-negative-words').value = negWords.length > 0
    ? negWords.join(', ')
    : 'املاک, مشاور, مشاورین, بنگاه, دپارتمان, دفتر املاک, همکار, همکاران, کمیسیون, آژانس املاک, کارگزاری';

  let stage2 = {};
  try { stage2 = JSON.parse(r.stage2_filters_json || '{}'); } catch (_) {}
  document.getElementById('r-parking').checked = stage2.parking === true;
  document.getElementById('r-elevator').checked = stage2.elevator === true;
  document.getElementById('r-storage').checked = stage2.storage === true;
  document.getElementById('r-balcony').checked = !!stage2.balcony;
  document.getElementById('r-skeleton').value = firstArrayValue(stage2.skeleton);
  document.getElementById('r-direction').value = firstArrayValue(stage2.direction);
  document.getElementById('r-min-build-year').value = stage2.min_build_year || '';
  if (Array.isArray(stage2.floor_range) && stage2.floor_range.length === 2) {
    document.getElementById('r-min-floor').value = stage2.floor_range[0];
    document.getElementById('r-max-floor').value = stage2.floor_range[1];
  } else {
    document.getElementById('r-min-floor').value = '';
    document.getElementById('r-max-floor').value = '';
  }
  setCheckboxGroup('r-bedrooms', stage2.bedrooms || []);
  setCheckboxGroup('r-cabinet', stage2.cabinet || []);
  setCheckboxGroup('r-cooling', stage2.cooling || []);
  setCheckboxGroup('r-heating', stage2.heating || []);

  document.getElementById('r-source-divar').checked = r.source_divar !== 0;
  document.getElementById('r-source-sheypoor').checked = r.source_sheypoor !== 0;
  document.getElementById('r-btn-divar').checked = r.show_btn_divar !== 0;
  document.getElementById('r-btn-map').checked = r.show_btn_map !== 0;
  document.getElementById('r-btn-score').checked = r.show_btn_score !== 0;
  document.getElementById('r-btn-contact').checked = r.show_btn_contact !== 0;
  document.getElementById('r-album-followup').checked = Number(r.album_followup_buttons) === 1;

  let initialPoints = [];
  try {
    const parsed = JSON.parse(r.geo_polygon_json || '[]');
    if (Array.isArray(parsed)) initialPoints = parsed;
  } catch (_) {}

  document.getElementById('btn-save-rule').textContent = '💾 ذخیره تغییرات';
  document.getElementById('rule-dialog').showModal();
  initRuleMap(initialPoints);
}

async function submitRuleForm(e) {
  e.preventDefault();
  const editId = document.getElementById('r-edit-id').value;
  const [slug, dealType, propType] = document.getElementById('r-category').value.split('|');
  const negativeWordsArray = document.getElementById('r-negative-words').value
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const districtsArray = (document.getElementById('r-districts')?.value || '')
    .split(/[,،]+/)
    .map(s => s.trim())
    .filter(Boolean);

  const minBuildYear = Number(document.getElementById('r-min-build-year').value) || undefined;
  const minFloorRaw = document.getElementById('r-min-floor').value;
  const maxFloorRaw = document.getElementById('r-max-floor').value;
  const floorRange = (minFloorRaw !== '' && maxFloorRaw !== '')
    ? [Number(minFloorRaw), Number(maxFloorRaw)]
    : undefined;
  const skelVal = document.getElementById('r-skeleton').value;
  const dirVal = document.getElementById('r-direction').value;

  const payload = {
    name: document.getElementById('r-name').value.trim(),
    channel_chat_id: document.getElementById('r-channel').value.trim(),
    divar_category_slug: slug,
    deal_type: dealType,
    property_type: propType,
    city_ids: document.getElementById('r-city-id').value.split(',').map(s => s.trim()).filter(Boolean),
    districts: districtsArray,
    max_budget: Number(document.getElementById('r-max-budget').value),
    max_rent: Number(document.getElementById('r-max-rent').value),
    min_area: Number(document.getElementById('r-min-area').value),
    max_area: Number(document.getElementById('r-max-area').value),
    tolerance_pct: Number(document.getElementById('r-tolerance').value),
    min_match_score: Number(document.getElementById('r-min-score').value),
    max_post_age_hours: Number(document.getElementById('r-max-age').value) || 24,
    exclude_agency: document.getElementById('r-exclude-agency').checked ? 1 : 0,
    negative_keywords: negativeWordsArray,
    geo_polygon_json: rulePoints.length >= 3 ? JSON.stringify(rulePoints) : null,
    show_btn_divar: document.getElementById('r-btn-divar').checked ? 1 : 0,
    show_btn_map: document.getElementById('r-btn-map').checked ? 1 : 0,
    show_btn_score: document.getElementById('r-btn-score').checked ? 1 : 0,
    show_btn_contact: document.getElementById('r-btn-contact').checked ? 1 : 0,
    album_followup_buttons: document.getElementById('r-album-followup').checked ? 1 : 0,
    source_divar: document.getElementById('r-source-divar').checked ? 1 : 0,
    source_sheypoor: document.getElementById('r-source-sheypoor').checked ? 1 : 0,
    stage2_filters: {
      parking: document.getElementById('r-parking').checked,
      elevator: document.getElementById('r-elevator').checked,
      storage: document.getElementById('r-storage').checked,
      balcony: document.getElementById('r-balcony').checked,
      min_build_year: minBuildYear,
      floor_range: floorRange,
      bedrooms: getCheckboxGroupValues('r-bedrooms', true),
      skeleton: skelVal ? [skelVal] : undefined,
      direction: dirVal ? [dirVal] : undefined,
      cabinet: getCheckboxGroupValues('r-cabinet'),
      cooling: getCheckboxGroupValues('r-cooling'),
      heating: getCheckboxGroupValues('r-heating')
    }
  };

  try {
    if (editId) {
      await apiCall('/api/admin/rules/' + editId, { method: 'PUT', body: JSON.stringify(payload) });
      notify('✅ فیلتر با موفقیت ویرایش شد.');
    } else {
      payload.backfill_target_count = 30;
      await apiCall('/api/admin/rules', { method: 'POST', body: JSON.stringify(payload) });
      notify('🚀 فیلتر جدید ثبت شد و فاز پایش آغاز گردید.');
    }
    document.getElementById('rule-dialog').close();
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا: ' + err.message);
  }
}

async function toggleRuleActive(ruleId) {
  try {
    await apiCall('/api/admin/rules/' + ruleId + '/toggle', { method: 'POST' });
    notify('وضعیت فیلتر تغییر کرد.');
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا: ' + err.message);
  }
}

async function resetRuleBackfill(ruleId) {
  if (!confirm('آیا مطمئنید می‌خواهید آرشیو این فیلتر از ابتدا دوباره خوانده شود؟')) return;
  try {
    await apiCall('/api/admin/rules/' + ruleId + '/reset-backfill', { method: 'POST' });
    notify('🔄 فاز آرشیو با موفقیت ریست شد.');
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا: ' + err.message);
  }
}

async function resumeRule(ruleId) {
  try {
    await apiCall('/api/admin/rules/' + ruleId + '/resume', { method: 'POST' });
    notify('▶️ خطاها پاکسازی و فیلتر مجدداً فعال شد.');
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا: ' + err.message);
  }
}

async function deleteRule(ruleId) {
  if (!confirm('آیا از حذف کامل این فیلتر اطمینان دارید؟')) return;
  try {
    await apiCall('/api/admin/rules/' + ruleId, { method: 'DELETE' });
    notify('🗑 فیلتر با موفقیت حذف شد.');
    await fetchCurrentTabData();
  } catch (err) {
    notify('خطا: ' + err.message);
  }
}
