/**
 * Followers / following list for a profile. Pages through
 * GET /api/follows/:u/followers|following 25 at a time ("Show more"), and
 * explains a hidden list (403 {hidden:true}) instead of failing.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { EyeOff, Users } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { fetchPeople, type PersonRow } from '../../lib/api-profile';
import { Link, paths } from '../../lib/router';
import { useStore } from '../../lib/store';
import { pluralize } from '../../lib/format';
import { Button, EmptyState, ErrorState, Modal } from '../../ui/kit';
import { Avatar } from '../Art';

const PAGE = 25;

type Kind = 'followers' | 'following';

interface ListState {
  people: PersonRow[];
  page: number;
  pages: number;
  total: number;
}

export function PeopleModal({
  username,
  displayName,
  kind,
  onClose,
}: {
  username: string;
  displayName: string;
  /** Which list is open, or null when the dialog is closed. */
  kind: Kind | null;
  onClose: () => void;
}) {
  const [shown, setShown] = useState<Kind>(kind ?? 'followers');
  const [list, setList] = useState<ListState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);
  const meId = useStore((s) => s.me?.userId);
  const req = useRef(0);

  const load = useCallback(
    (which: Kind, page: number) => {
      const id = ++req.current;
      setLoading(true);
      setError(null);
      fetchPeople(username, which, page, PAGE)
        .then((d) => {
          if (id !== req.current) return;
          setList((prev) => ({
            people: page > 1 && prev ? [...prev.people, ...d.people.filter((p) => !prev.people.some((x) => x.id === p.id))] : d.people,
            page: d.page,
            pages: d.pages,
            total: d.total,
          }));
        })
        .catch((e: unknown) => {
          if (id !== req.current) return;
          if (e instanceof ApiError && e.status === 403 && e.data?.hidden) {
            setHidden(e.message);
            return;
          }
          setError(e instanceof Error ? e.message : 'Could not load this list.');
        })
        .finally(() => {
          if (id === req.current) setLoading(false);
        });
    },
    [username],
  );

  // A fresh list each time the dialog opens (and when the viewer changes, since
  // "you follow them" is per viewer).
  useEffect(() => {
    if (!kind) return;
    setShown(kind);
    setList(null);
    setHidden(null);
    load(kind, 1);
  }, [kind, load, meId]);

  const title = shown === 'followers' ? 'Followers' : 'Following';
  const description =
    shown === 'followers' ? `People who follow ${displayName}` : `People ${displayName} follows`;

  return (
    <Modal
      open={!!kind}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={
        <>
          {title}
          {list && !hidden && <span className="ml-2 font-mono text-sm tabular text-ink-3">{list.total.toLocaleString()}</span>}
        </>
      }
      description={description}
      size="sm"
    >
      {hidden ? (
        <EmptyState
          icon={<EyeOff className="size-5" />}
          title={shown === 'followers' ? 'Followers are hidden' : 'This list is hidden'}
          className="py-10"
        >
          {hidden}
        </EmptyState>
      ) : error && !list ? (
        <ErrorState message={error} onRetry={() => load(shown, 1)} className="py-8" />
      ) : !list ? (
        <ul className="space-y-4" aria-busy="true" aria-label="Loading">
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="flex animate-pulse items-center gap-3" style={{ opacity: 1 - i * 0.15 }}>
              <span className="size-10 rounded-full bg-surface-2" />
              <span className="flex-1 space-y-2">
                <span className="block h-3 w-32 rounded bg-surface-2" />
                <span className="block h-3 w-20 rounded bg-surface-2" />
              </span>
            </li>
          ))}
        </ul>
      ) : list.people.length === 0 ? (
        <EmptyState icon={<Users className="size-5" />} title={shown === 'followers' ? 'No followers yet' : 'Not following anyone yet'} className="py-10" />
      ) : (
        <>
          <ul className="-mx-2 space-y-0.5">
            {list.people.map((p) => (
              <li key={p.id || p.username}>
                <Link
                  to={paths.profile(p.username)}
                  onClick={onClose}
                  className="flex items-center gap-3 rounded-xl px-2 py-2 outline-none transition-colors duration-150 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-brand-bright"
                >
                  <Avatar user={{ username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl }} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-medium text-ink">{p.displayName}</span>
                      {p.viewerFollows && meId && meId !== p.id && (
                        <span className="shrink-0 rounded-full bg-surface-3 px-1.5 py-px text-[11px] text-ink-2">Following</span>
                      )}
                      {meId && meId === p.id && (
                        <span className="shrink-0 rounded-full bg-brand/15 px-1.5 py-px text-[11px] font-medium text-signal">you</span>
                      )}
                    </span>
                    <span className="block truncate text-[13px] text-ink-3">@{p.username}</span>
                    {p.bio && <span className="mt-0.5 block truncate text-[13px] text-ink-2">{p.bio}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="mt-3 text-[13px] text-danger">{error}</p>}
          {list.page < list.pages && (
            <div className="mt-4 flex justify-center">
              <Button size="sm" busy={loading} onClick={() => load(shown, list.page + 1)}>
                Show more
              </Button>
            </div>
          )}
          {list.page >= list.pages && list.total > PAGE && (
            <p className="mt-4 text-center text-[12.5px] text-ink-3">
              That’s all {list.total.toLocaleString()} {pluralize(list.total, 'person', 'people')}.
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
