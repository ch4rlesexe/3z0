const {
    looksLikeMarkdown,
    markdownToHtml,
    deltaToPlainText,
    isMostlyUnformattedDelta,
} = require('../lib/markdown');
const {
    preparePostContentForStorage,
    preparePostContentForDisplay,
} = require('../lib/quill-content');

describe('markdown helpers', () => {
    it('detects headings and common markdown', () => {
        expect(looksLikeMarkdown('# TrafficerMC 2.4: How a Bot Installer Delivered XWorm\n\nBody')).toBe(true);
        expect(looksLikeMarkdown('Just a normal sentence about cats.')).toBe(false);
        expect(looksLikeMarkdown('- one\n- two\n\n**bold**')).toBe(true);
    });

    it('renders markdown headings to HTML', () => {
        const html = markdownToHtml('# TrafficerMC 2.4\n\nHello **world**');
        expect(html).toContain('<h1>');
        expect(html).toContain('TrafficerMC 2.4');
        expect(html).toContain('<strong>world</strong>');
    });
});

describe('quill-content markdown integration', () => {
    it('converts markdown pasted as an unformatted Quill delta on save', () => {
        const delta = {
            ops: [
                {
                    insert: '# TrafficerMC 2.4: How a “Free Minecraft Bot” Installer Delivered XWorm\n\n****\n\nThis is the body.\n',
                },
            ],
        };
        const stored = preparePostContentForStorage(JSON.stringify(delta));
        expect(stored.startsWith('{')).toBe(false);
        expect(stored).toContain('<h1>');
        expect(stored).toContain('TrafficerMC 2.4');
    });

    it('renders stored markdown-looking deltas on display', () => {
        const delta = {
            ops: [{ insert: '## Section\n\n- item one\n- item two\n' }],
        };
        const html = preparePostContentForDisplay(JSON.stringify(delta));
        expect(html).toContain('<h2>');
        expect(html).toContain('<li>');
    });

    it('still stores rich Quill deltas as JSON', () => {
        const delta = {
            ops: [
                { insert: 'Title' },
                { insert: '\n', attributes: { header: 1 } },
                { insert: 'Body' },
                { insert: '\n' },
            ],
        };
        const stored = preparePostContentForStorage(JSON.stringify(delta));
        expect(stored.startsWith('{')).toBe(true);
        expect(isMostlyUnformattedDelta(JSON.parse(stored))).toBe(false);
        expect(deltaToPlainText(JSON.parse(stored))).toContain('Title');
    });
});
