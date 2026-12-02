/**
 * Hook text: the short overlay shown at the start of a clip.
 *
 * A hook is never a quotation. It may tease what the clip is about, but it must not
 *  - put words in anyone's mouth (no quotation marks, no first-person lines the speaker did not say),
 *  - add facts the clip does not contain (numbers, names, absolutes such as "always" or "everyone"),
 *  - attribute actions to the speaker ("admits", "confesses"),
 *  - use empty clickbait ("you won't believe", "insane").
 * Every check below is deterministic so it can be tested; the language model is never trusted on its own.
 */

const STOP = new Set(
  'the a an and or but if then so of to in on at for with from by is are was were be been being it its this that these those i you he she we they me him her us them my your his our their as not no do does did have has had will would can could should just about what which who whom how when where why than too very really also more most some any all there here out up down over into only own same other such'.split(' '),
);

export function contentWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).filter((w) => w.length >= 4 && !STOP.has(w));
}

const BANNED_PHRASES = [
  "you won't believe", "you wont believe", 'unbelievable', 'insane', 'mind-blowing', 'mind blowing', 'shocking', 'gone wrong',
  'went viral', 'must watch', 'must-watch', 'watch this', 'wait for it', 'will blow your mind', 'changed my life forever',
  'number one', 'goes wrong', 'you need to see',
];

/** Words that assert something absolute or extreme. Allowed only when the clip itself uses the word. */
const ABSOLUTES = ['always', 'never', 'everyone', 'everybody', 'nobody', 'everything', 'nothing', 'worst', 'best', 'biggest', 'greatest', 'impossible', 'guaranteed', 'only way', 'secret'];

/** Verbs that claim the speaker did or said something specific. */
const ATTRIBUTION = /\b(admits?|admitted|confess(?:es|ed)?|apologi[sz](?:es|ed)?|threatens?|swears?|promises?|guarantees?|confirms?|denies|denied|exposes?|exposed|reveals? (?:that|how|why|the)|claims?|says? (?:he|she|they|that))\b/i;

const FIRST_PERSON = /^(i|i'm|i've|i'd|i'll|we|we're|we've|my|me|our)\b/i;

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s']+/gu, ' ').replace(/\s+/g, ' ').trim();

/** True when `needle` (normalised) occurs in `haystack` (normalised) as whole words. */
function containsPhrase(hay: string, needle: string): boolean {
  return ` ${hay} `.includes(` ${needle} `);
}

/**
 * Returns the cleaned hook, or '' when it is not acceptable.
 * `clipText` is the spoken text of the clip.
 */
export function sanitiseHook(hook: string, clipText: string): string {
  const h = hook
    .replace(/["“”„«»‘’`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s,;:–—-]+$/, '');
  if (h.length < 8 || h.split(' ').length < 2 || h.length > 72) return '';

  const lowerClip = clipText.toLowerCase();
  const nClip = norm(clipText);
  const nHook = norm(h);

  // Numbers must be spoken in the clip.
  const spokenNumbers = new Set(clipText.match(/\d[\d,.]*/g) ?? []);
  for (const n of h.match(/\d[\d,.]*/g) ?? []) if (!spokenNumbers.has(n) && !lowerClip.includes(n.toLowerCase())) return '';

  // Capitalised words after the first must be present in the clip (names, places, brands).
  for (const w of h.split(' ').slice(1)) {
    if (/^[A-Z][a-z]{2,}$/.test(w) && !lowerClip.includes(w.toLowerCase())) return '';
  }

  for (const p of BANNED_PHRASES) if (nHook.includes(norm(p))) return '';
  for (const a of ABSOLUTES) if (containsPhrase(nHook, a) && !containsPhrase(nClip, a)) return '';
  if (ATTRIBUTION.test(h)) return '';

  // A first-person line is only acceptable when the speaker really said it (then it is a faithful excerpt).
  if (FIRST_PERSON.test(h)) {
    const lead = nHook.split(' ').slice(0, 3).join(' ');
    if (!containsPhrase(nClip, lead)) return '';
  }
  return h;
}

/** Rough 0..100 strength used only to choose between hooks that already passed the safety checks. */
export function hookStrength(hook: string, clipText: string): number {
  const words = hook.split(/\s+/).length;
  let s = 50;
  if (words >= 4 && words <= 10) s += 14;
  else if (words < 3) s -= 15;
  if (hook.length >= 24 && hook.length <= 56) s += 8;
  if (/\?$/.test(hook)) s += 6;
  if (/\b(why|how|what|here'?s|the (?:real|one|only)|this|stop|before|after|mistake|truth|wrong|reason)\b/i.test(hook)) s += 8;
  const ch = new Set(contentWords(clipText));
  const overlap = contentWords(hook).filter((w) => ch.has(w)).length;
  s += Math.min(18, overlap * 6); // anchored in what is actually said
  return Math.max(0, Math.min(100, s));
}

export interface HookChoice {
  hook: string;
  options: string[];
  fromTitle: boolean;
}

/**
 * Pick the best acceptable hook. `options` are the model's candidates (best first).
 * If none passes, the descriptive title is tried as a last resort (it describes the clip rather than teasing it).
 */
export function chooseHook(options: string[], title: string, clipText: string): HookChoice {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const o of options) {
    const h = sanitiseHook(o, clipText);
    const key = norm(h);
    if (!h || seen.has(key)) continue;
    seen.add(key);
    valid.push(h);
  }
  if (valid.length > 0) {
    const ranked = [...valid].sort((a, b) => hookStrength(b, clipText) - hookStrength(a, clipText));
    return { hook: ranked[0]!, options: ranked.slice(0, 4), fromTitle: false };
  }
  const t = sanitiseHook(title, clipText);
  if (t && t.length <= 60) return { hook: t, options: [t], fromTitle: true };
  return { hook: '', options: [], fromTitle: false };
}
