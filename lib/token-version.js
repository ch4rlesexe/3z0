/**
 * JWT `tv` claim vs users.token_version.
 * When the column is present on the user row, a matching `tv` claim is required.
 */

function tokenVersionOk(user, decoded) {
    if (!user || !decoded) return false;
    const isProduction = process.env.NODE_ENV === 'production';
    if (isProduction) {
        if (decoded.tv == null) return false;
        if (!Object.prototype.hasOwnProperty.call(user, 'token_version')) return false;
        const dbTv = user.token_version == null ? 0 : Number(user.token_version);
        return Number(decoded.tv) === dbTv;
    }
    if (!Object.prototype.hasOwnProperty.call(user, 'token_version')) {
        return true;
    }
    if (decoded.tv == null) return false;
    const dbTv = user.token_version == null ? 0 : Number(user.token_version);
    return Number(decoded.tv) === dbTv;
}

module.exports = { tokenVersionOk };
