/** Public project identity (open-source face — not the private 3Z0-P remote). */
export const PUBLIC_GITHUB_URL = 'https://github.com/ch4rlesexe/3z0';
export const PUBLIC_GITHUB_ISSUES_URL = `${PUBLIC_GITHUB_URL}/issues`;

/* ─── Settings staff can change ───────────────────────────────────────
   The server writes them into the page head (lib/reader-shell.js), so they
   are right from the first paint. The dev server has no such tags. */
const headValue = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content.trim() ?? '';

export const SITE_NAME = headValue('application-name') || '3Z0';
/** Empty until staff set one of their own. */
export const SITE_TAGLINE = headValue('z0-tagline');
export const SIGNUP_OPEN = headValue('z0-signup') !== 'closed';

export const HOME_TITLE =
  SITE_NAME === '3Z0' && !SITE_TAGLINE ? '3Z0 - Think beyond the surface' : [SITE_NAME, SITE_TAGLINE].filter(Boolean).join(' - ');
