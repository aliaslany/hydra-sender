import { AuthContext, Env } from '../types';
import { getSuperAdminIds } from '../utils/network';

const ALLOWED_ADMIN_ORIGINS = [
  'https://hydra-bot.a77aslani.workers.dev',
  'https://hydra.startstar.ir',
  'https://web.telegram.org',
  'https://t.me'
];

export function isAllowedAdminOrigin(origin: string | null, requestUrl?: string): boolean {
  if (!origin) return false;
  if (ALLOWED_ADMIN_ORIGINS.includes(origin)) return true;
  if (requestUrl) {
    try {
      if (new URL(requestUrl).origin === origin) return true;
    } catch {}
  }
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

/**
 * Builds strict CORS headers for private Admin endpoints or permissive CORS for public read/lead endpoints.
 */
export function buildCorsHeaders(
  request: Request,
  options?: { publicEndpoint?: boolean }
): Record<string, string> {
  if (options?.publicEndpoint) {
    return {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };
  }

  const origin = request.headers.get('Origin');
  const allowOrigin = isAllowedAdminOrigin(origin, request.url)
    ? origin!
    : 'https://hydra-bot.a77aslani.workers.dev';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Telegram-Init-Data'
  };
}

export function jsonWithCors(
  data: any,
  request: Request,
  status = 200,
  extraHeaders?: Record<string, string>,
  publicEndpoint = false
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(request, { publicEndpoint }),
      ...(extraHeaders || {})
    }
  });
}

/**
 * Constant-time UTF-8 string comparison preventing secret timing side-channels.
 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0 && maxLen > 0;
}

async function hmacSha256(keyBytes: Uint8Array, message: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface VerifiedTelegramUser {
  telegramId: number;
  username?: string;
  fullName?: string;
  authDate: number;
}

/**
 * Verifies a Telegram WebApp initData query string per Telegram Mini App HMAC-SHA256 spec.
 */
export async function verifyTelegramInitData(
  initDataRaw: string,
  botToken: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<VerifiedTelegramUser | null> {
  if (!initDataRaw || !botToken) return null;

  const params = new URLSearchParams(initDataRaw);
  const hash = params.get('hash');
  const authDate = parseInt(params.get('auth_date') || '0', 10);
  if (!hash || !authDate || (nowSec - authDate) > 86400 || (authDate - nowSec) > 300) {
    return null;
  }

  const pairs: string[] = [];
  params.forEach((value, key) => {
    if (key !== 'hash') pairs.push(`${key}=${value}`);
  });
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = await hmacSha256(new TextEncoder().encode('WebAppData'), botToken);
  const expectedHex = toHex(await hmacSha256(new Uint8Array(secretKey), dataCheckString));
  if (!timingSafeEqualStr(expectedHex.toLowerCase(), hash.toLowerCase())) {
    return null;
  }

  const rawUser = params.get('user');
  if (!rawUser) return null;
  try {
    const userObj: any = JSON.parse(rawUser);
    const telegramId = Number(userObj?.id);
    if (!telegramId || isNaN(telegramId)) return null;
    const fullName = [userObj?.first_name, userObj?.last_name].filter(Boolean).join(' ').trim() || undefined;
    return {
      telegramId,
      username: userObj?.username ? String(userObj.username) : undefined,
      fullName,
      authDate
    };
  } catch {
    return null;
  }
}

/**
 * Authenticates Admin API requests using either ADMIN_MASTER_TOKEN or verified Telegram Mini App initData.
 */
export async function authenticateAdminRequest(
  request: Request,
  env: Env
): Promise<{ auth?: AuthContext; errorResponse?: Response }> {
  const authHeader = request.headers.get('Authorization') || '';
  const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (bearerToken && env.ADMIN_MASTER_TOKEN && timingSafeEqualStr(bearerToken, env.ADMIN_MASTER_TOKEN)) {
    return {
      auth: {
        userId: 1000000,
        role: 'SUPERADMIN',
        isSuperAdmin: true,
        authMethod: 'master_token'
      }
    };
  }

  const initData = (request.headers.get('X-Telegram-Init-Data') || '').trim();
  if (initData && env.BOT_TOKEN) {
    const verified = await verifyTelegramInitData(initData, env.BOT_TOKEN);
    if (verified) {
      const superIds = getSuperAdminIds(env);
      const isEnvSuper = superIds.includes(verified.telegramId);
      const dbUser: any = await env.DB.prepare(
        `SELECT telegram_id, role, is_banned FROM users WHERE telegram_id = ?`
      ).bind(verified.telegramId).first();

      if (dbUser && Number(dbUser.is_banned) === 1) {
        return { errorResponse: jsonWithCors({ error: 'حساب کاربری مسدود شده است' }, request, 403) };
      }

      const role: AuthContext['role'] = isEnvSuper
        ? 'SUPERADMIN'
        : ((dbUser?.role as AuthContext['role']) || 'USER');

      if (!dbUser) {
        await env.DB.prepare(
          `INSERT INTO users (telegram_id, username, full_name, role) VALUES (?, ?, ?, ?) ON CONFLICT(telegram_id) DO NOTHING`
        ).bind(verified.telegramId, verified.username || null, verified.fullName || 'کاربر', role).run();
      }

      return {
        auth: {
          userId: verified.telegramId,
          role,
          isSuperAdmin: role === 'SUPERADMIN',
          authMethod: 'telegram_webapp'
        }
      };
    }
  }

  return {
    errorResponse: jsonWithCors({ error: 'Unauthorized: Valid ADMIN_MASTER_TOKEN or Telegram WebApp initData required' }, request, 401)
  };
}
