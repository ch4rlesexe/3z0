/**
 * Password input with a show/hide toggle, plus the server's password policy
 * (lib/password-strength.js) and the old signup page's strength meter.
 */
import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import clsx from 'clsx';
import { fieldClass } from '../../ui/kit';

/** Same list as lib/password-strength.js. */
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789',
  '1234567890', 'qwerty123', 'qwertyuiop', 'abc12345', 'abcdef123',
  'letmein01', 'welcome1', 'iloveyou1', 'sunshine1', 'princess1',
  'football1', 'charlie1', 'shadow123', 'master123', 'dragon123',
  'monkey123', 'trustno1', 'whatever1', 'passw0rd', 'p@ssword',
  'p@ssw0rd', 'password!', 'admin123', 'administrator', 'changeme',
  'changeme1', 'welcome123', 'login1234', 'qwerty1234', 'abc123456',
  '!@#$%^&*', 'aa123456', 'access14', 'iloveyou', '1q2w3e4r',
  '1qaz2wsx', 'baseball1', 'michael1', 'jordan23', 'superman1',
  'batman123', 'starwars1', 'hello123', 'freedom1', 'thunder1',
]);

/** The first rule the password breaks, or "" when the server will accept it. */
export function passwordProblem(password: string, context: { username?: string; email?: string } = {}): string {
  if (!password) return 'Enter a password.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 128) return 'Password must be 128 characters or fewer.';
  if (!/[a-z]/.test(password)) return 'Password must contain at least one lowercase letter.';
  if (!/[A-Z]/.test(password)) return 'Password must contain at least one uppercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must contain at least one number.';
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return 'This password is too common. Choose a more unique one.';
  const user = (context.username || '').toLowerCase();
  if (user.length >= 3 && lower.includes(user)) return 'Password must not contain your username.';
  const local = (context.email || '').split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 3 && lower.includes(local)) return 'Password must not contain your email address.';
  return '';
}

const LEVEL_LABELS = ['', 'Weak', 'Fair', 'Good', 'Strong', 'Very strong'];

/** 0–5: length, lowercase, uppercase, digit, symbol. */
export function passwordStrength(password: string): { level: number; label: string } {
  if (!password) return { level: 0, label: '' };
  let level = 0;
  if (password.length >= 8) level++;
  if (/[a-z]/.test(password)) level++;
  if (/[A-Z]/.test(password)) level++;
  if (/[0-9]/.test(password)) level++;
  if (/[^A-Za-z0-9]/.test(password)) level++;
  if (password.length >= 14 && level >= 4) level = 5;
  return { level, label: LEVEL_LABELS[level] ?? '' };
}

export const PASSWORD_RULES = 'At least 8 characters, with an uppercase letter, a lowercase letter and a number.';

/** Strength bar plus the first unmet rule (or the rules, before typing). */
export function PasswordMeter({ password, problem, id }: { password: string; problem: string; id?: string }) {
  const { level, label } = passwordStrength(password);
  const ok = !!password && !problem;
  const tone = !password ? 'bg-surface-3' : !ok || level <= 2 ? 'bg-danger' : level === 3 ? 'bg-[#f5b544]' : 'bg-[#3ccf91]';
  return (
    <div id={id} className="mt-2" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className={clsx('h-1 flex-1 rounded-full transition-colors duration-200', n <= level ? tone : 'bg-surface-3')} />
        ))}
      </div>
      <p className={clsx('mt-1.5 text-[12.5px] leading-relaxed', password && problem ? 'text-[#f8cd7c]' : 'text-ink-3')}>
        {!password ? PASSWORD_RULES : problem ? problem : `${label} password.`}
      </p>
    </div>
  );
}

type PasswordFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label: ReactNode;
  error?: ReactNode;
  hint?: ReactNode;
  /** Rendered under the input (e.g. a strength meter). */
  below?: ReactNode;
  trailing?: ReactNode;
  wrapperClassName?: string;
};

export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(function PasswordField(
  { label, error, hint, below, trailing, wrapperClassName, className, id, ...rest },
  ref,
) {
  const auto = useId();
  const fid = id ?? auto;
  const [shown, setShown] = useState(false);
  const describedBy = [rest['aria-describedby'], error || hint ? `${fid}-msg` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={wrapperClassName}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={fid} className="text-[13px] text-ink-2">
          {label}
        </label>
        {trailing && <span className="text-[12.5px]">{trailing}</span>}
      </div>
      <div className="relative">
        <input
          ref={ref}
          id={fid}
          type={shown ? 'text' : 'password'}
          aria-invalid={error ? true : undefined}
          {...rest}
          aria-describedby={describedBy}
          className={clsx(fieldClass, 'h-11 pr-11', className)}
        />
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          aria-controls={fid}
          className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-ink-3 transition-colors duration-150 hover:bg-surface-3 hover:text-ink"
        >
          {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      {error ? (
        <p id={`${fid}-msg`} role="alert" className="mt-1.5 text-[12.5px] text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${fid}-msg`} className="mt-1.5 text-[12.5px] leading-relaxed text-ink-3">
          {hint}
        </p>
      ) : null}
      {below}
    </div>
  );
});
