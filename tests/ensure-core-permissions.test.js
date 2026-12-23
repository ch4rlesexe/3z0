const {
    CONTRIBUTOR_DEFAULT_PERMISSIONS,
} = require('../lib/ensure-core-permissions');

describe('ensure-core-permissions', () => {
    it('defines the full contributor default permission set', () => {
        expect(CONTRIBUTOR_DEFAULT_PERMISSIONS).toEqual([
            'posts.view',
            'posts.create',
            'posts.edit',
            'posts.publish',
            'comments.view',
            'analytics.view',
        ]);
    });
});
