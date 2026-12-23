/** view-transition-name must be a valid, unique CSS ident. */
export const vtName = (kind: 'cover' | 'title', slug: string) => `${kind}-${slug.replace(/[^a-zA-Z0-9_-]/g, '')}`;
