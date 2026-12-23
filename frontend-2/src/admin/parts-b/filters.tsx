/**
 * Filter inputs shared by the log pages.
 */
import { useEffect, useState } from 'react';
import { TextField, useDebounced } from '../../ui/kit';

/** A numeric user-id filter that writes to the URL after typing stops. */
export function IdFilter({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const settled = useDebounced(draft.trim(), 400);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (/^\d*$/.test(settled) && settled !== value) onChange(settled);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);
  const bad = draft.trim() !== '' && !/^\d+$/.test(draft.trim());
  return (
    <TextField
      label={label}
      inputMode="numeric"
      placeholder="Any"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      error={bad ? 'Enter a numeric user ID.' : undefined}
      wrapperClassName="w-full sm:w-36"
      className="h-10 text-sm"
    />
  );
}

