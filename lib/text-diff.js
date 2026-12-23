/**
 * Lightweight line-based diff (GitHub-style hunks) without extra deps.
 */

/**
 * @param {string} beforeText
 * @param {string} afterText
 * @returns {Array<{ type: 'equal'|'add'|'remove', text: string }>}
 */
function diffLines(beforeText, afterText) {
    const a = String(beforeText == null ? '' : beforeText).replace(/\r\n/g, '\n').split('\n');
    const b = String(afterText == null ? '' : afterText).replace(/\r\n/g, '\n').split('\n');

    // Trim single trailing empty line from split artifacts
    if (a.length && a[a.length - 1] === '') a.pop();
    if (b.length && b[b.length - 1] === '') b.pop();

    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            dp[i][j] = a[i] === b[j]
                ? dp[i + 1][j + 1] + 1
                : Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
    }

    const out = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        if (a[i] === b[j]) {
            out.push({ type: 'equal', text: a[i] });
            i += 1;
            j += 1;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            out.push({ type: 'remove', text: a[i] });
            i += 1;
        } else {
            out.push({ type: 'add', text: b[j] });
            j += 1;
        }
    }
    while (i < n) {
        out.push({ type: 'remove', text: a[i] });
        i += 1;
    }
    while (j < m) {
        out.push({ type: 'add', text: b[j] });
        j += 1;
    }
    return out;
}

/**
 * Collapse long equal runs with context like GitHub (3 lines around changes).
 * @param {Array<{ type: string, text: string }>} lines
 * @param {number} [context=3]
 */
function withContext(lines, context = 3) {
    if (!lines.length) return [];
    const keep = new Array(lines.length).fill(false);
    for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].type !== 'equal') {
            for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k += 1) {
                keep[k] = true;
            }
        }
    }
    // If everything equal, show a short preview
    if (!keep.some(Boolean)) {
        return lines.slice(0, 8).map((l) => ({ ...l }));
    }

    const out = [];
    let skipping = false;
    for (let i = 0; i < lines.length; i += 1) {
        if (keep[i]) {
            skipping = false;
            out.push(lines[i]);
        } else if (!skipping) {
            skipping = true;
            out.push({ type: 'skip', text: '…' });
        }
    }
    return out;
}

module.exports = {
    diffLines,
    withContext,
};
