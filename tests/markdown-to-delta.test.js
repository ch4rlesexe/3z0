const { markdownToQuillDelta } = require('../lib/markdown-to-delta');
const {
    preparePostContentForStorage,
    preparePostContentForDisplay,
    quillDeltaToHtml,
} = require('../lib/quill-content');

describe('markdownToQuillDelta', () => {
    it('converts headings, paragraphs, lists, and images into Quill ops', () => {
        const md = [
            '## Section One',
            '',
            'Hello **world** and more text.',
            '',
            '![Shot](/uploads/demo.webp)',
            '',
            '- First item',
            '- Second item',
            '',
            '1. Ordered one',
            '2. Ordered two',
        ].join('\n');

        const delta = markdownToQuillDelta(md);
        expect(Array.isArray(delta.ops)).toBe(true);

        const stored = preparePostContentForStorage(JSON.stringify(delta));
        expect(stored.startsWith('{')).toBe(true);

        const html = preparePostContentForDisplay(stored);
        expect(html).toContain('<h2>');
        expect(html).toContain('Section One');
        expect(html).toContain('<strong>world</strong>');
        expect(html).toContain('<img');
        expect(html).toContain('/uploads/demo.webp');
        expect(html).toContain('<ul>');
        expect(html).toContain('<li>First item</li>');
        expect(html).toContain('<ol>');
        expect(html).toContain('<li>Ordered one</li>');
    });

    it('keeps image blocks separate from surrounding text', () => {
        const delta = markdownToQuillDelta('Before\n\n![x](/uploads/a.webp)\n\nAfter');
        const html = quillDeltaToHtml(delta);
        expect(html).toMatch(/<p>Before<\/p>/);
        expect(html).toMatch(/post-content-image/);
        expect(html).toMatch(/<p>After<\/p>/);
    });

    it('converts thematic breaks into divider embeds that render as hr', () => {
        const delta = markdownToQuillDelta('Before\n\n---\n\nAfter');
        expect(delta.ops.some((op) => op.insert && op.insert.divider)).toBe(true);

        const html = preparePostContentForDisplay(preparePostContentForStorage(JSON.stringify(delta)));
        expect(html).toMatch(/<hr\s*\/?>/i);
        expect(html).toContain('Before');
        expect(html).toContain('After');
    });

    it('converts GFM tables into table embeds', () => {
        const md = [
            '| Behavior | Technique |',
            '| --- | --- |',
            '| PowerShell loader | T1059.001 |',
            '| AMSI patch | T1562.001 |',
        ].join('\n');
        const delta = markdownToQuillDelta(md);
        expect(delta.ops.some((op) => op.insert && typeof op.insert.table === 'string')).toBe(true);
        const html = preparePostContentForDisplay(preparePostContentForStorage(JSON.stringify(delta)));
        expect(html).toMatch(/<table/i);
        expect(html).toContain('Behavior');
        expect(html).toContain('T1059.001');
        expect(html).toMatch(/table-scroll/);
    });

    it('keeps multi-line fenced code in a single pre block', () => {
        const md = [
            '```',
            'echo <powershell body> | "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"',
            'exit /b',
            '```',
        ].join('\n');
        const delta = markdownToQuillDelta(md);
        const codeBlockNewlines = delta.ops.filter(
            (op) => op.attributes && op.attributes['code-block']
        );
        expect(codeBlockNewlines).toHaveLength(2);

        const html = preparePostContentForDisplay(preparePostContentForStorage(JSON.stringify(delta)));
        expect(html).toMatch(/<pre class="ql-syntax">[\s\S]*echo &lt;powershell body&gt;[\s\S]*exit \/b[\s\S]*<\/pre>/);
        expect(html).not.toMatch(/<p>echo/);
    });
});
