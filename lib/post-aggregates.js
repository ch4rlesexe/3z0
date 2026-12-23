/**
 * Post reaction/comment counts for list/detail queries.
 *
 * Default: denormalized posts.reaction_count / posts.comment_count (O(1)).
 * Set POST_COUNTS_LIVE_SUBQUERY=1 to force live correlated subqueries
 * (slower; useful when diagnosing count drift).
 */

const REACTION_COUNT_SQL = `(
    SELECT COUNT(*) FROM reactions r WHERE r.post_id = p.id
)`;

/**
 * Top-level approved, visible comments — matches guest comment list totals
 * on the post page (parent_id null/0, not hidden, not soft-deleted).
 */
const COMMENT_COUNT_SQL = `(
    SELECT COUNT(*) FROM comments c
    WHERE c.post_id = p.id
      AND c.is_approved = TRUE
      AND (c.is_hidden = FALSE OR c.is_hidden IS NULL)
      AND (c.parent_id IS NULL OR c.parent_id = 0)
      AND c.deleted_by_user_at IS NULL
      AND c.deleted_by_moderator_at IS NULL
)`;

const POST_COUNT_JOINS = '';

const useLiveSubquery = process.env.POST_COUNTS_LIVE_SUBQUERY === '1'
    || process.env.POST_COUNTS_LIVE_SUBQUERY === 'true';

const POST_COUNT_SELECT = useLiveSubquery
    ? `
    COALESCE(${REACTION_COUNT_SQL}, 0) AS reaction_count,
    COALESCE(${COMMENT_COUNT_SQL}, 0) AS comment_count
`
    : `
    COALESCE(p.reaction_count, 0) AS reaction_count,
    COALESCE(p.comment_count, 0) AS comment_count
`;

const POST_COUNT_SELECT_LIVE = `
    COALESCE(${REACTION_COUNT_SQL}, 0) AS reaction_count,
    COALESCE(${COMMENT_COUNT_SQL}, 0) AS comment_count
`;

module.exports = {
    POST_COUNT_JOINS,
    POST_COUNT_SELECT,
    POST_COUNT_SELECT_LIVE,
    REACTION_COUNT_SQL,
    COMMENT_COUNT_SQL,
    useLiveSubquery,
};
