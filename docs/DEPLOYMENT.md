# ClipForge: simple deployment guide

Goal: the website (frontend) on **GitHub Pages**, the video processing (backend) on a **separate host**, the
database/login/file storage on **Supabase**.

You do **not** need Visual Studio Code, Node.js, Docker or Python on your own computer for this guide.
The only tool you install is **Git** (step 5), or GitHub Desktop if you prefer clicking to typing.

Legend used below:

| Label | Meaning |
|-------|---------|
| 🧑 **TASK** | Something you do by hand in a web page |
| 🔑 **KEY** | A secret or ID you copy and keep safe |
| 📝 **ACCOUNT** | A website you must sign up for |
| ⚙️ **SETTING** | A switch or value you set in a dashboard |
| 💻 **COMMAND** | Text you type into a terminal |

Keep a scratch note open. You will copy several values between sites. **Never paste a secret into the
GitHub repository, an issue, or a chat.** Only the three `VITE_…` values go to GitHub, and those are public by design.

---

## 0. What you need (checklist)

**📝 Accounts to create (all have a sign-up page; some need a payment card):**

1. **GitHub** (free): <https://github.com>. Hosts the code and the website.
2. **Supabase** (free plan works for testing): <https://supabase.com>. Database, login, file storage.
3. **OpenAI** (pay-as-you-go, needs billing set up): <https://platform.openai.com>. Speech-to-text (Whisper).
4. **Anthropic** (pay-as-you-go) <https://console.anthropic.com>, *or* use OpenAI again for the clip-finding model.
5. **A backend host** that runs Docker containers, e.g. **Render** <https://render.com> or **Railway** <https://railway.app>.
   It must be a paid plan with **at least 2 GB RAM (4 GB recommended)**: video encoding does not fit on tiny free tiers.
   (This guide shows Render. Railway/Fly.io/a VPS work the same way: build `backend/Dockerfile`, set the same variables.)

**🔑 Keys and values you will collect:**

| Name | Where you get it | Goes into |
|------|------------------|-----------|
| Supabase **Project URL** | Supabase → Project Settings → API | frontend **and** backend |
| Supabase **anon (public) key** | same page | frontend only (public) |
| Supabase **service_role key** | same page | backend only (**secret**) |
| Supabase **database connection string** | Supabase → Connect → *Session pooler* | backend only (**secret**) |
| **OpenAI API key** | OpenAI → API keys | backend only (**secret**) |
| **Anthropic API key** | Anthropic console → API keys | backend only (**secret**) |
| **Model name** for clip finding | the provider's model list (you choose; pick a strong one) | backend `LLM_MODEL` |
| Your **GitHub username** and **repository name** | you choose them | CORS setting + Supabase redirect URL |

Decide your names now and write them down. Example: username `jane`, repository `clipforge`. Then your website will be
`https://jane.github.io/clipforge/`.

---

## 1. Supabase (database, login, storage)

1. 🧑 Create a new project (choose a region near you and set a database password; save the password).
2. 🧑 **SQL Editor → New query.** Open each file below from the downloaded project folder (`database/migrations/`),
   copy its whole text into the editor, press **Run**, and wait for "Success" **before** the next one.
   Run them **in this order, all seven, each once**:

   `0001_schema.sql` → `0002_rls_and_admin.sql` → `0003_storage.sql` → `0004_exports.sql` → `0005_clip_keywords.sql` → `0006_hardening.sql` → `0007_clip_intelligence.sql`

   (If the backend later refuses to start and says migrations are missing, it lists the exact files you skipped.)
3. ⚙️ **Authentication → Sign In / Providers → Email**: email sign-up **on**, **Confirm email on**.
4. ⚙️ **Authentication → URL Configuration**:
   - *Site URL*: `https://YOUR-USER.github.io/YOUR-REPO/`
   - *Redirect URLs*: add `https://YOUR-USER.github.io/YOUR-REPO/` (and, only if you test locally, `http://localhost:5173/`).
5. ⚙️ **Storage → Settings → Upload file size limit**: the **free plan allows at most 50 MB per file**, which is too
   small for most videos. For real use, upgrade the Supabase plan and raise the limit (e.g. 5 GB).
6. 🔑 Collect the values from the table above:
   - **Project Settings → API**: Project URL, `anon` key, `service_role` key.
   - **Connect → Session pooler**: the connection string (it looks like
     `postgresql://postgres.xxxx:[YOUR-PASSWORD]@aws-0-….pooler.supabase.com:5432/postgres`). Replace `[YOUR-PASSWORD]`
     with your database password. Use the **session pooler** (port 5432): it works from any host.
7. ⚙️ (Recommended) **Authentication → SMTP Settings**: add your own email sender. Supabase's built-in sender only
   sends a few emails per hour, which blocks sign-ups.

---

## 2. API keys

1. 📝🔑 **OpenAI**: create an account, add a payment method under Billing, then **API keys → Create new secret key**.
   This key powers the transcription (`whisper-1`).
2. 📝🔑 **Anthropic**: create an account, add credit, **API keys → Create key**. Note the **model name** you want to
   use from the Anthropic model list (you will type it as `LLM_MODEL`).
   - *Alternative:* use OpenAI for clip finding too. Then you need no Anthropic account; set
     `LLM_PROVIDER=openai` and `LLM_MODEL` to an OpenAI model name.

---

## 3. Put the project on GitHub

1. 📝 Sign in to GitHub. 🧑 **New repository** → name it (e.g. `clipforge`) → **Public** → do **not** add a README → Create.
   (Free GitHub accounts can only publish Pages from a public repository. That is fine: the repository contains no secrets.)
2. 🧑 Unzip `clipforge.zip` on your computer. You get a folder called `clipforge`.
3. 🧑 Install **Git**: <https://git-scm.com/downloads> (accept the defaults).
4. 💻 Open a terminal **inside the `clipforge` folder** (Windows: open the folder, click the address bar, type `cmd`, press Enter.
   Mac: right-click the folder → *New Terminal at Folder*) and run, replacing the address with your repository's:

   ```bash
   git init
   git add .
   git commit -m "ClipForge"
   git branch -M main
   git remote add origin https://github.com/YOUR-USER/YOUR-REPO.git
   git push -u origin main
   ```

   A browser window may ask you to sign in to GitHub the first time.
   *No terminal?* Install **GitHub Desktop** instead, choose *File → Add local repository → the folder → Publish repository*.
   (The GitHub website's "upload files" button stops at 100 files, and this project has more.)

---

## 4. Deploy the backend (Render example)

1. 📝 Create a Render account and connect your GitHub account.
2. 🧑 **New → Web Service →** pick your repository.
3. ⚙️ Settings:
   - **Language / Runtime**: Docker
   - **Dockerfile Path**: `backend/Dockerfile`
   - **Docker Build Context Directory**: `.` (the repository root; this is important, because the image needs the `shared/` folder)
   - **Instance type**: paid, **at least 2 GB RAM** (4 GB recommended)
   - **Health Check Path**: `/health`
4. ⚙️ **Environment variables** (add each; the secret ones stay only here):

   | Variable | Value |
   |----------|-------|
   | `SUPABASE_URL` | your Supabase Project URL |
   | `SUPABASE_SERVICE_ROLE_KEY` | 🔑 service_role key |
   | `DATABASE_URL` | 🔑 the **session pooler** connection string with your password filled in |
   | `CORS_ORIGINS` | `https://YOUR-USER.github.io` (the origin only: **no** `/YOUR-REPO`, no trailing slash) |
   | `OPENAI_API_KEY` | 🔑 your OpenAI key |
   | `LLM_PROVIDER` | `anthropic` (or `openai`) |
   | `ANTHROPIC_API_KEY` | 🔑 your Anthropic key (only if `LLM_PROVIDER=anthropic`) |
   | `LLM_OPENAI_API_KEY` | your OpenAI key (only if `LLM_PROVIDER=openai`) |
   | `LLM_MODEL` | the model name you chose |

   Everything else has a sensible default (see `.env.example` for the optional extras).
5. 🧑 **Create Web Service.** The first build takes several minutes. When it is live, open
   `https://YOUR-BACKEND-URL/health`. You should see `{"ok":true}`.
6. 🔑 Copy the backend's public URL (e.g. `https://clipforge-backend.onrender.com`). No trailing slash.

If the service stops straight away, open its **Logs**. The backend prints one clear line: a missing variable, a wrong
`DATABASE_URL`, or "the database is missing migrations: …".

---

## 5. Publish the website (GitHub Pages)

1. ⚙️ In your GitHub repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. ⚙️ **Settings → Secrets and variables → Actions → the *Variables* tab → New repository variable.** Add three
   (these are public values, so *Variables* is correct, not *Secrets*):

   | Name | Value |
   |------|-------|
   | `VITE_SUPABASE_URL` | your Supabase Project URL |
   | `VITE_SUPABASE_ANON_KEY` | your Supabase **anon** key (not service_role!) |
   | `VITE_API_URL` | your backend URL from step 4 (must start with `https://`, no trailing slash) |

3. 🧑 **Actions** tab → *Deploy frontend to GitHub Pages* → **Run workflow**. (It also runs on every push to `main`.)
   If a variable is missing or malformed the run stops with a message naming it.
4. 🧑 When it is green, open `https://YOUR-USER.github.io/YOUR-REPO/`.

---

## 6. Create the first administrator

1. 🧑 On your website click **Register** and sign up with your email. Open the confirmation email and click the link.
2. 🧑 In Supabase → **SQL Editor**, run this (change the email to yours, keep it in lower case):

   ```sql
   update public.profiles set status = 'approved', reviewed_at = now() where email = 'you@example.com';
   insert into public.admin_roles (user_id) select id from public.profiles where email = 'you@example.com' on conflict do nothing;
   ```
3. 🧑 Log in again. An **Admin** entry appears in the sidebar. From now on, new registrations appear there under
   *Pending* and you approve or reject them.

---

## 7. Check that everything works (10 minutes)

1. Backend `/health` shows `{"ok":true}`.
2. Register a second test account, confirm it: it shows "waiting for approval", and you can approve it as admin.
3. Upload a **short** test video (1–3 minutes, with clear speech; stay under your Supabase file-size limit).
4. Watch the progress bar reach 100%. Clips appear; play one; open it in the editor; try **Compare** with two clips;
   favourite one; **Download** it.
5. If something fails, see below.

### Common problems

| What you see | Likely cause and fix |
|--------------|---------------------|
| Page says "configuration missing" | The three `VITE_…` variables were not set before the build. Set them, re-run the workflow. |
| "Could not reach the processing server" | `VITE_API_URL` wrong, backend not running, or `CORS_ORIGINS` is not exactly `https://YOUR-USER.github.io`. |
| Upload fails immediately for large files | Supabase file-size limit (step 1.5). |
| Project stuck on "failed: … API key" | `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `LLM_MODEL` wrong, or the provider account has no credit. |
| Backend exits: "database is missing migrations" | Run the migration files it names (step 1.2). |
| Backend exits at start with a `DATABASE_URL` error | Use the *session pooler* string and make sure the password is filled in. |
| Confirmation email never arrives | Supabase's built-in email limit. Set up SMTP (step 1.7). |
| Email confirmation link says the link is invalid | Open the link in the same browser you registered in; if it still fails, just log in (the email is usually confirmed already). |

---

## Updating later

Push changes to `main`: the website redeploys automatically. For the backend, use your host's *Manual Deploy* (or turn on
auto-deploy). If a new version comes with a new file in `database/migrations/`, run it in the Supabase SQL editor **before**
deploying the backend.
