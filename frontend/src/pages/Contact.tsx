/**
 * /contact — the contact form, on the original /api/contact contract:
 * topics and their questions come from /api/contact/categories, the form
 * closes when staff turn contact requests off, ?category= preselects a topic
 * (?category=contributor is the contributor application), and a signed-in
 * sender gets their name and email filled in and a ticket thread to follow.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CheckCircle2, Inbox, KeyRound, Mail, MessagesSquare, PenLine, Send } from 'lucide-react';
import { toast } from 'sonner';
import { SITE_NAME } from '../lib/site';
import { ApiError, getContactCategories, type ContactCategory, type ContactField } from '../lib/api';
import { getPublicSettings, retryAfterOf, sendContactRequest, serverErrors, type ContactReceipt } from '../lib/api-site';
import { Link, paths, useRouter } from '../lib/router';
import { useStore } from '../lib/store';
import { Button, Card, ErrorState, Eyebrow, LoadingBlock, Notice, Select, TextArea, TextField } from '../ui/kit';

const CONTACT_EMAIL = 'contact@3Z0.org';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fieldId = (f: ContactField) => `field_${f.id}`;

type Errors = Record<string, string>;

const linkClass = 'text-ink underline decoration-brand-bright/60 underline-offset-4 transition-colors hover:decoration-brand-bright';

function Intro({ category }: { category: ContactCategory }) {
  if (category.introParts?.length) {
    return (
      <>
        {category.introParts.map((part, i) => {
          if (part.type === 'link' && part.href) {
            const label = part.label || part.href;
            return part.href.startsWith('/') && !part.href.startsWith('//') ? (
              <Link key={i} to={part.href} className={linkClass}>
                {label}
              </Link>
            ) : (
              <a key={i} href={part.href} className={linkClass} rel="noopener noreferrer">
                {label}
              </a>
            );
          }
          return <span key={i}>{part.value ?? ''}</span>;
        })}
      </>
    );
  }
  return <>{category.intro}</>;
}

function AsideItem({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-brand/15 text-signal" aria-hidden="true">
        {icon}
      </span>
      <span className="text-[14px] leading-relaxed text-ink-2">{children}</span>
    </li>
  );
}

function minutesLeft(until: number, now: number) {
  return Math.max(1, Math.ceil((until - now) / 60_000));
}

export function Contact() {
  const { search, replaceSearch } = useRouter();
  const me = useStore((s) => s.me);
  const urlCategory = useMemo(() => (new URLSearchParams(search).get('category') ?? '').trim(), [search]);

  const [open, setOpen] = useState<boolean | null>(null);
  const [categories, setCategories] = useState<ContactCategory[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);

  const [categoryId, setCategoryId] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  /** Answers per topic, so switching topics and back keeps what was typed. */
  const [answers, setAnswers] = useState<Record<string, Record<string, string>>>({});
  const [errors, setErrors] = useState<Errors>({});
  const [summary, setSummary] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<(ContactReceipt & { email: string }) | null>(null);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const summaryRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Is the form open? A failed check shows the form anyway; the server still gates submissions.
  useEffect(() => {
    let alive = true;
    getPublicSettings()
      .then((s) => alive && setOpen(s.contactOpen))
      .catch(() => alive && setOpen(true));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setLoadError(false);
    getContactCategories()
      .then((list) => {
        if (alive) setCategories(list);
      })
      .catch(() => {
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [reload]);

  // ?category= picks the topic (also when a link changes it while the page is open).
  useEffect(() => {
    if (!categories) return;
    if (categories.some((c) => c.id === urlCategory)) setCategoryId(urlCategory);
    else if (!urlCategory) setCategoryId('');
  }, [categories, urlCategory]);

  // Signed in: fill in who is writing, without overwriting anything typed.
  useEffect(() => {
    if (!me) return;
    setName((v) => v || me.displayName || me.username);
    setEmail((v) => v || me.email || '');
  }, [me]);

  // Rate limited: count the minutes down, then let them try again.
  useEffect(() => {
    if (!retryUntil) return;
    const t = window.setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= retryUntil) setRetryUntil(null);
    }, 15_000);
    return () => window.clearInterval(t);
  }, [retryUntil]);

  const category = categories?.find((c) => c.id === categoryId) ?? null;
  const contributor = categoryId === 'contributor';
  const current = (category && answers[category.id]) || {};
  const limited = !!retryUntil && retryUntil > now;

  const pickCategory = (id: string) => {
    setCategoryId(id);
    setErrors((e) => ({ ...e, category: '' }));
    const p = new URLSearchParams(search);
    if (id) p.set('category', id);
    else p.delete('category');
    const qs = p.toString();
    replaceSearch(qs ? `?${qs}` : '');
  };

  const setAnswer = (f: ContactField, value: string) => {
    if (!category) return;
    setAnswers((a) => ({ ...a, [category.id]: { ...(a[category.id] ?? {}), [f.id]: value } }));
    if (errors[fieldId(f)]) setErrors((e) => ({ ...e, [fieldId(f)]: '' }));
  };

  const validate = (): { errors: Errors; order: string[] } => {
    const errs: Errors = {};
    const order: string[] = [];
    const add = (key: string, msg: string) => {
      errs[key] = msg;
      order.push(key);
    };
    if (!category) add('category', 'Please choose what you would like to contact us about.');
    if (!name.trim()) add('name', 'Name is required.');
    else if (name.trim().length > 255) add('name', 'Name must be at most 255 characters.');
    if (!email.trim()) add('email', 'Email is required.');
    else if (!EMAIL_RE.test(email.trim())) add('email', 'Please enter a valid email address.');
    for (const f of category?.fields ?? []) {
      const v = (current[f.id] ?? '').trim();
      if (f.required && !v) add(fieldId(f), `${f.label.replace(/\s*\(optional\)\s*$/i, '')} is required.`);
      else if (v && f.maxLength && v.length > f.maxLength) add(fieldId(f), `Keep this under ${f.maxLength.toLocaleString()} characters.`);
    }
    return { errors: errs, order };
  };

  const focusFirst = (order: string[]) => {
    const first = order[0];
    const el = first ? formRef.current?.querySelector<HTMLElement>(`#${first === 'category' ? 'contact-category' : first === 'name' ? 'contact-name' : first === 'email' ? 'contact-email' : first}`) : null;
    if (el) el.focus();
    else summaryRef.current?.focus();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || limited) return;
    const v = validate();
    setErrors(v.errors);
    if (v.order.length) {
      setSummary(v.order.map((k) => v.errors[k]!));
      focusFirst(v.order);
      return;
    }
    if (!category) return;
    setSummary([]);
    setBusy(true);
    const clean: Record<string, string> = {};
    for (const f of category.fields) {
      const val = (current[f.id] ?? '').trim();
      if (val) clean[f.id] = val;
    }
    try {
      const receipt = await sendContactRequest({ name: name.trim(), email: email.trim(), category: category.id, answers: clean });
      setSent({ ...receipt, email: email.trim() });
      setAnswers((a) => ({ ...a, [category.id]: {} }));
      toast.success(contributor ? 'Application sent' : 'Message sent');
      window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setOpen(false);
        return;
      }
      if (err instanceof ApiError && err.status === 429) {
        const secs = retryAfterOf(err) ?? 600;
        // Wait out the limit, but never lock the button for more than 15 minutes.
        setRetryUntil(Date.now() + Math.min(secs, 15 * 60) * 1000);
        setNow(Date.now());
        const msg = /request failed/i.test(err.message)
          ? 'Only one contact request is allowed every 10 minutes. Please try again later.'
          : err.message;
        setSummary([msg]);
        toast.error(msg);
        return;
      }
      const list = serverErrors(err);
      const msg = err instanceof ApiError && err.message ? err.message : 'Something went wrong. Please try again later.';
      const lines = list.length ? list : [msg];
      setSummary(lines);
      toast.error(lines.length === 1 ? lines[0]! : 'Please check the form.');
      summaryRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setSent(null);
    setErrors({});
    setSummary([]);
  };

  const header = contributor ? (
    <>
      <Eyebrow>Contributor applications</Eyebrow>
      <h1 className="display mt-4 text-[clamp(2.6rem,6vw,4.6rem)] leading-[1] text-ink">Apply to write with {SITE_NAME}.</h1>
      <p className="mt-5 max-w-[52ch] text-[16px] leading-relaxed text-ink-2">
        Tell us what you’d like to contribute. Staff review every application and reply in your ticket thread.
      </p>
    </>
  ) : (
    <>
      <Eyebrow>Contact</Eyebrow>
      <h1 className="display mt-4 text-[clamp(2.6rem,6vw,4.6rem)] leading-[1] text-ink">Get in touch.</h1>
      <p className="mt-5 max-w-[52ch] text-[16px] leading-relaxed text-ink-2">
        Questions, bug reports, contributor applications and security reports all come through here.
      </p>
    </>
  );

  const aside = contributor ? (
    <Card as="aside" className="bg-surface/60">
      <h2 className="text-[17px] font-medium tracking-tight text-ink">How it works</h2>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
        Share your interest and experience. If you’re approved, we’ll grant access or send you a one-time invite code.
      </p>
      <ul className="mt-5 space-y-4">
        <AsideItem icon={<PenLine className="size-4" />}>Writing, code, design or moderation</AsideItem>
        <AsideItem icon={<MessagesSquare className="size-4" />}>
          Track your application in{' '}
          <Link to={paths.account('messages')} className={linkClass}>
            Account → Messages
          </Link>
        </AsideItem>
        <AsideItem icon={<KeyRound className="size-4" />}>
          Redeem invite codes under{' '}
          <Link to={paths.account('contributor')} className={linkClass}>
            Account → Contributor access
          </Link>
        </AsideItem>
      </ul>
    </Card>
  ) : (
    <Card as="aside" className="bg-surface/60">
      <h2 className="text-[17px] font-medium tracking-tight text-ink">Get in touch</h2>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-2">Have a question or feedback? We’d love to hear from you.</p>
      <ul className="mt-5 space-y-4">
        <AsideItem icon={<Mail className="size-4" />}>
          <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>
            {CONTACT_EMAIL}
          </a>
        </AsideItem>
        <AsideItem icon={<MessagesSquare className="size-4" />}>
          Signed in? Your requests and our replies are in{' '}
          <Link to={paths.account('messages')} className={linkClass}>
            Account → Messages
          </Link>
          .
        </AsideItem>
      </ul>
      <p className="mt-5 border-t border-line pt-4 text-[13px] leading-relaxed text-ink-3">
        Found a security issue? Read the{' '}
        <Link to={paths.document('security')} className={linkClass}>
          disclosure policy
        </Link>{' '}
        first.
      </p>
    </Card>
  );

  let main: ReactNode;
  if (open === false) {
    main = (
      <Card className="flex flex-col items-center px-6 py-14 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-surface-2 text-ink-3" aria-hidden="true">
          <Inbox className="size-5" />
        </span>
        <h2 className="display mt-5 text-[2rem] text-ink">The contact form is closed.</h2>
        <p className="mt-3 max-w-[44ch] text-[15px] leading-relaxed text-ink-2">
          We’re not taking new requests through the form right now. Please check back later, or email us at{' '}
          <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      </Card>
    );
  } else if (sent) {
    main = (
      <Card className="px-6 py-10 sm:px-10">
        <div role="status" className="flex flex-col items-start">
          <span className="grid size-12 place-items-center rounded-2xl bg-[#3ccf91]/14 text-[#7ee2b5]" aria-hidden="true">
            <CheckCircle2 className="size-6" />
          </span>
          <h2 className="display mt-5 text-[2.2rem] text-ink">{contributor ? 'Application sent.' : 'Message sent.'}</h2>
          <p className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-ink-2">{sent.message}</p>
          {sent.threadToken && (
            <p className="mt-3 max-w-[52ch] text-[14px] leading-relaxed text-ink-3">
              {me
                ? 'Our replies will appear in your ticket, and you’ll get a notification.'
                : `To read our replies here, sign in with ${sent.email} (or create an account with it).`}
            </p>
          )}
        </div>
        <div className="mt-8 flex flex-wrap gap-2">
          {sent.threadToken && (
            <Link
              to={paths.thread(sent.threadToken)}
              className="pressable inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[15px] font-medium text-bg transition-colors hover:bg-white"
            >
              <MessagesSquare className="size-4" aria-hidden="true" /> View your ticket
            </Link>
          )}
          <Button size="lg" onClick={reset}>
            Send another message
          </Button>
        </div>
      </Card>
    );
  } else if (loadError) {
    main = (
      <Card>
        <ErrorState message="The contact topics could not be loaded. Check your connection and try again." onRetry={() => setReload((n) => n + 1)} />
      </Card>
    );
  } else if (!categories || open === null) {
    main = (
      <div aria-busy="true" aria-label="Loading the contact form">
        <LoadingBlock rows={5} className="[&>div]:h-12" />
      </div>
    );
  } else {
    main = (
      <form ref={formRef} onSubmit={submit} noValidate className="space-y-5" aria-describedby={summary.length ? 'contact-errors' : undefined}>
        {summary.length > 0 && (
          <div ref={summaryRef} tabIndex={-1} id="contact-errors" role="alert" className="outline-none">
            <Notice tone="danger">
              {summary.length === 1 ? (
                summary[0]
              ) : (
                <>
                  <p className="font-medium">Please fix the following:</p>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                    {summary.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </>
              )}
            </Notice>
          </div>
        )}

        <Select
          id="contact-category"
          label="What would you like to contact us about?"
          value={categoryId}
          onChange={(e) => pickCategory(e.target.value)}
          error={errors.category || undefined}
          required
        >
          <option value="">Select a topic…</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>

        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            id="contact-name"
            label="Name"
            autoComplete="name"
            maxLength={255}
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (errors.name) setErrors((x) => ({ ...x, name: '' }));
            }}
            error={errors.name || undefined}
          />
          <TextField
            id="contact-email"
            label="Email"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (errors.email) setErrors((x) => ({ ...x, email: '' }));
            }}
            error={errors.email || undefined}
          />
        </div>

        {category && (
          <fieldset className="space-y-5 rounded-2xl bg-surface/60 p-5 ring-1 ring-line sm:p-6">
            <legend className="sr-only">{category.label}</legend>
            <p className="text-[14.5px] leading-relaxed text-ink-2">
              <Intro category={category} />
            </p>
            {category.hint && <Notice tone="warning">{category.hint}</Notice>}
            {category.fields.map((f) => {
              const value = current[f.id] ?? '';
              const label = (
                <>
                  {f.label}
                  {!f.required && !/\(optional\)/i.test(f.label) && <span className="text-ink-3"> (optional)</span>}
                </>
              );
              const err = errors[fieldId(f)] || undefined;
              if (f.type === 'select') {
                return (
                  <Select
                    key={f.id}
                    id={fieldId(f)}
                    name={fieldId(f)}
                    label={label}
                    required={f.required}
                    value={value}
                    onChange={(e) => setAnswer(f, e.target.value)}
                    error={err}
                  >
                    <option value="">Select…</option>
                    {(f.options ?? []).map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                );
              }
              if (f.type === 'textarea') {
                return (
                  <TextArea
                    key={f.id}
                    id={fieldId(f)}
                    name={fieldId(f)}
                    label={label}
                    required={f.required}
                    maxLength={f.maxLength ?? undefined}
                    placeholder={f.placeholder ?? undefined}
                    rows={5}
                    value={value}
                    onChange={(e) => setAnswer(f, e.target.value)}
                    error={err}
                    trailing={f.maxLength ? <span className="tabular">{value.length.toLocaleString()} / {f.maxLength.toLocaleString()}</span> : undefined}
                  />
                );
              }
              return (
                <TextField
                  key={f.id}
                  id={fieldId(f)}
                  name={fieldId(f)}
                  label={label}
                  required={f.required}
                  maxLength={f.maxLength ?? undefined}
                  placeholder={f.placeholder ?? undefined}
                  value={value}
                  onChange={(e) => setAnswer(f, e.target.value)}
                  error={err}
                />
              );
            })}
          </fieldset>
        )}

        <div className="flex flex-wrap items-center gap-4 pt-1">
          <Button type="submit" variant="primary" size="lg" busy={busy} disabled={limited} icon={busy ? undefined : <Send className="size-4" />}>
            {busy ? 'Sending…' : limited ? `Try again in ${minutesLeft(retryUntil!, now)} min` : contributor ? 'Submit application' : 'Send message'}
          </Button>
          {me && (
            <p className="text-[13px] leading-relaxed text-ink-3">
              Signed in as {me.displayName}. Replies will also appear in your account.
            </p>
          )}
        </div>
      </form>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-5 pb-24 pt-10 sm:px-6 sm:pt-16">
      <header className="max-w-3xl">{header}</header>
      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-14">
        <div className="min-w-0">{main}</div>
        <div className="lg:pt-1">{aside}</div>
      </div>
    </div>
  );
}
