# ClipForge: AI video clipping platform

Upload a long video (or import a link), let AI find the best moments, and get short vertical clips with
hooks, scores, word-synced subtitles and platform-ready exports. Access is invite-only: every new account
waits for an administrator's approval.

```
Browser (React, GitHub Pages) ──► Supabase  (Auth · Postgres + RLS · private Storage)
        │                               ▲
        └──► Processing backend (Node + FFmpeg + Python/OpenCV) ──► OpenAI-compatible Whisper
                      │                                         └─► LLM (Anthropic or OpenAI-compatible)
                      └─ job worker claims rows from `processing_jobs` (FOR UPDATE SKIP LOCKED)
```

| Part | Where | What it does |
|------|-------|--------------|
| `frontend/` | GitHub Pages | React 18 + TypeScript + Vite + Tailwind UI. No secrets: only the public Supabase URL and anon key. |
| `backend/` | Docker host (Fly.io, Railway, Render, VPS…) | Express API, background job worker, FFmpeg pipeline, AI calls, exports. Holds every secret. |
| `database/migrations/` | Supabase | Schema, Row Level Security, admin approval logic, storage policies. |
| `shared/` | both | Types, subtitle themes, subtitle utilities. |

**New here? Follow [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md): a step-by-step guide (accounts, keys, settings, commands) for GitHub Pages + a separate backend host.**

GitHub Pages only serves static files, so the app cannot run FFmpeg or hold API keys there. That is why
the backend is separate and the frontend reaches it through `VITE_API_URL`.

## Features

- Email/password accounts with email verification, forgot/reset password, and **PENDING APPROVAL** status.
- Admin dashboard: approve, reject (with reason), suspend, reactivate and delete accounts. Enforced in the
  database (RLS + security-definer functions) and again in the backend, never only in the browser.
- Upload from device (resumable, up to your storage limit) or import a URL (via `yt-dlp`, with clear errors
  when a platform blocks downloads).
- Real format inspection with FFprobe (not file extensions). MP4, MOV, MKV, AVI, WEBM, FLV, WMV, MPEG/MPG,
  M4V, 3GP, TS, MTS, M2TS, OGV and VOB are normalised to H.264/AAC with FFmpeg; corrupted or audio-only
  files produce a clear message.
- Pipeline: transcription (word timestamps) → sentence building → frame scan (OpenCV: scene cuts, motion, faces)
  → LLM moment detection over every part of the video (with a retry and a "second look" for sparse sections)
  → boundary refinement → measured scoring → diversity selection → optional full-text AI review
  → optional vision review → safe hooks → speaker-aware framing → rendering with burned-in subtitles.
- Clips are 10–60 s, start and end on sentence boundaries, are scored (opening, entertainment, clarity,
  standalone context, pacing, overall), and get a hook, description, three title ideas, hashtags and category.
- Aspect ratios 9:16 (default), 1:1 and 16:9; face-based auto crop, **speaker-following camera**, **stacked split for two
  people**, manual crop, or blurred-background fill.
- Ten subtitle themes (Classic White, MrBeast Style, Minimalist, Podcast, Cinematic, Gaming, Viral, Professional,
  Neon, Karaoke) with font, size, colours, outline/shadow, position, animation and background; custom presets.
- Clip editor: trim, aspect ratio, crop, hook text, subtitle text/timing/style, live preview, save and re-render.
- Library: search, sort (best first, order in video, longest), filter (all / top picks / favourites), favourites, a
  timeline of where clips come from, side-by-side **compare** of 2–3 clips, one-by-one **review mode**
  (← → and F), select all, rename, delete, bulk download.
- Export: MP4 (H.264 + AAC), with or without burned subtitles, optional SRT, ZIP for several clips, presets for
  TikTok, Instagram Reels, Facebook Reels and YouTube Shorts, with progress.
- Background jobs with automatic retries and a manual retry button, processing history, in-app notifications.
- Settings: profile, password, default subtitle theme and aspect ratio, export preferences.

## How clip quality is protected

- The LLM does not pick timestamps. It picks **sentence ranges** from the numbered transcript, so clips cannot
  start or end mid-sentence. Start and end are then moved just outside the first and last spoken word, and up to
  two leading filler words ("um", "so", "and"...) are trimmed from the opening.
- **Whole-video coverage.** Windows of about 12 minutes (90 s overlap) are analysed in parallel; each is tried twice,
  sparse sections get a second look, and failed sections are reported in the project's analysis summary instead of
  being silently skipped.
- **Scores are computed here.** The model gives sub-scores; the backend blends them with measurements (speaking
  pace and pauses, opening heuristics, a penalty for clips that depend on earlier context, and an optional visual
  score) and computes the overall itself. Clips under `MIN_CLIP_SCORE` are dropped; 10–60 s is enforced.
- **Diversity.** Overlapping clips, clips closer than 30 s, near-identical wording, the same topic label nearby and
  crowded neighbourhoods are rejected or penalised, so clips come from different moments across the video.
- **A second opinion.** With `AI_REVIEW=true` (default) the shortlist is re-read in full by the model acting as an
  editor, which can drop clips and propose better openings. If it fails, first-pass results are kept with a warning.
- **Hooks are never quotations.** Quotation marks are stripped; numbers and names must appear in the clip; absolutes
  ("always", "best"...), clickbait phrases, attribution verbs ("admits", "confesses") and invented first-person
  lines are rejected. Among safe options the strongest is chosen; if none is safe the clip simply has no hook.
- The visual score is only 10% of the overall and never decides a clip on its own.

## Known limitations (read these)

- **Visual analysis is heuristic.** Frames are scanned with OpenCV for scene cuts, motion and faces. Smile and
  mouth-movement signals use Haar cascades, which are weak: they are not emotion recognition and miss profile or
  small faces. An optional LLM check of three frames per clip (`VISION_REVIEW=true`) costs extra and was not run
  against a live provider while building this.
- **Speaker-following can be wrong.** "Who is talking" is guessed from mouth movement. When there is no clear
  signal framing falls back to blurred fill; the split layout is used only for exactly two people in 9:16.
  The editor lets you switch the crop mode.
- **Clip quality depends on the model** chosen in `LLM_MODEL`; the logic around it is tested with a stub model only.
- **URL import depends on the source site.** YouTube and many others often block server downloads (bot checks,
  sign-in, DRM). The app says so and asks the user to upload the file. Only import videos you have the right to use.
- **Subtitle size** in the final render is close to, but not pixel-identical with, the browser preview (libass vs CSS).
- **Supabase Storage limits**: the free plan caps each file at 50 MB. Raise *Storage → Settings → Upload file size
  limit* on a paid plan to upload large videos.
- Transcription quality and cost depend on your provider. Whisper-class models are assumed.

## Repository layout

```
.github/workflows/deploy-frontend.yml   GitHub Pages build + deploy
database/migrations/                    0001 schema · 0002 RLS/admin · 0003 storage · 0004 exports · 0005 keywords · 0006 hardening · 0007 clip intelligence
frontend/                               React app (src/pages, src/components, src/lib, src/auth)
backend/                                API, worker, pipeline (src/), frame/face analysis script (scripts/vision.py), tests (test/)
shared/                                 types + subtitle themes/utilities used by both
docs/                                   STRUCTURE.md, TEST_CHECKLIST.md
.env.example                            every variable in one place
```

## Setup

### 1. Supabase project

1. Create a project at <https://supabase.com>.
2. **Database → SQL editor**: run, in this order, the contents of
   `database/migrations/0001_schema.sql`, `0002_rls_and_admin.sql`, `0003_storage.sql`, `0004_exports.sql`,
   `0005_clip_keywords.sql`, `0006_hardening.sql`, `0007_clip_intelligence.sql` (all seven, in this order; run 0007 **before** deploying the new backend). (Or `supabase db push` if you use the Supabase CLI.)
3. **Authentication → Providers → Email**: enable email sign-up and keep **Confirm email** switched on.
4. **Authentication → URL configuration**: set *Site URL* to your Pages URL
   (`https://YOUR-USER.github.io/YOUR-REPO/`) and add it and `http://localhost:5173/` under *Redirect URLs*.
5. **Project Settings → API**: copy the project URL, the `anon` key (frontend) and the `service_role` key (backend only).
6. **Project Settings → Database**: copy the connection string (use the *session pooler* string if your backend host
   has no IPv6) for `DATABASE_URL`.
7. **Storage → Settings**: raise the global upload size limit as far as your plan allows.
8. Optional: **Authentication → SMTP** with your own mail provider, because the built-in sender is heavily rate-limited.

### 2. AI providers

| Purpose | Variables | Notes |
|---------|-----------|-------|
| Speech-to-text | `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `TRANSCRIPTION_MODEL` | Needs word-level timestamps (`whisper-1` does). Groq or a self-hosted Whisper server work via `OPENAI_BASE_URL`. |
| Moment detection, hooks, titles, hashtags | `LLM_PROVIDER` (`anthropic` or `openai`), `ANTHROPIC_API_KEY` or `LLM_OPENAI_API_KEY`, `LLM_MODEL` | Set `LLM_MODEL` to a model id your account can use. Pick a strong model: this step decides clip quality. |

### 3. Run locally

```bash
# backend (Node 22.6+, ffmpeg, python3 with opencv-python-headless, optionally yt-dlp)
cd backend
cp .env.example .env           # fill in every value
npm install
npm run dev                    # http://localhost:8080

# frontend
cd ../frontend
cp .env.example .env.local     # VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_API_URL=http://localhost:8080
npm install
npm run dev                    # http://localhost:5173
```

Commit the `package-lock.json` files that `npm install` creates (the deploy workflow uses `npm ci` when the
frontend lockfile exists and falls back to `npm install` otherwise).

### 4. First administrator

Admin rights are granted on the server side, never from the browser. Register in the app first and confirm the email, then
either:

- **Supabase SQL editor (no tools needed):**
  ```sql
  update public.profiles set status = 'approved', reviewed_at = now() where email = 'you@example.com';
  insert into public.admin_roles (user_id) select id from public.profiles where email = 'you@example.com' on conflict do nothing;
  ```
- or the script: in `backend/` run `BOOTSTRAP_ADMIN_EMAIL=you@example.com npm run bootstrap-admin` (needs a complete `backend/.env`).

Log in again: **Admin** appears in the sidebar and new registrations show up under *Pending*.

### 5. Deploy the backend

Any Docker host works. Build from the **repository root** so `shared/` is included:

```bash
docker build -f backend/Dockerfile -t clipforge-backend .
docker run -p 8080:8080 --env-file backend/.env -v clipforge-work:/data/work clipforge-backend
```

The image contains FFmpeg, Python + OpenCV, `yt-dlp` and the subtitle fonts. Set every backend variable from
`.env.example` as host secrets, and set `CORS_ORIGINS` to your Pages **origin** (`https://YOUR-USER.github.io`, no path).
Give it at least 2 GB RAM (4 GB recommended) and 2 vCPU; encoding time scales with video length. Health check: `GET /health`.
At start-up the backend checks that migrations 0004–0007 have been applied and exits with the list of missing files if not.
Use Supabase's **session pooler** connection string for `DATABASE_URL` unless your host has IPv6.
To scale, run one container with `RUN_WORKER=false` (API) and others with `RUN_WORKER=true`; the job claim is
safe across processes.

### 6. Deploy the frontend to GitHub Pages

1. Push the repository to GitHub.
2. **Settings → Pages → Source: GitHub Actions**.
3. **Settings → Secrets and variables → Actions → Variables**: add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
   `VITE_API_URL` (your deployed backend URL). These are public values.
4. Push to `main` (or run the workflow manually). The workflow first checks the three variables (and that `VITE_API_URL` is
   `https://` with no trailing slash), then builds with `VITE_BASE_PATH=/<repo-name>/` (or `/` for a `<user>.github.io` repository) and publishes. The app uses hash routing
   (`#/dashboard`), so deep links and refreshes work on Pages without a 404 workaround.

## Environment variables

See `.env.example` for the full annotated list.

| Variable | Where | Required | Purpose |
|----------|-------|----------|---------|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | frontend | yes | Public Supabase connection |
| `VITE_API_URL` | frontend | yes | Backend base URL |
| `VITE_BASE_PATH` | frontend | set by workflow | `/<repo>/` on Pages |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` | backend | yes | Server access to Supabase |
| `CORS_ORIGINS` | backend | yes | Allowed browser origins |
| `OPENAI_API_KEY` (+ `OPENAI_BASE_URL`, `TRANSCRIPTION_MODEL`) | backend | yes | Speech-to-text |
| `LLM_PROVIDER`, `LLM_MODEL`, `ANTHROPIC_API_KEY` / `LLM_OPENAI_API_KEY` | backend | yes | Clip analysis |
| `VISUAL_ANALYSIS` (true), `AI_REVIEW` (true), `VISION_REVIEW` (false), `VISION_REVIEW_MAX` (30), `RENDER_CONCURRENCY` (2, 1–4) | backend | no | Frame scan, full-text AI review, opt-in frame review by a vision model, parallel renders |
| `BOOTSTRAP_ADMIN_EMAIL` | backend | once | First administrator |
| `WORK_DIR`, `MAX_UPLOAD_GB`, `WORKER_CONCURRENCY`, `JOB_MAX_ATTEMPTS`, `MIN_CLIP_SCORE`, `RUN_WORKER` | backend | no | Processing tuning |
| `FFMPEG_PATH`, `FFPROBE_PATH`, `PYTHON_PATH`, `YTDLP_PATH`, `URL_IMPORT_ENABLED` | backend | no | Tool locations and URL import switch |

## Security model

- Authentication is Supabase Auth; the browser never decides access on its own.
- Every table has Row Level Security: owners only, and only while the account is `approved`. Users cannot change
  their own status, email or role (a trigger blocks it); admin actions go through functions that check `admin_roles`.
- The backend verifies the Supabase access token on every request, re-checks account status in the database, and
  checks `admin_roles` for admin routes. The service role key exists only on the backend.
- Storage buckets are private; paths must start with the user's id; downloads use short-lived signed URLs.
- URL import rejects private/internal addresses (SSRF guard) and runs `yt-dlp` with an argument array, never a shell.
  For defence in depth, run the backend where it cannot reach your internal network.

## Tests

```bash
cd backend && npm test        # sentences, chunk planning, moment detection (stub LLM), hooks, scoring, diversity,
                              # framing planner, visual scan (real OpenCV/FFmpeg), subtitles, real FFmpeg renders
                              # of follow/split crops and all ten themes, resume/concurrency, SSRF guard
```

See `docs/TEST_CHECKLIST.md` for the manual end-to-end checklist.
