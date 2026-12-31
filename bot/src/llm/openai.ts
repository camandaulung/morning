// OpenAI wrapper: whisper (voice)
import { fetchWithTimeout } from '../http';

const AUDIO_URL  = 'https://api.openai.com/v1/audio/transcriptions';

const AUDIO_TIMEOUT_MS = 20000;

interface WhisperResp { text?: string; error?: { message: string }; }

// Transcribe voice/audio → text. audioBlob is fetched Telegram file (OGG usually).
export async function openaiTranscribe(
  apiKey: string, model: string, audioBlob: Blob, filename = 'voice.ogg',
): Promise<string | null> {
  try {
    const form = new FormData();
    form.append('file', audioBlob, filename);
    form.append('model', model);
    form.append('language', 'vi');
    const r = await fetchWithTimeout(AUDIO_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}` },
      body: form,
    }, AUDIO_TIMEOUT_MS);
    const j = await r.json() as WhisperResp;
    if (j.error) { console.error('[whisper]', j.error.message); return null; }
    return j.text?.trim() || null;
  } catch (e) {
    console.error('[whisper] fetch error:', e);
    return null;
  }
}
