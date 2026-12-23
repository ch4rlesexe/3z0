/**
 * Idempotent RBAC bootstrap: attaches the seeded `user` role when absent.
 */

async function ensureDefaultUserRole(pool, userId) {
    const uid = Number(userId);
    if (!uid || !Number.isFinite(uid)) return;
    try {
        const [existingRoles] = await pool.execute(
            'SELECT COUNT(*) AS cnt FROM user_roles WHERE user_id = ?',
            [uid]
        );
        const row0 = existingRoles && existingRoles[0];
        const raw = row0 && (row0.cnt != null ? row0.cnt : row0.role_count != null ? row0.role_count : Object.values(row0)[0]);
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0) return;

        const [userRole] = await pool.execute('SELECT id FROM roles WHERE name = ?', ['user']);
        if (!userRole || !userRole[0]) return;
        await pool.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [uid, userRole[0].id]);
    } catch (_) {
        /* roles table missing etc. — do not fail login */
    }
}

module.exports = { ensureDefaultUserRole };
