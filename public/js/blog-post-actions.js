/**
 * Delegated actions for blog-post.html — replaces inline onclick/onsubmit handlers.
 */
(function (global) {
    'use strict';

    if (global.__blogPostActionsBound) return;
    global.__blogPostActionsBound = true;

    function call(fnName) {
        var args = Array.prototype.slice.call(arguments, 1);
        var fn = global[fnName];
        if (typeof fn === 'function') fn.apply(global, args);
    }

    document.addEventListener('click', function (event) {
        var target = event.target instanceof Element ? event.target : null;
        if (!target) return;

        var actionEl = target.closest('[data-action]');
        if (!actionEl) return;

        var action = actionEl.getAttribute('data-action');
        if (!action) return;

        switch (action) {
            case 'close-edit-post-modal':
                event.preventDefault();
                call('closeEditPostModal');
                break;
            case 'trigger-editor-image-picker':
                event.preventDefault();
                call('triggerEditorImagePicker');
                break;
            case 'remove-edit-post-image':
                event.preventDefault();
                call('removeEditPostImage');
                break;
            case 'add-coauthor-from-modal':
                event.preventDefault();
                call('addCoauthorFromModal');
                break;
            case 'start-edit-comment':
                event.preventDefault();
                call('startEditComment', parseInt(actionEl.getAttribute('data-comment-id'), 10));
                break;
            case 'delete-comment':
                event.preventDefault();
                call('deleteComment', parseInt(actionEl.getAttribute('data-comment-id'), 10));
                break;
            case 'save-edit-comment':
                event.preventDefault();
                call('saveEditComment', parseInt(actionEl.getAttribute('data-comment-id'), 10));
                break;
            case 'cancel-edit-comment':
                event.preventDefault();
                call('cancelEditComment', parseInt(actionEl.getAttribute('data-comment-id'), 10));
                break;
            case 'vote-comment':
                event.preventDefault();
                call('voteComment', parseInt(actionEl.getAttribute('data-comment-id'), 10), actionEl.getAttribute('data-vote'));
                break;
            case 'show-reply-form':
                event.preventDefault();
                call('showReplyForm', parseInt(actionEl.getAttribute('data-comment-id'), 10));
                break;
            case 'post-reply':
                event.preventDefault();
                call('postReply', parseInt(actionEl.getAttribute('data-comment-id'), 10));
                break;
            case 'hide-reply-form':
                event.preventDefault();
                call('hideReplyForm', parseInt(actionEl.getAttribute('data-comment-id'), 10));
                break;
            case 'post-reaction':
                event.preventDefault();
                call('handleReaction', actionEl.getAttribute('data-reaction'), parseInt(actionEl.getAttribute('data-post-id'), 10));
                break;
            case 'open-edit-post-modal':
                event.preventDefault();
                call('openEditPostModal');
                break;
            case 'toggle-comment-lock':
                event.preventDefault();
                call('togglePostCommentLock', parseInt(actionEl.getAttribute('data-post-id'), 10), actionEl.getAttribute('data-lock-target') === 'true');
                break;
            case 'comment-sort':
                event.preventDefault();
                call('setCommentSort', actionEl.getAttribute('data-sort'));
                break;
            case 'load-more-comments':
                event.preventDefault();
                call('loadMoreComments');
                break;
            default:
                break;
        }
    });

    document.addEventListener('change', function (event) {
        var el = event.target;
        if (!el || el.id !== 'comment-sort-select') return;
        call('setCommentSort', el.value);
    });

    document.addEventListener('submit', function (event) {
        var form = event.target;
        if (form && form.id === 'editPostForm') {
            event.preventDefault();
            call('submitEditPostForm', event);
        }
    });
}(typeof window !== 'undefined' ? window : globalThis));
