#!/usr/bin/env node

require('dotenv').config();
const pool = require('../../config/database');
const { getDbDriver } = require('../../config/database');

async function count(sql, params = []) {
    const [rows] = await pool.execute(sql, params);
    return Number(rows?.[0]?.total || 0);
}

async function groupedCounts(sql) {
    const [rows] = await pool.execute(sql);
    return rows || [];
}

async function main() {
    try {
        console.log('📊 3Z0 Social Data Snapshot');
        console.log('==========================');
        console.log(`DB driver: ${getDbDriver()}\n`);

        const comments = await count('SELECT COUNT(*) AS total FROM comments');
        const reactions = await count('SELECT COUNT(*) AS total FROM reactions');
        const wallMessages = await count('SELECT COUNT(*) AS total FROM wall_messages');
        const follows = await count('SELECT COUNT(*) AS total FROM follows');
        const wallUp = await count("SELECT COUNT(*) AS total FROM wall_message_votes WHERE vote_type = 'up'");
        const wallDown = await count("SELECT COUNT(*) AS total FROM wall_message_votes WHERE vote_type = 'down'");

        const reactionBreakdown = await groupedCounts(
            'SELECT reaction_type, COUNT(*) AS total FROM reactions GROUP BY reaction_type ORDER BY total DESC'
        );

        console.log(`comments: ${comments}`);
        console.log(`reactions (all): ${reactions}`);
        console.log(`wall messages (all): ${wallMessages}`);
        console.log(`follows: ${follows}`);
        console.log(`wall upvotes: ${wallUp}`);
        console.log(`wall downvotes: ${wallDown}`);

        console.log('\nreactions by type:');
        if (!reactionBreakdown.length) {
            console.log('- none');
        } else {
            reactionBreakdown.forEach((row) => {
                console.log(`- ${row.reaction_type}: ${Number(row.total || 0)}`);
            });
        }

        console.log('\nDone.');
    } catch (error) {
        console.error('\n❌ Failed to read social stats:', error.message);
    }
}

main();
