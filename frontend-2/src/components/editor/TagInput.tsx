/** Tags as chips. Enter or a comma adds one; Backspace on an empty field removes the last. */
import { useRef, useState, type KeyboardEvent } from 'react';
import clsx from 'clsx';
import { X } from 'lucide-react';
import { fieldClass } from '../../ui/kit';

export function TagInput({
  value,
  onChange,
  disabled,
  id,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  id?: string;
}) {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const add = (raw: string) => {
    const parts = raw
      .split(',')
      .map((t) => t.trim().replace(/^#/, '').slice(0, 50))
      .filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    for (const p of parts) if (!next.some((t) => t.toLowerCase() === p.toLowerCase())) next.push(p);
    onChange(next);
    setDraft('');
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(draft);
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div>
      <div className={clsx(fieldClass, 'flex min-h-11 flex-wrap items-center gap-1.5 py-1.5', disabled && 'opacity-60')} onClick={() => inputRef.current?.focus()}>
        {value.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-surface-3 py-0.5 pl-2.5 pr-1 font-mono text-[12px] text-ink-2">
            #{t}
            <button
              type="button"
              disabled={disabled}
              aria-label={`Remove tag ${t}`}
              onClick={(e) => {
                e.stopPropagation();
                onChange(value.filter((x) => x !== t));
              }}
              className="grid size-5 place-items-center rounded-full hover:bg-surface-2 hover:text-ink"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          id={id}
          value={draft}
          disabled={disabled}
          maxLength={200}
          onChange={(e) => {
            const v = e.target.value;
            if (v.includes(',')) add(v);
            else setDraft(v);
          }}
          onKeyDown={onKey}
          onBlur={() => draft.trim() && add(draft)}
          placeholder={value.length ? '' : 'security, research'}
          className="h-8 min-w-[7rem] flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
        />
      </div>
      <p className="mt-1.5 text-[12.5px] text-ink-3">Press Enter or type a comma after each tag.</p>
    </div>
  );
}
