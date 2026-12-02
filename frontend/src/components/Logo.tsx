import { Link } from 'react-router-dom';
import { Scissors } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Logo({ className, to = '/' }: { className?: string; to?: string }) {
  return (
    <Link to={to} className={cn('inline-flex items-center gap-2 font-display text-lg font-extrabold tracking-tight', className)}>
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-accent-ink shadow-glow">
        <Scissors className="h-4 w-4" />
      </span>
      ClipForge
    </Link>
  );
}
