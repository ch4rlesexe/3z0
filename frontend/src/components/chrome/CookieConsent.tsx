/**
 * Cookie consent: the first-visit banner ("Essential only" / "Accept all" /
 * "Choose") and the preferences dialog, which anything can open with
 * openCookiePreferences(), the URL `?show=cookie-prefs`, or a
 * `data-action="show-cookie-prefs"` button (the cookie policy page has one).
 */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Cookie } from 'lucide-react';
import { useConsent, type Consent } from '../../lib/consent';
import { Link, paths } from '../../lib/router';
import { Button, Modal, Switch } from '../../ui/kit';
import { EASE_OUT } from '../controls';

export function CookieBanner() {
  const consent = useConsent((s) => s.consent);
  const prefsOpen = useConsent((s) => s.prefsOpen);
  const choose = useConsent((s) => s.choose);
  const setPrefsOpen = useConsent((s) => s.setPrefsOpen);
  const reduce = useReducedMotion();
  const show = consent === null && !prefsOpen;

  return (
    <AnimatePresence>
      {show && (
        <motion.section
          key="cookie-banner"
          aria-labelledby="cookie-banner-title"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: 12, transition: { duration: 0.15 } }}
          transition={{ duration: 0.3, ease: EASE_OUT }}
          className="fixed inset-x-3 bottom-3 z-[45] rounded-2xl bg-surface p-5 shadow-[var(--shadow-pop)] ring-1 ring-line-strong sm:inset-x-auto sm:bottom-5 sm:left-5 sm:w-[420px]"
        >
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand/15 text-signal" aria-hidden="true">
              <Cookie className="size-[18px]" />
            </span>
            <div className="min-w-0">
              <h2 id="cookie-banner-title" className="text-[15px] font-medium text-ink">
                Cookie preferences
              </h2>
              <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">
                We use essential cookies to run the site, such as keeping you signed in. Analytics stay off unless you turn
                them on.{' '}
                <Link to={paths.document('cookies')} className="text-ink underline decoration-line-strong underline-offset-2 hover:decoration-ink">
                  Cookie policy
                </Link>
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPrefsOpen(true)}>
              Choose
            </Button>
            <Button variant="secondary" size="sm" onClick={() => choose('essential')}>
              Essential only
            </Button>
            <Button variant="primary" size="sm" onClick={() => choose('all')}>
              Accept all
            </Button>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

export function CookiePreferences() {
  const open = useConsent((s) => s.prefsOpen);
  const consent = useConsent((s) => s.consent);
  const choose = useConsent((s) => s.choose);
  const setOpen = useConsent((s) => s.setPrefsOpen);
  const [analytics, setAnalytics] = useState(consent === 'all');

  // Each time it opens, start from the saved choice.
  useEffect(() => {
    if (open) setAnalytics(consent === 'all');
  }, [open, consent]);

  const save = (value: Consent) => choose(value);

  return (
    <Modal
      open={open}
      onOpenChange={setOpen}
      size="sm"
      title="Cookie preferences"
      description="Choose which cookies this site may use on this device. You can change this any time from the footer."
      footer={
        <>
          <Button variant="ghost" onClick={() => save('essential')}>
            Essential only
          </Button>
          <Button variant="secondary" onClick={() => save('all')}>
            Accept all
          </Button>
          <Button variant="primary" onClick={() => save(analytics ? 'all' : 'essential')}>
            Save choices
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Switch
          label="Essential cookies"
          hint="Sign-in, security and your preferences, like this one. The site can’t work without them."
          checked
          disabled
          onChange={() => undefined}
        />
        <Switch
          label="Analytics"
          hint="Anonymous page views, clicks and searches, so we can see what helps readers. First-party only, never sold or shared."
          checked={analytics}
          onChange={setAnalytics}
        />
        <p className="text-[13px] text-ink-3">
          Current choice:{' '}
          <span className="text-ink-2">
            {consent === 'all' ? 'all cookies' : consent === 'essential' ? 'essential only' : 'not chosen yet'}
          </span>
          .{' '}
          <Link
            to={paths.document('cookies')}
            onClick={() => setOpen(false)}
            className="text-ink-2 underline decoration-line-strong underline-offset-2 hover:text-ink"
          >
            Read the cookie policy
          </Link>
        </p>
      </div>
    </Modal>
  );
}
