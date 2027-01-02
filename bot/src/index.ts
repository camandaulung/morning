// Caman — Cloudflare Worker entry.
// Only: webhook shell (health check, secret verify, JSON parse) + dispatch to router.

import type { Env } from './types';
import type { TgUpdate } from './telegram-types';
import { assertEnv } from './env-guard';
import { handleUpdate } from './router';
import { digestChat } from './digest-chat';
import { deliverReply, type ChatReply } from './handlers/chat-handler';
import { checkReplyKey } from './reply-key';
import { MINUTE_CRON, runReminders } from './home';
import { runCron } from './cron-runner';

export default {
  // Cron trigger (Kiểu A): 9h VN (morning) + 22h VN (evening) — dispatch
  // morning.yml + alert owner on failure (see cron-runner.ts). Never throws.
  // Every minute: reminders (home.ts).
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    if (event.cron === MINUTE_CRON) {
      ctx.waitUntil(runReminders(env, event.scheduledTime).catch(e => console.error('[reminders]', e)));
      return;
    }
    ctx.waitUntil(runCron(env, event.cron, new Date(event.scheduledTime)));
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      assertEnv(env);
    } catch (e) {
      console.error('[env]', e instanceof Error ? e.message : e);
      return new Response('server misconfigured', { status: 500 });
    }

    const url = new URL(request.url);

    // Health check
    if (request.method === 'GET' && url.pathname === '/') {
      return new Response(`caman-bot up. hooked to https://t.me/${env.BOT_USERNAME}`, { status: 200 });
    }

    // morning.yml asks where the digest goes (see digest-chat.ts)
    if (request.method === 'GET' && url.pathname === '/digest-chat') {
      if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TELEGRAM_WEBHOOK_SECRET) {
        return new Response('forbidden', { status: 403 });
      }
      return new Response(await digestChat(env), { headers: { 'cache-control': 'no-store' } });
    }

    // chat.yml hands back Claude's answer (see chat-handler.ts)
    if (request.method === 'POST' && url.pathname === '/chat-reply') {
      const r = await request.json().catch(() => ({})) as ChatReply;
      if (!await checkReplyKey(env, r.reply_key, r.chat_id, r.user_id ?? '')) return new Response('forbidden', { status: 403 });
      await deliverReply(env, r);
      return new Response('ok');
    }

    if (url.pathname !== '/webhook' || request.method !== 'POST') {
      return new Response('Not found', { status: 404 });
    }

    // Verify Telegram webhook secret
    const gotSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
    if (env.TELEGRAM_WEBHOOK_SECRET && gotSecret !== env.TELEGRAM_WEBHOOK_SECRET) {
      return new Response('forbidden', { status: 403 });
    }

    let update: TgUpdate;
    try { update = await request.json() as TgUpdate; }
    catch { return new Response('bad json', { status: 400 }); }

    // Fire and forget — return 200 fast so Telegram doesn't retry
    ctx.waitUntil(handleUpdate(update, env).catch(e => console.error('[handle]', e)));
    return new Response('ok', { status: 200 });
  },
};
