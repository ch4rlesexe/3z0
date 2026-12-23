const mysql = require('mysql2/promise');
require('dotenv').config();

async function createRoleInheritanceTable() {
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

        // Create role_inheritance table for multiple inheritance
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS role_inheritance (
                id INT AUTO_INCREMENT PRIMARY KEY,
                child_role_id INT NOT NULL,
                parent_role_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (child_role_id) REFERENCES roles(id) ON DELETE CASCADE,
                FOREIGN KEY (parent_role_id) REFERENCES roles(id) ON DELETE CASCADE,
                UNIQUE KEY unique_inheritance (child_role_id, parent_role_id)
            )
        `);
        console.log('Role inheritance table created');

        // Migrate existing single inheritance to multiple inheritance
        const [existingRoles] = await connection.execute(`
            SELECT id, inherits_from FROM roles WHERE inherits_from IS NOT NULL
        `);

        for (const role of existingRoles) {
            await connection.execute(`
                INSERT IGNORE INTO role_inheritance (child_role_id, parent_role_id)
                VALUES (?, ?)
            `, [role.id, role.inherits_from]);
        }
        console.log(`Migrated ${existingRoles.length} existing inheritance relationships`);

        // Remove the old inherits_from column (drop foreign key first)
        await connection.execute(`
            ALTER TABLE roles DROP FOREIGN KEY roles_ibfk_1
        `);
        console.log('Dropped foreign key constraint');
        
        await connection.execute(`
            ALTER TABLE roles DROP COLUMN inherits_from
        `);
        console.log('Removed old inherits_from column');

        console.log('Multiple role inheritance setup complete!');

    } catch (error) {
        console.error('Error setting up multiple role inheritance:', error);
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

createRoleInheritanceTable();
