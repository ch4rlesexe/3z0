/**
 * /contact/thread/:token — one support ticket as a conversation. The server
 * only shows it to its owner (the account that sent it, or one with the same
 * email address), so this page asks for sign-in first.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, Lock, LogIn, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { ApiError } from '../lib/api';
import { THREAD_REPLY_MAX, loadThread, sendThreadReply, type Thread } from '../lib/api-site';
import { decodeEntities } from '../lib/format';
import { Link, paths } from '../lib/router';
import { useStore } from '../lib/store';
import { SITE_NAME } from '../lib/site';
import { Avatar, Badge, Button, Eyebrow, IconButton, LoadingBlock, Notice, TextArea, formatDateTime } from '../ui/kit';
import { LogoMark } from '../components/Art';

type LoadError = { kind: 'signin' | 'forbidden' | 'missing' | 'other'; message: string };

function describe(e: unknown): LoadError {
  if (e instanceof ApiError) {
    if (e.status === 401) return { kind: 'signin', message: 'Sign in to view this conversation.' };
    if (e.status === 403)
      return {
        kind: 'forbidden',
        message:
          'This conversation belongs to a different account. Sign in with the account, or the email address, you contacted us from.',
      };
    if (e.status === 404) return { kind: 'missing', message: 'This conversation could not be found.' };
    if (e.status === 429) return { kind: 'other', message: e.message || 'Too many requests. Please try again later.' };
  }
  return { kind: 'other', message: 'Something went wrong. Please try again.' };
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-[760px] px-5 pb-20 pt-10 sm:px-6 sm:pt-16">
      <Link
        to={paths.contact()}
        className="inline-flex items-center gap-1.5 text-[13.5px] text-ink-3 transition-colors duration-150 hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to contact
      </Link>
      {children}
    </div>
  );
}

function Gate({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="mt-10 flex flex-col items-center rounded-2xl bg-surface/60 px-6 py-14 text-center ring-1 ring-line">
      <LogoMark className="size-10 text-ink-3" />
      <h1 className="display mt-6 text-[2.2rem] text-ink">{title}</h1>
      <p className="mt-3 max-w-[46ch] text-[15px] leading-relaxed text-ink-2">{body}</p>
      {action && <div className="mt-7 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

function Message({
  who,
  when,
  body,
  mine,
}: {
  who: string;
  when: string;
  body: string;
  mine: boolean;
}) {
  return (
    <li className={clsx('flex gap-3', mine && 'flex-row-reverse')}>
      {mine ? (
        <Avatar name={who} size={32} className="mt-1" />
      ) : (
        <span className="mt-1 grid size-8 shrink-0 place-items-center rounded-full bg-brand/15 ring-1 ring-brand/30" aria-hidden="true">
          <LogoMark className="size-4 text-signal" />
        </span>
      )}
      <article
        className={clsx(
          'min-w-0 max-w-[min(100%,36rem)] rounded-2xl px-4 py-3 ring-1',
          mine ? 'rounded-tr-md bg-brand/10 ring-brand/25' : 'rounded-tl-md bg-surface ring-line',
        )}
      >
        <header className={clsx('flex flex-wrap items-baseline gap-x-2 gap-y-0.5', mine && 'justify-end')}>
          <span className="text-[13.5px] font-medium text-ink">{who}</span>
          <time dateTime={when} className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-ink-3">
            {formatDateTime(when)}
          </time>
        </header>
        <p className="mt-1.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink-2">{body}</p>
      </article>
    </li>
  );
}

export function ThreadPage({ token }: { token: string }) {
  const me = useStore((s) => s.me);
  const checked = useStore((s) => s.sessionChecked);
  const setSignInOpen = useStore((s) => s.setSignInOpen);
  const [thread, setThread] = useState<Thread | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [replyError, setReplyError] = useState('');
  const listEnd = useRef<HTMLDivElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const t = await loadThread(token);
        if (!alive.current) return;
        setThread(t);
        setError(null);
      } catch (e) {
        if (!alive.current) return;
        const d = describe(e);
        // A failed refresh keeps the conversation on screen.
        if (quiet && d.kind === 'other') toast.error(d.message);
        else {
          setThread(null);
          setError(d);
        }
      } finally {
        if (alive.current) setLoading(false);
      }
    },
    [token],
  );

  useEffect(() => {
    if (!checked) return;
    if (!me) {
      setThread(null);
      setError(null);
      return;
    }
    void load();
  }, [checked, me, load]);

  useEffect(() => {
    if (thread) document.title = `${decodeEntities(thread.subject)} · Support · ${SITE_NAME}`;
  }, [thread]);

  const closed = thread?.status === 'closed';
  const trimmed = draft.trim();
  const over = draft.length > THREAD_REPLY_MAX;

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!thread || closed || sending) return;
    if (!trimmed) {
      setReplyError('Write a reply first.');
      return;
    }
    if (over) {
      setReplyError(`Replies can be at most ${THREAD_REPLY_MAX.toLocaleString()} characters.`);
      return;
    }
    setSending(true);
    setReplyError('');
    try {
      const msg = await sendThreadReply(token, trimmed);
      if (!alive.current) return;
      setDraft('');
      toast.success(msg);
      await load(true);
      listEnd.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    } catch (err) {
      if (!alive.current) return;
      if (err instanceof ApiError && err.status === 401) {
        setReplyError('Your session has expired. Sign in again to send your reply. Your text is kept here.');
        setSignInOpen(true);
      } else if (err instanceof ApiError && err.status === 429) {
        setReplyError(
          /request failed/i.test(err.message) ? 'Too many replies. Please wait a few minutes before sending another.' : err.message,
        );
      } else {
        setReplyError(err instanceof ApiError && err.message ? err.message : 'Your reply could not be sent. Please try again.');
      }
    } finally {
      if (alive.current) setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit();
    }
  };

  if (!token) {
    return (
      <Shell>
        <Gate title="Invalid link." body="This link is missing its conversation code. Open it again from your email or notifications." />
      </Shell>
    );
  }

  if (!checked || (me && loading && !thread && !error)) {
    return (
      <Shell>
        <div className="mt-10" aria-live="polite">
          <p className="sr-only">Loading your conversation…</p>
          <div className="h-3 w-32 animate-pulse rounded bg-surface-2" />
          <div className="mt-4 h-10 w-3/4 animate-pulse rounded bg-surface-2" />
          <LoadingBlock rows={3} className="mt-10 [&>div]:h-24" />
        </div>
      </Shell>
    );
  }

  if (!me || error?.kind === 'signin') {
    return (
      <Shell>
        <Gate
          title="Sign in to view this conversation."
          body="Support conversations are private. Sign in with the account, or the email address, you contacted us from."
          action={
            <Button variant="primary" size="lg" icon={<LogIn className="size-4" />} onClick={() => setSignInOpen(true)}>
              Sign in
            </Button>
          }
        />
      </Shell>
    );
  }

  if (error) {
    return (
      <Shell>
        <Gate
          title={error.kind === 'missing' ? 'Conversation not found.' : error.kind === 'forbidden' ? 'This isn’t your conversation.' : 'Something went wrong.'}
          body={error.message}
          action={
            <>
              {error.kind === 'other' && (
                <Button variant="primary" onClick={() => void load()} busy={loading}>
                  Try again
                </Button>
              )}
              <Link
                to={paths.account('messages')}
                className="pressable inline-flex h-10 items-center rounded-full px-4 text-sm font-medium text-ink-2 ring-1 ring-line-strong transition-colors hover:bg-surface-2 hover:text-ink"
              >
                Your tickets
              </Link>
              <Link
                to={paths.contact()}
                className="pressable inline-flex h-10 items-center rounded-full px-4 text-sm font-medium text-ink-2 ring-1 ring-line-strong transition-colors hover:bg-surface-2 hover:text-ink"
              >
                Open a new ticket
              </Link>
            </>
          }
        />
      </Shell>
    );
  }

  if (!thread) return <Shell>{null}</Shell>;

  const requester = decodeEntities(thread.name) || me.displayName;
  const subject = decodeEntities(thread.subject);
  const count = thread.responses.length;

  return (
    <Shell>
      <header className="mt-8">
        <div className="flex flex-wrap items-center gap-3">
          <Eyebrow>Support ticket{thread.id ? ` #${thread.id}` : ''}</Eyebrow>
          <Badge tone={closed ? 'neutral' : 'success'}>
            {closed ? <Lock className="size-3" aria-hidden="true" /> : <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />}
            {closed ? 'Closed' : 'Open'}
          </Badge>
          <IconButton label="Refresh conversation" className="ml-auto" onClick={() => void load(true)} disabled={loading}>
            <RefreshCw className={clsx('size-4', loading && 'animate-spin')} />
          </IconButton>
        </div>
        <h1 className="display mt-3 break-words text-[clamp(2rem,5vw,3rem)] leading-[1.05] text-ink">{subject}</h1>
        <p className="mt-3 text-[13.5px] text-ink-3">
          Opened by {requester} on <time dateTime={thread.createdAt}>{formatDateTime(thread.createdAt)}</time> ·{' '}
          {count === 0 ? 'No replies yet' : `${count} ${count === 1 ? 'reply' : 'replies'}`}
        </p>
      </header>

      <ol aria-label="Conversation" className="mt-10 space-y-5">
        <Message who="You" when={thread.createdAt} body={decodeEntities(thread.body)} mine />
        {thread.responses.map((r) => (
          <Message
            key={r.id}
            who={r.fromRequester ? 'You' : decodeEntities(r.staffName) || `${SITE_NAME} Team`}
            when={r.createdAt}
            body={decodeEntities(r.body)}
            mine={r.fromRequester}
          />
        ))}
      </ol>
      {count === 0 && !closed && (
        <p className="mt-6 text-center text-[13.5px] text-ink-3">We’ll reply here, and you’ll get a notification when we do.</p>
      )}
      <div ref={listEnd} />

      <section aria-labelledby="reply-title" className="mt-10 border-t border-line pt-8">
        <h2 id="reply-title" className="text-[17px] font-medium tracking-tight text-ink">
          Reply
        </h2>
        {closed && (
          <Notice className="mt-4">
            <span className="inline-flex items-center gap-2">
              <Lock className="size-4 shrink-0" aria-hidden="true" /> This ticket is closed.
            </span>{' '}
            Need more help?{' '}
            <Link to={paths.contact()} className="text-ink underline decoration-brand-bright/60 underline-offset-4 hover:decoration-brand-bright">
              Open a new ticket
            </Link>
            .
          </Notice>
        )}
        <form onSubmit={submit} className="mt-4 space-y-3" aria-describedby={closed ? undefined : 'reply-hint'}>
          <TextArea
            label={<span className="sr-only">Your reply</span>}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (replyError) setReplyError('');
            }}
            onKeyDown={onKeyDown}
            rows={5}
            disabled={closed || sending}
            placeholder={closed ? 'Replies are turned off for closed tickets.' : 'Type your reply…'}
            error={replyError || undefined}
            trailing={
              <span className={clsx('tabular', over && 'text-danger')} aria-live="polite">
                {draft.length.toLocaleString()} / {THREAD_REPLY_MAX.toLocaleString()}
              </span>
            }
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p id="reply-hint" className="text-[12.5px] text-ink-3">
              {closed ? '' : 'Ctrl + Enter to send.'}
            </p>
            <Button type="submit" variant="primary" icon={<Send className="size-4" />} busy={sending} disabled={closed || !trimmed || over}>
              Send reply
            </Button>
          </div>
        </form>
      </section>
    </Shell>
  );
}
