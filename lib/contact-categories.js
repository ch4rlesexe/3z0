/**
 * Contact form categories and per-topic questions.
 * Shared by the public API and admin views.
 */

const CONTACT_CATEGORIES = {
    general: {
        label: 'General Inquiry',
        intro: 'Questions about 3Z0, the team, or anything that does not fit another category.',
        fields: [
            { id: 'topic', label: 'What is this regarding?', type: 'text', required: true, maxLength: 200, placeholder: 'Brief summary of your question' },
            { id: 'message', label: 'Your message', type: 'textarea', required: true, maxLength: 5000, placeholder: 'Tell us more…' },
        ],
    },
    bug: {
        label: 'Bug Report',
        intro: 'Something broken or not working as expected? Help us reproduce it.',
        fields: [
            { id: 'url', label: 'Where did you see the bug?', type: 'text', required: true, maxLength: 500, placeholder: 'Page URL or feature name' },
            { id: 'steps', label: 'Steps to reproduce', type: 'textarea', required: true, maxLength: 3000, placeholder: '1. Go to…\n2. Click…\n3. See error…' },
            { id: 'expected', label: 'What did you expect to happen?', type: 'textarea', required: true, maxLength: 1500 },
            { id: 'actual', label: 'What actually happened?', type: 'textarea', required: true, maxLength: 1500 },
            { id: 'browser', label: 'Browser / device (optional)', type: 'text', required: false, maxLength: 200, placeholder: 'e.g. Chrome 120 on Windows 11' },
        ],
    },
    security: {
        label: 'Security Vulnerability',
        intro: 'Found a security issue? Please provide details so we can investigate responsibly. See our security disclosure policy.',
        introParts: [
            { type: 'text', value: 'Found a security issue? Please provide details so we can investigate responsibly. See our ' },
            { type: 'link', href: '/security', label: 'security disclosure policy' },
            { type: 'text', value: '.' },
        ],
        hint: 'Please do not publicly disclose the vulnerability until we have had a chance to address it.',
        fields: [
            { id: 'severity', label: 'Severity', type: 'select', required: true, options: [
                { value: 'critical', label: 'Critical — active exploitation or full account takeover' },
                { value: 'high', label: 'High — significant data exposure or privilege escalation' },
                { value: 'medium', label: 'Medium — limited impact or requires unusual conditions' },
                { value: 'low', label: 'Low — minor issue or hard to exploit' },
            ] },
            { id: 'affected_area', label: 'Affected area or URL', type: 'text', required: true, maxLength: 500, placeholder: 'e.g. /login, API endpoint, admin panel' },
            { id: 'description', label: 'Vulnerability description', type: 'textarea', required: true, maxLength: 5000 },
            { id: 'reproduction', label: 'Steps to reproduce', type: 'textarea', required: true, maxLength: 5000, placeholder: 'Include proof-of-concept details; avoid live attacks on production data.' },
            { id: 'impact', label: 'Potential impact', type: 'textarea', required: true, maxLength: 2000 },
        ],
    },
    contributor: {
        label: 'Contributor Access',
        intro: 'Interested in writing, developing, or helping moderate 3Z0? Tell us about yourself.',
        fields: [
            { id: 'username', label: 'Your 3Z0 username (if you have one)', type: 'text', required: false, maxLength: 50 },
            { id: 'interest', label: 'What would you like to contribute?', type: 'select', required: true, options: [
                { value: 'writing', label: 'Writing / blog posts' },
                { value: 'code', label: 'Code / development' },
                { value: 'design', label: 'Design / UX' },
                { value: 'moderation', label: 'Community moderation' },
                { value: 'other', label: 'Other' },
            ] },
            { id: 'experience', label: 'Relevant experience or past work', type: 'textarea', required: true, maxLength: 3000, placeholder: 'Links to portfolio, GitHub, or samples are welcome.' },
            { id: 'availability', label: 'How much time can you commit?', type: 'text', required: true, maxLength: 300, placeholder: 'e.g. A few hours per week' },
            { id: 'message', label: 'Anything else we should know?', type: 'textarea', required: false, maxLength: 2000 },
        ],
    },
    feedback: {
        label: 'Feedback & Feature Request',
        intro: 'Share ideas to improve 3Z0 or tell us what you love.',
        fields: [
            { id: 'feature', label: 'Feature or improvement', type: 'text', required: true, maxLength: 200, placeholder: 'Short title for your idea' },
            { id: 'details', label: 'Describe your idea', type: 'textarea', required: true, maxLength: 4000 },
            { id: 'priority', label: 'How important is this to you?', type: 'select', required: false, options: [
                { value: 'nice', label: 'Nice to have' },
                { value: 'important', label: 'Important' },
                { value: 'critical', label: 'Critical for my use' },
            ] },
        ],
    },
    account: {
        label: 'Account Help',
        intro: 'Need help with your account, login, or profile?',
        fields: [
            { id: 'username', label: 'Your username', type: 'text', required: true, maxLength: 50 },
            { id: 'issue_type', label: 'What do you need help with?', type: 'select', required: true, options: [
                { value: 'login', label: 'Cannot log in' },
                { value: 'password', label: 'Password / email verification' },
                { value: 'profile', label: 'Profile or settings' },
                { value: 'ban_appeal', label: 'Ban or restriction appeal' },
                { value: 'deactivation', label: 'Reactivate or delete account' },
                { value: 'other', label: 'Other account issue' },
            ] },
            { id: 'details', label: 'Describe the issue', type: 'textarea', required: true, maxLength: 4000 },
        ],
    },
    legal: {
        label: 'Legal / DMCA / Privacy',
        intro: 'Legal notices, copyright claims, or privacy-related requests.',
        fields: [
            { id: 'request_type', label: 'Type of request', type: 'select', required: true, options: [
                { value: 'dmca', label: 'DMCA / copyright takedown' },
                { value: 'privacy', label: 'Privacy / data request' },
                { value: 'terms', label: 'Terms of service question' },
                { value: 'other', label: 'Other legal matter' },
            ] },
            { id: 'reference', label: 'Related URL or content (optional)', type: 'text', required: false, maxLength: 500 },
            { id: 'details', label: 'Details of your request', type: 'textarea', required: true, maxLength: 5000 },
        ],
    },
    partnership: {
        label: 'Business & Partnership',
        intro: 'Advertising, sponsorships, integrations, or other business inquiries.',
        fields: [
            { id: 'organization', label: 'Organization or company name', type: 'text', required: true, maxLength: 200 },
            { id: 'partnership_type', label: 'Type of inquiry', type: 'select', required: true, options: [
                { value: 'advertising', label: 'Advertising' },
                { value: 'sponsorship', label: 'Sponsorship' },
                { value: 'integration', label: 'Integration / API' },
                { value: 'press', label: 'Press / media' },
                { value: 'other', label: 'Other' },
            ] },
            { id: 'proposal', label: 'Brief description of your proposal', type: 'textarea', required: true, maxLength: 4000 },
        ],
    },
    other: {
        label: 'Other',
        intro: 'Does not fit the categories above? Use this and we will route it appropriately.',
        fields: [
            { id: 'subject', label: 'Subject', type: 'text', required: true, maxLength: 200 },
            { id: 'message', label: 'Message', type: 'textarea', required: true, maxLength: 5000 },
        ],
    },
};

const CATEGORY_IDS = Object.keys(CONTACT_CATEGORIES);

function getContactCategory(id) {
    return CONTACT_CATEGORIES[id] || null;
}

function getContactCategoriesForClient() {
    return CATEGORY_IDS.map((id) => {
        const cat = CONTACT_CATEGORIES[id];
        return {
            id,
            label: cat.label,
            intro: cat.intro,
            introHtml: cat.introHtml || null,
            introParts: cat.introParts || null,
            hint: cat.hint || null,
            fields: cat.fields.map((f) => ({
                id: f.id,
                label: f.label,
                type: f.type,
                required: !!f.required,
                maxLength: f.maxLength || null,
                placeholder: f.placeholder || null,
                options: f.options || null,
            })),
        };
    });
}

function resolveSelectLabel(field, value) {
    if (!field.options || !value) return value;
    const opt = field.options.find((o) => o.value === value);
    return opt ? opt.label : value;
}

function buildSubject(categoryId, answers) {
    const cat = CONTACT_CATEGORIES[categoryId];
    const prefix = `[${cat.label}]`;
    const summaryKeys = ['topic', 'subject', 'feature', 'url', 'affected_area', 'organization', 'username'];
    for (const key of summaryKeys) {
        const val = answers[key];
        if (val) {
            const snippet = val.length > 80 ? `${val.slice(0, 77)}…` : val;
            return `${prefix} ${snippet}`;
        }
    }
    return prefix;
}

function buildMessage(categoryId, answers) {
    const cat = CONTACT_CATEGORIES[categoryId];
    const lines = [`Category: ${cat.label}`, ''];
    for (const field of cat.fields) {
        const raw = answers[field.id];
        if (!raw) continue;
        const display = field.type === 'select' ? resolveSelectLabel(field, raw) : raw;
        lines.push(`${field.label}:`);
        lines.push(display);
        lines.push('');
    }
    return lines.join('\n').trim();
}

function validateContactSubmission(categoryId, answers) {
    const cat = getContactCategory(categoryId);
    if (!cat) {
        return { ok: false, errors: ['Please select a valid contact topic.'] };
    }

    const clean = {};
    const errors = [];
    const payload = answers && typeof answers === 'object' ? answers : {};

    for (const field of cat.fields) {
        const raw = payload[field.id];
        const val = raw == null ? '' : String(raw).trim();

        if (field.required && !val) {
            errors.push(`${field.label} is required`);
            continue;
        }

        if (val && field.maxLength && val.length > field.maxLength) {
            errors.push(`${field.label} must be at most ${field.maxLength} characters`);
            continue;
        }

        if (val && field.type === 'select' && field.options) {
            const allowed = field.options.map((o) => o.value);
            if (!allowed.includes(val)) {
                errors.push(`${field.label} has an invalid value`);
                continue;
            }
        }

        if (val) clean[field.id] = val;
    }

    if (errors.length) {
        return { ok: false, errors };
    }

    return {
        ok: true,
        category: categoryId,
        subject: buildSubject(categoryId, clean),
        message: buildMessage(categoryId, clean),
        answers: clean,
    };
}

function getCategoryLabel(categoryId) {
    const cat = getContactCategory(categoryId);
    return cat ? cat.label : categoryId || 'Unknown';
}

module.exports = {
    CONTACT_CATEGORIES,
    CATEGORY_IDS,
    getContactCategory,
    getContactCategoriesForClient,
    validateContactSubmission,
    buildSubject,
    buildMessage,
    getCategoryLabel,
};
