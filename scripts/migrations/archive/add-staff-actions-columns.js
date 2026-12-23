const pool = require('../config/database');

(async () => {
    try {
        console.log('Adding columns to staff_actions_log table...');

        // Add reason column
        try {
            await pool.execute(`
                ALTER TABLE staff_actions_log 
                ADD COLUMN reason VARCHAR(500) NULL AFTER description
            `);
            console.log('✓ Added reason column');
        } catch (error) {
            if (error.code === 'ER_DUP_FIELDNAME') {
                console.log('✗ reason column already exists');
            } else {
                throw error;
            }
        }

        // Add duration_hours column
        try {
            await pool.execute(`
                ALTER TABLE staff_actions_log 
                ADD COLUMN duration_hours INT NULL AFTER reason
            `);
            console.log('✓ Added duration_hours column');
        } catch (error) {
            if (error.code === 'ER_DUP_FIELDNAME') {
                console.log('✗ duration_hours column already exists');
            } else {
                throw error;
            }
        }

        // Add expires_at column
        try {
            await pool.execute(`
                ALTER TABLE staff_actions_log 
                ADD COLUMN expires_at DATETIME NULL AFTER duration_hours
            `);
            console.log('✓ Added expires_at column');
        } catch (error) {
            if (error.code === 'ER_DUP_FIELDNAME') {
                console.log('✗ expires_at column already exists');
            } else {
                throw error;
            }
        }

        console.log('\n✅ All columns added successfully!');
        
    } catch (error) {
        console.error('Error:', error);
    }
})();

