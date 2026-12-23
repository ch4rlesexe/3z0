const { contactEmailVariants, normalizeContactEmail } = require('./contact-email');

/** Whether an authenticated user owns a contact request row. */
function contactRequestBelongsToUser(row, user) {
    if (!row || !user) return false;
    if (row.user_id != null && user.id != null && Number(row.user_id) === Number(user.id)) {
        return true;
    }
    const rowEmail = normalizeContactEmail(row.email);
    if (!rowEmail || !user.email) return false;
    const variants = contactEmailVariants(user.email);
    return variants.includes(rowEmail);
}

module.exports = { contactRequestBelongsToUser };
