/** Temporary kill-switch for contact form / thread rate limits (set CONTACT_RATE_LIMIT_DISABLED=1). */
function isContactRateLimitDisabled() {
    const v = String(process.env.CONTACT_RATE_LIMIT_DISABLED || '').trim().toLowerCase();
    return v === '1' || v === 'true' || v === 'yes';
}

function skipIfContactRateLimitDisabled(limiter) {
    return (req, res, next) => {
        if (isContactRateLimitDisabled()) return next();
        return limiter(req, res, next);
    };
}

module.exports = { isContactRateLimitDisabled, skipIfContactRateLimitDisabled };
