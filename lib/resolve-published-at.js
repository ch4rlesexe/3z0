/**
 * Resolve published_at on post edit.
 * Once a post has a publish timestamp, editing must not bump it — only
 * first publish (or an explicit schedule datetime) may set/change it.
 */

function hasPublishTimestamp(value) {
    if (value == null || value === '') return false;
    const t = new Date(value).getTime();
    return Number.isFinite(t) && t > 0;
}

function resolvePublishedAtOnEdit(post, status, bodyPublishedAt) {
    const existing = post && post.published_at;
    if (status === 'published') {
        if (hasPublishTimestamp(existing)) return existing;
        return new Date();
    }
    if (status === 'scheduled' && bodyPublishedAt) {
        return new Date(bodyPublishedAt);
    }
    return existing || null;
}

module.exports = {
    hasPublishTimestamp,
    resolvePublishedAtOnEdit,
};
