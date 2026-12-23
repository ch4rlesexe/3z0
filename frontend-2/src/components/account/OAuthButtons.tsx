/**
 * "Continue with Google / GitHub", shown only for the providers the server
 * has configured (GET /api/config/public → oauth). A full page load starts
 * the provider flow; `next` is where the server sends the user afterwards.
 */
import { useEffect, useState } from 'react';
import { getPublicConfig, oauthStartUrl, type PublicConfig } from '../../lib/api-account';

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-[18px]">
      <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.57-5.17 3.57-8.81Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.11A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.29 14.28a7.2 7.2 0 0 1 0-4.56V6.61H1.28a12 12 0 0 0 0 10.78l4.01-3.11Z" />
      <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44A11.97 11.97 0 0 0 12 0 12 12 0 0 0 1.28 6.61l4.01 3.11C6.23 6.88 8.88 4.77 12 4.77Z" />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-[18px]" fill="currentColor">
      <path d="M12 .3a12 12 0 0 0-3.79 23.39c.6.11.82-.26.82-.58v-2.03c-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.33-1.76-1.33-1.76-1.09-.75.08-.73.08-.73 1.2.08 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5 1 .1-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.12-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 3.29-1.23 3.29-1.23.66 1.66.25 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.81 5.63-5.48 5.92.43.37.81 1.1.81 2.22v3.29c0 .32.22.7.82.58A12 12 0 0 0 12 .3Z" />
    </svg>
  );
}

const btn =
  'pressable inline-flex h-11 w-full items-center justify-center gap-2.5 rounded-full text-[14.5px] font-medium text-ink ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2';

export function OAuthButtons({ verb = 'Continue', next }: { verb?: 'Continue' | 'Sign up'; next: string | null }) {
  const [oauth, setOauth] = useState<PublicConfig['oauth'] | null>(null);

  useEffect(() => {
    let alive = true;
    getPublicConfig()
      .then((c) => {
        if (alive) setOauth(c.oauth);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (!oauth || (!oauth.googleUrl && !oauth.githubUrl)) return null;

  return (
    <div>
      <div className="my-5 flex items-center gap-3 text-[12px] uppercase tracking-[0.16em] text-ink-3" role="separator">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>
      <div className="grid gap-2.5">
        {oauth.googleUrl && (
          <a href={oauthStartUrl(oauth.googleUrl, next)} className={btn}>
            <GoogleMark /> {verb} with Google
          </a>
        )}
        {oauth.githubUrl && (
          <a href={oauthStartUrl(oauth.githubUrl, next)} className={btn}>
            <GitHubMark /> {verb} with GitHub
          </a>
        )}
      </div>
    </div>
  );
}
