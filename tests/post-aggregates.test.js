const {
    POST_COUNT_SELECT,
    POST_COUNT_SELECT_LIVE,
    REACTION_COUNT_SQL,
    COMMENT_COUNT_SQL,
    useLiveSubquery,
} = require('../lib/post-aggregates');

describe('post-aggregates', () => {
    it('defaults to denormalized count columns for list performance', () => {
        if (useLiveSubquery) {
            expect(POST_COUNT_SELECT).toContain('FROM reactions r');
        } else {
            expect(POST_COUNT_SELECT).toContain('p.reaction_count');
            expect(POST_COUNT_SELECT).toContain('p.comment_count');
            expect(POST_COUNT_SELECT).not.toContain('FROM reactions r');
        }
        expect(POST_COUNT_SELECT).toContain('AS reaction_count');
        expect(POST_COUNT_SELECT).toContain('AS comment_count');
    });

    it('exposes live subquery select for reconciliation', () => {
        expect(POST_COUNT_SELECT_LIVE).toContain('FROM reactions r');
        expect(POST_COUNT_SELECT_LIVE).toContain('FROM comments c');
    });

    it('counts top-level visible comments only', () => {
        expect(COMMENT_COUNT_SQL).toMatch(/parent_id IS NULL/);
        expect(COMMENT_COUNT_SQL).toMatch(/is_hidden = FALSE/);
    });

    it('counts all reaction rows per post', () => {
        expect(REACTION_COUNT_SQL).toContain('FROM reactions r');
        expect(REACTION_COUNT_SQL).toContain('r.post_id = p.id');
    });
});
