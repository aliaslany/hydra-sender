let simMap = null;
let simLayerGroup = null;

function renderSimulatorTab(container) {
  const ruleOptions = (state.rules || []).map(r =>
    '<option value="' + escapeHtml(r.id) + '">' + escapeHtml(r.name) + ' (' + escapeHtml(r.chat_id || '') + ')</option>'
  ).join('');

  container.innerHTML = `
    <div class="card">
      <h3 style="margin:0 0 0.5rem 0;">🧪 شبیه‌ساز زنده ارزیابی آگهی (دیوار و شیپور) و پیش‌نمایش کارت</h3>
      <p style="font-size:0.85rem; color:var(--text-muted); margin:0 0 1rem 0;">
        توکن یا لینک کامل آگهی در دیوار یا شیپور را وارد کنید تا امتیاز تطابق، قرارگیری روی نقشه چندضلعی فیلتر و خروجی دقیق تلگرام نمایش داده شود.
      </p>

      <div class="form-grid">
        <div class="form-group">
          <label>توکن یا آدرس آگهی (دیوار یا شیپور):</label>
          <input type="text" id="sim-token" placeholder="مثال: ga8nrg72، sp_467976255 یا لینک کامل..." value="" />
        </div>
        <div class="form-group">
          <label>تست بر اساس فیلتر ذخیره‌شده (اختیاری - اعمال نقشه و برندینگ):</label>
          <select id="sim-rule-id" onchange="syncSimulatorFromRule()">
            <option value="">-- تنظیمات دستی شبیه‌ساز --</option>
            ${ruleOptions}
          </select>
        </div>
        <div class="form-group">
          <label>نوع معامله برای تست:</label>
          <select id="sim-deal-type">
            <option value="BUY">فروش مسکونی / تجاری (BUY)</option>
            <option value="RENT">رهن و اجاره (RENT)</option>
          </select>
        </div>
        <div class="form-group">
          <label>حداکثر بودجه خرید / رهن (تومان):</label>
          <input type="number" id="sim-max-budget" value="10000000000" />
        </div>
        <div class="form-group">
          <label>بازه متراژ (حداقل - حداکثر):</label>
          <div style="display:flex; gap:0.35rem;">
            <input type="number" id="sim-min-area" value="70" style="width:50%" />
            <input type="number" id="sim-max-area" value="250" style="width:50%" />
          </div>
        </div>
        <div class="form-group">
          <label>حداکثر سن آگهی (ساعت) / حداقل امتیاز (٪):</label>
          <div style="display:flex; gap:0.35rem;">
            <input type="number" id="sim-max-age" value="24" style="width:50%" title="ساعت" />
            <input type="number" id="sim-min-score" value="65" style="width:50%" title="حداقل امتیاز" />
          </div>
        </div>
      </div>

      <div class="box-danger" style="padding:0.75rem; margin-bottom:0.75rem;">
        <label style="display:flex; align-items:center; gap:0.5rem; font-size:0.85rem; font-weight:700; cursor:pointer;">
          <input type="checkbox" id="sim-exclude-agency" checked />
          فعال‌سازی فیلتر حذف آگهی‌های املاک، مشاور و دلال
        </label>
      </div>

      <div class="box-info" style="padding:0.75rem; margin-bottom:1rem;">
        <div style="font-size:0.85rem; font-weight:700; color:var(--primary); margin-bottom:0.4rem;">🔘 تست دکمه‌های شیشه‌ای در پیش‌نمایش:</div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(160px, 1fr)); gap:0.5rem;">
          <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.82rem; cursor:pointer;">
            <input type="checkbox" id="sim-btn-divar" checked /> 🔗 مشاهده در منبع
          </label>
          <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.82rem; cursor:pointer;">
            <input type="checkbox" id="sim-btn-map" checked /> 🗺 موقعیت روی نقشه
          </label>
          <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.82rem; cursor:pointer;">
            <input type="checkbox" id="sim-btn-score" checked /> 📊 درصد تطابق
          </label>
          <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.82rem; cursor:pointer;">
            <input type="checkbox" id="sim-btn-contact" checked /> 📞 تماس با ما
          </label>
        </div>
      </div>

      <button class="btn" style="padding:0.6rem 1.25rem;" onclick="runSimulation()">🔍 آنالیز زنده آگهی و پیش‌نمایش خروجی تلگرام</button>
    </div>

    <div id="sim-results" style="display:none;" class="card">
      <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:1rem; border-bottom:1px solid var(--border); padding-bottom:1rem; margin-bottom:1rem;">
        <div style="display:flex; align-items:center; gap:1rem;">
          <div id="sim-score-box" class="score-box"></div>
          <div>
            <h3 id="sim-title" style="margin:0;">-</h3>
            <div id="sim-status-text" style="font-size:0.88rem; font-weight:600; margin-top:0.2rem;"></div>
          </div>
        </div>
        <div id="sim-reasons" style="font-size:0.82rem; color:var(--text-muted);"></div>
      </div>

      <div class="kpi-grid" style="margin-bottom:1rem;">
        <div class="card" style="margin:0; background:var(--surface-subtle);">
          <div class="kpi-title">امتیاز مالی و بودجه</div>
          <div class="kpi-val" id="sim-score-budget">-</div>
        </div>
        <div class="card" style="margin:0; background:var(--surface-subtle);">
          <div class="kpi-title">امتیاز متراژ و تلورانس</div>
          <div class="kpi-val" id="sim-score-area">-</div>
        </div>
        <div class="card" style="margin:0; background:var(--surface-subtle);">
          <div class="kpi-title">امتیاز امکانات مرحله ۲</div>
          <div class="kpi-val" id="sim-score-specs">-</div>
        </div>
      </div>

      <div id="sim-map-wrapper" style="display:none; margin-bottom:1.25rem;">
        <h4 style="margin:0 0 0.4rem 0;">🗺 موقعیت ملک نسبت به محدوده نقشه فیلتر:</h4>
        <div id="sim-map"></div>
      </div>

      <h4 style="margin:0 0 0.5rem 0;">📱 پیش‌نمایش دقیق پست ارسالی به کانال تلگرام (Card View):</h4>
      <div id="sim-telegram-card" class="telegram-card-preview"></div>
      <div id="sim-telegram-link" style="margin-top:0.5rem;"></div>
    </div>
  `;
}

function syncSimulatorFromRule() {
  const ruleId = document.getElementById('sim-rule-id')?.value;
  if (!ruleId) return;
  const r = (state.rules || []).find(x => x.id === ruleId);
  if (!r) return;
  document.getElementById('sim-deal-type').value = r.deal_type || 'BUY';
  document.getElementById('sim-max-budget').value = r.max_budget || 0;
  document.getElementById('sim-min-area').value = r.min_area || 0;
  document.getElementById('sim-max-area').value = r.max_area || 250;
  document.getElementById('sim-max-age').value = r.max_post_age_hours || 24;
  document.getElementById('sim-min-score').value = r.min_match_score || 65;
  document.getElementById('sim-exclude-agency').checked = r.exclude_agency !== 0;
}

function parseSimulatorTokenInput(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return '';
  if (raw.includes('sheypoor.com')) {
    const spMatch = raw.match(/(\d{6,12})(?:\.html)?(?:[?#]|$)/) || raw.match(/\/v\/(\d+)/);
    return spMatch ? 'sp_' + spMatch[1] : raw;
  }
  const divarMatch = raw.match(/\/v\/[^\/]+\/([^\/\?#]+)/) || raw.match(/\/v\/([^\/\?#]+)/);
  if (divarMatch) return divarMatch[1];
  return raw;
}

function renderSimulatorMap(lat, lon, polygonJson) {
  const wrapper = document.getElementById('sim-map-wrapper');
  let poly = [];
  try {
    const parsed = JSON.parse(polygonJson || '[]');
    if (Array.isArray(parsed)) poly = parsed;
  } catch (_) {}

  const hasCoords = typeof lat === 'number' && typeof lon === 'number' && !isNaN(lat) && !isNaN(lon);
  if (!hasCoords && poly.length < 3) {
    wrapper.style.display = 'none';
    return;
  }

  wrapper.style.display = 'block';
  if (!simMap) {
    simMap = L.map('sim-map').setView([36.9025, 54.8558], 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap'
    }).addTo(simMap);
    simLayerGroup = L.layerGroup().addTo(simMap);
  }
  simLayerGroup.clearLayers();

  const bounds = [];
  if (poly.length >= 3) {
    const polyLayer = L.polygon(poly, { color: '#2563eb', weight: 2.5, fillOpacity: 0.2 }).addTo(simLayerGroup);
    bounds.push(polyLayer.getBounds());
  }
  if (hasCoords) {
    L.marker([lat, lon]).bindPopup('📍 موقعیت آگهی').addTo(simLayerGroup).openPopup();
    bounds.push(L.latLngBounds([[lat, lon], [lat, lon]]));
  }

  setTimeout(() => {
    simMap.invalidateSize();
    if (bounds.length > 0) {
      const combined = bounds[0];
      for (let i = 1; i < bounds.length; i++) combined.extend(bounds[i]);
      simMap.fitBounds(combined, { padding: [30, 30], maxZoom: 15 });
    }
  }, 150);
}

function sanitizeTelegramHtmlPreview(rawHtml) {
  return escapeHtml(rawHtml)
    .replace(/&lt;b&gt;/g, '<b>')
    .replace(/&lt;\/b&gt;/g, '</b>')
    .replace(/&lt;i&gt;/g, '<i>')
    .replace(/&lt;\/i&gt;/g, '</i>')
    .replace(/&lt;code&gt;/g, '<code>')
    .replace(/&lt;\/code&gt;/g, '</code>')
    .replace(/&lt;a href=&quot;(https?:\/\/[^&]+)&quot;&gt;/g, '<a href="$1" target="_blank" rel="noopener noreferrer" style="color:#38bdf8; text-decoration:underline;">')
    .replace(/&lt;\/a&gt;/g, '</a>')
    .replace(/\n/g, '<br/>');
}

async function runSimulation() {
  const rawToken = parseSimulatorTokenInput(document.getElementById('sim-token').value);
  if (!rawToken) {
    notify('لطفاً توکن یا آدرس یک آگهی در دیوار یا شیپور را وارد کنید.');
    return;
  }

  const ruleId = document.getElementById('sim-rule-id')?.value || undefined;
  const payload = {
    token: rawToken,
    rule_id: ruleId,
    deal_type: document.getElementById('sim-deal-type').value,
    max_budget: Number(document.getElementById('sim-max-budget').value),
    min_area: Number(document.getElementById('sim-min-area').value),
    max_area: Number(document.getElementById('sim-max-area').value),
    tolerance_pct: 0.15,
    min_match_score: Number(document.getElementById('sim-min-score').value),
    max_post_age_hours: Number(document.getElementById('sim-max-age').value) || 24,
    exclude_agency: document.getElementById('sim-exclude-agency').checked ? 1 : 0,
    show_btn_divar: document.getElementById('sim-btn-divar').checked ? 1 : 0,
    show_btn_map: document.getElementById('sim-btn-map').checked ? 1 : 0,
    show_btn_score: document.getElementById('sim-btn-score').checked ? 1 : 0,
    show_btn_contact: document.getElementById('sim-btn-contact').checked ? 1 : 0
  };

  try {
    notify('در حال استخراج اطلاعات آگهی و ارزیابی...');
    const res = await apiCall('/api/admin/test-score', { method: 'POST', body: JSON.stringify(payload) });

    document.getElementById('sim-results').style.display = 'block';
    const match = res.matchResult;
    const scoreBox = document.getElementById('sim-score-box');
    scoreBox.textContent = (Number(match.score) || 0) + '٪';
    scoreBox.className = 'score-box ' + (match.eligible ? 'pass' : 'fail');

    const defaultTitle = res.ad.source === 'sheypoor' ? 'آگهی شیپور' : 'آگهی دیوار';
    document.getElementById('sim-title').textContent = res.ad.title || defaultTitle;
    const statusEl = document.getElementById('sim-status-text');
    if (match.eligible) {
      statusEl.textContent = '✅ واجد شرایط ارسال به کانال (تطابق کامل)';
      statusEl.style.color = 'var(--success)';
    } else {
      statusEl.textContent = '❌ رد شده در فیلتر: ' + (match.reasons || []).join('، ');
      statusEl.style.color = 'var(--danger)';
    }

    document.getElementById('sim-score-budget').textContent = (match.budgetScore || 0) + ' / 35';
    document.getElementById('sim-score-area').textContent = (match.areaScore || 0) + ' / 25';
    document.getElementById('sim-score-specs').textContent = (match.specsScore || 0) + ' / 40';

    renderSimulatorMap(res.ad?.latitude, res.ad?.longitude, res.rulePolygonJson);

    const cardBody = res.cardPreview?.body || {};
    const textContent = (cardBody.media && cardBody.media[0]?.caption) || cardBody.caption || cardBody.text || '';

    let photoMarkup = '';
    if (cardBody.media && Array.isArray(cardBody.media)) {
      photoMarkup = '<div style="display:flex; gap:6px; overflow-x:auto; margin-bottom:12px; padding-bottom:6px;">' +
        cardBody.media.map(m => '<img src="' + safeExternalUrl(m.media) + '" style="height:150px; border-radius:8px; object-fit:cover; border:1px solid #cbd5e1;" />').join('') +
        '</div>';
    } else if (cardBody.photo) {
      photoMarkup = '<img src="' + safeExternalUrl(cardBody.photo) + '" style="width:100%; max-height:280px; border-radius:8px; object-fit:cover; margin-bottom:12px; border:1px solid #cbd5e1;" />';
    }

    document.getElementById('sim-telegram-card').innerHTML = photoMarkup + sanitizeTelegramHtmlPreview(textContent);

    const keyboard = cardBody.reply_markup?.inline_keyboard || [];
    let buttonsHtml = '';
    if (keyboard.length > 0) {
      buttonsHtml = '<div style="display:flex; flex-direction:column; gap:6px; margin-top:10px;">';
      for (const row of keyboard) {
        buttonsHtml += '<div style="display:flex; gap:6px; flex-wrap:wrap;">';
        for (const btn of row) {
          const hrefAttr = btn.url
            ? 'href="' + safeExternalUrl(btn.url) + '" target="_blank" rel="noopener noreferrer"'
            : 'href="javascript:void(0)"';
          buttonsHtml += '<a ' + hrefAttr + ' class="telegram-btn-preview" style="flex:1; min-width:130px; text-align:center;">' + escapeHtml(btn.text) + '</a>';
        }
        buttonsHtml += '</div>';
      }
      buttonsHtml += '</div>';
    }
    document.getElementById('sim-telegram-link').innerHTML = buttonsHtml;
    notify('تحلیل و ارزیابی آگهی انجام شد.');
  } catch (err) {
    notify('خطا در ارزیابی آگهی: ' + err.message);
  }
}
