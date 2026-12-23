const {
    validateContactSubmission,
    buildSubject,
    buildMessage,
    getCategoryLabel,
    getContactCategoriesForClient,
    CATEGORY_IDS,
} = require('../lib/contact-categories');

describe('contact-categories', () => {
    it('builds subject with category prefix', () => {
        const subject = buildSubject('bug', { url: 'Login page' });
        expect(subject).toBe('[Bug Report] Login page');
    });

    it('validates required bug fields', () => {
        const result = validateContactSubmission('bug', { url: 'https://3z0.org/login' });
        expect(result.ok).toBe(false);
        expect(result.errors.length).toBeGreaterThan(0);
    });

    it('accepts complete bug report', () => {
        const result = validateContactSubmission('bug', {
            url: 'https://3z0.org/login',
            steps: 'Click login',
            expected: 'Form opens',
            actual: 'Error shown',
        });
        expect(result.ok).toBe(true);
        expect(result.subject).toContain('[Bug Report]');
        expect(result.message).toContain('Steps to reproduce');
    });

    it('rejects invalid category', () => {
        const result = validateContactSubmission('not-a-category', {});
        expect(result.ok).toBe(false);
    });

    it('formats security severity as label', () => {
        const result = validateContactSubmission('security', {
            severity: 'high',
            affected_area: '/api/auth',
            description: 'Token leak',
            reproduction: 'Step 1',
            impact: 'Account takeover',
        });
        expect(result.ok).toBe(true);
        expect(result.message).toContain('High —');
    });

    it('exposes known category ids', () => {
        expect(CATEGORY_IDS).toContain('general');
        expect(CATEGORY_IDS).toContain('contributor');
        expect(getCategoryLabel('contributor')).toBe('Contributor Access');
    });

    it('builds formatted message body', () => {
        const msg = buildMessage('general', { topic: 'Hello', message: 'World' });
        expect(msg).toContain('Category: General Inquiry');
        expect(msg).toContain('Hello');
    });

    it('exports security intro link parts for the contact form', () => {
        const security = getContactCategoriesForClient().find((c) => c.id === 'security');
        expect(security.introParts).toEqual([
            { type: 'text', value: 'Found a security issue? Please provide details so we can investigate responsibly. See our ' },
            { type: 'link', href: '/security', label: 'security disclosure policy' },
            { type: 'text', value: '.' },
        ]);
    });
});
