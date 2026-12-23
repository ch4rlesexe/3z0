const { contactRequestBelongsToUser } = require('../lib/contact-access');

describe('contact-access', () => {
    const user = { id: 5, email: 'User@Example.com' };

    it('matches by user_id', () => {
        expect(contactRequestBelongsToUser({ user_id: 5, email: 'other@x.com' }, user)).toBe(true);
    });

    it('matches email case-insensitively', () => {
        expect(contactRequestBelongsToUser({ email: 'user@example.com' }, user)).toBe(true);
    });

    it('rejects unrelated rows', () => {
        expect(contactRequestBelongsToUser({ user_id: 9, email: 'a@b.com' }, user)).toBe(false);
    });
});
