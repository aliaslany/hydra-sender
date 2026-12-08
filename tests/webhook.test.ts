import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleTelegramWebhook } from '../src/telegram/webhook';
import { Env } from '../src/types';

describe('Telegram Webhook Handler', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects requests with an invalid webhook secret', async () => {
    const res = await handleTelegramWebhook(
      new Request('https://hydra-bot.a77aslani.workers.dev/webhook/telegram', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': 'wrong-secret' },
        body: '{}'
      }),
      { TELEGRAM_WEBHOOK_SECRET: 'expected-secret' } as Env
    );
    expect(res.status).toBe(401);
  });

  it('handles /start web_PRO_MONTH deep-link payload, logs onboarding lead, and notifies SuperAdmin', async () => {
    const leadBinds: any[] = [];
    const sentTgBodies: any[] = [];

    const mockDb = {
      prepare(sql: string) {
        let binds: any[] = [];
        const stmt: any = {
          bind(...args: any[]) {
            binds = args;
            return stmt;
          },
          async first() {
            return null;
          },
          async run() {
            if (sql.includes('INSERT INTO onboarding_leads')) leadBinds.push(binds);
            return { success: true };
          }
        };
        return stmt;
      }
    } as unknown as D1Database;

    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sentTgBodies.push(JSON.parse(String(init.body || '{}')));
      return { ok: true, json: async () => ({ ok: true }) };
    }));

    const res = await handleTelegramWebhook(
      new Request('https://hydra-bot.a77aslani.workers.dev/webhook/telegram', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': 'sec' },
        body: JSON.stringify({
          message: {
            chat: { id: 888001, type: 'private' },
            from: { id: 888001, username: 'test_buyer', first_name: 'سارا' },
            text: '/start web_PRO_MONTH_823_@aliabadmelk'
          }
        })
      }),
      {
        DB: mockDb,
        BOT_TOKEN: 'bot-tok',
        TELEGRAM_WEBHOOK_SECRET: 'sec',
        SUPERADMIN_TELEGRAM_IDS: '1000000'
      } as unknown as Env
    );

    expect(res.status).toBe(200);
    expect(leadBinds.length).toBe(1);
    expect(leadBinds[0][4]).toBe('PRO_MONTH');

    const superAdminAlert = sentTgBodies.find((b) => b.chat_id === 1000000);
    expect(superAdminAlert).toBeDefined();
    expect(superAdminAlert.text).toContain('PRO_MONTH');

    const userWelcome = sentTgBodies.find((b) => b.chat_id === 888001);
    expect(userWelcome).toBeDefined();
    expect(userWelcome.reply_markup.inline_keyboard[0][0].web_app.url).toContain('/admin/');
  });
});
