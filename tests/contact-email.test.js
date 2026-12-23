const { normalizeContactEmail, contactEmailVariants } = require('../lib/contact-email');

describe('contact-email', () => {
    it('lowercases and trims', () => {
        expect(normalizeContactEmail('  User@Example.COM ')).toBe('user@example.com');
    });

    it('includes legacy validator-normalized gmail variants', () => {
        const variants = contactEmailVariants('user@gmail.com');
        expect(variants).toContain('user@gmail.com');
    });
});
