import { AuthContext, ChannelBranding, Env, FilterRule, ParsedDivarAd } from '../types';
import { fetchDivarPostDetail } from '../divar/scraper';
import { fetchSheypoorPostDetail } from '../sheypoor/scraper';
import { evaluateAdMatch, normalizeStringArray } from '../engine/scorer';
import { buildTelegramCardPayload } from '../telegram/cardBuilder';
import { authenticateAdminRequest, buildCorsHeaders, jsonWithCors } from './auth';

function normalizeStage2Input(raw: any): Record<string, any> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, any> = { ...raw };
  for (const arrayKey of ['skeleton', 'direction', 'cabinet', 'cooling', 'heating']) {
    if (out[arrayKey] !== undefined && out[arrayKey] !== null) {
      const arr = normalizeStringArray(out[arrayKey]);
      if (arr.length > 0) out[arrayKey] = arr;
      else delete out[arrayKey];
    }
  }
  if (Array.isArray(out.bedrooms)) {
    out.bedrooms = out.bedrooms.map((n: any) => Number(n)).filter((n: number) => !isNaN(n));
    if (out.bedrooms.length === 0) delete out.bedrooms;
  }
  if (out.min_build_year !== undefined) {
    const y = Number(out.min_build_year);
    if (y > 0) out.min_build_year = y;
    else delete out.min_build_year;
  }
  if (Array.isArray(out.floor_range) && out.floor_range.length === 2) {
    const a = Number(out.floor_range[0]);
    const b = Number(out.floor_range[1]);
    if (!isNaN(a) && !isNaN(b) && b >= a) out.floor_range = [a, b];
    else delete out.floor_range;
  }
  return out;
}

function parseBrandingRow(row: any): ChannelBranding | null {
  if (!row) return null;
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.brand_hashtags_json || '[]');
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {}
  return {
    chat_id: row.chat_id,
    title: row.title,
    contact_mobile: row.contact_mobile,
    contact_phone: row.contact_phone,
    office_address: row.office_address,
    brand_hashtags: tags
  };
}

async function resetRuleSyncState(db: D1Database, ruleId: string): Promise<void> {
  await db.batch([
    db.prepare(
      `UPDATE sync_state
       SET phase = 'BACKFILL',
           backfill_queued_count = 0,
           backfill_dispatched_count = 0,
           pagination_cursor_date = null,
           pagination_page = 1,
           sheypoor_page = 1,
           consecutive_errors = 0,
           last_error_msg = null,
           next_retry_at = 0,
           is_auto_paused = 0
       WHERE rule_id = ?`
    ).bind(ruleId),
    db.prepare(
      `DELETE FROM sent_ads WHERE rule_id = ? AND status IN ('SKIPPED', 'FAILED')`
    ).bind(ruleId)
  ]);
}

async function loadOwnedRecord(
  db: D1Database,
  table: 'filter_rules' | 'channels',
  id: string,
  auth: AuthContext
): Promise<{ row: any | null; forbidden: boolean }> {
  const row: any = await db.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first();
  if (!row) return { row: null, forbidden: false };
  if (!auth.isSuperAdmin && Number(row.owner_user_id) !== auth.userId) {
    return { row, forbidden: true };
  }
  return { row, forbidden: false };
}

export async function handleAdminApi(request: Request, env: Env): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
  }

  const json = (data: any, status = 200) => jsonWithCors(data, request, status);
  const { auth, errorResponse } = await authenticateAdminRequest(request, env);
  if (errorResponse || !auth) return errorResponse!;

  const url = new URL(request.url);
  const path = url.pathname;
  const ownerOnly = !auth.isSuperAdmin;

  try {
    // 1. GET /api/admin/overview
    if (path === '/api/admin/overview' && request.method === 'GET') {
      const subSql = ownerOnly
        ? `SELECT COUNT(*) as cnt FROM subscriptions WHERE status = 'ACTIVE' AND user_id = ?`
        : `SELECT COUNT(*) as cnt FROM subscriptions WHERE status = 'ACTIVE'`;
      const chSql = ownerOnly
        ? `SELECT COUNT(*) as cnt FROM channels WHERE is_enabled = 1 AND owner_user_id = ?`
        : `SELECT COUNT(*) as cnt FROM channels WHERE is_enabled = 1`;
      const rulesSql = ownerOnly
        ? `SELECT r.*, c.chat_id, s.phase, s.backfill_target_count, s.backfill_dispatched_count,
                  s.consecutive_errors, s.last_error_msg, s.last_polled_at, s.is_auto_paused, s.next_retry_at
           FROM filter_rules r
           LEFT JOIN channels c ON r.channel_id = c.id
           LEFT JOIN sync_state s ON r.id = s.rule_id
           WHERE r.owner_user_id = ?
           ORDER BY r.created_at DESC`
        : `SELECT r.*, c.chat_id, s.phase, s.backfill_target_count, s.backfill_dispatched_count,
                  s.consecutive_errors, s.last_error_msg, s.last_polled_at, s.is_auto_paused, s.next_retry_at
           FROM filter_rules r
           LEFT JOIN channels c ON r.channel_id = c.id
           LEFT JOIN sync_state s ON r.id = s.rule_id
           ORDER BY r.created_at DESC`;
      const sentSql = ownerOnly
        ? `SELECT COUNT(*) as cnt FROM sent_ads sa JOIN filter_rules r ON sa.rule_id = r.id
           WHERE sa.status = 'SENT' AND sa.sent_at >= unixepoch() - 86400 AND r.owner_user_id = ?`
        : `SELECT COUNT(*) as cnt FROM sent_ads WHERE status = 'SENT' AND sent_at >= unixepoch() - 86400`;
      const recentSql = ownerOnly
        ? `SELECT sa.rule_id, sa.post_token, sa.match_score, sa.status, sa.sent_at, r.name as rule_name, c.chat_id
           FROM sent_ads sa
           JOIN filter_rules r ON sa.rule_id = r.id
           JOIN channels c ON sa.channel_id = c.id
           WHERE r.owner_user_id = ?
           ORDER BY sa.discovered_at DESC
           LIMIT 10`
        : `SELECT sa.rule_id, sa.post_token, sa.match_score, sa.status, sa.sent_at, r.name as rule_name, c.chat_id
           FROM sent_ads sa
           JOIN filter_rules r ON sa.rule_id = r.id
           JOIN channels c ON sa.channel_id = c.id
           ORDER BY sa.discovered_at DESC
           LIMIT 10`;
      const rejectSql = ownerOnly
        ? `SELECT COALESCE(NULLIF(sa.last_error_msg, ''), 'سایر / عدم تطابق معیارها') as reason, COUNT(*) as cnt
           FROM sent_ads sa
           JOIN filter_rules r ON sa.rule_id = r.id
           WHERE sa.status = 'SKIPPED' AND sa.discovered_at >= unixepoch() - 604800 AND r.owner_user_id = ?
           GROUP BY reason
           ORDER BY cnt DESC
           LIMIT 6`
        : `SELECT COALESCE(NULLIF(last_error_msg, ''), 'سایر / عدم تطابق معیارها') as reason, COUNT(*) as cnt
           FROM sent_ads
           WHERE status = 'SKIPPED' AND discovered_at >= unixepoch() - 604800
           GROUP BY reason
           ORDER BY cnt DESC
           LIMIT 6`;

      const bindIfScoped = (sql: string) => ownerOnly ? env.DB.prepare(sql).bind(auth.userId) : env.DB.prepare(sql);
      const [subsCount, chCount, rulesRows, sentToday, recentSentRows, rejectRows] = await env.DB.batch([
        bindIfScoped(subSql),
        bindIfScoped(chSql),
        bindIfScoped(rulesSql),
        bindIfScoped(sentSql),
        bindIfScoped(recentSql),
        bindIfScoped(rejectSql)
      ]);

      const rules = (rulesRows.results || []) as any[];
      const backfillRules = rules.filter((r) => r.phase === 'BACKFILL').length;
      const liveRules = rules.filter((r) => r.phase === 'LIVE').length;
      const errorRules = rules.filter((r) => Number(r.is_auto_paused) === 1 || Number(r.consecutive_errors) > 0).length;

      return json({
        auth,
        overview: {
          activeSubscriptions: (subsCount.results?.[0] as any)?.cnt || 0,
          activeChannels: (chCount.results?.[0] as any)?.cnt || 0,
          backfillRules,
          liveRules,
          errorRules,
          adsSentToday: (sentToday.results?.[0] as any)?.cnt || 0
        },
        rules,
        recentSent: recentSentRows.results || [],
        rejectionBreakdown: rejectRows.results || []
      });
    }

    // 1.5. GET /api/admin/activities (Server-Filtered Endless Scroll & Live Stream)
    if (path === '/api/admin/activities' && request.method === 'GET') {
      const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10));
      const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') || '20', 10)));
      const since = parseInt(url.searchParams.get('since') || '0', 10);
      const statusFilter = (url.searchParams.get('status') || '').toUpperCase().trim();
      const validStatuses = ['SENT', 'QUEUED', 'SKIPPED', 'FAILED'];
      const hasStatusFilter = validStatuses.includes(statusFilter);

      const conditions: string[] = [];
      const baseBinds: any[] = [];
      if (ownerOnly) {
        conditions.push('r.owner_user_id = ?');
        baseBinds.push(auth.userId);
      }
      if (hasStatusFilter) {
        conditions.push('sa.status = ?');
        baseBinds.push(statusFilter);
      }

      if (since > 0) {
        const sinceConds = ['sa.discovered_at > ?', ...conditions];
        const sql = `SELECT sa.rule_id, sa.channel_id, sa.post_token, sa.match_score, sa.status,
                            sa.telegram_message_id, sa.last_error_msg, sa.price_drop_pct, sa.discovered_at, sa.sent_at,
                            r.name as rule_name, c.chat_id
                     FROM sent_ads sa
                     LEFT JOIN filter_rules r ON sa.rule_id = r.id
                     LEFT JOIN channels c ON sa.channel_id = c.id
                     WHERE ${sinceConds.join(' AND ')}
                     ORDER BY sa.discovered_at DESC, sa.rowid DESC
                     LIMIT 50`;
        const recent = await env.DB.prepare(sql).bind(since, ...baseBinds).all();
        return json({ ok: true, activities: recent.results || [], hasMore: false });
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const listSql = `SELECT sa.rule_id, sa.channel_id, sa.post_token, sa.match_score, sa.status,
                              sa.telegram_message_id, sa.last_error_msg, sa.price_drop_pct, sa.discovered_at, sa.sent_at,
                              r.name as rule_name, c.chat_id
                       FROM sent_ads sa
                       LEFT JOIN filter_rules r ON sa.rule_id = r.id
                       LEFT JOIN channels c ON sa.channel_id = c.id
                       ${whereClause}
                       ORDER BY sa.discovered_at DESC, sa.rowid DESC
                       LIMIT ? OFFSET ?`;
      const countSql = `SELECT count(*) as total FROM sent_ads sa LEFT JOIN filter_rules r ON sa.rule_id = r.id ${whereClause}`;

      const [rowsRes, countRes] = await env.DB.batch([
        env.DB.prepare(listSql).bind(...baseBinds, limit, offset),
        env.DB.prepare(countSql).bind(...baseBinds)
      ]);

      const total = Number((countRes.results?.[0] as any)?.total || 0);
      const activities = rowsRes.results || [];
      return json({
        ok: true,
        activities,
        offset,
        limit,
        total,
        hasMore: (offset + activities.length) < total
      });
    }

    // 1.6. POST /api/admin/activities/retry-failed
    if (path === '/api/admin/activities/retry-failed' && request.method === 'POST') {
      const body: any = await request.json().catch(() => ({}));
      if (body.rule_id && body.post_token) {
        const { row, forbidden } = await loadOwnedRecord(env.DB, 'filter_rules', String(body.rule_id), auth);
        if (!row) return json({ error: 'قانون فیلتر یافت نشد' }, 404);
        if (forbidden) return json({ error: 'دسترسی غیرمجاز به فیلتر کاربر دیگر' }, 403);
        const res = await env.DB.prepare(
          `UPDATE sent_ads SET status = 'QUEUED', last_error_msg = NULL WHERE rule_id = ? AND post_token = ? AND status = 'FAILED' AND card_payload_json IS NOT NULL`
        ).bind(String(body.rule_id), String(body.post_token)).run();
        return json({ ok: true, requeued: res.meta?.changes || 0 });
      }
      const cutoff = Math.floor(Date.now() / 1000) - 48 * 3600;
      const scopeSql = ownerOnly ? ` AND rule_id IN (SELECT id FROM filter_rules WHERE owner_user_id = ?)` : '';
      const stmt = ownerOnly
        ? env.DB.prepare(
            `UPDATE sent_ads SET status = 'QUEUED', last_error_msg = NULL
             WHERE status = 'FAILED' AND discovered_at >= ? AND card_payload_json IS NOT NULL${scopeSql}`
          ).bind(cutoff, auth.userId)
        : env.DB.prepare(
            `UPDATE sent_ads SET status = 'QUEUED', last_error_msg = NULL
             WHERE status = 'FAILED' AND discovered_at >= ? AND card_payload_json IS NOT NULL`
          ).bind(cutoff);
      const res = await stmt.run();
      return json({ ok: true, requeued: res.meta?.changes || 0 });
    }

    // 1.7. GET /api/admin/logs & /api/admin/logs/clear & /api/admin/leads (SuperAdmin only)
    if (path === '/api/admin/logs' && request.method === 'GET') {
      if (!auth.isSuperAdmin) return json({ error: 'فقط مدیر ارشد به گزارش‌های سیستمی دسترسی دارد' }, 403);
      const limit = Math.min(100, Math.max(10, parseInt(url.searchParams.get('limit') || '50', 10)));
      const [logsRes, errRulesRes, leadsRes] = await env.DB.batch([
        env.DB.prepare(
          `SELECT l.*, r.name as rule_name
           FROM system_logs l
           LEFT JOIN filter_rules r ON l.rule_id = r.id
           ORDER BY l.id DESC
           LIMIT ?`
        ).bind(limit),
        env.DB.prepare(
          `SELECT r.id, r.name, s.phase, s.consecutive_errors, s.last_error_msg, s.is_auto_paused, s.next_retry_at, c.chat_id
           FROM sync_state s
           JOIN filter_rules r ON s.rule_id = r.id
           LEFT JOIN channels c ON r.channel_id = c.id
           WHERE s.consecutive_errors > 0 OR COALESCE(s.is_auto_paused, 0) = 1 OR s.last_error_msg IS NOT NULL
           ORDER BY s.consecutive_errors DESC`
        ),
        env.DB.prepare(`SELECT * FROM onboarding_leads ORDER BY created_at DESC LIMIT 25`)
      ]);
      return json({
        ok: true,
        logs: logsRes.results || [],
        erroredRules: errRulesRes.results || [],
        leads: leadsRes.results || []
      });
    }

    if (path === '/api/admin/logs/clear' && request.method === 'POST') {
      if (!auth.isSuperAdmin) return json({ error: 'دسترسی غیرمجاز' }, 403);
      await env.DB.prepare(`DELETE FROM system_logs`).run();
      return json({ ok: true });
    }

    if (path === '/api/admin/leads' && request.method === 'GET') {
      if (!auth.isSuperAdmin) return json({ error: 'دسترسی غیرمجاز' }, 403);
      const leadsRes = await env.DB.prepare(`SELECT * FROM onboarding_leads ORDER BY created_at DESC LIMIT 50`).all();
      return json({ ok: true, leads: leadsRes.results || [] });
    }

    // 2. GET & POST /api/admin/rules
    if (path === '/api/admin/rules' && request.method === 'GET') {
      const sql = ownerOnly
        ? `SELECT r.*, c.chat_id, s.phase, s.backfill_target_count, s.backfill_dispatched_count,
                  s.consecutive_errors, s.last_error_msg, s.is_auto_paused, s.next_retry_at
           FROM filter_rules r
           LEFT JOIN channels c ON r.channel_id = c.id
           LEFT JOIN sync_state s ON r.id = s.rule_id
           WHERE r.owner_user_id = ?
           ORDER BY r.created_at DESC`
        : `SELECT r.*, c.chat_id, s.phase, s.backfill_target_count, s.backfill_dispatched_count,
                  s.consecutive_errors, s.last_error_msg, s.is_auto_paused, s.next_retry_at
           FROM filter_rules r
           LEFT JOIN channels c ON r.channel_id = c.id
           LEFT JOIN sync_state s ON r.id = s.rule_id
           ORDER BY r.created_at DESC`;
      const res = ownerOnly
        ? await env.DB.prepare(sql).bind(auth.userId).all()
        : await env.DB.prepare(sql).all();
      return json({ rules: res.results || [] });
    }

    if (path === '/api/admin/rules' && request.method === 'POST') {
      const body: any = await request.json();
      const chatId: string = (body.channel_chat_id || body.chat_id || '@aliabadmelk').trim();
      const ownerId = auth.isSuperAdmin ? (Number(body.owner_user_id) || auth.userId) : auth.userId;
      const ruleId = `rule_${Date.now()}`;

      await env.DB.prepare(
        `INSERT INTO users (telegram_id, role) VALUES (?, ?) ON CONFLICT(telegram_id) DO NOTHING`
      ).bind(ownerId, auth.isSuperAdmin ? 'SUPERADMIN' : 'USER').run();

      let channelId = `ch_${chatId.replace(/[^a-zA-Z0-9]/g, '')}`;
      const existingCh: any = await env.DB.prepare(`SELECT id, owner_user_id FROM channels WHERE chat_id = ?`).bind(chatId).first();
      if (existingCh) {
        if (!auth.isSuperAdmin && Number(existingCh.owner_user_id) !== auth.userId) {
          return json({ error: 'این کانال متعلق به کاربر دیگری است' }, 403);
        }
        channelId = existingCh.id;
        await env.DB.prepare(`UPDATE channels SET is_enabled = 1 WHERE id = ?`).bind(channelId).run();
      } else {
        await env.DB.prepare(
          `INSERT INTO channels (id, owner_user_id, chat_id, title, bot_is_admin, can_post_messages, is_enabled)
           VALUES (?, ?, ?, ?, 1, 1, 1)`
        ).bind(channelId, ownerId, chatId, chatId).run();
      }

      const stage2 = normalizeStage2Input(body.stage2_filters);

      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO filter_rules (
            id, channel_id, owner_user_id, name, is_active,
            city_ids_json, districts_json, deal_type, property_type, divar_category_slug,
            min_budget, max_budget, min_rent, max_rent, min_area, max_area,
            tolerance_pct, min_match_score, stage2_filters_json,
            geo_polygon_json, exclude_agency, max_post_age_hours, negative_keywords_json,
            show_btn_divar, show_btn_map, show_btn_score, show_btn_contact,
            album_followup_buttons, source_divar, source_sheypoor
          ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          ruleId,
          channelId,
          ownerId,
          body.name || 'فیلتر جدید',
          JSON.stringify(body.city_ids || ['823']),
          JSON.stringify(body.districts || []),
          body.deal_type || 'BUY',
          body.property_type || 'APARTMENT',
          body.divar_category_slug || 'apartment-sell',
          Number(body.min_budget) || 0,
          Number(body.max_budget) || 0,
          Number(body.min_rent) || 0,
          Number(body.max_rent) || 0,
          Number(body.min_area) || 0,
          Number(body.max_area) || 0,
          Number(body.tolerance_pct) || 0.15,
          Number(body.min_match_score) || 65,
          JSON.stringify(stage2),
          body.geo_polygon_json || null,
          body.exclude_agency !== undefined ? Number(body.exclude_agency) : 1,
          Number(body.max_post_age_hours) || 24,
          body.negative_keywords ? JSON.stringify(body.negative_keywords) : null,
          body.show_btn_divar !== undefined ? Number(body.show_btn_divar) : 1,
          body.show_btn_map !== undefined ? Number(body.show_btn_map) : 1,
          body.show_btn_score !== undefined ? Number(body.show_btn_score) : 1,
          body.show_btn_contact !== undefined ? Number(body.show_btn_contact) : 1,
          body.album_followup_buttons !== undefined ? Number(body.album_followup_buttons) : 0,
          body.source_divar !== undefined ? Number(body.source_divar) : 1,
          body.source_sheypoor !== undefined ? Number(body.source_sheypoor) : 1
        ),
        env.DB.prepare(
          `INSERT INTO sync_state (rule_id, phase, backfill_target_count) VALUES (?, 'BACKFILL', ?)`
        ).bind(ruleId, Number(body.backfill_target_count) || 30)
      ]);

      return json({ ok: true, rule_id: ruleId });
    }

    // Dedicated Reset Backfill endpoint: POST /api/admin/rules/:id/reset-backfill
    const matchResetBackfill = path.match(/^\/api\/admin\/rules\/([^\/]+)\/reset-backfill$/);
    if (matchResetBackfill && request.method === 'POST') {
      const ruleId = matchResetBackfill[1];
      const { row, forbidden } = await loadOwnedRecord(env.DB, 'filter_rules', ruleId, auth);
      if (!row) return json({ error: 'قانون فیلتر یافت نشد' }, 404);
      if (forbidden) return json({ error: 'دسترسی غیرمجاز' }, 403);
      await resetRuleSyncState(env.DB, ruleId);
      return json({ ok: true, rule_id: ruleId, phase: 'BACKFILL' });
    }

    // Resume Auto-Paused / Errored Rule: POST /api/admin/rules/:id/resume
    const matchRuleResume = path.match(/^\/api\/admin\/rules\/([^\/]+)\/resume$/);
    if (matchRuleResume && request.method === 'POST') {
      const ruleId = matchRuleResume[1];
      const { row, forbidden } = await loadOwnedRecord(env.DB, 'filter_rules', ruleId, auth);
      if (!row) return json({ error: 'قانون فیلتر یافت نشد' }, 404);
      if (forbidden) return json({ error: 'دسترسی غیرمجاز' }, 403);
      await env.DB.prepare(
        `UPDATE sync_state
         SET phase = CASE WHEN phase = 'ERROR' THEN 'LIVE' ELSE phase END,
             pagination_page = 1,
             sheypoor_page = 1,
             consecutive_errors = 0,
             last_error_msg = NULL,
             next_retry_at = 0,
             is_auto_paused = 0
         WHERE rule_id = ?`
      ).bind(ruleId).run();
      return json({ ok: true, rule_id: ruleId });
    }

    // Edit Rule: PUT /api/admin/rules/:id
    const matchRuleId = path.match(/^\/api\/admin\/rules\/([^\/]+)$/);
    if (matchRuleId && request.method === 'PUT') {
      const ruleId = matchRuleId[1];
      const body: any = await request.json();

      const { row: existing, forbidden } = await loadOwnedRecord(env.DB, 'filter_rules', ruleId, auth);
      if (!existing) return json({ error: 'قانون فیلتر یافت نشد' }, 404);
      if (forbidden) return json({ error: 'دسترسی غیرمجاز' }, 403);

      if (body.reset_backfill === true && !body.name) {
        await resetRuleSyncState(env.DB, ruleId);
        return json({ ok: true, rule_id: ruleId, phase: 'BACKFILL' });
      }

      let updatedChannelId = existing.channel_id;
      if (body.channel_chat_id) {
        const newChatId = body.channel_chat_id.trim();
        const existingCh: any = await env.DB.prepare(`SELECT id, owner_user_id FROM channels WHERE chat_id = ?`).bind(newChatId).first();
        if (existingCh) {
          if (!auth.isSuperAdmin && Number(existingCh.owner_user_id) !== auth.userId) {
            return json({ error: 'این کانال متعلق به کاربر دیگری است' }, 403);
          }
          updatedChannelId = existingCh.id;
          await env.DB.prepare(`UPDATE channels SET is_enabled = 1 WHERE id = ?`).bind(updatedChannelId).run();
        } else {
          updatedChannelId = `ch_${newChatId.replace(/[^a-zA-Z0-9]/g, '')}`;
          await env.DB.prepare(
            `INSERT INTO channels (id, owner_user_id, chat_id, title, bot_is_admin, can_post_messages, is_enabled)
             VALUES (?, ?, ?, ?, 1, 1, 1) ON CONFLICT(chat_id) DO UPDATE SET is_enabled=1`
          ).bind(updatedChannelId, existing.owner_user_id || auth.userId, newChatId, newChatId).run();
        }
      }

      const stage2Json = body.stage2_filters
        ? JSON.stringify(normalizeStage2Input(body.stage2_filters))
        : (existing.stage2_filters_json ?? '{}');

      const updateStmts: D1PreparedStatement[] = [
        env.DB.prepare(
          `UPDATE filter_rules SET
            channel_id = ?,
            name = ?,
            divar_category_slug = ?,
            deal_type = ?,
            property_type = ?,
            city_ids_json = ?,
            districts_json = ?,
            min_budget = ?,
            max_budget = ?,
            min_rent = ?,
            max_rent = ?,
            min_area = ?,
            max_area = ?,
            tolerance_pct = ?,
            min_match_score = ?,
            stage2_filters_json = ?,
            geo_polygon_json = ?,
            exclude_agency = ?,
            max_post_age_hours = ?,
            negative_keywords_json = ?,
            show_btn_divar = ?,
            show_btn_map = ?,
            show_btn_score = ?,
            show_btn_contact = ?,
            album_followup_buttons = ?,
            source_divar = ?,
            source_sheypoor = ?,
            updated_at = unixepoch()
          WHERE id = ?`
        ).bind(
          updatedChannelId,
          body.name || existing.name,
          body.divar_category_slug || existing.divar_category_slug,
          body.deal_type || existing.deal_type,
          body.property_type || existing.property_type,
          body.city_ids ? JSON.stringify(body.city_ids) : (existing.city_ids_json || '["823"]'),
          body.districts ? JSON.stringify(body.districts) : (existing.districts_json || '[]'),
          body.min_budget !== undefined ? (Number(body.min_budget) || 0) : (Number(existing.min_budget) || 0),
          body.max_budget !== undefined ? (Number(body.max_budget) || 0) : (Number(existing.max_budget) || 0),
          body.min_rent !== undefined ? (Number(body.min_rent) || 0) : (Number(existing.min_rent) || 0),
          body.max_rent !== undefined ? (Number(body.max_rent) || 0) : (Number(existing.max_rent) || 0),
          body.min_area !== undefined ? (Number(body.min_area) || 0) : (Number(existing.min_area) || 0),
          body.max_area !== undefined ? (Number(body.max_area) || 0) : (Number(existing.max_area) || 0),
          body.tolerance_pct !== undefined ? (Number(body.tolerance_pct) || 0.15) : (Number(existing.tolerance_pct) || 0.15),
          body.min_match_score !== undefined ? (Number(body.min_match_score) || 65) : (Number(existing.min_match_score) || 65),
          stage2Json,
          body.geo_polygon_json !== undefined ? (body.geo_polygon_json || null) : (existing.geo_polygon_json ?? null),
          body.exclude_agency !== undefined ? Number(body.exclude_agency) : (Number(existing.exclude_agency) ?? 1),
          body.max_post_age_hours !== undefined ? (Number(body.max_post_age_hours) || 24) : (Number(existing.max_post_age_hours) || 24),
          body.negative_keywords ? JSON.stringify(body.negative_keywords) : (existing.negative_keywords_json ?? null),
          body.show_btn_divar !== undefined ? Number(body.show_btn_divar) : (Number(existing.show_btn_divar) ?? 1),
          body.show_btn_map !== undefined ? Number(body.show_btn_map) : (Number(existing.show_btn_map) ?? 1),
          body.show_btn_score !== undefined ? Number(body.show_btn_score) : (Number(existing.show_btn_score) ?? 1),
          body.show_btn_contact !== undefined ? Number(body.show_btn_contact) : (Number(existing.show_btn_contact) ?? 1),
          body.album_followup_buttons !== undefined ? Number(body.album_followup_buttons) : (Number(existing.album_followup_buttons) || 0),
          body.source_divar !== undefined ? Number(body.source_divar) : (existing.source_divar !== undefined ? Number(existing.source_divar) : 1),
          body.source_sheypoor !== undefined ? Number(body.source_sheypoor) : (existing.source_sheypoor !== undefined ? Number(existing.source_sheypoor) : 1),
          ruleId
        )
      ];

      if (updatedChannelId !== existing.channel_id) {
        updateStmts.push(
          env.DB.prepare(`DELETE FROM sent_ads WHERE rule_id = ? AND status = 'QUEUED'`).bind(ruleId)
        );
      }

      await env.DB.batch(updateStmts);
      if (body.reset_backfill === true) {
        await resetRuleSyncState(env.DB, ruleId);
      }
      return json({ ok: true, rule_id: ruleId });
    }

    // Delete Rule: DELETE /api/admin/rules/:id
    if (matchRuleId && request.method === 'DELETE') {
      const ruleId = matchRuleId[1];
      const { row, forbidden } = await loadOwnedRecord(env.DB, 'filter_rules', ruleId, auth);
      if (!row) return json({ error: 'قانون فیلتر یافت نشد' }, 404);
      if (forbidden) return json({ error: 'دسترسی غیرمجاز' }, 403);
      await env.DB.prepare(`DELETE FROM filter_rules WHERE id = ?`).bind(ruleId).run();
      return json({ ok: true, deleted_rule_id: ruleId });
    }

    // Toggle Rule Status: POST /api/admin/rules/:id/toggle
    const matchRuleToggle = path.match(/^\/api\/admin\/rules\/([^\/]+)\/toggle$/);
    if (matchRuleToggle && request.method === 'POST') {
      const ruleId = matchRuleToggle[1];
      const { row, forbidden } = await loadOwnedRecord(env.DB, 'filter_rules', ruleId, auth);
      if (!row) return json({ error: 'قانون فیلتر یافت نشد' }, 404);
      if (forbidden) return json({ error: 'دسترسی غیرمجاز' }, 403);
      await env.DB.prepare(`UPDATE filter_rules SET is_active = (CASE WHEN is_active = 1 THEN 0 ELSE 1 END) WHERE id = ?`).bind(ruleId).run();
      const updated: any = await env.DB.prepare(`SELECT is_active FROM filter_rules WHERE id = ?`).bind(ruleId).first();
      return json({ ok: true, rule_id: ruleId, is_active: updated?.is_active });
    }

    // 3. Channels Management: GET, POST, PUT, DELETE /api/admin/channels
    if (path === '/api/admin/channels' && request.method === 'GET') {
      const sql = ownerOnly
        ? `SELECT c.*, u.username as owner_username, u.full_name as owner_name,
                  COUNT(r.id) as rule_count
           FROM channels c
           LEFT JOIN users u ON c.owner_user_id = u.telegram_id
           LEFT JOIN filter_rules r ON c.id = r.channel_id
           WHERE c.owner_user_id = ?
           GROUP BY c.id
           ORDER BY c.created_at DESC`
        : `SELECT c.*, u.username as owner_username, u.full_name as owner_name,
                  COUNT(r.id) as rule_count
           FROM channels c
           LEFT JOIN users u ON c.owner_user_id = u.telegram_id
           LEFT JOIN filter_rules r ON c.id = r.channel_id
           GROUP BY c.id
           ORDER BY c.created_at DESC`;
      const res = ownerOnly
        ? await env.DB.prepare(sql).bind(auth.userId).all()
        : await env.DB.prepare(sql).all();
      return json({ channels: res.results || [] });
    }

    if (path === '/api/admin/channels' && request.method === 'POST') {
      const body: any = await request.json();
      const chatId: string = (body.chat_id || '').trim();
      if (!chatId) return json({ error: 'chat_id is required' }, 400);
      const existingCh: any = await env.DB.prepare(`SELECT id, owner_user_id FROM channels WHERE chat_id = ?`).bind(chatId).first();
      if (existingCh && !auth.isSuperAdmin && Number(existingCh.owner_user_id) !== auth.userId) {
        return json({ error: 'این کانال قبلاً توسط کاربر دیگری ثبت شده است' }, 403);
      }

      const channelId = existingCh?.id || `ch_${chatId.replace(/[^a-zA-Z0-9]/g, '')}`;
      const ownerId = auth.isSuperAdmin ? (Number(body.owner_user_id) || auth.userId) : auth.userId;
      const hashtagsJson = Array.isArray(body.brand_hashtags) ? JSON.stringify(body.brand_hashtags) : null;

      await env.DB.batch([
        env.DB.prepare(`INSERT INTO users (telegram_id, role) VALUES (?, ?) ON CONFLICT(telegram_id) DO NOTHING`)
          .bind(ownerId, auth.isSuperAdmin ? 'SUPERADMIN' : 'USER'),
        env.DB.prepare(
          `INSERT INTO channels (id, owner_user_id, chat_id, title, bot_is_admin, can_post_messages, is_enabled, contact_mobile, contact_phone, office_address, brand_hashtags_json)
           VALUES (?, ?, ?, ?, 1, 1, 1, ?, ?, ?, ?)
           ON CONFLICT(chat_id) DO UPDATE SET
             is_enabled = 1,
             title = excluded.title,
             contact_mobile = COALESCE(excluded.contact_mobile, channels.contact_mobile),
             contact_phone = COALESCE(excluded.contact_phone, channels.contact_phone),
             office_address = COALESCE(excluded.office_address, channels.office_address),
             brand_hashtags_json = COALESCE(excluded.brand_hashtags_json, channels.brand_hashtags_json)`
        ).bind(
          channelId,
          ownerId,
          chatId,
          body.title || chatId,
          body.contact_mobile || null,
          body.contact_phone || null,
          body.office_address || null,
          hashtagsJson
        )
      ]);
      return json({ ok: true, channel_id: channelId, chat_id: chatId });
    }

    const matchChannelPut = path.match(/^\/api\/admin\/channels\/([^\/]+)$/);
    if (matchChannelPut && request.method === 'PUT') {
      const chId = matchChannelPut[1];
      const { row, forbidden } = await loadOwnedRecord(env.DB, 'channels', chId, auth);
      if (!row) return json({ error: 'کانال یافت نشد' }, 404);
      if (forbidden) return json({ error: 'دسترسی غیرمجاز' }, 403);

      const body: any = await request.json();
      const hashtagsJson = Array.isArray(body.brand_hashtags) ? JSON.stringify(body.brand_hashtags) : null;
      await env.DB.prepare(
        `UPDATE channels
         SET title = COALESCE(?, title),
             contact_mobile = ?,
             contact_phone = ?,
             office_address = ?,
             brand_hashtags_json = ?
         WHERE id = ?`
      ).bind(
        body.title ? String(body.title).trim() : null,
        body.contact_mobile ? String(body.contact_mobile).trim() : null,
        body.contact_phone ? String(body.contact_phone).trim() : null,
        body.office_address ? String(body.office_address).trim() : null,
        hashtagsJson,
        chId
      ).run();
      return json({ ok: true, channel_id: chId });
    }

    const matchChannelToggle = path.match(/^\/api\/admin\/channels\/([^\/]+)\/toggle$/);
    if (matchChannelToggle && request.method === 'POST') {
      const chId = matchChannelToggle[1];
      const { row, forbidden } = await loadOwnedRecord(env.DB, 'channels', chId, auth);
      if (!row) return json({ error: 'کانال یافت نشد' }, 404);
      if (forbidden) return json({ error: 'دسترسی غیرمجاز' }, 403);
      await env.DB.prepare(`UPDATE channels SET is_enabled = (CASE WHEN is_enabled = 1 THEN 0 ELSE 1 END) WHERE id = ?`).bind(chId).run();
      const updated: any = await env.DB.prepare(`SELECT is_enabled FROM channels WHERE id = ?`).bind(chId).first();
      return json({ ok: true, channel_id: chId, is_enabled: updated?.is_enabled });
    }

    const matchChannelDelete = path.match(/^\/api\/admin\/channels\/([^\/]+)$/);
    if (matchChannelDelete && request.method === 'DELETE') {
      const chId = matchChannelDelete[1];
      const { row, forbidden } = await loadOwnedRecord(env.DB, 'channels', chId, auth);
      if (!row) return json({ error: 'کانال یافت نشد' }, 404);
      if (forbidden) return json({ error: 'دسترسی غیرمجاز' }, 403);
      await env.DB.prepare(`DELETE FROM channels WHERE id = ?`).bind(chId).run();
      return json({ ok: true, deleted_channel_id: chId });
    }

    // 4. Subscriptions & Users Management (SuperAdmin only)
    if (path === '/api/admin/subscriptions' && request.method === 'GET') {
      if (!auth.isSuperAdmin) return json({ error: 'فقط مدیر ارشد به مدیریت اشتراک‌ها دسترسی دارد' }, 403);
      const [usersRes, plansRes] = await env.DB.batch([
        env.DB.prepare(
          `SELECT u.*, s.id as sub_id, s.plan_id, s.status as sub_status, s.starts_at, s.expires_at,
                  s.searches_used_today, s.total_ads_sent, p.name_fa as plan_name, p.daily_ad_quota
           FROM users u
           LEFT JOIN subscriptions s ON s.id = (
             SELECT s2.id FROM subscriptions s2
             WHERE s2.user_id = u.telegram_id AND s2.status = 'ACTIVE'
             ORDER BY s2.expires_at DESC
             LIMIT 1
           )
           LEFT JOIN plans p ON s.plan_id = p.id
           ORDER BY u.created_at DESC`
        ),
        env.DB.prepare(`SELECT * FROM plans WHERE is_active = 1 ORDER BY price_toman ASC`)
      ]);
      return json({ users: usersRes.results || [], plans: plansRes.results || [] });
    }

    if (path === '/api/admin/subscriptions' && request.method === 'POST') {
      if (!auth.isSuperAdmin) return json({ error: 'دسترسی غیرمجاز' }, 403);
      const body: any = await request.json();
      const userId = Number(body.telegram_id);
      if (!userId) return json({ error: 'telegram_id is required' }, 400);
      const planId = body.plan_id || 'PRO_MONTH';
      const durationDays = Number(body.duration_days) || 30;
      const now = Math.floor(Date.now() / 1000);

      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO users (telegram_id, username, full_name, role) VALUES (?, ?, ?, ?)
           ON CONFLICT(telegram_id) DO UPDATE SET role=excluded.role`
        ).bind(userId, body.username || null, body.full_name || 'کاربر', body.role || 'USER'),
        env.DB.prepare(
          `UPDATE subscriptions SET status = 'EXPIRED' WHERE user_id = ? AND status = 'ACTIVE'`
        ).bind(userId),
        env.DB.prepare(
          `INSERT INTO subscriptions (id, user_id, plan_id, status, starts_at, expires_at, max_total_searches)
           VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?)`
        ).bind(`sub_${userId}_${now}`, userId, planId, now, now + durationDays * 86400, body.max_total_searches || null)
      ]);
      return json({ ok: true, user_id: userId, plan_id: planId });
    }

    const matchUserBan = path.match(/^\/api\/admin\/users\/([^\/]+)\/toggle-ban$/);
    if (matchUserBan && request.method === 'POST') {
      if (!auth.isSuperAdmin) return json({ error: 'دسترسی غیرمجاز' }, 403);
      const userId = Number(matchUserBan[1]);
      await env.DB.prepare(`UPDATE users SET is_banned = (CASE WHEN is_banned = 1 THEN 0 ELSE 1 END) WHERE telegram_id = ?`).bind(userId).run();
      const updated: any = await env.DB.prepare(`SELECT is_banned FROM users WHERE telegram_id = ?`).bind(userId).first();
      return json({ ok: true, user_id: userId, is_banned: updated?.is_banned });
    }

    // 5. POST /api/admin/test-score (Live Divar / Sheypoor Simulator)
    if (path === '/api/admin/test-score' && request.method === 'POST') {
      const body: any = await request.json();
      const postToken: string = (body.token || '').trim();
      if (!postToken) return json({ error: 'Token is required' }, 400);

      const ruleRow: any = body.rule_id
        ? await env.DB.prepare(
            `SELECT r.*, c.chat_id as ch_chat_id, c.title as ch_title, c.contact_mobile, c.contact_phone, c.office_address, c.brand_hashtags_json
             FROM filter_rules r
             LEFT JOIN channels c ON r.channel_id = c.id
             WHERE r.id = ?`
          ).bind(body.rule_id).first()
        : null;

      if (body.rule_id && !ruleRow) {
        return json({ error: 'قانون فیلتر یافت نشد' }, 404);
      }
      if (ruleRow && !auth.isSuperAdmin && Number(ruleRow.owner_user_id) !== auth.userId) {
        return json({ error: 'دسترسی غیرمجاز به فیلتر کاربر دیگر' }, 403);
      }

      const baseRule: FilterRule = ruleRow || {
        id: 'test_rule',
        channel_id: 'test_ch',
        owner_user_id: auth.userId,
        name: 'شبیه‌ساز تست',
        is_active: 1,
        city_ids_json: '["823"]',
        districts_json: '[]',
        deal_type: body.deal_type || 'BUY',
        property_type: body.property_type || 'APARTMENT',
        divar_category_slug: body.divar_category_slug || 'apartment-sell',
        min_budget: Number(body.min_budget) || 0,
        max_budget: Number(body.max_budget) || 12000000000,
        min_rent: Number(body.min_rent) || 0,
        max_rent: Number(body.max_rent) || 0,
        allow_rahn_conversion: 1,
        max_price_per_m2: Number(body.max_price_per_m2) || 0,
        min_area: Number(body.min_area) || 85,
        max_area: Number(body.max_area) || 140,
        tolerance_pct: Number(body.tolerance_pct) || 0.15,
        min_match_score: Number(body.min_match_score) || 65,
        stage2_filters_json: JSON.stringify(normalizeStage2Input(body.stage2_filters || { parking: true, elevator: true, storage: true })),
        geo_polygon_json: body.geo_polygon_json || null,
        exclude_agency: body.exclude_agency !== undefined ? Number(body.exclude_agency) : 1,
        max_post_age_hours: Number(body.max_post_age_hours) || 24,
        negative_keywords_json: body.negative_keywords ? JSON.stringify(body.negative_keywords) : null,
        show_btn_divar: body.show_btn_divar !== undefined ? Number(body.show_btn_divar) : 1,
        show_btn_map: body.show_btn_map !== undefined ? Number(body.show_btn_map) : 1,
        show_btn_score: body.show_btn_score !== undefined ? Number(body.show_btn_score) : 1,
        show_btn_contact: body.show_btn_contact !== undefined ? Number(body.show_btn_contact) : 1
      };

      const mockRule: FilterRule = ruleRow
        ? {
            ...baseRule,
            show_btn_divar: body.show_btn_divar !== undefined ? Number(body.show_btn_divar) : baseRule.show_btn_divar,
            show_btn_map: body.show_btn_map !== undefined ? Number(body.show_btn_map) : baseRule.show_btn_map,
            show_btn_score: body.show_btn_score !== undefined ? Number(body.show_btn_score) : baseRule.show_btn_score,
            show_btn_contact: body.show_btn_contact !== undefined ? Number(body.show_btn_contact) : baseRule.show_btn_contact
          }
        : baseRule;

      const isSheypoor = postToken.startsWith('sp_') ||
                         postToken.includes('sheypoor.com') ||
                         (/^\d{6,12}$/.test(postToken.trim()));

      let ad: ParsedDivarAd | null = null;
      if (isSheypoor) {
        const cleanSpId = postToken.replace(/^sp_/, '').match(/\d+/)?.[0] || postToken;
        ad = await fetchSheypoorPostDetail(cleanSpId, mockRule.deal_type, env);
      } else {
        ad = await fetchDivarPostDetail(postToken, mockRule.deal_type, env);
      }

      if (!ad) {
        return json({
          error: isSheypoor
            ? 'آگهی در شیپور یافت نشد یا دسترسی مسدود است'
            : 'آگهی در دیوار یافت نشد یا دسترسی مسدود است'
        }, 404);
      }

      const branding = ruleRow ? parseBrandingRow({ ...ruleRow, chat_id: ruleRow.ch_chat_id }) : null;
      const previewChannel = ruleRow?.ch_chat_id || body.channel_id || '@aliabadmelk';
      const matchResult = evaluateAdMatch(ad, mockRule);
      const cardPreview = buildTelegramCardPayload(ad, matchResult, mockRule, previewChannel, false, branding);

      return json({
        ad,
        matchResult,
        cardPreview,
        rulePolygonJson: mockRule.geo_polygon_json || null
      });
    }

    // 6. Verify Telegram Channel & Bot Admin Permissions (SuperAdmin only)
    if (path === '/api/admin/verify-channel' && request.method === 'GET') {
      if (!auth.isSuperAdmin) return json({ error: 'دسترسی غیرمجاز' }, 403);
      const chatId = (url.searchParams.get('chat_id') || '@aliabadmelk').trim();
      const tgRes = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getChat?chat_id=${encodeURIComponent(chatId)}`);
      const tgJson: any = await tgRes.json();

      let botMemberJson: any = null;
      if (tgJson.ok) {
        const meRes = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getMe`);
        const meJson: any = await meRes.json();
        if (meJson.ok) {
          const memberRes = await fetch(
            `https://api.telegram.org/bot${env.BOT_TOKEN}/getChatMember?chat_id=${encodeURIComponent(chatId)}&user_id=${meJson.result.id}`
          );
          botMemberJson = await memberRes.json();
        }
      }

      return json({ chat_id: chatId, chat: tgJson, bot_member: botMemberJson });
    }

    // 7. Send Test Message to Telegram Channel (SuperAdmin only)
    if (path === '/api/admin/test-channel-message' && request.method === 'POST') {
      if (!auth.isSuperAdmin) return json({ error: 'دسترسی غیرمجاز' }, 403);
      const body: any = await request.json();
      const chatId = (body.chat_id || '@aliabadmelk').trim();
      const msg = body.text || `🤖 <b>تست ارتباط سامانه هوشمند املاک هیدرا</b>\n\n✅ اتصال کانال ${chatId} با موفقیت تأیید شد.\n⏱ زمان: ${new Date().toLocaleTimeString('fa-IR')}`;

      const tgRes = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: msg, parse_mode: 'HTML' })
      });
      const tgJson: any = await tgRes.json();
      return json({ ok: tgRes.ok && tgJson.ok, result: tgJson });
    }

    return json({ error: 'Route not found' }, 404);
  } catch (err: any) {
    return json({ error: err?.message || String(err) }, 500);
  }
}
