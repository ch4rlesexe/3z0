/**
 * Database Initialization Script
 * 
 * Creates the database schema for the 3Z0 Blog Platform.
 * This script should be run once during initial setup to create all necessary tables,
 * indexes, and relationships.
 * 
 * Features:
 * - When DB_DRIVER=postgres: runs scripts/init-database-postgres.js (see scripts/postgres/bootstrap.sql)
 * - Otherwise (MySQL): creates database if missing, tables, indexes, FKs; idempotent ALTERs for upgrades
 * - Seeds roles, permissions, settings; optional default dev users only if users table is empty
 *
 * @module scripts/init-database
 * @requires mysql2/promise
 * @requires dotenv
 * 
 * @example
 * // Run from command line:
 * node scripts/init-database.js
 * // Or via npm:
 * npm run init-db
 */

const mysql = require('mysql2/promise');
const { mysqlConnectionOptions } = require('../lib/mysql-connection-options');
require('dotenv').config();
const { getDriver } = require('../lib/db-dialect');
const { assertSafeDatabaseIdentifier } = require('../lib/safe-sql-ident');

/**
 * Main Database Initialization Function
 * 
 * Orchestrates the creation of all database tables and relationships.
 * Handles errors gracefully and provides detailed console output.
 * 
 * @returns {Promise<void>}
 * @throws {Error} If database connection fails or critical errors occur
 */
async function initializeDatabase() {
    if (getDriver() === 'postgres') {
        const { runPostgresInit } = require('./init-database-postgres');
        await runPostgresInit();
        return;
    }

    let connection;

    try {
        // Create connection without database first
        const dbName = assertSafeDatabaseIdentifier(process.env.DB_NAME, '3z0_blog');
        const dbPort = Number(process.env.DB_PORT) || 3306;

        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            port: dbPort,
            ...mysqlConnectionOptions(),
        });

        console.log('Connected to MySQL server');

        // Create database if it doesn't exist (name validated — never interpolate raw env).
        // USE / CREATE DATABASE are not valid prepared-statement targets in mysql2
        // (ER_UNSUPPORTED_PS) — must go through query(), not execute().
        await connection.query(`CREATE DATABASE IF NOT EXISTS ${dbName}`);
        console.log(`Database '${dbName}' created or already exists`);

        await connection.query(`USE ${dbName}`);

        // Create users table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(50) UNIQUE NOT NULL,
                email VARCHAR(100) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                first_name VARCHAR(50),
                last_name VARCHAR(50),
                display_name VARCHAR(100),
                profile_picture VARCHAR(255),
                banner_image VARCHAR(255),
                bio TEXT,
                social_links JSON,
                is_admin BOOLEAN DEFAULT FALSE,
                is_verified BOOLEAN DEFAULT FALSE,
                email_verified BOOLEAN DEFAULT FALSE,
                verification_token VARCHAR(255),
                verification_token_hash VARCHAR(64),
                verification_token_expires DATETIME NULL,
                reset_token VARCHAR(255),
                reset_token_expires DATETIME,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                is_banned BOOLEAN DEFAULT FALSE,
                is_deactivated BOOLEAN DEFAULT FALSE,
                deactivated_at TIMESTAMP NULL,
                ban_reason TEXT,
                deactivation_reason TEXT,
                registration_ip VARCHAR(45),
                user_agent TEXT,
                last_login_at DATETIME,
                login_count INT DEFAULT 0,
                wall_locked BOOLEAN DEFAULT FALSE,
                ban_expires_at DATETIME NULL,
                deactivation_expires_at DATETIME NULL,
                is_muted TINYINT(1) NOT NULL DEFAULT 0,
                mute_expires_at DATETIME NULL,
                mute_reason VARCHAR(255) NULL,
                avatar VARCHAR(255),
                account_status VARCHAR(20) DEFAULT 'active',
                username_changed_at DATETIME NULL,
                display_name_changed_at DATETIME NULL,
                google_id VARCHAR(100) UNIQUE NULL,
                github_id VARCHAR(100) UNIQUE NULL,
                newsletter_subscribed TINYINT(1) NOT NULL DEFAULT 0
            )
        `);
        console.log('Users table created');

        // Add missing columns to users table if they don't exist
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN display_name VARCHAR(100)`);
            console.log('Added display_name column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN profile_picture VARCHAR(255)`);
            console.log('Added profile_picture column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN banner_image VARCHAR(255)`);
            console.log('Added banner_image column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN bio TEXT`);
            console.log('Added bio column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN social_links JSON`);
            console.log('Added social_links column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN email_verified BOOLEAN DEFAULT FALSE`);
            console.log('Added email_verified column to users table');
        } catch (error) {
            // Column already exists
        }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN verification_token_hash VARCHAR(64) NULL`);
            console.log('Added verification_token_hash column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN verification_token_expires DATETIME NULL`);
            console.log('Added verification_token_expires column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD INDEX idx_users_verification_token_hash (verification_token_hash)`);
            console.log('Added idx_users_verification_token_hash index to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN is_banned BOOLEAN DEFAULT FALSE`);
            console.log('Added is_banned column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN is_deactivated BOOLEAN DEFAULT FALSE`);
            console.log('Added is_deactivated column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN ban_reason TEXT`);
            console.log('Added ban_reason column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN deactivation_reason TEXT`);
            console.log('Added deactivation_reason column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN registration_ip VARCHAR(45)`);
            console.log('Added registration_ip column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN user_agent TEXT`);
            console.log('Added user_agent column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN last_login_at DATETIME`);
            console.log('Added last_login_at column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN login_count INT DEFAULT 0`);
            console.log('Added login_count column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN hide_followers TINYINT(1) NOT NULL DEFAULT 0`);
            console.log('Added hide_followers column to users table');
        } catch (error) {
            // Column already exists
        }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN hide_following TINYINT(1) NOT NULL DEFAULT 0`);
            console.log('Added hide_following column to users table');
        } catch (error) {
            // Column already exists
        }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN ban_expires_at DATETIME NULL`);
            console.log('Added ban_expires_at column to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN deactivation_expires_at DATETIME NULL`);
            console.log('Added deactivation_expires_at column to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN avatar VARCHAR(255)`);
            console.log('Added avatar column to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN account_status VARCHAR(20) DEFAULT 'active'`);
            console.log('Added account_status column to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN username_changed_at DATETIME NULL`);
            console.log('Added username_changed_at column to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN display_name_changed_at DATETIME NULL`);
            console.log('Added display_name_changed_at column to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN is_contributor BOOLEAN DEFAULT FALSE`);
            console.log('Added is_contributor column to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN google_id VARCHAR(100) UNIQUE NULL`);
            console.log('Added google_id column to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN github_id VARCHAR(100) UNIQUE NULL`);
            console.log('Added github_id column to users table');
        } catch (error) { }

        // token_version: bumped on password change / forced logout to invalidate
        // all outstanding JWTs for the user. Auth middleware verifies the tv
        // claim in each token against this column. Safe default is 0.
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0`);
            console.log('Added token_version column to users table');
        } catch (error) { }
        try {
            const [tvBackfill] = await connection.execute(
                'UPDATE users SET token_version = 1 WHERE token_version IS NULL'
            );
            const tvCount = tvBackfill && (tvBackfill.affectedRows ?? tvBackfill.rowCount ?? 0);
            if (tvCount > 0) {
                console.log(`Backfilled token_version for ${tvCount} user(s).`);
            }
        } catch (error) { }

        // ─── Two-Factor Authentication (TOTP) ────────────────────────────
        // totp_secret      Base32 secret shared with the user's authenticator
        //                  app. Stored in plaintext because if this DB row is
        //                  breached, session tokens and password hashes are
        //                  too — re-encrypting it in-process wouldn't help.
        // totp_enabled     Becomes true only AFTER the user verifies a code,
        //                  so a stale setup attempt doesn't lock them out.
        // totp_enrolled_at Timestamp for audit.
        // totp_backup_codes JSON array of bcrypt hashes of one-time backup
        //                  codes (the user sees the plaintext only once,
        //                  at enrollment). Hashed so a DB dump can't reveal
        //                  them.
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN totp_secret VARCHAR(128) NULL`);
            console.log('Added totp_secret column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN totp_enabled TINYINT(1) NOT NULL DEFAULT 0`);
            console.log('Added totp_enabled column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN totp_enrolled_at DATETIME NULL`);
            console.log('Added totp_enrolled_at column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN totp_backup_codes JSON NULL`);
            console.log('Added totp_backup_codes column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN admin_mfa_disable_code_hash VARCHAR(64) NULL`);
            console.log('Added admin_mfa_disable_code_hash column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN admin_mfa_disable_expires DATETIME NULL`);
            console.log('Added admin_mfa_disable_expires column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN admin_mfa_disable_requested_by INT NULL`);
            console.log('Added admin_mfa_disable_requested_by column to users table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN newsletter_subscribed TINYINT(1) NOT NULL DEFAULT 0`);
            console.log('Added newsletter_subscribed column to users table');
        } catch (_) {}
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN is_archived TINYINT(1) NOT NULL DEFAULT 0`);
            console.log('Added is_archived column to users table');
        } catch (_) {}
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN archived_username VARCHAR(50) NULL`);
            console.log('Added archived_username column to users table');
        } catch (_) {}
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN archived_at DATETIME NULL`);
            console.log('Added archived_at column to users table');
        } catch (error) { }

        // ─── Login Lockout ───────────────────────────────────────────────
        // Per-account sliding lockout: after N consecutive failed logins
        // within a short window, the account is temporarily rejected even
        // with the correct password. Far more useful than pure IP limits
        // because it protects against credential stuffing from rotating
        // IPs targeting a specific user.
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN failed_login_count INT NOT NULL DEFAULT 0`);
            console.log('Added failed_login_count column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN failed_login_reset_at DATETIME NULL`);
            console.log('Added failed_login_reset_at column to users table');
        } catch (error) { }
        try {
            await connection.execute(`ALTER TABLE users ADD COLUMN locked_until DATETIME NULL`);
            console.log('Added locked_until column to users table');
        } catch (error) { }

        // Create posts table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS posts (
                id INT AUTO_INCREMENT PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                slug VARCHAR(255) UNIQUE NOT NULL,
                content LONGTEXT NOT NULL,
                excerpt TEXT,
                featured_image VARCHAR(255),
                author_id INT NOT NULL,
                status ENUM('draft', 'published', 'archived') DEFAULT 'draft',
                category VARCHAR(50) DEFAULT 'General',
                tags JSON,
                comments_locked BOOLEAN DEFAULT FALSE,
                view_count INT DEFAULT 0,
                published_at DATETIME,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
        console.log('Posts table created');

        // Update content column to LONGTEXT if it exists as TEXT
        try {
            await connection.execute(`ALTER TABLE posts MODIFY COLUMN content LONGTEXT NOT NULL`);
            console.log('Updated posts.content column to LONGTEXT');
        } catch (error) {
            // Column might not exist or already be LONGTEXT
            console.log('Posts content column update skipped:', error.message);
        }

        // Add 'scheduled' to status enum for scheduled publishing
        try {
            await connection.execute(`ALTER TABLE posts MODIFY COLUMN status ENUM('draft', 'published', 'archived', 'scheduled') DEFAULT 'draft'`);
            console.log('Added scheduled status to posts');
        } catch (error) {
            console.log('Posts status enum update skipped:', error.message);
        }

        try {
            await connection.execute(`ALTER TABLE posts ADD COLUMN staff_disabled TINYINT(1) NOT NULL DEFAULT 0`);
            console.log('Added posts.staff_disabled');
        } catch (error) { }

        // Add contributor/dashboard performance indexes
        try {
            await connection.execute(`ALTER TABLE posts ADD INDEX idx_posts_author_created (author_id, created_at)`);
            console.log('Added idx_posts_author_created index');
        } catch (_) { }
        try {
            await connection.execute(`ALTER TABLE posts ADD INDEX idx_posts_status_category (status, category)`);
            console.log('Added idx_posts_status_category index');
        } catch (_) { }
        try {
            await connection.execute(`ALTER TABLE posts ADD INDEX idx_posts_status_published (status, published_at)`);
            console.log('Added idx_posts_status_published index');
        } catch (_) { }
        try {
            await connection.execute(`ALTER TABLE punishment_history ADD INDEX idx_punishment_user_action_created (user_id, action_type, created_at)`);
            console.log('Added idx_punishment_user_action_created index');
        } catch (_) { }

        // Create reactions table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS reactions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                post_id INT NOT NULL,
                user_id INT NOT NULL,
                reaction_type ENUM('like', 'love', 'laugh', 'wow', 'sad', 'angry', 'fire', 'sick', 'thumbs_down') DEFAULT 'like',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                UNIQUE KEY unique_reaction (post_id, user_id, reaction_type)
            )
        `);
        console.log('Reactions table created');

        // Update reaction_type enum if needed
        try {
            await connection.execute(`ALTER TABLE reactions MODIFY COLUMN reaction_type ENUM('like', 'love', 'laugh', 'wow', 'sad', 'angry', 'fire', 'sick', 'thumbs_down') DEFAULT 'like'`);
            console.log('Updated reactions enum to include all reaction types');
        } catch (error) {
            console.log('Reactions enum update skipped:', error.message);
        }

        // Create post_coauthors table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS post_coauthors (
                id INT AUTO_INCREMENT PRIMARY KEY,
                post_id INT NOT NULL,
                user_id INT NOT NULL,
                added_by INT NOT NULL,
                status ENUM('pending', 'accepted') DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (added_by) REFERENCES users(id) ON DELETE CASCADE,
                UNIQUE KEY unique_post_user (post_id, user_id)
            )
        `);
        console.log('Post coauthors table created');

        // Create comments table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS comments (
                id INT AUTO_INCREMENT PRIMARY KEY,
                post_id INT NOT NULL,
                user_id INT NOT NULL,
                parent_id INT NULL,
                parent_comment_id INT NULL,
                content TEXT NOT NULL,
                is_approved BOOLEAN DEFAULT TRUE,
                is_hidden BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (parent_id) REFERENCES comments(id) ON DELETE CASCADE,
                FOREIGN KEY (parent_comment_id) REFERENCES comments(id) ON DELETE CASCADE
            )
        `);
        console.log('Comments table created');

        // Create comment_votes table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS comment_votes (
                comment_id INT NOT NULL,
                user_id INT NOT NULL,
                vote_type ENUM('up', 'down') NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (comment_id, user_id),
                KEY idx_comment_vote_type (comment_id, vote_type),
                FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
        console.log('Comment votes table created');

        // Create sessions table for session storage
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS sessions (
                session_id VARCHAR(128) PRIMARY KEY,
                expires INT NOT NULL,
                data TEXT
            )
        `);
        console.log('Sessions table created');

        // Create wall_messages table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS wall_messages (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                author_id INT NOT NULL,
                message TEXT NOT NULL,
                parent_id INT NULL,
                is_approved BOOLEAN DEFAULT TRUE,
                is_hidden BOOLEAN DEFAULT FALSE,
                upvote_count INT NOT NULL DEFAULT 0,
                downvote_count INT NOT NULL DEFAULT 0,
                reply_count INT NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (parent_id) REFERENCES wall_messages(id) ON DELETE CASCADE
            )
        `);
        console.log('Wall messages table created');

        // Create wall_message_votes table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS wall_message_votes (
                wall_message_id INT NOT NULL,
                user_id INT NOT NULL,
                vote_type ENUM('up', 'down') NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (wall_message_id, user_id),
                KEY idx_wall_msg_vote_type (wall_message_id, vote_type),
                FOREIGN KEY (wall_message_id) REFERENCES wall_messages(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
        console.log('Wall message votes table created');

        // Add parent_id column to existing wall_messages table if it doesn't exist
        try {
            await connection.execute(`ALTER TABLE wall_messages ADD COLUMN parent_id INT NULL`);
            await connection.execute(`ALTER TABLE wall_messages ADD FOREIGN KEY (parent_id) REFERENCES wall_messages(id) ON DELETE CASCADE`);
            console.log('Added parent_id column to wall_messages table');
        } catch (error) {
            // Column already exists
            console.log('parent_id column already exists in wall_messages table');
        }

        // Add is_hidden column to comments table
        try {
            await connection.execute(`ALTER TABLE comments ADD COLUMN is_hidden BOOLEAN DEFAULT FALSE`);
            console.log('Added is_hidden column to comments table');
        } catch (_) { }

        // Add is_hidden column to wall_messages table
        try {
            await connection.execute(`ALTER TABLE wall_messages ADD COLUMN is_hidden BOOLEAN DEFAULT FALSE`);
            console.log('Added is_hidden column to wall_messages table');
        } catch (_) { }

        // Add updated_at column to wall_messages table (FINDING-004: wall edit 500 fix)
        try {
            await connection.execute(`ALTER TABLE wall_messages ADD COLUMN updated_at TIMESTAMP NULL`);
            console.log('Added updated_at column to wall_messages table');
        } catch (_) { }

        // Add indexing for comment sorting performance
        try {
            await connection.execute(`ALTER TABLE comment_votes ADD INDEX idx_comment_vote_type (comment_id, vote_type)`);
            console.log('Added performance index to comment_votes');
        } catch (_) { }

        // Add indexing for wall messages sorting
        try {
            await connection.execute(`ALTER TABLE wall_message_votes ADD INDEX idx_wall_msg_vote_type (wall_message_id, vote_type)`);
            console.log('Added performance index to wall_message_votes');
        } catch (_) { }

        for (const sql of [
            'ALTER TABLE wall_messages ADD COLUMN upvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE wall_messages ADD COLUMN downvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE wall_messages ADD COLUMN reply_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE comments ADD COLUMN upvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE comments ADD COLUMN downvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE comments ADD COLUMN reply_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE notifications ADD COLUMN related_post_id INT NULL',
            'ALTER TABLE comments ADD COLUMN deleted_by_user_at TIMESTAMP NULL',
            'ALTER TABLE comments ADD COLUMN deleted_by_moderator_at TIMESTAMP NULL',
            'ALTER TABLE wall_messages ADD COLUMN deleted_by_user_at TIMESTAMP NULL',
            'ALTER TABLE wall_messages ADD COLUMN deleted_by_moderator_at TIMESTAMP NULL',
        ]) {
            try {
                await connection.execute(sql);
                console.log('Applied:', sql.slice(0, 55));
            } catch (_) { /* column exists */ }
        }

        // Create roles table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS roles (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(100) NOT NULL UNIQUE,
                description TEXT,
                color VARCHAR(7) DEFAULT '#6B7280',
                is_system_role BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        console.log('Roles table created');

        // Add missing columns to roles table if they don't exist
        try {
            await connection.execute(`ALTER TABLE roles ADD COLUMN color VARCHAR(7) DEFAULT '#6B7280'`);
            console.log('Added color column to roles table');
        } catch (e) { }
        try {
            await connection.execute(`ALTER TABLE roles ADD COLUMN is_system_role BOOLEAN DEFAULT FALSE`);
            console.log('Added is_system_role column to roles table');
        } catch (e) { }
        try {
            await connection.execute(`ALTER TABLE roles ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`);
            console.log('Added updated_at column to roles table');
        } catch (e) { }

        // Create role_inheritance table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS role_inheritance (
                id INT AUTO_INCREMENT PRIMARY KEY,
                parent_role_id INT NOT NULL,
                child_role_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (parent_role_id) REFERENCES roles(id) ON DELETE CASCADE,
                FOREIGN KEY (child_role_id) REFERENCES roles(id) ON DELETE CASCADE,
                UNIQUE KEY unique_inheritance (parent_role_id, child_role_id)
            )
        `);
        console.log('Role inheritance table created');

        // Create permissions table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS permissions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(100) NOT NULL UNIQUE,
                description TEXT,
                category VARCHAR(50) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        console.log('Permissions table created');

        // Create user_roles table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS user_roles (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                role_id INT NOT NULL,
                assigned_by INT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
                FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL,
                UNIQUE KEY unique_user_role (user_id, role_id)
            )
        `);
        console.log('User roles table created');

        // Create role_permissions table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS role_permissions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                role_id INT NOT NULL,
                permission_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
                FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE,
                UNIQUE KEY unique_role_permission (role_id, permission_id)
            )
        `);
        console.log('Role permissions table created');

        // Seed default roles
        await connection.execute(`
            INSERT IGNORE INTO roles (name, description, color, is_system_role) VALUES
            ('admin', 'Full system administrator with all permissions', '#DC2626', TRUE),
            ('moderator', 'Can moderate content and manage users', '#059669', TRUE),
            ('contributor', 'Can create, edit, and publish posts, view analytics', '#2563EB', TRUE),
            ('staff', 'Can moderate comments and manage content', '#7C3AED', TRUE),
            ('user', 'Regular user with basic permissions', '#6B7280', TRUE)
        `);
        console.log('Default roles seeded');

        // Seed default permissions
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
            ['wall.comment', 'Post comments on walls', 'social']
        ];

        for (const [name, desc, cat] of defaultPerms) {
            await connection.execute('INSERT IGNORE INTO permissions (name, description, category) VALUES (?, ?, ?)', [name, desc, cat]);
        }
        console.log('Default permissions seeded');

        // Map permissions to roles
        const rolePermissionsMapping = [
            ['admin', 'users.view'], ['admin', 'users.edit'], ['admin', 'users.delete'], ['admin', 'users.ban'],
            ['admin', 'users.verify'], ['admin', 'users.roles'], ['admin', 'posts.view'], ['admin', 'posts.create'],
            ['admin', 'posts.edit'], ['admin', 'posts.delete'], ['admin', 'posts.publish'], ['admin', 'posts.categories'],
            ['admin', 'comments.view'], ['admin', 'comments.approve'], ['admin', 'comments.edit'], ['admin', 'comments.delete'],
            ['admin', 'contributors.manage'],
            ['admin', 'analytics.view'], ['admin', 'analytics.export'], ['admin', 'system.settings'], ['admin', 'system.backup'],
            ['admin', 'system.logs'], ['admin', 'admin.access'], ['admin', 'contact.manage'],
            ['moderator', 'users.view'], ['moderator', 'users.edit'], ['moderator', 'users.ban'], ['moderator', 'users.verify'],
            ['moderator', 'posts.view'], ['moderator', 'posts.edit'], ['moderator', 'posts.publish'],
            ['moderator', 'comments.view'], ['moderator', 'comments.approve'], ['moderator', 'comments.edit'], ['moderator', 'comments.delete'],
            ['moderator', 'analytics.view'], ['moderator', 'contact.manage'],
            ['contributor', 'posts.view'], ['contributor', 'posts.create'], ['contributor', 'posts.edit'],
            ['contributor', 'posts.publish'],
            ['contributor', 'comments.view'], ['contributor', 'analytics.view'],
            ['staff', 'posts.view'], ['staff', 'comments.view'], ['staff', 'comments.approve'], ['staff', 'comments.edit'],
            ['staff', 'comments.delete'],
            ['user', 'posts.view']
        ];

        for (const [roleName, permissionName] of rolePermissionsMapping) {
            await connection.execute(`
                INSERT IGNORE INTO role_permissions (role_id, permission_id)
                SELECT r.id, p.id FROM roles r, permissions p
                WHERE r.name = ? AND p.name = ?
            `, [roleName, permissionName]);
        }
        console.log('Role permissions mapped');

        // Add status column to post_coauthors table
        try {
            await connection.execute(`ALTER TABLE post_coauthors ADD COLUMN status ENUM('pending', 'accepted') DEFAULT 'pending'`);
            console.log('Added status column to post_coauthors table');
        } catch (error) {
            console.log('status column already exists in post_coauthors table');
        }
        // Add parent_comment_id column to comments table
        try {
            await connection.execute(`ALTER TABLE comments ADD COLUMN parent_comment_id INT NULL`);
            await connection.execute(`ALTER TABLE comments ADD FOREIGN KEY (parent_comment_id) REFERENCES comments(id) ON DELETE CASCADE`);
            console.log('Added parent_comment_id column to comments table');
        } catch (error) {
            // Column already exists
            console.log('parent_comment_id column already exists in comments table');
        }

        // Create user_session_time table for tracking total time spent
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS user_session_time (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                session_id VARCHAR(255) NOT NULL,
                start_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                end_time TIMESTAMP NULL,
                duration_seconds INT DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
        console.log('User session time table created');

        // Create post_analytics table for detailed post tracking
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS post_analytics (
                id INT AUTO_INCREMENT PRIMARY KEY,
                post_id INT NOT NULL,
                user_id INT,
                session_id VARCHAR(255),
                ip_address VARCHAR(45),
                user_agent TEXT,
                referrer VARCHAR(500),
                country VARCHAR(100),
                region VARCHAR(100),
                city VARCHAR(100),
                latitude DECIMAL(10, 8),
                longitude DECIMAL(11, 8),
                device_type ENUM('desktop', 'mobile', 'tablet') DEFAULT 'desktop',
                browser VARCHAR(100),
                os VARCHAR(100),
                screen_resolution VARCHAR(20),
                time_on_page INT DEFAULT 0,
                scroll_depth INT DEFAULT 0,
                engagement_score DECIMAL(5,2) DEFAULT 0,
                bounce BOOLEAN DEFAULT FALSE,
                exit_page BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            )
        `);
        console.log('Post analytics table created');

        // Create page_views table for general page tracking
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS page_views (
                id INT AUTO_INCREMENT PRIMARY KEY,
                page_url VARCHAR(500) NOT NULL,
                page_title VARCHAR(255),
                user_id INT,
                session_id VARCHAR(255),
                ip_address VARCHAR(45),
                user_agent TEXT,
                referrer VARCHAR(500),
                country VARCHAR(100),
                region VARCHAR(100),
                city VARCHAR(100),
                latitude DECIMAL(10, 8),
                longitude DECIMAL(11, 8),
                device_type ENUM('desktop', 'mobile', 'tablet') DEFAULT 'desktop',
                browser VARCHAR(100),
                os VARCHAR(100),
                screen_resolution VARCHAR(20),
                time_on_page INT DEFAULT 0,
                scroll_depth INT DEFAULT 0,
                view_duration INT DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            )
        `);
        console.log('Page views table created');

        // Add view_duration column to existing page_views table if it doesn't exist
        try {
            await connection.execute(`ALTER TABLE page_views ADD COLUMN view_duration INT DEFAULT 0`);
            console.log('Added view_duration column to page_views table');
        } catch (error) {
            // Column already exists
            console.log('view_duration column already exists in page_views table');
        }

        // Create post_view_dedup table for viewbot protection (one counted view per IP per post per 24h)
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS post_view_dedup (
                id INT AUTO_INCREMENT PRIMARY KEY,
                post_id INT NOT NULL,
                ip_hash VARCHAR(64) NOT NULL,
                user_agent_hash VARCHAR(64) NULL,
                view_date DATE NOT NULL,
                viewed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_post_ip_day (post_id, ip_hash, view_date),
                INDEX idx_post_view_time (post_id, viewed_at),
                FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
            )
        `);
        console.log('Post view dedup table created');

        // Create post_categories table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS post_categories (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(100) NOT NULL UNIQUE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        console.log('Post categories table created');

        // Seed default categories if empty
        const [categoriesCheck] = await connection.execute('SELECT COUNT(*) as count FROM post_categories');
        if (categoriesCheck[0].count === 0) {
            const defaultCategories = ['Technology', 'Design', 'Finance', 'Lifestyle', 'General'];
            for (const cat of defaultCategories) {
                await connection.execute('INSERT IGNORE INTO post_categories (name) VALUES (?)', [cat]);
            }
            console.log('Default categories seeded.');
        }

        // Create user_engagement table for tracking user interactions
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS user_engagement (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT,
                post_id INT,
                action_type ENUM('view', 'like', 'comment', 'share', 'bookmark', 'click') NOT NULL,
                action_data JSON,
                ip_address VARCHAR(45),
                user_agent TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
            )
        `);
        console.log('User engagement table created');

        // Create geographic_analytics table for location-based insights
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS geographic_analytics (
                id INT AUTO_INCREMENT PRIMARY KEY,
                country VARCHAR(100),
                region VARCHAR(100),
                city VARCHAR(100),
                latitude DECIMAL(10, 8),
                longitude DECIMAL(11, 8),
                total_views INT DEFAULT 0,
                unique_visitors INT DEFAULT 0,
                total_engagement INT DEFAULT 0,
                avg_session_duration INT DEFAULT 0,
                bounce_rate DECIMAL(5,2) DEFAULT 0,
                date DATE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_location_date (country, region, city, date),
                INDEX idx_coordinates (latitude, longitude)
            )
        `);
        console.log('Geographic analytics table created');

        // Create device_analytics table for device-specific insights
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS device_analytics (
                id INT AUTO_INCREMENT PRIMARY KEY,
                device_type ENUM('desktop', 'mobile', 'tablet') NOT NULL,
                browser VARCHAR(100),
                os VARCHAR(100),
                screen_resolution VARCHAR(20),
                total_views INT DEFAULT 0,
                unique_visitors INT DEFAULT 0,
                avg_session_duration INT DEFAULT 0,
                bounce_rate DECIMAL(5,2) DEFAULT 0,
                conversion_rate DECIMAL(5,2) DEFAULT 0,
                date DATE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_device_date (device_type, browser, os, date)
            )
        `);
        console.log('Device analytics table created');

        // Create contributor_invite_codes table for contributor role access control
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS contributor_invite_codes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                code VARCHAR(64) NOT NULL UNIQUE,
                max_uses INT NOT NULL DEFAULT 1,
                used_count INT NOT NULL DEFAULT 0,
                expires_at DATETIME NULL,
                created_by INT NULL,
                note VARCHAR(255) NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);
        console.log('Contributor invite codes table created');

        // Create content_performance table for content-specific analytics
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS content_performance (
                id INT AUTO_INCREMENT PRIMARY KEY,
                post_id INT,
                category VARCHAR(100),
                author_id INT,
                total_views INT DEFAULT 0,
                unique_views INT DEFAULT 0,
                total_likes INT DEFAULT 0,
                total_comments INT DEFAULT 0,
                total_shares INT DEFAULT 0,
                avg_time_on_page INT DEFAULT 0,
                scroll_depth_avg DECIMAL(5,2) DEFAULT 0,
                engagement_rate DECIMAL(5,2) DEFAULT 0,
                bounce_rate DECIMAL(5,2) DEFAULT 0,
                conversion_rate DECIMAL(5,2) DEFAULT 0,
                social_shares JSON,
                top_referrers JSON,
                geographic_distribution JSON,
                device_distribution JSON,
                date DATE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
                FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_post_date (post_id, date),
                INDEX idx_category_date (category, date),
                INDEX idx_author_date (author_id, date)
            )
        `);
        console.log('Content performance table created');

        // Create real_time_analytics table for live tracking
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS real_time_analytics (
                id INT AUTO_INCREMENT PRIMARY KEY,
                metric_type ENUM('active_users', 'page_views', 'posts_created', 'comments_posted', 'user_registrations') NOT NULL,
                metric_value INT DEFAULT 0,
                metric_data JSON,
                timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_metric_timestamp (metric_type, timestamp)
            )
        `);
        console.log('Real-time analytics table created');

        // Create conversion_tracking table for goal tracking
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS conversion_tracking (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT,
                conversion_type ENUM('registration', 'post_creation', 'comment_posted', 'like_given', 'share_made', 'newsletter_signup') NOT NULL,
                conversion_value DECIMAL(10,2) DEFAULT 0,
                conversion_data JSON,
                source VARCHAR(100),
                medium VARCHAR(100),
                campaign VARCHAR(100),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_conversion_type (conversion_type, created_at),
                INDEX idx_user_conversion (user_id, conversion_type)
            )
        `);
        console.log('Conversion tracking table created');

        // Create A/B testing table for experimentation
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS ab_testing (
                id INT AUTO_INCREMENT PRIMARY KEY,
                test_name VARCHAR(255) NOT NULL,
                test_description TEXT,
                variant_a JSON,
                variant_b JSON,
                variant_c JSON,
                variant_d JSON,
                traffic_split JSON,
                start_date TIMESTAMP,
                end_date TIMESTAMP,
                status ENUM('draft', 'active', 'paused', 'completed') DEFAULT 'draft',
                winner_variant VARCHAR(10),
                confidence_level DECIMAL(5,2),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        console.log('A/B testing table created');

        // Create A/B test results table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS ab_test_results (
                id INT AUTO_INCREMENT PRIMARY KEY,
                test_id INT,
                user_id INT,
                variant VARCHAR(10),
                conversion_goal VARCHAR(100),
                conversion_value DECIMAL(10,2) DEFAULT 0,
                session_data JSON,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (test_id) REFERENCES ab_testing(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_test_variant (test_id, variant),
                INDEX idx_user_test (user_id, test_id)
            )
        `);
        console.log('A/B test results table created');

        /* Roles and related tables moved to beginning of initialization block */

        /* Default roles and permissions seeding moved to consolidated initialization block */

        // Assign admin role to existing admin user
        await connection.execute(`
            INSERT IGNORE INTO user_roles (user_id, role_id)
            SELECT u.id, r.id FROM users u, roles r
            WHERE u.username = 'admin' AND r.name = 'admin'
        `);
        console.log('Admin role assigned to admin user');

        // Create user_sessions table for session tracking
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS user_sessions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                session_id VARCHAR(255) UNIQUE NOT NULL,
                user_id INT NULL,
                ip_address VARCHAR(45),
                user_agent TEXT,
                country VARCHAR(100),
                region VARCHAR(100),
                city VARCHAR(100),
                device_type ENUM('desktop', 'mobile', 'tablet') DEFAULT 'desktop',
                browser VARCHAR(100),
                os VARCHAR(100),
                started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                ended_at TIMESTAMP NULL,
                duration INT DEFAULT 0,
                page_count INT DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            )
        `);
        console.log('User sessions table created');

        // Create user_events table for event tracking
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS user_events (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NULL,
                session_id VARCHAR(255) NOT NULL,
                event_type VARCHAR(100) NOT NULL,
                event_data JSON,
                ip_address VARCHAR(45),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            )
        `);
        console.log('User events table created');

        // Create search_queries table for search tracking
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS search_queries (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NULL,
                session_id VARCHAR(255) NOT NULL,
                query VARCHAR(500) NOT NULL,
                results_count INT DEFAULT 0,
                clicked_result BOOLEAN DEFAULT FALSE,
                ip_address VARCHAR(45),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            )
        `);
        console.log('Search queries table created');

        // Create notifications table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS notifications (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                from_user_id INT,
                type ENUM('wall_comment', 'follow', 'post_like', 'comment_like', 'mention', 'comment', 'warning', 'wall_reply', 'coauthor_invite', 'coauthor_removed', 'system') NOT NULL,
                title VARCHAR(255) NOT NULL,
                message TEXT NOT NULL,
                data JSON,
                is_read BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_user_read (user_id, is_read),
                INDEX idx_created_at (created_at)
            )
        `);
        console.log('Notifications table created');

        // Create contact_requests table (public contact form submissions)
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS contact_requests (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                email VARCHAR(255) NOT NULL,
                subject VARCHAR(500) NOT NULL,
                message TEXT NOT NULL,
                category VARCHAR(50) NULL,
                user_id INT NULL,
                status ENUM('open', 'closed') DEFAULT 'open',
                assigned_to INT NULL,
                assigned_at DATETIME NULL,
                thread_token VARCHAR(64) NULL UNIQUE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_status (status),
                INDEX idx_category (category),
                INDEX idx_created_at (created_at),
                INDEX idx_thread_token (thread_token),
                FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL
            )
        `);
        console.log('Contact requests table created');

        // Create contact_request_responses table (admin replies + requester replies)
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS contact_request_responses (
                id INT AUTO_INCREMENT PRIMARY KEY,
                contact_request_id INT NOT NULL,
                responded_by INT NULL,
                is_from_requester TINYINT(1) NOT NULL DEFAULT 0,
                message TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (contact_request_id) REFERENCES contact_requests(id) ON DELETE CASCADE,
                FOREIGN KEY (responded_by) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_contact_request_id (contact_request_id)
            )
        `);
        console.log('Contact request responses table created');

        // Create follows table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS follows (
                id INT AUTO_INCREMENT PRIMARY KEY,
                follower_id INT NOT NULL,
                following_id INT NOT NULL,
                -- MySQL 8 requires JSON defaults as parenthesized expressions
                notification_preferences JSON DEFAULT ('{"posts": true, "comments": true, "wall_posts": true}'),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE,
                UNIQUE KEY unique_follow (follower_id, following_id),
                INDEX idx_follower (follower_id),
                INDEX idx_following (following_id)
            )
        `);
        console.log('Follows table created');

        // Create follow_activities table for tracking what to notify about
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS follow_activities (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                activity_type ENUM('post', 'comment', 'wall_post', 'like') NOT NULL,
                activity_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_user_activity (user_id, activity_type),
                INDEX idx_created_at (created_at)
            )
        `);
        console.log('Follow activities table created');

        // Create user_mutes table (per-user mute/block relationships)
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS user_mutes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                muter_id INT NOT NULL,
                muted_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (muter_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (muted_id) REFERENCES users(id) ON DELETE CASCADE,
                UNIQUE KEY unique_mute (muter_id, muted_id),
                INDEX idx_mute_muter (muter_id),
                INDEX idx_mute_muted (muted_id)
            )
        `);
        console.log('User mutes table created');

        // Ã¢â€â‚¬Ã¢â€â‚¬ Admin Feature Tables (previously in separate migration scripts) Ã¢â€â‚¬Ã¢â€â‚¬

        // Site settings (key-value)
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS site_settings (
                id INT AUTO_INCREMENT PRIMARY KEY,
                \`key\` VARCHAR(100) NOT NULL UNIQUE,
                value TEXT,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        console.log('site_settings table created');

        // Seed default settings
        const defaultBlogPost = `<h2>Introducing your NEW Blog site!</h2><p>A place where innovative and thought-provoking content is born. This space is where ideas and conversations will live. To better the future of all and create an environment where we can all share ideas.</p><h3>--- Provided to you by Z0Group ---</h3><p>This platform will host tutorials, project breakdowns, insights, and tools and systems powering your new blog site.</p><p><br /></p><h2>Core Blog Features:</h2><ul><li>User Authentication</li><li>Blog Posts</li><li>Reactions</li><li>Comments System</li><li>Wall Messages</li><li>User Profiles</li><li>Follow System</li><li>Notifications</li></ul><p><br /></p><h2>Administrator Controls:</h2><ul><li>Dashboard</li><li>User/Post Management</li><li>Role-Based Access Control</li><li>Analytics</li><li>Punishment History</li><li>Activity Logging</li></ul><p><br /></p><h3>User Setting &amp; Profile Management:</h3><p>My Profile -&gt; Account settings -&gt; Profile -&gt; Change Picture or Banner Image (<em><u>Change Picture/Banner Image Update BIO and Name</u></em>)</p><p>Account settings -&gt; Security (<em><u>To Change Password</u></em>)</p><p>Account settings -&gt; Social Links (<em><u>Link your Socials or Custom Links</u></em>)</p><p>Account settings -&gt; Contributor Access (<em><u>enter provided code to become Contributor</u></em>)</p><p>Account settings -&gt; Danger Zone (<em><u>Disable or Delete Account</u></em>)</p><p><br /></p><h3>Contributer Tools:</h3><p>Contributor Panel -&gt; Write a New Post -&gt; Enter Details -&gt; Publish (<em><u>Edit Existing Posts</u></em>)</p><p><br /></p><h3>Admin Panel:</h3><p>Admin Panel -&gt; Dashboard (<em><u>Shows Analytics</u></em>)</p><p>Admin Panel -&gt; Posts (<em><u>Able to Edit or Remove Unwanted Posts</u></em>)</p><p>Admin Panel -&gt; Users (<em><u>Manage Users</u></em>)</p><p>Admin Panel -&gt; Comments (<em><u>Manage Comments</u></em>)</p><p>Admin Panel -&gt; Wall Comments (<em><u>Manage Wall Comments</u></em>)</p><p>Admin Panel -&gt; Contact Requests (<em><u>Manage Contact Form Submissions</u></em>)</p><p>Admin Panel -&gt; Analytics (<em><u>More Detailed Analytical View</u></em>)</p><p>Admin Panel -&gt; <em><u>User Activity</u></em></p><p>Admin Panel -&gt; Roles (<em><u>Manage and Edit Roles</u></em>)</p><p>Admin Panel -&gt; Moderation (<em><u>Approve Pending Comments</u></em>)</p><p>Admin Panel -&gt; Staff Actions (<em><u>A Log of staff actions</u></em>)</p><p>Admin Panel -&gt; Punishments (<em><u>Bans, warnings, or related actions</u></em>)</p><p>Admin Panel -&gt; Categories (<em><u>Change Categories Given</u></em>)</p><p>Admin Panel -&gt; <em><u>Announcements</u></em></p><p>Admin Panel -&gt; Audit Log (<em><u>Authentication and other Security Logs</u></em>)</p><p>Admin Panel -&gt; Settings (<em><u>Different Settings for Site and Email</u></em>)</p><p>Admin Panel -&gt; Contributor Codes (<em><u>Assign Contributor Codes</u></em>)</p><p>Admin Panel -&gt; Terminal (<em><u>Terminal style admin commands</u></em>)</p><p><br /></p><p>This blog site is fully operational and ready to make your own. Start by customizing your profile, after which try creating your own post. See where this takes you, and as you continue to build and bring more people to contribiute, the admin panel will help you manage it with ease.</p>`;

        const defaults = [
            ['site_name', '3Z0'],
            ['site_tagline', 'Modern Blog & Insights | Technology, Design & Innovation'],
            ['site_theme', 'classic'],
            ['maintenance_mode', '0'],
            ['comment_moderation', 'auto_approve'],
            ['contact_requests_open', '1'],
            ['admin_ip_lock_enabled', '0'],
            ['admin_ip_allowlist', ''],
            ['default_blog_post', defaultBlogPost]
        ];
        for (const [k, v] of defaults) {
            await connection.execute(
                'INSERT IGNORE INTO site_settings (`key`, value) VALUES (?, ?)',
                [k, v]
            );
        }
        console.log('Default settings seeded');

        // Announcements
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS announcements (
                id INT AUTO_INCREMENT PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                message TEXT NOT NULL,
                target_roles JSON NULL COMMENT '["admin","user"] or null for all',
                starts_at DATETIME NULL,
                ends_at DATETIME NULL,
                created_by INT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_dates (starts_at, ends_at)
            )
        `);
        console.log('announcements table created');

        // Audit log
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS audit_log (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NULL,
                action VARCHAR(100) NOT NULL,
                entity_type VARCHAR(50) NULL,
                entity_id VARCHAR(50) NULL,
                details JSON NULL,
                ip_address VARCHAR(45) NULL,
                user_agent TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_user (user_id),
                INDEX idx_action (action),
                INDEX idx_created (created_at)
            )
        `);
        console.log('audit_log table created');

        // Post categories
        try {
            await connection.execute(`
                CREATE TABLE IF NOT EXISTS post_categories (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    name VARCHAR(100) NOT NULL UNIQUE,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            `);
            console.log('post_categories table created');
        } catch (e) { console.log('post_categories skip:', e.message); }

        // Staff actions log
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS staff_actions_log (
                id INT AUTO_INCREMENT PRIMARY KEY,
                staff_id INT NOT NULL,
                action_type VARCHAR(50) NOT NULL,
                description TEXT NOT NULL,
                target_user_id INT NULL,
                target_id INT NULL,
                ip_address VARCHAR(45) NULL,
                user_agent TEXT NULL,
                reason TEXT NULL,
                duration_hours INT NULL,
                expires_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_staff_id (staff_id),
                INDEX idx_action_type (action_type),
                INDEX idx_target_user_id (target_user_id),
                INDEX idx_created_at (created_at),
                FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('staff_actions_log table created');

        // Add missing columns to staff_actions_log if they don't exist
        try {
            await connection.execute(`ALTER TABLE staff_actions_log ADD COLUMN reason TEXT NULL`);
            console.log('Added reason column to staff_actions_log table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE staff_actions_log ADD COLUMN duration_hours INT NULL`);
            console.log('Added duration_hours column to staff_actions_log table');
        } catch (error) { }

        try {
            await connection.execute(`ALTER TABLE staff_actions_log ADD COLUMN expires_at DATETIME NULL`);
            console.log('Added expires_at column to staff_actions_log table');
        } catch (error) { }

        // Punishment history
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS punishment_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                admin_id INT NOT NULL,
                action_type ENUM('ban', 'temp_ban', 'unban', 'deactivate', 'reactivate', 'warning', 'comment_hidden', 'comment_shown', 'post_hidden', 'post_shown') NOT NULL,
                reason TEXT,
                duration_hours INT NULL,
                expires_at DATETIME NULL,
                metadata JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_user_id (user_id),
                INDEX idx_admin_id (admin_id),
                INDEX idx_action_type (action_type),
                INDEX idx_created_at (created_at)
            )
        `);
        console.log('punishment_history table created');

        // User activity log
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS user_activity_log (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                activity_type VARCHAR(80) NOT NULL,
                description TEXT,
                ip_address VARCHAR(45),
                user_agent TEXT,
                metadata JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_user_id (user_id),
                INDEX idx_activity_type (activity_type),
                INDEX idx_created_at (created_at)
            )
        `);
        console.log('user_activity_log table created');

        console.log('Default user seeding is disabled. Use /setup to create your first admin account.');

        console.log('\nDatabase initialization completed successfully!');
        console.log('Next step: start the server and visit /setup to create your admin account.');

    } catch (error) {
        console.error('Error initializing database:', error);
        throw error;
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}


if (require.main === module) {
    initializeDatabase().catch((error) => {
        console.error('Error initializing database:', error);
        process.exit(1);
    });
}

module.exports = { initializeDatabase };
