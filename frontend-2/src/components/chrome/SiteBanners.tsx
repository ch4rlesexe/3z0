/**
 * Banners across the top of every reader page, in the page flow like the old
 * ones (they scroll away with the page):
 *  - active announcements (GET /api/announcements/active), each dismissible,
 *    remembered as localStorage `announcement-dismissed-<id>`;
 *  - the moderation warning banner for a signed-in user with active warnings,
 *    dismissed per warning count (`warning-dismissed-count`), so a new
 *    warning brings it back.
 */
import { useEffect, useState } from 'react';
import { Megaphone, TriangleAlert, X } from 'lucide-react';
import { getJson, num, str, type Raw } from '../../lib/api';
import { decodeEntities, pluralize } from '../../lib/format';
import { Link, paths } from '../../lib/router';
import { useStore } from '../../lib/store';
import { useWarningDismissal } from '../../lib/session-timeout';

interface Announcement {
  id: string;
  title: string;
  message: string;
}

const dismissKey = (id: string) => `announcement-dismissed-${id}`;

function isDismissed(id: string) {
  try {
    return localStorage.getItem(dismissKey(id)) === '1';
  } catch {
    return false;
  }
}

function rememberDismissed(id: string) {
  try {
    localStorage.setItem(dismissKey(id), '1');
  } catch {
    /* it just comes back next visit */
  }
}

function useAnnouncements() {
  const live = useStore((s) => s.source === 'live');
  const [items, setItems] = useState<Announcement[]>([]);
  useEffect(() => {
    if (!live) return;
    let alive = true;
    getJson<{ announcements?: Raw[] }>('/api/announcements/active', 6000)
      .then((d) => {
        if (!alive) return;
        const list = (d.announcements ?? [])
          .map((a) => ({
            id: String(num(a.id) || str(a.id)),
            title: decodeEntities(str(a.title)).trim(),
            message: decodeEntities(str(a.message)).trim(),
          }))
          .filter((a) => a.id && (a.title || a.message) && !isDismissed(a.id));
        setItems(list);
      })
      .catch(() => undefined); // announcements are optional
    return () => {
      alive = false;
    };
  }, [live]);
  const dismiss = (id: string) => {
    rememberDismissed(id);
    setItems((cur) => cur.filter((a) => a.id !== id));
  };
  return { items, dismiss };
}

const dismissButton =
  'pressable -my-1 grid size-8 shrink-0 place-items-center rounded-full transition-colors duration-150 hover:bg-white/8 focus-visible:outline-2 focus-visible:outline-brand-bright';

export function SiteBanners() {
  const { items, dismiss } = useAnnouncements();
  const me = useStore((s) => s.me);
  const dismissedCount = useWarningDismissal((s) => s.count);
  const dismissWarning = useWarningDismissal((s) => s.dismiss);

  const warnings = me?.warningsCount ?? 0;
  const showWarning = warnings > 0 && dismissedCount !== warnings;

  if (!items.length && !showWarning) return null;

  return (
    <div aria-label="Site notices" role="region">
      {showWarning && (
        <div className="border-b border-[#f5b544]/25 bg-[#f5b544]/10 text-[#f8cd7c]">
          <div role="alert" className="mx-auto flex max-w-6xl items-start gap-3 px-4 py-2.5 text-[13.5px] leading-relaxed sm:px-6">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              <strong className="font-semibold">
                You have {warnings} active {pluralize(warnings, 'warning')}.
              </strong>{' '}
              {me?.warningReason && (
                <span className="text-[#f8cd7c]/85">Latest: {decodeEntities(me.warningReason).replace(/[.\s]+$/, '')}. </span>
              )}
              <Link to={paths.document('guidelines')} className="underline decoration-[#f8cd7c]/40 underline-offset-2 hover:decoration-[#f8cd7c]">
                Community guidelines
              </Link>
            </p>
            <button type="button" aria-label="Dismiss warning notice" onClick={() => dismissWarning(warnings)} className={dismissButton}>
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      {items.length > 0 && (
        <ul aria-live="polite" className="border-b border-line bg-surface/80">
          {items.map((a) => (
            <li key={a.id} className="border-line [&+&]:border-t">
              <div className="mx-auto flex max-w-6xl items-start gap-3 px-4 py-2.5 text-[13.5px] leading-relaxed sm:px-6">
                <Megaphone className="mt-0.5 size-4 shrink-0 text-signal" aria-hidden="true" />
                <p className="min-w-0 flex-1 text-ink-2">
                  {a.title && <strong className="font-semibold text-ink">{a.title}</strong>}
                  {a.title && a.message && ' '}
                  {a.message && <span className="whitespace-pre-line">{a.message}</span>}
                </p>
                <button
                  type="button"
                  aria-label={`Dismiss announcement${a.title ? `: ${a.title}` : ''}`}
                  onClick={() => dismiss(a.id)}
                  className={`${dismissButton} text-ink-3 hover:text-ink`}
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
