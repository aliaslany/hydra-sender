import { Env } from '../types';
import { escapeHtml } from '../telegram/cardBuilder';
import { buildCorsHeaders, jsonWithCors } from './auth';
import { notifySuperAdmins } from '../utils/network';

/**
 * Serves read-only aggregate platform metrics (no PII/tokens) for the GitHub Pages site
 * and accepts validated onboarding lead submissions from the website wizard.
 */
export async function handlePublicApi(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(request, { publicEndpoint: true }) });
  }

  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/public/stats' && request.method === 'GET') {
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const [aggSent, ruleCounts, chCounts] = await env.DB.batch([
        env.DB.prepare(
          `SELECT
             SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END) as delivered_total,
             SUM(CASE WHEN status = 'SENT' AND sent_at >= ? THEN 1 ELSE 0 END) as delivered_today,
             SUM(CASE WHEN status = 'SKIPPED' AND last_error_msg = 'Duplicate cross-source property' THEN 1 ELSE 0 END) as duplicates_prevented,
             SUM(CASE WHEN status = 'SENT' AND COALESCE(price_drop_pct, 0) > 0 THEN 1 ELSE 0 END) as price_drops_caught,
             SUM(CASE WHEN status = 'SENT' AND post_token NOT LIKE 'sp_%' THEN 1 ELSE 0 END) as divar_sent,
             SUM(CASE WHEN status = 'SENT' AND post_token LIKE 'sp_%' THEN 1 ELSE 0 END) as sheypoor_sent
           FROM sent_ads`
        ).bind(nowSec - 86400),
        env.DB.prepare(`SELECT COUNT(*) as cnt FROM filter_rules WHERE is_active = 1`),
        env.DB.prepare(`SELECT COUNT(*) as cnt FROM channels WHERE is_enabled = 1`)
      ]);

      const sentRow: any = aggSent.results?.[0] || {};
      return jsonWithCors(
        {
          ok: true,
          deliveredTotal: Number(sentRow.delivered_total) || 0,
          deliveredToday: Number(sentRow.delivered_today) || 0,
          duplicatesPrevented: Number(sentRow.duplicates_prevented) || 0,
          priceDropsCaught: Number(sentRow.price_drops_caught) || 0,
          activeRules: Number((ruleCounts.results?.[0] as any)?.cnt) || 0,
          activeChannels: Number((chCounts.results?.[0] as any)?.cnt) || 0,
          sources: {
            divarSent: Number(sentRow.divar_sent) || 0,
            sheypoorSent: Number(sentRow.sheypoor_sent) || 0
          },
          updatedAt: nowSec
        },
        request,
        200,
        { 'Cache-Control': 'public, max-age=60' },
        true
      );
    } catch (err: any) {
      return jsonWithCors({ error: String(err?.message || 'Stats query failed') }, request, 500, undefined, true);
    }
  }

  if (path === '/api/public/leads' && request.method === 'POST') {
    try {
      const body: any = await request.json().catch(() => null);
      if (!body || typeof body !== 'object') {
        return jsonWithCors({ error: 'Invalid JSON payload' }, request, 400, undefined, true);
      }
      // Silent honeypot drop for bots filling hidden field
      if (body.website) {
        return jsonWithCors({ ok: true, status: 'accepted' }, request, 200, undefined, true);
      }

      const channelChatId = String(body.channel_chat_id || '').trim().slice(0, 64);
      const cityId = String(body.city_id || '823').trim().slice(0, 32);
      const planId = String(body.plan_id || 'FREE_TRIAL').trim().slice(0, 32);
      const phone = String(body.contact_phone || '').trim().slice(0, 32);

      if (!channelChatId && !phone) {
        return jsonWithCors({ error: 'حداقل آیدی کانال یا شماره تماس الزامی است' }, request, 400, undefined, true);
      }

      const leadId = `lead_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await env.DB.prepare(
        `INSERT INTO onboarding_leads (id, channel_chat_id, city_id, plan_id, contact_phone, source, status)
         VALUES (?, ?, ?, ?, ?, 'website', 'NEW')`
      ).bind(leadId, channelChatId || null, cityId, planId, phone || null).run();

      const alertHtml =
        `🌟 <b>درخواست جدید ثبت‌نام از وب‌سایت هیدرا املاک</b>\n` +
        `• پلن: <code>${escapeHtml(planId)}</code>\n` +
        `• شهر: <code>${escapeHtml(cityId)}</code>\n` +
        (channelChatId ? `• کانال: <code>${escapeHtml(channelChatId)}</code>\n` : '') +
        (phone ? `• تماس: <code>${escapeHtml(phone)}</code>` : '');

      const alertPromise = notifySuperAdmins(env, alertHtml);
      if (ctx) ctx.waitUntil(alertPromise);
      else await alertPromise;

      return jsonWithCors({ ok: true, lead_id: leadId }, request, 200, undefined, true);
    } catch (err: any) {
      return jsonWithCors({ error: String(err?.message || 'Lead save failed') }, request, 500, undefined, true);
    }
  }

  return jsonWithCors({ error: 'Public endpoint not found' }, request, 404, undefined, true);
}
