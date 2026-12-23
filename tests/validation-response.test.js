const {
    formatValidationErrors,
    messageFromApiError,
} = require('../lib/validation-response');

describe('validation-response', () => {
    it('builds a readable message from express-validator style errors', () => {
        const formatted = formatValidationErrors([
            { msg: 'Title is required', path: 'title' },
            { msg: 'Category is required', path: 'category' },
            { msg: 'Title is required', path: 'title' },
        ]);
        expect(formatted.message).toBe('Title is required Category is required');
        expect(formatted.errors).toHaveLength(3);
    });

    it('reads message or errors from an API body', () => {
        expect(messageFromApiError({ message: 'Nope' })).toBe('Nope');
        expect(messageFromApiError({ errors: [{ msg: 'Title is required' }] }))
            .toBe('Title is required');
        expect(messageFromApiError({}, 'fallback')).toBe('fallback');
    });
});
