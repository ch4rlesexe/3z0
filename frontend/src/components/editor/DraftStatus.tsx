/** What the draft backup (lib/draft-backup.ts) did, in words. */
import type { DraftBackup } from '../../lib/draft-backup';
import { Button, Notice } from '../../ui/kit';

const clock = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' });
const dayAndClock = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function when(t: number): string {
  return new Date(t).toDateString() === new Date().toDateString() ? clock.format(t) : dayAndClock.format(t);
}

/** Shown above the editor after unsaved text came back. */
export function DraftRestoredNotice({ draft, isNew, disabled }: { draft: DraftBackup; isNew: boolean; disabled?: boolean }) {
  if (!draft.restored) return null;
  return (
    <Notice tone={draft.restored.conflict ? 'warning' : 'brand'}>
      <div className="flex flex-wrap items-center justify-between gap-3" role="status">
        <span className="min-w-0 flex-1">
          Your unsaved text from {when(draft.restored.savedAt)} is back.
          {draft.restored.conflict && ' This post was changed since then, and saving will replace that version.'}
        </span>
        <Button size="sm" disabled={disabled} onClick={draft.discard}>
          {isNew ? 'Start fresh' : 'Go back to the saved version'}
        </Button>
      </div>
    </Notice>
  );
}

/** A quiet line next to the save buttons. */
export function DraftKeptLine({ draft }: { draft: DraftBackup }) {
  if (draft.keptAt == null) return null;
  return (
    <span className="text-[12.5px] text-ink-3">
      {draft.keptAt ? `Not saved yet. Kept in this browser at ${when(draft.keptAt)}.` : 'Not saved yet, and this browser can’t keep a copy. Save often.'}
    </span>
  );
}
