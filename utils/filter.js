/**
 * Content filter utility — profanity detection & username policy.
 *
 * `containsBadWords(text)` — general-purpose bad-word check for posts/comments.
 * `isBlockedUsername(username)` — returns true if a username is profane OR reserved.
 */

const defaultBadWords = [
    // ── English profanity (comprehensive) ──────────────────────────────
    'fuck', 'fucker', 'fucking', 'motherfucker', 'motherfucking', 'fucked',
    'fucks', 'fuckwit', 'fuckface', 'fuckhead', 'fuckoff',
    'shit', 'shitty', 'shitting', 'bullshit', 'shithead', 'dipshit',
    'bitch', 'bitches', 'bitchy', 'bitching',
    'asshole', 'arsehole', 'asswipe', 'asshat', 'jackass', 'dumbass', 'fatass', 'badass',
    'cunt', 'cunts',
    'dick', 'dickhead', 'dickweed',
    'cock', 'cocksucker', 'cocks',
    'pussy', 'pussies',
    'whore', 'whores',
    'slut', 'sluts', 'slutty',
    'bastard', 'bastards',
    'damn', 'goddamn', 'damnit',
    'hell',
    'piss', 'pissed', 'pissing',
    'crap', 'crappy',
    'twat', 'twats',
    'wanker', 'wankers', 'wank',
    'bollocks',
    'bugger',
    'arse',
    'tit', 'tits', 'titty', 'titties',
    'boob', 'boobs',
    'dildo', 'dildos',
    'blowjob', 'handjob', 'rimjob',
    'jerkoff', 'jackoff',
    'cum', 'cumming', 'cumshot',
    'orgasm',
    'masturbate', 'masturbation',
    'penis', 'vagina', 'clitoris',
    'erection',
    'anal',

    // ── Slurs & hate speech ────────────────────────────────────────────
    'nigger', 'nigga', 'niggers', 'niggas',
    'faggot', 'faggots', 'fag', 'fags',
    'dyke', 'dykes',
    'tranny', 'trannies',
    'retard', 'retarded', 'retards',
    'spic', 'spics',
    'chink', 'chinks',
    'kike', 'kikes',
    'wetback', 'wetbacks',
    'beaner', 'beaners',
    'gook', 'gooks',
    'cracker', 'crackers',
    'honky', 'honkey',
    'gringo',
    'zipperhead',
    'raghead', 'towelhead', 'camelJockey',
    'coon', 'coons',
    'darkie', 'darkies',
    'jap', 'japs',

    // ── Spam / scam keywords ───────────────────────────────────────────
    'spammer', 'scam', 'scammer', 'viagra', 'porn', 'porno', 'pornography',
    'camgirl', 'camboy', 'onlyfans', 'xxx', 'nsfw',
    'hentai', 'sexcam',

    // ── Violence / threats ─────────────────────────────────────────────
    'killmyself', 'killyourself', 'kys',
    'nazi', 'nazis', 'hitler',
    'genocide',
    'terrorist', 'terrorists', 'terrorism',
    'pedophile', 'pedophilia', 'pedo', 'paedo',
    'molester', 'rapist', 'rape'
];

/**
 * Reserved usernames that should never be registered — system names,
 * admin-related, and brand-confusion risks. Matched case-insensitively
 * as exact strings (not substrings).
 */
const RESERVED_USERNAMES = [
    // System / administrative
    'admin', 'admin1', 'administrator', 'root', 'superuser', 'sysadmin',
    'system', 'sys', 'operator',
    'moderator', 'mod', 'mods', 'staff', 'support', 'help', 'helpdesk',
    'info', 'contact', 'abuse', 'security', 'postmaster', 'webmaster',
    'hostmaster', 'mailer', 'daemon',

    // Platform / brand names
    '3z0', '3z0org', '3z0_org', '3z0admin', '3z0support', '3z0team',
    'official', 'verified', 'team', 'bot', 'automod',

    // Common impersonation targets
    'owner', 'founder', 'ceo', 'cto', 'cfo',
    'manager', 'director',

    // Generic reserved paths / namespaces
    'api', 'www', 'mail', 'ftp', 'ssh', 'cdn', 'static', 'assets',
    'blog', 'news', 'forum', 'wiki', 'docs', 'status',
    'login', 'logout', 'register', 'signup', 'signin', 'signout',
    'account', 'accounts', 'profile', 'profiles', 'settings',
    'dashboard', 'panel', 'console',
    'user', 'users', 'member', 'members',
    'search', 'explore', 'discover', 'trending', 'popular',
    'notifications', 'messages', 'inbox', 'chat',
    'null', 'undefined', 'void', 'none', 'anonymous', 'unknown',
    'test', 'testing', 'demo', 'example', 'sample',
    'delete', 'deleted', 'removed', 'banned', 'suspended',
    'everyone', 'all', 'here', 'channel',
    'about', 'terms', 'privacy', 'tos', 'legal',
    'config', 'configuration',
];

// Pre-compute a Set for O(1) reserved-name lookup
const _reservedSet = new Set(RESERVED_USERNAMES.map(n => n.toLowerCase()));

/**
 * Pre-compiled combined regex for O(1) bad-word detection.
 * Built once at module load instead of creating ~75 RegExp objects per call.
 */
const BAD_WORD_RE = new RegExp(
    '\\b(' + defaultBadWords.join('|') + ')\\b',
    'i'
);

/**
 * Checks if the text contains any blocked words.
 * Returns true if a blocked word is found, false otherwise.
 */
function containsBadWords(text) {
    if (!text) return false;
    return BAD_WORD_RE.test(text);
}

/**
 * Returns true if the username is blocked — either because it contains
 * profanity or matches a reserved system name.
 *
 * @param {string} username
 * @returns {boolean}
 */
function isBlockedUsername(username) {
    if (!username) return false;
    const lower = username.toLowerCase();

    // Exact match against reserved names
    if (_reservedSet.has(lower)) return true;

    // Internal archive username slots (_arch_123) — not registerable
    if (/^_arch_\d+$/i.test(lower)) return true;

    // Profanity check (word-boundary match within the username)
    return containsBadWords(lower);
}

module.exports = {
    containsBadWords,
    isBlockedUsername,
    RESERVED_USERNAMES,
};
