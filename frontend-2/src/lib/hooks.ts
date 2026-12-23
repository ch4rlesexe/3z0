import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Post, ReactionCounts, ReactionType } from './types';
import { ApiError, enqueue, fetchFollowing, fetchReactions, setFollow, toggleReaction } from './api';
import { requireAuth } from './auth';
import { useStore } from './store';

const errMessage = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong.');

/* ─── Reactions ────────────────────────────────────────────────────────
   Live mode mirrors the server: counts include everyone's reactions, and
   `mine` is the set of types the viewer holds (3Z0 allows several at once,
   each toggling independently). Demo mode derives from the store instead.
─────────────────────────────────────────────────────────────────────── */
interface RxState {
  counts: ReactionCounts;
  mine: ReactionType[];
}

function fromPost(post: Post): RxState {
  return { counts: { ...post.reactions }, mine: post.myReactions ?? [] };
}

function apply(s: RxState, type: ReactionType, add: boolean): RxState {
  return {
    counts: { ...s.counts, [type]: Math.max(0, s.counts[type] + (add ? 1 : -1)) },
    mine: add ? (s.mine.includes(type) ? s.mine : [...s.mine, type]) : s.mine.filter((t) => t !== type),
  };
}

export function useReactions(post: Post) {
  const live = useStore((s) => s.source === 'live');
  const meId = useStore((s) => s.me?.userId);
  const demoMine = useStore((s) => s.myReactions[post.slug]);
  const toggleDemo = useStore((s) => s.toggleDemoReaction);

  const [liveState, setLiveState] = useState<RxState>(() => fromPost(post));
  const [burst, setBurst] = useState<{ type: ReactionType; id: number } | null>(null);
  const burstId = useRef(0);

  // New data from the server (post changed / refetched) replaces local state.
  useEffect(() => {
    if (live) setLiveState(fromPost(post));
  }, [post, live]);

  // Sign-in or sign-out changes which reactions are "mine": re-ask the server.
  const prevMe = useRef(meId);
  useEffect(() => {
    if (!live || prevMe.current === meId) {
      prevMe.current = meId;
      return;
    }
    prevMe.current = meId;
    let alive = true;
    fetchReactions(post.id)
      .then((r) => alive && setLiveState(r))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [live, meId, post.id]);

  const demoState = useMemo<RxState>(() => {
    const mine = demoMine ?? [];
    const counts = { ...post.reactions };
    for (const t of mine) counts[t] += 1;
    return { counts, mine };
  }, [post.reactions, demoMine]);

  const state = live ? liveState : demoState;
  // Rapid clicks land before a re-render, so decisions read the ref, not stale props.
  const ref = useRef(state);
  ref.current = state;

  const toggle = useCallback(
    (type: ReactionType) => {
      requireAuth(() => {
        const had = ref.current.mine.includes(type);
        if (!had) setBurst({ type, id: ++burstId.current });
        if (!live) {
          toggleDemo(post.slug, type);
          return;
        }
        const next = apply(ref.current, type, !had);
        ref.current = next;
        setLiveState(next);
        enqueue(`rx:${post.id}:${type}`, () => toggleReaction(post.id, type))
          .then((action) => {
            // The server toggles. If it disagrees with our guess (another tab
            // changed it), take its word for the whole state.
            if (action !== (had ? 'removed' : 'added')) {
              fetchReactions(post.id)
                .then(setLiveState)
                .catch(() => undefined);
            }
          })
          .catch((e) => {
            setLiveState((s) => apply(s, type, had));
            toast.error(errMessage(e));
          });
      });
    },
    [live, post.id, post.slug, toggleDemo],
  );

  const total = useMemo(() => Object.values(state.counts).reduce((a, b) => a + b, 0), [state.counts]);
  return { counts: state.counts, mine: state.mine, total, toggle, burst, clearBurst: () => setBurst(null) };
}

/* ─── Follow ───────────────────────────────────────────────────────── */
export function useFollow(username: string) {
  const following = useStore((s) => !!s.following[username]);
  const live = useStore((s) => s.source === 'live');
  const meId = useStore((s) => s.me?.userId);
  const setFollowing = useStore((s) => s.setFollowing);
  /** Live: what the server said when we looked, i.e. what its follower count already includes. */
  const [serverFollowing, setServerFollowing] = useState<boolean | null>(null);

  useEffect(() => {
    if (!live || !meId) return;
    let alive = true;
    fetchFollowing(username)
      .then((v) => {
        if (!alive) return;
        setServerFollowing(v);
        setFollowing(username, v);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [live, meId, username, setFollowing]);

  const toggle = useCallback(() => {
    requireAuth(() => {
      const before = !!useStore.getState().following[username];
      const next = !before;
      setFollowing(username, next);
      if (!live) return;
      enqueue(`follow:${username}`, () => setFollow(username, next)).catch((e) => {
        setFollowing(username, before);
        toast.error(errMessage(e));
      });
    });
  }, [live, username, setFollowing]);

  // A displayed follower count = server count + (following now) - (following when it was counted).
  const baseline = live ? (serverFollowing ?? following) : false;
  return { following, toggle, baseline };
}
