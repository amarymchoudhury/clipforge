import { Link } from 'react-router-dom';
import {
  ArrowRight,
  AudioLines,
  Captions,
  Crop,
  Download,
  Gauge,
  Layers,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { LinkButton } from '@/components/ui';
import { Logo } from '@/components/Logo';
import { SubtitleSample, useFrameScale } from '@/components/Subtitles';
import { getTheme } from '@shared/subtitleThemes';
import { useAuth } from '@/auth/AuthProvider';

const features = [
  { icon: Sparkles, title: 'AI moment detection', text: 'Reads the whole transcript to find funny, surprising, emotional and insightful moments, not random cuts.' },
  { icon: Wand2, title: 'Hooks that match the footage', text: 'Every clip gets an opening hook written from what is actually said. Nothing is ever made up or put in the speaker\'s mouth.' },
  { icon: Captions, title: 'Word-accurate subtitles', text: 'Ten subtitle themes with animated, word-synced captions. Edit text, timing and style before you export.' },
  { icon: Crop, title: 'Smart vertical framing', text: 'Detects the speaker and keeps faces in frame for 9:16, with blurred-background fill when it suits.' },
  { icon: Gauge, title: 'Quality scores', text: 'Each clip is scored on opening, entertainment, clarity, standalone context and pacing so you can pick winners fast.' },
  { icon: Layers, title: 'Every common format', text: 'MP4, MOV, MKV, AVI, WEBM and more. We inspect the real codec and convert it for you.' },
];

const steps = [
  { icon: Upload, title: 'Upload or paste a link', text: 'Drop in a long video from your device, or import a supported URL.' },
  { icon: AudioLines, title: 'AI analyses everything', text: 'Transcription, moment detection, boundary checks and de-duplication run in the background.' },
  { icon: Captions, title: 'Review and refine', text: 'Preview each clip, adjust trim, crop and captions, and favourite your picks.' },
  { icon: Download, title: 'Export for any platform', text: 'Download MP4 clips or a ZIP, with captions burned in, plus SRT files.' },
];

const benefits = [
  'Turn one hour-long video into dozens of shareable clips',
  'Clips make sense on their own, with clean starts and endings',
  'Tuned exports for TikTok, Reels, Shorts and Facebook',
  'Approval-based access keeps your workspace private',
  'Your videos stay in your private storage',
];

function ExampleCard({ themeId, hook, caption, score }: { themeId: string; hook: string; caption: string; score: number }) {
  const { ref, scale } = useFrameScale<HTMLDivElement>();
  const style = getTheme(themeId).style;
  return (
    <div className="w-full">
      <div ref={ref} className="relative aspect-[9/16] overflow-hidden rounded-2xl border border-line bg-gradient-to-b from-elevated via-surface to-bg shadow-card">
        <div className="absolute inset-x-3 top-3 rounded-lg bg-black/55 px-2.5 py-1.5 text-center text-[11px] font-bold uppercase tracking-wide text-white backdrop-blur">
          {hook}
        </div>
        <div className="absolute inset-0 flex items-center justify-center opacity-30">
          <div className="h-24 w-24 rounded-full bg-accent/40 blur-2xl" />
        </div>
        <div className="absolute left-1/2 top-[74%] w-full -translate-x-1/2 -translate-y-full text-center">
          <SubtitleSample style={style} text={caption} scale={scale} />
        </div>
        <div className="absolute bottom-3 right-3 rounded-full bg-success/20 px-2 py-0.5 text-[11px] font-bold text-success">{score}</div>
      </div>
      <p className="mt-2 text-center text-xs text-muted">{getTheme(themeId).name}</p>
    </div>
  );
}

export default function Landing() {
  const { user } = useAuth();
  return (
    <div className="min-h-screen">
      <header className="glass sticky top-0 z-30 border-b border-line/60">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Logo />
          <nav className="hidden items-center gap-7 text-sm text-muted md:flex">
            <a href="#features" className="hover:text-ink">Features</a>
            <a href="#how" className="hover:text-ink">How it works</a>
            <a href="#examples" className="hover:text-ink">Examples</a>
            <a href="#benefits" className="hover:text-ink">Benefits</a>
          </nav>
          <div className="flex items-center gap-2">
            {user ? (
              <LinkButton to="/dashboard" size="sm">Open dashboard</LinkButton>
            ) : (
              <>
                <LinkButton to="/login" variant="ghost" size="sm">Log in</LinkButton>
                <LinkButton to="/register" size="sm">Get started</LinkButton>
              </>
            )}
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-6xl px-4 pb-20 pt-16 text-center sm:px-6 sm:pt-24">
        <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/70 px-3 py-1 text-xs font-medium text-muted">
          <Sparkles className="h-3.5 w-3.5 text-accent" /> AI-powered video clipping
        </span>
        <h1 className="mx-auto mt-6 max-w-4xl font-display text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">
          Turn Long Videos Into <span className="text-gradient">Viral-Ready Clips.</span>
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-base text-muted sm:text-lg">
          Let AI find your best moments, create engaging short-form videos and automatically add stunning subtitles. All in minutes.
        </p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <LinkButton to={user ? '/upload' : '/register'} size="lg">
            Get Started <ArrowRight className="h-4 w-4" />
          </LinkButton>
          <LinkButton to={user ? '/dashboard' : '/login'} variant="outline" size="lg">
            {user ? 'Dashboard' : 'Log In'}
          </LinkButton>
        </div>
        <p className="mt-4 text-xs text-muted">New accounts are reviewed by an administrator before access is granted.</p>
      </section>

      <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6">
        <h2 className="font-display text-3xl font-extrabold tracking-tight">Built to find clips people actually watch</h2>
        <p className="mt-2 max-w-2xl text-muted">Everything you need to go from a long recording to a library of polished short-form videos.</p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl border border-line bg-surface/70 p-6 transition hover:border-accent/40">
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-accent/15 text-accent">
                <Icon className="h-5 w-5" />
              </div>
              <h3 className="font-display text-lg font-bold">{title}</h3>
              <p className="mt-1.5 text-sm text-muted">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6">
        <h2 className="font-display text-3xl font-extrabold tracking-tight">How it works</h2>
        <ol className="mt-10 grid gap-4 md:grid-cols-4">
          {steps.map(({ icon: Icon, title, text }, i) => (
            <li key={title} className="relative rounded-2xl border border-line bg-surface/70 p-6">
              <span className="absolute right-5 top-4 font-display text-4xl font-extrabold text-line">{i + 1}</span>
              <Icon className="mb-4 h-6 w-6 text-accent" />
              <h3 className="font-display font-bold">{title}</h3>
              <p className="mt-1.5 text-sm text-muted">{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="examples" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6">
        <h2 className="font-display text-3xl font-extrabold tracking-tight">What a finished clip looks like</h2>
        <p className="mt-2 max-w-2xl text-muted">
          Illustrations of the subtitle themes and hook overlay. Your own clips are generated from your videos.
        </p>
        <div className="mx-auto mt-10 grid max-w-3xl grid-cols-2 gap-5 md:max-w-none md:grid-cols-4">
          <ExampleCard themeId="mrbeast" hook="Here's what most people get wrong" caption="This changes everything" score={92} />
          <ExampleCard themeId="karaoke" hook="Listen to what happens next" caption="Words light up as spoken" score={88} />
          <ExampleCard themeId="podcast" hook="Nobody talks about this" caption="Podcast style captions" score={85} />
          <ExampleCard themeId="neon" hook="I never expected this" caption="Neon glow subtitles" score={81} />
        </div>
      </section>

      <section id="benefits" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6">
        <div className="grid items-center gap-10 rounded-3xl border border-line bg-surface/70 p-8 md:grid-cols-2 md:p-12">
          <div>
            <h2 className="font-display text-3xl font-extrabold tracking-tight">Why creators use ClipForge</h2>
            <ul className="mt-6 space-y-3">
              {benefits.map((b) => (
                <li key={b} className="flex items-start gap-3 text-sm">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  {b}
                </li>
              ))}
            </ul>
          </div>
          <div className="text-center md:text-left">
            <p className="font-display text-2xl font-bold">Ready to clip your next video?</p>
            <p className="mt-2 text-muted">Create an account and an administrator will approve your access.</p>
            <LinkButton to={user ? '/upload' : '/register'} size="lg" className="mt-6">
              Get Started <ArrowRight className="h-4 w-4" />
            </LinkButton>
          </div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm text-muted sm:flex-row sm:px-6">
          <Logo />
          <div className="flex gap-6">
            <Link to="/login" className="hover:text-ink">Log in</Link>
            <Link to="/register" className="hover:text-ink">Register</Link>
            <a href="#features" className="hover:text-ink">Features</a>
          </div>
          <p>© {new Date().getFullYear()} ClipForge</p>
        </div>
      </footer>
    </div>
  );
}
