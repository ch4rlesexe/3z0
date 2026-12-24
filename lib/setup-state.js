/**
 * First-run setup probe state shared by server middleware and /api/setup.
 * null = still checking; true = admin exists; false = wizard required.
 */
let setupComplete = null;
let setupInProgress = false;

function getSetupComplete() {
    return setupComplete;
}

function setSetupComplete(value) {
    setupComplete = value;
}

function isSetupInProgress() {
    return setupInProgress;
}

function setSetupInProgress(value) {
    setupInProgress = !!value;
}

function isFirstRunSetupAssetRequest(req) {
    const p = req.path;
    if (p === '/setup' || p === '/api/setup' || p === '/api/setup/status') return true;
    if (/\.(css|js|png|jpg|jpeg|gif|svg|ico|woff2?|ttf|eot|map)$/.test(p)) return true;
    return false;
}

function startingUpHtml(message) {
    const msg = message || 'Server is starting up. Refresh in a moment.';
    return (
        // A meta refresh, because the site's CSP blocks inline scripts.
        '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="3">'
        + '<title>Starting</title></head>'
        + `<body><p>${msg}</p></body></html>`
    );
}

/** No tables at all means nobody has set the site up. Any other failure says nothing about it. */
function isMissingTableError(err) {
    return !!err && (err.code === 'ER_NO_SUCH_TABLE' || err.code === '42P01');
}

/**
 * Find out whether an admin exists, and keep asking until the database answers.
 * Guessing "no" while it is merely unreachable would send every visitor of a
 * working site to the setup wizard until the next restart.
 *
 * @param {() => Promise<boolean>} probe
 * @param {{ baseDelayMs?: number, maxDelayMs?: number }} [options]
 */
async function probeSetupState(probe, { baseDelayMs = 1000, maxDelayMs = 15000 } = {}) {
    for (let delay = baseDelayMs; getSetupComplete() === null; delay = Math.min(delay * 2, maxDelayMs)) {
        try {
            const complete = await probe();
            // Setup may have finished through the wizard while this was running.
            if (getSetupComplete() === null) setSetupComplete(complete);
            return;
        } catch (err) {
            const reason = err && err.message ? err.message : err;
            if (isMissingTableError(err)) {
                console.error('First-run check: the tables do not exist yet → setup wizard:', reason);
                if (getSetupComplete() === null) setSetupComplete(false);
                return;
            }
            console.error(`First-run check failed; trying again in ${delay} ms:`, reason);
        }
        await new Promise((resolve) => { setTimeout(resolve, delay).unref(); });
    }
}

/**
 * Fail closed while probing; redirect to /setup when no admin exists.
 */
function createSetupGateMiddleware() {
    return (req, res, next) => {
        if (process.env.NODE_ENV === 'test') return next();
        const state = getSetupComplete();
        if (state === null) {
            if (isFirstRunSetupAssetRequest(req)) return next();
            if (req.path.startsWith('/api/')) {
                return res.status(503).json({
                    message: 'Server is starting up. Please try again in a moment.',
                    setupPendingProbe: true,
                });
            }
            return res.status(503).type('html').send(startingUpHtml());
        }
        if (state === true) return next();
        if (isFirstRunSetupAssetRequest(req)) return next();
        return res.redirect('/setup');
    };
}

/**
 * Public payload for GET /api/setup/status (and the setup wizard gate).
 * @returns {{
 *   setupComplete: boolean,
 *   setupPendingProbe: boolean,
 *   setupSecretRequired: boolean,
 *   setupSecretConfigured: boolean,
 *   openSetupAllowed: boolean,
 *   setupReady: boolean,
 *   hint: string
 * }}
 */
function buildSetupStatusPayload() {
    const state = getSetupComplete();
    const isProd = process.env.NODE_ENV === 'production';
    const setupSecretConfigured = !!String(process.env.SETUP_SECRET || '').trim();
    const openSetupAllowed = process.env.ALLOW_OPEN_SETUP === 'true' && !isProd;
    const setupSecretRequired = isProd || setupSecretConfigured;
    const canAcceptPost = setupSecretConfigured || openSetupAllowed;
    const setupReady = state === false && canAcceptPost && !(isProd && !setupSecretConfigured);

    let hint = 'Create your admin account to finish installing 3Z0.';
    if (state === null) {
        hint = 'Server is still checking whether setup is needed. This page will unlock automatically.';
    } else if (state === true) {
        hint = 'Setup is already complete. You can sign in.';
    } else if (isProd && !setupSecretConfigured) {
        hint = 'Add SETUP_SECRET to your .env file, then restart the server before continuing.';
    } else if (!canAcceptPost) {
        hint = 'Set SETUP_SECRET in .env (recommended), or ALLOW_OPEN_SETUP=true for local-only open setup, then restart.';
    } else if (setupSecretRequired) {
        hint = 'Enter the SETUP_SECRET value from your .env file (generated by npm run setup).';
    }

    return {
        setupComplete: state === true,
        setupPendingProbe: state === null,
        setupSecretRequired,
        setupSecretConfigured,
        openSetupAllowed,
        setupReady,
        hint,
    };
}

module.exports = {
    getSetupComplete,
    setSetupComplete,
    isSetupInProgress,
    setSetupInProgress,
    isFirstRunSetupAssetRequest,
    startingUpHtml,
    probeSetupState,
    createSetupGateMiddleware,
    buildSetupStatusPayload,
};
