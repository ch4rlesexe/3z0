/** Cover image: pick, preview, replace or remove. Uploaded with the post on save. */
import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../ui/kit';
import { uploadUrl } from '../../lib/api';
import { IMAGE_MAX_BYTES } from '../../lib/api-editor';

/** `existing`: the stored URL; `file`: a new pick; `removed`: clear on save. */
export type CoverState = { kind: 'none' } | { kind: 'existing'; url: string } | { kind: 'file'; file: File } | { kind: 'removed'; url: string };

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

export function FeaturedImageField({
  value,
  original,
  onChange,
  disabled,
}: {
  value: CoverState;
  /** The cover stored on the server, to go back to. */
  original: string | null;
  onChange: (next: CoverState) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    if (value.kind !== 'file') {
      setBlobUrl(null);
      return;
    }
    const u = URL.createObjectURL(value.file);
    setBlobUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [value]);

  const src = value.kind === 'file' ? blobUrl : value.kind === 'existing' ? (uploadUrl(value.url) ?? value.url) : null;

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!TYPES.includes(file.type)) {
      toast.error('Use a JPG, PNG, GIF or WebP image.');
      return;
    }
    if (file.size > IMAGE_MAX_BYTES) {
      toast.error('The cover image must be 5 MB or smaller.');
      return;
    }
    onChange({ kind: 'file', file });
  };

  return (
    <div>
      {src ? (
        <div className="overflow-hidden rounded-xl ring-1 ring-line">
          <img src={src} alt="Cover preview" className="aspect-[16/9] w-full bg-surface-2 object-cover" />
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pick(e.dataTransfer.files?.[0]);
          }}
          className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-2 rounded-xl bg-surface-2 text-[13px] text-ink-3 border border-dashed border-line-strong transition-colors hover:text-ink disabled:opacity-60"
        >
          <ImagePlus className="size-5" />
          {value.kind === 'removed' ? 'Cover will be removed on save' : 'Add a cover image'}
        </button>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={disabled} icon={<Upload className="size-3.5" />} onClick={() => inputRef.current?.click()}>
          {src ? 'Replace' : 'Upload'}
        </Button>
        {value.kind === 'existing' && (
          <Button size="sm" variant="ghost" disabled={disabled} icon={<Trash2 className="size-3.5" />} onClick={() => onChange({ kind: 'removed', url: value.url })}>
            Remove
          </Button>
        )}
        {value.kind === 'file' && (
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange(original ? { kind: 'existing', url: original } : { kind: 'none' })}>
            Discard new image
          </Button>
        )}
        {value.kind === 'removed' && (
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ kind: 'existing', url: value.url })}>
            Keep current image
          </Button>
        )}
      </div>
      <p className="mt-2 text-[12.5px] text-ink-3">JPG, PNG, GIF or WebP, up to 5 MB.</p>
      <input
        ref={inputRef}
        type="file"
        accept={TYPES.join(',')}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
