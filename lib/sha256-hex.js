const crypto = require('crypto');

/** @param {string|Buffer} value */
function sha256Hex(value) {
    return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

module.exports = { sha256Hex };
