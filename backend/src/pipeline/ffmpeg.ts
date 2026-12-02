import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { config } from '../config.ts';
import { UserError } from '../log.ts';

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run a binary with an argument array (never a shell string). Captures output; kills on timeout. */
export function run(
  bin: string,
  args: string[],
  opts: { timeoutMs?: number; onStderrLine?: (line: string) => void; captureStdout?: boolean } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let buf = '';
    const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs) : null;
    child.stdout.on('data', (d: Buffer) => {
      if (opts.captureStdout !== false && stdout.length < 20_000_000) stdout += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      const s = d.toString();
      if (stderr.length < 2_000_000) stderr += s;
      else stderr = stderr.slice(-500_000) + s;
      if (opts.onStderrLine) {
        buf += s;
        const parts = buf.split(/\r?\n|\r/);
        buf = parts.pop() ?? '';
        parts.forEach(opts.onStderrLine);
      }
    });
    child.on('error', (e) => {
      if (timer) clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export interface ProbeStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  field_order?: string;
  duration?: string;
  channels?: number;
  disposition?: { attached_pic?: number };
  tags?: Record<string, string>;
  side_data_list?: { rotation?: number }[];
}

export interface ProbeResult {
  formatName: string;
  duration: number;
  sizeBytes: number;
  video: ProbeStream | null;
  audio: ProbeStream | null;
  width: number;
  height: number;
  fps: number;
  rotation: number;
}

function parseFps(s?: string): number {
  if (!s) return 0;
  const [n, d] = s.split('/').map(Number);
  if (!n || !d) return Number(s) || 0;
  return n / d;
}

/** Inspect the REAL container and codecs, not the file extension. */
export async function probe(file: string): Promise<ProbeResult> {
  const r = await run(config.FFPROBE_PATH, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { timeoutMs: 120_000 });
  if (r.code !== 0) {
    throw new UserError('This file could not be read. It may be corrupted or is not a video file.', 422, 'unreadable');
  }
  let j: { format?: { format_name?: string; duration?: string; size?: string }; streams?: ProbeStream[] };
  try {
    j = JSON.parse(r.stdout);
  } catch {
    throw new UserError('This file could not be read. It may be corrupted or is not a video file.', 422, 'unreadable');
  }
  const streams = j.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic && (s.width ?? 0) > 0) ?? null;
  const audio = streams.find((s) => s.codec_type === 'audio') ?? null;
  if (!video) throw new UserError('No video stream was found in this file. Is it an audio-only or image file?', 422, 'no_video');

  const rotation = Math.abs(Number(video.tags?.rotate ?? video.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0)) % 360;
  const swap = rotation === 90 || rotation === 270;
  const w = video.width ?? 0;
  const h = video.height ?? 0;
  const duration = Number(j.format?.duration ?? video.duration ?? 0);

  return {
    formatName: j.format?.format_name ?? 'unknown',
    duration: Number.isFinite(duration) ? duration : 0,
    sizeBytes: Number(j.format?.size ?? 0),
    video,
    audio,
    width: swap ? h : w,
    height: swap ? w : h,
    fps: parseFps(video.avg_frame_rate) || parseFps(video.r_frame_rate) || 30,
    rotation,
  };
}

/** Is the file already a web-friendly H.264/AAC MP4 that only needs a remux? */
export function isAlreadyStandard(p: ProbeResult): boolean {
  const mp4 = /mp4|mov/.test(p.formatName);
  return (
    mp4 &&
    p.video?.codec_name === 'h264' &&
    (p.video.pix_fmt === 'yuv420p' || !p.video.pix_fmt) &&
    p.audio?.codec_name === 'aac' &&
    p.height <= 1080 &&
    p.rotation === 0 &&
    (!p.video.field_order || p.video.field_order === 'progressive' || p.video.field_order === 'unknown')
  );
}

/** Parse "time=00:01:23.45" style progress from ffmpeg stderr into seconds. */
export function parseFfmpegTime(line: string): number | null {
  const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export async function runFfmpeg(args: string[], opts: { totalSeconds?: number; onProgress?: (pct: number) => void; timeoutMs?: number } = {}): Promise<void> {
  let last = -1;
  const r = await run(config.FFMPEG_PATH, ['-hide_banner', '-nostdin', '-y', '-loglevel', 'info', '-stats_period', '2', ...args], {
    timeoutMs: opts.timeoutMs ?? 6 * 60 * 60 * 1000,
    captureStdout: false,
    onStderrLine: (line) => {
      if (!opts.onProgress || !opts.totalSeconds) return;
      const t = parseFfmpegTime(line);
      if (t === null) return;
      const pct = Math.min(100, Math.round((t / opts.totalSeconds) * 100));
      if (pct !== last) {
        last = pct;
        opts.onProgress(pct);
      }
    },
  });
  if (r.code !== 0) {
    const tail = r.stderr.trim().split('\n').slice(-6).join('\n');
    throw new Error(`ffmpeg failed (exit ${r.code}): ${tail}`);
  }
}

/** Convert any supported input into the standard internal format: H.264 (yuv420p, <=1080p) + AAC in a faststart MP4. */
export async function normalise(input: string, output: string, p: ProbeResult, onProgress?: (pct: number) => void): Promise<'remuxed' | 'transcoded'> {
  if (isAlreadyStandard(p)) {
    await runFfmpeg(['-i', input, '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-movflags', '+faststart', output], { totalSeconds: p.duration, onProgress });
    return 'remuxed';
  }
  const interlaced = ['tt', 'bb', 'tb', 'bt'].includes(p.video?.field_order ?? '');
  const filters = [interlaced ? 'yadif=0:-1:1' : null, `scale=-2:'min(1080,ih)'`, 'format=yuv420p'].filter(Boolean).join(',');
  const args = ['-i', input, '-map', '0:v:0'];
  if (p.audio) args.push('-map', '0:a:0');
  args.push('-vf', filters, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-fps_mode', 'cfr', '-r', String(Math.min(60, Math.max(15, Math.round(p.fps)))));
  if (p.audio) args.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000');
  args.push('-sn', '-dn', '-movflags', '+faststart', output);
  await runFfmpeg(args, { totalSeconds: p.duration, onProgress });
  return 'transcoded';
}

export async function extractWav(input: string, output: string): Promise<void> {
  await runFfmpeg(['-i', input, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', output]);
}

export async function encodeMp3Chunk(wav: string, output: string, start: number, duration: number): Promise<void> {
  await runFfmpeg(['-ss', start.toFixed(3), '-t', duration.toFixed(3), '-i', wav, '-c:a', 'libmp3lame', '-b:a', '48k', '-ac', '1', output]);
}

export interface Silence {
  start: number;
  end: number;
}

export async function detectSilences(wav: string): Promise<Silence[]> {
  const r = await run(config.FFMPEG_PATH, ['-hide_banner', '-nostdin', '-i', wav, '-af', 'silencedetect=noise=-35dB:d=0.5', '-f', 'null', '-'], { timeoutMs: 30 * 60 * 1000, captureStdout: false });
  const out: Silence[] = [];
  let s: number | null = null;
  for (const line of r.stderr.split('\n')) {
    const a = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (a) s = Math.max(0, Number(a[1]));
    const b = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (b && s !== null) {
      out.push({ start: s, end: Number(b[1]) });
      s = null;
    }
  }
  return out;
}

export async function makeThumbnail(video: string, output: string, atSeconds = 1): Promise<void> {
  await runFfmpeg(['-ss', atSeconds.toFixed(2), '-i', video, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '4', output]);
}

export function safeUnlink(...files: string[]) {
  for (const f of files) {
    try {
      fs.rmSync(f, { force: true, recursive: true });
    } catch {
      /* ignore */
    }
  }
}
