/**
 * Keeps unsaved post text in this browser while someone writes, so a crash, a
 * closed tab or an expired session costs nothing. It is separate from saving:
 * the server and the live post only change when the writer saves.
 *
 * One backup per person and post. It is written shortly after each edit, restored
 * when the post is opened again, and removed once the text is saved or discarded.
 * A newly picked cover image is a file and is not kept.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RestorableContent } from './api-editor';
import { useStore } from './store';

const PREFIX = 'z0_draft:';
const WRITE_AFTER_MS = 800;
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;

interface Backup {
  savedAt: number;
  /** Fingerprint of the saved version these edits started from. */
  base: string;
  content: RestorableContent;
}

/** Tells two versions of a post apart; not for security. */
function fingerprint(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${text.length}:${h.toString(36)}`;
}

function readBackup(key: string): Backup | null {
  try {
    const b = JSON.parse(localStorage.getItem(key) ?? 'null') as Backup | null;
    return b?.content && Number.isFinite(b.savedAt) && Date.now() - b.savedAt < KEEP_MS ? b : null;
  } catch {
    return null;
  }
}

function writeBackup(key: string, backup: Backup): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(backup));
    return true;
  } catch {
    return false; // storage blocked or full
  }
}

function removeBackup(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* storage blocked */
  }
}

function dropOldBackups() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX) && !readBackup(key)) localStorage.removeItem(key);
    }
  } catch {
    /* storage blocked */
  }
}

export interface DraftBackup {
  /** Set when opening the post brought unsaved text back. */
  restored: { savedAt: number; /** The saved post has changed since. */ conflict: boolean } | null;
  /** When the current edits were last kept, 0 when they could not be, null when there are none. */
  keptAt: number | null;
  /** The editor now shows the saved version of `postId` ('' for a new post). Restores a backup if there is one. */
  begin: (postId: string) => void;
  /** Something was edited. */
  touch: () => void;
  /** The text on screen is now saved as `postId`. */
  saved: (postId: string) => void;
  /** Go back to the saved version. */
  discard: () => void;
  /** Drop the backup without touching the editor. */
  forget: () => void;
  /** Keep the current edits now, before the editor shows something else. */
  keep: () => void;
  isDirty: () => boolean;
}

export function useDraftBackup({
  scope,
  read,
  apply,
}: {
  /** Which editor this is; each keeps its own backups. */
  scope: 'write' | 'staff';
  /** The text on screen, or null while there is no editor. */
  read: () => RestorableContent | null;
  apply: (content: RestorableContent) => void;
}): DraftBackup {
  const latest = useRef({ read, apply });
  latest.current = { read, apply };
  const key = useRef<string | null>(null);
  const base = useRef<{ text: string; content: RestorableContent } | null>(null);
  /** Fingerprint of the version the edits started from; older than `base` after a conflict. */
  const origin = useRef('');
  const written = useRef('');
  const failed = useRef(false);
  const timer = useRef(0);
  const [restored, setRestored] = useState<DraftBackup['restored']>(null);
  const [keptAt, setKeptAt] = useState<number | null>(null);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    const content = key.current && base.current ? latest.current.read() : null;
    if (!content || !key.current || !base.current) return;
    const text = JSON.stringify(content);
    if (text === base.current.text) {
      removeBackup(key.current);
      written.current = '';
      failed.current = false;
      setKeptAt(null);
      return;
    }
    if (text === written.current) return;
    const savedAt = Date.now();
    failed.current = !writeBackup(key.current, { savedAt, base: origin.current, content });
    written.current = failed.current ? '' : text;
    setKeptAt(failed.current ? 0 : savedAt);
  }, []);

  const flushPending = useCallback(() => {
    if (timer.current) flush();
  }, [flush]);

  const touch = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, WRITE_AFTER_MS);
  }, [flush]);

  const forget = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    if (key.current) removeBackup(key.current);
    if (base.current) origin.current = fingerprint(base.current.text);
    written.current = '';
    failed.current = false;
    setRestored(null);
    setKeptAt(null);
  }, []);

  /** Takes what is on screen as the saved version of `postId`. */
  const rebase = useCallback(
    (postId: string) => {
      window.clearTimeout(timer.current);
      timer.current = 0;
      const owner = useStore.getState().me?.userId;
      const content = latest.current.read();
      key.current = owner ? `${PREFIX}${owner}:${scope}:${postId || 'new'}` : null;
      base.current = content && { text: JSON.stringify(content), content };
    },
    [scope],
  );

  const begin = useCallback(
    (postId: string) => {
      rebase(postId);
      const backup = key.current && base.current ? readBackup(key.current) : null;
      if (!backup || !base.current || JSON.stringify(backup.content) === base.current.text) {
        forget();
        return;
      }
      origin.current = backup.base;
      written.current = JSON.stringify(backup.content);
      failed.current = false;
      latest.current.apply(backup.content);
      setRestored({ savedAt: backup.savedAt, conflict: backup.base !== fingerprint(base.current.text) });
      setKeptAt(backup.savedAt);
    },
    [rebase, forget],
  );

  const saved = useCallback(
    (postId: string) => {
      forget(); // under the old key: a new post has just got its id
      rebase(postId);
      forget();
    },
    [rebase, forget],
  );

  const discard = useCallback(() => {
    if (base.current) latest.current.apply(base.current.content);
    forget();
  }, [forget]);

  const isDirty = useCallback(() => {
    const content = base.current && latest.current.read();
    return !!content && JSON.stringify(content) !== base.current?.text;
  }, []);

  useEffect(dropOldBackups, []);

  // Don't wait for the timer when the page or the editor is about to go away.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushPending();
    };
    // Only stop someone from leaving when their text really would be lost.
    const onLeave = (e: BeforeUnloadEvent) => {
      flushPending();
      if (failed.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    window.addEventListener('pagehide', flushPending);
    document.addEventListener('visibilitychange', onHide);
    // Runs before React removes the editor of someone who was just signed out.
    const unsubscribe = useStore.subscribe((s, prev) => {
      if (prev.me && !s.me) flushPending();
    });
    return () => {
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('pagehide', flushPending);
      document.removeEventListener('visibilitychange', onHide);
      unsubscribe();
    };
  }, [flushPending]);
  // A layout effect: at this point the editor inside the page still exists.
  useLayoutEffect(() => flushPending, [flushPending]);

  return { restored, keptAt, begin, touch, saved, discard, forget, keep: flushPending, isDirty };
}
