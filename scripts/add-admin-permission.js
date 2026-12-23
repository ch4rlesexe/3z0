const mysql = require('mysql2/promise');
require('dotenv').config();
const { mysqlConnectionOptions } = require('../lib/mysql-connection-options');

async function addAdminPermission() {
    let connection;
    
    try {
        // Create connection
        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            port: process.env.DB_PORT || 3306,
            database: process.env.DB_NAME || 'blog_db',
            ...mysqlConnectionOptions(),
        });

        console.log('Connected to database');

        // Add admin.access permission if it doesn't exist
        await connection.execute(`
            INSERT IGNORE INTO permissions (name, description, category) 
            VALUES ('admin.access', 'Access admin panel and dashboard', 'system')
        `);
        console.log('Admin access permission added');

        // Get the permission ID
        const [permissions] = await connection.execute(
            'SELECT id FROM permissions WHERE name = ?',
            ['admin.access']
        );

        if (permissions.length === 0) {
            console.error('Failed to find admin.access permission');
            return;
        }

        const permissionId = permissions[0].id;

        // Get admin role ID
        const [roles] = await connection.execute(
            'SELECT id FROM roles WHERE name = ?',
            ['admin']
        );

        if (roles.length === 0) {
            console.error('Admin role not found');
            return;
        }

        const roleId = roles[0].id;

        // Assign permission to admin role if not already assigned
        await connection.execute(`
            INSERT IGNORE INTO role_permissions (role_id, permission_id)
            VALUES (?, ?)
        `, [roleId, permissionId]);

        console.log('Admin access permission assigned to admin role');

        // Also assign to moderator role if it exists
        const [moderatorRoles] = await connection.execute(
            'SELECT id FROM roles WHERE name = ?',
            ['moderator']
        );

        if (moderatorRoles.length > 0) {
            const moderatorRoleId = moderatorRoles[0].id;
            await connection.execute(`
                INSERT IGNORE INTO role_permissions (role_id, permission_id)
                VALUES (?, ?)
            `, [moderatorRoleId, permissionId]);
            console.log('Admin access permission assigned to moderator role');
        }

        console.log('Admin permission setup completed successfully');

    } catch (error) {
        console.error('Error adding admin permission:', error);
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

// Run the script
addAdminPermission(); 