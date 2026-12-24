/**
 * The remaining public pages, in the same theme: sign-in landing, notices,
 * legal documents, a contact thread, and account reactivation.
 */
import { useEffect, useState, type FormEvent } from 'react';
import DOMPurify from 'dompurify';
import { toast } from 'sonner';
import { SITE_NAME } from '../lib/site';
import { field } from '../components/SignIn';
import { ApiError, fetchNotifications, getThread, publicDocument, reactivateAccount, replyToThread } from '../lib/api';
import { useRouter } from '../lib/router';
import { useStore } from '../lib/store';
import { timeAgo } from '../lib/format';

export function LoginPage() {
  const setSignInOpen = useStore((s) => s.setSignInOpen);
  const me = useStore((s) => s.me);
  const { navigate } = useRouter();
  useEffect(() => {
    if (!me) setSignInOpen(true);
  }, [me, setSignInOpen]);
  return (
    <div className="mx-auto max-w-xl px-5 pt-16">
      <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">Account</p>
      <h1 className="display mt-3 text-5xl text-ink">{me ? `Signed in as ${me.displayName}` : 'Welcome back.'}</h1>
      {!me && (
        <button type="button" onClick={() => setSignInOpen(true)} className="pressable mt-6 h-11 rounded-md bg-ink px-5 text-bg">
          Sign in
        </button>
      )}
      {me && (
        <button type="button" onClick={() => navigate('/account')} className="pressable mt-6 h-11 rounded-md bg-ink px-5 text-bg">
          Account settings
        </button>
      )}
    </div>
  );
}

export function NotificationsPage() {
  const me = useStore((s) => s.me);
  const checked = useStore((s) => s.sessionChecked);
  const setSignInOpen = useStore((s) => s.setSignInOpen);
  const [items, setItems] = useState<Awaited<ReturnType<typeof fetchNotifications>>>([]);
  useEffect(() => {
    if (!me) return;
    fetchNotifications().then(setItems).catch(() => toast.error('Could not load notifications.'));
  }, [me]);
  if (!checked) return null;
  if (!me) {
    return (
      <div className="mx-auto max-w-xl px-5 pt-16">
        <h1 className="display text-4xl text-ink">Sign in to see notifications.</h1>
        <button type="button" onClick={() => setSignInOpen(true)} className="pressable mt-6 h-11 rounded-md bg-ink px-5 text-bg">Sign in</button>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-2xl px-5 pt-10 pb-16 sm:pt-16">
      <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">Inbox</p>
      <h1 className="display mt-3 text-5xl text-ink">Notifications</h1>
      <ul className="mt-8 divide-y divide-line">
        {items.length === 0 && <li className="py-6 text-ink-3">You are all caught up.</li>}
        {items.map((n) => (
          <li key={n.id} className="py-4">
            <p className="text-ink">
              <span className="font-medium">{n.actor.displayName}</span> <span className="text-ink-2">{n.text}</span>
            </p>
            <p className="mt-1 text-xs text-ink-3">{timeAgo(n.createdAt)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

const DOC_TITLES: Record<string, string> = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  security: 'Security',
  guidelines: 'Community Guidelines',
  dmca: 'DMCA',
  cookies: 'Cookie Policy',
};

export function DocumentPage({ doc }: { doc: string }) {
  const [html, setHtml] = useState('');
  useEffect(() => {
    let alive = true;
    publicDocument(doc)
      .then((r) => {
        if (alive) setHtml(DOMPurify.sanitize(r.html, { USE_PROFILES: { html: true } }));
      })
      .catch(() => {
        if (alive) setHtml('');
      });
    return () => {
      alive = false;
    };
  }, [doc]);
  return (
    <article className="mx-auto max-w-3xl px-5 pt-10 pb-20 sm:px-6 sm:pt-16">
      <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">{SITE_NAME}</p>
      <h1 className="display mt-3 text-5xl text-ink">{DOC_TITLES[doc] || SITE_NAME}</h1>
      <div className="prose mt-8 text-ink-2" dangerouslySetInnerHTML={{ __html: html }} />
    </article>
  );
}

export function ThreadPage({ token }: { token: string }) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [replies, setReplies] = useState<{ id: string; message: string }[]>([]);
  const [draft, setDraft] = useState('');
  const load = () =>
    getThread(token)
      .then((d) => {
        const request = (d.request || {}) as { subject?: string; message?: string };
        setSubject(String(request.subject || 'Message'));
        setBody(String(request.message || ''));
        const rows = Array.isArray(d.responses) ? d.responses : [];
        setReplies(rows.map((r) => ({ id: String((r as { id?: unknown }).id), message: String((r as { message?: unknown }).message || '') })));
      })
      .catch((e) => toast.error(e instanceof ApiError ? e.message : 'Could not open this thread.'));
  useEffect(() => {
    load();
  }, [token]);
  const send = (e: FormEvent) => {
    e.preventDefault();
    replyToThread(token, draft)
      .then(() => {
        setDraft('');
        toast.success('Reply sent');
        load();
      })
      .catch((e) => toast.error(e instanceof ApiError ? e.message : 'Could not send the reply.'));
  };
  return (
    <div className="mx-auto max-w-2xl px-5 pt-10 pb-16 sm:pt-16">
      <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">Contact</p>
      <h1 className="display mt-3 text-4xl text-ink">{subject}</h1>
      <p className="mt-6 whitespace-pre-wrap text-ink-2">{body}</p>
      <ul className="mt-8 space-y-4">
        {replies.map((r) => (
          <li key={r.id} className="rounded-2xl bg-surface p-4 text-ink-2 ring-1 ring-line">{r.message}</li>
        ))}
      </ul>
      <form onSubmit={send} className="mt-6 space-y-3">
        <textarea className={`${field} py-3`} rows={4} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Reply" required />
        <button className="pressable h-11 rounded-md bg-ink px-5 text-bg" type="submit">Send reply</button>
      </form>
    </div>
  );
}

export function ReactivatePage() {
  const [message, setMessage] = useState('Reactivating your account…');
  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token')
      || new URLSearchParams(window.location.search).get('token')
      || '';
    if (!token) {
      setMessage('This link is missing its token.');
      return;
    }
    reactivateAccount(token)
      .then((r) => setMessage(r.message || 'Your account is active again.'))
      .catch((e) => setMessage(e instanceof ApiError ? e.message : 'This link is invalid or expired.'));
  }, []);
  return (
    <div className="mx-auto max-w-xl px-5 pt-16">
      <h1 className="display text-5xl text-ink">Account</h1>
      <p className="mt-4 text-ink-2">{message}</p>
    </div>
  );
}
