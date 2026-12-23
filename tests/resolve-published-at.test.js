const { resolvePublishedAtOnEdit, hasPublishTimestamp } = require('../lib/resolve-published-at');

describe('resolvePublishedAtOnEdit', () => {
    const existing = new Date('2026-05-01T12:00:00.000Z');

    it('keeps existing published_at when editing a published post', () => {
        const next = resolvePublishedAtOnEdit({ published_at: existing }, 'published', null);
        expect(next).toBe(existing);
    });

    it('sets published_at on first publish', () => {
        const before = Date.now();
        const next = resolvePublishedAtOnEdit({ published_at: null }, 'published', null);
        expect(next).toBeInstanceOf(Date);
        expect(next.getTime()).toBeGreaterThanOrEqual(before);
    });

    it('uses scheduled body date when status is scheduled', () => {
        const next = resolvePublishedAtOnEdit(
            { published_at: null },
            'scheduled',
            '2026-12-01T10:00:00.000Z'
        );
        expect(next.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    });

    it('preserves historical published_at for draft/archived edits', () => {
        expect(resolvePublishedAtOnEdit({ published_at: existing }, 'draft', null)).toBe(existing);
        expect(resolvePublishedAtOnEdit({ published_at: existing }, 'archived', null)).toBe(existing);
    });

    it('treats invalid dates as missing', () => {
        expect(hasPublishTimestamp(null)).toBe(false);
        expect(hasPublishTimestamp('')).toBe(false);
        expect(hasPublishTimestamp('not-a-date')).toBe(false);
        expect(hasPublishTimestamp(existing)).toBe(true);
    });
});
