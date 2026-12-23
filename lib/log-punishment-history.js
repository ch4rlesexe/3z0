const pool = require('../config/database');

async function logPunishmentHistory(userId, adminId, actionType, details, req = null) {
    try {
        const reason = details.reason || null;
        const durationHours = details.duration_hours || null;

        // Convert ISO string to MySQL datetime format
        let expiresAt = null;
        if (details.expires_at) {
            // If it's an ISO string, convert it to MySQL datetime format
            const expiresDate = new Date(details.expires_at);
            expiresAt = expiresDate.toISOString().slice(0, 19).replace('T', ' ');
        }

        const metadata = JSON.stringify(details);

        await pool.execute(
            `INSERT INTO punishment_history (user_id, admin_id, action_type, reason, duration_hours, expires_at, metadata, created_at) 
             VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
            [userId, adminId, actionType, reason, durationHours, expiresAt, metadata]
        );
    } catch (error) {
        console.error('Error logging punishment history:', error);
    }
}

module.exports = { logPunishmentHistory };