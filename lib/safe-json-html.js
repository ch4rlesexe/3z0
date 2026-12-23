/**
 * Serialize JSON for safe embedding inside HTML <script> bodies.
 * JSON.stringify alone does not stop </script> breakout in HTML parsers.
 */
function safeJsonForHtml(value) {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

module.exports = { safeJsonForHtml };
