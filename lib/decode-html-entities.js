/** Decode common HTML entities stored in legacy contact rows (plain text is preferred in DB). */
function decodeHtmlEntities(str) {
    if (str == null) return '';
    return String(str)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

module.exports = { decodeHtmlEntities };
