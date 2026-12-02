import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { AspectRatio, SubtitleSegment, SubtitleStyle } from '@shared/types';
import { captionAnchorY } from '@shared/subtitleUtils';

/** Measures a frame and returns the scale factor used by subtitle font sizes (min side / 1080). */
export function useFrameScale<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [scale, setScale] = useState(0.3);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0) setScale(Math.min(r.width, r.height) / 1080);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, scale };
}

interface WordView {
  text: string;
  hidden: boolean;
  active: boolean;
  emphasis: boolean;
  /** 0..1 fill progress, only for the karaoke animation */
  fill: number | null;
}

function clamp01(n: number) {
  return Math.min(1, Math.max(0, n));
}

function viewWords(seg: SubtitleSegment, t: number, style: SubtitleStyle): WordView[] {
  const words = seg.words.length ? seg.words : seg.text.split(/\s+/).map((text) => ({ text, start: seg.start, end: seg.end }));
  let activeIdx = -1;
  for (let i = 0; i < words.length; i++) if (words[i]!.start <= t) activeIdx = i;
  return words.map((w, i) => {
    const e = 'emphasis' in w ? Boolean((w as { emphasis?: boolean }).emphasis) : false;
    return {
      text: style.uppercase ? w.text.toUpperCase() : w.text,
      hidden: style.animation === 'word_by_word' && w.start > t,
      active: style.animation === 'word_highlight' && i === activeIdx,
      emphasis: e,
      fill: style.animation === 'karaoke' ? clamp01((t - w.start) / Math.max(0.05, w.end - w.start)) : null,
    };
  });
}

function hexToRgba(hex: string, a: number) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return `rgba(0,0,0,${a})`;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Renders one caption line in a given style. Used by the theme picker, editor preview and landing page. */
export function SubtitleLine({
  style,
  words,
  scale,
}: {
  style: SubtitleStyle;
  words: WordView[];
  scale: number;
}) {
  const size = style.font_size * scale;
  const outline = style.outline_width * scale;
  const base: CSSProperties = {
    fontFamily: `"${style.font_family}", Inter, system-ui, sans-serif`,
    fontSize: size,
    lineHeight: 1.15,
    fontWeight: 800,
    textAlign: 'center',
    letterSpacing: style.uppercase ? '0.01em' : undefined,
  };
  const glow = style.animation === 'glow';

  const boxStyle: CSSProperties = style.background_color
    ? {
        background: hexToRgba(style.background_color, style.background_opacity),
        padding: `${size * 0.25}px ${size * 0.5}px`,
        borderRadius: size * 0.25,
      }
    : {};

  return (
    <span style={{ ...base, ...boxStyle, display: 'inline-block', maxWidth: '88%' }}>
      {words.map((w, i) => {
        const highlighted = w.active || w.emphasis;
        const color = highlighted ? style.highlight_color : style.text_color;
        const stroke: CSSProperties =
          !style.background_color && outline > 0
            ? { WebkitTextStroke: `${outline}px ${style.outline_color}`, paintOrder: 'stroke fill' as CSSProperties['paintOrder'] }
            : {};
        const shadow = glow
          ? `0 0 ${size * 0.15}px ${style.outline_color}, 0 0 ${size * 0.4}px ${style.outline_color}`
          : style.shadow
            ? `0 ${size * 0.05}px ${size * 0.12}px rgba(0,0,0,0.75)`
            : undefined;
        const karaoke: CSSProperties =
          w.fill !== null
            ? {
                backgroundImage: `linear-gradient(90deg, ${style.highlight_color} ${w.fill * 100}%, ${style.text_color} ${w.fill * 100}%)`,
                WebkitBackgroundClip: 'text',
                backgroundClip: 'text',
                color: 'transparent',
              }
            : { color };
        return (
          <span
            key={i}
            style={{
              ...stroke,
              ...karaoke,
              textShadow: shadow,
              visibility: w.hidden ? 'hidden' : 'visible',
              marginRight: i < words.length - 1 ? '0.28em' : 0,
              display: 'inline-block',
              transform: w.active && style.animation === 'word_highlight' ? 'scale(1.06)' : undefined,
              transition: 'transform 80ms',
            }}
          >
            {w.text}
          </span>
        );
      })}
    </span>
  );
}

/** Static sample text in a style (theme picker cards, landing page). */
export function SubtitleSample({ style, text, scale }: { style: SubtitleStyle; text: string; scale: number }) {
  const words = text.split(/\s+/).map((t, i, arr) => ({
    text: style.uppercase ? t.toUpperCase() : t,
    hidden: false,
    active: style.animation === 'word_highlight' && i === Math.floor(arr.length / 2),
    emphasis: style.animation !== 'word_highlight' && style.animation !== 'karaoke' && i === arr.length - 1 && arr.length > 1,
    fill: style.animation === 'karaoke' ? (i < arr.length / 2 ? 1 : i === Math.floor(arr.length / 2) ? 0.5 : 0) : null,
  }));
  return <SubtitleLine style={style} words={words} scale={scale} />;
}

/** Time-synchronised caption overlay for a video frame. `time` is relative to the clip start. */
export function SubtitleOverlay({
  segments,
  time,
  style,
  aspect,
  scale,
}: {
  segments: SubtitleSegment[];
  time: number;
  style: SubtitleStyle;
  aspect: AspectRatio;
  scale: number;
}) {
  const seg = segments.find((s) => time >= s.start && time <= s.end + 0.05);
  if (!seg) return null;
  const y = captionAnchorY(style.position, aspect, style.offset_y) * 100;
  const transform = style.position === 'top' ? 'translate(-50%, 0)' : style.position === 'middle' ? 'translate(-50%, -50%)' : 'translate(-50%, -100%)';
  const age = time - seg.start;
  const entrance: CSSProperties =
    style.animation === 'fade' ? { opacity: clamp01(age / 0.15) } : style.animation === 'pop' ? { scale: String(0.85 + 0.15 * clamp01(age / 0.12)) } : style.animation === 'slide_up' ? { translate: `0 ${(1 - clamp01(age / 0.18)) * 20}px` } : {};
  return (
    <div
      className="pointer-events-none absolute left-1/2 w-full text-center"
      style={{ top: `${y}%`, transform }}
      aria-live="off"
    >
      <div style={entrance}>
        <SubtitleLine style={style} words={viewWords(seg, time, style)} scale={scale} />
      </div>
    </div>
  );
}
