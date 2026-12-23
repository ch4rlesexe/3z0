const pool = require('../config/database');

/**
 * Helper Function: Log User Activity
 * 
 * Records user activities for auditing purposes.
 * 
 * @param {number} userId - ID of the user performing the action
 * @param {string} activityType - Type of activity
 * @param {string} description - Description of the activity
 * @param {Request} req - Express request object (optional)
 * @returns {Promise<void>}
 */
async function logUserActivity(userId, activityType, description, req = null) {
    try {
        const ipAddress = req ? (req.ip || req.connection?.remoteAddress || null) : null;
        const userAgent = req ? (req.get?.('User-Agent') || null) : null;

        await pool.execute(
            `INSERT INTO user_activity_log (user_id, activity_type, description, ip_address, user_agent, created_at) 
             VALUES (?, ?, ?, ?, ?, NOW())`,
            [userId, activityType, description, ipAddress, userAgent]
        );
    } catch (error) {
        console.error('Error logging user activity:', error);
        // Don't throw error to avoid breaking the main functionality
    }
}

/**
 * Helper Function: Log Staff Actions
 * 
 * Records administrative actions for audit trails.
 * Handles both basic and extended staff action logging with metadata support.
 * 
 * @param {number} staffId - ID of the staff member performing the action
 * @param {string} actionType - Type of action
 * @param {string} description - Description of the action
 * @param {number} targetUserId - ID of user affected (optional)
 * @param {number} targetId - ID of target resource (optional)
 * @param {Request} req - Express request object (optional)
 * @param {Object} metadata - Additional metadata (reason, duration, expires_at) (optional)
 * @returns {Promise<void>}
 */
async function logStaffAction(staffId, actionType, description, targetUserId = null, targetId = null, req = null, metadata = null) {
    try {
        const ipAddress = req ? (req.ip || req.connection?.remoteAddress || null) : null;
        const userAgent = req ? (req.get?.('User-Agent') || null) : null;

        // First, try with reason/duration columns, if they don't exist, fallback to basic insert
        try {
            const reason = metadata && metadata.reason ? metadata.reason : null;
            const durationHours = metadata && metadata.duration_hours ? metadata.duration_hours : null;

            // Convert ISO string to MySQL datetime format
            let expiresAt = null;
            if (metadata && metadata.expires_at) {
                const expiresDate = new Date(metadata.expires_at);
                expiresAt = expiresDate.toISOString().slice(0, 19).replace('T', ' ');
            }

            await pool.execute(
                `INSERT INTO staff_actions_log (staff_id, action_type, description, target_user_id, target_id, ip_address, user_agent, reason, duration_hours, expires_at, created_at) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
                [staffId, actionType, description, targetUserId, targetId, ipAddress, userAgent, reason, durationHours, expiresAt]
            );
        } catch (insertError) {
            // If reason/duration columns don't exist, try basic insert
            if (insertError.code === 'ER_BAD_FIELD_ERROR') {
                await pool.execute(
                    `INSERT INTO staff_actions_log (staff_id, action_type, description, target_user_id, target_id, ip_address, user_agent, created_at) 
                     VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
                    [staffId, actionType, description, targetUserId, targetId, ipAddress, userAgent]
                );
            } else {
                throw insertError;
            }
        }
    } catch (error) {
        console.error('Error logging staff action:', error);
        // Don't throw error to avoid breaking the main functionality
    }
}

module.exports = {
    logUserActivity,
    logStaffAction
};
