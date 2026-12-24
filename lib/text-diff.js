/**
 * Lightweight line-based diff (GitHub-style hunks) without extra deps.
 *
 * Cost is bounded whatever the input: a full LCS table is only built while it
 * fits in MAX_LCS_CELLS. Larger inputs are first split on lines that occur once
 * on both sides ("patience" anchors); a stretch that is still too large is
 * reported as removed and re-added instead of exhausting memory.
 */

/** Total LCS table cells one diff may use (4 bytes each). */
const MAX_LCS_CELLS = 4_000_000;

/** @typedef {{ type: 'equal'|'add'|'remove', text: string }} DiffLine */

function toLines(text) {
    const lines = String(text == null ? '' : text).replace(/\r\n/g, '\n').split('\n');
    // Trim single trailing empty line from split artifacts
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines;
}

function pushRange(out, type, lines, from, to) {
    for (let i = from; i < to; i += 1) out.push({ type, text: lines[i] });
}

/** Exact LCS diff of a[aLo,aHi) against b[bLo,bHi). */
function diffByTable(a, aLo, aHi, b, bLo, bHi, out) {
    const n = aHi - aLo;
    const m = bHi - bLo;
    const width = m + 1;
    const dp = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            const at = i * width + j;
            dp[at] = a[aLo + i] === b[bLo + j]
                ? dp[at + width + 1] + 1
                : Math.max(dp[at + width], dp[at + 1]);
        }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        const at = i * width + j;
        if (a[aLo + i] === b[bLo + j]) {
            out.push({ type: 'equal', text: a[aLo + i] });
            i += 1;
            j += 1;
        } else if (dp[at + width] >= dp[at + 1]) {
            out.push({ type: 'remove', text: a[aLo + i] });
            i += 1;
        } else {
            out.push({ type: 'add', text: b[bLo + j] });
            j += 1;
        }
    }
    pushRange(out, 'remove', a, aLo + i, aHi);
    pushRange(out, 'add', b, bLo + j, bHi);
}

/**
 * Lines occurring exactly once in both ranges, in an order common to both
 * (longest increasing subsequence of their positions).
 * @returns {Array<[number, number]>} index pairs into a and b
 */
function findAnchors(a, aLo, aHi, b, bLo, bHi) {
    const seen = new Map();
    for (let i = aLo; i < aHi; i += 1) {
        const entry = seen.get(a[i]);
        if (entry) entry.countA += 1;
        else seen.set(a[i], { countA: 1, countB: 0, atA: i, atB: -1 });
    }
    for (let j = bLo; j < bHi; j += 1) {
        const entry = seen.get(b[j]);
        if (entry) {
            entry.countB += 1;
            entry.atB = j;
        }
    }

    const pairs = [];
    for (const entry of seen.values()) {
        if (entry.countA === 1 && entry.countB === 1) pairs.push(entry);
    }

    // Map iteration order is a's order, so only atB needs to increase.
    const tails = [];
    const previous = new Array(pairs.length).fill(-1);
    for (let p = 0; p < pairs.length; p += 1) {
        let lo = 0;
        let hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (pairs[tails[mid]].atB < pairs[p].atB) lo = mid + 1;
            else hi = mid;
        }
        if (lo > 0) previous[p] = tails[lo - 1];
        tails[lo] = p;
    }

    const anchors = [];
    for (let p = tails.length ? tails[tails.length - 1] : -1; p !== -1; p = previous[p]) {
        anchors.push([pairs[p].atA, pairs[p].atB]);
    }
    return anchors.reverse();
}

function diffRange(a, aStart, aEnd, b, bStart, bEnd, out, budget, mayAnchor) {
    let aLo = aStart;
    let bLo = bStart;
    let aHi = aEnd;
    let bHi = bEnd;

    while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) {
        out.push({ type: 'equal', text: a[aLo] });
        aLo += 1;
        bLo += 1;
    }
    while (aLo < aHi && bLo < bHi && a[aHi - 1] === b[bHi - 1]) {
        aHi -= 1;
        bHi -= 1;
    }

    const cells = (aHi - aLo + 1) * (bHi - bLo + 1);
    if (aLo === aHi || bLo === bHi) {
        pushRange(out, 'remove', a, aLo, aHi);
        pushRange(out, 'add', b, bLo, bHi);
    } else if (cells <= budget.cells) {
        budget.cells -= cells;
        diffByTable(a, aLo, aHi, b, bLo, bHi, out);
    } else {
        const anchors = mayAnchor ? findAnchors(a, aLo, aHi, b, bLo, bHi) : [];
        if (anchors.length) {
            let aAt = aLo;
            let bAt = bLo;
            for (const [anchorA, anchorB] of anchors) {
                diffRange(a, aAt, anchorA, b, bAt, anchorB, out, budget, false);
                out.push({ type: 'equal', text: a[anchorA] });
                aAt = anchorA + 1;
                bAt = anchorB + 1;
            }
            diffRange(a, aAt, aHi, b, bAt, bHi, out, budget, false);
        } else {
            pushRange(out, 'remove', a, aLo, aHi);
            pushRange(out, 'add', b, bLo, bHi);
        }
    }

    pushRange(out, 'equal', a, aHi, aEnd);
}

/**
 * @param {string} beforeText
 * @param {string} afterText
 * @returns {DiffLine[]}
 */
function diffLines(beforeText, afterText) {
    const a = toLines(beforeText);
    const b = toLines(afterText);
    const out = [];
    diffRange(a, 0, a.length, b, 0, b.length, out, { cells: MAX_LCS_CELLS }, true);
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
    MAX_LCS_CELLS,
    diffLines,
    withContext,
};
