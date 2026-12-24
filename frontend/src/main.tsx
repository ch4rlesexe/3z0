import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles.css';
import './landing/landing.css';
import { RouterProvider } from './lib/router';
import { App } from './App';

/* Each release replaces the page chunks, so a tab opened before it asks for files
   that are gone. Load the new version, but never in a loop: if it fails again
   within a minute, the error page takes over. */
window.addEventListener('vite:preloadError', (event) => {
  const KEY = 'z0_chunk_reload';
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY)) < 60_000) return;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

// The old site kept the signed-in person's name here; nothing reads it any more.
try {
  localStorage.removeItem('authUserCache');
} catch {
  /* private mode */
}

// Start the entrance once the display fonts are in (or after 900 ms), so the
// headline never visibly swaps typeface mid-animation.
Promise.race([
  Promise.all([
    document.fonts.load('400 1em "Instrument Serif"'),
    document.fonts.load('400 1em "Geist Variable"'),
  ]),
  new Promise((r) => setTimeout(r, 900)),
])
  .catch(() => undefined)
  .then(() => document.documentElement.classList.add('fonts-ready'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider>
      <App />
    </RouterProvider>
  </StrictMode>,
);
