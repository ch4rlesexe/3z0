/**
 * Posts: every post on the site, in any status.
 *
 * The list is GET /api/admin/posts (search, status and category filters,
 * newest first). Creating and editing save through POST /api/posts and
 * PUT /api/posts/:id like the old panel; the editor is the same Quill
 * setup as the contributor one, with grammar check, co-authors and
 * revisions. Card actions use PATCH /api/admin/posts/:id/featured,
 * PATCH /api/admin/posts/:id/lock-comments, PATCH /api/posts/:id/disable
 * and DELETE /api/posts/:id. Imports go to POST /api/posts/import-pdf and
 * the export is GET /api/admin/export/posts.
 *
 * Opens on a post when linked with ?edit=<id> (categories, user history)
 * or …/posts/edit/<id> (the public post's Manage box).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import DOMPurify from 'dompurify';
import clsx from 'clsx';
import { Ban, Check, Code2, Download, Eye, FileText, Heart, Lock, LockOpen, MessageSquare, Pencil, Plus, Star, Trash2, Upload } from 'lucide-react';
import { adminGet, downloadFile, pageInfo, qs } from '../api';
import { useAdmin } from '../AdminApp';
import { paths } from '../../lib/router';
import { uploadUrl } from '../../lib/api';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  LoadingBlock,
  Modal,
  Notice,
  PageHeader,
  SearchInput,
  Select,
  Spinner,
  TextArea,
  TextField,
  formatDate,
  statusTone,
  useAsync,
  useConfirm,
} from '../../ui/kit';
import { decode, errMsg, FilterField, FilterSelect, ListFooter, useQueryState } from '../parts-a/util';
import {
  deletePost,
  getCoauthors,
  getEditorCategories,
  getPotentialCoauthors,
  getRevision,
  getRevisions,
  grammarCheck,
  importPdf,
  inviteCoauthor,
  isPdf,
  loadStaffPost,
  PDF_MAX_BYTES,
  removeCoauthor,
  saveStaffPost,
  setCommentsLocked as setCommentsLockedApi,
  setDisabled,
  setFeatured,
  toAdminPost,
  uploadContentImage,
  type AdminPost,
  type Coauthor,
  type EditorPost,
  type GrammarMatch,
  type GrammarResult,
  type PostStatus,
  type RestorableContent,
  type RevisionDetail,
  type RevisionSummary,
} from '../../lib/api-editor';
import { DraftKeptLine, DraftRestoredNotice } from '../../components/editor/DraftStatus';
import { QuillEditor, type QuillEditorHandle } from '../../components/editor/QuillEditor';
import { useDraftBackup } from '../../lib/draft-backup';
import { CategoryPicker } from '../../components/editor/CategoryPicker';
import { TagInput } from '../../components/editor/TagInput';
import { FeaturedImageField, type CoverState } from '../../components/editor/FeaturedImageField';
import { RevisionChanges, RevisionSnapshot } from '../../components/editor/RevisionChanges';
import { deltaHasContent, editorText, textOffsetToIndex } from '../../components/editor/quill-setup';

const STATUS_FILTERS = [
  { value: '', label: 'Any status' },
  { value: 'draft', label: 'Draft' },
  { value: 'published', label: 'Published' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'archived', label: 'Archived' },
];
const STATUS_OPTIONS = STATUS_FILTERS.slice(1);

/** Only what was taken down can be put back; a draft that never was is published from the editor. */
const canEnable = (p: AdminPost) => p.staffDisabled || p.status === 'archived';

interface PostsResponse {
  posts: AdminPost[];
  pagination?: Record<string, unknown>;
}

export default function PostsPage() {
  const { can, rest } = useAdmin();
  const confirm = useConfirm();
  const q = useQueryState();
  const search = q.get('search');
  const status = q.get('status');
  const category = q.get('category');
  const page = q.getInt('page', 1);
  const limit = q.getInt('limit', 10, [10, 20, 50, 100]);
  const editParam = q.get('edit');

  const canView = can('posts.view');
  const canCreate = can('posts.create');
  const canEdit = can('posts.edit');
  const canDelete = can('posts.delete');
  const canPublish = can('posts.publish');

  const categories = useAsync(async () => (await adminGet<{ categories?: { name: string }[] }>('/api/admin/categories')).categories ?? [], []);
  const list = useAsync(async (): Promise<PostsResponse> => {
    const d = await adminGet<{ posts?: Record<string, unknown>[]; pagination?: Record<string, unknown> }>(
      `/api/admin/posts${qs({ page, limit, search, status, category })}`,
    );
    return { posts: (d.posts ?? []).map(toAdminPost), pagination: d.pagination };
  }, [page, limit, search, status, category]);
  const rows = list.data?.posts ?? [];
  const info = pageInfo(list.data?.pagination, 'totalPosts');

  const [busy, setBusy] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const pdfInput = useRef<HTMLInputElement>(null);

  // Editor open state: from ?edit=, from …/posts/edit/<id>, or the buttons here.
  const [editor, setEditor] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  const restEditId = rest[0] === 'edit' && /^\d+$/.test(rest[1] ?? '') ? rest[1]! : null;
  useEffect(() => {
    const id = restEditId ?? (editParam && /^\d+$/.test(editParam) ? editParam : null);
    if (id) setEditor({ open: true, id });
  }, [restEditId, editParam]);
  const closeEditor = () => {
    setEditor((e) => ({ ...e, open: false }));
    if (editParam) q.set({ edit: null });
  };

  const filter = (patch: Record<string, string>) => q.set({ ...patch, page: null });
  const patchRow = (id: string, patch: Partial<AdminPost>) =>
    list.setData((prev) => (prev ? { ...prev, posts: prev.posts.map((p) => (p.id === id ? { ...p, ...patch } : p)) } : { posts: [] }));

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadFile('/api/admin/export/posts', 'posts-export.csv');
      toast.success('Export downloaded.');
    } catch (e) {
      toast.error(errMsg(e, 'Export failed.'));
    } finally {
      setExporting(false);
    }
  };

  const onPdfPicked = async (file: File | undefined) => {
    if (!file) return;
    if (!isPdf(file)) {
      toast.error('Please choose a PDF file.');
      return;
    }
    if (file.size > PDF_MAX_BYTES) {
      toast.error('PDF must be 15MB or smaller.');
      return;
    }
    setImporting(true);
    try {
      const r = await importPdf(file, category ? [category] : undefined);
      toast.success(`Imported as draft${r.imageCount ? ` with ${r.imageCount} image${r.imageCount === 1 ? '' : 's'}` : ''}. Review spacing and images before publishing.`);
      list.reload();
      if (r.postId) setEditor({ open: true, id: r.postId });
    } catch (e) {
      toast.error(errMsg(e, 'PDF import failed'));
    } finally {
      setImporting(false);
    }
  };

  const toggleLock = async (p: AdminPost) => {
    const locked = !p.commentsLocked;
    const r = await confirm({
      title: locked ? 'Lock comments on this post?' : 'Unlock comments on this post?',
      body: locked ? 'Nobody can comment or reply until it’s unlocked.' : 'People can comment and reply again.',
      confirmLabel: locked ? 'Lock comments' : 'Unlock comments',
      tone: locked ? 'danger' : 'primary',
    });
    if (!r.ok) return;
    setBusy(`lock${p.id}`);
    try {
      const now = await setCommentsLockedApi(p.id, locked, true);
      toast.success(now ? 'Comments locked.' : 'Comments unlocked.');
      patchRow(p.id, { commentsLocked: now });
    } catch (e) {
      toast.error(errMsg(e, 'Could not change the comment lock.'));
    } finally {
      setBusy(null);
    }
  };

  const toggleFeatured = async (p: AdminPost) => {
    setBusy(`feat${p.id}`);
    try {
      const now = await setFeatured(p.id, !p.featured);
      toast.success(now ? 'Post marked as featured.' : 'Post removed from featured.');
      patchRow(p.id, { featured: now });
    } catch (e) {
      toast.error(errMsg(e, 'Failed to update featured state.'));
    } finally {
      setBusy(null);
    }
  };

  const toggleDisabled = async (p: AdminPost) => {
    const disabling = !canEnable(p);
    setBusy(`dis${p.id}`);
    try {
      const status = await setDisabled(p.id, disabling);
      toast.success(
        disabling ? 'Post disabled.' : status === 'published' ? 'Post enabled. It’s public again.' : `Post enabled. It’s ${status} again, not public.`,
      );
      patchRow(p.id, { status, staffDisabled: disabling });
    } catch (e) {
      toast.error(errMsg(e, 'Failed to change the post.'));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (p: AdminPost) => {
    const r = await confirm({
      title: 'Delete this post?',
      body: `“${decode(p.title)}” will be deleted for good. This action cannot be undone.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!r.ok) return;
    setBusy(`del${p.id}`);
    try {
      await deletePost(p.id);
      toast.success('Post deleted successfully.');
      list.reload();
    } catch (e) {
      toast.error(errMsg(e, 'Failed to delete post.'));
    } finally {
      setBusy(null);
    }
  };

  const anyFilter = !!(search || status || category);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Content"
        title="Posts"
        description="Manage posts in every status."
        actions={
          <>
            {canView && (
              <Button icon={<Download className="size-4" />} busy={exporting} onClick={exportCsv}>
                Export CSV
              </Button>
            )}
            {canCreate && (
              <>
                <Button icon={<Upload className="size-4" />} busy={importing} onClick={() => pdfInput.current?.click()} title="Import editable text and images from a PDF">
                  Import PDF
                </Button>
                <input
                  ref={pdfInput}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={(e) => {
                    void onPdfPicked(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </>
            )}
            {canCreate && (
              <Button variant="brand" icon={<Plus className="size-4" />} onClick={() => setEditor({ open: true, id: null })}>
                New post
              </Button>
            )}
          </>
        }
      />
      <p className="-mt-3 text-[13px] text-ink-3">PDF import takes editable text and embedded images. Always skim the draft for spacing before you publish.</p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <FilterField label="Search">
          <SearchInput value={search} onChange={(v) => filter({ search: v.trim() })} debounceMs={400} placeholder="Search by title or slug…" />
        </FilterField>
        <FilterSelect label="Status" value={status} onChange={(v) => filter({ status: v })} options={STATUS_FILTERS} />
        <FilterSelect
          label="Category"
          value={category}
          onChange={(v) => filter({ category: v })}
          options={[{ value: '', label: 'Any category' }, ...(categories.data ?? []).map((c) => ({ value: decode(c.name), label: decode(c.name) }))]}
        />
      </div>

      {list.error && !list.data ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingBlock rows={6} />
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <EmptyState icon={<FileText className="size-5" />} title="No posts found">
            {anyFilter ? 'Nothing matches these filters.' : 'Create your first post to get started.'}
          </EmptyState>
        </div>
      ) : (
        <ul className={clsx('grid gap-4 sm:grid-cols-2 xl:grid-cols-3', list.loading && 'opacity-60 transition-opacity')} aria-busy={list.loading || undefined}>
          {rows.map((p) => {
            const img = p.image ? (uploadUrl(p.image) ?? p.image) : undefined;
            const published = p.status === 'published';
            return (
              <li key={p.id} className="flex flex-col overflow-hidden rounded-2xl bg-surface ring-1 ring-line">
                <div className="aspect-[16/8] bg-surface-2">
                  {img ? (
                    <img src={img} alt="" className="size-full object-cover" loading="lazy" />
                  ) : (
                    <div className="grid size-full place-items-center text-ink-3">
                      <FileText className="size-8" aria-hidden="true" />
                    </div>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col p-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={statusTone(p.status)}>{p.status}</Badge>
                    {p.featured && (
                      <Badge tone="brand">
                        <Star className="size-3" /> Featured
                      </Badge>
                    )}
                    {p.commentsLocked && (
                      <Badge tone="warning">
                        <Lock className="size-3" /> Comments locked
                      </Badge>
                    )}
                  </div>
                  <h3 className="mt-2 line-clamp-2 text-[16px] font-medium leading-snug text-ink">{decode(p.title)}</h3>
                  {p.excerpt && <p className="mt-1 line-clamp-3 text-[13.5px] leading-relaxed text-ink-3">{plainExcerpt(p.excerpt)}</p>}
                  <p className="mt-2 text-[12.5px] text-ink-3">
                    By @{decode(p.author) || 'unknown'} · {formatDate(p.date)}
                    {p.category ? ` · ${decode(p.category)}` : ''}
                  </p>
                  <p className="mt-2 flex items-center gap-4 text-[12.5px] tabular text-ink-3">
                    <span className="inline-flex items-center gap-1">
                      <Eye className="size-3.5" aria-hidden="true" /> {p.views.toLocaleString()}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="size-3.5" aria-hidden="true" /> {p.comments.toLocaleString()}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Heart className="size-3.5" aria-hidden="true" /> {p.reactions.toLocaleString()}
                    </span>
                    {p.slug && published && (
                      <a href={paths.post(p.slug)} target="_blank" rel="noopener" className="ml-auto text-signal hover:underline">
                        View
                      </a>
                    )}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
                    {canEdit && (
                      <Button size="sm" icon={<Pencil className="size-3.5" />} onClick={() => setEditor({ open: true, id: p.id })}>
                        Edit
                      </Button>
                    )}
                    {canEdit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={p.commentsLocked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
                        busy={busy === `lock${p.id}`}
                        disabled={!!busy && busy !== `lock${p.id}`}
                        onClick={() => toggleLock(p)}
                      >
                        {p.commentsLocked ? 'Unlock comments' : 'Lock comments'}
                      </Button>
                    )}
                    {canEdit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Star className="size-3.5" />}
                        busy={busy === `feat${p.id}`}
                        disabled={!!busy && busy !== `feat${p.id}`}
                        onClick={() => toggleFeatured(p)}
                      >
                        {p.featured ? 'Unfeature' : 'Feature'}
                      </Button>
                    )}
                    {canPublish && (published || p.status === 'scheduled' || canEnable(p)) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={canEnable(p) ? <Check className="size-3.5" /> : <Ban className="size-3.5" />}
                        busy={busy === `dis${p.id}`}
                        disabled={!!busy && busy !== `dis${p.id}`}
                        onClick={() => toggleDisabled(p)}
                      >
                        {canEnable(p) ? 'Enable' : 'Disable'}
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-[#ff8f93] hover:text-[#ffb1b4]"
                        icon={<Trash2 className="size-3.5" />}
                        busy={busy === `del${p.id}`}
                        disabled={!!busy && busy !== `del${p.id}`}
                        onClick={() => remove(p)}
                      >
                        Delete
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {list.error && list.data && (
        <p role="alert" className="text-[13px] text-[#ff8f93]">
          Couldn’t refresh: {list.error}
        </p>
      )}
      {list.loading && list.data && <Spinner className="mx-auto block" label="Refreshing" />}

      <ListFooter
        page={info.page}
        pages={info.totalPages}
        total={info.total}
        limit={limit}
        onPage={(p) => q.set({ page: p > 1 ? p : null })}
        onLimit={(n) => q.set({ limit: n === 10 ? null : n, page: null })}
      />

      {editor.open && (
        <PostEditor
          key={editor.id ?? 'new'}
          initialId={editor.id}
          canCreate={canCreate}
          canEdit={canEdit}
          onClose={closeEditor}
          onChanged={list.reload}
        />
      )}
    </div>
  );
}

/* ─── Create / edit ────────────────────────────────────────────────── */

function PostEditor({
  initialId,
  canCreate,
  canEdit,
  onClose,
  onChanged,
}: {
  initialId: string | null;
  canCreate: boolean;
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const confirm = useConfirm();
  const [id, setId] = useState<string | null>(initialId);
  const canSave = id ? canEdit || canCreate : canCreate || canEdit;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingPost, setLoadingPost] = useState(!!initialId);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [status, setStatus] = useState<PostStatus>('draft');
  const [publishedLocal, setPublishedLocal] = useState('');
  const [cats, setCats] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [commentsLocked, setCommentsLocked] = useState(false);
  const [originalLocked, setOriginalLocked] = useState(false);
  const [cover, setCover] = useState<CoverState>({ kind: 'none' });
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [authorName, setAuthorName] = useState('');
  const [authorId, setAuthorId] = useState('');

  const editorRef = useRef<QuillEditorHandle>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const excerptRef = useRef<HTMLTextAreaElement>(null);
  const pendingContent = useRef<string | null>(null);

  const categories = useAsync(() => getEditorCategories(), []);

  const loadContent = (raw: string, then?: () => void) => {
    pendingContent.current = raw;
    let tries = 0;
    const tick = () => {
      if (editorRef.current?.quill()) {
        editorRef.current.load(pendingContent.current);
        pendingContent.current = null;
        then?.();
        return;
      }
      if (++tries < 50) window.setTimeout(tick, 60);
    };
    tick();
  };

  const applyPost = (p: EditorPost) => {
    setTitle(decode(p.title));
    setExcerpt(decode(p.excerpt));
    setStatus(p.status);
    setPublishedLocal(p.publishedAt ? toLocalInputValue(p.publishedAt) : '');
    setCats(p.categories);
    setTags(p.tags);
    setCommentsLocked(p.commentsLocked ?? false);
    setOriginalLocked(p.commentsLocked ?? false);
    setOriginalImage(p.featuredImage);
    setCover(p.featuredImage ? { kind: 'existing', url: p.featuredImage } : { kind: 'none' });
    setAuthorName(p.authorName);
    setAuthorId(p.authorId);
    loadContent(p.content, () => setShown({ id: p.id }));
  };

  const applyText = (r: RestorableContent) => {
    setTitle(r.title);
    setExcerpt(r.excerpt);
    setCats(r.categories);
    setTags(r.tags);
    setSource(null);
    loadContent(r.content);
  };
  const applyRevision = (r: RestorableContent) => applyText({ ...r, title: decode(r.title), excerpt: decode(r.excerpt) });

  /* HTML source mode: non-null replaces the visual editor with the raw HTML.
     Quill stays mounted (hidden) so switching back just reloads it. */
  const [source, setSource] = useState<string | null>(null);
  const sourceStart = useRef('');
  // Raw HTML from the source box is sanitised before it reaches the editor.
  const cleanSource = (html: string) => DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });

  /** Set once the form shows the post as saved, so unsaved text can come back on top. */
  const [shown, setShown] = useState<{ id: string } | null>(null);
  const draft = useDraftBackup({
    scope: 'staff',
    read: () => {
      const editor = editorRef.current;
      if (!editor?.quill()) return null;
      const content = source != null && source !== sourceStart.current ? cleanSource(source) : JSON.stringify(editor.getDelta());
      return { title, content, excerpt, categories: cats, tags };
    },
    apply: applyText,
  });
  const { begin: beginDraft, touch: touchDraft } = draft;
  // In this order: showing a post is not an edit.
  useEffect(touchDraft, [touchDraft, title, excerpt, cats, tags, source]);
  useEffect(() => {
    if (shown) beginDraft(shown.id);
  }, [shown, beginDraft]);

  const close = async () => {
    if (saving) return;
    if (draft.isDirty() || cover.kind === 'file' || cover.kind === 'removed') {
      const { ok } = await confirm({
        title: 'Close without saving?',
        body: id ? 'Your changes to this post will be lost.' : 'This post has not been saved and will be deleted.',
        confirmLabel: 'Discard',
        tone: 'danger',
      });
      if (!ok) return;
      draft.forget();
    }
    onClose();
  };

  useEffect(() => {
    if (!initialId) {
      loadContent('', () => setShown({ id: '' }));
      return;
    }
    let alive = true;
    loadStaffPost(initialId)
      .then((p) => {
        if (!alive) return;
        setId(p.id);
        applyPost(p);
      })
      .catch((e) => alive && setLoadError(errMsg(e, 'Failed to load post data.')))
      .finally(() => alive && setLoadingPost(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialId]);

  /* Grammar */
  const [grammar, setGrammar] = useState<{ results: GrammarResult[]; truncated: boolean } | null>(null);
  const [checking, setChecking] = useState(false);
  const runGrammar = async (override?: { id: 'title' | 'excerpt'; text: string }) => {
    const quill = editorRef.current?.quill();
    const fields = [
      { id: 'title' as const, text: override?.id === 'title' ? override.text : title },
      { id: 'excerpt' as const, text: override?.id === 'excerpt' ? override.text : excerpt },
      { id: 'content' as const, text: quill ? editorText(quill) : '' },
    ].filter((f) => f.text.trim());
    if (!fields.length) {
      toast.error('Write something first.');
      return;
    }
    setChecking(true);
    try {
      const r = await grammarCheck(fields);
      setGrammar(r);
      if (!r.results.some((x) => x.matches.length)) toast.success('No spelling or grammar issues found.');
    } catch (e) {
      toast.error(errMsg(e, 'Grammar check failed.'));
    } finally {
      setChecking(false);
    }
  };
  /** Focus the field/editor and select the matched text (old "Go to"). */
  const goToMatch = (field: string, match: GrammarMatch) => {
    if (field === 'title') {
      const el = titleRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(match.offset, match.offset + match.length);
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    if (field === 'excerpt') {
      const el = excerptRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(match.offset, match.offset + match.length);
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const quill = editorRef.current?.quill();
    if (!quill) return;
    const at = textOffsetToIndex(quill, match.offset);
    const end = textOffsetToIndex(quill, match.offset + match.length);
    quill.focus();
    quill.setSelection(at, Math.max(0, end - at), 'user');
    quill.root.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  const applyFix = (field: string, match: GrammarMatch, replacement: string) => {
    if (field === 'title') {
      const next = title.slice(0, match.offset) + replacement + title.slice(match.offset + match.length);
      setTitle(next);
      // Re-run at once, against the new text (state has not settled yet).
      void runGrammar({ id: 'title', text: next });
      return;
    }
    if (field === 'excerpt') {
      const next = excerpt.slice(0, match.offset) + replacement + excerpt.slice(match.offset + match.length);
      setExcerpt(next);
      void runGrammar({ id: 'excerpt', text: next });
      return;
    }
    const quill = editorRef.current?.quill();
    if (!quill) return;
    const at = textOffsetToIndex(quill, match.offset);
    quill.deleteText(at, match.length, 'user');
    quill.insertText(at, replacement, 'user');
    // Quill changed synchronously, so a fresh check reads the fixed text.
    void runGrammar();
  };

  /* Preview */
  const [preview, setPreview] = useState<string | null>(null);
  const showSource = () => {
    sourceStart.current = editorRef.current?.getHtml() ?? '';
    setSource(sourceStart.current);
  };
  const showVisual = () => {
    if (source != null) editorRef.current?.load(cleanSource(source));
    setSource(null);
    requestAnimationFrame(() => editorRef.current?.focus());
  };
  // A newly picked cover only exists as a File until save; preview it by URL.
  const fileCoverUrl = useMemo(() => (cover.kind === 'file' ? URL.createObjectURL(cover.file) : null), [cover]);
  useEffect(() => {
    if (!fileCoverUrl) return;
    return () => URL.revokeObjectURL(fileCoverUrl);
  }, [fileCoverUrl]);
  const previewImage = cover.kind === 'file' ? fileCoverUrl : cover.kind === 'existing' ? (uploadUrl(cover.url) ?? cover.url) : null;
  const previewWords = preview ? preview.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length : 0;
  const previewReadMinutes = Math.max(1, Math.ceil(previewWords / 200));
  const previewDate = publishedLocal || new Date().toISOString();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!title.trim()) {
      toast.error('Give the post a title.');
      return;
    }
    if (!cats.length) {
      toast.error('Pick at least one category.');
      return;
    }
    // Saving from HTML source mode: fold the edited HTML back into Quill first.
    if (source != null) editorRef.current?.load(cleanSource(source));
    const delta = editorRef.current?.getDelta() ?? { ops: [] };
    if (!deltaHasContent(delta)) {
      toast.error('Write the post first.');
      return;
    }
    setSaving(true);
    try {
      const result = await saveStaffPost(
        {
          title: title.trim(),
          content: JSON.stringify(delta),
          excerpt: excerpt.trim(),
          categories: cats,
          tags,
          status,
          publishedAt: status === 'scheduled' && publishedLocal ? new Date(publishedLocal).toISOString() : undefined,
          image: cover.kind === 'file' ? cover.file : cover.kind === 'removed' ? null : undefined,
        },
        id ?? undefined,
      );
      const targetId = result.postId || id || '';
      const wasNew = !id;
      if (targetId) setId(targetId);
      draft.saved(targetId);
      if (targetId && commentsLocked !== originalLocked) {
        try {
          await setCommentsLockedApi(targetId, commentsLocked, true);
          setOriginalLocked(commentsLocked);
        } catch (lockErr) {
          toast.error(errMsg(lockErr, 'Post saved, but the comment lock could not be updated. Save again to retry.'));
          onChanged();
          return;
        }
      }
      onChanged();
      if (wasNew) {
        toast.success('Post created! You can now manage co-authors.');
        if (cover.kind === 'file') setCover({ kind: 'none' });
      } else {
        toast.success(result.message || 'Post saved successfully!');
        onClose();
      }
    } catch (err) {
      toast.error(errMsg(err, 'Failed to save post.'));
    } finally {
      setSaving(false);
    }
  };

  const dis = !canSave || saving;

  return (
    <>
      <Modal
        open
        onOpenChange={(o) => {
          if (!o) void close();
        }}
        size="xl"
        title={id ? 'Edit post' : 'Create new post'}
        description={id && authorName ? `By @${decode(authorName)}` : undefined}
        footer={
          <>
            <DraftKeptLine draft={draft} />
            <Button variant="ghost" onClick={() => void close()} disabled={saving}>
              Cancel
            </Button>
            <Button
              icon={<Eye className="size-4" />}
              onClick={() => setPreview(source != null ? cleanSource(source) : (editorRef.current?.getHtml() ?? ''))}
              disabled={loadingPost}
            >
              Preview
            </Button>
            {source != null ? (
              <Button icon={<Pencil className="size-4" />} onClick={showVisual} disabled={loadingPost}>
                Visual editor
              </Button>
            ) : (
              <Button icon={<Code2 className="size-4" />} onClick={showSource} disabled={loadingPost}>
                HTML source
              </Button>
            )}
            {canSave && (
              <Button type="submit" form="admin-post-form" variant="primary" busy={saving} disabled={loadingPost}>
                Save post
              </Button>
            )}
          </>
        }
      >
        {loadError ? (
          <ErrorState message={loadError} />
        ) : loadingPost ? (
          <LoadingBlock rows={8} />
        ) : (
          <form id="admin-post-form" onSubmit={save} className="space-y-6">
            {!canSave && <Notice>You can read this post, but saving it needs the posts.create or posts.edit permission.</Notice>}
            <DraftRestoredNotice draft={draft} isNew={!id} disabled={dis} />
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
              <div className="min-w-0 space-y-4">
                <TextField ref={titleRef} label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} disabled={dis} placeholder="Enter post title" />
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-3">
                    <span id="admin-post-content-label" className="text-[13px] text-ink-2">
                      Content
                    </span>
                    <Button size="sm" variant="ghost" busy={checking} disabled={dis || source != null} onClick={() => void runGrammar()}>
                      Check spelling &amp; grammar
                    </Button>
                  </div>
                  <div className={source != null ? 'hidden' : undefined}>
                    <QuillEditor ref={editorRef} labelledBy="admin-post-content-label" onChange={draft.touch} uploadImage={uploadContentImage} disabled={dis} placeholder="Write the post…" />
                  </div>
                  {source != null && (
                    <div>
                      <textarea
                        value={source}
                        onChange={(e) => setSource(e.target.value)}
                        disabled={dis}
                        rows={18}
                        spellCheck={false}
                        aria-labelledby="admin-post-content-label"
                        className="w-full rounded-xl bg-surface-2 px-3.5 py-3 font-mono text-[12.5px] leading-relaxed text-ink ring-1 ring-line outline-none placeholder:text-ink-3 focus:ring-line-strong"
                        placeholder="<p>Write the post HTML…</p>"
                      />
                      <p className="mt-1.5 text-[12.5px] text-ink-3">
                        Raw HTML. Switch back to the visual editor (or save) to apply it — scripts and unsafe markup are stripped.
                      </p>
                    </div>
                  )}
                  <p className="mt-1.5 text-[12.5px] text-ink-3">Markdown is supported — paste # Heading, lists, **bold**, links, and code fences.</p>
                  {grammar && (
                    <div className="mt-3 space-y-3 rounded-xl bg-surface-2 p-3 ring-1 ring-line">
                      {grammar.results.every((r) => !r.matches.length) ? (
                        <p className="text-[13px] text-[#7ee2b5]">No issues found.</p>
                      ) : (
                        grammar.results
                          .filter((r) => r.matches.length)
                          .map((r) => (
                            <div key={r.id}>
                              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">
                                {r.id} · {r.matches.length} {r.matches.length === 1 ? 'issue' : 'issues'}
                              </p>
                              <ul className="mt-1.5 space-y-2">
                                {r.matches.slice(0, 20).map((m, i) => (
                                  <li key={`${r.id}-${i}`} className="text-[13px] text-ink-2">
                                    <span className="text-ink">{m.shortMessage || m.message}</span>
                                    {m.context.text && <span className="text-ink-3"> — “…{m.context.text}…”</span>}
                                    <span className="mt-1 flex flex-wrap gap-1">
                                      <button
                                        type="button"
                                        disabled={dis}
                                        onClick={() => goToMatch(r.id, m)}
                                        className="pressable rounded-full bg-surface px-2 py-0.5 text-[12px] text-ink-2 ring-1 ring-line hover:text-ink disabled:opacity-50"
                                      >
                                        Go to
                                      </button>
                                      {m.replacements.length > 0 &&
                                        m.replacements.slice(0, 4).map((rep) => (
                                          <button
                                            key={rep}
                                            type="button"
                                            disabled={dis}
                                            onClick={() => applyFix(r.id, m, rep)}
                                            className="pressable rounded-full bg-brand/15 px-2 py-0.5 text-[12px] text-signal ring-1 ring-brand/30 hover:bg-brand/25 disabled:opacity-50"
                                          >
                                            {rep}
                                          </button>
                                        ))}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))
                      )}
                      {grammar.truncated && <p className="text-[12px] text-ink-3">Long text was checked in part.</p>}
                    </div>
                  )}
                </div>
              </div>

              <div className="min-w-0 space-y-6">
                <section className="space-y-4">
                  <h3 className="text-[15px] font-medium text-ink">Publishing metadata</h3>
                  <Select
                    label="Status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as PostStatus)}
                    disabled={dis}
                    options={STATUS_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                  />
                  {status === 'scheduled' && (
                    <TextField label="Publish date & time" type="datetime-local" value={publishedLocal} onChange={(e) => setPublishedLocal(e.target.value)} disabled={dis} />
                  )}
                  <div>
                    <span id="admin-post-category-label" className="mb-1.5 block text-[13px] text-ink-2">
                      Category
                    </span>
                    <CategoryPicker options={categories.data ?? []} value={cats} onChange={setCats} loading={categories.loading} disabled={dis} labelId="admin-post-category-label" />
                  </div>
                  <div>
                    <span id="admin-post-tags-label" className="mb-1.5 block text-[13px] text-ink-2">
                      Tags
                    </span>
                    <TagInput value={tags} onChange={setTags} disabled={dis} id="admin-post-tags" />
                  </div>
                  <Select
                    label="Comment status"
                    value={String(commentsLocked)}
                    onChange={(e) => setCommentsLocked(e.target.value === 'true')}
                    disabled={dis}
                    options={[
                      { value: 'false', label: 'Unlocked (accept comments)' },
                      { value: 'true', label: 'Locked (disable comments)' },
                    ]}
                  />
                </section>

                <section className="space-y-4">
                  <h3 className="text-[15px] font-medium text-ink">Summary &amp; media</h3>
                  <TextArea
                    ref={excerptRef}
                    label="Excerpt"
                    value={excerpt}
                    onChange={(e) => setExcerpt(e.target.value)}
                    disabled={dis}
                    rows={3}
                    maxLength={200}
                    trailing={`${excerpt.length}/200`}
                    placeholder="Short description of the post…"
                  />
                  <div>
                    <span className="mb-1.5 block text-[13px] text-ink-2">Featured image</span>
                    <FeaturedImageField value={cover} original={originalImage} onChange={setCover} disabled={dis} />
                  </div>
                </section>

                {id && <Coauthors postId={id} disabled={dis} authorId={authorId} />}
                {id && (
                  <Revisions
                    postId={id}
                    disabled={dis}
                    onRestore={(r) => {
                      applyRevision(r);
                      draft.touch();
                      toast.success('Revision restored into the editor. Save to keep it.');
                    }}
                  />
                )}
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* Preview: a faithful article render (old post-preview.js), read-only.
          `preview` is already sanitised — it comes from QuillEditor.getHtml(). */}
      <Modal
        open={preview != null}
        onOpenChange={(o) => {
          if (!o) setPreview(null);
        }}
        size="lg"
        title="Post preview"
        description="This is how the post will look on the public blog page."
        footer={
          <Button
            variant="primary"
            icon={<Pencil className="size-4" />}
            onClick={() => {
              setPreview(null);
              editorRef.current?.focus();
            }}
          >
            Visual editor
          </Button>
        }
      >
        {preview != null && (
          <article>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-ink-3">
              <Badge tone={statusTone(status)}>{status}</Badge>
              <span>{cats.length ? cats.map((c) => decode(c)).join(', ') : 'General'}</span>
              <span aria-hidden="true">·</span>
              <time dateTime={previewDate}>{formatDate(previewDate)}</time>
              <span aria-hidden="true">·</span>
              <span>{previewReadMinutes} min read</span>
              <span aria-hidden="true">·</span>
              <span>By {decode(authorName) || 'You'}</span>
            </div>
            <h1 className="display mt-4 text-4xl leading-tight text-ink">{decode(title) || 'Untitled post'}</h1>
            {excerpt.trim() && <p className="mt-3 text-[16px] leading-relaxed text-ink-2">{decode(excerpt)}</p>}
            {previewImage && (
              <div className="mt-5 overflow-hidden rounded-2xl ring-1 ring-line">
                <img src={previewImage} alt="" className="aspect-[16/9] w-full object-cover" />
              </div>
            )}
            <div className="mt-6">
              {preview.replace(/<[^>]+>/g, '').trim() || preview.includes('<img') ? (
                <div className="prose" dangerouslySetInnerHTML={{ __html: preview }} />
              ) : (
                <p className="text-[14px] text-ink-3">Nothing to preview yet.</p>
              )}
            </div>
            {tags.length > 0 && (
              <div className="mt-8 border-t border-line pt-4">
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">Tags</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {tags.map((t) => (
                    <Badge key={t} tone="neutral">
                      {decode(t)}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </article>
        )}
      </Modal>

    </>
  );
}

/** Display-only: excerpts imported from markdown carry link/emphasis syntax; show it as plain text. */
function plainExcerpt(s: string): string {
  return decode(s)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/^\s*(?:#{1,6}\s+|>\s+|[-*+]\s+)/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function toLocalInputValue(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* ─── Co-authors ───────────────────────────────────────────────────── */

function Coauthors({ postId, disabled, authorId }: { postId: string; disabled?: boolean; authorId?: string }) {
  const confirm = useConfirm();
  const [list, setList] = useState<Coauthor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [adding, setAdding] = useState(false);
  const [candidates, setCandidates] = useState<{ id: string; username: string }[]>([]);

  const load = () => {
    getCoauthors(postId)
      .then(setList)
      .catch((e) => setError(errMsg(e, 'Could not load co-authors.')));
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId]);
  useEffect(() => {
    getPotentialCoauthors()
      .then((u) => setCandidates(u.map((x) => ({ id: x.id, username: x.username }))))
      .catch(() => undefined);
  }, []);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const name = username.trim();
    if (!name) return;
    setAdding(true);
    try {
      const msg = await inviteCoauthor(postId, name);
      toast.success(msg);
      setUsername('');
      load();
    } catch (err) {
      toast.error(errMsg(err, 'Could not add that co-author.'));
    } finally {
      setAdding(false);
    }
  };

  const remove = async (c: Coauthor) => {
    const r = await confirm({
      title: 'Remove this co-author?',
      body: `@${decode(c.username)} will no longer be able to edit this post.`,
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!r.ok) return;
    try {
      await removeCoauthor(postId, c.userId);
      toast.success('Co-author removed.');
      load();
    } catch (err) {
      toast.error(errMsg(err, 'Could not remove that co-author.'));
    }
  };

  // Never offer the post's author or someone already on the list.
  const addedIds = new Set((list ?? []).map((c) => c.userId));
  const addedNames = new Set((list ?? []).map((c) => c.username.toLowerCase()));
  const visibleCandidates = candidates.filter(
    (c) => (!authorId || c.id !== authorId) && !addedIds.has(c.id) && !addedNames.has(c.username.toLowerCase()),
  );

  return (
    <section className="space-y-3">
      <h3 className="text-[15px] font-medium text-ink">Co-authors</h3>
      {error ? (
        <p role="alert" className="text-[13px] text-[#ff8f93]">
          {error}
        </p>
      ) : !list ? (
        <LoadingBlock rows={2} />
      ) : list.length === 0 ? (
        <p className="text-[13px] text-ink-3">No co-authors yet.</p>
      ) : (
        <ul className="space-y-2">
          {list.map((c) => (
            <li key={c.userId} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[13.5px]">
              <span className="min-w-0 flex-1 truncate text-ink">
                @{decode(c.username)}
                {c.displayName && c.displayName !== c.username && <span className="text-ink-3"> · {decode(c.displayName)}</span>}
              </span>
              <Badge tone={c.status === 'accepted' ? 'success' : 'warning'}>{c.status}</Badge>
              {!disabled && (
                <Button size="sm" variant="ghost" onClick={() => remove(c)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <form onSubmit={add} className="flex gap-2">
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Search contributors…"
            list="admin-coauthor-candidates"
            autoComplete="off"
            aria-label="Co-author username"
            className="h-9 min-w-0 flex-1 rounded-xl bg-surface-2 px-3 text-sm text-ink outline-none ring-1 ring-line placeholder:text-ink-3 focus:ring-2 focus:ring-brand-bright"
          />
          <datalist id="admin-coauthor-candidates">
            {visibleCandidates.map((c) => (
              <option key={c.id} value={c.username} />
            ))}
          </datalist>
          <Button size="sm" type="submit" busy={adding} disabled={!username.trim()}>
            Add
          </Button>
        </form>
      )}
    </section>
  );
}

/* ─── Revisions ────────────────────────────────────────────────────── */

/** Revision event labels, as in the old post-revisions.js. */
const REVISION_EVENT_LABELS: Record<string, string> = {
  edit: 'Edit',
  restore: 'Restore',
  coauthor_invited: 'Co-author invited',
  coauthor_accepted: 'Co-author accepted',
  coauthor_rejected: 'Co-author declined',
  coauthor_removed: 'Co-author removed',
};

const isCoauthorEvent = (eventType: string) => eventType.startsWith('coauthor');

/** One-line activity summary from a revision's event metadata, when present. */
function revisionActivity(r: RevisionSummary): string | null {
  const meta = r.eventMeta ?? {};
  const rawName = meta.display_name || meta.username || (meta.user_id ? `User #${String(meta.user_id)}` : null);
  const name = rawName ? decode(rawName) : null;
  switch (r.eventType) {
    case 'restore':
      return meta.restored_from_revision_number != null ? `Restored from revision ${String(meta.restored_from_revision_number)}` : 'Restored a previous version';
    case 'coauthor_invited':
      return name ? `Invited ${name} as co-author` : 'Invited a co-author';
    case 'coauthor_accepted':
      return name ? `${name} accepted the co-author invite` : 'Co-author invite accepted';
    case 'coauthor_rejected':
      return name ? `${name} declined the co-author invite` : 'Co-author invite declined';
    case 'coauthor_removed':
      return name ? `Removed ${name} as co-author` : 'Removed a co-author';
    default:
      return null;
  }
}

function Revisions({ postId, disabled, onRestore }: { postId: string; disabled?: boolean; onRestore: (r: RestorableContent) => void }) {
  const confirm = useConfirm();
  const [list, setList] = useState<RevisionSummary[] | null>(null);
  const [detail, setDetail] = useState<RevisionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const load = () => {
    getRevisions(postId)
      .then(setList)
      .catch(() => setList([]));
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId]);

  const open = async (r: RevisionSummary) => {
    setLoadingDetail(true);
    try {
      setDetail(await getRevision(postId, r.id));
    } catch (e) {
      toast.error(errMsg(e, 'Could not load that revision.'));
    } finally {
      setLoadingDetail(false);
    }
  };

  const restore = async () => {
    if (!detail) return;
    const r = await confirm({
      title: 'Restore this revision?',
      body: 'Its title, content, excerpt, categories and tags are loaded into the editor, replacing what is there now. The cover image, status and publish date stay as they are. Nothing changes on the site until you save.',
      confirmLabel: 'Restore',
    });
    if (!r.ok) return;
    onRestore(detail.restorable);
    setDetail(null);
  };

  const detailActivity = detail ? revisionActivity(detail) : null;
  const detailIsCoauthor = detail ? isCoauthorEvent(detail.eventType) : false;
  const snapshotHtml =
    detail?.contentHtml && !detailIsCoauthor ? (DOMPurify.sanitize(detail.contentHtml, { USE_PROFILES: { html: true } }) as string) : '';

  return (
    <section className="space-y-3">
      <h3 className="text-[15px] font-medium text-ink">Revisions</h3>
      <p className="text-[12.5px] text-ink-3">Who changed what — snapshots are saved on each edit.</p>
      {!list ? (
        <LoadingBlock rows={2} />
      ) : list.length === 0 ? (
        <p className="text-[13px] text-ink-3">No revisions yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {list.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => open(r)}
                className="pressable w-full rounded-xl bg-surface-2 px-3 py-2 text-left text-[13px] ring-1 ring-line hover:ring-line-strong"
              >
                <span className="block truncate text-ink">
                  #{r.number} · {decode(r.title) || 'Untitled'}
                </span>
                <span className="block truncate text-[12px] text-ink-3">
                  {decode(r.editor)} · {formatDate(r.createdAt)}
                  {r.changedFields.length ? ` · ${r.changedFields.join(', ')}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {loadingDetail && <Spinner className="size-4" label="Loading revision" />}
      {detail && (
        <Modal
          open
          onOpenChange={(o) => !o && setDetail(null)}
          size="xl"
          title={`Save #${detail.number}`}
          description={
            <span className="flex flex-wrap items-center gap-2">
              {decode(detail.editor)} · {formatDate(detail.createdAt)} · before → {detail.compareLabel.toLowerCase()}
              <Badge tone={detailIsCoauthor ? 'brand' : detail.eventType === 'restore' ? 'warning' : 'neutral'}>
                {REVISION_EVENT_LABELS[detail.eventType] ?? detail.eventType}
              </Badge>
            </span>
          }
          footer={
            <>
              <Button variant="ghost" onClick={() => setDetail(null)}>
                Close
              </Button>
              {!disabled && !detailIsCoauthor && (
                <Button onClick={restore}>
                  Restore the version before this save
                </Button>
              )}
            </>
          }
        >
        <div className="space-y-4">
          {detailActivity && (
            <p className="text-[12.5px] text-ink-2">
              <span className="text-ink-3">Activity: </span>
              {detailActivity}
            </p>
          )}
          <div className="text-[12.5px] leading-relaxed text-ink-2">
            <p>
              <span className="text-ink-3">Snapshot title: </span>
              {decode(detail.title) || 'Untitled'}
            </p>
            {(detail.status || detail.category) && (
              <p>
                <span className="text-ink-3">Status: </span>
                {detail.status ? decode(detail.status) : '—'}
                <span className="text-ink-3"> · Category: </span>
                {detail.category ? decode(detail.category) : '—'}
              </p>
            )}
            {detail.restorable.excerpt && (
              <p>
                <span className="text-ink-3">Excerpt: </span>
                {decode(detail.restorable.excerpt)}
              </p>
            )}
          </div>
          <RevisionChanges fields={detail.diff} />
          {snapshotHtml && snapshotHtml.replace(/<[^>]+>/g, '').trim() ? <RevisionSnapshot html={snapshotHtml} /> : null}
        </div>
        </Modal>
      )}
    </section>
  );
}
