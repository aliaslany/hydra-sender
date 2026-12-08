import { Env } from '../types';

const DEFAULT_RETRY_STATUSES = [502, 503, 504];

/**
 * Fetches an upstream URL and performs at most one short-delay retry when receiving
 * transient gateway status codes (502/503/504), notifying onRetry if retried.
 */
export async function fetchWithTransientRetry(
  url: string,
  init: RequestInit,
  opts?: { onRetry?: () => void; retryStatuses?: number[]; retryDelayMs?: number }
): Promise<Response> {
  const retryStatuses = opts?.retryStatuses || DEFAULT_RETRY_STATUSES;
  const retryDelayMs = opts?.retryDelayMs ?? 120;

  const res = await fetch(url, init);
  if (!retryStatuses.includes(res.status)) {
    return res;
  }

  if (retryDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  }
  opts?.onRetry?.();
  return fetch(url, init);
}

/**
 * Parses comma-separated SUPERADMIN_TELEGRAM_IDS from Worker environment variables.
 */
export function getSuperAdminIds(env: Env): number[] {
  return (env.SUPERADMIN_TELEGRAM_IDS || '')
    .split(',')
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => !isNaN(n) && n > 0);
}

/**
 * Sends a non-blocking alert notification to configured Telegram SuperAdmins.
 * Failures are swallowed so alerting never interrupts primary request handling.
 */
export async function notifySuperAdmins(
  env: Env,
  htmlMessage: string,
  onAttempt?: () => void
): Promise<void> {
  if (!env.BOT_TOKEN) return;
  const ids = getSuperAdminIds(env);
  if (ids.length === 0) return;

  for (const chatId of ids) {
    try {
      onAttempt?.();
      await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: htmlMessage,
          parse_mode: 'HTML',
          disable_web_page_preview: true
        })
      });
    } catch {
      // Never break caller flow on alerting failures
    }
  }
}
