import { describe, expect, it } from 'vitest';
import { buildCorsHeaders, timingSafeEqualStr, verifyTelegramInitData } from '../src/api/auth';
import { handleAdminApi } from '../src/api/admin';
import { handlePublicApi } from '../src/api/public';
import { Env } from '../src/types';

async function buildSignedInitData(userObj: Record<string, any>, botToken: string, authDate: number): Promise<string> {
  const params = new URLSearchParams();
  params.set('auth_date', String(authDate));
  params.set('query_id', 'AAHdF6IQAAAAAN0XohDhrOrc');
  params.set('user', JSON.stringify(userObj));

  const pairs: string[] = [];
  params.forEach((v, k) => pairs.push(`${k}=${v}`));
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const enc = new TextEncoder();
  const webAppKey = await crypto.subtle.importKey('raw', enc.encode('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secretBytes = await crypto.subtle.sign('HMAC', webAppKey, enc.encode(botToken));
  const hmacKey = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', hmacKey, enc.encode(dataCheckString));
  const hashHex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
  params.set('hash', hashHex);
  return params.toString();
}

function makeFakeDb(handlers?: { onQuery?: (sql: string, binds: any[]) => any }) {
  return {
    prepare(sql: string) {
      let currentBinds: any[] = [];
      const stmt: any = {
        bind(...args: any[]) {
          currentBinds = args;
          return stmt;
        },
        async first() {
          return handlers?.onQuery ? handlers.onQuery(sql, currentBinds) : null;
        },
        async all() {
          const r = handlers?.onQuery ? handlers.onQuery(sql, currentBinds) : null;
          return r && Array.isArray(r.results) ? r : { results: [] };
        },
        async run() {
          if (handlers?.onQuery) handlers.onQuery(sql, currentBinds);
          return { success: true, meta: { changes: 1 } };
        }
      };
      return stmt;
    },
    async batch(stmts: any[]) {
      const out = [];
      for (const s of stmts) {
        out.push(await s.all());
      }
      return out;
    }
  } as unknown as D1Database;
}

describe('Auth, CORS, Scoped Admin API & Public Stats API', () => {
  it('validates constant-time strings and CORS origin restrictions cleanly', () => {
    expect(timingSafeEqualStr('secret123', 'secret123')).toBe(true);
    expect(timingSafeEqualStr('secret123', 'secret124')).toBe(false);
    expect(timingSafeEqualStr('', '')).toBe(false);

    const trustedReq = new Request('https://hydra-bot.a77aslani.workers.dev/api/admin/overview', {
      headers: { Origin: 'https://hydra.startstar.ir' }
    });
    expect(buildCorsHeaders(trustedReq)['Access-Control-Allow-Origin']).toBe('https://hydra.startstar.ir');

    const untrustedReq = new Request('https://hydra-bot.a77aslani.workers.dev/api/admin/overview', {
      headers: { Origin: 'https://evil.example.com' }
    });
    expect(buildCorsHeaders(untrustedReq)['Access-Control-Allow-Origin']).toBe('https://hydra-bot.a77aslani.workers.dev');
  });

  it('verifies signed Telegram WebApp initData and rejects tampered or stale signatures', async () => {
    const botToken = '123456:ABC-DEF1234';
    const now = Math.floor(Date.now() / 1000);
    const signed = await buildSignedInitData({ id: 777888, first_name: 'Ali', username: 'aliaslanik' }, botToken, now);

    const valid = await verifyTelegramInitData(signed, botToken, now);
    expect(valid).not.toBeNull();
    expect(valid!.telegramId).toBe(777888);
    expect(valid!.username).toBe('aliaslanik');

    const tampered = signed.replace('777888', '999999');
    expect(await verifyTelegramInitData(tampered, botToken, now)).toBeNull();

    const expired = await buildSignedInitData({ id: 777888 }, botToken, now - 90000);
    expect(await verifyTelegramInitData(expired, botToken, now)).toBeNull();
  });

  it('scopes non-SuperAdmin Telegram Mini App users to their own data and blocks /logs with 403', async () => {
    const botToken = '123456:ABC-DEF1234';
    const now = Math.floor(Date.now() / 1000);
    const signed = await buildSignedInitData({ id: 555001, first_name: 'Agent' }, botToken, now);

    const queries: string[] = [];
    const env = {
      DB: makeFakeDb({
        onQuery(sql) {
          queries.push(sql);
          if (sql.includes('FROM users WHERE telegram_id')) {
            return { telegram_id: 555001, role: 'USER', is_banned: 0 };
          }
          return { results: [] };
        }
      }),
      BOT_TOKEN: botToken,
      ADMIN_MASTER_TOKEN: 'master_secret',
      SUPERADMIN_TELEGRAM_IDS: '1000000'
    } as unknown as Env;

    const ovRes = await handleAdminApi(
      new Request('https://hydra-bot.a77aslani.workers.dev/api/admin/overview', {
        headers: { 'X-Telegram-Init-Data': signed }
      }),
      env
    );
    expect(ovRes.status).toBe(200);
    const ovJson: any = await ovRes.json();
    expect(ovJson.auth.isSuperAdmin).toBe(false);
    expect(ovJson.auth.userId).toBe(555001);
    expect(queries.some((q) => q.includes('r.owner_user_id = ?'))).toBe(true);

    const logsRes = await handleAdminApi(
      new Request('https://hydra-bot.a77aslani.workers.dev/api/admin/logs', {
        headers: { 'X-Telegram-Init-Data': signed }
      }),
      env
    );
    expect(logsRes.status).toBe(403);
  });

  it('serves aggregate /api/public/stats and stores website leads in /api/public/leads', async () => {
    const inserts: any[] = [];
    const env = {
      DB: makeFakeDb({
        onQuery(sql, binds) {
          if (sql.includes('SUM(CASE WHEN status')) {
            return {
              results: [{
                delivered_total: 211,
                delivered_today: 8,
                duplicates_prevented: 14,
                price_drops_caught: 2,
                divar_sent: 195,
                sheypoor_sent: 16
              }]
            };
          }
          if (sql.includes('FROM filter_rules')) return { results: [{ cnt: 1 }] };
          if (sql.includes('FROM channels')) return { results: [{ cnt: 1 }] };
          if (sql.includes('INSERT INTO onboarding_leads')) inserts.push(binds);
          return { results: [] };
        }
      })
    } as unknown as Env;

    const statsRes = await handlePublicApi(new Request('https://hydra-bot.a77aslani.workers.dev/api/public/stats'), env);
    expect(statsRes.status).toBe(200);
    const statsJson: any = await statsRes.json();
    expect(statsJson.deliveredTotal).toBe(211);
    expect(statsJson.duplicatesPrevented).toBe(14);
    expect(statsJson.sources.sheypoorSent).toBe(16);

    const leadRes = await handlePublicApi(
      new Request('https://hydra-bot.a77aslani.workers.dev/api/public/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel_chat_id: '@aliabadmelk', city_id: '823', plan_id: 'PRO_MONTH' })
      }),
      env
    );
    expect(leadRes.status).toBe(200);
    expect(inserts.length).toBe(1);
    expect(inserts[0][3]).toBe('PRO_MONTH');
  });
});
