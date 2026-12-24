/**
 * Post bodies are user input of up to several MB. Nothing that reads one may
 * take super-linear time or memory: a single request would stall every other.
 */
const { looksLikeMarkdown, markdownToHtml } = require('../lib/markdown');
const { preparePostContentForStorage } = require('../lib/quill-content');
const { diffLines, withContext, MAX_LCS_CELLS } = require('../lib/text-diff');

function elapsedMs(run) {
    const start = process.hrtime.bigint();
    run();
    return Number(process.hrtime.bigint() - start) / 1e6;
}

// The quadratic versions took 5–25 s on these; the limit leaves room for slow CI.
const LIMIT_MS = 1500;
const REPEATED = ['<a ', '<a-', '<p', '<img ', '<a href="', '[', '![', '\\[', '[a](/', '[a](/(', '[x](', '**a', '_a', '`a'];

describe('markdown detection stays linear', () => {
    it.each(REPEATED)('%j repeated to 240 KB', (token) => {
        const body = token.repeat(Math.floor(240000 / token.length));
        expect(elapsedMs(() => looksLikeMarkdown(body))).toBeLessThan(LIMIT_MS);
    });

    it('still tells HTML, links and images from prose', () => {
        expect(looksLikeMarkdown('<p>Hello</p> - **not** markdown')).toBe(false);
        expect(looksLikeMarkdown('<img src="/uploads/a.webp"/> **x** `y`')).toBe(false);
        expect(looksLikeMarkdown('See [docs](https://example.com/a_(b)) now')).toBe(true);
        expect(looksLikeMarkdown('See [docs](/guide)')).toBe(true);
        expect(looksLikeMarkdown('![alt](/uploads/x.png)')).toBe(true);
        expect(looksLikeMarkdown('1 < 2 and 3 > 2')).toBe(false);
    });
});

describe('markdown conversion stays bounded', () => {
    it.each(['[a](/', '[x](', '*a ', '[', '<a '])('%j repeated to 40 KB after a heading', (token) => {
        const body = `# Title\n\n${token.repeat(Math.floor(40000 / token.length))}`;
        expect(elapsedMs(() => preparePostContentForStorage(body))).toBeLessThan(LIMIT_MS);
    });

    it('keeps the author’s text when the parser gives up', () => {
        const spy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const body = `# Title\n\n${'> '.repeat(20000)}deep`;
        expect(markdownToHtml(body)).toBe('');
        expect(preparePostContentForStorage(body)).toContain('# Title');
        spy.mockRestore();
    });
});

describe('diffLines', () => {
    const rebuild = (diff, side) => diff.filter((l) => l.type === 'equal' || l.type === side).map((l) => l.text).join('\n');

    it('reports edits, additions and removals', () => {
        expect(diffLines('a\nb\nc', 'a\nx\nc\nd')).toEqual([
            { type: 'equal', text: 'a' },
            { type: 'remove', text: 'b' },
            { type: 'add', text: 'x' },
            { type: 'equal', text: 'c' },
            { type: 'add', text: 'd' },
        ]);
        expect(diffLines('', 'a')).toEqual([{ type: 'add', text: 'a' }]);
        expect(diffLines('a\r\nb\r\n', 'a\nb\n').every((l) => l.type === 'equal')).toBe(true);
    });

    it('keeps a precise diff of a large document with a small change', () => {
        const before = Array.from({ length: 20000 }, (_, i) => `line ${i}`);
        const after = before.slice();
        after[10] = 'changed near the top';
        after.splice(19000, 1);
        const diff = diffLines(before.join('\n'), after.join('\n'));
        expect(diff.filter((l) => l.type !== 'equal')).toEqual([
            { type: 'remove', text: 'line 10' },
            { type: 'add', text: 'changed near the top' },
            { type: 'remove', text: 'line 19000' },
        ]);
        expect(withContext(diff).length).toBeLessThan(30);
    });

    it('survives input whose full table would exhaust memory', () => {
        // 40,000 × 40,000 lines with no unique line to anchor on: 1.6 billion cells.
        const before = 'a\nb\n'.repeat(20000);
        const after = `x\n${'b\nb\na\n'.repeat(13000)}y`;
        expect(40000 * 39002).toBeGreaterThan(MAX_LCS_CELLS);
        let diff;
        expect(elapsedMs(() => { diff = diffLines(before, after); })).toBeLessThan(LIMIT_MS);
        expect(rebuild(diff, 'remove')).toBe(before.replace(/\n$/, ''));
        expect(rebuild(diff, 'add')).toBe(after);
    });

    it('rebuilds both sides exactly for random edits', () => {
        let seed = 7;
        const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
        for (let round = 0; round < 200; round += 1) {
            const a = Array.from({ length: rand(12) }, () => 'abcd'[rand(4)]);
            const b = Array.from({ length: rand(12) }, () => 'abcd'[rand(4)]);
            const diff = diffLines(a.join('\n'), b.join('\n'));
            expect(rebuild(diff, 'remove')).toBe(a.join('\n'));
            expect(rebuild(diff, 'add')).toBe(b.join('\n'));
        }
    });
});
