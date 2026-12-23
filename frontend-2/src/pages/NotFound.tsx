import { ArrowLeft } from 'lucide-react';
import { Link, paths } from '../lib/router';
import { LogoMark } from '../components/Art';

export function NotFound() {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center px-4 py-28 text-center">
      <LogoMark draw className="size-16 text-ink-3" />
      <p className="mt-8 font-mono text-xs uppercase tracking-[0.08em] text-ink-3">404 · open circuit</p>
      <h1 className="display mt-3 text-[3rem] text-ink">This trace goes nowhere.</h1>
      <p className="mt-3 text-ink-2">The page you’re after was moved, unpublished, or never existed.</p>
      <Link
        to={paths.home()}
        className="pressable mt-8 inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[15px] font-medium text-bg"
      >
        <ArrowLeft className="size-4" /> Back to the board
      </Link>
    </div>
  );
}
