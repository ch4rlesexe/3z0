import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { CalendarDays, Link2, Lock, LockOpen, PenLine, Send } from 'lucide-react';
import { toast } from 'sonner';
import type { Author, Post } from '../lib/types';
import { getProfile } from '../lib/api';
import { useStore } from '../lib/store';
import { Link, paths, useRouter } from '../lib/router';
import { goWrite, useCanWrite, writingLabel } from '../lib/writing';
import { useFollow } from '../lib/hooks';
import { ME } from '../lib/demo-me';
import { USERS } from '../lib/mock';
import { fullDate, pluralize, timeAgo } from '../lib/format';
import { hashString, mulberry32 } from '../lib/rng';
import { Avatar, CoverArt, FadeImg } from '../components/Art';
import { ClipTabs, EASE_OUT, FollowButton, Pill } from '../components/controls';
import { TileFile } from '../landing/Featured';
import {
  fetchIgnored,
  fetchProfile,
  fetchUserPosts,
  setIgnored as setIgnoredApi,
  setWallLock,
  type ProfilePost,
  type ProfileUser,
} from '../lib/api-profile';
import { Wall, type WallTarget } from '../components/profile/Wall';
import { PeopleModal } from '../components/profile/PeopleModal';
import { AboutCard } from '../components/profile/AboutCard';
import { PostsList } from '../components/profile/PostsList';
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
  const people = Object.values(import.meta.env.DEV ? USERS : {}).filter((u) => u.username !== username);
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
  // Live-only data from api-profile (undefined = loading, null = failed).
  const [profileUser, setProfileUser] = useState<ProfileUser | null | undefined>(undefined);
  const [profilePosts, setProfilePosts] = useState<ProfilePost[] | undefined>(undefined);
  const [profilePostsError, setProfilePostsError] = useState<string | null>(null);
  const [postsRetry, setPostsRetry] = useState(0);
  const [wallLocked, setWallLocked] = useState(false);
  const [ignored, setIgnored] = useState(false);
  const [peopleKind, setPeopleKind] = useState<'followers' | 'following' | null>(null);
  const [wallTarget, setWallTarget] = useState<WallTarget | null>(null);
  const live = useStore((s) => s.source === 'live');
  const me = useStore((s) => s.me);
  const { navigate } = useRouter();
  const canWrite = useCanWrite();
  const { following, toggle: toggleFollow, baseline } = useFollow(username);
  const reduce = useReducedMotion();
  // In live mode "you" is the real signed-in user; in demo it's the fixture.
  const isMe = live ? !!me && me.username === username : username === ME.username;

  useEffect(() => {
    let alive = true;
    setData(undefined);
    setTab('posts');
    // Demo fallback only: the seeded wall. Live mode uses the real <Wall> below.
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

  // Live profile extras: the api-profile shape (id, wall lock, social links…)
  // plus whether the viewer ignores this user. Demo mode never calls these,
  // so no live endpoint (or its data) can leak into the fixture rendering.
  useEffect(() => {
    if (!live) {
      setProfileUser(undefined);
      setWallLocked(false);
      setIgnored(false);
      return;
    }
    let alive = true;
    setProfileUser(undefined);
    setWallLocked(false);
    setIgnored(false);
    fetchProfile(username)
      .then((p) => {
        if (!alive) return;
        setProfileUser(p);
        setWallLocked(p.wallLocked);
      })
      .catch(() => alive && setProfileUser(null));
    fetchIgnored(username)
      .then((v) => alive && setIgnored(v))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [username, live]);

  // Live posts for <PostsList> (the whole list; it pages locally).
  useEffect(() => {
    if (!live) {
      setProfilePosts(undefined);
      setProfilePostsError(null);
      return;
    }
    let alive = true;
    setProfilePosts(undefined);
    setProfilePostsError(null);
    fetchUserPosts(username)
      .then((p) => alive && setProfilePosts(p))
      .catch((e: unknown) => alive && setProfilePostsError(e instanceof Error ? e.message : 'Could not load posts.'));
    return () => {
      alive = false;
    };
  }, [username, live, postsRetry]);

  // A `#wall-message-<id>` deep link (e.g. from a notification) opens the wall.
  useEffect(() => {
    const read = () => {
      const m = window.location.hash.match(/^#wall-message-(.+)$/);
      if (!m) return;
      setWallTarget({ id: decodeURIComponent(m[1]!), nonce: Date.now() });
      setTab('wall');
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [username, live]);

  const onWallLocked = useCallback(() => {
    setWallLocked(true);
    setProfileUser((p) => (p ? { ...p, wallLocked: true } : p));
  }, []);
  const onWallCountDelta = useCallback((delta: number) => {
    setProfileUser((p) => (p ? { ...p, wallMessagesCount: Math.max(0, p.wallMessagesCount + delta) } : p));
  }, []);

  const bannerSeed = useMemo(() => hashString(`banner:${username}`), [username]);

  if (data === null) return <NotFound />;
  const user = data?.user;
  const followers = Math.max(0, (user?.followers ?? 0) + (following ? 1 : 0) - (baseline ? 1 : 0));
  const wallMessagesCount = live ? (profileUser?.wallMessagesCount ?? 0) : wall.length;

  const copyProfileLink = () => {
    const url = `${window.location.origin}${paths.profile(username)}`;
    if (!navigator.clipboard?.writeText) {
      toast.error('Could not copy the link');
      return;
    }
    navigator.clipboard.writeText(url).then(
      () => toast.success('Link copied'),
      () => toast.error('Could not copy the link'),
    );
  };

  const toggleIgnored = async () => {
    const next = !ignored;
    setIgnored(next);
    try {
      const v = await setIgnoredApi(username, next);
      setIgnored(v);
      toast.success(v ? `Ignoring @${username}` : `No longer ignoring @${username}`);
    } catch {
      setIgnored(!next);
      toast.error('Could not update ignore status');
    }
  };

  const toggleWallLockAdmin = async () => {
    if (!profileUser?.id) return;
    const next = !wallLocked;
    try {
      const message = await setWallLock(next, profileUser.id);
      setWallLocked(next);
      setProfileUser((p) => (p ? { ...p, wallLocked: next } : p));
      toast.success(message);
    } catch {
      toast.error(next ? 'Could not lock the wall' : 'Could not unlock the wall');
    }
  };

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
        {user && (
          <div className="flex flex-wrap items-center justify-end gap-2 pb-1">
            {isMe ? (
              <Link
                to={paths.account()}
                className="pressable inline-flex h-9 items-center rounded-full bg-ink px-4 text-sm font-medium text-bg"
              >
                Account settings
              </Link>
            ) : (
              <>
                <FollowButton following={following} onToggle={toggleFollow} />
                {me && (
                  <button
                    type="button"
                    aria-pressed={ignored}
                    onClick={() => void toggleIgnored()}
                    className="pressable inline-flex h-9 items-center rounded-full px-4 text-sm font-medium text-ink ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2"
                  >
                    {ignored ? 'Unignore' : 'Ignore'}
                  </button>
                )}
                {me?.isAdmin && profileUser?.id && (
                  <button
                    type="button"
                    aria-pressed={wallLocked}
                    onClick={() => void toggleWallLockAdmin()}
                    className="pressable inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium text-ink ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2"
                  >
                    {wallLocked ? <LockOpen className="size-4" /> : <Lock className="size-4" />}
                    {wallLocked ? 'Unlock wall' : 'Lock wall'}
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={copyProfileLink}
              className="pressable inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium text-ink ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2"
            >
              <Link2 className="size-4" /> Copy link
            </button>
          </div>
        )}
      </div>

      <div className="mt-5 px-2 sm:px-6">
        <h1 className="display text-[2.8rem] leading-[1.05] text-ink">{user?.displayName ?? ' '}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-3">
          <span>@{username}</span>
          {profileUser?.roles.length
            ? profileUser.roles.map((r) => (
                <span
                  key={r.id || r.name}
                  title={r.description}
                  className="inline-flex h-6 items-center rounded-full border px-2.5 text-[12px] font-medium leading-none"
                  style={
                    r.color
                      ? {
                          color: r.color,
                          borderColor: r.color,
                          ...(/^#[0-9a-fA-F]{6}$/.test(r.color) ? { backgroundColor: `${r.color}1a` } : {}),
                        }
                      : undefined
                  }
                >
                  {r.name}
                </span>
              ))
            : user?.role && <Pill>{user.role}</Pill>}
          {user?.joinedAt && (
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="size-3.5" /> Joined {fullDate(user.joinedAt)}
            </span>
          )}
        </div>
      </div>

      {user?.bio && <p className="mt-5 max-w-[60ch] px-2 text-[16px] leading-relaxed text-ink-2 sm:px-6">{user.bio}</p>}

      <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-2 px-2 sm:px-6">
        {(
          [
            { label: pluralize(user?.postsCount ?? 0, 'post'), value: user?.postsCount ?? 0 },
            { label: pluralize(followers, 'follower'), value: followers, kind: 'followers' as const },
            { label: 'following', value: user?.following ?? 0, kind: 'following' as const },
            { label: pluralize(wallMessagesCount, 'wall message'), value: wallMessagesCount },
          ] as const
        ).map((s) => {
          const inner = (
            <>
              <dt className="sr-only">{s.label}</dt>
              <dd className="text-xl font-medium text-ink">
                <NumberFlow value={s.value} className="tabular" />
              </dd>
              <span className="text-sm text-ink-3" aria-hidden="true">
                {s.label}
              </span>
            </>
          );
          // Live: the follower/following counts open the real people lists.
          return live && user && 'kind' in s ? (
            <button
              key={s.label}
              type="button"
              onClick={() => setPeopleKind(s.kind)}
              aria-label={`Show ${s.label}`}
              className="pressable flex items-baseline gap-1.5 rounded text-left outline-none transition-opacity duration-150 hover:opacity-75 focus-visible:ring-2 focus-visible:ring-brand-bright"
            >
              {inner}
            </button>
          ) : (
            <div key={s.label} className="flex items-baseline gap-1.5">
              {inner}
            </div>
          );
        })}
      </dl>

      <div className="mt-10 border-b border-line px-2 pb-4 sm:px-6">
        <ClipTabs
          label="Profile sections"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'posts', label: 'Posts' },
            { value: 'wall', label: 'Wall' },
            { value: 'about', label: 'About' },
          ]}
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
              (live ? (
                <PostsList
                  posts={profilePosts}
                  error={profilePostsError}
                  onRetry={() => setPostsRetry((n) => n + 1)}
                  isOwner={isMe}
                  ownerName={user?.displayName ?? username}
                />
              ) : data === undefined ? (
                <div className="h-40 animate-pulse rounded-2xl bg-surface" />
              ) : data.posts.length ? (
                <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {data.posts.map((p) => (
                    <li key={p.slug}>
                      <TileFile post={p} />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex flex-col items-center rounded-2xl border border-dashed border-line-strong px-6 py-14 text-center">
                  <p className="text-ink-2">{isMe ? 'You haven’t published anything yet.' : 'No posts yet.'}</p>
                  {isMe && (
                    <button
                      type="button"
                      onClick={() => goWrite(canWrite, navigate)}
                      className="pressable mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-bg"
                    >
                      <PenLine className="size-4" /> {canWrite ? 'Write your first post' : writingLabel(false)}
                    </button>
                  )}
                </div>
              ))}

            {tab === 'wall' &&
              (live ? (
                <div className="max-w-2xl">
                  <Wall
                    username={username}
                    ownerId={profileUser?.id ?? (isMe ? (me?.userId ?? '') : '')}
                    ownerName={profileUser?.displayName ?? user?.displayName ?? username}
                    isOwner={isMe}
                    locked={wallLocked}
                    ignored={ignored}
                    onLocked={onWallLocked}
                    onCountDelta={onWallCountDelta}
                    reloadKey={0}
                    target={wallTarget}
                  />
                </div>
              ) : (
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
              ))}

            {tab === 'about' &&
              user &&
              (live && profileUser ? (
                <div className="max-w-2xl">
                  <AboutCard socialLinks={profileUser.socialLinks} createdAt={profileUser.createdAt} isOwner={isMe} />
                </div>
              ) : live && profileUser === undefined ? (
                <div className="h-40 max-w-2xl animate-pulse rounded-2xl bg-surface" aria-busy="true" />
              ) : (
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
              ))}
          </motion.div>
        </AnimatePresence>
      </div>

      {live && (
        <PeopleModal
          username={username}
          displayName={user?.displayName ?? username}
          kind={peopleKind}
          onClose={() => setPeopleKind(null)}
        />
      )}
    </div>
  );
}
