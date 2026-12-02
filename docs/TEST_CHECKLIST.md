# End-to-end test checklist

Work through this after deploying. Tick each line.

## Accounts and approval
- [ ] Register with a new email; passwords that are too short or do not match show clear errors.
- [ ] The verification email arrives; before verifying, logging in says to verify the email.
- [ ] After verifying, login lands on **Account status** showing PENDING APPROVAL, with no access to `#/dashboard`.
- [ ] As admin: the new user appears under *Pending*. **Reject** with a reason: the user sees REJECTED and the reason.
- [ ] **Approve** (from Rejected): the user's page switches to the dashboard within ~15 s or after "Check again".
- [ ] **Suspend** locks the user out (status page); **Reactivate** restores access.
- [ ] **Delete** removes the account, its projects and its files.
- [ ] A normal user opening `#/admin` is redirected, and calling `/api/admin/users/<id>` with their token returns 403.
- [ ] In the browser console, `supabase.from('profiles').update({status:'approved'})` as a pending user is rejected.
- [ ] Forgot password email → reset page → new password works.

## Upload and processing
- [ ] Drag and drop an MP4; progress bar moves; project page shows the stepper through every stage.
- [ ] Upload an MKV/AVI/MOV/WEBM and a TS/VOB/WMV file: all process (check the codec shown on the project page).
- [ ] A renamed text file (`fake.mp4`) is rejected with a clear message; an audio-only file reports "No video stream".
- [ ] A video with no audio track fails with a clear message and a working **Retry** button.
- [ ] Paste a supported URL: title and thumbnail appear; a private/blocked URL explains why it cannot be imported.
- [ ] Stop the AI key (use a wrong key): the project fails with a configuration message; fix it and press **Retry**.
- [ ] Leaving the page mid-processing and returning shows progress; a notification arrives when clips are ready.

## Clips
- [ ] A 30–60 min video yields many clips, 10–60 s each, no two covering the same moment.
- [ ] No clip starts or ends mid-sentence; first words are not clipped.
- [ ] Hooks match what is said (no invented quotes). Scores and breakdowns look sensible.
- [ ] Vertical clips keep the speaker's face in frame. Two people far apart: stacked split (9:16) or camera following the speaker; no clear signal: blurred fill.
- [ ] Project page shows the analysis summary (coverage, warnings), top picks, timeline, and clips from different parts of the video (no near-duplicates).
- [ ] Compare 2-3 clips side by side; review mode (arrows, F to favourite); filters and sorting work.
- [ ] Hooks never contain quotation marks or claims that are not in the clip.
- [ ] Killing the backend during rendering and restarting renders only unfinished clips (no second AI analysis).
- [ ] Each of the 10 subtitle themes renders correctly in the editor preview and in a re-rendered clip.

## Editor
- [ ] Change start/end, aspect ratio, crop, hook text; preview updates; **Save changes** re-renders and the new file plays.
- [ ] Edit subtitle text and timing; saved result matches. Changing only the trim regenerates subtitles.
- [ ] Save a custom subtitle preset, reload the page, apply it, delete it.

## Library and export
- [ ] Search, sort by score/duration/date, filter by favourites, select all, rename, favourite, delete.
- [ ] Download one clip (MP4 plays everywhere). Download several: a ZIP arrives with all clips.
- [ ] Burned subtitles off gives a clean video; SRT on adds `.srt` files.
- [ ] TikTok / Reels / Shorts presets produce 9:16 H.264 + AAC files; open one in a phone gallery.

## Settings and ops
- [ ] Profile name, default theme and aspect ratio persist and prefill the upload page.
- [ ] Password change works.
- [ ] GitHub Pages: refresh on `#/library` and open a deep link in a new tab; both work.
- [ ] `GET /health` returns `{"ok":true}`; killing the backend mid-job and restarting resumes the job.
