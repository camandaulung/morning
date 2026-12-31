// A run gets a key for the one chat and user it was started for, so the runner repo never
// needs the webhook secret: HMAC of chat, user and expiry.
import type { Env } from './types';

const TTL_MS = 2 * 3600 * 1000;

async function sign(env: Env, text: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(env.TELEGRAM_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`reply:${text}`)));
  return [...mac].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function makeReplyKey(env: Env, chatId: string, userId: string, now = Date.now()): Promise<string> {
  const until = String(now + TTL_MS);
  return `${until}.${await sign(env, `${chatId}:${userId}:${until}`)}`;
}

export async function checkReplyKey(env: Env, key: string, chatId: string, userId: string, now = Date.now()): Promise<boolean> {
  const [until, mac = ''] = String(key || '').split('.');
  if (!(Number(until) > now)) return false;
  const want = await sign(env, `${chatId}:${userId}:${until}`);
  let diff = want.length ^ mac.length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ mac.charCodeAt(i);
  return diff === 0;
}
