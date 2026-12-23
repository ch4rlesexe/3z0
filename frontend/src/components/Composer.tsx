/**
 * The text box used for comments, replies and wall messages.
 *
 * Same features as the old site's composer: a toolbar for **bold**, *italic*,
 * `code`, [links](https://…) and emoji; Ctrl/Cmd+B, I and K; a character
 * counter; and @mention autocomplete from /api/users/search. Ctrl/Cmd+Enter
 * submits.
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Popover } from '@base-ui/react/popover';
import clsx from 'clsx';
import { Bold, Code, Italic, Link2, Smile } from 'lucide-react';
import { getJson, str, uploadUrl, type Raw } from '../lib/api';

/* ─── Emoji ────────────────────────────────────────────────────────── */

// "emoji keywords" pairs per category. Keywords drive the search box.
const EMOJI: Record<string, string> = {
  Smileys:
    '😀 grin happy|😃 smile happy|😄 laugh smile|😁 beam grin|😆 laugh xd|😅 sweat relief|🤣 rofl laugh|😂 joy tears laugh|🙂 slight smile|🙃 upside down|😉 wink|😊 blush smile|😇 halo angel|🥰 love hearts|😍 heart eyes love|🤩 star struck|😘 kiss|😋 yum tasty|😛 tongue|😜 wink tongue|🤪 zany crazy|🤨 raised eyebrow|🧐 monocle|🤓 nerd|😎 cool sunglasses|🥳 party|😏 smirk|😒 unamused|😞 disappointed|😔 pensive|😟 worried|😕 confused|🙁 frown|😣 persevere|😖 confounded|😫 tired|😩 weary|🥺 pleading|😢 cry sad|😭 sob cry|😤 triumph huff|😠 angry|😡 rage angry|🤯 mind blown|😳 flushed|🥵 hot|🥶 cold|😱 scream|😨 fearful|😰 anxious|🤔 thinking|🤗 hug|🤭 giggle|🤫 shush|🤥 lie|😶 speechless|😐 neutral|😑 expressionless|😬 grimace|🙄 eye roll|😯 hushed|😴 sleep|🤤 drool|😷 mask sick|🤒 sick|🤕 hurt|🤢 nausea|🤮 vomit|🤧 sneeze|🥴 woozy|😵 dizzy|🤠 cowboy|😈 devil|💀 skull dead|👻 ghost|👽 alien|🤖 robot|💩 poop',
  Gestures:
    '👍 thumbs up yes|👎 thumbs down no|👏 clap|🙌 raise hands|👐 open hands|🤝 handshake|🙏 pray thanks please|✌️ peace victory|🤞 fingers crossed|🤟 love you|🤘 rock|👌 ok|🤌 pinched|👈 left|👉 right|👆 up|👇 down|☝️ point up|✋ hand stop|👋 wave hello|💪 strong muscle|🫡 salute|🫶 heart hands|👀 eyes look|🧠 brain',
  Hearts:
    '❤️ red heart love|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|🤍 white heart|🤎 brown heart|💔 broken heart|❣️ heart exclamation|💕 two hearts|💞 revolving hearts|💓 beating heart|💗 growing heart|💖 sparkling heart|💘 cupid|💝 heart gift|💟 heart decoration',
  Nature:
    '🐶 dog|🐱 cat|🐭 mouse|🦊 fox|🐻 bear|🐼 panda|🐨 koala|🐯 tiger|🦁 lion|🐮 cow|🐷 pig|🐸 frog|🐵 monkey|🐔 chicken|🐧 penguin|🐦 bird|🦅 eagle|🦉 owl|🐺 wolf|🐴 horse|🦄 unicorn|🐝 bee|🦋 butterfly|🐢 turtle|🐍 snake|🐙 octopus|🐬 dolphin|🐳 whale|🦈 shark|🌵 cactus|🌲 tree|🍀 clover luck|🌸 blossom flower|🌹 rose|🌻 sunflower|🌈 rainbow|☀️ sun|🌙 moon|⭐ star|⚡ lightning|❄️ snow|🔥 fire|🌊 wave water',
  Food:
    '🍎 apple|🍊 orange|🍋 lemon|🍌 banana|🍉 watermelon|🍇 grapes|🍓 strawberry|🍒 cherry|🍑 peach|🥑 avocado|🍅 tomato|🌶️ pepper hot|🌽 corn|🥕 carrot|🍞 bread|🧀 cheese|🍔 burger|🍟 fries|🍕 pizza|🌮 taco|🍣 sushi|🍜 noodles ramen|🍩 donut|🍪 cookie|🎂 cake birthday|🍫 chocolate|🍿 popcorn|☕ coffee|🍵 tea|🍺 beer|🍷 wine|🥂 cheers toast',
  Activity:
    '⚽ soccer football|🏀 basketball|🏈 american football|⚾ baseball|🎾 tennis|🏐 volleyball|🎱 pool|🏓 ping pong|🥊 boxing|🎯 target bullseye|🎮 game controller|🕹️ joystick|🎲 dice|♟️ chess|🎨 art palette|🎬 movie|🎤 microphone|🎧 headphones|🎸 guitar|🎹 piano|🏆 trophy|🥇 gold medal|🏅 medal|🎉 party tada|🎊 confetti|🎁 gift',
  Objects:
    '💻 laptop computer|🖥️ desktop|⌨️ keyboard|🖱️ mouse|📱 phone|📷 camera|💡 idea bulb|🔦 flashlight|📚 books|📖 book|✏️ pencil|📝 memo note|📌 pin|📎 paperclip|🔒 lock|🔓 unlock|🔑 key|🛠️ tools|⚙️ gear settings|🧪 test tube|🔬 microscope|🔭 telescope|📡 satellite|💾 floppy save|💿 disc|📦 package box|✉️ envelope mail|📈 chart up|📉 chart down|🗓️ calendar|⏰ alarm clock|💰 money bag|💎 gem|🚀 rocket|✈️ plane|🚗 car',
  Symbols:
    '✅ check yes done|❌ cross no|⚠️ warning|❗ exclamation|❓ question|💯 hundred|🔴 red circle|🟢 green circle|🔵 blue circle|⭕ circle|✨ sparkles|💥 boom|💫 dizzy star|💬 speech|💭 thought|🔔 bell|🔕 no bell|♻️ recycle|🆗 ok button|🆕 new|🆒 cool|🆓 free|➕ plus|➖ minus|➡️ right arrow|⬅️ left arrow|⬆️ up arrow|⬇️ down arrow|🔁 repeat|▶️ play|⏸️ pause|🏳️ flag|🏁 finish flag',
};

const EMOJI_LIST = Object.entries(EMOJI).map(([cat, s]) => ({
  cat,
  items: s.split('|').map((pair) => {
    const sp = pair.indexOf(' ');
    return { e: pair.slice(0, sp), k: pair.slice(sp + 1) };
  }),
}));

export function EmojiPicker({
  onPick,
  disabled,
  trigger,
}: {
  onPick: (emoji: string) => void;
  disabled?: boolean;
  trigger?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(EMOJI_LIST[0]!.cat);
  const query = q.trim().toLowerCase();
  const shown = useMemo(() => {
    if (!query) return EMOJI_LIST.find((c) => c.cat === cat)?.items ?? [];
    return EMOJI_LIST.flatMap((c) => c.items).filter((it) => it.k.includes(query));
  }, [query, cat]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, { passive: true });
    return () => window.removeEventListener('scroll', close);
  }, [open]);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ('');
      }}
    >
      <Popover.Trigger
        disabled={disabled}
        aria-label="Insert emoji"
        className="pressable grid size-8 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink disabled:opacity-40"
      >
        {trigger ?? <Smile className="size-4" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={8} align="start" className="z-[60]" collisionPadding={12}>
          <Popover.Popup className="popup w-[min(320px,calc(100vw-24px))] overflow-hidden rounded-2xl bg-surface shadow-[var(--shadow-pop)] ring-1 ring-line-strong outline-none">
            <div className="p-2.5">
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search emoji"
                aria-label="Search emoji"
                className="h-9 w-full rounded-lg bg-surface-2 px-3 text-sm text-ink outline-none ring-1 ring-line placeholder:text-ink-3 focus:ring-brand-bright"
              />
            </div>
            {!query && (
              <div className="relative flex gap-1 overflow-x-auto px-2.5 pb-2" role="tablist" aria-label="Emoji categories">
                {EMOJI_LIST.map((c) => (
                  <button
                    key={c.cat}
                    type="button"
                    role="tab"
                    aria-selected={c.cat === cat}
                    onClick={() => setCat(c.cat)}
                    className={clsx(
                      'shrink-0 rounded-full px-2.5 py-1 text-xs transition-colors',
                      c.cat === cat ? 'bg-ink text-bg' : 'text-ink-2 hover:bg-surface-2',
                    )}
                  >
                    {c.cat}
                  </button>
                ))}
              </div>
            )}
            <div className="grid max-h-56 grid-cols-8 gap-0.5 overflow-y-auto px-2 pb-2.5">
              {shown.length === 0 && <p className="col-span-8 px-1 py-4 text-center text-sm text-ink-3">No emoji found</p>}
              {shown.map((it) => (
                <button
                  key={it.e}
                  type="button"
                  title={it.k.split(' ')[0]}
                  aria-label={it.k.split(' ')[0]}
                  onClick={() => {
                    onPick(it.e);
                    setOpen(false);
                    setQ('');
                  }}
                  className="grid aspect-square place-items-center rounded-lg text-xl transition-colors hover:bg-surface-2"
                >
                  {it.e}
                </button>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ─── Mention search ───────────────────────────────────────────────── */

interface MentionUser {
  username: string;
  displayName: string;
  avatarUrl?: string;
}

const mentionCache = new Map<string, MentionUser[]>();

async function searchUsers(q: string): Promise<MentionUser[]> {
  const key = q.toLowerCase();
  const hit = mentionCache.get(key);
  if (hit) return hit;
  const d = await getJson<{ users?: Raw[] }>(`/api/users/search?q=${encodeURIComponent(q)}&limit=6`);
  const users = (d.users ?? []).map((u) => ({
    username: str(u.username),
    displayName: str(u.display_name) || str(u.username),
    avatarUrl: uploadUrl(u.profile_picture),
  }));
  mentionCache.set(key, users);
  return users;
}

/* ─── Composer ─────────────────────────────────────────────────────── */

export interface ComposerHandle {
  focus: () => void;
}

export interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  maxLength: number;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  rows?: number;
  /** Ctrl/Cmd+Enter. */
  onSubmit?: () => void;
  /** Accessible name for the text box. */
  label: string;
  /** Buttons on the right of the toolbar (Post, Cancel…). */
  actions?: ReactNode;
  className?: string;
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  { value, onChange, maxLength, placeholder, disabled, autoFocus, rows = 3, onSubmit, label, actions, className },
  ref,
) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  useImperativeHandle(ref, () => ({ focus: () => ta.current?.focus() }), []);

  const [mention, setMention] = useState<{ start: number; q: string } | null>(null);
  const [results, setResults] = useState<MentionUser[]>([]);
  const [active, setActive] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const selRef = useRef<{ s: number; e: number }>({ s: 0, e: 0 });

  // Look up users once "@" has two or more characters after it (the API's minimum).
  useEffect(() => {
    if (!mention || mention.q.length < 2) {
      setResults([]);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      searchUsers(mention.q)
        .then((u) => {
          if (live) {
            setResults(u);
            setActive(0);
          }
        })
        .catch(() => live && setResults([]));
    }, 140);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [mention]);

  const detectMention = useCallback((text: string, caret: number) => {
    const before = text.slice(0, caret);
    const m = before.match(/(^|[^\w@])@([A-Za-z0-9_.-]{0,30})$/);
    if (m) setMention({ start: caret - m[2]!.length - 1, q: m[2]! });
    else setMention(null);
  }, []);

  const replaceRange = (start: number, end: number, insert: string, selectFrom?: number, selectTo?: number) => {
    const next = (value.slice(0, start) + insert + value.slice(end)).slice(0, maxLength);
    onChange(next);
    requestAnimationFrame(() => {
      const el = ta.current;
      if (!el) return;
      el.focus();
      const a = Math.min(selectFrom ?? start + insert.length, next.length);
      const b = Math.min(selectTo ?? a, next.length);
      el.setSelectionRange(a, b);
    });
  };

  const wrap = (mark: string) => {
    const el = ta.current;
    if (!el || disabled) return;
    const s = el.selectionStart;
    const e = el.selectionEnd;
    const inner = value.slice(s, e) || (mark === '`' ? 'code' : mark === '**' ? 'bold' : 'italic');
    replaceRange(s, e, `${mark}${inner}${mark}`, s + mark.length, s + mark.length + inner.length);
  };

  const insertAtCaret = (text: string) => {
    const { s, e } = selRef.current;
    replaceRange(s, e, text);
  };

  const applyLink = () => {
    const url = linkUrl.trim();
    setLinkOpen(false);
    if (!/^(https?:\/\/|mailto:)\S+$/i.test(url) || url === 'https://') return;
    const { s, e } = selRef.current;
    const text = value.slice(s, e) || 'link';
    replaceRange(s, e, `[${text}](${url})`);
    setLinkUrl('https://');
  };

  const pick = (u: MentionUser) => {
    if (!mention || !ta.current) return;
    const caret = ta.current.selectionStart;
    replaceRange(mention.start, caret, `@${u.username} `);
    setMention(null);
    setResults([]);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (results.length && mention) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((a) => (a + 1) % results.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => (a - 1 + results.length) % results.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(results[active]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMention(null);
        return;
      }
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter' && onSubmit) {
      e.preventDefault();
      onSubmit();
    } else if (mod && (e.key === 'b' || e.key === 'B')) {
      e.preventDefault();
      wrap('**');
    } else if (mod && (e.key === 'i' || e.key === 'I')) {
      e.preventDefault();
      wrap('*');
    } else if (mod && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      rememberSelection();
      setLinkOpen(true);
    }
  };

  const rememberSelection = () => {
    const el = ta.current;
    if (el) selRef.current = { s: el.selectionStart, e: el.selectionEnd };
  };

  const near = value.length > maxLength * 0.9;
  const tool =
    'pressable grid size-8 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink disabled:opacity-40';

  return (
    <div className={clsx('rounded-2xl bg-surface-2 ring-1 ring-line focus-within:ring-2 focus-within:ring-brand-bright', className)}>
      <div className="relative">
        <textarea
          ref={ta}
          value={value}
          rows={rows}
          disabled={disabled}
          autoFocus={autoFocus}
          maxLength={maxLength}
          placeholder={placeholder}
          aria-label={label}
          aria-autocomplete="list"
          aria-controls={results.length ? listId : undefined}
          aria-activedescendant={results.length ? `${listId}-${active}` : undefined}
          onChange={(e) => {
            onChange(e.target.value);
            detectMention(e.target.value, e.target.selectionStart);
          }}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) detectMention(value, e.currentTarget.selectionStart);
          }}
          onClick={(e) => detectMention(value, e.currentTarget.selectionStart)}
          onSelect={rememberSelection}
          onBlur={() => {
            rememberSelection();
            window.setTimeout(() => setMention(null), 150);
          }}
          className="block w-full resize-y rounded-t-2xl bg-transparent px-4 pt-3 pb-2 text-[15px] leading-relaxed text-ink outline-none placeholder:text-ink-3 disabled:opacity-60"
        />
        {mention && (results.length > 0 || mention.q.length < 2) && (
          <div className="absolute left-3 right-3 top-full z-30 mt-1 overflow-hidden rounded-xl bg-surface shadow-[var(--shadow-pop)] ring-1 ring-line-strong">
            {mention.q.length < 2 ? (
              <p className="px-3 py-2.5 text-[13px] text-ink-3">Type a name to mention someone</p>
            ) : (
              <ul id={listId} role="listbox" aria-label="Mention a user">
                {results.map((u, i) => (
                  <li
                    key={u.username}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(u);
                    }}
                    onMouseEnter={() => setActive(i)}
                    className={clsx(
                      'flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm',
                      i === active ? 'bg-surface-2' : '',
                    )}
                  >
                    {u.avatarUrl ? (
                      <img src={u.avatarUrl} alt="" className="size-6 rounded-full object-cover" />
                    ) : (
                      <span className="grid size-6 place-items-center rounded-full bg-surface-3 text-[11px] text-ink-2">
                        {u.username.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="truncate text-ink">{u.displayName}</span>
                    <span className="truncate text-ink-3">@{u.username}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1 border-t border-line px-2 py-1.5">
        <button type="button" className={tool} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => wrap('**')} aria-label="Bold (Ctrl+B)" title="Bold (Ctrl+B)">
          <Bold className="size-4" />
        </button>
        <button type="button" className={tool} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => wrap('*')} aria-label="Italic (Ctrl+I)" title="Italic (Ctrl+I)">
          <Italic className="size-4" />
        </button>
        <button type="button" className={tool} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => wrap('`')} aria-label="Code" title="Code">
          <Code className="size-4" />
        </button>
        <Popover.Root open={linkOpen} onOpenChange={setLinkOpen}>
          <Popover.Trigger
            disabled={disabled}
            onMouseDown={() => rememberSelection()}
            aria-label="Link (Ctrl+K)"
            title="Link (Ctrl+K)"
            className={tool}
          >
            <Link2 className="size-4" />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner sideOffset={8} align="start" className="z-[60]">
              <Popover.Popup className="popup w-[min(300px,calc(100vw-24px))] rounded-2xl bg-surface p-3 shadow-[var(--shadow-pop)] ring-1 ring-line-strong outline-none">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    applyLink();
                  }}
                  className="flex gap-2"
                >
                  <input
                    autoFocus
                    type="url"
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                    aria-label="Link address"
                    className="h-9 min-w-0 flex-1 rounded-lg bg-surface-2 px-3 text-sm text-ink outline-none ring-1 ring-line focus:ring-brand-bright"
                  />
                  <button type="submit" className="pressable h-9 rounded-full bg-ink px-3.5 text-sm font-medium text-bg">
                    Add
                  </button>
                </form>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
        <span onMouseDown={rememberSelection}>
          <EmojiPicker disabled={disabled} onPick={insertAtCaret} />
        </span>
        <span
          className={clsx('ml-1 font-mono text-[11.5px] tabular-nums', near ? 'text-danger' : 'text-ink-3')}
          aria-live="polite"
        >
          {value.length}/{maxLength}
        </span>
        <div className="ml-auto flex items-center gap-2">{actions}</div>
      </div>
    </div>
  );
});
