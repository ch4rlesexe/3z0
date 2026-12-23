/**
 * The rich-text body: Quill 2 with the snow toolbar (headings, marks,
 * colours, lists, quote, code, link, image, clear) plus divider, table and
 * emoji buttons rendered by React into the toolbar.
 *
 * Images (toolbar, drop, paste) upload to /api/posts/content-image and are
 * inserted by URL. Content goes in through `load()` and out through
 * `getDelta()`; the component never re-renders Quill's DOM.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Quill, { type Range as QuillRange } from 'quill';
import 'quill/dist/quill.snow.css';
import './editor.css';
import { Minus, Table2 } from 'lucide-react';
import { toast } from 'sonner';
import DOMPurify from 'dompurify';
import { EmojiPicker } from '../Composer';
import { TableDialog } from './TableDialog';
import {
  CLIPBOARD_MATCHERS,
  DIVIDER,
  TABLE,
  createEditorRegistry,
  emptyTable,
  htmlToTable,
  loadIntoQuill,
  tableToHtml,
  type DeltaLike,
  type TableModel,
} from './quill-setup';

export interface QuillEditorHandle {
  quill: () => Quill | null;
  load: (raw: unknown) => void;
  getDelta: () => DeltaLike;
  /** Clean HTML for the preview. */
  getHtml: () => string;
  focus: () => void;
}

const TOOLBAR = [
  [{ header: [1, 2, 3, false] }],
  ['bold', 'italic', 'underline', 'strike'],
  [{ color: [] }, { background: [] }],
  [{ list: 'ordered' }, { list: 'bullet' }],
  ['blockquote', 'code-block'],
  ['link', 'image'],
  ['clean'],
];

const LABELS: Record<string, string> = {
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strike: 'Strikethrough',
  blockquote: 'Quote',
  'code-block': 'Code block',
  link: 'Link',
  image: 'Insert image',
  clean: 'Clear formatting',
  'list:ordered': 'Numbered list',
  'list:bullet': 'Bulleted list',
};

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

function labelToolbar(container: HTMLElement) {
  container.setAttribute('role', 'toolbar');
  container.setAttribute('aria-label', 'Formatting');
  container.querySelectorAll('button').forEach((b) => {
    const name = Array.from(b.classList)
      .find((c) => c.startsWith('ql-'))
      ?.slice(3);
    if (!name) return;
    const label = LABELS[b.value ? `${name}:${b.value}` : name] ?? LABELS[name];
    if (!label) return;
    b.setAttribute('aria-label', label);
    b.title = label;
  });
  const pickers: [string, string][] = [
    ['.ql-header', 'Text style'],
    ['.ql-color', 'Text colour'],
    ['.ql-background', 'Highlight colour'],
  ];
  for (const [sel, label] of pickers) {
    const el = container.querySelector<HTMLElement>(`.ql-picker${sel} .ql-picker-label`);
    if (el) {
      el.setAttribute('aria-label', label);
      el.title = label;
    }
  }
}

/** The table embed at or just before the cursor, if any. */
function tableNear(quill: Quill, index: number): { index: number; html: string } | null {
  for (const i of [index, index - 1]) {
    if (i < 0) continue;
    const op = quill.getContents(i, 1).ops[0];
    const ins = op?.insert as Record<string, unknown> | undefined;
    if (ins && typeof ins === 'object' && typeof ins.table === 'string') return { index: i, html: ins.table };
  }
  return null;
}

export const QuillEditor = forwardRef<
  QuillEditorHandle,
  {
    placeholder?: string;
    /** Fires on every user edit. */
    onChange?: () => void;
    uploadImage: (file: Blob, name: string) => Promise<string>;
    disabled?: boolean;
    labelledBy?: string;
  }
>(function QuillEditor({ placeholder, onChange, uploadImage, disabled, labelledBy }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const quillRef = useRef<Quill | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const rangeRef = useRef<QuillRange | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const uploadRef = useRef(uploadImage);
  uploadRef.current = uploadImage;
  const [extras, setExtras] = useState<HTMLElement | null>(null);
  const [table, setTable] = useState<{ open: boolean; model: TableModel; index: number | null }>({
    open: false,
    model: emptyTable(),
    index: null,
  });

  const insertImages = useCallback(async (index: number, files: Blob[]) => {
    const quill = quillRef.current;
    if (!quill) return;
    let at = index;
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) {
        toast.error('Use a PNG, JPEG, WebP or GIF image.');
        continue;
      }
      if (file.size > 5 * 1024 * 1024) {
        toast.error('Images must be 5 MB or smaller.');
        continue;
      }
      const id = toast.loading('Uploading image…');
      try {
        const url = await uploadRef.current(file, file instanceof File ? file.name : 'image.png');
        const q = quillRef.current;
        if (!q) return;
        q.insertEmbed(at, 'image', url, 'user');
        at += 1;
        q.setSelection(at, 0, 'user');
        toast.success('Image added', { id });
      } catch (e) {
        toast.error(e instanceof Error && e.message ? e.message : 'Image upload failed. Please try a smaller image.', { id });
      }
    }
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const mount = document.createElement('div');
    el.appendChild(mount);
    const quill = new Quill(mount, {
      theme: 'snow',
      registry: createEditorRegistry(),
      placeholder,
      modules: {
        toolbar: {
          container: TOOLBAR,
          handlers: {
            image: () => {
              rangeRef.current = quill.getSelection(true);
              fileRef.current?.click();
            },
          },
        },
        clipboard: { matchers: CLIPBOARD_MATCHERS },
        history: { delay: 800, maxStack: 200, userOnly: true },
        uploader: {
          mimetypes: IMAGE_TYPES,
          handler: (range: QuillRange, files: File[]) => {
            void insertImages(range.index, files);
          },
        },
      },
    });
    quillRef.current = quill;
    quill.root.setAttribute('spellcheck', 'true');
    quill.root.setAttribute('role', 'textbox');
    quill.root.setAttribute('aria-multiline', 'true');
    if (labelledBy) quill.root.setAttribute('aria-labelledby', labelledBy);
    else quill.root.setAttribute('aria-label', 'Post body');

    const toolbar = (quill.getModule('toolbar') as { container?: HTMLElement } | undefined)?.container;
    if (toolbar) {
      labelToolbar(toolbar);
      const slot = document.createElement('span');
      slot.className = 'ql-formats z-extras';
      toolbar.appendChild(slot);
      setExtras(slot);
    }

    const onText = (_d: unknown, _o: unknown, source: string) => {
      if (source === 'user') onChangeRef.current?.();
    };
    quill.on('text-change', onText);

    // Click a table to edit it (tables are a single non-editable embed).
    const onClick = (e: MouseEvent) => {
      const node = (e.target as Element | null)?.closest?.('.ql-table-embed');
      if (!node || !quill.isEnabled()) return;
      const blot = quill.scroll.find(node);
      if (!blot) return;
      const index = quill.getIndex(blot);
      const near = tableNear(quill, index);
      setTable({ open: true, model: htmlToTable(near?.html ?? ''), index });
    };
    quill.root.addEventListener('click', onClick);

    return () => {
      quill.off('text-change', onText);
      quill.root.removeEventListener('click', onClick);
      quillRef.current = null;
      setExtras(null);
      el.innerHTML = '';
    };
    // Quill is created once; props are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    quillRef.current?.enable(!disabled);
  }, [disabled]);

  useImperativeHandle(
    ref,
    () => ({
      quill: () => quillRef.current,
      load: (raw) => {
        const q = quillRef.current;
        if (q) loadIntoQuill(q, raw);
      },
      getDelta: () => (quillRef.current?.getContents() as unknown as DeltaLike) ?? { ops: [] },
      getHtml: () => {
        const q = quillRef.current;
        if (!q) return '';
        const html = q.getSemanticHTML().replace(/&nbsp;/g, ' ');
        return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
      },
      focus: () => quillRef.current?.focus(),
    }),
    [],
  );

  const insertDivider = () => {
    const q = quillRef.current;
    if (!q) return;
    const range = q.getSelection(true);
    const index = range ? range.index : q.getLength() - 1;
    q.insertEmbed(index, DIVIDER, true, 'user');
    q.setSelection(index + 1, 0, 'user');
  };

  const openTable = () => {
    const q = quillRef.current;
    if (!q) return;
    const range = q.getSelection(true);
    rangeRef.current = range;
    const near = range ? tableNear(q, range.index) : null;
    setTable(near ? { open: true, model: htmlToTable(near.html), index: near.index } : { open: true, model: emptyTable(), index: null });
  };

  const saveTable = (model: TableModel) => {
    const q = quillRef.current;
    setTable((t) => ({ ...t, open: false }));
    if (!q) return;
    const html = tableToHtml(model);
    if (table.index != null) {
      q.deleteText(table.index, 1, 'user');
      q.insertEmbed(table.index, TABLE, html, 'user');
      q.setSelection(table.index + 1, 0, 'user');
    } else {
      const index = rangeRef.current ? rangeRef.current.index : q.getLength() - 1;
      q.insertEmbed(index, TABLE, html, 'user');
      q.setSelection(index + 1, 0, 'user');
    }
  };

  const removeTable = () => {
    const q = quillRef.current;
    setTable((t) => ({ ...t, open: false }));
    if (!q || table.index == null) return;
    q.deleteText(table.index, 1, 'user');
    q.setSelection(table.index, 0, 'user');
  };

  const insertEmoji = (emoji: string) => {
    const q = quillRef.current;
    if (!q) return;
    const range = q.getSelection(true);
    const index = range ? range.index : q.getLength() - 1;
    if (range?.length) q.deleteText(range.index, range.length, 'user');
    q.insertText(index, emoji, 'user');
    q.setSelection(index + emoji.length, 0, 'user');
  };

  return (
    <div className="z-editor">
      <div ref={host} />
      <input
        ref={fileRef}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          const q = quillRef.current;
          if (!file || !q) return;
          const index = rangeRef.current ? rangeRef.current.index : q.getLength() - 1;
          void insertImages(index, [file]);
        }}
      />
      {extras &&
        createPortal(
          <>
            <button type="button" className="z-tool" aria-label="Insert divider" title="Insert divider" onClick={insertDivider} disabled={disabled}>
              <Minus className="size-4" strokeWidth={2.25} />
            </button>
            <button type="button" className="z-tool" aria-label="Insert or edit table" title="Insert or edit table" onClick={openTable} disabled={disabled}>
              <Table2 className="size-4" />
            </button>
            <span className="z-tool-emoji">
              <EmojiPicker onPick={insertEmoji} disabled={disabled} />
            </span>
          </>,
          extras,
        )}
      <TableDialog
        open={table.open}
        initial={table.model}
        editing={table.index != null}
        onClose={() => setTable((t) => ({ ...t, open: false }))}
        onSave={saveTable}
        onRemove={removeTable}
      />
    </div>
  );
});
