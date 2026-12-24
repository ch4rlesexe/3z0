import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import type { Author, Comment, DataSource, Notification, ReactionType } from './types';
import { mockNotifications } from './mock';

/** localStorage can be missing or throw (private mode, blocked storage). */
const safeStorage: StateStorage = {
  getItem: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* non-essential */
    }
  },
  removeItem: (k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* non-essential */
    }
  },
};

export type Theme = 'dark' | 'light';

interface State {
  theme: Theme;
  setTheme: (t: Theme) => void;

  source: DataSource | null;
  setSource: (s: DataSource) => void;

  /** Live mode: the signed-in user. Null when signed out. */
  me: Author | null;
  setMe: (u: Author | null) => void;
  /** True once the first /api/auth/me check has finished, so the nav doesn't flash "Sign in". */
  sessionChecked: boolean;
  setSessionChecked: (v: boolean) => void;
  signInOpen: boolean;
  setSignInOpen: (v: boolean) => void;

  /** Demo mode only: reaction types you've toggled, per post. Live reads the server. */
  myReactions: Record<string, ReactionType[]>;
  toggleDemoReaction: (postKey: string, type: ReactionType) => void;

  following: Record<string, boolean>;
  setFollowing: (username: string, v: boolean) => void;

  bookmarks: Record<string, boolean>;
  toggleBookmark: (slug: string) => boolean;

  /** Comments written this visit, keyed by post slug (shown instantly). */
  myComments: Record<string, Comment[]>;
  addMyComment: (slug: string, c: Comment) => void;
  patchMyComment: (slug: string, id: string, patch: Partial<Comment>) => void;
  removeMyComment: (slug: string, id: string) => void;

  /** Your vote per comment, overriding what the server reported. 0 clears it. */
  votes: Record<string, 1 | -1 | 0 | undefined>;
  setVote: (commentId: string, v: 1 | -1 | 0) => void;

  notifications: Notification[];
  setNotifications: (n: Notification[]) => void;
  markAllRead: () => void;
  markRead: (id: string) => void;

  commandOpen: boolean;
  setCommandOpen: (v: boolean) => void;
  composeOpen: boolean;
  setComposeOpen: (v: boolean) => void;
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      setTheme: (theme) => set({ theme }),

      source: null,
      // Entering live mode drops demo-only state so fake data can't leak in.
      setSource: (source) =>
        set(source === 'live' ? { source, following: {}, myReactions: {}, notifications: [] } : { source }),

      me: null,
      // A different identity invalidates per-user state (votes, follows, notifications).
      setMe: (me) =>
        set({
          me,
          votes: {},
          ...(me ? {} : { following: {}, notifications: get().source === 'live' ? [] : get().notifications }),
        }),
      sessionChecked: false,
      setSessionChecked: (sessionChecked) => set({ sessionChecked }),
      signInOpen: false,
      setSignInOpen: (signInOpen) => set({ signInOpen }),

      myReactions: {},
      toggleDemoReaction: (postKey, type) => {
        const cur = get().myReactions[postKey] ?? [];
        const next = cur.includes(type) ? cur.filter((t) => t !== type) : [...cur, type];
        set({ myReactions: { ...get().myReactions, [postKey]: next } });
      },

      following: {},
      setFollowing: (username, v) => set({ following: { ...get().following, [username]: v } }),

      bookmarks: {},
      toggleBookmark: (slug) => {
        const next = !get().bookmarks[slug];
        set({ bookmarks: { ...get().bookmarks, [slug]: next } });
        return next;
      },

      myComments: {},
      addMyComment: (slug, c) =>
        set({ myComments: { ...get().myComments, [slug]: [c, ...(get().myComments[slug] ?? [])] } }),
      patchMyComment: (slug, id, patch) =>
        set({
          myComments: {
            ...get().myComments,
            [slug]: (get().myComments[slug] ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
          },
        }),
      removeMyComment: (slug, id) =>
        set({
          myComments: {
            ...get().myComments,
            [slug]: (get().myComments[slug] ?? []).filter((c) => c.id !== id),
          },
        }),

      votes: {},
      setVote: (commentId, v) => set({ votes: { ...get().votes, [commentId]: v } }),

      notifications: import.meta.env.DEV ? mockNotifications() : [],
      setNotifications: (notifications) => set({ notifications }),
      markAllRead: () => set({ notifications: get().notifications.map((n) => ({ ...n, read: true })) }),
      markRead: (id) =>
        set({ notifications: get().notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) }),

      commandOpen: false,
      setCommandOpen: (commandOpen) => set({ commandOpen }),
      composeOpen: false,
      setComposeOpen: (composeOpen) => set({ composeOpen }),
    }),
    {
      name: '3z0-idea',
      version: 2,
      storage: createJSONStorage(() => safeStorage),
      // v1 stored one reaction per post; the real API allows several.
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as { myReactions?: Record<string, unknown> };
        if (version < 2 && p.myReactions) {
          p.myReactions = Object.fromEntries(
            Object.entries(p.myReactions).map(([k, v]) => [k, typeof v === 'string' ? [v] : Array.isArray(v) ? v : []]),
          );
        }
        return p as never;
      },
      // Only per-viewer conveniences persist. Live mode keeps follows and
      // reactions on the server, so they are not mirrored into storage.
      partialize: (s) =>
        s.source === 'live'
          ? { theme: s.theme, bookmarks: s.bookmarks }
          : { theme: s.theme, bookmarks: s.bookmarks, following: s.following, myReactions: s.myReactions },
    },
  ),
);
