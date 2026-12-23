/**
 * The same Cloudflare Turnstile widget the original login and signup pages use.
 * Renders nothing when the server has captcha turned off.
 *
 * When the check fails (Cloudflare refuses the browser, the script is blocked,
 * the token expires) it says so under the widget and offers a retry, instead
 * of leaving a silent dead box.
 */
import { useEffect, useRef, useState } from 'react';
import { getPublicConfig } from '../lib/api-account';

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id: string) => void;
};

type TurnstileWindow = Window & { turnstile?: TurnstileApi; __z0TurnstileReady?: () => void };

const TURNSTILE_MIN_WIDTH = 300;
const TURNSTILE_HEIGHT = 65;

let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  const w = window as TurnstileWindow;
  if (w.turnstile) return Promise.resolve(w.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const finish = () => (w.turnstile ? resolve(w.turnstile) : reject(new Error('Turnstile did not start')));
    w.__z0TurnstileReady = finish;
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=__z0TurnstileReady&render=explicit';
    s.async = true;
    s.dataset.turnstile = '1';
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error('Could not load the Cloudflare check'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

type Problem = { kind: 'load' } | { kind: 'challenge'; code: string } | { kind: 'expired' };

export function Turnstile({
  active,
  resetKey = 0,
  onToken,
  onRequired,
}: {
  active: boolean;
  resetKey?: number;
  onToken: (token: string | null) => void;
  onRequired?: (required: boolean) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onRequiredRef = useRef(onRequired);
  onTokenRef.current = onToken;
  onRequiredRef.current = onRequired;
  const [problem, setProblem] = useState<Problem | null>(null);
  // Null until the config answers; false collapses the widget's reserved space.
  const [required, setRequired] = useState<boolean | null>(null);
  // Bumped by "Try again" after a load failure, to run the effect again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!active) return;
    const el = host.current;
    if (!el) return;
    let cancelled = false;
    setProblem(null);

    getPublicConfig()
      .catch(() => null)
      .then(async (cfg) => {
        if (cancelled) return;
        const key = cfg?.captcha.enabled ? cfg.captcha.siteKey : '';
        setRequired(!!key);
        onRequiredRef.current?.(!!key);
        if (!key || !host.current) return;
        let api: TurnstileApi;
        try {
          api = await loadTurnstile();
        } catch {
          if (!cancelled) setProblem({ kind: 'load' });
          return;
        }
        if (cancelled || !host.current) return;
        widgetId.current = api.render(host.current, {
          sitekey: key,
          theme: 'dark',
          size: 'flexible',
          callback: (token: string) => {
            setProblem(null);
            onTokenRef.current(token);
          },
          'expired-callback': () => {
            onTokenRef.current(null);
            setProblem({ kind: 'expired' });
          },
          'error-callback': (code?: string | number) => {
            onTokenRef.current(null);
            setProblem({ kind: 'challenge', code: code == null ? '' : String(code) });
            // Handled here; stops Turnstile from also throwing it to the console.
            return true;
          },
        });
      });

    return () => {
      cancelled = true;
      const api = (window as TurnstileWindow).turnstile;
      if (widgetId.current && api) {
        try {
          api.remove(widgetId.current);
        } catch {
          /* already removed */
        }
      }
      widgetId.current = null;
      onTokenRef.current(null);
    };
  }, [active, resetKey, attempt]);

  // The Cloudflare iframe is at least 300px wide; on very narrow phones the form card is
  // narrower than that, so scale the widget down to fit rather than stretching the page.
  useEffect(() => {
    const el = wrap.current;
    if (!active || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      setScale(w > 0 && w < TURNSTILE_MIN_WIDTH ? w / TURNSTILE_MIN_WIDTH : 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [active]);

  if (!active) return null;

  const retry = () => {
    const api = (window as TurnstileWindow).turnstile;
    setProblem(null);
    onTokenRef.current(null);
    if (api && widgetId.current) api.reset(widgetId.current);
    else setAttempt((n) => n + 1);
  };

  return (
    <div ref={wrap}>
      <div style={scale < 1 ? { height: TURNSTILE_HEIGHT * scale } : undefined}>
        <div
          ref={host}
          className={required === false ? 'hidden' : 'min-h-[65px]'}
          style={scale < 1 ? { width: TURNSTILE_MIN_WIDTH, transform: `scale(${scale})`, transformOrigin: '0 0' } : undefined}
        />
      </div>
      {problem && (
        <p role="alert" className="mt-2 text-[13px] leading-relaxed text-ink-2">
          {problem.kind === 'load' && 'The Cloudflare check could not load. An ad or script blocker may be stopping it. '}
          {problem.kind === 'expired' && 'The Cloudflare check expired. '}
          {problem.kind === 'challenge' &&
            `Cloudflare could not verify this browser${problem.code ? ` (error ${problem.code})` : ''}. Embedded and automated browsers are often refused, so if it keeps failing, use your regular browser. `}
          <button
            type="button"
            onClick={retry}
            className="font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
          >
            Try again
          </button>
        </p>
      )}
    </div>
  );
}

/** Token from React state, or the hidden field Turnstile fills before the callback. */
export function readTurnstileToken(host: HTMLElement | null, stateToken: string | null): string {
  const fromDom = host?.querySelector<HTMLInputElement>('input[name="cf-turnstile-response"]')?.value || '';
  return stateToken || fromDom;
}
