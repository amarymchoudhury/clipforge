import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { AuthLayout } from '@/components/AuthLayout';
import { Button, ErrorBanner, Field, Input } from '@/components/ui';
import { useAuth } from '@/auth/AuthProvider';
import { emailSchema, friendlyAuthError } from '@/lib/validation';
import { errorMessage } from '@/lib/api';

export default function ForgotPassword() {
  const { sendPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const r = emailSchema.safeParse(email);
    if (!r.success) {
      setError(r.error.issues[0]?.message ?? 'Enter a valid email address');
      return;
    }
    setBusy(true);
    try {
      await sendPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError(friendlyAuthError(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      title="Reset your password"
      subtitle={sent ? undefined : "Enter your email and we'll send you a reset link."}
      footer={<Link to="/login" className="font-semibold text-accent hover:underline">Back to log in</Link>}
    >
      {sent ? (
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/15 text-accent">
            <MailCheck className="h-7 w-7" />
          </div>
          <p className="text-sm text-muted">If an account exists for that address, a reset link is on its way.</p>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <ErrorBanner message={error} />
          <Field label="Email" htmlFor="email">
            <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" loading={busy} className="w-full" size="lg">Send reset link</Button>
        </form>
      )}
    </AuthLayout>
  );
}
