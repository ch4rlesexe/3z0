import { lazy, Suspense, useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import type { Post } from './lib/types';
import { fetchSession, getJson, getPosts, setUnauthorizedHandler } from './lib/api';
import { markSessionReady, syncLegacyAuthCache } from './lib/auth';
import { useStore } from './lib/store';
import { getAdminBase, setAdminBase, useRouter } from './lib/router';
import { CommandMenu, Footer, Nav } from './components/Chrome';
import { SiteWidgets } from './components/SiteWidgets';
import { ConfirmProvider } from './ui/kit';
import { Home } from './pages/Home';
import { About } from './pages/About';
import { Contact } from './pages/Contact';
import { SignUpPage } from './pages/SignUp';
import { ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage } from './pages/Auth';
import { AccountPage } from './pages/Account';
import { ContributorPage } from './pages/Contributor';
import { LoginPage, ReactivatePage } from './pages/Login';
import { NotificationsPage } from './pages/Notifications';
import { ThreadPage } from './pages/Thread';
import { DocumentPage } from './pages/Document';
import { SearchPage } from './pages/Search';
import { SetupPage } from './pages/Setup';
// The article, profile and archive pages are their own chunks (comments,
// reactions, filters), fetched in the background once the landing is idle.
const loadPost = () => import('./pages/Post');
const loadProfile = () => import('./pages/Profile');
const loadArticles = () => import('./pages/Articles');
const PostPage = lazy(() => loadPost().then((m) => ({ default: m.PostPage })));
const Profile = lazy(() => loadProfile().then((m) => ({ default: m.Profile })));
const Articles = lazy(() => loadArticles().then((m) => ({ default: m.Articles })));
// The staff panel is its own bundle, only fetched by staff.
const AdminApp = lazy(() => import('./admin/AdminApp').then((m) => ({ default: m.AdminApp })));

function PageFallback() {
  return (
    <div className="mx-auto max-w-[640px] animate-pulse px-5 pt-16" aria-busy="true" aria-label="Loading">
      <div className="h-3 w-40 rounded bg-surface-2" />
      <div className="mt-8 h-14 w-full rounded bg-surface-2" />
      <div className="mt-3 h-14 w-2/3 rounded bg-surface-2" />
    </div>
  );
}
import { NotFound } from './pages/NotFound';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SignInDialog } from './components/SignIn';

export function App() {
  const setSource = useStore((s) => s.setSource);
  const setMe = useStore((s) => s.setMe);
  const setSessionChecked = useStore((s) => s.setSessionChecked);
  const me = useStore((s) => s.me);
  const theme = useStore((s) => s.theme);
  const sessionChecked = useStore((s) => s.sessionChecked);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const { route } = useRouter();

  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 2500));
    idle(() => {
      void loadPost();
      void loadProfile();
      void loadArticles();
    });
  }, []);

  useEffect(() => {
    // An expired session drops back to signed-out and offers the dialog.
    setUnauthorizedHandler(() => {
      const s = useStore.getState();
      if (s.me) {
        s.setMe(null);
        s.setSignInOpen(true);
      }
    });
    getPosts()
      .then(async (r) => {
        setPosts(r.data);
        setSource(r.source);
        // Live mode: pick up an existing session (the cookie is shared with the main site).
        if (r.source === 'live') setMe(await fetchSession());
      })
      .catch(async () => {
        // The post list failed (server busy): still show the site and the session.
        setPosts([]);
        setSource('live');
        setMe(await fetchSession());
      })
      .finally(() => {
        setSessionChecked(true);
        markSessionReady();
      });
  }, [setSource, setMe, setSessionChecked]);

  useEffect(() => {
    if (sessionChecked) syncLegacyAuthCache(me);
  }, [me, sessionChecked]);

  // Staff: learn where the panel lives so the menu can link to it.
  useEffect(() => {
    if (!me?.isAdmin || getAdminBase()) return;
    getJson<{ basePath?: string }>('/api/admin-ui/base-path')
      .then((d) => setAdminBase(d.basePath ?? null))
      .catch(() => undefined);
  }, [me]);

  // The persisted theme (dark by default) drives the CSS variables and toasts.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const titles: Record<string, string> = {
      home: '3Z0 - Think beyond the surface',
      articles: 'Blog · 3Z0',
      about: 'About · 3Z0',
      contact: 'Contact · 3Z0',
      signup: 'Sign up · 3Z0',
      forgot: 'Reset password · 3Z0',
      reset: 'Choose a password · 3Z0',
      verify: 'Verify email · 3Z0',
      login: 'Sign in · 3Z0',
      account: 'Account · 3Z0',
      contributor: 'Contributor · 3Z0',
      notifications: 'Notifications · 3Z0',
      reactivate: 'Reactivate · 3Z0',
      notfound: 'Not found · 3Z0',
      search: 'Search · 3Z0',
      setup: 'Setup · 3Z0',
      thread: 'Support ticket · 3Z0',
    };
    if (route.name === 'admin') return; // the panel sets its own titles
    if (route.name === 'post') {
      const p = posts?.find((x) => x.slug === route.slug);
      document.title = p ? `${p.title} · 3Z0` : '3Z0';
    } else if (route.name === 'profile') {
      document.title = `@${route.username} · 3Z0`;
    } else {
      document.title = titles[route.name] ?? '3Z0';
    }
  }, [route, posts]);

  let page;
  switch (route.name) {
    case 'home':
      page = <Home posts={posts} />;
      break;
    case 'post':
      page = <PostPage key={route.slug} slug={route.slug} posts={posts} />;
      break;
    case 'profile':
      page = <Profile key={route.username} username={route.username} />;
      break;
    case 'articles':
      page = <Articles posts={posts} />;
      break;
    case 'about':
      page = <About />;
      break;
    case 'contact':
      page = <Contact />;
      break;
    case 'signup':
      page = <SignUpPage />;
      break;
    case 'forgot':
      page = <ForgotPasswordPage />;
      break;
    case 'reset':
      page = <ResetPasswordPage />;
      break;
    case 'verify':
      page = <VerifyEmailPage />;
      break;
    case 'login':
      page = <LoginPage />;
      break;
    case 'account':
      page = <AccountPage />;
      break;
    case 'contributor':
      page = <ContributorPage key={`${route.view}-${route.id ?? ''}`} view={route.view} id={route.id} />;
      break;
    case 'search':
      page = <SearchPage />;
      break;
    case 'setup':
      page = <SetupPage />;
      break;
    case 'notifications':
      page = <NotificationsPage />;
      break;
    case 'reactivate':
      page = <ReactivatePage />;
      break;
    case 'thread':
      page = <ThreadPage key={route.token} token={route.token} />;
      break;
    case 'document':
      page = <DocumentPage key={route.doc} doc={route.doc} />;
      break;
    default:
      page = <NotFound />;
  }

  const toaster = (
    <Toaster
      theme={theme}
      position="bottom-right"
      toastOptions={{
        className: '!bg-surface !text-ink !ring-1 !ring-line-strong !border-0 !rounded-2xl !shadow-[var(--shadow-pop)]',
        descriptionClassName: '!text-ink-3',
      }}
    />
  );

  // The staff panel has its own layout (sidebar, header) and no reader chrome.
  if (route.name === 'admin') {
    return (
      <ConfirmProvider>
        <Suspense fallback={<PageFallback />}>
          <AdminApp page={route.page} rest={route.rest} />
        </Suspense>
        {toaster}
      </ConfirmProvider>
    );
  }

  return (
    <ConfirmProvider>
      <a
        href="#main"
        className="sr-only z-50 rounded-full bg-ink px-4 py-2 text-bg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      {/* A column at least one screen tall, so on short pages the footer sits at the bottom. */}
      <div className="flex min-h-dvh flex-col">
        <Nav />
        {/* The nav floats over the page; only the landing page runs underneath it. */}
        <main id="main" className={route.name === 'home' ? 'flex-1' : 'flex-1 pt-20'}>
          <ErrorBoundary key={JSON.stringify(route)}>
            <Suspense fallback={<PageFallback />}>{page}</Suspense>
          </ErrorBoundary>
        </main>
        <Footer />
      </div>
      <CommandMenu posts={posts ?? []} />
      <SignInDialog />
      <SiteWidgets />
      {toaster}
    </ConfirmProvider>
  );
}
