const { normalizeEmail } = require('validator');

/** Same normalization as registration (lowercase trim). */
function normalizeContactEmail(email) {
  return String(email || '').trim().toLowerCase();
}

/** All email forms that should match a user's tickets (handles legacy normalizeEmail rows). */
function contactEmailVariants(email) {
  const raw = normalizeContactEmail(email);
  const variants = new Set();
  if (raw) variants.add(raw);
  try {
    const norm = normalizeEmail(raw);
    if (norm) variants.add(String(norm).trim().toLowerCase());
  } catch (_) { /* ignore */ }
  return [...variants];
}

module.exports = { normalizeContactEmail, contactEmailVariants };
