/**
 * Admin terminal: slash commands executed server-side
 * (POST /api/admin/terminal/execute). Every command is permission-checked
 * again on the server (lib/admin-terminal-rbac.js); this page is gated
 * on admin.terminal, like the sidebar. The quick reference mirrors the
 * /help output in lib/admin-terminal-commands.js.
 */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import clsx from 'clsx';
import { ShieldAlert, TerminalSquare, Trash2 } from 'lucide-react';
import { adminSend } from '../api';
import { useAdmin } from '../AdminApp';
import { Button, EmptyState, PageHeader } from '../../ui/kit';
import { errorText, txt, type Raw } from '../parts-b/shared';

const CHEATSHEET: { title: string; commands: string[] }[] = [
  {
    title: 'User moderation',
    commands: [
      '/warn <user> <reason>',
      '/ban <user> [reason]',
      '/tempban <user> <hours> <reason>',
      '/unban <user> [reason]',
      '/clearwarnings <user>',
      '/hidecontent <user>',
      '/resetpassword <user>',
      '/userdelete <user>',
    ],
  },
  { title: 'User info', commands: ['/userinfo <user>', '/find <query>', '/exportusers'] },
  {
    title: 'Roles & permissions',
    commands: ['/addrole <user> <role>', '/removerole <user> <role>', '/listroles', '/listuserroles <user>'],
  },
  {
    title: 'Content & contact',
    commands: [
      '/postpublish <postId>',
      '/postunpublish <postId>',
      '/commentapprove <commentId>',
      '/commenthide <commentId>',
      '/contactassign <reqId> [staffId]',
      '/contactreply <reqId> <msg>',
      '/contactclose <reqId>',
      '/listcontactstaff',
      '/announce <message>',
    ],
  },
  {
    title: 'Settings & system',
    commands: [
      '/settingsget <key>',
      '/settingsset <key> <value>',
      '/maintenance on|off',
      '/iplockdown on|off',
      '/dbstats',
      '/recentlogins',
      '/purgeanalytics <days>',
      '/whoami',
      '/stats',
      '/help',
    ],
  },
];

type LineKind = 'system' | 'input' | 'success' | 'error';
interface Line {
  id: number;
  kind: LineKind;
  text: string;
}

const KIND_CLASS: Record<LineKind, string> = {
  system: 'text-ink-3',
  input: 'text-ink',
  success: 'text-[#7ee2b5]',
  error: 'text-[#ff8f93]',
};

const WELCOME: Line[] = [
  { id: 0, kind: 'system', text: 'Welcome to the 3Z0 admin command terminal.' },
  { id: 1, kind: 'system', text: 'Type /help to see all available commands.' },
];

export default function TerminalPage() {
  const { can } = useAdmin();
  if (!can('admin.terminal')) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="System" title="Terminal" />
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <EmptyState icon={<ShieldAlert className="size-5" />} title="You can’t open the terminal">
            Running terminal commands needs the admin.terminal permission.
          </EmptyState>
        </div>
      </div>
    );
  }
  return <TerminalConsole />;
}

function TerminalConsole() {
  const [lines, setLines] = useState<Line[]>(WELCOME);
  const [value, setValue] = useState('');
  const [running, setRunning] = useState(false);
  const nextId = useRef(2);
  const history = useRef<string[]>([]);
  const historyIndex = useRef(-1);
  const outputRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = outputRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const push = (kind: LineKind, text: string) =>
    setLines((prev) => [...prev, { id: nextId.current++, kind, text }]);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    const raw = value.trim();
    if (!raw || running) return;
    push('input', `$ ${raw}`);
    history.current.push(raw);
    historyIndex.current = history.current.length;
    setValue('');
    setRunning(true);
    try {
      const data = await adminSend<Raw>('POST', '/api/admin/terminal/execute', { command: raw });
      const message = txt(data.message) || 'No response message.';
      const kind: LineKind = data.success ? 'success' : 'error';
      for (const line of message.split('\n')) {
        if (line.trim()) push(kind, line);
      }
    } catch (err) {
      push('error', errorText(err, 'Failed to execute command. Please try again.'));
    } finally {
      setRunning(false);
      inputRef.current?.focus();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const hist = history.current;
    if (!hist.length) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (historyIndex.current > 0) historyIndex.current -= 1;
      setValue(hist[historyIndex.current] ?? '');
      requestAnimationFrame(() => inputRef.current?.setSelectionRange(value.length, value.length));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex.current < hist.length - 1) {
        historyIndex.current += 1;
        setValue(hist[historyIndex.current] ?? '');
      } else {
        historyIndex.current = hist.length;
        setValue('');
      }
    }
  };

  const fill = (command: string) => {
    // Only the command word is complete; leave the arguments to type.
    setValue(command.split(' ')[0] + (command.includes(' ') ? ' ' : ''));
    inputRef.current?.focus();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="System"
        title="Terminal"
        description="Slash commands run on the server. Each command checks its own permission, and destructive ones are logged as staff actions."
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section className="overflow-hidden rounded-2xl bg-surface ring-1 ring-line" aria-label="Terminal">
          <div className="flex items-center gap-3 border-b border-line px-4 py-3">
            <span className="flex gap-1.5" aria-hidden="true">
              <span className="size-2.5 rounded-full bg-[#ff8f93]" />
              <span className="size-2.5 rounded-full bg-[#f8cd7c]" />
              <span className="size-2.5 rounded-full bg-[#7ee2b5]" />
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">3Z0 Admin Command Terminal</span>
            <span className="flex items-center gap-1.5 text-[12px] text-ink-3">
              <span className="size-2 rounded-full bg-[#3ccf91]" aria-hidden="true" /> Connected
            </span>
            <Button
              size="sm"
              variant="ghost"
              icon={<Trash2 className="size-4" />}
              onClick={() => setLines(WELCOME)}
              aria-label="Clear the terminal output"
            >
              Clear
            </Button>
          </div>

          <div
            ref={outputRef}
            onClick={() => inputRef.current?.focus()}
            className="h-[420px] overflow-y-auto bg-bg/60 px-4 py-3 font-mono text-[13px] leading-relaxed"
            aria-live="polite"
            aria-label="Command output"
          >
            {lines.map((l) => (
              <div key={l.id} className={clsx('whitespace-pre-wrap break-words', KIND_CLASS[l.kind])}>
                {l.text}
              </div>
            ))}
            {running && <div className="text-ink-3">Running…</div>}
          </div>

          <form onSubmit={run} className="border-t border-line p-3">
            <div className="flex items-center gap-2">
              <span className="pl-1 font-mono text-sm text-signal" aria-hidden="true">
                $
              </span>
              <label className="sr-only" htmlFor="terminal-input">
                Terminal command
              </label>
              <input
                ref={inputRef}
                id="terminal-input"
                type="text"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="/warn user Spamming links in comments"
                autoComplete="off"
                spellCheck={false}
                disabled={running}
                className="h-10 min-w-0 flex-1 bg-transparent font-mono text-sm text-ink outline-none placeholder:text-ink-3 disabled:opacity-60"
              />
              <Button type="submit" variant="brand" busy={running} disabled={!value.trim()}>
                Run
              </Button>
            </div>
            <p className="mt-1.5 pl-6 text-[12px] text-ink-3">Up and down arrows walk your command history.</p>
          </form>
        </section>

        <aside className="rounded-2xl bg-surface p-5 ring-1 ring-line">
          <h2 className="flex items-center gap-2 text-[15px] font-medium text-ink">
            <TerminalSquare className="size-4 text-ink-3" /> Quick command reference
          </h2>
          <div className="mt-4 space-y-5">
            {CHEATSHEET.map((section) => (
              <div key={section.title}>
                <h3 className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">{section.title}</h3>
                <ul className="mt-2 space-y-1">
                  {section.commands.map((c) => (
                    <li key={c}>
                      <button
                        type="button"
                        onClick={() => fill(c)}
                        title="Put this command in the terminal input"
                        className="pressable max-w-full truncate rounded-md px-1.5 py-0.5 text-left font-mono text-[12.5px] text-ink-2 hover:bg-surface-2 hover:text-ink"
                      >
                        {c}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-5 text-[12.5px] leading-relaxed text-ink-3">Run /help in the terminal for the full list.</p>
        </aside>
      </div>
    </div>
  );
}
