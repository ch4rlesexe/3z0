/**
 * On MySQL two columns that name a kind of event were ENUMs, and a kind missing from the
 * list was silently not recorded: mutes, unmutes and temporary deactivations in the
 * punishment history, and the notification telling someone they were muted.
 * Postgres has always used VARCHAR(64) for both.
 */
const { getDriver } = require('./db-dialect');

const COLUMNS = [
    { table: 'punishment_history', column: 'action_type' },
    { table: 'notifications', column: 'type' },
];

/** @param {(sql: string) => Promise<[Array<Record<string, unknown>>, unknown]>} runQuery */
async function ensureEventTypeColumns(runQuery) {
    if (getDriver() === 'postgres') return;
    for (const { table, column } of COLUMNS) {
        const [rows] = await runQuery(
            `SELECT DATA_TYPE AS data_type FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${table}' AND COLUMN_NAME = '${column}'`
        );
        if (!rows.length || String(rows[0].data_type).toLowerCase() !== 'enum') continue;
        await runQuery(`ALTER TABLE ${table} MODIFY COLUMN ${column} VARCHAR(64) NOT NULL`);
    }
}

module.exports = { ensureEventTypeColumns };
