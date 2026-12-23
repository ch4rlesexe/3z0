#!/usr/bin/env node
/**
 * Drops all tables in the configured database (from .env).
 * Used by npm run setup when choosing to wipe existing data before init-db.
 */
const mysql = require('mysql2/promise');
const { mysqlConnectionOptions } = require('../lib/mysql-connection-options');
require('dotenv').config();
const { getDriver } = require('../lib/db-dialect');
const { assertSafeDatabaseIdentifier } = require('../lib/safe-sql-ident');

async function wipe() {
    const host = process.env.DB_HOST || 'localhost';
    const user = process.env.DB_USER || 'root';
    const password = process.env.DB_PASSWORD || '';
    const database = assertSafeDatabaseIdentifier(process.env.DB_NAME, '3z0_blog');

    if (getDriver() === 'postgres') {
        const { Client } = require('pg');
        const port = Number(process.env.DB_PORT) || 5432;
        const adminDb = process.env.DB_POSTGRES_ADMIN_DB || 'postgres';
        const escapedDbName = database.replace(/"/g, '""');
        let client;
        try {
            client = new Client({ host, port, user, password, database });
            await client.connect();
            console.log(`Connected to PostgreSQL database "${database}"`);
            await client.query('DROP SCHEMA IF EXISTS public CASCADE');
            await client.query('CREATE SCHEMA public');
            await client.query('GRANT ALL ON SCHEMA public TO PUBLIC');
            console.log('Database wiped successfully (public schema recreated).');
        } catch (err) {
            if (err && err.code === '3D000') {
                let adminClient;
                try {
                    adminClient = new Client({ host, port, user, password, database: adminDb });
                    await adminClient.connect();
                    await adminClient.query(`CREATE DATABASE "${escapedDbName}"`);
                    console.log(`Database "${database}" did not exist; created it.`);
                    return;
                } catch (createErr) {
                    console.error('Wipe failed:', createErr.message);
                    process.exit(1);
                } finally {
                    if (adminClient) await adminClient.end();
                }
            }
            console.error('Wipe failed:', err.message);
            process.exit(1);
        } finally {
            if (client) await client.end();
        }
        return;
    }

    const port = Number(process.env.DB_PORT) || 3306;
    let connection;
    try {
        connection = await mysql.createConnection({ host, user, password, port, database, ...mysqlConnectionOptions() });
        console.log(`Connected to database "${database}"`);

        const [tables] = await connection.query(
            `SELECT TABLE_NAME AS t FROM information_schema.TABLES
             WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'`,
            [database]
        );

        if (!tables.length) {
            console.log('No tables to drop.');
            return;
        }

        await connection.query('SET FOREIGN_KEY_CHECKS = 0');
        for (const row of tables) {
            const name = row.t;
            const escaped = String(name).replace(/`/g, '``');
            await connection.query(`DROP TABLE IF EXISTS \`${escaped}\``);
            console.log('Dropped table:', name);
        }
        await connection.query('SET FOREIGN_KEY_CHECKS = 1');
        console.log('Database wiped successfully.');
    } catch (err) {
        if (err && err.code === 'ER_BAD_DB_ERROR') {
            let adminConnection;
            try {
                adminConnection = await mysql.createConnection({ host, user, password, port, ...mysqlConnectionOptions() });
                await adminConnection.query(`CREATE DATABASE IF NOT EXISTS \`${database.replace(/`/g, '``')}\``);
                console.log(`Database "${database}" did not exist; created it.`);
                return;
            } catch (createErr) {
                console.error('Wipe failed:', createErr.message);
                process.exit(1);
            } finally {
                if (adminConnection) await adminConnection.end();
            }
        }
        console.error('Wipe failed:', err.message);
        process.exit(1);
    } finally {
        if (connection) await connection.end();
    }
}

wipe();
