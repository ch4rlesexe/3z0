const mysql = require('mysql2/promise');
require('dotenv').config();

async function testPermissions() {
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

        // Check if permissions were added
        const [permissions] = await connection.execute(`
            SELECT name, description, category 
            FROM permissions 
            WHERE name IN ('wall.comment', 'post.comment', 'post.reply', 'post.react')
            ORDER BY name
        `);

        console.log('\n=== New Permissions Added ===');
        permissions.forEach(perm => {
            console.log(`✅ ${perm.name}: ${perm.description} (${perm.category})`);
        });

        // Check if permissions are assigned to user role
        const [userRolePermissions] = await connection.execute(`
            SELECT p.name, p.description
            FROM permissions p
            JOIN role_permissions rp ON p.id = rp.permission_id
            JOIN roles r ON rp.role_id = r.id
            WHERE r.name = 'user' AND p.name IN ('wall.comment', 'post.comment', 'post.reply', 'post.react')
            ORDER BY p.name
        `);

        console.log('\n=== User Role Permissions ===');
        userRolePermissions.forEach(perm => {
            console.log(`✅ User role has: ${perm.name}`);
        });

        // Check all roles and their permissions
        const [allRoles] = await connection.execute(`
            SELECT r.name as role_name, COUNT(rp.permission_id) as permission_count
            FROM roles r
            LEFT JOIN role_permissions rp ON r.id = rp.role_id
            GROUP BY r.id, r.name
            ORDER BY r.is_system_role DESC, r.name
        `);

        console.log('\n=== All Roles Permission Count ===');
        allRoles.forEach(role => {
            console.log(`📊 ${role.role_name}: ${role.permission_count} permissions`);
        });

        // Check if any users have roles assigned
        const [usersWithRoles] = await connection.execute(`
            SELECT u.username, COUNT(ur.role_id) as role_count
            FROM users u
            LEFT JOIN user_roles ur ON u.id = ur.user_id
            GROUP BY u.id, u.username
            HAVING role_count > 0
            ORDER BY role_count DESC
            LIMIT 5
        `);

        console.log('\n=== Users with Roles ===');
        if (usersWithRoles.length > 0) {
            usersWithRoles.forEach(user => {
                console.log(`👤 ${user.username}: ${user.role_count} roles`);
            });
        } else {
            console.log('❌ No users have roles assigned yet');
        }

        console.log('\n✅ Permission system setup complete!');
        console.log('\n📋 Next steps:');
        console.log('1. Test wall commenting with different user roles');
        console.log('2. Test post commenting with different user roles');
        console.log('3. Test post replying with different user roles');
        console.log('4. Test post reacting with different user roles');
        console.log('5. Verify permission errors show "Permission \'X\' required"');

    } catch (error) {
        console.error('Error testing permissions:', error);
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

testPermissions();
