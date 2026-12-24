/**
 * Authentication Middleware Module
 * 
 * Provides authentication and authorization middleware functions for Express routes.
 * Handles JWT token verification, user authentication, role-based access control,
 * and permission checking.
 * 
 * @module middleware/auth
 * @requires jsonwebtoken
 * @requires ../config/database
 */

const jwt = require('jsonwebtoken');
const { getLoginBlockMessage, isAccountInactive } = require('../lib/account-status');
const {
    userHasPermission: rbacUserHasPermission,
    attachAdminContext,
} = require('../lib/permissions');
const { getAuthUser } = require('../lib/auth-user-cache');
const { logSecurityEvent } = require('../lib/security-log');

/**
 * JWT Token Authentication Middleware
 * 
 * Verifies JWT token from Authorization header and attaches authenticated user to request.
 * Performs additional checks for banned or deactivated accounts.
 * 
 * Authentication flow:
 * 1. Extract Bearer token from Authorization header
 * 2. Verify token signature and expiration
 * 3. Fetch user from database using decoded user ID
 * 4. Check account status (banned/deactivated)
 * 5. Attach user object to req.user and proceed
 * 
 * @param {Request} req - Express request object
 * @param {Response} res - Express response object
 * @param {Function} next - Express next middleware function
 * @returns {void|Response} Proceeds to next middleware or returns 401/403 error
 * 
 * @example
 * // Protect a route
 * router.get('/protected', authenticateToken, (req, res) => {
 *   res.json({ user: req.user });
 * });
 */
const JWT_VERIFY_OPTIONS = { algorithms: ['HS256'] };

/**
 * Verify a token's embedded `tv` (token_version) claim against the user row.
 * Tokens minted before password change / forced-logout carry a smaller version
 * and are rejected. If the column is missing, the check is a no-op.
 */
// ─── Two-Factor Enforcement Helpers ──────────────────────────────────────
// Snapshot is maintained by lib/shared-site-settings-cache.js (Redis-aware).
const { getTwoFactorSettings } = require('../lib/shared-site-settings-cache');

function _isTwoFactorRequiredFor(user) {
    if (!user) return false;
    const s = getTwoFactorSettings();
    if (s.requireAll) return true;
    if (s.requireAdmins && user.is_admin) return true;
    return false;
}

/**
 * Whitelist API paths that must work even when the user hasn't enrolled
 * yet — otherwise enforcement would lock them out of the very endpoints
 * they need to enroll. Also allows logout so users can always sign out.
 */
const TFA_ALLOWLIST_PREFIXES = [
    '/api/2fa/',
    // The emailed code that starts enrollment for accounts without a password (Google, GitHub).
    '/api/users/request-account-confirm',
    '/api/auth/logout',
    '/api/auth/me',
    '/api/config/',
    '/api/settings/public'
];
function _isTwoFactorAllowlisted(req) {
    const url = req.originalUrl || req.url || '';
    return TFA_ALLOWLIST_PREFIXES.some(p => url.startsWith(p));
}

const { tokenVersionOk } = require('../lib/token-version');
const { isSessionActive } = require('../lib/auth-session');

/** @deprecated Use attachAdminContext from lib/permissions */
async function attachEffectiveAdmin(user) {
    return attachAdminContext(user);
}

const authenticateToken = async (req, res, next) => {
    // Extract token from httpOnly cookie first, then fall back to Authorization header
    const token = req.cookies?.authToken || (req.headers['authorization']?.startsWith('Bearer ') ? req.headers['authorization'].slice(7) : null);

    if (!token) {
        return res.status(401).json({ message: 'Access token required' });
    }

    try {
        // Verify JWT token signature, expiration, and algorithm (pin HS256)
        const decoded = jwt.verify(token, process.env.JWT_SECRET, JWT_VERIFY_OPTIONS);

        const user = await getAuthUser(decoded.userId, decoded.tv);
        if (!user) {
            return res.status(401).json({ message: 'User not found' });
        }

        if (!tokenVersionOk(user, decoded) || !(await isSessionActive(decoded, req))) {
            return res.status(401).json({ message: 'Session expired. Please log in again.' });
        }

        const blockMessage = getLoginBlockMessage(user);
        if (blockMessage) {
            return res.status(403).json({ message: blockMessage });
        }

        await attachEffectiveAdmin(user);

        // Two-factor enforcement. A globally-required 2FA setting (or
        // admin-specific when the user is an admin) blocks all non-2FA,
        // non-logout API access until the user enrolls. The allowlist
        // below lets the user still hit the endpoints they need to enroll.
        if (_isTwoFactorRequiredFor(user) && !user.totp_enabled && !_isTwoFactorAllowlisted(req)) {
            logSecurityEvent('auth.mfa_enrollment_required', req, { userId: user.id });
            return res.status(403).json({
                message: 'Two-factor authentication is required on this account. Please enroll to continue.',
                twoFactorEnrollmentRequired: true
            });
        }

        // Preserve remember-me claim from JWT (not a DB column)
        user.rm = !!decoded.rm;
        user.sid = decoded.sid || null;
        req.user = user;
        next();
    } catch (error) {
        // Token verification failed (invalid signature, expired, etc.)
        return res.status(403).json({ message: 'Invalid token' });
    }
};

/**
 * Admin Role Requirement Middleware
 * 
 * Verifies that the authenticated user has admin privileges.
 * Must be used after authenticateToken middleware.
 * 
 * @param {Request} req - Express request object (must have req.user from authenticateToken)
 * @param {Response} res - Express response object
 * @param {Function} next - Express next middleware function
 * @returns {void|Response} Proceeds to next middleware or returns 403 error
 * 
 * @example
 * // Protect admin route
 * router.get('/admin', authenticateToken, requireAdmin, (req, res) => {
 *   res.json({ message: 'Admin access granted' });
 * });
 */
/**
 * Permission-Based Authorization Middleware Factory
 * 
 * Creates middleware that checks if the authenticated user has a specific permission.
 * Permissions are checked through role assignments and role-permission mappings.
 * 
 * Permission check flow:
 * 1. Verify user is authenticated
 * 2. Query permissions through role hierarchy
 * 3. Check if user's roles include the required permission
 * 4. Allow or deny access based on permission check
 * 
 * @param {string} permissionName - Name of the required permission (e.g., 'posts.create')
 * @returns {Function} Express middleware function
 * 
 * @example
 * // Require specific permission
 * router.post('/posts', authenticateToken, requirePermission('posts.create'), (req, res) => {
 *   // Create post logic
 * });
 */
const requirePermission = (permissionName) => {
    return async (req, res, next) => {
        // Verify user is authenticated
        if (!req.user) {
            return res.status(401).json({ message: 'Authentication required' });
        }

        try {
            const allowed = await rbacUserHasPermission(req.user.id, permissionName);
            if (!allowed) {
                return res.status(403).json({
                    message: `Permission '${permissionName}' required`
                });
            }

            next();
        } catch (error) {
            console.error('Permission check error:', error);
            return res.status(500).json({ message: 'Error checking permissions' });
        }
    };
};

/**
 * Utility to manually check a user's permission
 * @param {number} userId - The user ID
 * @param {string} permissionName - The permission name
 * @returns {Promise<boolean>} True if the user has the permission
 */
const hasPermission = async (userId, permissionName) => {
    try {
        return await rbacUserHasPermission(userId, permissionName);
    } catch (error) {
        console.error('Manual permission check error:', error);
        return false;
    }
};

/**
 * Admin Access Permission Middleware
 * 
 * Pre-configured middleware that requires 'admin.access' permission.
 * This is a convenience wrapper around requirePermission for admin panel access.
 * 
 * @constant requireAdminAccess
 */
const requireAdminAccess = requirePermission('admin.access');

/** Requires `admin.access` permission (not the legacy is_admin column). */
const requireAdmin = requireAdminAccess;

/**
 * Email Verification Requirement Middleware
 * 
 * Verifies that the authenticated user has verified their email address.
 * Prevents unverified users from accessing certain features.
 * Must be used after authenticateToken middleware.
 * 
 * @param {Request} req - Express request object (must have req.user from authenticateToken)
 * @param {Response} res - Express response object
 * @param {Function} next - Express next middleware function
 * @returns {void|Response} Proceeds to next middleware or returns 403 error
 * 
 * @example
 * // Require verified email
 * router.post('/posts', authenticateToken, requireVerified, (req, res) => {
 *   // Create post logic
 * });
 */
const requireVerified = (req, res, next) => {
    if (!req.user || !req.user.is_verified) {
        return res.status(403).json({ message: 'Email verification required' });
    }
    next();
};

/**
 * Optional Authentication Middleware
 * 
 * Attempts to authenticate user if token is provided, but does not fail if token is missing.
 * Useful for routes that have different behavior for authenticated vs. anonymous users.
 * 
 * Authentication flow:
 * 1. Check for token in Authorization header
 * 2. If token exists, verify and attach user to request
 * 3. If token is missing or invalid, continue without user
 * 4. Never fails the request, always calls next()
 * 
 * @param {Request} req - Express request object
 * @param {Response} res - Express response object
 * @param {Function} next - Express next middleware function
 * @returns {void} Always proceeds to next middleware
 * 
 * @example
 * // Optional auth - shows different content for logged-in users
 * router.get('/posts', optionalAuth, (req, res) => {
 *   if (req.user) {
 *     // Show personalized content
 *   } else {
 *     // Show public content
 *   }
 * });
 */
const optionalAuth = async (req, res, next) => {
    const token = req.cookies?.authToken || (req.headers['authorization']?.startsWith('Bearer ') ? req.headers['authorization'].slice(7) : null);

    if (token) {
        try {
            // Verify token and fetch user (pin algorithm)
            const decoded = jwt.verify(token, process.env.JWT_SECRET, JWT_VERIFY_OPTIONS);
            const user = await getAuthUser(decoded.userId, decoded.tv);
            if (user && tokenVersionOk(user, decoded) && !isAccountInactive(user) && await isSessionActive(decoded, req)) {
                await attachEffectiveAdmin(user);
                user.rm = !!decoded.rm;
                user.sid = decoded.sid || null;
                req.user = user;
            }
        } catch (error) {
            // Token is invalid, but we don't fail the request
            // Just continue without authenticated user
        }
    }
    // Always proceed, regardless of authentication status
    next();
};

/**
 * Export Authentication Middleware Functions
 * 
 * Exports all authentication and authorization middleware for use in route handlers.
 */
module.exports = {
    authenticateToken,
    requireAdmin,
    requirePermission,
    requireAdminAccess,
    requireVerified,
    optionalAuth,
    hasPermission
};
