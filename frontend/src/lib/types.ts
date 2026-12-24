export const REACTIONS = [
  { type: 'like', emoji: '👍', label: 'Like' },
  { type: 'love', emoji: '❤️', label: 'Love' },
  { type: 'laugh', emoji: '😂', label: 'Laugh' },
  { type: 'wow', emoji: '😮', label: 'Wow' },
  { type: 'sad', emoji: '😢', label: 'Sad' },
  { type: 'angry', emoji: '😡', label: 'Angry' },
  { type: 'fire', emoji: '🔥', label: 'Fire' },
] as const;

export type ReactionType = (typeof REACTIONS)[number]['type'];
export type ReactionCounts = Record<ReactionType, number>;

export interface Author {
  /** Server user id (live mode only). */
  userId?: string;
  username: string;
  displayName: string;
  bio?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  joinedAt?: string;
  role?: string;
  /** Signed-in user only (from /api/auth/me). */
  email?: string;
  isAdmin?: boolean;
  isVerified?: boolean;
  rememberMe?: boolean;
  warningsCount?: number;
  warningReason?: string;
  postsCount?: number;
  followers?: number;
  following?: number;
}

export interface Post {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  contentHtml: string;
  /** False for a post that came from a list: its body still has to be loaded. */
  hasBody?: boolean;
  category: string;
  tags: string[];
  publishedAt: string;
  readMinutes: number;
  views: number;
  reactions: ReactionCounts;
  commentCount: number;
  author: Author;
  coverSeed: number;
  coverUrl?: string;
  featured?: boolean;
  /** Live mode: the reaction types the signed-in viewer already has on this post. */
  myReactions?: ReactionType[];
  commentsLocked?: boolean;
  /** Detail only (GET /api/posts/id/:slug). */
  authorId?: string;
  status?: string;
  updatedAt?: string;
  coauthors?: Author[];
  related?: RelatedPost[];
}

export interface RelatedPost {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  coverUrl?: string;
  publishedAt: string;
  category: string;
}

export interface Comment {
  id: string;
  parentId: string | null;
  author: Author;
  body: string;
  createdAt: string;
  score: number;
  /** Author's user id (live mode). */
  userId?: string;
  /** The viewer's vote as the server reported it: 1, -1 or 0. `score` already includes it. */
  myVote?: 1 | -1 | 0;
  /** Soft-deleted by its author or a moderator: content is gone, the slot remains. */
  deleted?: boolean;
  /** Held for moderation; only its author can see it. */
  pending?: boolean;
  mine?: boolean;
  /** Stable React key: an optimistic comment keeps it when it receives its real id. */
  clientKey?: string;
}

export interface Notification {
  id: string;
  kind: 'reaction' | 'comment' | 'follow' | 'mention';
  actor: Author;
  text: string;
  target?: string;
  createdAt: string;
  read: boolean;
}

export type DataSource = 'live' | 'demo';
