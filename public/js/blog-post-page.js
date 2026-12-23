/**
 * Shared client logic for the blog post page.
 *
 * Loaded by BOTH public/blog-post.html and views/blog-post.ejs, BEFORE
 * /js/blog-post-actions.js (which delegates data-action clicks to the
 * window.* functions defined here). The edit-post modal + Quill editor
 * (initBlogPostEditor, openEditPostModal, submitEditPostForm,
 * closeEditPostModal, divider/emoji/image toolbar, safe content loader) live
 * here. Page-specific bootstrap (loadBlogPost, renderPost, coauthor wiring,
 * comment form init) stays inline in each page; submitEditPostForm calls the
 * page's global loadBlogPost() after a successful save.
 *
 * This is a classic (non-module) script: top-level function declarations
 * become window.* globals, and the top-level `let`/`const` state below is
 * shared with the inline page scripts through the global lexical scope.
 * Do NOT redeclare these names in the inline scripts.
 */

// --- Comment / edit-post shared state ---
let currentCommentSort = 'replies';
const COMMENTS_PAGE_SIZE = 10;
let commentsState = { list: [], total: 0, hasMore: false };
const DELETED_BY_USER_LABEL = 'Deleted by user';
const REMOVED_BY_MODERATOR_LABEL = 'Removed by moderator';
let blogPostQuillEditor = null;
let editPostRemoveImageFlag = false;

// Toast alert that degrades gracefully when the toast/auth-prompt helpers are absent.
async function blogToastAlert(message, options) {
    if (window.authPrompt && typeof window.authPrompt.toastAlertSafe === 'function') {
        return window.authPrompt.toastAlertSafe(message, options);
    }
    if (window.toast && typeof window.toast.alert === 'function') {
        return window.toast.alert(message);
    }
}

function setCommentSort(sort) {
    currentCommentSort = sort;
    const select = document.getElementById('comment-sort-select');
    if (select && select.value !== sort) select.value = sort;
    document.querySelectorAll('.comment-filter-btn').forEach(btn => {
        const isActive = btn.getAttribute('data-sort') === sort;
        btn.classList.toggle('active', isActive);
        if (isActive) {
            btn.classList.remove('btn-outline');
            btn.classList.add('btn-primary');
        } else {
            btn.classList.remove('btn-primary');
            btn.classList.add('btn-outline');
        }
    });
    loadComments();
}

function isContentEffectivelyEmpty(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return true;
    const stripped = raw.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').trim();
    return stripped === '';
}

function isCommentDeleted(comment) {
    if (!comment) return false;
    if (comment.deleted_by_moderator === true) return true;
    if (comment.deleted_by_moderator_at != null && comment.deleted_by_moderator_at !== '') return true;
    if (comment.deleted_by_user === true) return true;
    if (comment.deleted_by_user_at != null && comment.deleted_by_user_at !== '') return true;
    return comment.id != null && isContentEffectivelyEmpty(comment.content);
}

function getCommentDeletionLabel(comment) {
    if (comment && comment.deletion_label) return String(comment.deletion_label);
    if (comment && (comment.deleted_by_moderator === true || (comment.deleted_by_moderator_at != null && comment.deleted_by_moderator_at !== ''))) {
        return REMOVED_BY_MODERATOR_LABEL;
    }
    return DELETED_BY_USER_LABEL;
}

function deletedCommentBodyHtml(comment, commentIdNum, tagName, className) {
    const label = escapeHtml(getCommentDeletionLabel(comment));
    return `<${tagName} class="${className} comment-deleted-by-user" id="comment-text-${commentIdNum}"><span class="comment-deleted-label">${label}</span></${tagName}>`;
}

function renderCommentBody(comment, commentIdNum, tagName, className) {
    if (isCommentDeleted(comment)) {
        return deletedCommentBodyHtml(comment, commentIdNum, tagName, className);
    }
    const editedTag = comment.updated_at && comment.updated_at !== comment.created_at
        ? ' <span class="edited-tag fs-0-75 text-muted f-italic">(edited)</span>' : '';
    const bodyHtml = renderCommentContent(comment.content) + editedTag;
    const visible = bodyHtml.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').trim();
    if (!visible && comment.id != null) {
        return deletedCommentBodyHtml(comment, commentIdNum, tagName, className);
    }
    return `<${tagName} class="${className}" id="comment-text-${commentIdNum}">${bodyHtml}</${tagName}>`;
}

function isTopLevelComment(comment) {
    const p = comment.parent_id;
    return p == null || p === '' || p === 0 || p === '0';
}

function getBlogCurrentUser() {
    if (window.currentUser) return window.currentUser;
    if (window.authManager) {
        if (typeof window.authManager.getCurrentUser === 'function') {
            const u = window.authManager.getCurrentUser();
            if (u) return u;
        }
        if (window.authManager.currentUser) return window.authManager.currentUser;
    }
    return null;
}

async function syncBlogAuthUser() {
    if (window.currentUser) return window.currentUser;
    if (!window.authManager) return null;
    try {
        if (typeof window.authManager.loadCurrentUser === 'function') {
            await window.authManager.loadCurrentUser();
        }
    } catch (_) { /* ignore */ }
    const u = getBlogCurrentUser();
    if (u) window.currentUser = u;
    return u;
}

function commentActionButtons(comment, commentIdNum, isReply) {
    const me = getBlogCurrentUser();
    const commentUserId = comment.user_id != null ? comment.user_id : comment.userId;
    const isOwn = me && commentUserId != null && Number(me.id) === Number(commentUserId);
    const deleted = isCommentDeleted(comment);
    const canEdit = isOwn && !deleted;
    const canDelete = me && !deleted && (
        isOwn ||
        me.is_admin ||
        Number(me.id) === Number(window.currentPost?.author_id)
    );
    if (!canEdit && !canDelete) return '';
    const editBtn = canEdit
        ? `<button type="button" class="edit-comment-btn bg-none b-none text-muted cursor-pointer p-2-6 fs-0-8" data-action="start-edit-comment" data-comment-id="${commentIdNum}" aria-label="Edit ${isReply ? 'reply' : 'comment'}"><i class="fas fa-pencil-alt"></i></button>`
        : '';
    const deleteBtn = canDelete
        ? `<button type="button" class="delete-comment-btn" data-action="delete-comment" data-comment-id="${commentIdNum}" aria-label="Delete ${isReply ? 'reply' : 'comment'}"><i class="fas fa-trash"></i></button>`
        : '';
    return `<div class="comment-action-btns">${editBtn}${deleteBtn}</div>`;
}

function editCommentMaxLength(comment) {
    return comment && !isTopLevelComment(comment) ? 500 : 1000;
}

function editCommentFormHtml(comment, commentIdNum, isReply) {
    if (isCommentDeleted(comment)) return '';
    const maxLen = isReply ? 500 : 1000;
    const rows = isReply ? 2 : 3;
    return `
        <div class="edit-comment-form d-none" id="edit-form-${commentIdNum}">
            <textarea class="reply-textarea" id="edit-textarea-${commentIdNum}" maxlength="${maxLen}" rows="${rows}">${escapeHtml(comment.content)}</textarea>
            <div class="reply-actions m-t-4">
                <button type="button" class="btn btn-sm btn-primary" data-action="save-edit-comment" data-comment-id="${commentIdNum}">Save</button>
                <button type="button" class="btn btn-sm btn-outline" data-action="cancel-edit-comment" data-comment-id="${commentIdNum}">Cancel</button>
            </div>
        </div>`;
}

// Function to render comments recursively (wall-style condensed layout)
function renderComments(comments, parentId = null) {
    const filteredComments = comments.filter(comment => {
        const p = comment.parent_id;
        if (parentId == null) return isTopLevelComment(comment);
        return p != null && (Number(p) === Number(parentId) || p === parentId);
    });

    if (filteredComments.length === 0) return '';

    return filteredComments.map(comment => {
        const replies = renderComments(comments, comment.id);
        const isReply = parentId !== null;
        const deleted = isCommentDeleted(comment);
        const authorName = comment.first_name || comment.username || 'User';
        // Normalize / harden every user-controlled value BEFORE interpolating
        // it back into a template that will be handed to innerHTML. Without
        // this, any `"`/`<`/`'` in the DB row breaks out of the attribute.
        const commentIdNum = Number(comment.id) || 0;
        const rawUserSegment = String(comment.username || comment.user_id || '');
        const profileUrl = '/user/' + encodeURIComponent(rawUserSegment);
        const rawAvatar = String(comment.avatar || '');
        const isSafeAvatar = rawAvatar && /^(https?:|\/)/i.test(rawAvatar) && !/["'<>\s]/.test(rawAvatar);
        const avatarHtml = isSafeAvatar
            ? `<img src="${escapeHtml(rawAvatar)}" alt="" data-fallback-icon="user">`
            : `<i class="fas fa-user"></i>`;
        const safeCreatedAt = escapeHtml(String(comment.created_at || ''));
        const safeCreatedDate = escapeHtml(new Date(comment.created_at).toLocaleDateString());

        if (isReply) {
            return `
                <div class="comment comment-reply" data-comment-id="${commentIdNum}">
                    <a href="${escapeHtml(profileUrl)}" class="reply-avatar-link">
                        <div class="reply-avatar">${avatarHtml}</div>
                    </a>
                    <div class="reply-content">
                        <header class="reply-header">
                            <div class="reply-meta">
                                <a href="${escapeHtml(profileUrl)}" class="author-name">${escapeHtml(authorName)}</a>
                                <a href="${escapeHtml(profileUrl)}" class="author-username">@${escapeHtml(String(comment.username || ''))}</a>
                            </div>
                            <div class="message-header-end">
                                <time class="comment-date" datetime="${safeCreatedAt}">${safeCreatedDate}</time>
                                ${commentActionButtons(comment, commentIdNum, true)}
                            </div>
                        </header>
                        ${renderCommentBody(comment, commentIdNum, 'div', 'reply-text')}
                        ${editCommentFormHtml(comment, commentIdNum, true)}
                        ${deleted ? '' : `
                        <div class="comment-votes">
                            <button type="button" class="vote-btn vote-up ${comment.user_vote === 'up' ? 'active' : ''}" data-action="vote-comment" data-comment-id="${commentIdNum}" data-vote="up" title="Upvote">
                                <i class="fas fa-arrow-up"></i>
                                <span class="vote-count" id="upvotes-${commentIdNum}">${Number(comment.upvotes) || 0}</span>
                            </button>
                            <button type="button" class="vote-btn vote-down ${comment.user_vote === 'down' ? 'active' : ''}" data-action="vote-comment" data-comment-id="${commentIdNum}" data-vote="down" title="Downvote">
                                <i class="fas fa-arrow-down"></i>
                                <span class="vote-count" id="downvotes-${commentIdNum}">${Number(comment.downvotes) || 0}</span>
                            </button>
                        </div>`}
                    </div>
                </div>
            `;
        }

        return `
            <div class="comment blog-comment" data-comment-id="${commentIdNum}">
                <a href="${escapeHtml(profileUrl)}" class="message-avatar-link">
                    <div class="message-avatar">${avatarHtml}</div>
                </a>
                <div class="message-content">
                    <header class="message-header">
                        <div class="message-meta">
                            <a href="${escapeHtml(profileUrl)}" class="author-name">${escapeHtml(authorName)}</a>
                            <a href="${escapeHtml(profileUrl)}" class="author-username">@${escapeHtml(String(comment.username || ''))}</a>
                        </div>
                        <div class="message-header-end">
                            <time class="comment-date" datetime="${safeCreatedAt}">${safeCreatedDate}</time>
                            ${commentActionButtons(comment, commentIdNum, false)}
                        </div>
                    </header>
                    ${renderCommentBody(comment, commentIdNum, 'div', 'message-text')}
                    ${editCommentFormHtml(comment, commentIdNum, false)}
                    ${deleted ? '' : `
                    <div class="message-actions">
                        <div class="comment-votes">
                            <button type="button" class="vote-btn vote-up ${comment.user_vote === 'up' ? 'active' : ''}" data-action="vote-comment" data-comment-id="${commentIdNum}" data-vote="up" title="Upvote">
                                <i class="fas fa-arrow-up"></i>
                                <span class="vote-count" id="upvotes-${commentIdNum}">${Number(comment.upvotes) || 0}</span>
                            </button>
                            <button type="button" class="vote-btn vote-down ${comment.user_vote === 'down' ? 'active' : ''}" data-action="vote-comment" data-comment-id="${commentIdNum}" data-vote="down" title="Downvote">
                                <i class="fas fa-arrow-down"></i>
                                <span class="vote-count" id="downvotes-${commentIdNum}">${Number(comment.downvotes) || 0}</span>
                            </button>
                        </div>
                         ${isCommentsLocked(window.currentPost && window.currentPost.comments_locked) ? '' : `
                         <button type="button" class="btn btn-sm btn-outline reply-btn" data-action="show-reply-form" data-comment-id="${commentIdNum}">
                             <i class="fas fa-reply"></i> Reply
                         </button>
                         `}
                    </div>`}
                    <div class="reply-form d-none" id="reply-form-${commentIdNum}">
                        <textarea class="reply-textarea" placeholder="Write a reply..." maxlength="500" rows="2"></textarea>
                        <div class="reply-actions">
                            <span class="char-count">0/500</span>
                            <button type="button" class="btn btn-sm btn-primary" data-action="post-reply" data-comment-id="${commentIdNum}">Post Reply</button>
                            <button type="button" class="btn btn-sm btn-outline" data-action="hide-reply-form" data-comment-id="${commentIdNum}">Cancel</button>
                        </div>
                    </div>
                    ${replies ? `<div class="message-replies">${replies}</div>` : ''}
                </div>
            </div>
        `;
    }).join('');
}

// Escape for safe use in BOTH text-node and double-quoted attribute
// contexts. `textContent → innerHTML` leaves `"` unescaped, which would
// let a stored `"` break out of href="..."/src="..." sinks above.
function escapeHtml(text) {
    return String(text == null ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function wrapBlogPostTables(root) {
    const scope = root || document;
    scope.querySelectorAll('.post-content table').forEach((table) => {
        if (table.parentElement && table.parentElement.classList.contains('table-scroll')) return;
        const wrap = document.createElement('div');
        wrap.className = 'table-scroll';
        table.parentNode.insertBefore(wrap, table);
        wrap.appendChild(table);
    });
}

function normalizePostImageUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('//')) return '';
    if (value.startsWith('/')) return value;
    if (/^uploads\//i.test(value)) return `/${value}`;
    return `/uploads/${value.replace(/^\/+/, '')}`;
}

function formatInlinePostSaveError(data, fallback = 'Failed to update post') {
    if (!data || typeof data !== 'object') return fallback;
    if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
    if (Array.isArray(data.errors) && data.errors.length) {
        const parts = data.errors
            .map((e) => (e && (e.msg || e.message)) || '')
            .map((s) => String(s).trim())
            .filter(Boolean);
        if (parts.length) return [...new Set(parts)].join(' ');
    }
    if (typeof data.error === 'string' && data.error.trim()) return data.error.trim();
    return fallback;
}

// Render comment content: supports **bold**, *italic*, `code`, [text](url)
// and @mentions. Escapes all raw text first to prevent XSS.
function renderCommentContent(raw) {
    if (!raw) return '';
    // Escape the raw string first
    let safe = escapeHtml(String(raw));
    // **bold**
    safe = safe.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    // *italic* (single star, not inside **)  
    safe = safe.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');
    // `code`
    safe = safe.replace(/`([^`]+)`/g, '<code class="comment-inline-code">$1</code>');
    // [text](url) — only allow http/https/mailto URLs
    safe = safe.replace(/\[([^\]]{1,200})\]\((https?:\/\/[^)\s]{1,500}|mailto:[^)\s]{1,300})\)/g,
        (_, linkText, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer nofollow" class="comment-link">${linkText}</a>`);
    // @mentions
    if (window.mentionSystem && window.mentionSystem.processMentions) {
        safe = window.mentionSystem.processMentions(safe);
    }
    return safe;
}

// ── Comment toolbar helpers ─────────────────────────────────────────────
function ctbWrap(prefix, suffix) {
    const ta = document.getElementById('comment-content');
    if (!ta) return;
    const start = ta.selectionStart;
    const end   = ta.selectionEnd;
    const sel   = ta.value.slice(start, end);
    const replacement = prefix + (sel || 'text') + suffix;
    ta.setRangeText(replacement, start, end, 'select');
    // Reselect just the inner text (skip the markers)
    ta.selectionStart = start + prefix.length;
    ta.selectionEnd   = start + prefix.length + (sel || 'text').length;
    ta.focus();
    ta.dispatchEvent(new Event('input'));
}

function ctbLink() {
    const ta = document.getElementById('comment-content');
    if (!ta) return;
    const start = ta.selectionStart;
    const end   = ta.selectionEnd;
    const sel   = ta.value.slice(start, end) || 'link text';
    // Show a simple inline link dialog
    const url = window.prompt('Enter URL (must start with https://):', 'https://');
    if (!url || !/^https?:\/\//i.test(url)) return;
    const replacement = '[' + sel + '](' + url + ')';
    ta.setRangeText(replacement, start, end, 'end');
    ta.focus();
    ta.dispatchEvent(new Event('input'));
}

function ctbEmoji() {
    const btn = document.getElementById('ctb-emoji');
    const ta = document.getElementById('comment-content');
    if (!btn || !ta || !window.openEmojiPicker) return;
    window.openEmojiPicker(btn, (emoji) => {
        const start = ta.selectionStart;
        ta.setRangeText(emoji, start, ta.selectionEnd, 'end');
        ta.focus();
        ta.dispatchEvent(new Event('input'));
    }, { input: ta });
}

// Function to vote on a comment (up/down — requires account)
async function voteComment(commentId, type) {
    if (!(await window.authPrompt.ensureSignedIn('You need an account to vote on comments.'))) return;

    try {
        const response = await fetch(`/api/comments/${commentId}/vote`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest'
            },
            credentials: 'same-origin',
            body: JSON.stringify({ type })
        });

        if (response.ok) {
            const data = await response.json();
            const upBtn = document.querySelector(`.comment[data-comment-id="${commentId}"] .vote-up`);
            const downBtn = document.querySelector(`.comment[data-comment-id="${commentId}"] .vote-down`);
            const upCount = document.getElementById(`upvotes-${commentId}`);
            const downCount = document.getElementById(`downvotes-${commentId}`);

            if (data.action === 'removed') {
                // Toggle off — remove active from whichever was active
                if (upBtn) upBtn.classList.remove('active');
                if (downBtn) downBtn.classList.remove('active');
                if (type === 'up' && upCount) upCount.textContent = Math.max(0, parseInt(upCount.textContent) - 1);
                if (type === 'down' && downCount) downCount.textContent = Math.max(0, parseInt(downCount.textContent) - 1);
            } else if (data.action === 'added') {
                if (type === 'up') {
                    if (upBtn) upBtn.classList.add('active');
                    if (downBtn) downBtn.classList.remove('active');
                    if (upCount) upCount.textContent = parseInt(upCount.textContent) + 1;
                } else {
                    if (downBtn) downBtn.classList.add('active');
                    if (upBtn) upBtn.classList.remove('active');
                    if (downCount) downCount.textContent = parseInt(downCount.textContent) + 1;
                }
            } else if (data.action === 'updated') {
                // Switched vote
                if (type === 'up') {
                    if (upBtn) upBtn.classList.add('active');
                    if (downBtn) downBtn.classList.remove('active');
                    if (upCount) upCount.textContent = parseInt(upCount.textContent) + 1;
                    if (downCount) downCount.textContent = Math.max(0, parseInt(downCount.textContent) - 1);
                } else {
                    if (downBtn) downBtn.classList.add('active');
                    if (upBtn) upBtn.classList.remove('active');
                    if (downCount) downCount.textContent = parseInt(downCount.textContent) + 1;
                    if (upCount) upCount.textContent = Math.max(0, parseInt(upCount.textContent) - 1);
                }
            }
        } else {
            const err = await response.json().catch(() => ({}));
            await window.authPrompt.handleRestrictedApiError(response, err, 'You need an account to vote on comments.');
        }
    } catch (_) {
        if (window.toast) window.toast.error('Failed to vote');
    }
}

// --- Comment editing functions ---
function startEditComment(commentId) {
    const textEl = document.getElementById(`comment-text-${commentId}`);
    const formEl = document.getElementById(`edit-form-${commentId}`);
    if (textEl) {
        textEl.classList.add('d-none');
    }
    if (formEl) {
        formEl.classList.add('d-block');
        formEl.classList.remove('d-none');
    }
}

function cancelEditComment(commentId) {
    const textEl = document.getElementById(`comment-text-${commentId}`);
    const formEl = document.getElementById(`edit-form-${commentId}`);
    if (textEl) {
        textEl.classList.add('d-block');
        textEl.classList.remove('d-none');
    }
    if (formEl) {
        formEl.classList.add('d-none');
    }
}

async function saveEditComment(commentId) {
    const textarea = document.getElementById(`edit-textarea-${commentId}`);
    if (!textarea) return;
    const content = textarea.value.trim();
    if (!content) {
        if (window.toast) window.toast.warning('Comment cannot be empty');
        return;
    }
    const comment = commentsState.list.find(c => Number(c.id) === Number(commentId));
    const maxLen = editCommentMaxLength(comment);
    if (content.length > maxLen) {
        if (window.toast) window.toast.warning(`Must be ${maxLen} characters or less`);
        return;
    }
    if (!(await window.authPrompt.ensureSignedIn('You need an account to edit comments.'))) return;
    try {
        const response = await fetch(`/api/comments/${commentId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            credentials: 'same-origin',
            body: JSON.stringify({ content })
        });
        if (response.ok) {
            if (window.toast) window.toast.success('Comment updated');
            loadComments();
        } else {
            const err = await response.json().catch(() => ({}));
            if (response.status === 401 || response.status === 403) {
                await window.authPrompt.handleRestrictedApiError(response, err, 'You need an account to edit comments.');
            } else if (window.toast) {
                window.toast.error(err.message || 'Failed to update comment');
            }
        }
    } catch (_) {
        if (window.toast) window.toast.error('Failed to update comment');
    }
}

// Function to handle reactions
async function handleReaction(reactionType, postId) {
    if (!(await window.authPrompt.ensureSignedIn('You need an account to use reactions.'))) return;

    try {
        const response = await fetch(`/api/posts/${postId}/reactions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest'
            },
            credentials: 'same-origin',
            body: JSON.stringify({ reactionType: reactionType })
        });

        if (response.ok) {
            const result = await response.json();
            updateReactionUI(reactionType, postId, result.action);
        } else {
            const error = await response.json().catch(() => ({}));
            await window.authPrompt.handleRestrictedApiError(response, error, 'You need an account to use reactions.');
        }
    } catch (_) {
        await blogToastAlert('Failed to add reaction');
    }
}

// Function to update reaction UI
function updateReactionUI(reactionType, postId, action) {
    const targetBtn = document.querySelector(`[data-reaction="${reactionType}"]`);
    if (targetBtn) {
        if (action === 'added') {
            targetBtn.classList.add('active');
            // Increment count
            const countElement = targetBtn.querySelector('.reaction-count');
            if (countElement) {
                const currentCount = parseInt(countElement.textContent) || 0;
                countElement.textContent = currentCount + 1;
            }
        } else if (action === 'removed') {
            targetBtn.classList.remove('active');
            // Decrement count
            const countElement = targetBtn.querySelector('.reaction-count');
            if (countElement) {
                const currentCount = parseInt(countElement.textContent) || 0;
                countElement.textContent = Math.max(0, currentCount - 1);
            }
        }
    }
}

// Function to load reaction counts
function applyReactionCounts(data) {
    if (!data || !data.reactions) return;
    Object.keys(data.reactions).forEach(type => {
        const countElement = document.getElementById(`${type}-count`);
        if (countElement) countElement.textContent = data.reactions[type];
    });
    document.querySelectorAll('.reaction-btn').forEach(btn => {
        const reactionType = btn.getAttribute('data-reaction');
        if (data.userReactions && data.userReactions.includes(reactionType)) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
}

async function loadReactionCounts(postId, responsePromise) {
    try {
        const response = responsePromise
            ? await responsePromise
            : await fetch(`/api/posts/${postId}/reactions`, {
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin'
        });
        if (response.ok) {
            applyReactionCounts(await response.json());
        }
    } catch (_) {
        // Silently fail — reaction counts are not critical
    }
}

// Function to show reply form (requires sign-in before composing)
async function showReplyForm(commentId) {
    if (isCommentsLocked(window.currentPost && window.currentPost.comments_locked)) {
        if (window.toast && window.toast.error) window.toast.error('Comments are locked on this post');
        return;
    }
    if (!(await window.authPrompt.ensureSignedIn('You need an account to reply to comments.'))) return;
    const replyForm = document.getElementById(`reply-form-${commentId}`);
    if (replyForm) {
        replyForm.classList.remove('d-none');
        replyForm.classList.add('d-block');
        const textarea = replyForm.querySelector('.reply-textarea');
        const charCount = replyForm.querySelector('.char-count');
        if (textarea && charCount && !textarea.dataset.charCountBound) {
            textarea.dataset.charCountBound = '1';
            textarea.addEventListener('input', function onReplyInput() {
                charCount.textContent = `${this.value.length}/500`;
            });
        }
        if (textarea) textarea.focus();
    }
}

// Function to hide reply form
function hideReplyForm(commentId) {
    const replyForm = document.getElementById(`reply-form-${commentId}`);
    if (replyForm) {
        replyForm.classList.add('d-none');
        replyForm.classList.remove('d-block');
        const ta = replyForm.querySelector('.reply-textarea');
        const cc = replyForm.querySelector('.char-count');
        if (ta) ta.value = '';
        if (cc) cc.textContent = '0/500';
    }
}

// Function to post reply
async function postReply(commentId) {
    if (isCommentsLocked(window.currentPost && window.currentPost.comments_locked)) {
        if (window.toast && window.toast.error) window.toast.error('Comments are locked on this post');
        return;
    }
    const replyForm = document.getElementById(`reply-form-${commentId}`);
    const textarea = replyForm && replyForm.querySelector('.reply-textarea');
    if (!textarea) return;
    const content = textarea.value.trim();

    if (!content) {
        await blogToastAlert('Please enter a reply.', { title: 'Reply' });
        return;
    }

    if (!(await window.authPrompt.ensureSignedIn('You need an account to post a reply.'))) return;

    try {
        // Process mentions in reply text
        const mentions = window.mentionSystem ? window.mentionSystem.extractMentions(content) : [];

        const response = await fetch(`/api/comments/${commentId}/replies`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest'
            },
            credentials: 'same-origin',
            body: JSON.stringify({ 
                content: content,
                mentions: mentions
            })
        });

        if (response.ok) {
            hideReplyForm(commentId);
            loadComments(); // Reload comments
        } else {
            const error = await response.json().catch(() => ({}));
            await window.authPrompt.handleRestrictedApiError(response, error, 'You need an account to post a reply.');
        }
    } catch (_) {
        await blogToastAlert('Failed to post reply');
    }
}

// Function to delete comment
async function deleteComment(commentId) {
    const comment = commentsState.list.find(c => Number(c.id) === Number(commentId));
    const isOwn = window.currentUser && comment && Number(window.currentUser.id) === Number(comment.user_id);
    const isModeratorDelete = window.currentUser && comment && !isOwn && (
        window.currentUser.is_admin ||
        Number(window.currentUser.id) === Number(window.currentPost?.author_id)
    );
    const confirmMsg = isModeratorDelete
        ? 'Remove this comment for everyone? It will show as removed by a moderator.'
        : 'Delete this comment? It will show as deleted by you.';
    const confirmed = window.toast && window.toast.confirm
        ? await window.toast.confirm(confirmMsg, {
            title: isModeratorDelete ? 'Remove comment' : 'Delete comment',
            confirmText: isModeratorDelete ? 'Remove' : 'Delete',
            cancelText: 'Cancel'
        })
        : window.confirm(confirmMsg);
    if (!confirmed) return;

    try {
        const response = await fetch(`/api/comments/${commentId}`, {
            method: 'DELETE',
            headers: {
                'X-Requested-With': 'XMLHttpRequest'
            },
            credentials: 'same-origin'
        });

        if (response.ok) {
            loadComments(); // Reload comments
        } else {
            const error = await response.json().catch(() => ({}));
            await window.authPrompt.handleRestrictedApiError(response, error, 'You need an account to delete comments.');
        }
    } catch (_) {
        await blogToastAlert('Failed to delete comment');
    }
}

function applyCommentsData(data, append) {
    if (!data) return;
    if (!append) commentsState = { list: [], total: 0, hasMore: false };
    commentsState.list = append ? commentsState.list.concat(data.comments || []) : (data.comments || []);
    commentsState.total = data.total != null ? data.total : commentsState.list.length;
    commentsState.hasMore = !!data.hasMore;

    const commentsList = document.getElementById('comments-list');
    if (commentsList) commentsList.innerHTML = renderComments(commentsState.list);

    const loadMoreWrap = document.getElementById('comments-load-more');
    if (loadMoreWrap) {
        if (commentsState.hasMore) {
            loadMoreWrap.classList.remove('d-none');
            loadMoreWrap.classList.add('d-block');
        } else {
            loadMoreWrap.classList.add('d-none');
            loadMoreWrap.classList.remove('d-block');
        }
        const btn = loadMoreWrap.querySelector('.comments-next-btn');
        if (btn) btn.disabled = false;
    }
    const heading = document.getElementById('comments-heading');
    if (heading) heading.textContent = commentsState.total > 0 ? `Comments (${commentsState.total})` : 'Comments';
}

// Function to load comments (paginated; send auth so server can return your pending replies)
async function loadComments(append, responsePromise) {
    if (!append) {
        await syncBlogAuthUser();
    }
    const postId = window.location.pathname.split('/').pop();
    if (!append) commentsState = { list: [], total: 0, hasMore: false };
    const offset = append ? commentsState.list.filter(c => !c.parent_id).length : 0;
    try {
        const response = responsePromise
            ? await responsePromise
            : await fetch(
            `/api/posts/${postId}/comments?limit=${COMMENTS_PAGE_SIZE}&offset=${offset}&sort=${currentCommentSort}`,
            { credentials: 'same-origin' }
        );
        if (response.ok) {
            applyCommentsData(await response.json(), append);
        } else if (response.status === 401 || response.status === 403) {
            const err = await response.json().catch(() => ({}));
            const commentsList = document.getElementById('comments-list');
            if (commentsList && !append) {
                commentsList.textContent = '';
                const wrap = document.createElement('div');
                wrap.className = 'comments-signin-hint p-16 br-8 m-b-16';
                wrap.style.cssText = 'background:var(--card-bg, rgba(255,255,255,0.05)); border:1px solid rgba(255,255,255,0.08);';
                const p = document.createElement('p');
                p.className = 'm-0 m-b-12';
                p.textContent = 'Comments could not be loaded. You may need to sign in to view them.';
                const a = document.createElement('a');
                a.className = 'btn btn-primary btn-sm';
                a.href = window.authPrompt.loginRedirectUrl();
                a.textContent = 'Sign in';
                wrap.appendChild(p);
                wrap.appendChild(a);
                commentsList.appendChild(wrap);
            } else {
                await window.authPrompt.handleRestrictedApiError(response, err, 'Comments could not be loaded.');
            }
        }
    } catch (_) {
        const loadMoreWrap = document.getElementById('comments-load-more');
        if (loadMoreWrap) {
            const btn = loadMoreWrap && loadMoreWrap.querySelector('.comments-next-btn');
            if (btn) btn.disabled = false;
        }
    }
}

async function loadMoreComments() {
    const wrap = document.getElementById('comments-load-more');
    const btn = wrap && wrap.querySelector('.comments-next-btn');
    if (btn) btn.disabled = true;
    await loadComments(true);
}

function extractCategoryNames(items) {
    return (items || [])
        .map(item => item && (item.name || item.category || (typeof item === 'string' ? item : '')))
        .filter(Boolean);
}

async function loadEditPostCategories(selectedCategory = '') {
    const categorySelect = document.getElementById('editPostCategory');
    if (!categorySelect) return;

    let categories = [];

    try {
        const response = await fetch('/api/posts/categories/editor', {
            credentials: 'same-origin'
        });
        if (response.ok) {
            const data = await response.json();
            categories = extractCategoryNames(data.categories);
        }
    } catch (_) {}

    if (categories.length === 0) {
        try {
            const response = await fetch('/api/posts/categories/list', {
                credentials: 'same-origin'
            });
            if (response.ok) {
                const data = await response.json();
                categories = extractCategoryNames(data.categories);
            }
        } catch (_) {}
    }

    const uniqueCategories = Array.from(new Set(categories));
    categorySelect.innerHTML = '<option value="">Select a category</option>';

    uniqueCategories.forEach(name => {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        categorySelect.appendChild(option);
    });

    if (selectedCategory) {
        const hasSelected = Array.from(categorySelect.options).some(opt => opt.value === selectedCategory);
        if (!hasSelected) {
            const option = document.createElement('option');
            option.value = selectedCategory;
            option.textContent = selectedCategory;
            categorySelect.appendChild(option);
        }
        categorySelect.value = selectedCategory;
    }
}

function installBlogPasteScrollGuard(quill) {
    if (!quill || quill.__pasteScrollGuard) return;
    quill.__pasteScrollGuard = true;
    let lockedY = null;
    let unlockTimer = null;
    const pin = () => {
        if (lockedY == null) return;
        window.scrollTo(0, lockedY);
    };
    const lockScroll = () => {
        lockedY = window.scrollY || window.pageYOffset || 0;
        if (unlockTimer) clearTimeout(unlockTimer);
        unlockTimer = setTimeout(() => {
            pin();
            lockedY = null;
            unlockTimer = null;
        }, 120);
        pin();
        requestAnimationFrame(pin);
    };
    quill.root.addEventListener('paste', lockScroll, true);
    quill.root.addEventListener('drop', lockScroll, true);
    quill.on('text-change', (_d, _o, source) => {
        if (source === 'user' && lockedY != null) pin();
    });
    quill.on('selection-change', (range) => {
        if (range && lockedY != null) pin();
    });
    window.addEventListener('scroll', () => {
        if (lockedY == null) return;
        if (Math.abs((window.scrollY || 0) - lockedY) > 2) pin();
    }, { passive: true });
}

function normalizeEditPostImageUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('/uploads/')) return raw;
    if (raw.startsWith('uploads/')) return `/${raw}`;
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
    return `/uploads/${raw.replace(/^\/+/, '')}`;
}

function setEditPostImagePreview(url) {
    const preview = document.getElementById('editPostImagePreview');
    const removeBtn = document.getElementById('removeEditPostImageBtn');
    if (!preview) return;

    const src = normalizeEditPostImageUrl(url);
    if (src) {
        preview.textContent = '';
        const img = document.createElement('img');
        img.src = src;
        img.alt = 'Featured image';
        img.style.maxWidth = '100%';
        img.style.maxHeight = '180px';
        img.style.objectFit = 'cover';
        preview.appendChild(img);
        if (removeBtn) {
            removeBtn.classList.remove('d-none');
            removeBtn.classList.add('d-inline-flex');
        }
    } else {
        preview.innerHTML = '<i class="fas fa-image"></i><span>No image selected</span>';
        if (removeBtn) {
            removeBtn.classList.add('d-none');
            removeBtn.classList.remove('d-inline-flex');
        }
    }
}

function handleEditPostImageChange(event) {
    const file = event.target && event.target.files && event.target.files[0];
    const preview = document.getElementById('editPostImagePreview');
    const removeBtn = document.getElementById('removeEditPostImageBtn');
    if (!preview) return;

    editPostRemoveImageFlag = false;
    if (!file) {
        setEditPostImagePreview(window.currentPost && (window.currentPost.featured_image || window.currentPost.image_url));
        return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
        const result = e.target && e.target.result;
        preview.textContent = '';
        if (typeof result === 'string' && /^data:image\/[a-z0-9+.\-]+;base64,/i.test(result)) {
            const img = document.createElement('img');
            img.src = result;
            img.alt = 'Preview';
            img.style.maxWidth = '100%';
            img.style.maxHeight = '180px';
            img.style.objectFit = 'cover';
            preview.appendChild(img);
        }
        if (removeBtn) {
            removeBtn.classList.remove('d-none');
            removeBtn.classList.add('d-inline-flex');
        }
    };
    reader.readAsDataURL(file);
}

function removeEditPostImage() {
    const imageInput = document.getElementById('editPostImage');
    editPostRemoveImageFlag = true;
    if (imageInput) imageInput.value = '';
    setEditPostImagePreview('');
}

async function uploadEditorImage(file) {
    const formData = new FormData();
    formData.append('image', file);
    const response = await fetch('/api/posts/content-image', {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin',
        body: formData
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) {
        throw new Error(data.message || 'Image upload failed');
    }
    return data.url;
}

function isCommentsLocked(value) {
    return value === true || value === 1 || value === '1';
}

function applyCommentLockUI() {
    const locked = isCommentsLocked(window.currentPost && window.currentPost.comments_locked);
    const wrapper = document.getElementById('comment-form-wrapper');
    const overlay = document.getElementById('commentsLockedOverlay');
    const form = document.getElementById('comment-form');
    const textarea = document.getElementById('comment-content');
    if (!wrapper || !form) return;

    wrapper.classList.toggle('is-locked', locked);
    if (overlay) {
        overlay.classList.toggle('d-none', !locked);
        overlay.classList.toggle('d-flex', locked);
        overlay.setAttribute('aria-hidden', locked ? 'false' : 'true');
    }

    form.querySelectorAll('textarea, button, input, select').forEach((el) => {
        el.disabled = locked;
    });
    if (textarea) {
        textarea.readOnly = locked;
        textarea.tabIndex = locked ? -1 : 0;
        textarea.placeholder = locked
            ? 'Comments are locked on this post.'
            : 'Write a comment... (supports **bold**, *italic*, `code`, and [link](url))';
        if (locked) textarea.blur();
    }
}

// ── Edit-post modal + Quill editor (shared by blog-post.html and blog-post.ejs) ──

function initBlogPostEditor() {
    const editorElement = document.getElementById('editPostEditor');
    if (!editorElement || !window.Quill || blogPostQuillEditor) return;
    if (window.QuillDivider) window.QuillDivider.register(window.Quill);
    const toolbarConfig = window.QuillDivider && window.QuillDivider.defaultToolbar
        ? window.QuillDivider.defaultToolbar()
        : [
            [{ 'header': [1, 2, 3, false] }],
            ['bold', 'italic', 'underline', 'strike'],
            [{ 'color': [] }, { 'background': [] }],
            [{ 'list': 'ordered' }, { 'list': 'bullet' }],
            ['blockquote', 'code-block'],
            ['link', 'image'],
            ['clean']
        ];
    blogPostQuillEditor = new Quill('#editPostEditor', {
        theme: 'snow',
        modules: { toolbar: toolbarConfig }
    });
    if (window.QuillDivider) {
        window.QuillDivider.installExtendedToolbar(blogPostQuillEditor);
    }
    const toolbarModule = blogPostQuillEditor.getModule('toolbar');
    if (toolbarModule) {
        toolbarModule.addHandler('image', () => triggerEditorImagePicker());
    }
    ensureBlogEmojiToolbarButton();
    ensureBlogImageToolbarButton();
    installBlogPasteScrollGuard(blogPostQuillEditor);
}

function loadEditPostContentSafely(content) {
    if (!blogPostQuillEditor) return;
    let raw = typeof content === 'string' ? content : '';
    blogPostQuillEditor.setContents([]);
    if (!raw) return;

    // Handle nested/double-encoded JSON payloads safely.
    for (let i = 0; i < 2; i += 1) {
        try {
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.ops)) {
                const delta = window.QuillDivider
                    ? window.QuillDivider.normalizeDelta(parsed)
                    : parsed;
                blogPostQuillEditor.setContents(delta);
                return;
            }
            if (typeof parsed === 'string') {
                raw = parsed;
                continue;
            }
            break;
        } catch (_) {
            break;
        }
    }

    // HTML fallback (legacy/current DB format)
    blogPostQuillEditor.clipboard.dangerouslyPasteHTML(raw);
}

function ensureBlogEmojiToolbarButton() {
    if (!blogPostQuillEditor) return;
    const toolbar = blogPostQuillEditor.getModule('toolbar')?.container;
    if (!toolbar) return;
    if (toolbar.querySelector('.emoji-toolbar-btn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ql-formats emoji-toolbar-btn';
    btn.textContent = '\u{1F600}';
    btn.setAttribute('aria-label', 'Insert emoji');
    btn.addEventListener('click', () => insertEmojiIntoBlogEditor(btn));
    toolbar.appendChild(btn);
}

function insertEmojiIntoBlogEditor(toolbarBtn = null) {
    if (!blogPostQuillEditor) return;
    const insert = (picked) => {
        const range = blogPostQuillEditor.getSelection(true);
        const insertAt = range ? range.index : blogPostQuillEditor.getLength();
        blogPostQuillEditor.insertText(insertAt, picked, 'user');
        blogPostQuillEditor.setSelection(insertAt + picked.length, 0, 'user');
    };

    if (window.openEmojiPicker && toolbarBtn) {
        window.openEmojiPicker(toolbarBtn, insert);
        return;
    }

    const fallback = window.prompt('Enter emoji');
    if (fallback) insert(fallback);
}

function ensureBlogImageToolbarButton() {
    if (!blogPostQuillEditor) return;
    const toolbar = blogPostQuillEditor.getModule('toolbar')?.container;
    if (!toolbar) return;
    if (toolbar.querySelector('.manual-image-toolbar-btn')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ql-formats manual-image-toolbar-btn';
    btn.innerHTML = '<i class="fas fa-image"></i>';
    btn.setAttribute('aria-label', 'Insert image URL');
    btn.title = 'Insert image URL';
    btn.addEventListener('click', () => triggerEditorImagePicker());
    toolbar.appendChild(btn);
}

function triggerEditorImagePicker() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        await insertImageIntoBlogEditor(file);
    });
    input.click();
}

async function insertImageIntoBlogEditor(file) {
    if (!blogPostQuillEditor) return;
    try {
        let imageUrl = '';
        if (file) {
            imageUrl = await uploadEditorImage(file);
        } else {
            const url = window.prompt('Enter image URL (https://...)');
            if (!url || !/^https?:\/\//i.test(url)) return;
            imageUrl = url;
        }
        const range = blogPostQuillEditor.getSelection(true);
        const insertAt = range ? range.index : blogPostQuillEditor.getLength();
        blogPostQuillEditor.insertEmbed(insertAt, 'image', imageUrl, 'user');
        blogPostQuillEditor.setSelection(insertAt + 1, 0, 'user');
    } catch (error) {
        if (window.toast && window.toast.error) {
            window.toast.error(error.message || 'Failed to insert image');
        }
    }
}

async function openEditPostModal() {
    if (!window.currentPost) return;

    const modal = document.getElementById('editPostModal');
    const overlay = document.getElementById('editPostOverlay');
    if (!modal || !overlay) return;

    initBlogPostEditor();
    await loadEditPostCategories(window.currentPost.category || '');

    const setValue = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.value = value;
    };
    setValue('editPostTitle', window.currentPost.title || '');
    setValue('editPostExcerpt', window.currentPost.excerpt || '');
    setValue('editPostCategory', window.currentPost.category || '');
    setValue('editPostStatus', window.currentPost.status || 'draft');

    let tagsValue = '';
    if (window.currentPost.tags) {
        try {
            const parsed = typeof window.currentPost.tags === 'string'
                ? JSON.parse(window.currentPost.tags)
                : window.currentPost.tags;
            tagsValue = Array.isArray(parsed) ? parsed.join(', ') : String(window.currentPost.tags);
        } catch (_) {
            tagsValue = String(window.currentPost.tags);
        }
    }
    setValue('editPostTags', tagsValue);

    if (blogPostQuillEditor) {
        loadEditPostContentSafely(window.currentPost.content || '');
    }

    editPostRemoveImageFlag = false;
    const imageInput = document.getElementById('editPostImage');
    if (imageInput) imageInput.value = '';
    setEditPostImagePreview(window.currentPost.featured_image || window.currentPost.image_url || '');

    // Show Coauthors section only if logged-in user is the author or admin
    const userCacheStr = localStorage.getItem('authUserCache');
    if (userCacheStr && window.currentPost.author_id) {
        try {
            const userCache = JSON.parse(userCacheStr);
            const isAdmin = userCache.is_admin || (window.authManager && window.authManager.currentUser && window.authManager.currentUser.is_admin);
            if (window.initCoAuthorManager) {
                const manager = window.initCoAuthorManager('coauthorSection', 'coauthorList', 'newCoauthorUsername');
                manager.init(window.currentPost.id, userCache.id, window.currentPost.author_id, isAdmin);
            }
            // If not author AND not admin, disable status field
            if (parseInt(userCache.id, 10) !== parseInt(window.currentPost.author_id, 10) && !isAdmin) {
                const statusSelect = document.getElementById('editPostStatus');
                if (statusSelect) statusSelect.disabled = true;
            }
        } catch (e) {
            console.error('CoAuthor init failed', e);
        }
    }

    modal.setAttribute('aria-hidden', 'false');
    overlay.classList.remove('d-none');
    overlay.classList.add('d-block');
    modal.classList.remove('d-none');
    modal.classList.add('d-block');
}

async function submitEditPostForm(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!window.currentPost) return;

    const readValue = (id) => {
        const el = document.getElementById(id);
        return el ? el.value : '';
    };
    const title = readValue('editPostTitle').trim();
    const excerpt = readValue('editPostExcerpt').trim();
    const category = readValue('editPostCategory');
    const status = readValue('editPostStatus');
    const tagsRaw = readValue('editPostTags');
    if (!title || !category) {
        if (window.toast && window.toast.alert) {
            await window.toast.alert('Title and category are required');
        }
        return;
    }

    const content = blogPostQuillEditor ? JSON.stringify(blogPostQuillEditor.getContents()) : '';
    const tags = tagsRaw.split(',').map(t => t.trim()).filter(Boolean);

    const imageInput = document.getElementById('editPostImage');
    const hasImageFile = !!(imageInput && imageInput.files && imageInput.files[0]);
    const useFormData = hasImageFile || editPostRemoveImageFlag;

    try {
        let response;
        if (useFormData) {
            const formData = new FormData();
            formData.append('title', title);
            formData.append('excerpt', excerpt);
            formData.append('category', category);
            formData.append('status', status);
            formData.append('tags', JSON.stringify(tags));
            formData.append('content', content);
            if (hasImageFile) formData.append('image', imageInput.files[0]);
            if (editPostRemoveImageFlag) formData.append('removeImage', 'true');
            response = await fetch(`/api/posts/${window.currentPost.id}/author`, {
                method: 'PUT',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                credentials: 'same-origin',
                body: formData
            });
        } else {
            response = await fetch(`/api/posts/${window.currentPost.id}/author`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin',
                body: JSON.stringify({ title, excerpt, category, status, tags, content })
            });
        }

        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(formatInlinePostSaveError(result, 'Failed to update post'));
        }

        if (window.toast && window.toast.success) {
            window.toast.success('Post updated successfully');
        }

        editPostRemoveImageFlag = false;
        closeEditPostModal();
        // loadBlogPost is page-specific (static fetch vs SSR bootstrap) and stays inline.
        if (typeof loadBlogPost === 'function') await loadBlogPost();
    } catch (error) {
        if (window.toast && window.toast.error) {
            window.toast.error(error.message || 'Failed to update post');
        }
    }
}

function closeEditPostModal() {
    const modal = document.getElementById('editPostModal');
    const overlay = document.getElementById('editPostOverlay');
    if (modal) {
        modal.setAttribute('aria-hidden', 'true');
        modal.classList.add('d-none');
        modal.classList.remove('d-block');
    }
    if (overlay) {
        overlay.classList.add('d-none');
        overlay.classList.remove('d-block');
    }
    const statusSelect = document.getElementById('editPostStatus');
    if (statusSelect) statusSelect.disabled = false;
    editPostRemoveImageFlag = false;
}
