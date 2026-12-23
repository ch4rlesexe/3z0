const {
    parseQuillDelta,
    preparePostContentForStorage,
    preparePostContentForDisplay,
    quillDeltaToHtml,
} = require('../lib/quill-content');

describe('quill-content', () => {
    it('round-trips delta JSON for storage', () => {
        const delta = {
            ops: [
                { insert: 'Title' },
                { insert: '\n', attributes: { header: 1 } },
                { insert: 'Body text' },
                { insert: '\n' },
            ],
        };
        const stored = preparePostContentForStorage(JSON.stringify(delta));
        expect(stored.startsWith('{')).toBe(true);
        expect(parseQuillDelta(stored)).not.toBeNull();
    });

    it('renders headers and lists to sanitized HTML for display', () => {
        const delta = {
            ops: [
                { insert: 'Heading' },
                { insert: '\n', attributes: { header: 2 } },
                { insert: 'Item' },
                { insert: '\n', attributes: { list: 'bullet' } },
            ],
        };
        const html = preparePostContentForDisplay(preparePostContentForStorage(JSON.stringify(delta)));
        expect(html).toContain('<h2>');
        expect(html).toContain('<ul>');
        expect(html).toContain('<li>');
    });

    it('strips unsafe links and images', () => {
        const delta = {
            ops: [
                { insert: 'click', attributes: { link: 'javascript:alert(1)' } },
                { insert: '\n' },
                { insert: { image: 'javascript:evil' } },
            ],
        };
        const html = preparePostContentForDisplay(preparePostContentForStorage(JSON.stringify(delta)));
        expect(html).not.toContain('javascript:');
    });

    it('normalizes bare and uploads/ image paths for display', () => {
        const delta = {
            ops: [
                { insert: { image: 'uploads/photo.webp' } },
                { insert: '\n' },
                { insert: { image: 'shot.png' } },
                { insert: '\n' },
            ],
        };
        const html = preparePostContentForDisplay(JSON.stringify(delta));
        expect(html).toContain('src="/uploads/photo.webp"');
        expect(html).toContain('src="/uploads/shot.png"');
        expect(html).not.toContain('/uploads/uploads/');
    });

    it('preserves block attrs on final line without trailing newline', () => {
        const html = quillDeltaToHtml({
            ops: [{ insert: 'Solo header', attributes: { header: 3 } }],
        });
        expect(html).toContain('<h3>');
    });

    it('renders divider embeds and legacy hr attrs as hr', () => {
        expect(quillDeltaToHtml({
            ops: [
                { insert: 'A' },
                { insert: '\n' },
                { insert: { divider: true } },
                { insert: '\n' },
                { insert: 'B' },
                { insert: '\n' },
            ],
        })).toMatch(/A[\s\S]*<hr>[\s\S]*B/);

        expect(quillDeltaToHtml({
            ops: [
                { insert: 'A' },
                { insert: '\n' },
                { insert: '\n', attributes: { hr: true } },
                { insert: 'B' },
                { insert: '\n' },
            ],
        })).toMatch(/A[\s\S]*<hr>[\s\S]*B/);
    });

    it('emits data-color attributes instead of style= for CSP', () => {
        const html = preparePostContentForDisplay(JSON.stringify({
            ops: [
                { insert: 'Red', attributes: { color: '#ff0000', background: 'rgb(0, 0, 0)' } },
                { insert: '\n' },
            ],
        }));
        expect(html).toContain('data-color="#ff0000"');
        expect(html).toContain('data-bg-color="rgb(0, 0, 0)"');
        expect(html).not.toMatch(/\sstyle=/i);
    });

    it('normalizes legacy hr attrs to divider embeds on storage', () => {
        const stored = preparePostContentForStorage(JSON.stringify({
            ops: [
                { insert: 'A' },
                { insert: '\n', attributes: { hr: true } },
                { insert: 'B' },
                { insert: '\n' },
            ],
        }));
        const parsed = parseQuillDelta(stored);
        expect(parsed.ops.some((op) => op.insert && op.insert.divider)).toBe(true);
        expect(parsed.ops.some((op) => op.attributes && op.attributes.hr)).toBe(false);
    });
});
