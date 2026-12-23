/**
 * The profile sidebar: location, join date and social links. Links are built
 * with the same rules as lib/social-links.js (see socialLinksOf).
 */
import { AtSign, CalendarDays, ExternalLink, Globe, Link2, MapPin } from 'lucide-react';
import type { Raw } from '../../lib/api';
import { socialLinksOf, type SocialLink } from '../../lib/api-profile';
import { Link, paths } from '../../lib/router';

export function longDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

function LinkIcon({ kind }: { kind: SocialLink['kind'] }) {
  const cls = 'size-4 shrink-0 text-ink-3 transition-colors duration-150 group-hover:text-signal';
  if (kind === 'web') return <Globe className={cls} aria-hidden="true" />;
  if (kind === 'custom') return <Link2 className={cls} aria-hidden="true" />;
  return <AtSign className={cls} aria-hidden="true" />;
}

export function AboutCard({ socialLinks, createdAt, isOwner }: { socialLinks: Raw; createdAt: string; isOwner: boolean }) {
  const { location, links } = socialLinksOf(socialLinks);
  const joined = longDate(createdAt);
  return (
    <section aria-labelledby="profile-about" className="rounded-2xl bg-surface p-5 ring-1 ring-line">
      <h2 id="profile-about" className="font-mono text-[11px] uppercase tracking-[0.2em] text-ink-3">
        About
      </h2>
      <ul className="mt-4 space-y-2.5 text-[14px] text-ink-2">
        {location && (
          <li className="flex items-start gap-2.5">
            <MapPin className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden="true" />
            <span className="min-w-0 break-words">
              <span className="sr-only">Location: </span>
              {location}
            </span>
          </li>
        )}
        {joined && (
          <li className="flex items-start gap-2.5">
            <CalendarDays className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden="true" />
            <span>
              Joined <time dateTime={createdAt}>{joined}</time>
            </span>
          </li>
        )}
      </ul>

      <h3 className="mt-6 font-mono text-[11px] uppercase tracking-[0.2em] text-ink-3">Links</h3>
      {links.length === 0 ? (
        <p className="mt-3 text-[13.5px] text-ink-3">
          No social links yet.
          {isOwner && (
            <>
              {' '}
              <Link to={paths.account('social')} className="text-signal hover:underline">
                Add some
              </Link>
            </>
          )}
        </p>
      ) : (
        <ul className="-mx-2 mt-2 space-y-0.5">
          {links.map((l) => (
            <li key={l.key}>
              <a
                href={l.href}
                target="_blank"
                rel="noopener noreferrer nofollow me"
                className="group flex items-center gap-3 rounded-xl px-2 py-2 outline-none transition-colors duration-150 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-brand-bright"
              >
                <LinkIcon kind={l.kind} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] text-ink">{l.label}</span>
                  <span className="block truncate text-[12.5px] text-ink-3">{l.display}</span>
                </span>
                <ExternalLink className="size-3.5 shrink-0 text-ink-3 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
