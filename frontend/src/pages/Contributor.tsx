/**
 * Contributor panel in the new theme: your posts, and a draft or publish form
 * that saves through the same author API as the original editor.
 *
 * The body is the Quill editor (which imports its own snow + editor CSS);
 * content is stored as a JSON Quill delta, exactly as the old panel saved it.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { field } from '../components/SignIn';
import { CategoryPicker } from '../components/editor/CategoryPicker';
import { FeaturedImageField, type CoverState } from '../components/editor/FeaturedImageField';
import { QuillEditor, type QuillEditorHandle } from '../components/editor/QuillEditor';
import { TagInput } from '../components/editor/TagInput';
import { RevisionChanges, RevisionSnapshot } from '../components/editor/RevisionChanges';
import { deltaHasContent, editorText, textOffsetToIndex, uploadInlineImages } from '../components/editor/quill-setup';
import { DraftKeptLine, DraftRestoredNotice } from '../components/editor/DraftStatus';
import { sanitize } from '../lib/api';
import { useDraftBackup } from '../lib/draft-backup';
import {
  errorMessage,
  getAuthorPermissions,
  getCoauthors,
  getEditorCategories,
  getMyPosts,
  getPotentialCoauthors,
  getRevision,
  getRevisions,
  grammarCheck,
  importPdf,
  inviteCoauthor,
  isPdf,
  loadContributorPost,
  PDF_MAX_BYTES,
  reimportPdf,
  removeCoauthor,
  saveContributorPost,
  uploadContentImage,
  type CategoryOption,
  type Coauthor,
  type EditorPost,
  type GrammarMatch,
  type GrammarResult,
  type MyPost,
  type PostStatus,
  type RestorableContent,
  type RevisionDetail,
  type RevisionSummary,
} from '../lib/api-editor';
import { useStore } from '../lib/store';
import { goWrite, useCanWrite } from '../lib/writing';
import { paths, useRouter } from '../lib/router';
import { Button, Modal, formatDate, useConfirm } from '../ui/kit';

const STATUS_OPTIONS: { value: PostStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'published', label: 'Published' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'archived', label: 'Archived' },
];

function toLocalInputValue(v: string | null): string {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function ContributorPage({ view = 'dashboard', id: routeId }: { view?: 'dashboard' | 'new' | 'edit'; id?: string }) {
  const me = useStore((s) => s.me);
  const checked = useStore((s) => s.sessionChecked);
  const setSignInOpen = useStore((s) => s.setSignInOpen);
  const canWrite = useCanWrite();
  const { navigate } = useRouter();
  const confirm = useConfirm();
  const editorRef = useRef<QuillEditorHandle>(null);
  const routeLoadRef = useRef('');
  const pdfRef = useRef<HTMLInputElement>(null);
  const reimportRef = useRef<HTMLInputElement>(null);

  const [posts, setPosts] = useState<MyPost[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [canPublish, setCanPublish] = useState(false);
  const [postId, setPostId] = useState('');
  /** Status of the post loaded in the form ('draft' for a new one). */
  const [status, setStatus] = useState<PostStatus>('draft');
  /** Status chosen in the selector; applied on save (see save()). */
  const [wantStatus, setWantStatus] = useState<PostStatus>('draft');
  const [publishedLocal, setPublishedLocal] = useState('');
  const [title, setTitle] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [cats, setCats] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [cover, setCover] = useState<CoverState>({ kind: 'none' });
  const [originalCover, setOriginalCover] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingPost, setLoadingPost] = useState(false);
  const [preview, setPreview] = useState<{ title: string; excerpt: string; html: string } | null>(null);
  const [grammar, setGrammar] = useState<{ results: GrammarResult[]; truncated: boolean } | null>(null);
  const [checking, setChecking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [reimporting, setReimporting] = useState(false);
  /** Set once the form shows a post as saved, so unsaved text can come back on top. */
  const [shown, setShown] = useState<{ id: string } | null>(null);

  const refreshPosts = useCallback(async () => {
    try {
      const r = await getMyPosts(1, 50);
      setPosts(r.posts);
    } catch {
      /* the list failing shouldn't block writing */
    }
  }, []);

  const applyPost = useCallback((post: EditorPost) => {
    setPostId(post.id);
    setStatus(post.status);
    setWantStatus(post.status);
    setPublishedLocal(toLocalInputValue(post.publishedAt));
    setTitle(post.title);
    setExcerpt(post.excerpt);
    setCats(post.categories);
    setTags(post.tags);
    setOriginalCover(post.featuredImage);
    setCover(post.featuredImage ? { kind: 'existing', url: post.featuredImage } : { kind: 'none' });
    setGrammar(null);
    editorRef.current?.load(post.content);
    setShown({ id: post.id });
  }, []);

  const applyText = useCallback((r: RestorableContent) => {
    setTitle(r.title);
    setExcerpt(r.excerpt);
    setCats(r.categories);
    setTags(r.tags);
    setGrammar(null);
    editorRef.current?.load(r.content);
  }, []);

  const draft = useDraftBackup({
    scope: 'write',
    read: () =>
      editorRef.current ? { title, content: JSON.stringify(editorRef.current.getDelta()), excerpt, categories: cats, tags } : null,
    apply: applyText,
  });
  const { begin: beginDraft, touch: touchDraft } = draft;
  // In this order: showing a post is not an edit.
  useEffect(touchDraft, [touchDraft, title, excerpt, cats, tags]);
  useEffect(() => {
    if (shown) beginDraft(shown.id);
  }, [shown, beginDraft]);

  const openPost = useCallback(
    async (postIdToOpen: string) => {
      setLoadingPost(true);
      try {
        applyPost(await loadContributorPost(postIdToOpen));
      } catch (e) {
        toast.error(errorMessage(e, 'Could not open that post.'));
      } finally {
        setLoadingPost(false);
      }
    },
    [applyPost],
  );

  const resetForm = useCallback(() => {
    setPostId('');
    setStatus('draft');
    setWantStatus('draft');
    setPublishedLocal('');
    setTitle('');
    setExcerpt('');
    setCats([]);
    setTags([]);
    setCover({ kind: 'none' });
    setOriginalCover(null);
    setGrammar(null);
    setPreview(null);
    editorRef.current?.load('');
    setShown({ id: '' });
  }, []);

  useEffect(() => {
    if (!canWrite) return;
    void refreshPosts();
    getEditorCategories()
      .then(setCategories)
      .catch(() => undefined)
      .finally(() => setCategoriesLoading(false));
    getAuthorPermissions()
      .then((p) => setCanPublish(p.canPublish))
      .catch(() => setCanPublish(false));
  }, [canWrite, refreshPosts]);

  /* Honour the route: /contributor/edit/:id loads that post, the others are a
     blank form. (App remounts this page per view+id, so this runs once per
     route; the ref guard keeps a re-render from reloading over edits.) Signing
     out removes the editor, so signing in again has to fill it again. */
  useEffect(() => {
    if (!canWrite) {
      routeLoadRef.current = '';
      return;
    }
    const key = `${view}:${routeId ?? ''}`;
    if (routeLoadRef.current === key) return;
    routeLoadRef.current = key;
    if (view === 'edit' && routeId) void openPost(routeId);
    else resetForm();
  }, [canWrite, view, routeId, openPost, resetForm]);

  const openFromList = (id: string) => {
    draft.keep();
    if (view === 'edit' && routeId === id) void openPost(id);
    else navigate(paths.contributorEdit(id));
  };

  const newPost = async () => {
    // Leaving keeps the text under its own post; only an unsaved new post is replaced here.
    draft.keep();
    if (view === 'edit') {
      navigate(paths.contributorNew());
      return;
    }
    if (!postId && draft.isDirty()) {
      const { ok } = await confirm({
        title: 'Start a new draft?',
        body: 'The post you are writing has not been saved and will be deleted.',
        confirmLabel: 'Delete and start new',
        tone: 'danger',
      });
      if (!ok) return;
      draft.forget();
    }
    resetForm();
  };

  const save = async (e: FormEvent, intent: 'draft' | 'published') => {
    e.preventDefault();
    if (busy || loadingPost) return;
    if (!title.trim()) {
      toast.error('Give the post a title.');
      return;
    }
    if (!cats.length) {
      toast.error('Pick at least one category.');
      return;
    }
    /* The selector says where the post should end up, except that
       'Save draft' saves your changes without changing a live post's
       status: a published/scheduled/archived post keeps its status, only a
       post that is already a draft (or brand new) is saved as a draft.
       The Publish button always publishes. */
    const effectiveStatus: PostStatus =
      intent === 'published'
        ? 'published'
        : postId && status !== 'draft' && wantStatus === 'draft'
          ? status
          : wantStatus;
    if ((effectiveStatus === 'published' || effectiveStatus === 'scheduled') && !canPublish) {
      toast.error('You do not have permission to publish posts.');
      return;
    }
    if (effectiveStatus === 'scheduled' && !publishedLocal) {
      toast.error('Choose when the scheduled post should go live.');
      return;
    }
    const editor = editorRef.current;
    if (!editor) return;
    let delta = editor.getDelta();
    if (!deltaHasContent(delta)) {
      toast.error('Write something before saving.');
      return;
    }
    setBusy(true);
    try {
      delta = await uploadInlineImages(delta, uploadContentImage);
      const coverChanged = cover.kind === 'file' || cover.kind === 'removed';
      const result = await saveContributorPost(
        {
          title: title.trim(),
          content: JSON.stringify(delta),
          excerpt,
          categories: cats,
          tags,
          status: effectiveStatus,
          ...(effectiveStatus === 'scheduled' && publishedLocal
            ? { publishedAt: new Date(publishedLocal).toISOString() }
            : {}),
          ...(cover.kind === 'file' ? { image: cover.file } : cover.kind === 'removed' ? { image: null } : {}),
        },
        postId || undefined,
      );
      const savedId = postId || result.postId;
      if (!postId && result.postId) setPostId(result.postId);
      setStatus(effectiveStatus);
      setWantStatus(effectiveStatus);
      draft.saved(savedId ?? '');
      toast.success(
        result.message || (intent === 'published' ? 'Published' : effectiveStatus === 'draft' ? 'Draft saved' : 'Changes saved'),
      );
      /* The save response carries no cover URL, so reload after a cover
         change to sync the preview and stop the same file being re-sent. */
      if (coverChanged && savedId) await openPost(savedId);
      await refreshPosts();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not save the post.'));
    } finally {
      setBusy(false);
    }
  };

  /* ─── Grammar ──────────────────────────────────────────────────── */
  const runGrammar = useCallback(
    async (overrides?: { title?: string; excerpt?: string }) => {
      const quill = editorRef.current?.quill();
      const checkTitle = overrides?.title ?? title;
      const checkExcerpt = overrides?.excerpt ?? excerpt;
      const fields = [
        { id: 'title' as const, text: checkTitle },
        { id: 'excerpt' as const, text: checkExcerpt },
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
        toast.error(errorMessage(e, 'Grammar check failed.'));
      } finally {
        setChecking(false);
      }
    },
    [title, excerpt],
  );

  const applyGrammarFix = async (fieldId: string, match: GrammarMatch, replacement: string) => {
    let overrides: { title?: string; excerpt?: string } | undefined;
    if (fieldId === 'title') {
      const next = title.slice(0, match.offset) + replacement + title.slice(match.offset + match.length);
      setTitle(next);
      overrides = { title: next };
    } else if (fieldId === 'excerpt') {
      const next = excerpt.slice(0, match.offset) + replacement + excerpt.slice(match.offset + match.length);
      setExcerpt(next);
      overrides = { excerpt: next };
    } else {
      const quill = editorRef.current?.quill();
      if (!quill) return;
      const at = textOffsetToIndex(quill, match.offset);
      quill.deleteText(at, match.length, 'user');
      quill.insertText(at, replacement, 'user');
    }
    setGrammar(null);
    toast.success('Fix applied. Checking again…');
    // Offsets shift after a fix, so re-run against the fresh text.
    await runGrammar(overrides);
  };

  /* ─── PDF ──────────────────────────────────────────────────────── */
  const onImportPdf = async (file: File | undefined) => {
    if (!file) return;
    if (!isPdf(file)) {
      toast.error('Please choose a PDF file.');
      return;
    }
    if (file.size > PDF_MAX_BYTES) {
      toast.error('PDF must be 15 MB or smaller.');
      return;
    }
    setImporting(true);
    try {
      const r = await importPdf(file, cats.length ? cats : undefined);
      toast.success(r.message || `Imported as draft${r.imageCount ? ` with ${r.imageCount} image${r.imageCount === 1 ? '' : 's'}` : ''}. Review it before publishing.`);
      await refreshPosts();
      if (r.postId) navigate(paths.contributorEdit(r.postId));
    } catch (e) {
      toast.error(errorMessage(e, 'PDF import failed.'));
    } finally {
      setImporting(false);
    }
  };

  const onReimportPdf = async (file: File | undefined) => {
    if (!file || !postId) return;
    if (!isPdf(file)) {
      toast.error('Please choose a PDF file.');
      return;
    }
    if (file.size > PDF_MAX_BYTES) {
      toast.error('PDF must be 15 MB or smaller.');
      return;
    }
    const { ok } = await confirm({
      title: 'Re-import this PDF?',
      body: 'The post’s body, excerpt and (maybe) title will be replaced with the PDF’s contents. This cannot be undone.',
      confirmLabel: 'Re-import',
      tone: 'danger',
    });
    if (!ok) return;
    setReimporting(true);
    try {
      const r = await reimportPdf(postId, file);
      toast.success(r.message || 'PDF re-imported. Review the draft before publishing.');
      draft.forget(); // the text it replaced must not come back over it
      await openPost(postId);
      await refreshPosts();
    } catch (e) {
      toast.error(errorMessage(e, 'PDF re-import failed.'));
    } finally {
      setReimporting(false);
    }
  };

  if (!checked) return <p className="px-5 pt-16 text-ink-2">Loading…</p>;
  if (!me) {
    return (
      <div className="mx-auto max-w-xl px-5 pt-16">
        <h1 className="display text-4xl text-ink">Sign in to write.</h1>
        <button type="button" onClick={() => setSignInOpen(true)} className="pressable mt-6 h-11 rounded-md bg-ink px-5 text-bg">Sign in</button>
      </div>
    );
  }
  if (!canWrite) {
    return (
      <div className="mx-auto max-w-xl px-5 pt-16">
        <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">Contributor</p>
        <h1 className="display mt-3 text-5xl text-ink">Apply before you publish.</h1>
        <p className="mt-4 text-ink-2">Writing access is granted after an application or an invite code.</p>
        <button type="button" onClick={() => goWrite(false, navigate)} className="pressable mt-6 h-11 rounded-md bg-ink px-5 text-bg">
          Apply to contribute
        </button>
      </div>
    );
  }

  const formDisabled = busy || loadingPost;

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-5 pt-10 pb-16 sm:px-6 sm:pt-16 lg:grid-cols-[280px_minmax(0,1fr)]">
      <aside>
        <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">Contributor</p>
        <h1 className="display mt-3 text-4xl text-ink">Your posts</h1>
        <button type="button" className="mt-4 text-sm text-signal" onClick={() => void newPost()}>
          New draft
        </button>
        <ul className="mt-4 divide-y divide-line">
          {posts.length === 0 && <li className="py-3 text-sm text-ink-3">No posts yet.</li>}
          {posts.map((p) => (
            <li key={p.id} className="py-3">
              <button
                type="button"
                onClick={() => openFromList(p.id)}
                aria-current={p.id === postId ? 'page' : undefined}
                className="w-full text-left"
              >
                <span className="block text-sm text-ink">{p.title || 'Untitled'}</span>
                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
                  <span>{p.status}</span>
                  {p.isCoauthor && <span className="text-signal">Co-author</span>}
                </span>
                {(p.category || p.publishedAt || p.createdAt) && (
                  <span className="mt-0.5 block text-[12px] text-ink-3">
                    {p.category}
                    {p.category && (p.publishedAt || p.createdAt) ? ' · ' : ''}
                    {formatDate(p.publishedAt || p.createdAt)}
                  </span>
                )}
                <span className="mt-0.5 block text-[12px] tabular text-ink-3">
                  {p.views.toLocaleString()} views · {p.comments.toLocaleString()} comments · {p.reactions.toLocaleString()} reactions
                </span>
              </button>
              {p.status === 'published' && p.slug && (
                <a href={paths.post(p.slug)} target="_blank" rel="noopener" className="mt-1 inline-block text-[12.5px] text-signal hover:underline">
                  View
                </a>
              )}
            </li>
          ))}
        </ul>
      </aside>
      <div className="min-w-0 space-y-8">
        <form className="min-w-0 space-y-5" onSubmit={(e) => save(e, 'draft')}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-xl text-ink">{postId ? 'Edit post' : 'New post'}</h2>
            {postId && (
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">{status}</span>
            )}
            {loadingPost && <span className="text-sm text-ink-3">Loading post…</span>}
          </div>
          <DraftRestoredNotice draft={draft} isNew={!postId} disabled={formDisabled} />
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm text-ink-2">
              Status
              <select
                className={`${field} mt-1.5`}
                value={wantStatus}
                onChange={(e) => setWantStatus(e.target.value as PostStatus)}
                disabled={formDisabled}
              >
                {STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            {wantStatus === 'scheduled' && (
              <label className="block text-sm text-ink-2">
                Publish date &amp; time
                <input
                  className={`${field} mt-1.5`}
                  type="datetime-local"
                  value={publishedLocal}
                  onChange={(e) => setPublishedLocal(e.target.value)}
                  disabled={formDisabled}
                />
              </label>
            )}
          </div>
          <label className="block text-sm text-ink-2">
            <span className="flex items-baseline justify-between gap-3">
              <span>Title</span>
              <span className="text-[12px] tabular text-ink-3">{title.length} / 255</span>
            </span>
            <input className={`${field} mt-1.5`} placeholder="Title" value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} required disabled={formDisabled} />
          </label>
          <label className="block text-sm text-ink-2">
            <span className="flex items-baseline justify-between gap-3">
              <span>Excerpt</span>
              <span className="text-[12px] tabular text-ink-3">{excerpt.length} / 300</span>
            </span>
            <textarea className={`${field} mt-1.5 py-3`} rows={3} placeholder="Excerpt" value={excerpt} maxLength={300} onChange={(e) => setExcerpt(e.target.value)} disabled={formDisabled} />
          </label>
          <div>
            <span id="contributor-categories" className="mb-1.5 block text-sm text-ink-2">Categories</span>
            <CategoryPicker
              options={categories}
              value={cats}
              onChange={setCats}
              loading={categoriesLoading}
              disabled={formDisabled}
              labelId="contributor-categories"
            />
          </div>
          <div>
            <label htmlFor="contributor-tags" className="mb-1.5 block text-sm text-ink-2">Tags</label>
            <TagInput id="contributor-tags" value={tags} onChange={setTags} disabled={formDisabled} />
          </div>
          <div>
            <span className="mb-1.5 block text-sm text-ink-2">Cover image</span>
            <FeaturedImageField value={cover} original={originalCover} onChange={setCover} disabled={formDisabled} />
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-3">
              <span id="contributor-body" className="text-sm text-ink-2">Body</span>
              <button
                type="button"
                disabled={formDisabled || checking}
                onClick={() => void runGrammar()}
                className="pressable text-[13px] text-signal disabled:opacity-60"
              >
                {checking ? 'Checking…' : 'Check spelling & grammar'}
              </button>
            </div>
            <QuillEditor
              ref={editorRef}
              placeholder="Write your post…"
              onChange={draft.touch}
              uploadImage={uploadContentImage}
              disabled={formDisabled}
              labelledBy="contributor-body"
            />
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
                              {m.replacements.length > 0 && (
                                <span className="mt-1 flex flex-wrap items-center gap-1">
                                  <span className="text-[12px] text-ink-3">Apply:</span>
                                  {m.replacements.slice(0, 4).map((rep) => (
                                    <button
                                      key={rep}
                                      type="button"
                                      disabled={formDisabled || checking}
                                      onClick={() => void applyGrammarFix(r.id, m, rep)}
                                      className="pressable rounded-full bg-brand/15 px-2 py-0.5 text-[12px] text-signal ring-1 ring-brand/30 hover:bg-brand/25 disabled:opacity-50"
                                    >
                                      {rep}
                                    </button>
                                  ))}
                                </span>
                              )}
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
          <div className="flex flex-wrap items-center gap-2">
            <button disabled={formDisabled} className="pressable h-11 rounded-md px-5 text-ink ring-1 ring-line disabled:opacity-60" type="submit">
              Save draft
            </button>
            <button
              disabled={formDisabled || !canPublish}
              title={canPublish ? undefined : 'Publishing needs the publish permission'}
              className="pressable h-11 rounded-md bg-ink px-5 text-bg disabled:opacity-60"
              type="button"
              onClick={(e) => save(e, 'published')}
            >
              Publish
            </button>
            <button
              disabled={formDisabled}
              className="pressable h-11 rounded-md px-5 text-ink ring-1 ring-line disabled:opacity-60"
              type="button"
              onClick={() =>
                setPreview({
                  title: title.trim(),
                  excerpt: excerpt.trim(),
                  html: sanitize(editorRef.current?.getHtml() ?? ''),
                })
              }
            >
              Preview
            </button>
            <button
              disabled={formDisabled || importing}
              className="pressable h-11 rounded-md px-5 text-ink ring-1 ring-line disabled:opacity-60"
              type="button"
              onClick={() => pdfRef.current?.click()}
            >
              {importing ? 'Importing…' : 'Import PDF'}
            </button>
            {postId && status === 'draft' && (
              <button
                disabled={formDisabled || reimporting}
                className="pressable h-11 rounded-md px-5 text-ink ring-1 ring-line disabled:opacity-60"
                type="button"
                onClick={() => reimportRef.current?.click()}
              >
                {reimporting ? 'Re-importing…' : 'Re-import PDF'}
              </button>
            )}
            {postId && status !== 'draft' && wantStatus === 'draft' && (
              <span className="text-[12.5px] text-ink-3">Save draft keeps this post {status}.</span>
            )}
            {!canPublish && (
              <span className="text-[12.5px] text-ink-3">You can save drafts; publishing needs the publish permission.</span>
            )}
            <DraftKeptLine draft={draft} />
          </div>
          <input
            ref={pdfRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              void onImportPdf(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            ref={reimportRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              void onReimportPdf(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </form>

        {postId && <CoauthorsPanel postId={postId} disabled={formDisabled} />}
        {postId && (
          <RevisionsPanel
            postId={postId}
            disabled={formDisabled}
            onRestore={(r) => {
              applyText(r);
              draft.touch();
              toast.success('Revision restored into the editor. Save to keep it.');
            }}
          />
        )}
      </div>

      <Modal
        open={preview != null}
        onOpenChange={(o) => {
          if (!o) setPreview(null);
        }}
        size="lg"
        title={preview?.title || 'Untitled'}
        description={preview?.excerpt || undefined}
        footer={
          <Button
            variant="primary"
            onClick={() => {
              setPreview(null);
              editorRef.current?.focus();
            }}
          >
            Back to editor
          </Button>
        }
      >
        {preview ? (
          preview.html.replace(/<[^>]+>/g, '').trim() ? (
            <div className="prose" dangerouslySetInnerHTML={{ __html: preview.html }} />
          ) : (
            <p className="text-[14px] text-ink-3">Nothing to preview yet.</p>
          )
        ) : null}
      </Modal>
    </div>
  );
}

/* ─── Co-authors ───────────────────────────────────────────────────── */

function CoauthorsPanel({ postId, disabled }: { postId: string; disabled?: boolean }) {
  const confirm = useConfirm();
  const [list, setList] = useState<Coauthor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [adding, setAdding] = useState(false);
  const [candidates, setCandidates] = useState<{ id: string; username: string }[]>([]);

  const load = useCallback(() => {
    getCoauthors(postId)
      .then(setList)
      .catch((e) => setError(errorMessage(e, 'Could not load co-authors.')));
  }, [postId]);

  useEffect(() => {
    load();
  }, [load]);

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
      toast.success(await inviteCoauthor(postId, name));
      setUsername('');
      load();
    } catch (err) {
      toast.error(errorMessage(err, 'Could not add that co-author.'));
    } finally {
      setAdding(false);
    }
  };

  const remove = async (c: Coauthor) => {
    const { ok } = await confirm({
      title: 'Remove this co-author?',
      body: `@${c.username} will no longer be able to edit this post.`,
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await removeCoauthor(postId, c.userId);
      toast.success('Co-author removed.');
      load();
    } catch (err) {
      toast.error(errorMessage(err, 'Could not remove that co-author.'));
    }
  };

  return (
    <section className="space-y-3">
      <h3 className="text-[15px] font-medium text-ink">Co-authors</h3>
      {error ? (
        <p role="alert" className="text-[13px] text-danger">{error}</p>
      ) : !list ? (
        <p className="text-[13px] text-ink-3">Loading co-authors…</p>
      ) : list.length === 0 ? (
        <p className="text-[13px] text-ink-3">No co-authors yet.</p>
      ) : (
        <ul className="space-y-2">
          {list.map((c) => (
            <li key={c.userId} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[13.5px]">
              <span className="min-w-0 flex-1 truncate text-ink">
                @{c.username}
                {c.displayName && c.displayName !== c.username && <span className="text-ink-3"> · {c.displayName}</span>}
              </span>
              <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-3">{c.status}</span>
              {!disabled && (
                <button type="button" className="text-sm text-ink-2 hover:text-ink" onClick={() => void remove(c)}>
                  Remove
                </button>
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
            placeholder="Invite by username…"
            list="contributor-coauthor-candidates"
            autoComplete="off"
            aria-label="Co-author username"
            className={`${field} h-10`}
          />
          <datalist id="contributor-coauthor-candidates">
            {candidates.map((c) => (
              <option key={c.id} value={c.username} />
            ))}
          </datalist>
          <button type="submit" disabled={adding || !username.trim()} className="pressable h-10 shrink-0 rounded-md px-4 text-sm text-ink ring-1 ring-line disabled:opacity-60">
            Invite
          </button>
        </form>
      )}
    </section>
  );
}

/* ─── Revisions ────────────────────────────────────────────────────── */

function RevisionsPanel({
  postId,
  disabled,
  onRestore,
}: {
  postId: string;
  disabled?: boolean;
  onRestore: (r: RestorableContent) => void;
}) {
  const confirm = useConfirm();
  const [list, setList] = useState<RevisionSummary[] | null>(null);
  const [detail, setDetail] = useState<RevisionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const load = useCallback(() => {
    getRevisions(postId)
      .then(setList)
      .catch(() => setList([]));
  }, [postId]);

  useEffect(() => {
    load();
  }, [load]);

  const open = async (r: RevisionSummary) => {
    setLoadingDetail(true);
    try {
      setDetail(await getRevision(postId, r.id));
    } catch (e) {
      toast.error(errorMessage(e, 'Could not load that revision.'));
    } finally {
      setLoadingDetail(false);
    }
  };

  const restore = async () => {
    if (!detail) return;
    const { ok } = await confirm({
      title: 'Restore this revision?',
      body: 'Its title, content, excerpt, categories and tags are loaded into the editor, replacing what is there now. The cover image, status and publish date stay as they are. Nothing changes on the site until you save.',
      confirmLabel: 'Restore',
    });
    if (!ok) return;
    onRestore(detail.restorable);
    setDetail(null);
  };

  return (
    <section className="space-y-3">
      <h3 className="text-[15px] font-medium text-ink">Revisions</h3>
      <p className="text-[12.5px] text-ink-3">Who changed what — snapshots are saved on each edit.</p>
      {!list ? (
        <p className="text-[13px] text-ink-3">Loading revisions…</p>
      ) : list.length === 0 ? (
        <p className="text-[13px] text-ink-3">No revisions yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {list.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => void open(r)}
                className="pressable w-full rounded-xl bg-surface-2 px-3 py-2 text-left text-[13px] ring-1 ring-line hover:ring-line-strong"
              >
                <span className="block truncate text-ink">
                  #{r.number} · {r.title || 'Untitled'}
                </span>
                <span className="block truncate text-[12px] text-ink-3">
                  {r.editor} · {formatDate(r.createdAt)}
                  {r.changedFields.length ? ` · ${r.changedFields.join(', ')}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {loadingDetail && <p className="text-[13px] text-ink-3">Loading revision…</p>}
      {detail && (
        <Modal
          open
          onOpenChange={(o) => !o && setDetail(null)}
          size="xl"
          title={`Save #${detail.number}`}
          description={`${detail.editor} · ${formatDate(detail.createdAt)} · before → ${detail.compareLabel.toLowerCase()}`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDetail(null)}>
                Close
              </Button>
              {!disabled && (
                <Button onClick={() => void restore()}>
                  Restore the version before this save
                </Button>
              )}
            </>
          }
        >
          <div className="space-y-4">
            <RevisionChanges fields={detail.diff} />
            {detail.contentHtml && <RevisionSnapshot html={sanitize(detail.contentHtml)} />}
          </div>
        </Modal>
      )}
    </section>
  );
}
