import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { cmdModel, currentModel, MODELS, EFFORTS } from '../edit-model';
import type { Env } from '../types';

function setup(stored?: string) {
  const kv = new Map<string, string>(stored ? [['edit_model', stored]] : []);
  return { ALLOWED_CHAT_IDS: '111,222', STATE: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v); } } } as unknown as Env;
}

describe('/model', () => {
  it('defaults to Opus 5.6 medium', async () => {
    const env = setup();
    expect(await currentModel(env)).toEqual({ model: 'claude-opus-5-6', effort: 'medium' });
    expect(await cmdModel(env, 111, '')).toContain('Opus 5.6 · medium');
  });
  it.each([
    ['sonnet high', 'claude-sonnet-5-6', 'high'], ['HAIKU', 'claude-haiku-5-5', 'medium'], ['max', 'claude-opus-5-6', 'max'],
  ])('%s', async (arg, model, effort) => {
    const env = setup();
    await cmdModel(env, 222, arg);
    expect(await currentModel(env)).toEqual({ model, effort });
  });
  it.each(['gpt', 'opus ultra', 'constructor'])('rejects %s and keeps the setting', async arg => {
    const env = setup();
    expect(await cmdModel(env, 111, arg)).toContain('không hiểu');
    expect((await currentModel(env)).model).toBe('claude-opus-5-6');
  });
  it('refuses strangers', async () => {
    expect(await cmdModel(setup(), 999, 'haiku')).toContain('🔒');
  });
  it.each(['not json', '{"model":"retired","effort":"low"}'])('falls back to the default for %s', async stored => {
    expect((await currentModel(setup(stored))).model).toBe('claude-opus-5-6');
  });
  it.each(['edit.yml', 'chat.yml'])('%s offers the same choices', file => {
    const yml = readFileSync(`../.github/workflows/${file}`, 'utf8');
    for (const v of [...Object.values(MODELS).map(m => m.id), ...EFFORTS]) expect(yml).toContain(`'${v}'`);
  });
});
