const mysql = require('mysql2/promise');
require('dotenv').config();

async function setupDefaultInheritance() {
    let connection;
    
    try {
        // Create connection
        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            port: process.env.DB_PORT || 3306,
            database: process.env.DB_NAME || 'blog_db'
        });

        console.log('Connected to database');

        // Get the user role ID
        const [userRoles] = await connection.execute(
            'SELECT id FROM roles WHERE name = ?',
            ['user']
        );

        if (userRoles.length === 0) {
            console.error('User role not found!');
            return;
        }

        const userRoleId = userRoles[0].id;
        console.log('Found user role with ID:', userRoleId);

        // Get all other roles (excluding user and admin)
        const [otherRoles] = await connection.execute(
            'SELECT id, name FROM roles WHERE name NOT IN (?, ?)',
            ['user', 'admin']
        );

        console.log('Found roles to update:', otherRoles);

        // Set up inheritance relationships
        for (const role of otherRoles) {
            // Check if inheritance already exists
            const [existing] = await connection.execute(
                'SELECT id FROM role_inheritance WHERE child_role_id = ? AND parent_role_id = ?',
                [role.id, userRoleId]
            );

            if (existing.length === 0) {
                await connection.execute(
                    'INSERT INTO role_inheritance (child_role_id, parent_role_id) VALUES (?, ?)',
                    [role.id, userRoleId]
                );
                console.log(`Set ${role.name} to inherit from user`);
            } else {
                console.log(`${role.name} already inherits from user`);
            }
        }

        console.log('Default inheritance setup complete!');

    } catch (error) {
        console.error('Error setting up default inheritance:', error);
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

setupDefaultInheritance();
