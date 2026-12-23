const { sanitize, sanitizeText, decodeHtmlEntities } = require('../lib/sanitize');

describe('sanitize XSS hardening', () => {
    it('strips javascript: URIs from anchors', () => {
        const out = sanitize('<p><a href="javascript:alert(1)">click</a></p>');
        expect(out).not.toMatch(/javascript:/i);
        expect(out).not.toMatch(/href=/i);
    });

    it('allows safe external links with rel/target', () => {
        const out = sanitize('<p><a href="https://example.com">link</a></p>');
        expect(out).toContain('href="https://example.com"');
        expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
        expect(out).toContain('target="_blank"');
    });

    it('strips script tags and onerror handlers', () => {
        const out = sanitize('<p>Hi</p><script>alert(1)</script><img src=x onerror=alert(1)>');
        expect(out).not.toMatch(/<script/i);
        expect(out).not.toMatch(/onerror/i);
    });

    it('preserves bold and table markup', () => {
        const out = sanitize(
            '<p><strong>Verdict:</strong></p><div class="table-scroll"><table><tr><td>A</td></tr></table></div>'
        );
        expect(out).toContain('<strong>Verdict:</strong>');
        expect(out).toContain('<table>');
    });

    it('migrates Quill color styles to data attributes for CSP', () => {
        const out = sanitize('<p><span style="color:#ff0000;background-color:rgb(0, 128, 0)">Hi</span></p>');
        expect(out).toContain('data-color="#ff0000"');
        expect(out).toContain('data-bg-color="rgb(0, 128, 0)"');
        expect(out).not.toMatch(/\sstyle=/i);
    });

    it('strips unsafe style properties instead of keeping style=', () => {
        const out = sanitize('<span style="position:fixed;color:blue">x</span>');
        expect(out).toContain('data-color="blue"');
        expect(out).not.toMatch(/position/i);
        expect(out).not.toMatch(/\sstyle=/i);
    });
});

describe('sanitizeText plain fields', () => {
    it('strips HTML without entity-encoding ampersands', () => {
        expect(sanitizeText('Computer Science & Engineering')).toBe('Computer Science & Engineering');
        expect(sanitizeText('A <script>alert(1)</script> & B')).toBe('A alert(1) & B');
    });

    it('loops until nested tags are gone', () => {
        expect(sanitizeText('<scr<a>ipt>')).toBe('');
        expect(sanitizeText('<<script>alert(1)</script>>')).not.toMatch(/script/i);
    });

    it('decodes legacy HTML entities from stored bios', () => {
        expect(decodeHtmlEntities('Computer Science &amp; Engineering')).toBe('Computer Science & Engineering');
    });
});
