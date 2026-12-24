jest.mock('../config/database', () => ({ execute: jest.fn(), getDbDriver: () => 'mysql' }));

const mailer = require('../config/email');
const { ALERTS, maskEmail, sendSecurityAlert } = require('../lib/security-alerts');
const { describeUserAgent } = require('../lib/describe-user-agent');

const UA = {
    'Chrome on Windows': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
    'Edge on Windows': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
    'Safari on iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    'Safari on Mac': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    'Firefox on Linux': 'Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0',
    'Samsung Internet on Android': 'Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
    'Unknown browser': 'curl/8.9.1',
};

test.each(Object.entries(UA))('names %s', (name, header) => {
    expect(describeUserAgent(header)).toBe(name);
});

test('masks addresses', () => {
    expect(maskEmail('jordan@example.com')).toBe('jo***@example.com');
    expect(maskEmail('')).toBe('***@');
});

describe('sendSecurityAlert', () => {
    let send;
    beforeEach(() => {
        send = jest.spyOn(mailer, 'sendTemplatedEmail').mockResolvedValue(true);
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => jest.restoreAllMocks());

    test.each(Object.keys(ALERTS))('%s is a complete message', async (kind) => {
        expect(await sendSecurityAlert(kind, { to: 'a@example.com', username: 'ada' })).toBe(true);
        const mail = send.mock.calls[0][0];
        expect(mail).toMatchObject({ to: 'a@example.com', category: 'security', subject: expect.any(String) });
        expect(mail.body).not.toMatch(/undefined|null|\[object/);
    });

    test('escapes names and request details', async () => {
        const req = { ip: '<b>1</b>', get: () => 'x' };
        await sendSecurityAlert('new_sign_in', { to: 'a@example.com', username: '<img src=x>', req });
        expect(send.mock.calls[0][0].body).not.toMatch(/<img|<b>1/);
    });

    test('resolves to false when sending fails or the kind is unknown', async () => {
        send.mockRejectedValue(new Error('SMTP down'));
        expect(await sendSecurityAlert('new_sign_in', { to: 'a@example.com', username: 'a' })).toBe(false);
        expect(await sendSecurityAlert('nope', { to: 'a@example.com', username: 'a' })).toBe(false);
    });
});
