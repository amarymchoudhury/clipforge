import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AuthLayout } from '@/components/AuthLayout';
import { Button, ErrorBanner, Field, Input } from '@/components/ui';
import { useAuth } from '@/auth/AuthProvider';
import { fieldErrors, friendlyAuthError, loginSchema } from '@/lib/validation';
import { errorMessage } from '@/lib/api';
import { useToast } from '@/components/Toast';

export default function Login() {
  const { signIn, resendConfirmation } = useAuth();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setNeedsConfirm(false);
    const errs = fieldErrors(loginSchema, { email, password });
    setErrors(errs ?? {});
    if (errs) return;
    setBusy(true);
    try {
      await signIn(email, password);
      // PublicOnly redirects to the dashboard or the pending-approval page.
    } catch (err) {
      const msg = friendlyAuthError(errorMessage(err));
      setFormError(msg);
      setNeedsConfirm(msg.startsWith('Please verify'));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    try {
      await resendConfirmation(email);
      toast.success('Confirmation email sent.');
    } catch (err) {
      toast.error(friendlyAuthError(errorMessage(err)));
    }
  }

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Log in to your ClipForge account."
      footer={<>New here? <Link to="/register" className="font-semibold text-accent hover:underline">Create an account</Link></>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ErrorBanner message={formError} />
        {needsConfirm && (
          <button type="button" onClick={resend} className="text-sm font-medium text-accent hover:underline">
            Resend confirmation email
          </button>
        )}
        <Field label="Email" htmlFor="email" error={errors.email}>
          <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!errors.email} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password}>
          <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} invalid={!!errors.password} />
        </Field>
        <div className="text-right">
          <Link to="/forgot-password" className="text-sm text-muted hover:text-ink">Forgot password?</Link>
        </div>
        <Button type="submit" loading={busy} className="w-full" size="lg">Log in</Button>
      </form>
    </AuthLayout>
  );
}
