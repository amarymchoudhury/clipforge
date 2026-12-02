import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { AuthLayout } from '@/components/AuthLayout';
import { Button, ErrorBanner, Field, Input } from '@/components/ui';
import { useAuth } from '@/auth/AuthProvider';
import { fieldErrors, friendlyAuthError, registerSchema } from '@/lib/validation';
import { errorMessage } from '@/lib/api';

export default function Register() {
  const { signUp } = useAuth();
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const errs = fieldErrors(registerSchema, { email, displayName: displayName || undefined, password, confirm });
    setErrors(errs ?? {});
    if (errs) return;
    setBusy(true);
    try {
      const r = await signUp(email, password, displayName || undefined);
      if (r.needsEmailConfirmation) setSent(true);
      // Otherwise a session exists and PublicOnly sends the user to /pending.
    } catch (err) {
      setFormError(friendlyAuthError(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <AuthLayout title="Check your email" footer={<Link to="/login" className="font-semibold text-accent hover:underline">Back to log in</Link>}>
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/15 text-accent">
            <MailCheck className="h-7 w-7" />
          </div>
          <p className="text-sm text-muted">
            We sent a confirmation link to <span className="font-semibold text-ink">{email.trim().toLowerCase()}</span>. After you verify your
            email, your account will show as <span className="font-semibold text-warning">PENDING APPROVAL</span> until an administrator approves it.
          </p>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Access is granted after an administrator approves your registration."
      footer={<>Already have an account? <Link to="/login" className="font-semibold text-accent hover:underline">Log in</Link></>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ErrorBanner message={formError} />
        <Field label="Name (optional)" htmlFor="name" error={errors.displayName}>
          <Input id="name" autoComplete="name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email}>
          <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!errors.email} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password} hint="At least 10 characters, with a letter and a number.">
          <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} invalid={!!errors.password} />
        </Field>
        <Field label="Confirm password" htmlFor="confirm" error={errors.confirm}>
          <Input id="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} invalid={!!errors.confirm} />
        </Field>
        <Button type="submit" loading={busy} className="w-full" size="lg">Create account</Button>
      </form>
    </AuthLayout>
  );
}
