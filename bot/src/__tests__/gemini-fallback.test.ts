import { describe, it, expect, vi, afterEach } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('gemini generate() config fallbacks', () => {
  it('moves to the next model on a retired-model 404 and never asks for it again', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('gemini-2.5-flash')) {
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND', message: 'This model models/gemini-2.5-flash is no longer available to new users.' } }));
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    }));
    const { geminiChat } = await import('../llm/gemini');
    expect(await geminiChat('k', 'gemini-2.5-flash', 'sys', [], 'hi')).toBe('ok');
    expect(await geminiChat('k', 'gemini-2.5-flash', 'sys', [], 'hi again')).toBe('ok');
    expect(urls.map(u => u.split('/models/')[1])).toEqual([
      'gemini-2.5-flash:generateContent', 'gemini-3.5-flash-lite:generateContent', 'gemini-3.5-flash-lite:generateContent',
    ]);
  });

  it('sends the key in a header, not the URL', async () => {
    let init: RequestInit | undefined; let url = '';
    vi.stubGlobal('fetch', vi.fn(async (u: string, i: RequestInit) => { url = u; init = i;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })); }));
    const { geminiChat } = await import('../llm/gemini');
    await geminiChat('secret-key', 'gemini-3.8-flash', 'sys', [], 'hi');
    expect(url).not.toContain('secret-key');
    expect((init!.headers as Record<string, string>)['x-goog-api-key']).toBe('secret-key');
  });

  it('drops thinkingConfig when the model rejects it', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, i: RequestInit) => {
      const b = JSON.parse(String(i.body)); bodies.push(b);
      if (b.generationConfig?.thinkingConfig) {
        return new Response(JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'thinkingBudget is not supported; use thinkingLevel' } }));
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'done' }] } }] }));
    }));
    const { geminiAgent } = await import('../llm/gemini');
    expect(await geminiAgent('k', 'gemini-3.8-flash', 'sys', [], 'hi', [], () => ({}))).toBe('done');
    expect(bodies).toHaveLength(2);
    expect(bodies[1].generationConfig.thinkingConfig).toBeUndefined();
  });
});

describe('gemini generate() overload', () => {
  it('moves to the next model when the daily quota of one is used up', async () => {
    const models: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const m = url.split('/models/')[1].split(':')[0]; models.push(m);
      if (m !== 'gemini-3.8-flash') return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota' } }));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    }));
    const { geminiChat } = await import('../llm/gemini');
    expect(await geminiChat('k', 'gemini-3.5-flash-lite', 's', [], 'hi')).toBe('ok');
    expect(models).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']);
  });

  it('returns null after one request per model when every model fails', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'high demand' } })));
    vi.stubGlobal('fetch', f);
    const { geminiChat } = await import('../llm/gemini');
    expect(await geminiChat('k', 'gemini-3.5-flash-lite', 's', [], 'hi')).toBeNull();
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('retries a 503 on the lite model for that request only', async () => {
    const models: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const m = url.split('/models/')[1].split(':')[0]; models.push(m);
      if (m === 'gemini-3.8-flash') return new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'high demand' } }));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'lite ok' }] } }] }));
    }));
    const { geminiChat } = await import('../llm/gemini');
    expect(await geminiChat('k', 'gemini-3.8-flash', 's', [], 'hi')).toBe('lite ok');
    await geminiChat('k', 'gemini-3.8-flash', 's', [], 'hi');
    expect(models).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']);
  });
});
