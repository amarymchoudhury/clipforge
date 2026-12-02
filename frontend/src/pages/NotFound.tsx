import { LinkButton } from '@/components/ui';
import { Logo } from '@/components/Logo';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <Logo />
      <h1 className="font-display text-5xl font-extrabold">404</h1>
      <p className="text-muted">We couldn't find that page.</p>
      <LinkButton to="/">Back to home</LinkButton>
    </div>
  );
}
