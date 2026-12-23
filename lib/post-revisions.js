/**
 * Post revision snapshots — who changed what between saves.
 *
 * Storage is sparse / copy-on-write:
 * - NULL on a payload field means "same as the previous revision" (inherit).
 * - Full content is only written when it actually changes (or on the first revision).
 * - Coauthor / activity events never duplicate content.
 * Hydration reconstructs full snapshots for view / restore / diff.
 */
const { getDriver } = require('./db-dialect');
const { diffLines, withContext } = require('./text-diff');
const { parseQuillDelta } = require('./quill-content');
const { deltaToPlainText } = require('./markdown');

let ensurePromise = null;

/** Fields that may be omitted (NULL) when unchanged. */
const SPARSE_FIELDS = [
    'title',
    'slug',
    'content',
    'excerpt',
    'featured_image',
    'status',
    'category',
    'tags',
    'published_at',
];

function isDuplicateTableError(error) {
    if (!error) return false;
    const msg = String(error.message || error);
    return error.code === 'ER_TABLE_EXISTS_ERROR'
        || error.errno === 1050
        || /already exists/i.test(msg);
}

/**
 * @param {(sql: string, params?: unknown[]) => Promise<unknown>} runQuery
 */
async function ensurePostRevisionsSchema(runQuery) {
    const driver = getDriver();
    if (driver === 'postgres') {
        await runQuery(`
            CREATE TABLE IF NOT EXISTS post_revisions (
                id SERIAL PRIMARY KEY,
                post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
                editor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                revision_number INTEGER NOT NULL,
                title VARCHAR(255),
                slug VARCHAR(255),
                content TEXT,
                excerpt TEXT,
                featured_image VARCHAR(500),
                status VARCHAR(32),
                category VARCHAR(255),
                tags TEXT,
                published_at TIMESTAMPTZ,
                changed_fields TEXT,
                event_type VARCHAR(40) NOT NULL DEFAULT 'edit',
                event_meta TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                UNIQUE (post_id, revision_number)
            )
        `);
        await runQuery(`CREATE INDEX IF NOT EXISTS idx_post_revisions_post_created ON post_revisions (post_id, created_at DESC)`);
        await runQuery(`ALTER TABLE post_revisions ADD COLUMN IF NOT EXISTS event_type VARCHAR(40) NOT NULL DEFAULT 'edit'`);
        await runQuery(`ALTER TABLE post_revisions ADD COLUMN IF NOT EXISTS event_meta TEXT`);
        await runQuery(`ALTER TABLE post_revisions ALTER COLUMN title DROP NOT NULL`).catch(() => {});
        await runQuery(`ALTER TABLE post_revisions ALTER COLUMN slug DROP NOT NULL`).catch(() => {});
        return;
    }

    try {
        await runQuery(`
            CREATE TABLE IF NOT EXISTS post_revisions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                post_id INT NOT NULL,
                editor_id INT NULL,
                revision_number INT NOT NULL,
                title VARCHAR(255) NULL,
                slug VARCHAR(255) NULL,
                content LONGTEXT NULL,
                excerpt TEXT NULL,
                featured_image VARCHAR(500) NULL,
                status VARCHAR(32) NULL,
                category VARCHAR(255) NULL,
                tags TEXT NULL,
                published_at DATETIME NULL,
                changed_fields TEXT NULL,
                event_type VARCHAR(40) NOT NULL DEFAULT 'edit',
                event_meta TEXT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_post_revision (post_id, revision_number),
                KEY idx_post_revisions_post_created (post_id, created_at),
                CONSTRAINT fk_post_revisions_post FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
                CONSTRAINT fk_post_revisions_editor FOREIGN KEY (editor_id) REFERENCES users(id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `);
    } catch (error) {
        if (!isDuplicateTableError(error)) {
            console.warn('ensurePostRevisionsSchema:', error.message || error);
        }
    }

    for (const sql of [
        "ALTER TABLE post_revisions ADD COLUMN event_type VARCHAR(40) NOT NULL DEFAULT 'edit'",
        'ALTER TABLE post_revisions ADD COLUMN event_meta TEXT NULL',
        'ALTER TABLE post_revisions MODIFY COLUMN title VARCHAR(255) NULL',
        'ALTER TABLE post_revisions MODIFY COLUMN slug VARCHAR(255) NULL',
        'ALTER TABLE post_revisions MODIFY COLUMN content LONGTEXT NULL',
        'ALTER TABLE post_revisions MODIFY COLUMN excerpt TEXT NULL',
    ]) {
        try {
            await runQuery(sql);
        } catch (error) {
            if (!/duplicate|already exists/i.test(String(error && error.message))) {
                if (!(error && (error.code === 'ER_DUP_FIELDNAME' || error.errno === 1060))) {
                    console.warn('ensurePostRevisionsSchema alter:', error.message || error);
                }
            }
        }
    }
}

function ensurePostRevisionsSchemaOnce(runQuery) {
    if (!ensurePromise) {
        ensurePromise = ensurePostRevisionsSchema(runQuery).catch((err) => {
            ensurePromise = null;
            throw err;
        });
    }
    return ensurePromise;
}

function normalizeTags(value) {
    if (value == null || value === '') return '[]';
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value);
            return JSON.stringify(Array.isArray(parsed) ? parsed : []);
        } catch (_) {
            return JSON.stringify([]);
        }
    }
    if (Array.isArray(value)) return JSON.stringify(value);
    return JSON.stringify([]);
}

function normalizeText(value) {
    return value == null ? '' : String(value);
}

function publishedAtKey(value) {
    if (!value) return '';
    try {
        return new Date(value).toISOString();
    } catch (_) {
        return String(value);
    }
}

function isInherited(value) {
    return value === null || value === undefined;
}

function emptySnapshot() {
    return {
        title: '',
        slug: '',
        content: '',
        excerpt: '',
        featured_image: null,
        status: null,
        category: null,
        tags: '[]',
        published_at: null,
    };
}

function snapshotFieldEqual(field, a, b) {
    if (field === 'tags') return normalizeTags(a) === normalizeTags(b);
    if (field === 'published_at') return publishedAtKey(a) === publishedAtKey(b);
    if (field === 'content' || field === 'excerpt' || field === 'title' || field === 'slug'
        || field === 'featured_image' || field === 'status' || field === 'category') {
        return normalizeText(a) === normalizeText(b);
    }
    return a === b;
}

function applySparseRow(target, row) {
    for (const field of SPARSE_FIELDS) {
        if (isInherited(row[field])) continue;
        if (field === 'tags') {
            target.tags = normalizeTags(row.tags);
        } else {
            target[field] = row[field];
        }
    }
    return target;
}

/**
 * Reconstruct a full point-in-time snapshot by folding sparse rows up to revisionNumber.
 */
async function hydrateSnapshotThrough(pool, postId, revisionNumber) {
    const [rows] = await pool.execute(`
        SELECT title, slug, content, excerpt, featured_image, status, category, tags, published_at
        FROM post_revisions
        WHERE post_id = ? AND revision_number <= ?
        ORDER BY revision_number ASC
    `, [postId, revisionNumber]);

    const snap = emptySnapshot();
    for (const row of rows || []) {
        applySparseRow(snap, row);
    }
    return snap;
}

async function getLatestRevisionNumber(pool, postId) {
    const [rows] = await pool.execute(
        'SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM post_revisions WHERE post_id = ?',
        [postId]
    );
    return Number(rows[0] && rows[0].max_rev ? rows[0].max_rev : 0);
}

/**
 * Build a sparse insert payload: NULL for fields unchanged vs baseline.
 * First revision (no baseline) stores a full snapshot.
 */
function buildSparsePayload(snapshot, baseline, { forceFull = false } = {}) {
    const out = {};
    for (const field of SPARSE_FIELDS) {
        let value = snapshot[field];
        if (field === 'tags') value = normalizeTags(value);
        else if (field === 'title' || field === 'slug') value = value == null ? '' : value;
        else if (field === 'content' || field === 'excerpt') value = value == null ? '' : value;

        if (!forceFull && baseline && snapshotFieldEqual(field, value, baseline[field])) {
            out[field] = null;
        } else {
            out[field] = value;
        }
    }
    return out;
}

function postToSnapshot(post) {
    return {
        title: post.title || '',
        slug: post.slug || '',
        content: post.content == null ? '' : post.content,
        excerpt: post.excerpt == null ? '' : post.excerpt,
        featured_image: post.featured_image || null,
        status: post.status || null,
        category: post.category || null,
        tags: normalizeTags(post.tags),
        published_at: post.published_at || null,
    };
}

/**
 * Diff previous post row vs next save payload.
 * @returns {string[]}
 */
function detectChangedFields(previous, next) {
    const changed = [];
    if (normalizeText(previous.title) !== normalizeText(next.title)) changed.push('title');
    if (normalizeText(previous.slug) !== normalizeText(next.slug)) changed.push('slug');
    if (normalizeText(previous.content) !== normalizeText(next.content)) changed.push('content');
    if (normalizeText(previous.excerpt) !== normalizeText(next.excerpt)) changed.push('excerpt');
    if (normalizeText(previous.featured_image) !== normalizeText(next.featured_image)) changed.push('featured_image');
    if (normalizeText(previous.status) !== normalizeText(next.status)) changed.push('status');
    if (normalizeText(previous.category) !== normalizeText(next.category)) changed.push('category');
    if (normalizeTags(previous.tags) !== normalizeTags(next.tags)) changed.push('tags');
    if (publishedAtKey(previous.published_at) !== publishedAtKey(next.published_at)) changed.push('published_at');
    return changed;
}

async function insertRevisionRow(pool, {
    postId,
    editorId,
    revisionNumber,
    sparse,
    changedFields,
    eventType,
    eventMeta,
}) {
    await pool.execute(`
        INSERT INTO post_revisions (
            post_id, editor_id, revision_number,
            title, slug, content, excerpt, featured_image,
            status, category, tags, published_at, changed_fields,
            event_type, event_meta
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        postId,
        editorId || null,
        revisionNumber,
        sparse.title,
        sparse.slug,
        sparse.content,
        sparse.excerpt,
        sparse.featured_image,
        sparse.status,
        sparse.category,
        sparse.tags,
        sparse.published_at,
        JSON.stringify(changedFields || []),
        eventType || 'edit',
        eventMeta ? JSON.stringify(eventMeta) : null,
    ]);
}

/**
 * Snapshot the previous post state before an UPDATE.
 * Never throws to the caller — logging failures shouldn't block saves.
 */
async function recordPostRevision(pool, opts) {
    try {
        const previous = opts && opts.previous;
        const next = opts && opts.next;
        const editorId = opts && opts.editorId;
        const eventType = (opts && opts.eventType) || 'edit';
        const eventMeta = (opts && opts.eventMeta) || null;
        if (!previous || !previous.id || !next) return null;

        await ensurePostRevisionsSchemaOnce((sql, params) => pool.execute(sql, params || []));

        let changed = detectChangedFields(previous, next);
        if (eventType === 'restore' && !changed.includes('content') && !changed.length) {
            changed = ['content'];
        }
        if (eventType && eventType !== 'edit' && !changed.length) {
            changed = eventType.startsWith('coauthor') ? ['coauthors'] : [eventType];
        }
        if (!changed.length && !opts.force) return null;

        const maxRev = await getLatestRevisionNumber(pool, previous.id);
        const revisionNumber = maxRev + 1;
        const snapshot = postToSnapshot(previous);
        const baseline = maxRev > 0
            ? await hydrateSnapshotThrough(pool, previous.id, maxRev)
            : null;
        const sparse = buildSparsePayload(snapshot, baseline, { forceFull: maxRev === 0 });

        await insertRevisionRow(pool, {
            postId: previous.id,
            editorId,
            revisionNumber,
            sparse,
            changedFields: changed,
            eventType,
            eventMeta,
        });

        return revisionNumber;
    } catch (error) {
        console.warn('recordPostRevision failed:', error && error.message ? error.message : error);
        return null;
    }
}

/**
 * Log a non-content collaboration event (coauthor invite/accept/remove, etc.).
 * Stores only event metadata — no content duplication.
 */
async function recordPostActivityEvent(pool, {
    postId,
    editorId,
    eventType,
    eventMeta = null,
    changedFields = null,
} = {}) {
    try {
        if (!postId || !eventType) return null;
        await ensurePostRevisionsSchemaOnce((sql, params) => pool.execute(sql, params || []));

        const [posts] = await pool.execute(`
            SELECT id, title, slug, status, category
            FROM posts WHERE id = ?
        `, [postId]);
        if (!posts.length) return null;
        const post = posts[0];

        const maxRev = await getLatestRevisionNumber(pool, postId);
        const revisionNumber = maxRev + 1;
        const fields = Array.isArray(changedFields) && changedFields.length
            ? changedFields
            : (eventType.startsWith('coauthor') ? ['coauthors'] : [eventType]);

        // Inherit all payload fields; keep tiny title for list display when no baseline yet.
        const sparse = {
            title: maxRev === 0 ? (post.title || '') : null,
            slug: maxRev === 0 ? (post.slug || '') : null,
            content: null,
            excerpt: null,
            featured_image: null,
            status: maxRev === 0 ? (post.status || null) : null,
            category: maxRev === 0 ? (post.category || null) : null,
            tags: null,
            published_at: null,
        };

        await insertRevisionRow(pool, {
            postId,
            editorId,
            revisionNumber,
            sparse,
            changedFields: fields,
            eventType,
            eventMeta,
        });

        return revisionNumber;
    } catch (error) {
        console.warn('recordPostActivityEvent failed:', error && error.message ? error.message : error);
        return null;
    }
}

/**
 * One-time / maintenance: NULL out duplicated payload fields across existing rows.
 * Keeps the earliest non-null value in each chain; identical later copies become NULL.
 */
async function compactPostRevisionStorage(pool) {
    await ensurePostRevisionsSchemaOnce((sql, params) => pool.execute(sql, params || []));
    const [posts] = await pool.execute('SELECT DISTINCT post_id FROM post_revisions');
    let updated = 0;

    for (const { post_id: postId } of posts || []) {
        const [rows] = await pool.execute(`
            SELECT id, revision_number, title, slug, content, excerpt, featured_image,
                   status, category, tags, published_at
            FROM post_revisions
            WHERE post_id = ?
            ORDER BY revision_number ASC
        `, [postId]);

        const running = emptySnapshot();
        let first = true;
        for (const row of rows || []) {
            if (first) {
                applySparseRow(running, {
                    title: isInherited(row.title) ? '' : row.title,
                    slug: isInherited(row.slug) ? '' : row.slug,
                    content: isInherited(row.content) ? '' : row.content,
                    excerpt: isInherited(row.excerpt) ? '' : row.excerpt,
                    featured_image: isInherited(row.featured_image) ? null : row.featured_image,
                    status: isInherited(row.status) ? null : row.status,
                    category: isInherited(row.category) ? null : row.category,
                    tags: isInherited(row.tags) ? '[]' : row.tags,
                    published_at: isInherited(row.published_at) ? null : row.published_at,
                });
                const missing = SPARSE_FIELDS.some((f) => isInherited(row[f]));
                if (missing) {
                    await pool.execute(`
                        UPDATE post_revisions SET
                            title = ?, slug = ?, content = ?, excerpt = ?, featured_image = ?,
                            status = ?, category = ?, tags = ?, published_at = ?
                        WHERE id = ?
                    `, [
                        running.title,
                        running.slug,
                        running.content,
                        running.excerpt,
                        running.featured_image,
                        running.status,
                        running.category,
                        running.tags,
                        running.published_at,
                        row.id,
                    ]);
                }
                first = false;
                continue;
            }

            const nextSparse = {
                title: null,
                slug: null,
                content: null,
                excerpt: null,
                featured_image: null,
                status: null,
                category: null,
                tags: null,
                published_at: null,
            };
            let changed = false;
            for (const field of SPARSE_FIELDS) {
                const current = row[field];
                if (isInherited(current)) continue;
                const normalized = field === 'tags' ? normalizeTags(current) : current;
                if (snapshotFieldEqual(field, normalized, running[field])) {
                    nextSparse[field] = null;
                    changed = true;
                } else {
                    nextSparse[field] = normalized;
                    running[field] = field === 'tags' ? normalized : current;
                }
            }

            if (changed) {
                await pool.execute(`
                    UPDATE post_revisions SET
                        title = ?, slug = ?, content = ?, excerpt = ?, featured_image = ?,
                        status = ?, category = ?, tags = ?, published_at = ?
                    WHERE id = ?
                `, [
                    nextSparse.title,
                    nextSparse.slug,
                    nextSparse.content,
                    nextSparse.excerpt,
                    nextSparse.featured_image,
                    nextSparse.status,
                    nextSparse.category,
                    nextSparse.tags,
                    nextSparse.published_at,
                    row.id,
                ]);
                updated += 1;
            }
        }
    }

    return { posts: (posts || []).length, rows_compacted: updated };
}

async function listPostRevisions(pool, postId, { limit = 50 } = {}) {
    await ensurePostRevisionsSchemaOnce((sql, params) => pool.execute(sql, params || []));
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const [rows] = await pool.execute(`
        SELECT
            r.id,
            r.post_id,
            r.editor_id,
            r.revision_number,
            r.title,
            r.slug,
            r.excerpt,
            r.status,
            r.category,
            r.changed_fields,
            r.event_type,
            r.event_meta,
            r.created_at,
            u.username AS editor_username,
            u.display_name AS editor_display_name
        FROM post_revisions r
        LEFT JOIN users u ON u.id = r.editor_id
        WHERE r.post_id = ?
        ORDER BY r.revision_number DESC
        LIMIT ${safeLimit}
    `, [postId]);

    // Hydrate titles for sparse rows (list only — no content).
    const maxNeeded = (rows || []).reduce((m, r) => Math.max(m, Number(r.revision_number) || 0), 0);
    let titleByRev = null;
    if (maxNeeded > 0 && (rows || []).some((r) => isInherited(r.title))) {
        const [chain] = await pool.execute(`
            SELECT revision_number, title
            FROM post_revisions
            WHERE post_id = ? AND revision_number <= ?
            ORDER BY revision_number ASC
        `, [postId, maxNeeded]);
        titleByRev = new Map();
        let lastTitle = '(untitled)';
        for (const c of chain || []) {
            if (!isInherited(c.title) && String(c.title).length) lastTitle = c.title;
            titleByRev.set(Number(c.revision_number), lastTitle);
        }
    }

    return (rows || []).map((row) => ({
        id: row.id,
        post_id: row.post_id,
        editor_id: row.editor_id,
        revision_number: row.revision_number,
        title: !isInherited(row.title)
            ? row.title
            : (titleByRev ? titleByRev.get(Number(row.revision_number)) : null) || '(untitled)',
        slug: row.slug,
        excerpt: row.excerpt,
        status: row.status,
        category: row.category,
        changed_fields: safeParseJsonArray(row.changed_fields),
        event_type: row.event_type || 'edit',
        event_meta: safeParseJsonObject(row.event_meta),
        created_at: row.created_at,
        editor_username: row.editor_username || null,
        editor_display_name: row.editor_display_name || null,
    }));
}

async function getPostRevision(pool, postId, revisionId) {
    await ensurePostRevisionsSchemaOnce((sql, params) => pool.execute(sql, params || []));
    const [rows] = await pool.execute(`
        SELECT
            r.*,
            u.username AS editor_username,
            u.display_name AS editor_display_name
        FROM post_revisions r
        LEFT JOIN users u ON u.id = r.editor_id
        WHERE r.post_id = ? AND r.id = ?
        LIMIT 1
    `, [postId, revisionId]);
    if (!rows.length) return null;
    const row = rows[0];
    const hydrated = await hydrateSnapshotThrough(pool, postId, row.revision_number);
    return {
        ...row,
        ...hydrated,
        tags: safeParseJsonArray(hydrated.tags),
        changed_fields: safeParseJsonArray(row.changed_fields),
        event_type: row.event_type || 'edit',
        event_meta: safeParseJsonObject(row.event_meta),
    };
}

function safeParseJsonObject(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'object' && !Array.isArray(value)) return value;
    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
        return null;
    }
}

function safeParseJsonArray(value) {
    if (Array.isArray(value)) return value;
    if (value == null || value === '') return [];
    if (typeof value === 'object') return value;
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return [];
    }
}

function contentToPlainText(raw) {
    const delta = parseQuillDelta(typeof raw === 'string' ? raw : '');
    if (delta) return deltaToPlainText(delta).trim();
    return String(raw || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<\/(h[1-6]|li|div|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function fieldToComparableText(field, value) {
    if (field === 'content') return contentToPlainText(value);
    if (field === 'tags') {
        if (Array.isArray(value)) return value.join(', ');
        try {
            const parsed = typeof value === 'string' ? JSON.parse(value) : value;
            if (Array.isArray(parsed)) return parsed.join(', ');
        } catch (_) { /* ignore */ }
        return String(value == null ? '' : value);
    }
    if (field === 'published_at') {
        if (!value) return '';
        try { return new Date(value).toISOString(); } catch (_) { return String(value); }
    }
    if (field === 'featured_image') return String(value == null ? '' : value);
    return String(value == null ? '' : value);
}

/**
 * Compare a revision snapshot to the next state (newer revision or live post).
 */
async function getRevisionDiff(pool, postId, revisionId) {
    const revision = await getPostRevision(pool, postId, revisionId);
    if (!revision) return null;

    const [newerRows] = await pool.execute(`
        SELECT id, revision_number
        FROM post_revisions
        WHERE post_id = ? AND revision_number > ?
        ORDER BY revision_number ASC
        LIMIT 1
    `, [postId, revision.revision_number]);

    let after;
    let compareTo;
    if (newerRows.length) {
        const newer = newerRows[0];
        const hydrated = await hydrateSnapshotThrough(pool, postId, newer.revision_number);
        after = {
            title: hydrated.title,
            slug: hydrated.slug,
            content: hydrated.content,
            excerpt: hydrated.excerpt,
            featured_image: hydrated.featured_image,
            status: hydrated.status,
            category: hydrated.category,
            tags: safeParseJsonArray(hydrated.tags),
            published_at: hydrated.published_at,
        };
        compareTo = {
            type: 'revision',
            id: newer.id,
            revision_number: newer.revision_number,
            label: `Revision ${newer.revision_number}`,
        };
    } else {
        const [posts] = await pool.execute(`
            SELECT title, slug, content, excerpt, featured_image, status, category, tags, published_at
            FROM posts WHERE id = ?
        `, [postId]);
        if (!posts.length) return null;
        after = {
            ...posts[0],
            tags: safeParseJsonArray(posts[0].tags),
        };
        compareTo = {
            type: 'current',
            label: 'Current version',
        };
    }

    const before = {
        title: revision.title,
        slug: revision.slug,
        content: revision.content,
        excerpt: revision.excerpt,
        featured_image: revision.featured_image,
        status: revision.status,
        category: revision.category,
        tags: revision.tags,
        published_at: revision.published_at,
    };

    const preferred = Array.isArray(revision.changed_fields) && revision.changed_fields.length
        ? revision.changed_fields
        : ['title', 'content', 'excerpt', 'status', 'category', 'tags', 'featured_image', 'slug', 'published_at'];

    const nonDiffFields = new Set(['coauthors', 'restore']);
    const fields = [];
    for (const field of preferred) {
        if (nonDiffFields.has(field)) continue;
        const left = fieldToComparableText(field, before[field]);
        const right = fieldToComparableText(field, after[field]);
        if (left === right) continue;
        const lines = withContext(diffLines(left, right), field === 'content' ? 3 : 2);
        fields.push({
            field,
            before: left,
            after: right,
            lines,
            additions: lines.filter((l) => l.type === 'add').length,
            deletions: lines.filter((l) => l.type === 'remove').length,
        });
    }

    if (!fields.length) {
        for (const field of ['title', 'content', 'excerpt', 'status', 'category', 'tags', 'featured_image', 'slug']) {
            const left = fieldToComparableText(field, before[field]);
            const right = fieldToComparableText(field, after[field]);
            if (left === right) continue;
            const lines = withContext(diffLines(left, right), 3);
            fields.push({
                field,
                before: left,
                after: right,
                lines,
                additions: lines.filter((l) => l.type === 'add').length,
                deletions: lines.filter((l) => l.type === 'remove').length,
            });
        }
    }

    return {
        revision: {
            id: revision.id,
            post_id: revision.post_id,
            revision_number: revision.revision_number,
            changed_fields: revision.changed_fields,
            created_at: revision.created_at,
            editor_username: revision.editor_username,
            editor_display_name: revision.editor_display_name,
            title: revision.title,
        },
        compare_to: compareTo,
        fields,
    };
}

module.exports = {
    ensurePostRevisionsSchema,
    ensurePostRevisionsSchemaOnce,
    recordPostRevision,
    recordPostActivityEvent,
    compactPostRevisionStorage,
    listPostRevisions,
    getPostRevision,
    getRevisionDiff,
    detectChangedFields,
    hydrateSnapshotThrough,
};
