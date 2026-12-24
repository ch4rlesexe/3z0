import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { cancelAfterSignIn, runAfterSignIn } from '../lib/auth';
import { useStore } from '../lib/store';
import { LogoMark } from './Art';
import { LoginForm } from './account/LoginForm';
import { followLoginRedirect, Link, paths, useRouter } from '../lib/router';
import { SIGNUP_OPEN, SITE_NAME } from '../lib/site';

/**
 * The sign-in dialog any page can open (useStore → setSignInOpen). Includes
 * the server's Turnstile check, remember-me, the 2FA step and social sign-in.
 */
export function SignInPopup() {
  const open = useStore((s) => s.signInOpen);
  const setOpen = useStore((s) => s.setSignInOpen);
  const setMe = useStore((s) => s.setMe);
  const { navigate, path, search } = useRouter();

  // A social sign-in started here comes back to this page.
  const here = `${path}${search}${typeof window !== 'undefined' ? window.location.hash : ''}`;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        if (!o) cancelAfterSignIn();
        setOpen(o);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop fixed inset-0 z-50 bg-black/55" />
        <Dialog.Popup className="dialog-popup fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-24px)] w-[min(420px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl bg-surface p-6 shadow-[var(--shadow-pop)] outline-none sm:p-7">
          <Dialog.Close
            aria-label="Close"
            className="pressable absolute right-4 top-4 grid size-8 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
          >
            <X className="size-4" />
          </Dialog.Close>
          <LogoMark className="size-9 text-brand-bright" />
          <Dialog.Title className="display mt-5 text-[2.1rem] text-ink">Welcome back.</Dialog.Title>
          <Dialog.Description className="mt-1.5 text-[14.5px] leading-relaxed text-ink-2">
            Sign in to react, comment and follow.
          </Dialog.Description>

          <div className="mt-6">
            <LoginForm
              active={open}
              next={path === '/login' ? null : here}
              onLeave={() => setOpen(false)}
              onSignedIn={(user) => {
                setMe(user);
                setOpen(false);
                toast.success(`Signed in as ${user.displayName}`);
                runAfterSignIn();
                followLoginRedirect(navigate);
              }}
            />
          </div>
          {SIGNUP_OPEN && (
            <p className="mt-5 text-center text-[13.5px] text-ink-3">
              New to {SITE_NAME}?{' '}
              <Link
                to={paths.signup()}
                onClick={() => setOpen(false)}
                className="text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink"
              >
                Create an account
              </Link>
            </p>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
