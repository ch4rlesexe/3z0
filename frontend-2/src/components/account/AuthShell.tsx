/** Page frame for the sign-in, sign-up and email-link pages. */
import type { ReactNode } from 'react';
import clsx from 'clsx';

export function AuthShell({
  kicker = 'Account',
  title,
  lede,
  children,
  wide = false,
}: {
  kicker?: string;
  title: ReactNode;
  lede?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={clsx('mx-auto px-4 pt-10 pb-20 sm:px-6 sm:pt-16', wide ? 'max-w-[620px]' : 'max-w-[480px]')}>
      <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">{kicker}</p>
      <h1 className="display mt-4 text-[clamp(2.4rem,7vw,3.6rem)] leading-[1] text-ink">{title}</h1>
      {lede && <div className="mt-4 text-[15.5px] leading-relaxed text-ink-2">{lede}</div>}
      <div className="mt-8">{children}</div>
    </div>
  );
}

/** The quiet panel the forms sit in. */
export function AuthPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('rounded-3xl bg-surface p-5 ring-1 ring-line shadow-[var(--shadow)] sm:p-7', className)}>{children}</div>;
}

export const inlineLink = 'text-ink underline decoration-brand-bright/60 underline-offset-4 hover:decoration-brand-bright';
