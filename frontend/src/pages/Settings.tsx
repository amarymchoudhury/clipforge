import { useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input, Segmented, Select, Toggle } from '@/components/ui';
import { SubtitleSample } from '@/components/Subtitles';
import { useToast } from '@/components/Toast';
import { useAuth } from '@/auth/AuthProvider';
import { supabase } from '@/lib/supabase';
import { errorMessage } from '@/lib/api';
import { fieldErrors, friendlyAuthError, resetSchema } from '@/lib/validation';
import { SUBTITLE_THEMES, getTheme } from '@shared/subtitleThemes';
import type { AspectRatio, ExportPlatform, ExportPreferences } from '@shared/types';

export default function Settings() {
  const { profile, user, refreshProfile, updatePassword } = useAuth();
  const toast = useToast();

  const [name, setName] = useState(profile?.display_name ?? '');
  const [theme, setTheme] = useState(profile?.default_subtitle_theme ?? 'classic_white');
  const [aspect, setAspect] = useState<AspectRatio>(profile?.default_aspect_ratio ?? '9:16');
  const prefs = profile?.export_preferences ?? {};
  const [platform, setPlatform] = useState<ExportPlatform>(prefs.platform ?? 'generic');
  const [resolution, setResolution] = useState<720 | 1080>(prefs.resolution === 720 ? 720 : 1080);
  const [burn, setBurn] = useState(prefs.burn_subtitles ?? true);
  const [srt, setSrt] = useState(prefs.include_srt ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setError(null);
    if (name.trim().length > 80) return setError('Keep your name under 80 characters.');
    setSaving(true);
    const export_preferences: ExportPreferences = { platform, resolution, burn_subtitles: burn, include_srt: srt };
    const { error } = await supabase
      .from('profiles')
      .update({
        display_name: name.trim() || null,
        default_subtitle_theme: theme,
        default_aspect_ratio: aspect,
        export_preferences,
      })
      .eq('id', user.id);
    setSaving(false);
    if (error) return setError(error.message);
    await refreshProfile();
    toast.success('Settings saved.');
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPwError(null);
    const errs = fieldErrors(resetSchema, { password: pw, confirm: pw2 });
    setPwErrors(errs ?? {});
    if (errs) return;
    setPwBusy(true);
    try {
      await updatePassword(pw);
      setPw('');
      setPw2('');
      toast.success('Password updated.');
    } catch (err) {
      setPwError(friendlyAuthError(errorMessage(err)));
    } finally {
      setPwBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight">Settings</h1>
        <p className="mt-1 text-muted">Your profile, defaults for new projects and export preferences.</p>
      </div>

      <form onSubmit={saveProfile} className="space-y-6">
        <Card className="space-y-4 p-5 sm:p-6">
          <h2 className="font-display text-lg font-bold">Profile</h2>
          <Field label="Email" htmlFor="email" hint="To change your email, contact an administrator.">
            <Input id="email" value={user?.email ?? ''} disabled readOnly />
          </Field>
          <Field label="Display name" htmlFor="name">
            <Input id="name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
        </Card>

        <Card className="space-y-5 p-5 sm:p-6">
          <h2 className="font-display text-lg font-bold">Defaults for new projects</h2>
          <Field label="Aspect ratio">
            <Segmented<AspectRatio>
              value={aspect}
              onChange={setAspect}
              options={[{ value: '9:16', label: '9:16 Vertical' }, { value: '1:1', label: '1:1 Square' }, { value: '16:9', label: '16:9 Landscape' }]}
            />
          </Field>
          <Field label="Subtitle theme" htmlFor="theme">
            <Select id="theme" value={theme} onChange={(e) => setTheme(e.target.value)}>
              {SUBTITLE_THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <div className="flex h-24 items-center justify-center rounded-xl bg-gradient-to-br from-elevated to-bg">
            <SubtitleSample style={getTheme(theme).style} text="This is how it looks" scale={0.28} />
          </div>
        </Card>

        <Card className="space-y-5 p-5 sm:p-6">
          <h2 className="font-display text-lg font-bold">Export preferences</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Default platform" htmlFor="platform">
              <Select id="platform" value={platform} onChange={(e) => setPlatform(e.target.value as ExportPlatform)}>
                <option value="generic">Generic</option>
                <option value="tiktok">TikTok</option>
                <option value="instagram_reels">Instagram Reels</option>
                <option value="facebook_reels">Facebook Reels</option>
                <option value="youtube_shorts">YouTube Shorts</option>
              </Select>
            </Field>
            <Field label="Resolution">
              <Segmented<'720' | '1080'>
                value={String(resolution) as '720' | '1080'}
                onChange={(v) => setResolution(v === '720' ? 720 : 1080)}
                options={[{ value: '720', label: '720p' }, { value: '1080', label: '1080p' }]}
              />
            </Field>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm font-medium">Burn subtitles into exported videos</span>
            <Toggle checked={burn} onChange={setBurn} label="Burn subtitles" />
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm font-medium">Also include SRT files</span>
            <Toggle checked={srt} onChange={setSrt} label="Include SRT" />
          </div>
        </Card>

        <ErrorBanner message={error} />
        <div className="flex justify-end"><Button type="submit" loading={saving} size="lg">Save settings</Button></div>
      </form>

      <form onSubmit={changePassword} noValidate>
        <Card className="space-y-4 p-5 sm:p-6">
          <h2 className="font-display text-lg font-bold">Change password</h2>
          <ErrorBanner message={pwError} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="New password" htmlFor="pw" error={pwErrors.password} hint="At least 10 characters, with a letter and a number.">
              <Input id="pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} invalid={!!pwErrors.password} />
            </Field>
            <Field label="Confirm new password" htmlFor="pw2" error={pwErrors.confirm}>
              <Input id="pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} invalid={!!pwErrors.confirm} />
            </Field>
          </div>
          <div className="flex justify-end"><Button type="submit" variant="secondary" loading={pwBusy}>Update password</Button></div>
        </Card>
      </form>
    </div>
  );
}
