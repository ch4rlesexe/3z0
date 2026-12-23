import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { CalendarDays, PenLine, Send } from 'lucide-react';
import { toast } from 'sonner';
import type { Author, Post } from '../lib/types';
import { getProfile } from '../lib/api';
import { useStore } from '../lib/store';
import { useFollow } from '../lib/hooks';
import { ME, USERS } from '../lib/mock';
import { fullDate, pluralize, timeAgo } from '../lib/format';
import { hashString, mulberry32 } from '../lib/rng';
import { Avatar, CoverArt, FadeImg } from '../components/Art';
import { ClipTabs, EASE_OUT, FollowButton, Pill } from '../components/controls';
import { PostCard } from '../components/PostCard';
import { NotFound } from './NotFound';

type Tab = 'posts' | 'wall' | 'about';
interface WallMsg {
  id: string;
  author: Author;
  body: string;
  createdAt: string;
}

const WALL_LINES = [
  'Your last post changed how I think about this. Thank you for writing it.',
  'Any chance of a part two?',
  'Saw your talk recording. The demo at the end was great.',
  'Congrats on the feature!',
];

function seedWall(username: string): WallMsg[] {
  const r = mulberry32(hashString(username) ^ 0x9e3779b9);
  const people = Object.values(USERS).filter((u) => u.username !== username);
  return Array.from({ length: 3 }, (_, i) => ({
    id: `w${i}`,
    author: people[Math.floor(r() * people.length)]!,
    body: WALL_LINES[Math.floor(r() * WALL_LINES.length)]!,
    createdAt: new Date(Date.now() - (i + 1) * (5 + r() * 30) * 3_600_000).toISOString(),
  }));
}

export function Profile({ username }: { username: string }) {
  const [data, setData] = useState<{ user: Author; posts: Post[] } | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('posts');
  const [wall, setWall] = useState<WallMsg[]>([]);
  const [draft, setDraft] = useState('');
  const live = useStore((s) => s.source === 'live');
  const me = useStore((s) => s.me);
  const setComposeOpen = useStore((s) => s.setComposeOpen);
  const { following, toggle: toggleFollow, baseline } = useFollow(username);
  const reduce = useReducedMotion();
  // In live mode "you" is the real signed-in user; in demo it's the fixture.
  const isMe = live ? !!me && me.username === username : username === ME.username;

  useEffect(() => {
    let alive = true;
    setData(undefined);
    setTab('posts');
    // The wall isn't wired to the API, so live mode shows none rather than invented messages.
    setWall(live ? [] : seedWall(username));
    if (isMe && !live) {
      setData({ user: ME, posts: [] });
      return;
    }
    getProfile(username).then((r) => alive && setData(r.data));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username, live, me?.userId]);

  const bannerSeed = useMemo(() => hashString(`banner:${username}`), [username]);

  if (data === null) return <NotFound />;
  const user = data?.user;
  const followers = Math.max(0, (user?.followers ?? 0) + (following ? 1 : 0) - (baseline ? 1 : 0));

  const postWall = () => {
    const body = draft.trim();
    if (body.length < 2) return;
    setWall((w) => [{ id: `me-${Date.now()}`, author: ME, body, createdAt: new Date().toISOString() }, ...w]);
    setDraft('');
    toast('Posted to the wall', { description: 'Demo only. Nothing was sent to the server.' });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pt-6 sm:px-6">
      <div className="relative overflow-hidden rounded-3xl ring-1 ring-line">
        {user?.bannerUrl ? (
          <FadeImg src={user.bannerUrl} className="aspect-[3/1] w-full object-cover sm:aspect-[4/1]" />
        ) : (
          <CoverArt seed={bannerSeed} className="aspect-[3/1] w-full sm:aspect-[4/1]" />
        )}
      </div>

      {/* Only the avatar overlaps the banner. The name sits on plain ground
          below it, where no trace runs behind the letters. */}
      <div className="relative -mt-12 flex items-end justify-between gap-4 px-2 sm:-mt-14 sm:px-6">
        {user ? (
          <Avatar user={user} size={112} className="ring-4 !ring-bg" />
        ) : (
          <div className="size-28 animate-pulse rounded-full bg-surface-2 ring-4 ring-bg" />
        )}
        {!isMe && user && (
          <div className="pb-1">
            <FollowButton following={following} onToggle={toggleFollow} />
          </div>
        )}
      </div>

      <div className="mt-5 px-2 sm:px-6">
        <h1 className="display text-[2.8rem] leading-[1.05] text-ink">{user?.displayName ?? ' '}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-3">
          <span>@{username}</span>
          {user?.role && <Pill>{user.role}</Pill>}
          {user?.joinedAt && (
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="size-3.5" /> Joined {fullDate(user.joinedAt)}
            </span>
          )}
        </div>
      </div>

      {user?.bio && <p className="mt-5 max-w-[60ch] px-2 text-[16px] leading-relaxed text-ink-2 sm:px-6">{user.bio}</p>}

      <dl className="mt-6 flex gap-8 px-2 sm:px-6">
        {[
          { label: pluralize(user?.postsCount ?? 0, 'post'), value: user?.postsCount ?? 0 },
          { label: pluralize(followers, 'follower'), value: followers },
          { label: 'following', value: user?.following ?? 0 },
        ].map((s) => (
          <div key={s.label} className="flex items-baseline gap-1.5">
            <dt className="sr-only">{s.label}</dt>
            <dd className="text-xl font-medium text-ink">
              <NumberFlow value={s.value} className="tabular" />
            </dd>
            <span className="text-sm text-ink-3" aria-hidden="true">
              {s.label}
            </span>
          </div>
        ))}
      </dl>

      <div className="mt-10 border-b border-line px-2 pb-4 sm:px-6">
        <ClipTabs
          label="Profile sections"
          value={tab}
          onChange={setTab}
          items={
            live
              ? [
                  { value: 'posts', label: 'Posts' },
                  { value: 'about', label: 'About' },
                ]
              : [
                  { value: 'posts', label: 'Posts' },
                  { value: 'wall', label: 'Wall' },
                  { value: 'about', label: 'About' },
                ]
          }
        />
      </div>

      {/* Sibling views swap as a crossfade (popLayout), not a queue. */}
      <div className="relative mt-8">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: reduce ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
          >
            {tab === 'posts' &&
              (data === undefined ? (
                <div className="h-40 animate-pulse rounded-2xl bg-surface" />
              ) : data.posts.length ? (
                <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {data.posts.map((p) => (
                    <li key={p.slug}>
                      <PostCard post={p} />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex flex-col items-center rounded-2xl border border-dashed border-line-strong px-6 py-14 text-center">
                  <p className="text-ink-2">{isMe ? 'You haven’t published anything yet.' : 'No posts yet.'}</p>
                  {isMe && (
                    <button
                      type="button"
                      onClick={() => setComposeOpen(true)}
                      className="pressable mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-bg"
                    >
                      <PenLine className="size-4" /> Write your first post
                    </button>
                  )}
                </div>
              ))}

            {tab === 'wall' && (
              <div className="max-w-2xl">
                <div className="flex gap-3">
                  <Avatar user={ME} size={36} />
                  <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-surface py-1.5 pl-4 pr-1.5 ring-1 ring-line focus-within:ring-line-strong">
                    <input
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && postWall()}
                      placeholder={`Leave ${user?.displayName.split(' ')[0] ?? 'them'} a note…`}
                      aria-label="Wall message"
                      maxLength={500}
                      className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
                    />
                    <button
                      type="button"
                      aria-label="Post to wall"
                      disabled={draft.trim().length < 2}
                      onClick={postWall}
                      className="pressable grid size-8 place-items-center rounded-full bg-ink text-bg transition-opacity duration-150 disabled:opacity-30"
                    >
                      <Send className="size-3.5" />
                    </button>
                  </div>
                </div>
                <ul className="mt-8 space-y-6">
                  <AnimatePresence initial={false} mode="popLayout">
                    {wall.map((m) => (
                      <motion.li
                        key={m.id}
                        layout={!reduce}
                        initial={{ opacity: 0, y: reduce ? 0 : 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.24, ease: EASE_OUT }}
                        className="flex gap-3"
                      >
                        <Avatar user={m.author} size={36} />
                        <div>
                          <div className="text-[13.5px]">
                            <span className="font-medium text-ink">{m.author.displayName}</span>{' '}
                            <span className="text-ink-3">{timeAgo(m.createdAt)}</span>
                          </div>
                          <p className="mt-1 text-[15px] leading-relaxed text-ink-2">{m.body}</p>
                        </div>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              </div>
            )}

            {tab === 'about' && user && (
              <dl className="grid max-w-2xl gap-px overflow-hidden rounded-2xl bg-line ring-1 ring-line sm:grid-cols-2">
                {[
                  ['Handle', `@${user.username}`],
                  ['Role', user.role ?? 'Writer'],
                  ['Joined', user.joinedAt ? fullDate(user.joinedAt) : '—'],
                  ['Posts', String(user.postsCount ?? 0)],
                ].map(([k, val]) => (
                  <div key={k} className="bg-bg px-5 py-4">
                    <dt className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">{k}</dt>
                    <dd className="mt-1 text-ink">{val}</dd>
                  </div>
                ))}
              </dl>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
