/**
 * Site settings (GET/PUT /api/admin/settings). Every key sent on save
 * is the old form's key set, and all of them are in the server's
 * editable allow-list (lib/admin-site-settings-keys.js). Secret values
 * (the SMTP password and friends) come back masked; the password field
 * stays blank unless a new one is typed, and the server reports any
 * keys it rejected (e.g. secrets without settings.manage_secret).
 * The test button is POST /api/admin/test-email, current IP comes from
 * GET /api/admin/my-ip.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Mail, Palette, Save, Send, ShieldCheck } from 'lucide-react';
import { adminGet, adminSend } from '../api';
import { useAdmin } from '../AdminApp';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  LoadingBlock,
  Notice,
  PageHeader,
  SectionTitle,
  Select,
  Switch,
  TextArea,
  TextField,
  useAsync,
} from '../../ui/kit';
import { LockedNotice, errorText, obj, txt, type Raw } from '../parts-b/shared';

const ALL_KEYS = [
  'site_name', 'site_tagline', 'site_theme', 'maintenance_mode', 'comment_moderation', 'signup_open',
  'contact_requests_open', 'admin_ip_lock_enabled', 'admin_ip_allowlist',
  'email_host', 'email_port', 'email_user', 'email_pass',
  'email_from_name', 'email_from_address', 'email_secure',
  'email_notifications_enabled',
  'email_notify_contact_reply', 'email_notify_new_user',
  'email_notify_comment', 'email_notify_mention', 'email_notify_follow',
] as const;

const DEFAULTS: Record<string, string> = {
  site_name: '3Z0',
  site_tagline: 'Modern Blog & Insights | Technology, Design & Innovation',
  site_theme: 'ocean',
  signup_open: '1',
  maintenance_mode: '0',
  comment_moderation: 'hold',
  contact_requests_open: '1',
  admin_ip_lock_enabled: '0',
  admin_ip_allowlist: '',
  email_port: '587',
  email_secure: '0',
  email_notifications_enabled: '1',
  email_notify_contact_reply: '1',
  email_notify_new_user: '1',
  email_notify_comment: '1',
  email_notify_mention: '1',
  email_notify_follow: '1',
};

interface Theme {
  id: string;
  name: string;
  description?: string;
  isDefault?: boolean;
  swatches?: { primary?: string; secondary?: string; accent?: string; background?: string; card?: string };
}

const FALLBACK_THEMES: Theme[] = [
  {
    id: 'ocean',
    name: 'Ocean',
    description: 'Logo blue on near-black. The look the site ships with.',
    isDefault: true,
    swatches: { primary: '#0080c8', secondary: '#2aa3ec', accent: '#6fd0ff', background: '#07090c', card: '#0c1016' },
  },
];

const safeSwatch = (v: string | undefined, fallback: string) => (v && /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback);
/** Server masks secrets as bullets; some UIs/fonts look like asterisks. */
const isMasked = (v: string) => /^[•*]+$/.test(v.trim());

const MASKED_HINT = 'A value is stored. Leave blank to keep it, or type a new one to replace it.';

export default function SettingsPage() {
  const { can, permissions } = useAdmin();
  const canManage = can('settings.manage');
  const isSuper = permissions.has('admin.superuser');
  const canSecrets = isSuper || can('settings.manage_secret');

  const res = useAsync(() => adminGet<Raw>('/api/admin/settings'), []);
  const myIp = useAsync(async () => txt((await adminGet<Raw>('/api/admin/my-ip')).ip), []);

  const [values, setValues] = useState<Record<string, string> | null>(null);
  /** Keys that arrived masked — blank in the form means "keep existing". */
  const [maskedKeys, setMaskedKeys] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [rejected, setRejected] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const settings = obj(res.data?.settings);
  const themesRaw = Array.isArray(res.data?.availableThemes) ? (res.data.availableThemes as Theme[]) : [];
  const themes = themesRaw.length ? themesRaw : FALLBACK_THEMES;
  const emailSource = txt(res.data?.emailSource);

  // Fill the form once settings arrive (the old page waited for auth, then loaded).
  useEffect(() => {
    if (!res.data) return;
    const next: Record<string, string> = {};
    const masked = new Set<string>();
    for (const k of ALL_KEYS) {
      let v = settings[k] != null && settings[k] !== '' ? txt(settings[k]) : (DEFAULTS[k] ?? '');
      if (v === 'true') v = '1';
      else if (v === 'false') v = '0';
      // Never put a mask string into the inputs — type=email / required checks
      // reject "••••••••", and re-saving it would risk writing the mask.
      if (isMasked(v)) {
        masked.add(k);
        v = '';
      }
      next[k] = v;
    }
    if (txt(res.data.defaultThemeId) && !txt(settings.site_theme)) next.site_theme = txt(res.data.defaultThemeId);
    setMaskedKeys(masked);
    setValues(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res.data]);

  const set = (k: string, v: string) => setValues((prev) => (prev ? { ...prev, [k]: v } : prev));
  const val = (k: string) => values?.[k] ?? '';
  const wasMasked = (k: string) => maskedKeys.has(k);

  const currentIp = myIp.data ?? '';
  const allowlist = val('admin_ip_allowlist').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const ipWarning =
    val('admin_ip_lock_enabled') === '1' &&
    currentIp &&
    currentIp !== '127.0.0.1' &&
    currentIp !== '::1' &&
    !allowlist.includes(currentIp);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!values) return;
    const payload: Record<string, string> = {};
    for (const k of ALL_KEYS) {
      const v = values[k] ?? '';
      // Blank (or still-masked) secret fields mean "keep the stored value".
      if ((wasMasked(k) || k === 'email_pass') && (!v || isMasked(v))) continue;
      payload[k] = v;
    }
    setSaving(true);
    setRejected([]);
    try {
      const out = await adminSend<Raw>('PUT', '/api/admin/settings', { settings: payload });
      const rej = Array.isArray(out.rejected) ? out.rejected.map((x) => txt(x)).filter(Boolean) : [];
      setRejected(rej);
      if (rej.length) {
        toast.warning(`Saved, but ${rej.length} ${rej.length === 1 ? 'key was' : 'keys were'} rejected.`);
      } else {
        toast.success(txt(out.message) || 'Settings saved.');
      }
      // Show the theme here at once; other pages get it from the server.
      if (payload.site_theme && !rej.includes('site_theme')) document.documentElement.dataset.siteTheme = payload.site_theme;
      // Reload so masked secrets come back from the API cleanly.
      void res.reload();
    } catch (err) {
      toast.error(errorText(err, 'Failed to save settings.'));
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const out = await adminSend<Raw>('POST', '/api/admin/test-email', {});
      setTestResult({ ok: true, message: txt(out.message) || 'Test email sent successfully!' });
    } catch (err) {
      setTestResult({ ok: false, message: errorText(err, 'Failed to send test email.') });
    } finally {
      setTesting(false);
    }
  };

  if (res.error && !res.data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Settings" description="These control the live site." />
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={`${res.error} If the settings table is missing, run: node scripts/init-database.js`} onRetry={res.reload} />
        </div>
      </div>
    );
  }
  if (!res.data || !values) {
    return (
      <div className="space-y-6">
        <PageHeader title="Settings" description="These control the live site." />
        <LoadingBlock rows={8} />
      </div>
    );
  }

  const disabled = !canManage;

  return (
    <form onSubmit={save} className="space-y-6">
      <PageHeader
        title="Settings"
        description="These control the live site. Site name and tagline are used in the header and for SEO (e.g. Google, social sharing)."
        actions={
          canManage ? (
            <Button type="submit" variant="brand" busy={saving} icon={<Save className="size-4" />}>
              Save settings
            </Button>
          ) : undefined
        }
      />

      {!canManage && (
        <LockedNotice>
          You can read the current settings, but saving them needs the settings.manage permission
          {canSecrets ? '.' : ', and SMTP secrets also need settings.manage_secret.'}
        </LockedNotice>
      )}
      {canManage && !canSecrets && (
        <Notice tone="warning">
          Without settings.manage_secret, the server will reject changes to the SMTP host, user, password and from address — they’ll be listed after you save.
        </Notice>
      )}
      {rejected.length > 0 && (
        <Notice tone="warning">
          The server rejected these keys: <span className="font-mono text-[12.5px]">{rejected.join(', ')}</span>. Everything else was saved.
        </Notice>
      )}

      <Card>
        <SectionTitle>Site</SectionTitle>
        <div className="space-y-5">
          <TextField label="Site name" value={val('site_name')} onChange={(e) => set('site_name', e.target.value)} placeholder="3Z0" disabled={disabled} hint="Shown in the header and across the site. Default: 3Z0." />
          <TextField
            label="Tagline"
            value={val('site_tagline')}
            onChange={(e) => set('site_tagline', e.target.value)}
            placeholder="Modern Blog & Insights | Technology, Design & Innovation"
            disabled={disabled}
            hint="Used for SEO and social (e.g. meta description, Open Graph). Appears in search results and when sharing links."
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <Switch label="Maintenance mode" hint="Visitors see a maintenance page. Staff can still sign in and use the whole site." checked={val('maintenance_mode') === '1'} onChange={(v) => set('maintenance_mode', v ? '1' : '0')} disabled={disabled} />
            <Select
              label="Comment moderation"
              value={val('comment_moderation') === 'auto_approve' ? 'auto_approve' : 'hold'}
              onChange={(e) => set('comment_moderation', e.target.value)}
              disabled={disabled}
              options={[
                { value: 'hold', label: 'Hold for review' },
                { value: 'auto_approve', label: 'Auto-approve' },
              ]}
              hint="Hold: new comments need approval. Auto-approve: they appear immediately."
            />
            <Switch label="New sign-ups" hint="Off: nobody can create an account, also not with Google or GitHub. Existing accounts still sign in." checked={val('signup_open') === '1'} onChange={(v) => set('signup_open', v ? '1' : '0')} disabled={disabled} />
            <Switch label="Contact form open" hint="Closed: the form returns “currently closed” and creates no requests." checked={val('contact_requests_open') === '1'} onChange={(v) => set('contact_requests_open', v ? '1' : '0')} disabled={disabled} />
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle hint="Choose the visual theme for the entire public site. Visitors still keep their own light/dark preference inside the selected theme. Only installed themes appear here.">
          <span className="inline-flex items-center gap-2"><Palette className="size-4 text-ink-3" /> Theme</span>
        </SectionTitle>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Site theme">
          {themes.map((t) => {
            const selected = val('site_theme') === t.id;
            const sw = t.swatches ?? {};
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => set('site_theme', t.id)}
                className={`pressable rounded-2xl p-4 text-left ring-1 transition-[box-shadow,background-color] duration-150 disabled:opacity-60 ${selected ? 'bg-surface-2 ring-2 ring-brand-bright' : 'bg-surface-2/50 ring-line hover:ring-line-strong'}`}
              >
                <span className="block overflow-hidden rounded-lg ring-1 ring-line" aria-hidden="true">
                  <span className="block h-3" style={{ backgroundColor: safeSwatch(sw.primary, '#6366f1') }} />
                  <span className="flex gap-1.5 p-2" style={{ backgroundColor: safeSwatch(sw.background, '#0f172a') }}>
                    <span className="h-4 w-8 rounded" style={{ backgroundColor: safeSwatch(sw.primary, '#6366f1') }} />
                    <span className="h-4 w-8 rounded" style={{ backgroundColor: safeSwatch(sw.secondary, '#22d3ee') }} />
                    <span className="h-4 w-8 rounded" style={{ backgroundColor: safeSwatch(sw.accent, '#f472b6') }} />
                    <span className="h-4 flex-1 rounded" style={{ backgroundColor: safeSwatch(sw.card, '#1e293b') }} />
                  </span>
                </span>
                <span className="mt-3 flex items-center gap-2 text-sm font-medium text-ink">
                  {t.name}
                  {t.isDefault && <Badge>Default</Badge>}
                  {selected && <Badge tone="brand">Selected</Badge>}
                </span>
                {t.description && <span className="mt-1 block text-[13px] leading-relaxed text-ink-3">{t.description}</span>}
              </button>
            );
          })}
        </div>
      </Card>

      <Card>
        <SectionTitle hint="Lock the admin panel to specific IP addresses. Localhost is always allowed.">
          <span className="inline-flex items-center gap-2"><ShieldCheck className="size-4 text-ink-3" /> Admin panel security</span>
        </SectionTitle>
        <div className="space-y-5">
          <Switch label="IP lock" hint="When enabled, only listed IPs can access the admin panel." checked={val('admin_ip_lock_enabled') === '1'} onChange={(v) => set('admin_ip_lock_enabled', v ? '1' : '0')} disabled={disabled} />
          <TextArea
            label="Allowed IPs"
            value={val('admin_ip_allowlist')}
            onChange={(e) => set('admin_ip_allowlist', e.target.value)}
            rows={4}
            disabled={disabled}
            placeholder={'e.g. 203.0.113.50\n198.51.100.14'}
            className="font-mono text-[13px]"
            hint={
              <>
                One IP per line. <code className="font-mono text-[12px]">127.0.0.1</code> and <code className="font-mono text-[12px]">::1</code> are always allowed. Your current IP:{' '}
                <strong className="text-ink-2">{currentIp || 'loading…'}</strong>
              </>
            }
          />
          {ipWarning && <Notice tone="danger">Warning: you will be locked out — your current IP ({currentIp}) is not in the allowlist.</Notice>}
        </div>
      </Card>

      <Card>
        <SectionTitle hint="SMTP settings are read from the .env file by default. Values entered here override it. Leave fields blank to use the .env defaults; the password only updates when you type a new one.">
          <span className="inline-flex flex-wrap items-center gap-2">
            <Mail className="size-4 text-ink-3" /> Email / SMTP configuration
            {emailSource && <Badge tone={emailSource === 'env' ? 'success' : 'brand'}>{emailSource === 'env' ? 'Using .env' : 'Using DB overrides'}</Badge>}
          </span>
        </SectionTitle>
        <div className="space-y-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              label="SMTP host"
              value={val('email_host')}
              onChange={(e) => set('email_host', e.target.value)}
              placeholder={wasMasked('email_host') ? '••••••••' : 'smtp.example.com'}
              disabled={disabled}
              hint={wasMasked('email_host') ? MASKED_HINT : undefined}
            />
            <TextField label="SMTP port" type="number" value={val('email_port')} onChange={(e) => set('email_port', e.target.value)} placeholder="587" disabled={disabled} />
            <TextField
              label="SMTP username"
              value={val('email_user')}
              onChange={(e) => set('email_user', e.target.value)}
              placeholder={wasMasked('email_user') ? '••••••••' : 'user@example.com'}
              disabled={disabled}
              autoComplete="off"
              hint={wasMasked('email_user') ? MASKED_HINT : undefined}
            />
            <TextField
              label="SMTP password"
              type="password"
              value={val('email_pass')}
              onChange={(e) => set('email_pass', e.target.value)}
              placeholder={wasMasked('email_pass') ? '••••••••' : ''}
              disabled={disabled}
              autoComplete="new-password"
              hint={wasMasked('email_pass') ? MASKED_HINT : undefined}
            />
            <TextField label="From name" value={val('email_from_name')} onChange={(e) => set('email_from_name', e.target.value)} placeholder="3Z0" disabled={disabled} hint="Name shown in the email “From” field." />
            <TextField
              label="From address"
              type="email"
              value={val('email_from_address')}
              onChange={(e) => set('email_from_address', e.target.value)}
              placeholder={wasMasked('email_from_address') ? 'stored — leave blank to keep' : 'noreply@example.com'}
              disabled={disabled}
              hint={wasMasked('email_from_address') ? MASKED_HINT : 'Email address shown in the “From” field.'}
            />
          </div>
          <Select
            label="Encryption"
            value={val('email_secure') === '1' ? '1' : '0'}
            onChange={(e) => set('email_secure', e.target.value)}
            disabled={disabled}
            options={[
              { value: '0', label: 'STARTTLS (port 587)' },
              { value: '1', label: 'SSL/TLS (port 465)' },
            ]}
            hint="Use SSL/TLS for port 465, STARTTLS for port 587."
            wrapperClassName="sm:max-w-xs"
          />
          <div>
            <Button type="button" icon={<Send className="size-4" />} busy={testing} disabled={disabled} onClick={sendTest}>
              Send test email
            </Button>
            <p className="mt-1.5 text-[12.5px] text-ink-3">Sends a test message to your own admin account email only.</p>
            {testResult && (
              <p role="status" className={`mt-2 text-sm ${testResult.ok ? 'text-[#7ee2b5]' : 'text-[#ff8f93]'}`}>
                {testResult.ok ? '✓ ' : '✗ '}
                {testResult.message}
              </p>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle hint="Control which events also send email notifications to users. These require SMTP to be configured above.">Email notifications</SectionTitle>
        <div className="space-y-5">
          <Switch label="Email notifications" hint="Master toggle — when disabled, no notification emails are sent." checked={val('email_notifications_enabled') === '1'} onChange={(v) => set('email_notifications_enabled', v ? '1' : '0')} disabled={disabled} />
          <div className="grid gap-5 sm:grid-cols-2">
            <Switch label="Contact reply emails" checked={val('email_notify_contact_reply') === '1'} onChange={(v) => set('email_notify_contact_reply', v ? '1' : '0')} disabled={disabled} />
            <Switch label="New user welcome email" checked={val('email_notify_new_user') === '1'} onChange={(v) => set('email_notify_new_user', v ? '1' : '0')} disabled={disabled} />
            <Switch label="Comment notification emails" checked={val('email_notify_comment') === '1'} onChange={(v) => set('email_notify_comment', v ? '1' : '0')} disabled={disabled} />
            <Switch label="Mention notification emails" checked={val('email_notify_mention') === '1'} onChange={(v) => set('email_notify_mention', v ? '1' : '0')} disabled={disabled} />
            <Switch label="Follow notification emails" checked={val('email_notify_follow') === '1'} onChange={(v) => set('email_notify_follow', v ? '1' : '0')} disabled={disabled} />
          </div>
        </div>
      </Card>

      {canManage && (
        <div className="flex justify-end">
          <Button type="submit" variant="brand" busy={saving} icon={<Save className="size-4" />}>
            Save settings
          </Button>
        </div>
      )}
    </form>
  );
}
