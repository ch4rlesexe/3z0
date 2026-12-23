const { safeJsonForHtml } = require('../lib/safe-json-html');

describe('safeJsonForHtml', () => {
    it('escapes script breakout sequences', () => {
        const raw = safeJsonForHtml({ headline: '</script><script>alert(1)</script>' });
        expect(raw).not.toMatch(/<\/script>/i);
        expect(raw).toContain('\\u003c');
        expect(JSON.parse(raw).headline).toContain('</script>');
    });

    it('escapes ampersands', () => {
        const raw = safeJsonForHtml({ a: 'x & y' });
        expect(raw).toContain('\\u0026');
    });
});
