/**
 * Guard outbound fetch targets against SSRF (private / link-local / metadata IPs).
 */
const dns = require('dns').promises;
const net = require('net');
const { URL } = require('url');

function isPrivateOrReservedIp(ip) {
    const raw = String(ip || '').trim().toLowerCase();
    if (!raw) return true;
    if (raw === '::1' || raw === '0:0:0:0:0:0:0:1') return true;
    if (raw.startsWith('fe80:') || raw.startsWith('fc') || raw.startsWith('fd')) return true;
    if (raw.startsWith('::ffff:')) {
        return isPrivateOrReservedIp(raw.slice('::ffff:'.length));
    }
    if (!net.isIP(raw)) return true;

    if (net.isIPv4(raw)) {
        const parts = raw.split('.').map(Number);
        const [a, b] = parts;
        if (a === 10) return true;
        if (a === 127) return true;
        if (a === 0) return true;
        if (a === 169 && b === 254) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
        if (a >= 224) return true; // multicast / reserved
        return false;
    }
    return false;
}

/**
 * @param {string} urlString
 * @param {{ allowHosts?: string[] }} [options]
 * @returns {Promise<{ ok: true, url: URL } | { ok: false, reason: string }>}
 */
async function assertSafeOutboundUrl(urlString, options = {}) {
    let parsed;
    try {
        parsed = new URL(String(urlString || ''));
    } catch (_) {
        return { ok: false, reason: 'Invalid URL' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, reason: 'Only http(s) URLs are allowed' };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, reason: 'URL credentials are not allowed' };
    }

    const host = parsed.hostname.toLowerCase();
    const allowHosts = Array.isArray(options.allowHosts)
        ? options.allowHosts.map((h) => String(h || '').toLowerCase()).filter(Boolean)
        : [];

    if (allowHosts.length && !allowHosts.includes(host)) {
        return { ok: false, reason: `Host ${host} is not allowlisted` };
    }

    if (net.isIP(host)) {
        if (isPrivateOrReservedIp(host)) {
            return { ok: false, reason: 'Private or reserved IP addresses are blocked' };
        }
        return { ok: true, url: parsed };
    }

    let addresses;
    try {
        addresses = await dns.lookup(host, { all: true, verbatim: true });
    } catch (_) {
        return { ok: false, reason: 'DNS lookup failed' };
    }
    if (!addresses || !addresses.length) {
        return { ok: false, reason: 'DNS lookup returned no addresses' };
    }
    for (const entry of addresses) {
        if (isPrivateOrReservedIp(entry.address)) {
            return { ok: false, reason: 'Resolved address is private or reserved' };
        }
    }
    return { ok: true, url: parsed };
}

module.exports = {
    assertSafeOutboundUrl,
    isPrivateOrReservedIp,
};
