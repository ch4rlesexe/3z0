import type { Author } from './types';

/** The reader in demo mode (dev server without an API). */
export const ME: Author = {
  username: 'you',
  displayName: 'You',
  role: 'Reader',
  bio: 'Exploring the 3Z0 index.',
  joinedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
  postsCount: 0,
  followers: 12,
  following: 4,
};
