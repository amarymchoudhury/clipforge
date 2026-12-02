import type { AspectRatio, SubtitleSegment, SubtitleStyle, SubtitleWord } from '../../../shared/types.ts';
import { captionAnchorY, estimateLineWidth, groupWordsIntoLines, maxCaptionWidth, round3 } from '../../../shared/subtitleUtils.ts';
import type { Word } from './sentences.ts';

const normWord = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Clean up recogniser word timings so captions stay in step with speech:
 * words never overlap, are at least 60 ms long, and a word is not allowed to stretch across a following pause
 * (recognisers often extend the last word of a phrase into the silence, which would drag a karaoke sweep or
 * keep a highlight on the wrong word).
 */
export function normaliseWordTimings(words: SubtitleWord[], clipDuration: number): SubtitleWord[] {
  const out = words.map((w) => ({ ...w }));
  for (let i = 0; i < out.length; i++) {
    const w = out[i]!;
    const next = out[i + 1];
    const chars = Math.max(1, w.text.replace(/[^\p{L}\p{N}]/gu, '').length);
    const expected = Math.min(1.2, 0.14 + 0.06 * chars); // typical spoken length of a word
    if (w.end - w.start > Math.max(0.8, expected * 2.2) && (!next || next.start - w.end > 0.25 || next.start - w.start > 0.8)) {
      w.end = w.start + expected * 1.6;
    }
    if (next && w.end > next.start) w.end = Math.max(w.start + 0.04, next.start);
    if (w.end - w.start < 0.06) w.end = Math.min(clipDuration, w.start + 0.06);
    w.start = round3(w.start);
    w.end = round3(Math.min(clipDuration, w.end));
  }
  return out;
}

/**
 * Build subtitle lines for one clip from the full-video word list.
 * Times in the result are relative to the clip start. Lines are limited by word count and by how wide they
 * would be in the frame, so large themes never run off the screen.
 */
export function buildClipSegments(words: Word[], start: number, end: number, style: SubtitleStyle, keywords: string[] = [], aspect: AspectRatio = '9:16'): SubtitleSegment[] {
  const dur = end - start;
  const kw = new Set(keywords.map(normWord).filter(Boolean));
  const inRange: SubtitleWord[] = [];
  for (const w of words) {
    if (w.end < start + 0.02 || w.start > end - 0.02) continue;
    const s = Math.max(0, w.start - start);
    const e = Math.min(dur, Math.max(s + 0.04, w.end - start));
    const nw = normWord(w.text);
    inRange.push({ text: w.text, start: round3(s), end: round3(e), ...(nw && kw.has(nw) ? { emphasis: true } : {}) });
  }
  const timed = normaliseWordTimings(inRange, dur);
  const lines = groupWordsIntoLines(timed, style.words_per_line, {
    maxWidth: maxCaptionWidth(aspect),
    measure: (t) => estimateLineWidth(style.uppercase ? t.toUpperCase() : t, style),
  });
  // Keep a line on screen until the next one starts (up to 0.35s) so captions do not flicker.
  return lines.map((l, i) => {
    const next = lines[i + 1];
    const hold = next ? Math.min(next.start, l.end + 0.35) : Math.min(dur, l.end + 0.3);
    return { ...l, end: round3(Math.max(l.end, hold)) };
  });
}

/** "#RRGGBB" -> ASS "&HAABBGGRR" (alpha 00 = opaque, FF = transparent). */
export function assColor(hex: string, alpha = 0): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const h = m ? m[1]! : 'FFFFFF';
  const r = h.slice(0, 2);
  const g = h.slice(2, 4);
  const b = h.slice(4, 6);
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

function assTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

const esc = (t: string) => t.replace(/[{}\\]/g, '').replace(/\r?\n/g, ' ');

/** libass font size is the cell height, a bit larger than the CSS em the browser preview uses. */
const ASS_SIZE_FACTOR = 1.15;

export interface AssOptions {
  segments: SubtitleSegment[];
  style: SubtitleStyle;
  hookText: string | null;
  width: number;
  height: number;
  aspect: AspectRatio;
  duration: number;
  /** Seconds the hook is shown (default depends on the hook length). */
  hookSeconds?: number;
  /** Override the caption anchor (fraction of frame height) and alignment, e.g. the seam of a stacked layout. */
  captionAnchor?: number;
  captionPosition?: 'top' | 'middle' | 'bottom';
}

/** Captions appear this long before the first word so they are readable as the word is spoken. */
export const CAPTION_LEAD = 0.05;

/** Hook font size (reference px) that keeps the text within three lines of the frame width. */
export function hookFontSize(hook: string, refWidth: number): number {
  const chars = Math.max(1, hook.length);
  const fit = Math.floor((3 * refWidth * 0.86) / (chars * 0.68));
  return Math.max(38, Math.min(56, fit));
}

export function hookSeconds(hook: string, duration: number): number {
  return Math.min(Math.max(1, duration - 0.2), Math.max(2.5, Math.min(4, 1.2 + hook.length * 0.05)));
}

export function buildAss(o: AssOptions): string {
  const { style, width: W, height: H } = o;
  const scale = Math.min(W, H) / 1080;
  const fontSize = Math.round(style.font_size * scale * ASS_SIZE_FACTOR);
  const outline = Math.max(0, style.outline_width * scale * 0.6);
  const boxed = !!style.background_color;
  const shadow = style.shadow && !boxed ? Math.max(1, Math.round(3 * scale)) : 0;
  const position = o.captionPosition ?? style.position;
  const anchorY = Math.round((o.captionAnchor ?? captionAnchorY(position, o.aspect, style.offset_y)) * H);
  const an = position === 'top' ? 8 : position === 'middle' ? 5 : 2;
  const hookText = (o.hookText ?? '').trim();
  const hookSize = Math.round(hookFontSize(hookText, W / scale) * scale * ASS_SIZE_FACTOR);
  // Phone UIs cover the top ~10% of vertical video, so the hook sits below that.
  const hookMargin = Math.round(H * (o.aspect === '9:16' ? 0.1 : 0.07));
  const karaoke = style.animation === 'karaoke';

  const primary = karaoke ? style.highlight_color : style.text_color;
  const secondary = karaoke ? style.text_color : style.highlight_color;
  const bgAlpha = 1 - style.background_opacity;
  const outlineCol = boxed ? assColor(style.background_color!, bgAlpha) : assColor(style.outline_color);
  const backCol = assColor('#000000', 0.4);
  const margin = Math.round(W * 0.06);
  const boxPad = Math.round(fontSize * 0.28);

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: None

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,${style.font_family.replace(/[,\r\n]/g, ' ')},${fontSize},${assColor(primary)},${assColor(secondary)},${outlineCol},${backCol},-1,0,0,0,100,100,0,0,${boxed ? 3 : 1},${boxed ? boxPad : outline.toFixed(1)},${shadow},${an},${margin},${margin},20,1
Style: Hook,Montserrat,${hookSize},${assColor('#FFFFFF')},${assColor('#FFFFFF')},${assColor('#000000', 0.25)},${assColor('#000000', 0.4)},-1,0,0,0,100,100,0,0,3,${Math.round(16 * scale)},0,8,${Math.round(W * 0.07)},${Math.round(W * 0.07)},${hookMargin},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events: string[] = [];
  const pos = `\\an${an}\\pos(${Math.round(W / 2)},${anchorY})`;
  const cap = (t: string) => (style.uppercase ? t.toUpperCase() : t);

  let prevEnd = 0;
  for (const seg of o.segments) {
    const words = seg.words.length ? seg.words : [{ text: seg.text, start: seg.start, end: seg.end }];
    // Appear slightly early, but never on top of the previous line.
    const segStart = Math.min(Math.max(prevEnd, seg.start - CAPTION_LEAD), o.duration);
    const segEnd = Math.min(Math.max(seg.end, segStart + 0.1), o.duration);
    if (segStart >= o.duration) continue;
    prevEnd = segEnd;
    const dialogue = (s: number, e: number, text: string) => events.push(`Dialogue: 0,${assTime(s)},${assTime(e)},Sub,,0,0,0,,${text}`);

    const inline = (hlIndex: number | null, hiddenFrom: number | null) =>
      words
        .map((w, i) => {
          const t = esc(cap(w.text));
          if (hiddenFrom !== null && i >= hiddenFrom) return `{\\alpha&HFF&}${t}{\\alpha&H00&}`;
          const hl = i === hlIndex || (hlIndex === null && (w as SubtitleWord).emphasis && style.animation !== 'word_highlight');
          if (hl) return `{\\c${assColor(style.highlight_color)}}${t}{\\c${assColor(style.text_color)}}`;
          return t;
        })
        .join(' ');

    switch (style.animation) {
      case 'word_highlight': {
        words.forEach((w, i) => {
          const s = i === 0 ? segStart : w.start;
          const e = i + 1 < words.length ? words[i + 1]!.start : segEnd;
          if (e > s) dialogue(s, e, `{${pos}}${inline(i, null)}`);
        });
        break;
      }
      case 'word_by_word': {
        words.forEach((w, i) => {
          const s = i === 0 ? segStart : w.start;
          const e = i + 1 < words.length ? words[i + 1]!.start : segEnd;
          if (e > s) dialogue(s, e, `{${pos}\\fscx100\\fscy100\\t(0,90,\\fscx108\\fscy108)\\t(90,160,\\fscx100\\fscy100)}${inline(null, i + 1)}`);
        });
        break;
      }
      case 'karaoke': {
        let text = '';
        let cursor = segStart;
        words.forEach((w, i) => {
          const gap = Math.round((w.start - cursor) * 100);
          if (gap > 1) text += `{\\k${gap}}`;
          const cs = Math.max(1, Math.round((w.end - Math.max(w.start, cursor)) * 100));
          text += `{\\kf${cs}}${esc(cap(w.text))}${i < words.length - 1 ? ' ' : ''}`;
          cursor = w.end;
        });
        dialogue(segStart, segEnd, `{${pos}}${text}`);
        break;
      }
      case 'fade':
        dialogue(segStart, segEnd, `{${pos}\\fad(160,0)}${inline(null, null)}`);
        break;
      case 'pop':
        dialogue(segStart, segEnd, `{${pos}\\fscx82\\fscy82\\t(0,130,\\fscx100\\fscy100)}${inline(null, null)}`);
        break;
      case 'slide_up': {
        const x = Math.round(W / 2);
        dialogue(segStart, segEnd, `{\\an${an}\\move(${x},${anchorY + Math.round(24 * scale)},${x},${anchorY},0,180)\\fad(120,0)}${inline(null, null)}`);
        break;
      }
      case 'glow': {
        // Two layers: a soft coloured halo underneath and the readable text (dark thin outline) on top,
        // so the glow never reduces contrast against a bright background.
        events.push(`Dialogue: 0,${assTime(segStart)},${assTime(segEnd)},Sub,,0,0,0,,{${pos}\\1a&HFF&\\bord${(9 * scale).toFixed(1)}\\blur${(7 * scale).toFixed(1)}\\3c${assColor(style.outline_color)}}${esc(cap(seg.text))}`);
        events.push(`Dialogue: 1,${assTime(segStart)},${assTime(segEnd)},Sub,,0,0,0,,{${pos}\\bord${(2.5 * scale).toFixed(1)}\\3c${assColor('#000000')}}${inline(null, null)}`);
        break;
      }
      default:
        dialogue(segStart, segEnd, `{${pos}}${inline(null, null)}`);
    }
  }

  if (hookText) {
    const hs = o.hookSeconds ?? hookSeconds(hookText, o.duration);
    events.push(`Dialogue: 2,${assTime(0)},${assTime(hs)},Hook,,0,0,0,,{\\fad(200,350)}${esc(hookText.toUpperCase())}`);
  }

  return header + events.join('\n') + '\n';
}
