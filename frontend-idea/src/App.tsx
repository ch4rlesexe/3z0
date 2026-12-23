import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import type { Post } from './lib/types';
import { fetchSession, getPosts, setUnauthorizedHandler } from './lib/api';
import { markSessionReady } from './lib/auth';
import { useStore } from './lib/store';
import { useRouter } from './lib/router';
import { CommandMenu, ComposeDrawer, Footer, Nav } from './components/Chrome';
import { Home } from './pages/Home';
import { PostPage } from './pages/Post';
import { Profile } from './pages/Profile';
import { NotFound } from './pages/NotFound';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SignInDialog } from './components/SignIn';

export function App() {
  const theme = useStore((s) => s.theme);
  const setSource = useStore((s) => s.setSource);
  const setMe = useStore((s) => s.setMe);
  const setSessionChecked = useStore((s) => s.setSessionChecked);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const { route } = useRouter();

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
      .finally(() => {
        setSessionChecked(true);
        markSessionReady();
      });
  }, [setSource, setMe, setSessionChecked]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#07090c' : '#fbfbfa');
  }, [theme]);

  useEffect(() => {
    const titles: Record<string, string> = { home: '3Z0 — ideas, wired together', notfound: 'Not found · 3Z0' };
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
    default:
      page = <NotFound />;
  }

  return (
    <>
      <a
        href="#main"
        className="sr-only z-50 rounded-full bg-ink px-4 py-2 text-bg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      {/* A column at least one screen tall, so on short pages the footer sits at the bottom. */}
      <div className="flex min-h-dvh flex-col">
        <Nav />
        <main id="main" className="flex-1">
          <ErrorBoundary key={JSON.stringify(route)}>{page}</ErrorBoundary>
        </main>
        <Footer />
      </div>
      <CommandMenu posts={posts ?? []} />
      <ComposeDrawer />
      <SignInDialog />
      <Toaster
        theme={theme}
        position="bottom-right"
        toastOptions={{
          className: '!bg-surface !text-ink !ring-1 !ring-line-strong !border-0 !rounded-2xl !shadow-[var(--shadow-pop)]',
          descriptionClassName: '!text-ink-3',
        }}
      />
    </>
  );
}
