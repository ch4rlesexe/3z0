/** The ⌘K menu. Its own chunk: loaded the first time it is opened. */
import { useMemo, useState } from 'react';
import { Command } from 'cmdk';
import { toast } from 'sonner';
import { CornerDownLeft, FileText, Home, Link2, FlaskConical, Info, Mail, PenLine, Search } from 'lucide-react';
import { paths, useRouter } from '../lib/router';
import { deskOf, fileOf } from '../lib/files';
import { facetsOf } from '../lib/archive';
import { useStore } from '../lib/store';
import { goWrite, useCanWrite, writingLabel } from '../lib/writing';
import { SITE_NAME } from '../lib/site';
import type { Post } from '../lib/types';
import { pluralize } from '../lib/format';
import { Avatar } from './Art';
import { Kbd } from './controls';

export function CommandDialog({ posts }: { posts: Post[] }) {
  const open = useStore((s) => s.commandOpen);
  const setOpen = useStore((s) => s.setCommandOpen);
  const canWrite = useCanWrite();
  const { navigate } = useRouter();
  const [query, setQuery] = useState('');

  const writers = useMemo(() => {
    const seen = new Map<string, Post['author']>();
    for (const p of posts) seen.set(p.author.username, p.author);
    return [...seen.values()];
  }, [posts]);

  // Desks, each a shortcut into the archive already filtered to it.
  const desks = useMemo(() => facetsOf(posts).desks, [posts]);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  const item =
    'flex cursor-default items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink-2 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-3';

  return (
    <Command.Dialog
      open={open}
      onOpenChange={setOpen}
      label={`Search ${SITE_NAME}`}
      loop
      overlayClassName="fixed inset-0 z-50 bg-black/55"
      contentClassName="fixed left-1/2 top-[12vh] z-50 w-[min(640px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-2xl bg-surface shadow-[var(--shadow-pop)] outline-none"
    >
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-4 text-ink-3" />
        <Command.Input
          placeholder="Search files, writers, actions…"
          value={query}
          onValueChange={setQuery}
          className="h-14 w-full bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-3"
        />
        <Kbd>Esc</Kbd>
      </div>
      <Command.List className="thin-scroll max-h-[min(460px,60dvh)] overflow-y-auto p-2">
        <Command.Empty className="px-3 py-10 text-center text-sm text-ink-3">No file, writer or action matches that.</Command.Empty>
        <Command.Group heading="Files">
          {posts.map((p) => (
            <Command.Item
              key={p.slug}
              value={`${p.title} ${p.category} ${p.author.displayName} ${p.tags.join(' ')} ${fileOf(p).id}`}
              onSelect={() => run(() => navigate(paths.post(p.slug)))}
              className={item}
            >
              <FileText />
              <span className="min-w-0 flex-1 truncate text-ink">{p.title}</span>
              <span className="hidden shrink-0 font-mono text-[11px] uppercase tracking-wide text-ink-3 sm:inline">
                {fileOf(p).id}
              </span>
            </Command.Item>
          ))}
        </Command.Group>
        <Command.Group heading="Writers">
          {writers.map((u) => (
            <Command.Item
              key={u.username}
              value={`writer ${u.displayName} ${u.username}`}
              onSelect={() => run(() => navigate(paths.profile(u.username)))}
              className={item}
            >
              <Avatar user={u} size={20} />
              <span className="text-ink">{u.displayName}</span>
              <span className="font-mono text-xs text-ink-3">@{u.username}</span>
            </Command.Item>
          ))}
        </Command.Group>
        <Command.Group heading="Desks">
          {desks.map((d) => (
            <Command.Item
              key={d.name}
              value={`desk ${d.name} ${deskOf(d.name).code} browse filter`}
              onSelect={() => run(() => navigate(paths.articles({ category: d.name })))}
              className={item}
            >
              <span className="w-7 shrink-0 font-mono text-[10.5px] tracking-[0.1em] text-signal">{deskOf(d.name).code}</span>
              <span className="text-ink">{d.name}</span>
              <span className="ml-auto font-mono text-xs text-ink-3">
                {d.count} {pluralize(d.count, 'article')}
              </span>
            </Command.Item>
          ))}
        </Command.Group>
        <Command.Group heading="Actions">
          <Command.Item
            value="write post contribute apply author"
            onSelect={() => run(() => goWrite(canWrite, navigate))}
            className={item}
          >
            <PenLine /> {writingLabel(canWrite)}
          </Command.Item>
          <Command.Item value="all articles blog archive index files browse filter" onSelect={() => run(() => navigate(paths.articles()))} className={item}>
            <FileText /> Blog
          </Command.Item>
          <Command.Item value="about 3z0 disclosure policy" onSelect={() => run(() => navigate(paths.about()))} className={item}>
            <Info /> About
          </Command.Item>
          <Command.Item value="contact message write contribute" onSelect={() => run(() => navigate(paths.contact()))} className={item}>
            <Mail /> Contact
          </Command.Item>
          <Command.Item value="research method lab" onSelect={() => run(() => navigate(paths.section('research')))} className={item}>
            <FlaskConical /> Research
          </Command.Item>
          <Command.Item value="home start top" onSelect={() => run(() => navigate(paths.home()))} className={item}>
            <Home /> Back to the start
          </Command.Item>
          <Command.Item
            value="copy link share url"
            onSelect={() =>
              run(() => {
                navigator.clipboard?.writeText(window.location.href).then(
                  () => toast.success('Link copied'),
                  () => toast.error('Could not copy the link'),
                );
              })
            }
            className={item}
          >
            <Link2 /> Copy link to this page
          </Command.Item>
        </Command.Group>
      </Command.List>
      <div className="flex items-center gap-4 border-t border-line px-4 py-2.5 text-xs text-ink-3">
        <span className="items-center gap-1.5 max-sm:hidden sm:inline-flex">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> navigate
        </span>
        <span className="items-center gap-1.5 max-sm:hidden sm:inline-flex">
          <Kbd>
            <CornerDownLeft className="inline size-3" />
          </Kbd>{' '}
          open
        </span>
        <button
          type="button"
          onClick={() => run(() => navigate(paths.search(query.trim() || undefined)))}
          className="inline-flex items-center gap-1.5 transition-colors duration-150 hover:text-ink"
        >
          See all results
          <CornerDownLeft className="size-3.5" aria-hidden="true" />
        </button>
        <span className="ml-auto items-center gap-1.5 max-sm:hidden sm:inline-flex">
          <Kbd>/</Kbd> anywhere
        </span>
      </div>
    </Command.Dialog>
  );
}
