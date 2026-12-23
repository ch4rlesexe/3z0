const mysql = require('mysql2/promise');
require('dotenv').config();

async function addCommentPermissions() {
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

        // Define new permissions
        const newPermissions = [
            {
                name: 'wall.comment',
                description: 'Allow users to post comments on user walls',
                category: 'comments'
            },
            {
                name: 'post.comment',
                description: 'Allow users to comment on blog posts',
                category: 'comments'
            },
            {
                name: 'post.reply',
                description: 'Allow users to reply to comments on posts',
                category: 'comments'
            },
            {
                name: 'post.react',
                description: 'Allow users to react to posts and comments',
                category: 'comments'
            }
        ];

        // Add each permission
        for (const permission of newPermissions) {
            // Check if permission already exists
            const [existing] = await connection.execute(
                'SELECT id FROM permissions WHERE name = ?',
                [permission.name]
            );

            if (existing.length === 0) {
                await connection.execute(
                    'INSERT INTO permissions (name, description, category) VALUES (?, ?, ?)',
                    [permission.name, permission.description, permission.category]
                );
                console.log(`Added permission: ${permission.name}`);
            } else {
                console.log(`Permission already exists: ${permission.name}`);
            }
        }

        // Assign these permissions to the 'user' role by default
        const [userRole] = await connection.execute(
            'SELECT id FROM roles WHERE name = ?',
            ['user']
        );

        if (userRole.length > 0) {
            const userId = userRole[0].id;
            
            for (const permission of newPermissions) {
                // Check if permission is already assigned to user role
                const [existing] = await connection.execute(
                    'SELECT id FROM role_permissions WHERE role_id = ? AND permission_id = (SELECT id FROM permissions WHERE name = ?)',
                    [userId, permission.name]
                );

                if (existing.length === 0) {
                    await connection.execute(
                        'INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE name = ?',
                        [userId, permission.name]
                    );
                    console.log(`Assigned ${permission.name} to user role`);
                } else {
                    console.log(`${permission.name} already assigned to user role`);
                }
            }
        }

        console.log('Comment permissions setup complete!');

    } catch (error) {
        console.error('Error adding comment permissions:', error);
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

addCommentPermissions();
