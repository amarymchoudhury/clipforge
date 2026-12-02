import { config } from '../config.ts';

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

/** A JPEG image (base64, no prefix) sent alongside the text. Only for models that accept images. */
export interface ImageInput {
  jpegBase64: string;
}

/** Ask the configured LLM for a JSON answer. Returns the raw text; callers parse and validate it. */
export async function completeJson(system: string, user: string, maxTokens = 6000, images: ImageInput[] = []): Promise<string> {
  const provider = config.LLM_PROVIDER;
  for (let attempt = 0; attempt < 4; attempt++) {
    let res: Response;
    if (provider === 'anthropic') {
      if (!config.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not configured on the backend, so clip analysis is unavailable.');
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': config.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: config.LLM_MODEL,
          max_tokens: maxTokens,
          temperature: 0.3,
          system,
          messages: [
            {
              role: 'user',
              content: images.length
                ? [...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: i.jpegBase64 } })), { type: 'text', text: user }]
                : user,
            },
          ],
        }),
      });
    } else {
      const key = config.LLM_OPENAI_API_KEY ?? config.OPENAI_API_KEY;
      if (!key) throw new Error('LLM_OPENAI_API_KEY (or OPENAI_API_KEY) is not configured on the backend.');
      res = await fetch(`${config.LLM_OPENAI_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: config.LLM_MODEL,
          temperature: 0.3,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            {
              role: 'user',
              content: images.length
                ? [...images.map((i) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${i.jpegBase64}` } })), { type: 'text', text: user }]
                : user,
            },
          ],
        }),
      });
    }

    if (res.ok) {
      const j = (await res.json()) as {
        content?: { type: string; text?: string }[];
        choices?: { message?: { content?: string } }[];
      };
      const text = provider === 'anthropic' ? (j.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('') : j.choices?.[0]?.message?.content ?? '';
      if (!text.trim()) throw new Error('The AI model returned an empty answer.');
      return text;
    }
    const body = await res.text();
    if ((res.status === 429 || res.status === 529 || res.status >= 500) && attempt < 3) {
      await sleep(3000 * 2 ** attempt);
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new Error('The AI provider rejected the API key. Check ANTHROPIC_API_KEY / LLM_OPENAI_API_KEY.');
    if (res.status === 404) throw new Error(`The AI model "${config.LLM_MODEL}" was not found. Check LLM_MODEL.`);
    throw new Error(`AI request failed (${res.status}): ${body.slice(0, 300)}`);
  }
  throw new Error('AI request failed after several attempts.');
}

/** Pull the first JSON object out of a model answer (tolerates code fences and preamble). */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI answer did not contain JSON.');
  return JSON.parse(text.slice(start, end + 1));
}
