import path from 'node:path';
import fs from 'node:fs';
import { runFfmpeg } from './ffmpeg.ts';
import { buildAss } from './subtitles.ts';
import { frameSize } from '../../../shared/subtitleUtils.ts';
import type { AspectRatio, CropSettings, ExportPlatform, SubtitleSegment, SubtitleStyle } from '../../../shared/types.ts';

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Crop window (in source pixels) for a target aspect ratio, centred on crop.center_x/y with zoom. Pure function. */
export function cropRect(srcW: number, srcH: number, aspect: AspectRatio, crop: CropSettings): { cw: number; ch: number; x: number; y: number } {
  const t = aspect === '9:16' ? 9 / 16 : aspect === '1:1' ? 1 : 16 / 9;
  const s = srcW / srcH;
  const zoom = Math.max(1, crop.zoom || 1);
  let cw: number;
  let ch: number;
  if (s > t) {
    ch = srcH / zoom;
    cw = ch * t;
  } else {
    cw = srcW / zoom;
    ch = cw / t;
  }
  cw = Math.min(srcW, cw);
  ch = Math.min(srcH, ch);
  const x = Math.min(srcW - cw, Math.max(0, crop.center_x * srcW - cw / 2));
  const y = Math.min(srcH - ch, Math.max(0, crop.center_y * srcH - ch / 2));
  return { cw: even(cw), ch: even(ch), x: Math.floor(x / 2) * 2, y: Math.floor(y / 2) * 2 };
}

/**
 * ffmpeg expression for the crop's left edge (in source pixels) as a function of time `t`, interpolating
 * linearly between camera-path keyframes. Positions are precomputed so the expression stays simple.
 */
export function pathExpression(keyframes: { t: number; px: number }[]): string {
  const k = [...keyframes].sort((a, b) => a.t - b.t);
  if (k.length === 0) return '0';
  if (k.length === 1) return String(k[0]!.px);
  let expr = String(k[k.length - 1]!.px);
  for (let i = k.length - 2; i >= 0; i--) {
    const a = k[i]!;
    const b = k[i + 1]!;
    const dt = b.t - a.t;
    const seg = dt <= 0 || a.px === b.px ? String(a.px) : `${a.px}+(${b.px - a.px})*(t-${a.t})/${dt}`;
    expr = `if(lt(t,${b.t}),${seg},${expr})`;
  }
  return expr;
}

/** Crop window for one panel of the stacked layout: aspect 9:8 (two panels make 9:16). */
export function splitPanelRect(srcW: number, srcH: number, centerX: number, centerY: number): { cw: number; ch: number; x: number; y: number } {
  const p = 9 / 8;
  const s = srcW / srcH;
  let cw: number;
  let ch: number;
  if (s > p) {
    ch = srcH;
    cw = srcH * p;
  } else {
    cw = srcW;
    ch = srcW / p;
  }
  const x = Math.min(srcW - cw, Math.max(0, centerX * srcW - cw / 2));
  const y = Math.min(srcH - ch, Math.max(0, centerY * srcH - ch * 0.46));
  return { cw: even(cw), ch: even(ch), x: Math.floor(x / 2) * 2, y: Math.floor(y / 2) * 2 };
}

function escFilterPath(p: string): string {
  return p.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/,/g, '\\,').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

export interface RenderOptions {
  source: string;
  srcW: number;
  srcH: number;
  srcFps: number;
  start: number;
  end: number;
  aspect: AspectRatio;
  crop: CropSettings;
  style: SubtitleStyle;
  segments: SubtitleSegment[];
  hookText: string | null;
  burnSubtitles: boolean;
  /** Short side in pixels (720 / 1080). */
  resolution: number;
  platform: ExportPlatform;
  output: string;
  workDir: string;
  onProgress?: (pct: number) => void;
}

/** Platform presets: encoder tuning only (aspect ratio and resolution are chosen by the caller). */
export function platformSettings(p: ExportPlatform): { crf: number; maxrate: string; audioKbps: number; maxFps: number | null; loudnorm: boolean } {
  switch (p) {
    case 'tiktok':
    case 'instagram_reels':
    case 'facebook_reels':
      return { crf: 18, maxrate: '12M', audioKbps: 128, maxFps: 30, loudnorm: true };
    case 'youtube_shorts':
      return { crf: 17, maxrate: '16M', audioKbps: 192, maxFps: 60, loudnorm: true };
    default:
      return { crf: 18, maxrate: '20M', audioKbps: 160, maxFps: null, loudnorm: false };
  }
}

export function buildVideoFilter(o: Pick<RenderOptions, 'srcW' | 'srcH' | 'srcFps' | 'aspect' | 'crop' | 'resolution' | 'platform'>, assPath: string | null): { filter: string; width: number; height: number } {
  const { w, h } = frameSize(o.aspect, o.resolution);
  const ps = platformSettings(o.platform);
  const parts: string[] = [];
  const fps = ps.maxFps && o.srcFps > ps.maxFps + 0.5 ? `,fps=${ps.maxFps}` : '';

  const srcRatio = o.srcW / o.srcH;
  const targetRatio = w / h;
  const needsFill = Math.abs(srcRatio - targetRatio) > 0.01;

  if (o.crop.mode === 'blur_fill' && needsFill) {
    parts.push(
      `[0:v]split=2[a][b]`,
      `[a]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=28:4,eq=brightness=-0.06[bg]`,
      `[b]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1${fps}[v0]`,
    );
  } else if (o.crop.mode === 'split' && o.crop.split && o.aspect === '9:16' && needsFill) {
    // Two speakers stacked: top = o.crop.split.top_x, bottom = o.crop.split.bottom_x.
    const top = splitPanelRect(o.srcW, o.srcH, o.crop.split.top_x, o.crop.center_y);
    const bot = splitPanelRect(o.srcW, o.srcH, o.crop.split.bottom_x, o.crop.center_y);
    const ph = h / 2;
    parts.push(
      `[0:v]split=2[sa][sb]`,
      `[sa]crop=${top.cw}:${top.ch}:${top.x}:${top.y},scale=${w}:${ph}:flags=lanczos,setsar=1[ta]`,
      `[sb]crop=${bot.cw}:${bot.ch}:${bot.x}:${bot.y},scale=${w}:${ph}:flags=lanczos,setsar=1[tb]`,
      `[ta][tb]vstack=inputs=2,setsar=1${fps}[v0]`,
    );
  } else if (o.crop.mode === 'follow' && o.crop.path && o.crop.path.length >= 2 && needsFill) {
    const r = cropRect(o.srcW, o.srcH, o.aspect, o.crop);
    const maxX = o.srcW - r.cw;
    const kf = o.crop.path.map((p) => ({ t: p.t, px: Math.round(Math.min(maxX, Math.max(0, p.x * o.srcW - r.cw / 2)) / 2) * 2 }));
    parts.push(`[0:v]crop=${r.cw}:${r.ch}:'${pathExpression(kf)}':${r.y},scale=${w}:${h}:flags=lanczos,setsar=1${fps}[v0]`);
  } else if (needsFill) {
    const r = cropRect(o.srcW, o.srcH, o.aspect, o.crop);
    parts.push(`[0:v]crop=${r.cw}:${r.ch}:${r.x}:${r.y},scale=${w}:${h}:flags=lanczos,setsar=1${fps}[v0]`);
  } else {
    parts.push(`[0:v]scale=${w}:${h}:flags=lanczos,setsar=1${fps}[v0]`);
  }
  if (assPath) parts.push(`[v0]ass=filename='${escFilterPath(assPath)}'[v]`);
  else parts.push(`[v0]null[v]`);
  return { filter: parts.join(';'), width: w, height: h };
}

export async function renderClip(o: RenderOptions): Promise<void> {
  const dur = o.end - o.start;
  const { w, h } = frameSize(o.aspect, o.resolution);
  const ps = platformSettings(o.platform);

  let assPath: string | null = null;
  const needAss = (o.burnSubtitles && o.segments.length > 0) || !!o.hookText?.trim();
  if (needAss) {
    const ass = buildAss({
      segments: o.burnSubtitles ? o.segments : [],
      style: o.style,
      hookText: o.hookText,
      width: w,
      height: h,
      aspect: o.aspect,
      duration: dur,
      // In the stacked layout the lower speaker's face is where captions normally sit, so they go on the seam.
      ...(o.crop.mode === 'split' && o.aspect === '9:16' ? { captionAnchor: 0.5, captionPosition: 'middle' as const } : {}),
    });
    assPath = path.join(o.workDir, `${path.basename(o.output)}.ass`);
    fs.writeFileSync(assPath, ass, 'utf8');
  }

  const { filter } = buildVideoFilter(o, assPath);
  const args = [
    '-ss', o.start.toFixed(3),
    '-i', o.source,
    '-t', dur.toFixed(3),
    '-filter_complex', filter,
    '-map', '[v]',
    '-map', '0:a:0?',
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-profile:v', 'high',
    '-crf', String(ps.crf),
    '-maxrate', ps.maxrate,
    '-bufsize', `${parseInt(ps.maxrate, 10) * 2}M`,
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', `${ps.audioKbps}k`,
    '-ar', '48000',
    '-ac', '2',
  ];
  if (ps.loudnorm) args.push('-af', 'loudnorm=I=-16:TP=-1.5:LRA=11');
  args.push('-movflags', '+faststart', '-sn', '-dn', o.output);

  try {
    await runFfmpeg(args, { totalSeconds: dur, onProgress: o.onProgress, timeoutMs: 30 * 60 * 1000 });
  } finally {
    if (assPath) fs.rmSync(assPath, { force: true });
  }
}
