/**
 * Contact Routes (public)
 * POST /api/contact - Submit contact form; stores in contact_requests table.
 */

const crypto = require('crypto');
const express = require('express');
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { createLimiter } = require('../lib/rate-limit');
const { methodRateLimit, createIpLimiter } = require('../lib/route-rate-limits');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { contactRequestBelongsToUser } = require('../lib/contact-access');
const { normalizeContactEmail, contactEmailVariants } = require('../lib/contact-email');
const { isContactRateLimitDisabled, skipIfContactRateLimitDisabled } = require('../lib/contact-rate-limit');
const {
  getContactCategoriesForClient,
  validateContactSubmission,
  CATEGORY_IDS,
} = require('../lib/contact-categories');
const router = express.Router();

if (!isContactRateLimitDisabled()) {
  router.use(methodRateLimit(
    createIpLimiter('rte-contact-router-read', 40, 160),
    createIpLimiter('rte-contact-router-write', 12, 50)
  ));
}

const contactLimiter = createLimiter({
  prefix: 'rte-contact-submit',
  windowMs: 10 * 60 * 1000,
  max: 1,
  skipSuccessfulRequests: false,
  skipFailedRequests: true,
  message: 'Only one contact request per address is allowed every 10 minutes. Please try again later.',
});

const threadViewLimiter = createLimiter({
  prefix: 'rte-contact-thread-view',
  windowMs: 15 * 60 * 1000,
  max: 40,
  skipSuccessfulRequests: false,
  skipFailedRequests: false,
  message: 'Too many thread requests from this IP. Please try again later.',
});

const threadReplyLimiter = createLimiter({
  prefix: 'rte-contact-thread-reply',
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: false,
  skipFailedRequests: false,
  message: 'Too many thread replies. Please wait before sending another.',
});

const myTicketsLimiter = createLimiter({
  prefix: 'rte-contact-my-tickets',
  windowMs: 15 * 60 * 1000,
  max: 60,
  skipSuccessfulRequests: false,
  skipFailedRequests: false,
  message: 'Too many requests. Please try again later.',
});

function isMissingColumnError(err) {
  const msg = String(err?.message || err);
  return msg.includes('Unknown column') || msg.includes('does not exist') || err?.code === '42703';
}

async function insertContactRequest(row) {
  const {
    name, email, subject, message, category, threadToken, userId,
  } = row;
  const attempts = [
    {
      sql: `INSERT INTO contact_requests (name, email, subject, message, category, status, thread_token, user_id) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
      params: [name, email, subject, message, category, threadToken, userId],
    },
    {
      sql: `INSERT INTO contact_requests (name, email, subject, message, category, status, thread_token) VALUES (?, ?, ?, ?, ?, 'open', ?)`,
      params: [name, email, subject, message, category, threadToken],
    },
    {
      sql: `INSERT INTO contact_requests (name, email, subject, message, status, thread_token) VALUES (?, ?, ?, ?, 'open', ?)`,
      params: [name, email, subject, message, threadToken],
    },
  ];
  for (const { sql, params } of attempts) {
    try {
      return await pool.execute(sql, params);
    } catch (err) {
      if (isMissingColumnError(err)) continue;
      throw err;
    }
  }
  throw new Error('Could not insert contact request');
}

async function backfillContactUserId(userId, emailVariants) {
  for (const em of emailVariants) {
    try {
      await pool.execute(
        'UPDATE contact_requests SET user_id = ? WHERE user_id IS NULL AND LOWER(TRIM(email)) = ?',
        [userId, em]
      );
    } catch (err) {
      if (isMissingColumnError(err)) return;
      throw err;
    }
  }
}

async function fetchMyTickets(userId, emailVariants) {
  const emailClause = emailVariants.map(() => 'LOWER(TRIM(email)) = ?').join(' OR ');
  const emailParams = emailVariants;

  try {
    const [rows] = await pool.execute(
      `SELECT id, subject, status, created_at, thread_token
       FROM contact_requests
       WHERE user_id = ?${emailClause ? ` OR ${emailClause}` : ''}
       ORDER BY created_at DESC`,
      [userId, ...emailParams]
    );
    return rows;
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    const [rows] = await pool.execute(
      `SELECT id, subject, status, created_at, thread_token
       FROM contact_requests
       WHERE ${emailClause || '1=0'}
       ORDER BY created_at DESC`,
      emailParams
    );
    return rows;
  }
}

function sanitizeHtml(input) {
  if (!input) return '';
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function notifyContactStaff(subject, threadToken) {
  try {
    const contactTitle = subject.substring(0, 40) + (subject.length > 40 ? '…' : '');
    const dataStr = JSON.stringify({ thread_token: threadToken });
    const [staff] = await pool.execute(`
      SELECT DISTINCT u.id AS user_id
      FROM users u
      INNER JOIN user_roles ur ON u.id = ur.user_id
      INNER JOIN role_permissions rp ON ur.role_id = rp.role_id
      INNER JOIN permissions p ON rp.permission_id = p.id AND p.name = 'contact.manage'
    `);
    for (const row of staff) {
      await pool.execute(
        `INSERT INTO notifications (user_id, type, title, message, data, created_at) VALUES (?, 'system', ?, 'New contact form submission.', ?, NOW())`,
        [row.user_id, 'Contact: ' + contactTitle, dataStr]
      );
    }
  } catch (err) {
    console.error('Contact staff notification error:', err);
  }
}

async function notifyRequester(userId, subject, threadToken) {
  if (!userId) return;
  try {
    const contactTitle = subject.substring(0, 40) + (subject.length > 40 ? '…' : '');
    const dataStr = JSON.stringify({ thread_token: threadToken });
    await pool.execute(
      `INSERT INTO notifications (user_id, type, title, message, data, created_at) VALUES (?, 'system', ?, 'We received your message and will reply here when we can.', ?, NOW())`,
      [userId, 'Request received: ' + contactTitle, dataStr]
    );
  } catch (err) {
    console.error('Contact requester notification error:', err);
  }
}

router.get('/categories', (req, res) => {
  res.json({ categories: getContactCategoriesForClient() });
});

router.post(
  '/',
  skipIfContactRateLimitDisabled(contactLimiter),
  optionalAuth,
  [
    body('name').trim().notEmpty().withMessage('Name is required').isLength({ max: 255 }),
    body('email').trim().isEmail().withMessage('Valid email is required').customSanitizer(normalizeContactEmail),
    body('category').trim().notEmpty().withMessage('Please select a contact topic').isIn(CATEGORY_IDS),
    body('answers').optional().isObject(),
    body('subject').optional().trim().isLength({ max: 500 }),
    body('message').optional().trim().isLength({ max: 10000 }),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array(), message: 'Validation failed' });
      }
      try {
        const [setting] = await pool.execute('SELECT value FROM site_settings WHERE `key` = ?', ['contact_requests_open']);
        if (setting && setting[0] && (setting[0].value === '0' || String(setting[0].value).toLowerCase() === 'false')) {
          return res.status(503).json({ message: 'Contact form is currently closed. Please try again later.' });
        }
      } catch (_) { /* site_settings may not exist */ }

      const { name, category, answers } = req.body;
      const email = normalizeContactEmail(req.body.email);
      const validated = validateContactSubmission(category, answers);
      if (!validated.ok) {
        return res.status(400).json({
          message: validated.errors.length === 1 ? validated.errors[0] : 'Validation failed',
          errors: validated.errors,
        });
      }

      const { subject, message } = validated;
      const threadToken = crypto.randomBytes(32).toString('hex');
      const submitterUserId = req.user?.id || null;

            const [result] = await insertContactRequest({
        name: name.trim(),
        email,
        subject,
        message,
        category,
        threadToken,
        userId: submitterUserId,
      });

      if (submitterUserId) {
        await notifyRequester(submitterUserId, subject, threadToken);
      }
      await notifyContactStaff(subject, threadToken);

      res.status(201).json({
        message: 'Thank you for your message. We will get back to you soon.',
        id: result.insertId,
        thread_token: threadToken,
      });
    } catch (err) {
      console.error('Contact submit error:', err);
      res.status(500).json({ message: 'Something went wrong. Please try again later.' });
    }
  }
);

router.get('/thread/:token', skipIfContactRateLimitDisabled(threadViewLimiter), authenticateToken, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, name, email, user_id, subject, message, status, created_at FROM contact_requests WHERE thread_token = ?',
      [req.params.token]
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: 'Thread not found' });
    }
    if (!contactRequestBelongsToUser(rows[0], req.user)) {
      return res.status(403).json({ message: 'You do not have access to this thread' });
    }
    const [responses] = await pool.execute(
      `SELECT crr.id, crr.message, crr.is_from_requester, crr.created_at,
              u.username as responded_by_username, u.display_name as responded_by_display_name
       FROM contact_request_responses crr
       LEFT JOIN users u ON crr.responded_by = u.id
       WHERE crr.contact_request_id = ?
       ORDER BY crr.created_at ASC`,
      [rows[0].id]
    );
    res.json({
      request: {
        id: rows[0].id,
        name: rows[0].name,
        subject: rows[0].subject,
        message: rows[0].message,
        status: rows[0].status,
        created_at: rows[0].created_at,
      },
      responses: responses || [],
    });
  } catch (err) {
    console.error('Contact thread get error:', err);
    res.status(500).json({ message: 'Something went wrong.' });
  }
});

router.post('/thread/:token/reply', skipIfContactRateLimitDisabled(threadReplyLimiter), authenticateToken, [
  body('message').trim().notEmpty().withMessage('Message is required').isLength({ max: 5000 }).withMessage('Message must be less than 5000 characters'),
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
    const [rows] = await pool.execute(
      'SELECT id, email, user_id, subject, assigned_to, status FROM contact_requests WHERE thread_token = ?',
      [req.params.token]
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: 'Thread not found' });
    }
    if (!contactRequestBelongsToUser(rows[0], req.user)) {
      return res.status(403).json({ message: 'You do not have access to this thread' });
    }

    const requestRow = rows[0];

    await pool.execute(
      'INSERT INTO contact_request_responses (contact_request_id, responded_by, is_from_requester, message) VALUES (?, NULL, 1, ?)',
      [requestRow.id, req.body.message.trim()]
    );

    if (requestRow.status === 'closed') {
      await pool.execute("UPDATE contact_requests SET status = 'open' WHERE id = ?", [requestRow.id]);
    }

    try {
      const contactTitle = requestRow.subject.substring(0, 30) + (requestRow.subject.length > 30 ? '...' : '');
      const dataStr = JSON.stringify({ thread_token: req.params.token });

      if (requestRow.assigned_to) {
        await pool.execute(
          `INSERT INTO notifications (user_id, type, title, message, data, created_at) VALUES (?, 'system', ?, 'New reply on assigned ticket.', ?, NOW())`,
          [requestRow.assigned_to, 'Ticket Reply: ' + contactTitle, dataStr]
        );
      } else {
        const [admins] = await pool.execute("SELECT user_id FROM user_roles ur JOIN roles r ON ur.role_id = r.id WHERE r.name = 'admin'");
        for (const admin of admins) {
          await pool.execute(
            `INSERT INTO notifications (user_id, type, title, message, data, created_at) VALUES (?, 'system', ?, 'New reply on open ticket.', ?, NOW())`,
            [admin.user_id, 'Ticket Reply: ' + contactTitle, dataStr]
          );
        }
      }
    } catch (notifErr) {
      console.error('Thread reply notification error:', notifErr);
    }
    res.status(201).json({ message: 'Reply sent. We will get back to you if needed.' });
  } catch (err) {
    console.error('Contact thread reply error:', err);
    res.status(500).json({ message: 'Something went wrong.' });
  }
});

router.get('/my-tickets', skipIfContactRateLimitDisabled(myTicketsLimiter), authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const emailVariants = contactEmailVariants(req.user.email);

    await backfillContactUserId(userId, emailVariants);

    const rows = await fetchMyTickets(userId, emailVariants);
    res.json({ tickets: rows });
  } catch (err) {
    console.error('Get my tickets error:', err);
    res.status(500).json({ message: 'Something went wrong.' });
  }
});

module.exports = router;
