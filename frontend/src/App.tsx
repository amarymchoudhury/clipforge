import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { PublicOnly, RequireAdmin, RequireApproved, RequireAuth } from '@/auth/guards';
import { AppShell } from '@/components/AppShell';
import { FullPageSpinner } from '@/components/ui';
import { isConfigured, missingEnv } from '@/lib/env';

const Landing = lazy(() => import('@/pages/Landing'));
const Login = lazy(() => import('@/pages/Login'));
const Register = lazy(() => import('@/pages/Register'));
const ForgotPassword = lazy(() => import('@/pages/ForgotPassword'));
const ResetPassword = lazy(() => import('@/pages/ResetPassword'));
const Pending = lazy(() => import('@/pages/Pending'));
const Dashboard = lazy(() => import('@/pages/Dashboard'));
const Upload = lazy(() => import('@/pages/Upload'));
const Project = lazy(() => import('@/pages/Project'));
const Library = lazy(() => import('@/pages/Library'));
const ClipEditor = lazy(() => import('@/pages/ClipEditor'));
const Settings = lazy(() => import('@/pages/Settings'));
const Admin = lazy(() => import('@/pages/Admin'));
const NotFound = lazy(() => import('@/pages/NotFound'));

function ConfigError() {
  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6">
      <h1 className="font-display text-2xl font-bold">ClipForge isn't configured yet</h1>
      <p className="mt-3 text-muted">
        The following build-time environment variables are missing. For local development copy{' '}
        <code className="rounded bg-elevated px-1.5 py-0.5">frontend/.env.example</code> to{' '}
        <code className="rounded bg-elevated px-1.5 py-0.5">frontend/.env.local</code>. For GitHub Pages add them as
        repository <em>variables</em> (Settings → Secrets and variables → Actions → Variables).
      </p>
      <ul className="mt-4 space-y-1 font-mono text-sm text-warning">
        {missingEnv.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
    </div>
  );
}

export default function App() {
  if (!isConfigured) return <ConfigError />;

  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
        <Route path="/register" element={<PublicOnly><Register /></PublicOnly>} />
        <Route path="/forgot-password" element={<PublicOnly><ForgotPassword /></PublicOnly>} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/pending" element={<RequireAuth><Pending /></RequireAuth>} />

        <Route element={<RequireApproved><AppShell /></RequireApproved>}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/upload" element={<Upload />} />
          <Route path="/projects/:projectId" element={<Project />} />
          <Route path="/library" element={<Library />} />
          <Route path="/clips/:clipId" element={<ClipEditor />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/admin" element={<RequireAdmin><Admin /></RequireAdmin>} />
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
