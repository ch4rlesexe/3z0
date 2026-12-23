/**
 * Extract related post id for notifications (denormalized column).
 */
function extractRelatedPostId(type, data) {
    if (!data) return null;
    let obj = data;
    if (typeof data === 'string') {
        try {
            obj = JSON.parse(data);
        } catch (_) {
            return null;
        }
    }
    if (!obj || typeof obj !== 'object') return null;
    if ((type === 'coauthor_invite' || type === 'coauthor_removed') && obj.post_id != null) {
        const n = Number(obj.post_id);
        return Number.isInteger(n) && n > 0 ? n : null;
    }
    if (['comment', 'post_like', 'comment_like', 'mention'].includes(type) && obj.related_id != null) {
        const n = Number(obj.related_id);
        return Number.isInteger(n) && n > 0 ? n : null;
    }
    return null;
}

module.exports = { extractRelatedPostId };
