/** Small pieces shared by the account settings sections. */
import { useCallback, useState, type ReactNode } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { ApiError, logout } from '../../lib/api';
import { useRouter } from '../../lib/router';
import { useStore } from '../../lib/store';
import { Button, Card } from '../../ui/kit';
import { SITE_NAME } from '../../lib/site';

/** A titled block inside a settings section. */
export function SettingsCard({
  title,
  description,
  children,
  className,
  tone,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
  tone?: 'danger';
  actions?: ReactNode;
}) {
  return (
    <Card className={clsx(tone === 'danger' && 'ring-danger/30', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className={clsx('text-[16px] font-medium tracking-tight', tone === 'danger' ? 'text-[#ff8f93]' : 'text-ink')}>{title}</h3>
          {description && <p className="mt-1 max-w-prose text-[13.5px] leading-relaxed text-ink-3">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children && <div className="mt-5">{children}</div>}
    </Card>
  );
}

/** The section heading at the top of each settings tab. */
export function SectionHeading({ id, title, description }: { id: string; title: string; description?: ReactNode }) {
  return (
    <div className="mb-6">
      <h2 id={id} tabIndex={-1} className="display text-[2rem] leading-tight text-ink outline-none">
        {title}
      </h2>
      {description && <p className="mt-1.5 max-w-2xl text-[14.5px] leading-relaxed text-ink-2">{description}</p>}
    </div>
  );
}

/** Message text for an API error, with a plain fallback. */
export function errorText(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return 'Could not reach the server. Check your connection and try again.';
    if (e.status === 429) return e.message || 'Too many attempts. Wait a few minutes, then try again.';
    if (e.status >= 500) return fallback;
    return e.message || fallback;
  }
  return fallback;
}

/**
 * Some account changes end the session on the server (token_version bump).
 * Sign out here too, then go somewhere useful.
 */
export function useEndSession() {
  const setMe = useStore((s) => s.setMe);
  const { navigate } = useRouter();
  return useCallback(
    async (to: string, opts: { callLogout?: boolean } = {}) => {
      if (opts.callLogout !== false) await logout().catch(() => undefined);
      // Clear the user before navigating so the destination (e.g. /login)
      // doesn't briefly render its signed-in state.
      setMe(null);
      navigate(to);
    },
    [navigate, setMe],
  );
}

/** One-time backup codes, with copy and download. */
export function BackupCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Backup codes copied');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Copy failed. Select the codes and copy them yourself.');
    }
  };
  const download = () => {
    const blob = new Blob([`${SITE_NAME} backup codes\nEach code works once.\n\n${text}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '3z0-backup-codes.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div>
      <ul
        aria-label="Backup codes"
        className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-xl bg-surface-2 p-4 font-mono text-[14px] tracking-[0.08em] text-ink ring-1 ring-line sm:grid-cols-2"
      >
        {codes.map((c) => (
          <li key={c} className="select-all">
            {c}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={copy} icon={copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button size="sm" onClick={download} icon={<Download className="size-3.5" />}>
          Download
        </Button>
      </div>
    </div>
  );
}
