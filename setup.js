#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

readline.emitKeypressEvents(process.stdin, rl);

console.log('3Z0 Blog Platform — environment setup');
console.log('=====================================\n');
console.log('This writes .env, installs deps, and prepares the database.');
console.log('You will create the first admin in the browser at /setup afterwards.\n');

async function question(prompt) {
    return new Promise((resolve) => {
        rl.question(prompt, resolve);
    });
}

/**
 * Prompt for a secret: echoes * instead of characters. Falls back to visible input if stdin is not a TTY.
 */
async function questionSecret(prompt) {
    if (!process.stdin.isTTY) {
        return question(`${prompt}(not a TTY — input will be visible) `);
    }

    return new Promise((resolve) => {
        process.stdout.write(prompt);
        rl.pause();
        process.stdin.setRawMode(true);
        process.stdin.resume();

        let value = '';

        const cleanup = () => {
            process.stdin.setRawMode(false);
            process.stdin.removeListener('keypress', onKeypress);
            rl.resume();
        };

        const onKeypress = (str, key) => {
            if (!key) return;

            if (key.ctrl && key.name === 'c') {
                cleanup();
                process.exit(130);
            }

            if (key.name === 'return' || key.name === 'enter') {
                cleanup();
                process.stdout.write('\n');
                resolve(value);
                return;
            }

            if (key.name === 'backspace') {
                if (value.length > 0) {
                    value = Array.from(value).slice(0, -1).join('');
                    process.stdout.write('\b \b');
                }
                return;
            }

            if (str && !key.ctrl && !key.meta) {
                value += str;
                process.stdout.write('*');
            }
        };

        process.stdin.on('keypress', onKeypress);
    });
}

function formatEnvValue(value) {
    const stringValue = String(value ?? '');
    if (stringValue === '') return '';
    // Quote values that dotenv may misparse (e.g. # starts comments).
    if (/[#\s"'\\]/.test(stringValue)) {
        return JSON.stringify(stringValue);
    }
    return stringValue;
}

function loadEnvTemplate() {
    const candidates = ['env.example', '.env.example'];
    for (const candidate of candidates) {
        const p = path.join(__dirname, candidate);
        if (fs.existsSync(p)) {
            return fs.readFileSync(p, 'utf8');
        }
    }
    throw new Error('Could not find env.example');
}

function setEnvValue(content, key, value) {
    const lineValue = formatEnvValue(value);
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const activeRe = new RegExp(`^${escapedKey}=.*$`, 'm');
    if (activeRe.test(content)) return content.replace(activeRe, `${key}=${lineValue}`);
    const commentedRe = new RegExp(`^#\\s*${escapedKey}=.*$`, 'm');
    if (commentedRe.test(content)) return content.replace(commentedRe, `${key}=${lineValue}`);
    return `${content.trimEnd()}\n${key}=${lineValue}\n`;
}

function deriveSecurityContact(baseUrl, emailUser) {
    try {
        const u = new URL(baseUrl);
        const host = u.hostname.replace(/^www\./i, '');
        if (host && host !== 'localhost' && host !== '127.0.0.1') {
            return `mailto:security@${host}`;
        }
    } catch (_) { /* ignore */ }
    if (emailUser && String(emailUser).includes('@')) {
        return `mailto:${String(emailUser).trim()}`;
    }
    return 'mailto:security@example.com';
}

function emailSecureForPort(port) {
    const p = parseInt(port, 10);
    if (p === 465) return 'true';
    if (p === 587) return 'false';
    return p > 465 ? 'true' : 'false';
}

async function setup() {
    try {
        console.log('📋 Please provide the following information:\n');

        // Database configuration
        const dbDriverRaw = (await question('Database driver: mysql or postgres (default: mysql): ') || 'mysql')
            .trim()
            .toLowerCase();
        const usePostgres =
            dbDriverRaw === 'postgres' || dbDriverRaw === 'postgresql' || dbDriverRaw === 'pg';
        const dbDriverEnv = usePostgres ? 'postgres' : 'mysql';
        const defaultDbPort = usePostgres ? '5432' : '3306';
        const dbHost = await question('Database Host (default: localhost): ') || 'localhost';
        const dbPort =
            (await question(`Database Port (default: ${defaultDbPort}): `) || '').trim() || defaultDbPort;
        const dbUser =
            (await question(`Database User (default: ${usePostgres ? 'postgres' : 'root'}): `) || '').trim() ||
            (usePostgres ? 'postgres' : 'root');
        const dbPassword = await questionSecret('Database Password: ');
        const dbName = await question('Database Name (default: 3z0_blog): ') || '3z0_blog';

        const wipeAnswer = (await question('Wipe existing database (drops ALL tables in this DB)? [y/N]: ')).trim().toLowerCase();
        const wipeDb = wipeAnswer === 'y' || wipeAnswer === 'yes';

        // JWT and Session secrets
        const jwtSecret = await questionSecret('JWT Secret (press enter for auto-generate): ') ||
            crypto.randomBytes(48).toString('hex');
        const sessionSecret = await questionSecret('Session Secret (press enter for auto-generate): ') ||
            crypto.randomBytes(48).toString('hex');

        const setupSecret = crypto.randomBytes(32).toString('hex');
        const viewSalt = crypto.randomBytes(32).toString('hex');

        // Email configuration
        const emailHost = await question('Email Host (default: smtp.gmail.com): ') || 'smtp.gmail.com';
        const emailPort = await question('Email Port (default: 587): ') || '587';
        const emailUser = await question('Email User: ');
        const emailPass = await questionSecret('Email Password (app password for Gmail): ');
        const emailFromName = (await question('Email From Name (default: 3Z0): ') || '').trim() || '3Z0';
        const emailFromAddress =
            (await question(`Email From Address (default: ${emailUser || 'same as Email User'}): `) || '').trim() ||
            emailUser ||
            '';

        // Redis configuration (optional)
        let redisUrl = '';
        const useRedisAnswer = (await question('Enable Redis? [y/N]: ')).trim().toLowerCase();
        const useRedis = useRedisAnswer === 'y' || useRedisAnswer === 'yes';
        if (useRedis) {
            const redisModeRaw = (await question('Redis config mode: url or parts (default: parts): ') || 'parts')
                .trim()
                .toLowerCase();
            const redisMode = redisModeRaw === 'url' ? 'url' : 'parts';
            if (redisMode === 'url') {
                redisUrl = (await question('Redis URL (example: redis://127.0.0.1:6379): ') || '').trim();
            } else {
                const redisHost = (await question('Redis Host (default: 127.0.0.1): ') || '').trim() || '127.0.0.1';
                const redisPort = (await question('Redis Port (default: 6379): ') || '').trim() || '6379';
                const redisUser = (await question('Redis Username (optional): ') || '').trim();
                const redisPass = await questionSecret('Redis Password (optional): ');
                const redisDb = (await question('Redis DB index (default: 0): ') || '').trim() || '0';
                const auth = redisUser
                    ? `${encodeURIComponent(redisUser)}:${encodeURIComponent(redisPass || '')}@`
                    : redisPass
                        ? `:${encodeURIComponent(redisPass)}@`
                        : '';
                redisUrl = `redis://${auth}${redisHost}:${redisPort}/${redisDb}`;
            }
        }

        // Server configuration
        const port = await question('Server Port (default: 3000): ') || '3000';
        const baseUrl = await question(`Base URL (default: http://localhost:${port}): `) || `http://localhost:${port}`;
        const adminBasePathRaw = (await question('Admin panel base path (default: /admin): ') || '/admin').trim() || '/admin';
        const adminBasePath = adminBasePathRaw.startsWith('/') ? adminBasePathRaw : `/${adminBasePathRaw}`;

        const prodAnswer = (await question('Production deployment (HTTPS behind proxy)? [y/N]: ')).trim().toLowerCase();
        const isProductionDeploy = prodAnswer === 'y' || prodAnswer === 'yes';
        let trustProxy = isProductionDeploy ? 'true' : 'false';
        let enforceHttps = isProductionDeploy ? 'true' : 'false';
        let nodeEnv = isProductionDeploy ? 'production' : 'development';
        if (isProductionDeploy) {
            const tp = (await question('TRUST_PROXY (default: true): ') || '').trim().toLowerCase();
            if (tp === 'false' || tp === 'n' || tp === 'no') trustProxy = 'false';
            const eh = (await question('ENFORCE_HTTPS (default: true): ') || '').trim().toLowerCase();
            if (eh === 'false' || eh === 'n' || eh === 'no') enforceHttps = 'false';
        }

        const securityContactDefault = deriveSecurityContact(baseUrl, emailUser);
        const securityContact =
            (await question(`SECURITY_CONTACT (default: ${securityContactDefault}): `) || '').trim() ||
            securityContactDefault;

        let turnstileSiteKey = '';
        let turnstileSecretKey = '';
        const useTurnstile = (await question('Configure Cloudflare Turnstile CAPTCHA? [y/N]: ')).trim().toLowerCase();
        if (useTurnstile === 'y' || useTurnstile === 'yes') {
            turnstileSiteKey = (await question('Turnstile Site Key: ') || '').trim();
            turnstileSecretKey = await questionSecret('Turnstile Secret Key: ');
        }

        let googleClientId = '';
        let googleClientSecret = '';
        let githubClientId = '';
        let githubClientSecret = '';
        const useOAuth = (await question('Configure Google/GitHub OAuth? [y/N]: ')).trim().toLowerCase();
        if (useOAuth === 'y' || useOAuth === 'yes') {
            googleClientId = (await question('Google Client ID (optional): ') || '').trim();
            if (googleClientId) {
                googleClientSecret = await questionSecret('Google Client Secret: ');
            }
            githubClientId = (await question('GitHub Client ID (optional): ') || '').trim();
            if (githubClientId) {
                githubClientSecret = await questionSecret('GitHub Client Secret: ');
            }
        }

        const seoOgImage = '/assets/3z0.png';

        // Create .env file
        let envContent = loadEnvTemplate();
        const updates = {
            DB_DRIVER: dbDriverEnv,
            DB_HOST: dbHost,
            DB_USER: dbUser,
            DB_PASSWORD: dbPassword,
            DB_NAME: dbName,
            DB_PORT: dbPort,
            DB_POSTGRES_ADMIN_DB: 'postgres',
            JWT_SECRET: jwtSecret,
            SESSION_SECRET: sessionSecret,
            SETUP_SECRET: setupSecret,
            VIEW_SALT: viewSalt,
            JWT_EXPIRY: '24h',
            SESSION_COOKIE_MAX_AGE_MS: '86400000',
            EMAIL_TLS_INSECURE: 'false',
            EMAIL_HOST: emailHost,
            EMAIL_PORT: emailPort,
            EMAIL_USER: emailUser,
            EMAIL_PASS: emailPass,
            EMAIL_FROM_NAME: emailFromName,
            EMAIL_FROM_ADDRESS: emailFromAddress,
            EMAIL_SECURE: emailSecureForPort(emailPort),
            PORT: port,
            NODE_ENV: nodeEnv,
            BASE_URL: baseUrl,
            SEO_DEFAULT_OG_IMAGE: seoOgImage,
            ADMIN_BASE_PATH: adminBasePath,
            TOTP_ISSUER: '3Z0',
            GOOGLE_OAUTH_PROMPT: 'select_account',
            TRUST_PROXY: trustProxy,
            ENFORCE_HTTPS: enforceHttps,
            SECURITY_CONTACT: securityContact,
            REDIS_URL: redisUrl,
            RATE_LIMIT_ENABLED: 'true',
            TURNSTILE_SITE_KEY: turnstileSiteKey,
            TURNSTILE_SECRET_KEY: turnstileSecretKey,
            GOOGLE_CLIENT_ID: googleClientId,
            GOOGLE_CLIENT_SECRET: googleClientSecret,
            GITHUB_CLIENT_ID: githubClientId,
            GITHUB_CLIENT_SECRET: githubClientSecret,
            SESSION_COOKIE_SECURE: '',
            CORS_ALLOWED_ORIGINS: '',
            READINESS_TOKEN: '',
            SMOKE_URL: baseUrl,
        };
        for (const [k, v] of Object.entries(updates)) {
            envContent = setEnvValue(envContent, k, v);
        }

        fs.writeFileSync('.env', envContent);
        console.log('\n✅ .env file created successfully!');
        console.log('   SETUP_SECRET and VIEW_SALT were generated — save .env securely.');
        if (isProductionDeploy) {
            console.log('   Production flags: NODE_ENV=production, TRUST_PROXY, ENFORCE_HTTPS.');
        } else {
            console.log('   Dev: POST /api/setup accepts SETUP_SECRET from .env (or ALLOW_OPEN_SETUP=true in env.example).');
        }

        const uploadsDir = path.join(__dirname, 'uploads');
        if (!fs.existsSync(uploadsDir)) {
            fs.mkdirSync(uploadsDir, { recursive: true });
            console.log('✅ Created uploads/ directory');
        }

        // Install dependencies
        console.log('\n📦 Installing dependencies...');
        const { execSync } = require('child_process');
        execSync('npm install', { stdio: 'inherit' });

        if (wipeDb) {
            console.log('\n⚠️  Wiping database (all tables)...');
            execSync('node scripts/wipe-database.js', { stdio: 'inherit', cwd: path.join(__dirname) });
        }

        // Initialize database
        console.log('\n🗄️  Initializing database...');
        execSync('npm run init-db', { stdio: 'inherit' });

        console.log('\n📦 Running database migrations (performance indexes, redemptions, etc.)...');
        try {
            execSync('npm run migrate:all', { stdio: 'inherit' });
        } catch (migrateErr) {
            console.warn('\n⚠️  Some migrations failed or were skipped. Check logs, then run: npm run migrate:all');
        }

        const origin = baseUrl.replace(/\/$/, '');
        console.log('\n🎉 Environment setup completed successfully!');
        console.log('\n┌─────────────────────────────────────────────────────────────');
        console.log('│ SETUP_SECRET (paste into /setup when asked)');
        console.log('│ ' + setupSecret);
        console.log('└─────────────────────────────────────────────────────────────');
        console.log('\nNext steps:');
        console.log('  1. npm run dev');
        console.log('  2. Open ' + origin + '/setup');
        console.log('  3. Create your admin account (use the SETUP_SECRET above)');
        console.log('  4. Sign in, then open ' + origin + adminBasePath);
        if (!redisUrl) {
            console.log('\nTip: add REDIS_URL later for shared rate limits across workers.');
        }
        if (isProductionDeploy) {
            console.log('Production: ensure uploads/ is writable (docs/SETUP_GUIDE.md).');
            console.log('OAuth callbacks: ' + origin + '/api/auth/google/callback and .../github/callback');
        }

    } catch (error) {
        console.error('\n❌ Setup failed:', error.message);
        process.exit(1);
    } finally {
        rl.close();
    }
}

setup(); 