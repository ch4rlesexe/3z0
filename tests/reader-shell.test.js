/** The page shell when the frontend has, and has not, been built. */
jest.mock('../lib/shared-site-settings-cache', () => ({
    getSiteIdentity: () => ({ site_name: '3Z0', site_tagline: 'Think beyond the surface', site_theme: 'ocean', signup_open: '1' }),
}));
const fs = require('fs');
const { sendReaderShell } = require('../lib/reader-shell');

function send(...args) {
    const res = { headers: {}, locals: {} };
    res.status = (code) => { res.statusCode = code; return res; };
    res.set = (name, value) => { res.headers[name] = value; return res; };
    res.setHeader = res.set;
    res.getHeader = (name) => res.headers[name];
    res.type = () => res;
    res.send = (body) => { res.body = body; return res; };
    sendReaderShell({}, res, ...args);
    return res;
}

const files = (html, mtimeMs) => {
    jest.spyOn(fs, 'statSync').mockReturnValue({ mtimeMs });
    jest.spyOn(fs, 'readFileSync').mockReturnValue(html);
};
const PAGE = '<html lang="en"><head><title>x</title></head><body>one</body></html>';
const prev = { ...process.env };
afterEach(() => { jest.restoreAllMocks(); process.env = { ...prev }; });

it('says what to run when there is no build', () => {
    jest.spyOn(fs, 'statSync').mockImplementation(() => { throw new Error('ENOENT'); });
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = send(404);
    expect(res.statusCode).toBe(503);
    expect(res.body).toContain('npm run build:frontend');
    expect(log).toHaveBeenCalled();
});

it('keeps the page in memory and picks up a new build', () => {
    files(PAGE, 1);
    expect(send().body).toContain('one');
    send();
    expect(fs.readFileSync).toHaveBeenCalledTimes(1);
    jest.restoreAllMocks();
    files(PAGE.replace('one', 'two'), 2);
    expect(send().body).toContain('two');
});

it('gives pages without a picture the default share picture', () => {
    process.env.BASE_URL = 'https://blog.example';
    process.env.SEO_DEFAULT_OG_IMAGE = '/assets/share.png';
    files(PAGE, 3);
    expect(send().body).toContain('<meta property="og:image" content="https://blog.example/assets/share.png" />');
    const article = send(200, { title: 'A', image: 'https://blog.example/a.png' }).body;
    expect(article.match(/og:image/g)).toHaveLength(1);
});
