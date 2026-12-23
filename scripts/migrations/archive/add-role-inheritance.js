const mysql = require('mysql2/promise');
require('dotenv').config();

async function addRoleInheritance() {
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

        // Add inherits_from column to roles table
        await connection.execute(`
            ALTER TABLE roles 
            ADD COLUMN inherits_from INT NULL,
            ADD FOREIGN KEY (inherits_from) REFERENCES roles(id) ON DELETE SET NULL
        `);
        console.log('Added inherits_from column to roles table');

        // Update existing roles to set up inheritance hierarchy
        // moderator inherits from staff
        await connection.execute(`
            UPDATE roles 
            SET inherits_from = (SELECT id FROM roles WHERE name = 'staff' LIMIT 1)
            WHERE name = 'moderator'
        `);
        console.log('Set moderator to inherit from staff');

        // contributor inherits from user
        await connection.execute(`
            UPDATE roles 
            SET inherits_from = (SELECT id FROM roles WHERE name = 'user' LIMIT 1)
            WHERE name = 'contributor'
        `);
        console.log('Set contributor to inherit from user');

        // staff inherits from user
        await connection.execute(`
            UPDATE roles 
            SET inherits_from = (SELECT id FROM roles WHERE name = 'user' LIMIT 1)
            WHERE name = 'staff'
        `);
        console.log('Set staff to inherit from user');

        console.log('Role inheritance setup complete!');
        console.log('Hierarchy: admin (top) -> moderator -> staff -> user (base)');
        console.log('           contributor -> user (base)');

    } catch (error) {
        console.error('Error setting up role inheritance:', error);
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

addRoleInheritance();
