import type { CSSProperties } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bookmark, Loader2, Pause, Play, RotateCcw, Save, Trash2 } from 'lucide-react';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, Input, Segmented, Select, Skeleton, Textarea, Toggle } from '@/components/ui';
import { SubtitleOverlay, SubtitleSample } from '@/components/Subtitles';
import { useToast } from '@/components/Toast';
import { useClip, useOriginalVideo } from '@/lib/queries';
import { useSignedUrl } from '@/lib/storage';
import { supabase } from '@/lib/supabase';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/auth/AuthProvider';
import { cn, formatDuration, formatTime } from '@/lib/utils';
import { SUBTITLE_ANIMATIONS, SUBTITLE_FONTS, SUBTITLE_THEMES, getTheme, resolveStyle } from '@shared/subtitleThemes';
import { groupWordsIntoLines, retimeSegment, segmentsToSrt, round3 } from '@shared/subtitleUtils';
import { interpolatePath, shiftPath } from '@shared/framing';
import type { AspectRatio, CropSettings, SubtitleSegment, SubtitleStyle } from '@shared/types';

const MIN_LEN = 3;
const MAX_LEN = 90;

interface Preset {
  id: string;
  name: string;
  style: SubtitleStyle;
}

function aspectValue(a: AspectRatio) {
  return a === '9:16' ? 9 / 16 : a === '1:1' ? 1 : 16 / 9;
}

/** Live preview of the clip: crop, hook overlay and captions over the source video. */
function Preview({
  src,
  start,
  end,
  aspect,
  crop,
  hook,
  segments,
  style,
  playing,
  onPlayingChange,
  seekKey,
  onVideoSize,
}: {
  src: string | null;
  start: number;
  end: number;
  aspect: AspectRatio;
  crop: CropSettings;
  hook: string;
  segments: SubtitleSegment[];
  style: SubtitleStyle;
  playing: boolean;
  onPlayingChange: (p: boolean) => void;
  seekKey: number;
  onVideoSize: (w: number, h: number) => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const fg = useRef<HTMLVideoElement>(null);
  const bg = useRef<HTMLVideoElement>(null);
  const [frame, setFrame] = useState({ w: 270, h: 480 });
  const [vid, setVid] = useState({ w: 16, h: 9 });
  const [time, setTime] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => {
      const r = e[0]?.contentRect;
      if (r && r.width > 0) setFrame({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Play / pause + loop inside [start, end]
  useEffect(() => {
    const v = fg.current;
    if (!v) return;
    if (playing) void v.play().catch(() => onPlayingChange(false));
    else v.pause();
  }, [playing, onPlayingChange, src]);

  useEffect(() => {
    const v = fg.current;
    if (v && src) v.currentTime = start;
  }, [seekKey, start, src]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const v = fg.current;
      if (v) {
        if (v.currentTime >= end || v.currentTime < start - 0.3) {
          v.currentTime = start;
          if (!playing) v.pause();
        }
        setTime(Math.max(0, v.currentTime - start));
        const b = bg.current;
        if (b && (crop.mode === 'blur_fill' || crop.mode === 'split')) {
          if (Math.abs(b.currentTime - v.currentTime) > 0.25) b.currentTime = v.currentTime;
          if (v.paused !== b.paused) void (v.paused ? b.pause() : b.play().catch(() => undefined));
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [start, end, playing, crop.mode]);

  const va = vid.w / vid.h;
  const fa = frame.w / frame.h;

  // "Cover" sizing for fill crops, with zoom and a centre point.
  let videoStyle: CSSProperties;
  if (crop.mode === 'blur_fill') {
    const w = va > fa ? frame.w : frame.h * va;
    const h = va > fa ? frame.w / va : frame.h;
    videoStyle = { width: w, height: h, left: (frame.w - w) / 2, top: (frame.h - h) / 2 };
  } else {
    const coverW = va > fa ? frame.h * va : frame.w;
    const coverH = va > fa ? frame.h : frame.w / va;
    const z = Math.max(1, crop.zoom);
    const w = coverW * z;
    const h = coverH * z;
    const cx = crop.mode === 'follow' && crop.path && crop.path.length >= 2 ? interpolatePath(crop.path, time) : crop.center_x;
    const left = Math.min(0, Math.max(frame.w - w, frame.w / 2 - cx * w));
    const top = Math.min(0, Math.max(frame.h - h, frame.h / 2 - crop.center_y * h));
    videoStyle = { width: w, height: h, left, top };
  }

  // Stacked two-speaker layout: two panels of aspect 9:8, each centred on one speaker.
  const split = crop.mode === 'split' && aspect === '9:16' && crop.split ? crop.split : null;
  const panelStyle = (cx: number): CSSProperties => {
    const pw = frame.w;
    const ph = frame.h / 2;
    const pa = pw / ph;
    const w = va > pa ? ph * va : pw;
    const h = va > pa ? ph : pw / va;
    return {
      width: w,
      height: h,
      left: Math.min(0, Math.max(pw - w, pw / 2 - cx * w)),
      top: Math.min(0, Math.max(ph - h, ph * 0.46 - crop.center_y * h)),
    };
  };
  const captionStyle: SubtitleStyle = split ? { ...style, position: 'middle', offset_y: 0 } : style;

  return (
    <div className="mx-auto w-full" style={{ maxWidth: aspect === '9:16' ? 340 : aspect === '1:1' ? 460 : 640 }}>
      <div
        ref={frameRef}
        className="relative overflow-hidden rounded-2xl border border-line bg-black"
        style={{ aspectRatio: String(aspectValue(aspect)) }}
      >
        {src ? (
          <>
            {crop.mode === 'blur_fill' && (
              <video ref={bg} src={src} muted playsInline preload="auto" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-70 blur-2xl" />
            )}
            <video
              ref={fg}
              src={src}
              playsInline
              preload="auto"
              className="absolute max-w-none"
              style={split ? panelStyle(split.top_x) : videoStyle}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                setVid({ w: v.videoWidth || 16, h: v.videoHeight || 9 });
                onVideoSize(v.videoWidth, v.videoHeight);
                v.currentTime = start;
                setLoading(false);
              }}
              onPlay={() => onPlayingChange(true)}
              onPause={() => onPlayingChange(false)}
            />
            {split && (
              // Drawn after the main video so it also hides anything of the top panel that spills into the lower half.
              <div className="absolute inset-x-0 bottom-0 h-1/2 overflow-hidden bg-black">
                <video ref={bg} src={src} muted playsInline preload="auto" className="absolute max-w-none" style={panelStyle(split.bottom_x)} />
              </div>
            )}
          </>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-muted"><Loader2 className="h-5 w-5 animate-spin" /></div>
        )}
        {src && loading && <div className="absolute inset-0 flex items-center justify-center bg-black/60"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>}

        {hook.trim() && time < 2.5 && (
          <div className="absolute inset-x-[6%] rounded-xl bg-black/65 px-3 py-2 text-center font-display font-extrabold uppercase leading-tight text-white" style={{ top: aspect === '9:16' ? '10%' : '7%', fontSize: Math.max(11, frame.w * 0.055 * Math.min(1, 40 / Math.max(40, hook.length))) }}>
            {hook}
          </div>
        )}
        <SubtitleOverlay segments={segments} time={time} style={captionStyle} aspect={aspect} scale={Math.min(frame.w, frame.h) / 1080} />
      </div>
    </div>
  );
}

export default function ClipEditor() {
  const { clipId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const clipQ = useClip(clipId);
  const clip = clipQ.data;
  const original = useOriginalVideo(clip?.project_id);
  const src = useSignedUrl('originals', original.data?.normalised_path ?? null);
  const sourceDuration = original.data?.duration_seconds ?? null;

  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(10);
  const [aspect, setAspect] = useState<AspectRatio>('9:16');
  const [crop, setCrop] = useState<CropSettings>({ mode: 'auto', center_x: 0.5, center_y: 0.5, zoom: 1 });
  const [hook, setHook] = useState('');
  const [title, setTitle] = useState('');
  const [style, setStyle] = useState<SubtitleStyle>(getTheme('classic_white').style);
  const [segments, setSegments] = useState<SubtitleSegment[]>([]);
  const [textEdited, setTextEdited] = useState(false);
  const [language, setLanguage] = useState('en');
  const [playing, setPlaying] = useState(false);
  const [seekKey, setSeekKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [vidSize, setVidSize] = useState<{ w: number; h: number } | null>(null);
  const initial = useRef<string>('');

  // Load editor state from the clip + its subtitles once.
  useEffect(() => {
    if (!clip || loaded) return;
    (async () => {
      const [{ data: sub }, { data: pre }] = await Promise.all([
        supabase.from('subtitles').select('segments, language').eq('clip_id', clip.id).maybeSingle(),
        supabase.from('subtitle_presets').select('*').order('created_at', { ascending: false }),
      ]);
      setStart(Number(clip.start_seconds));
      setEnd(Number(clip.end_seconds));
      setAspect(clip.aspect_ratio);
      setCrop({ mode: 'auto', center_x: 0.5, center_y: 0.5, zoom: 1, ...(clip.crop ?? {}) });
      setHook(clip.hook_text ?? '');
      setTitle(clip.title);
      const st = resolveStyle(clip.subtitle_theme, clip.subtitle_style);
      setStyle(st);
      setSegments((sub?.segments as SubtitleSegment[]) ?? []);
      setLanguage((sub?.language as string) ?? 'en');
      setPresets((pre as Preset[]) ?? []);
      setLoaded(true);
      initial.current = JSON.stringify({ s: Number(clip.start_seconds), e: Number(clip.end_seconds) });
    })().catch((e) => setError(errorMessage(e)));
  }, [clip, loaded]);

  const trimChanged = useMemo(() => !!clip && (Math.abs(start - Number(clip.start_seconds)) > 0.01 || Math.abs(end - Number(clip.end_seconds)) > 0.01), [clip, start, end]);
  const duration = end - start;
  const maxEnd = sourceDuration ?? Infinity;

  const setTrimStart = (v: number) => {
    const s = Math.max(0, Math.min(v, end - MIN_LEN));
    setStart(round3(s));
    if (end - s > MAX_LEN) setEnd(round3(s + MAX_LEN));
    setSeekKey((k) => k + 1);
  };
  const setTrimEnd = (v: number) => {
    const e = Math.min(maxEnd, Math.max(v, start + MIN_LEN));
    setEnd(round3(e));
    if (e - start > MAX_LEN) setStart(round3(e - MAX_LEN));
  };

  const applyTheme = (id: string) => setStyle((s) => ({ ...getTheme(id).style, position: s.position === getTheme(id).style.position ? s.position : getTheme(id).style.position }));
  const patchStyle = (p: Partial<SubtitleStyle>) => setStyle((s) => ({ ...s, ...p }));

  const changeWordsPerLine = (n: number) => {
    patchStyle({ words_per_line: n });
    const words = segments.flatMap((s) => s.words);
    if (words.length) setSegments(groupWordsIntoLines(words, n));
  };

  const updateSegment = (i: number, patch: Partial<SubtitleSegment> & { text?: string }) => {
    setSegments((segs) =>
      segs.map((s, idx) => {
        if (idx !== i) return s;
        let next = s;
        if (patch.text !== undefined) {
          next = retimeSegment(s, patch.text);
          setTextEdited(true);
        }
        if (patch.start !== undefined || patch.end !== undefined) {
          const ns = patch.start ?? next.start;
          const ne = Math.max(ns + 0.1, patch.end ?? next.end);
          const oldDur = Math.max(0.05, next.end - next.start);
          const f = (t: number) => round3(ns + ((t - next.start) / oldDur) * (ne - ns));
          next = { ...next, start: round3(ns), end: round3(ne), words: next.words.map((w) => ({ ...w, start: f(w.start), end: f(w.end) })) };
          setTextEdited(true);
        }
        return next;
      }),
    );
  };

  const deleteSegment = (i: number) => {
    setSegments((s) => s.filter((_, idx) => idx !== i));
    setTextEdited(true);
  };

  const togglePlay = useCallback(() => setPlaying((p) => !p), []);

  async function savePreset() {
    const name = presetName.trim();
    if (!name || !user) return;
    const { data, error } = await supabase.from('subtitle_presets').insert({ user_id: user.id, name, style }).select('*').single();
    if (error) return toast.error(error.code === '23505' ? 'You already have a preset with that name.' : error.message);
    setPresets((p) => [data as Preset, ...p]);
    setPresetName('');
    toast.success('Preset saved.');
  }

  async function deletePreset(id: string) {
    const { error } = await supabase.from('subtitle_presets').delete().eq('id', id);
    if (error) return toast.error(error.message);
    setPresets((p) => p.filter((x) => x.id !== id));
  }

  async function save() {
    if (!clip) return;
    setError(null);
    if (duration < MIN_LEN) return setError(`Clips must be at least ${MIN_LEN} seconds long.`);
    if (!title.trim()) return setError('Give the clip a title.');
    setSaving(true);
    try {
      // The camera path is measured from the clip start, so it moves with the trim.
      const startShift = start - Number(clip.start_seconds);
      const payloadCrop: CropSettings = { ...crop };
      if (crop.path && crop.path.length >= 2) payloadCrop.path = shiftPath(crop.path, startShift, end - start);
      await api(`/api/clips/${clip.id}/rerender`, {
        method: 'POST',
        body: {
          title: title.trim(),
          start_seconds: start,
          end_seconds: end,
          aspect_ratio: aspect,
          crop: payloadCrop,
          hook_text: hook.trim() || null,
          subtitle_theme: style.theme,
          subtitle_style: style,
          // If the trim changed and nobody edited the words, subtitles are rebuilt from the transcript.
          regenerate_subtitles: trimChanged && !textEdited,
          subtitle_segments: trimChanged && !textEdited ? undefined : segments,
          subtitle_delta: trimChanged ? round3(Number(clip.start_seconds) - start) : 0,
          language,
        },
      });
      void qc.invalidateQueries({ queryKey: ['clip', clip.id] });
      void qc.invalidateQueries({ queryKey: ['clips'] });
      toast.success('Changes saved. Re-rendering your clip…');
      navigate(`/projects/${clip.project_id}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  if (clipQ.isLoading) return <Skeleton className="h-96" />;
  if (!clip) return <EmptyState icon={<Trash2 className="h-6 w-6" />} title="Clip not found" action={<Button onClick={() => navigate('/library')}>Back to library</Button>} />;

  const livePreviewSegments = segments;
  const srtPreview = segmentsToSrt(segments);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to={`/projects/${clip.project_id}`} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Back to project
        </Link>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => navigate(-1)}>Discard</Button>
          <Button onClick={save} loading={saving}><Save className="h-4 w-4" /> Save changes</Button>
        </div>
      </div>

      <ErrorBanner message={error} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_1fr]">
        {/* Preview column */}
        <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <Preview
            src={src}
            start={start}
            end={end}
            aspect={aspect}
            crop={crop}
            hook={hook}
            segments={livePreviewSegments}
            style={style}
            playing={playing}
            onPlayingChange={setPlaying}
            seekKey={seekKey}
            onVideoSize={(w, h) => setVidSize({ w, h })}
          />
          <div className="flex items-center justify-center gap-2">
            <Button variant="secondary" onClick={togglePlay} disabled={!src}>
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} {playing ? 'Pause' : 'Play'}
            </Button>
            <Button variant="ghost" onClick={() => setSeekKey((k) => k + 1)} aria-label="Restart"><RotateCcw className="h-4 w-4" /></Button>
          </div>
          <p className="text-center text-xs text-muted">
            Preview uses the processed source video. The final render is re-encoded at full quality.
            {!src && original.isFetched && ' The working copy of the source is not available, so preview is disabled.'}
          </p>
        </div>

        {/* Controls column */}
        <div className="space-y-6">
          <Card className="space-y-4 p-5">
            <Field label="Title" htmlFor="title"><Input id="title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Field>
            <Field label="Opening hook text" htmlFor="hook" hint="Shown for the first 2.5 seconds. Write something that reflects what is actually said. Leave blank for no hook.">
              <Textarea id="hook" rows={2} maxLength={120} value={hook} onChange={(e) => setHook(e.target.value)} />
              {(clip?.analysis?.hook_options ?? []).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2" aria-label="Suggested hooks">
                  {(clip?.analysis?.hook_options ?? []).map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setHook(h)}
                      className={cn('rounded-full border px-3 py-1 text-left text-xs transition', hook === h ? 'border-accent bg-accent/15 text-accent' : 'border-line text-muted hover:border-accent/50 hover:text-white')}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              )}
            </Field>
          </Card>

          <Card className="space-y-5 p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Trim</h2>
              <div className="flex gap-2">
                <Badge>{formatDuration(duration)}</Badge>
                {(duration < 10 || duration > 60) && <Badge tone="warning">Best between 10–60s</Badge>}
              </div>
            </div>
            <div className="space-y-4">
              <TrimRow label="Start" value={start} max={Math.min(end - MIN_LEN, maxEnd)} onChange={setTrimStart} />
              <TrimRow label="End" value={end} min={start + MIN_LEN} max={Number.isFinite(maxEnd) ? maxEnd : end + 60} onChange={setTrimEnd} />
            </div>
            <p className="text-xs text-muted">Original timestamp {formatTime(start)} – {formatTime(end)}{sourceDuration ? ` of ${formatDuration(sourceDuration)}` : ''}.</p>
          </Card>

          <Card className="space-y-5 p-5">
            <h2 className="font-display text-lg font-bold">Format &amp; framing</h2>
            <Segmented<AspectRatio>
              value={aspect}
              onChange={setAspect}
              options={[{ value: '9:16', label: '9:16 Vertical' }, { value: '1:1', label: '1:1 Square' }, { value: '16:9', label: '16:9 Landscape' }]}
            />
            {aspect !== '16:9' || (vidSize && vidSize.w / vidSize.h < 16 / 9 - 0.05) ? (
              <>
                <Segmented<CropSettings['mode']>
                  value={crop.mode}
                  onChange={(m) => setCrop((c) => ({ ...c, mode: m }))}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    ...(crop.path && crop.path.length >= 2 ? [{ value: 'follow' as const, label: 'Follow speaker' }] : []),
                    ...(crop.split && aspect === '9:16' ? [{ value: 'split' as const, label: 'Split (2 people)' }] : []),
                    { value: 'manual', label: 'Manual' },
                    { value: 'blur_fill', label: 'Blurred fill' },
                  ]}
                />
                {crop.mode !== 'blur_fill' && crop.mode !== 'split' && crop.mode !== 'follow' && (
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Slider label="Horizontal" value={crop.center_x} min={0} max={1} step={0.01} onChange={(v) => setCrop((c) => ({ ...c, mode: 'manual', center_x: v }))} />
                    <Slider label="Vertical" value={crop.center_y} min={0} max={1} step={0.01} onChange={(v) => setCrop((c) => ({ ...c, mode: 'manual', center_y: v }))} />
                    <Slider label="Zoom" value={crop.zoom} min={1} max={2.5} step={0.05} onChange={(v) => setCrop((c) => ({ ...c, zoom: v }))} format={(v) => `${v.toFixed(2)}×`} />
                  </div>
                )}
                <p className="text-xs text-muted">
                  {crop.mode === 'auto' ? 'Auto keeps the people the AI found in frame. Moving a slider switches to manual.' : crop.mode === 'follow' ? 'The frame moves to whoever is speaking (estimated from mouth movement, so it can be wrong). Switch to Manual or Blurred fill if it picks the wrong person.' : crop.mode === 'split' ? 'Two people are shown stacked, one above the other, with captions on the seam between them.' : crop.mode === 'blur_fill' ? 'The full frame is shown over a blurred copy of itself, so nothing is cropped.' : 'You control the crop window position and zoom.'}
                </p>
              </>
            ) : (
              <p className="text-xs text-muted">The source is already landscape, so no cropping is needed.</p>
            )}
          </Card>

          <Card className="space-y-5 p-5">
            <h2 className="font-display text-lg font-bold">Subtitle style</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
              {SUBTITLE_THEMES.map((t) => (
                <button key={t.id} onClick={() => applyTheme(t.id)} className={cn('group rounded-xl border p-2 text-left transition', style.theme === t.id ? 'border-accent bg-accent/10' : 'border-line hover:border-muted/60')} aria-pressed={style.theme === t.id}>
                  <div className="flex h-16 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-elevated to-bg">
                    <SubtitleSample style={t.style} text="Great clip" scale={0.2} />
                  </div>
                  <p className="mt-1.5 truncate text-xs font-semibold">{t.name}</p>
                </button>
              ))}
            </div>

            {presets.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Your presets</p>
                <div className="flex flex-wrap gap-2">
                  {presets.map((p) => (
                    <span key={p.id} className="inline-flex items-center overflow-hidden rounded-full border border-line text-xs">
                      <button className="px-3 py-1.5 hover:bg-elevated" onClick={() => setStyle({ ...p.style })}>{p.name}</button>
                      <button className="border-l border-line px-2 py-1.5 text-muted hover:bg-danger/10 hover:text-danger" onClick={() => void deletePreset(p.id)} aria-label={`Delete preset ${p.name}`}><Trash2 className="h-3 w-3" /></button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Font" htmlFor="font">
                <Select id="font" value={style.font_family} onChange={(e) => patchStyle({ font_family: e.target.value })}>
                  {SUBTITLE_FONTS.map((f) => <option key={f}>{f}</option>)}
                </Select>
              </Field>
              <Field label="Animation" htmlFor="anim">
                <Select id="anim" value={style.animation} onChange={(e) => patchStyle({ animation: e.target.value as SubtitleStyle['animation'] })}>
                  {SUBTITLE_ANIMATIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                </Select>
              </Field>
              <Slider label="Font size" value={style.font_size} min={28} max={120} step={1} onChange={(v) => patchStyle({ font_size: v })} format={(v) => `${Math.round(v)}`} />
              <Slider label="Words per line" value={style.words_per_line} min={1} max={8} step={1} onChange={(v) => changeWordsPerLine(Math.round(v))} format={(v) => String(Math.round(v))} />
              <Slider label="Outline width" value={style.outline_width} min={0} max={16} step={1} onChange={(v) => patchStyle({ outline_width: v })} format={(v) => String(Math.round(v))} />
              <Slider label="Vertical offset" value={style.offset_y} min={-0.3} max={0.3} step={0.01} onChange={(v) => patchStyle({ offset_y: v })} format={(v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`} />
              <ColorField label="Text colour" value={style.text_color} onChange={(v) => patchStyle({ text_color: v })} />
              <ColorField label="Highlight colour" value={style.highlight_color} onChange={(v) => patchStyle({ highlight_color: v })} />
              <ColorField label="Outline / glow colour" value={style.outline_color} onChange={(v) => patchStyle({ outline_color: v })} />
              <Field label="Position">
                <Segmented<SubtitleStyle['position']> value={style.position} onChange={(v) => patchStyle({ position: v })} options={[{ value: 'top', label: 'Top' }, { value: 'middle', label: 'Middle' }, { value: 'bottom', label: 'Bottom' }]} />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <ToggleRow label="Uppercase" checked={style.uppercase} onChange={(v) => patchStyle({ uppercase: v })} />
              <ToggleRow label="Shadow" checked={style.shadow} onChange={(v) => patchStyle({ shadow: v })} />
              <ToggleRow label="Background box" checked={!!style.background_color} onChange={(v) => patchStyle({ background_color: v ? style.background_color ?? '#000000' : null })} />
            </div>
            {style.background_color && (
              <div className="grid gap-4 sm:grid-cols-2">
                <ColorField label="Background colour" value={style.background_color} onChange={(v) => patchStyle({ background_color: v })} />
                <Slider label="Background opacity" value={style.background_opacity} min={0.1} max={1} step={0.05} onChange={(v) => patchStyle({ background_opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
              </div>
            )}

            <div className="flex gap-2 border-t border-line pt-4">
              <Input value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="Preset name" maxLength={60} aria-label="Preset name" />
              <Button variant="secondary" onClick={savePreset} disabled={!presetName.trim()}><Bookmark className="h-4 w-4" /> Save preset</Button>
            </div>
          </Card>

          <Card className="space-y-4 p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Subtitle text &amp; timing</h2>
              <Badge>{segments.length} lines</Badge>
            </div>
            {segments.length === 0 ? (
              <p className="text-sm text-muted">No speech was detected in this clip, so there are no subtitles to edit.</p>
            ) : (
              <ul className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
                {segments.map((seg, i) => (
                  <li key={`${i}-${seg.start}`} className="space-y-2 rounded-xl border border-line p-3">
                    <Input value={seg.text} onChange={(e) => updateSegment(i, { text: e.target.value })} aria-label={`Subtitle line ${i + 1}`} className="h-10" />
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      <label className="flex items-center gap-1.5">Start
                        <input type="number" step={0.1} min={0} value={seg.start} onChange={(e) => updateSegment(i, { start: Number(e.target.value) })} className="h-8 w-20 rounded-lg border border-line bg-bg/60 px-2 text-ink" />
                      </label>
                      <label className="flex items-center gap-1.5">End
                        <input type="number" step={0.1} min={0} value={seg.end} onChange={(e) => updateSegment(i, { end: Number(e.target.value) })} className="h-8 w-20 rounded-lg border border-line bg-bg/60 px-2 text-ink" />
                      </label>
                      <button className="ml-auto rounded-lg p-1.5 hover:bg-danger/10 hover:text-danger" onClick={() => deleteSegment(i)} aria-label={`Delete line ${i + 1}`}><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {trimChanged && !textEdited && <p className="text-xs text-muted">You changed the trim, so subtitles will be regenerated from the transcript for the new range when you save.</p>}
            {trimChanged && textEdited && <p className="text-xs text-warning">You edited subtitles and changed the trim. Lines are shifted to the new start; words outside the old range are not added.</p>}
            <details className="text-xs text-muted">
              <summary className="cursor-pointer hover:text-ink">SRT preview</summary>
              <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-bg/60 p-3 text-[11px] leading-relaxed">{srtPreview || '(empty)'}</pre>
            </details>
          </Card>
        </div>
      </div>
    </div>
  );
}

function TrimRow({ label, value, min = 0, max, onChange }: { label: string; value: number; min?: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-10 text-sm text-muted">{label}</span>
      <input type="range" min={min} max={Math.max(max, min + 0.1)} step={0.1} value={Math.min(Math.max(value, min), Math.max(max, min + 0.1))} onChange={(e) => onChange(Number(e.target.value))} className="h-2 flex-1 accent-[rgb(124,108,255)]" aria-label={`${label} time`} />
      <input type="number" step={0.1} min={0} value={Number(value.toFixed(1))} onChange={(e) => onChange(Number(e.target.value))} className="h-9 w-24 rounded-lg border border-line bg-bg/60 px-2 text-sm" aria-label={`${label} seconds`} />
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange, format }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-sm"><span className="font-medium">{label}</span><span className="text-muted tabular-nums">{format ? format(value) : value.toFixed(2)}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-2 w-full accent-[rgb(124,108,255)]" aria-label={label} />
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff'} onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-10 w-12 cursor-pointer rounded-lg border border-line bg-transparent p-1" aria-label={label} />
        <span className="font-mono text-xs text-muted">{value}</span>
      </div>
    </Field>
  );
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-line px-3 py-2.5">
      <span className="text-sm font-medium">{label}</span>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}
