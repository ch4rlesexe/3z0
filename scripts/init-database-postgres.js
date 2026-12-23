/**
 * PostgreSQL schema bootstrap (paired with DB_DRIVER=postgres).
 * Creates the database if missing, applies scripts/postgres/bootstrap.sql,
 * seeds roles/permissions/settings, and optionally default users (same as MySQL init).
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config();
const { assertSafeDatabaseIdentifier } = require('../lib/safe-sql-ident');

function quoteIdent(name) {
    const n = String(name).replace(/"/g, '""');
    return `"${n}"`;
}

function loadBootstrapStatements() {
    const sqlPath = path.join(__dirname, 'postgres', 'bootstrap.sql');
    const raw = fs.readFileSync(sqlPath, 'utf8');
    return raw
        .split(/\r?\n--SPLIT--\r?\n/g)
        .map((s) => s.trim())
        .filter(Boolean);
}

async function ensureDatabase(adminClient, dbName) {
    const { rows } = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (rows.length) {
        console.log(`Database '${dbName}' already exists`);
        return;
    }
    await adminClient.query(`CREATE DATABASE ${quoteIdent(dbName)}`);
    console.log(`Database '${dbName}' created`);
}

async function runPostgresInit() {
    const host = process.env.DB_HOST || 'localhost';
    const user = process.env.DB_USER || 'postgres';
    const password = process.env.DB_PASSWORD || '';
    const port = Number(process.env.DB_PORT) || 5432;
    const database = assertSafeDatabaseIdentifier(process.env.DB_NAME, '3z0_blog');
    const adminDb = assertSafeDatabaseIdentifier(process.env.DB_POSTGRES_ADMIN_DB, 'postgres');

    const adminClient = new Client({ host, port, user, password, database: adminDb });
    await adminClient.connect();
    console.log(`Connected to PostgreSQL server (${adminDb})`);

    try {
        if (database !== adminDb) {
            await ensureDatabase(adminClient, database);
        }
    } finally {
        await adminClient.end();
    }

    const client = new Client({ host, port, user, password, database });
    await client.connect();
    console.log(`Using database '${database}'`);

    const stmts = loadBootstrapStatements();
    for (const st of stmts) {
        await client.query(st);
    }
    console.log('PostgreSQL DDL applied');
    const { ensureUserSchemaColumns } = require('../lib/ensure-user-schema');
    await ensureUserSchemaColumns((sql) => client.query(sql));
    console.log('Ensured users.newsletter_subscribed and verification token columns exist');

    // Idempotent upgrades for older bootstrap.sql installs (CREATE IF NOT EXISTS skips new cols)
    for (const sql of [
        'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP',
        'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS is_hidden SMALLINT DEFAULT 0',
        'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS upvote_count INT NOT NULL DEFAULT 0',
        'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS downvote_count INT NOT NULL DEFAULT 0',
        'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS reply_count INT NOT NULL DEFAULT 0',
        'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS deleted_by_user_at TIMESTAMP NULL',
        'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS deleted_by_moderator_at TIMESTAMP NULL',
        'ALTER TABLE comments ADD COLUMN IF NOT EXISTS upvote_count INT NOT NULL DEFAULT 0',
        'ALTER TABLE comments ADD COLUMN IF NOT EXISTS downvote_count INT NOT NULL DEFAULT 0',
        'ALTER TABLE comments ADD COLUMN IF NOT EXISTS reply_count INT NOT NULL DEFAULT 0',
        'ALTER TABLE comments ADD COLUMN IF NOT EXISTS deleted_by_user_at TIMESTAMP NULL',
        'ALTER TABLE comments ADD COLUMN IF NOT EXISTS deleted_by_moderator_at TIMESTAMP NULL',
    ]) {
        try {
            await client.query(sql);
        } catch (err) {
            console.warn('schema upgrade:', err && err.message ? err.message : err);
        }
    }

    await client.query(`
        INSERT INTO roles (name, description, color, is_system_role) VALUES
        ('admin', 'Full system administrator with all permissions', '#DC2626', 1),
        ('moderator', 'Can moderate content and manage users', '#059669', 1),
        ('contributor', 'Can create, edit, and publish posts, view analytics', '#2563EB', 1),
        ('staff', 'Can moderate comments and manage content', '#7C3AED', 1),
        ('user', 'Regular user with basic permissions', '#6B7280', 1)
        ON CONFLICT (name) DO NOTHING
    `);
    console.log('Default roles seeded');

    const defaultPerms = [
        ['users.view', 'View user profiles and information', 'user_management'],
        ['users.edit', 'Edit user information and settings', 'user_management'],
        ['users.delete', 'Delete user accounts', 'user_management'],
        ['users.ban', 'Ban and unban users', 'user_management'],
        ['users.verify', 'Verify user email addresses', 'user_management'],
        ['users.roles', 'Assign and manage user roles', 'user_management'],
        ['posts.view', 'View all posts including drafts', 'post_management'],
        ['posts.create', 'Create new posts', 'post_management'],
        ['posts.edit', 'Edit existing posts', 'post_management'],
        ['posts.delete', 'Delete posts', 'post_management'],
        ['posts.publish', 'Publish and unpublish posts', 'post_management'],
        ['posts.categories', 'Manage post categories', 'post_management'],
        ['comments.view', 'View all comments including pending', 'comment_management'],
        ['comments.approve', 'Approve and reject comments', 'comment_management'],
        ['comments.edit', 'Edit user comments', 'comment_management'],
        ['comments.delete', 'Delete comments', 'comment_management'],
        ['contributors.manage', 'Create and view contributor invite codes', 'user_management'],
        ['analytics.view', 'View analytics and statistics', 'analytics'],
        ['analytics.export', 'Export analytics data', 'analytics'],
        ['system.settings', 'Manage system settings', 'system'],
        ['system.backup', 'Create and manage backups', 'system'],
        ['system.logs', 'View system logs', 'system'],
        ['admin.access', 'Access admin panel and dashboard', 'system'],
        ['contact.manage', 'View and respond to contact form submissions', 'contact'],
        ['wall.comment', 'Post comments on walls', 'social'],
    ];
    for (const [name, desc, cat] of defaultPerms) {
        await client.query(
            'INSERT INTO permissions (name, description, category) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING',
            [name, desc, cat]
        );
    }
    console.log('Default permissions seeded');

    const rolePermissionsMapping = [
        ['admin', 'users.view'],
        ['admin', 'users.edit'],
        ['admin', 'users.delete'],
        ['admin', 'users.ban'],
        ['admin', 'users.verify'],
        ['admin', 'users.roles'],
        ['admin', 'posts.view'],
        ['admin', 'posts.create'],
        ['admin', 'posts.edit'],
        ['admin', 'posts.delete'],
        ['admin', 'posts.publish'],
        ['admin', 'posts.categories'],
        ['admin', 'comments.view'],
        ['admin', 'comments.approve'],
        ['admin', 'comments.edit'],
        ['admin', 'comments.delete'],
        ['admin', 'contributors.manage'],
        ['admin', 'analytics.view'],
        ['admin', 'analytics.export'],
        ['admin', 'system.settings'],
        ['admin', 'system.backup'],
        ['admin', 'system.logs'],
        ['admin', 'admin.access'],
        ['admin', 'contact.manage'],
        ['moderator', 'users.view'],
        ['moderator', 'users.edit'],
        ['moderator', 'users.ban'],
        ['moderator', 'users.verify'],
        ['moderator', 'posts.view'],
        ['moderator', 'posts.edit'],
        ['moderator', 'posts.publish'],
        ['moderator', 'comments.view'],
        ['moderator', 'comments.approve'],
        ['moderator', 'comments.edit'],
        ['moderator', 'comments.delete'],
        ['moderator', 'analytics.view'],
        ['moderator', 'contact.manage'],
        ['contributor', 'posts.view'],
        ['contributor', 'posts.create'],
        ['contributor', 'posts.edit'],
        ['contributor', 'posts.publish'],
        ['contributor', 'comments.view'],
        ['contributor', 'analytics.view'],
        ['staff', 'posts.view'],
        ['staff', 'comments.view'],
        ['staff', 'comments.approve'],
        ['staff', 'comments.edit'],
        ['staff', 'comments.delete'],
        ['user', 'posts.view'],
    ];
    for (const [roleName, permissionName] of rolePermissionsMapping) {
        await client.query(
            `INSERT INTO role_permissions (role_id, permission_id)
             SELECT r.id, p.id FROM roles r, permissions p
             WHERE r.name = $1 AND p.name = $2
             ON CONFLICT (role_id, permission_id) DO NOTHING`,
            [roleName, permissionName]
        );
    }
    console.log('Role permissions mapped');

    const defaultBlogPost = `<h2>Introducing your NEW Blog site!</h2><p>A place where innovative and thought-provoking content is born. This space is where ideas and conversations will live. To better the future of all and create an environment where we can all share ideas.</p><h3>--- Provided to you by Z0Group ---</h3><p>This platform will host tutorials, project breakdowns, insights, and tools and systems powering your new blog site.</p><p><br /></p><h2>Core Blog Features:</h2><ul><li>User Authentication</li><li>Blog Posts</li><li>Reactions</li><li>Comments System</li><li>Wall Messages</li><li>User Profiles</li><li>Follow System</li><li>Notifications</li></ul><p><br /></p><h2>Administrator Controls:</h2><ul><li>Dashboard</li><li>User/Post Management</li><li>Role-Based Access Control</li><li>Analytics</li><li>Punishment History</li><li>Activity Logging</li></ul><p><br /></p><h3>User Setting &amp; Profile Management:</h3><p>My Profile -&gt; Account settings -&gt; Profile -&gt; Change Picture or Banner Image (<em><u>Change Picture/Banner Image Update BIO and Name</u></em>)</p><p>Account settings -&gt; Security (<em><u>To Change Password</u></em>)</p><p>Account settings -&gt; Social Links (<em><u>Link your Socials or Custom Links</u></em>)</p><p>Account settings -&gt; Contributor Access (<em><u>enter provided code to become Contributor</u></em>)</p><p>Account settings -&gt; Danger Zone (<em><u>Disable or Delete Account</u></em>)</p><p><br /></p><h3>Contributer Tools:</h3><p>Contributor Panel -&gt; Write a New Post -&gt; Enter Details -&gt; Publish (<em><u>Edit Existing Posts</u></em>)</p><p><br /></p><h3>Admin Panel:</h3><p>Admin Panel -&gt; Dashboard (<em><u>Shows Analytics</u></em>)</p><p>Admin Panel -&gt; Posts (<em><u>Able to Edit or Remove Unwanted Posts</u></em>)</p><p>Admin Panel -&gt; Users (<em><u>Manage Users</u></em>)</p><p>Admin Panel -&gt; Comments (<em><u>Manage Comments</u></em>)</p><p>Admin Panel -&gt; Wall Comments (<em><u>Manage Wall Comments</u></em>)</p><p>Admin Panel -&gt; Contact Requests (<em><u>Manage Contact Form Submissions</u></em>)</p><p>Admin Panel -&gt; Analytics (<em><u>More Detailed Analytical View</u></em>)</p><p>Admin Panel -&gt; <em><u>User Activity</u></em></p><p>Admin Panel -&gt; Roles (<em><u>Manage and Edit Roles</u></em>)</p><p>Admin Panel -&gt; Moderation (<em><u>Approve Pending Comments</u></em>)</p><p>Admin Panel -&gt; Staff Actions (<em><u>A Log of staff actions</u></em>)</p><p>Admin Panel -&gt; Punishments (<em><u>Bans, warnings, or related actions</u></em>)</p><p>Admin Panel -&gt; Categories (<em><u>Change Categories Given</u></em>)</p><p>Admin Panel -&gt; <em><u>Announcements</u></em></p><p>Admin Panel -&gt; Audit Log (<em><u>Authentication and other Security Logs</u></em>)</p><p>Admin Panel -&gt; Settings (<em><u>Different Settings for Site and Email</u></em>)</p><p>Admin Panel -&gt; Contributor Codes (<em><u>Assign Contributor Codes</u></em>)</p><p>Admin Panel -&gt; Terminal (<em><u>Terminal style admin commands</u></em>)</p><p><br /></p><p>This blog site is fully operational and ready to make your own. Start by customizing your profile, after which try creating your own post. See where this takes you, and as you continue to build and bring more people to contribiute, the admin panel will help you manage it with ease.</p>`;

    const defaults = [
        ['site_name', '3Z0'],
        ['site_tagline', 'Modern Blog & Insights | Technology, Design & Innovation'],
        ['maintenance_mode', '0'],
        ['comment_moderation', 'auto_approve'],
        ['contact_requests_open', '1'],
        ['admin_ip_lock_enabled', '0'],
        ['admin_ip_allowlist', ''],
        ['default_blog_post', defaultBlogPost]
    ];
    for (const [k, v] of defaults) {
        await client.query(
            'INSERT INTO site_settings ("key", value) VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING',
            [k, v]
        );
    }
    console.log('Default settings seeded');

    const { rows: catCount } = await client.query('SELECT COUNT(*)::int AS c FROM post_categories');
    if (catCount[0].c === 0) {
        const cats = ['Technology', 'Design', 'Finance', 'Lifestyle', 'General'];
        for (const cat of cats) {
            await client.query('INSERT INTO post_categories (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [cat]);
        }
        console.log('Default categories seeded');
    }

    console.log('Default user seeding is disabled. Use /setup to create your first admin account.');

    await client.end();
    console.log('\nPostgreSQL initialization completed successfully!');
}

module.exports = { runPostgresInit };

if (require.main === module) {
    runPostgresInit().catch((e) => {
        console.error(e);
        process.exit(1);
    });
}
