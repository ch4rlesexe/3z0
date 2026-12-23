# 3Z0 — frontend idea

An experimental, interactive frontend for 3Z0. It's a standalone Vite + React app that sits beside the existing Express site, so nothing in the main app changes.

```bash
cd frontend-idea
npm install
npm run dev          # http://localhost:5173
```

**Live or demo data.** The dev server proxies `/api` and `/uploads` to the real 3Z0 server (`http://localhost:3000`, or set `VITE_API_TARGET`). On load it checks once whether that server is up:

- **Server running:** posts, post detail, reaction breakdowns, comments, and profiles come from the real API.
- **Server down:** it switches to built-in demo data and stops calling the proxy, so your terminal doesn't fill with errors.

The footer shows which source is in use.

**Writes.**

- **Demo mode:** reacting, commenting, voting and following only change what you see. Nothing is sent, and the toasts say so.
- **Live mode:** these are wired to the real API: reactions, comments, replies, comment votes, deletes, follows, and the notifications bell. They are optimistic and queued in order per target. If the server refuses, the change rolls back and the server's own message is shown (for example "Comments are locked on this post").
- **Still simulated even in live mode:** publishing from the Write drawer and posting on a profile wall. The wall tab is hidden in live mode rather than showing invented messages.

How live mode talks to the server (the contract was checked against a running 3Z0 instance with curl):

- A session CSRF token from `GET /api/csrf` goes in `X-CSRF-Token`. A POST without it gets a 403.
- The login lives in the httpOnly `authToken` cookie. Cookies are scoped by host, not port, so **a session you already have on the main site carries over**. Otherwise use the Sign in button.
- If the server requires a captcha (Turnstile is enabled in your `.env`), the sign-in dialog says so and points you at the main site, because this prototype can't render one.
- Limits come from the server: comments 1000 characters, replies 500.

**Nothing from the live-mode write layer has been exercised in the browser yet** (see "Verified vs not").

---

## What to try

| Where | Interaction | What's going on |
| --- | --- | --- |
| Home hero | Move the cursor, then click anywhere | A circuit board generated from the logo's own grammar: 0°/45° traces, each ending in a ring node. A light follows the cursor with spring-like lag. Clicking fires signals from the nearest nodes and sends out a ripple. |
| Home headline | Load the page | The words land one at a time. A trace then draws under "wired" and ends in a ring node (the logo's motif), and one light glint sweeps across the word. |
| Hero, right side (1100 px and wider) | Wait a few seconds | The board carries the newest posts: a bright signal runs to a node, and that post's tag appears there for about three seconds. Hover a tag to hold it; click to open the post. Tags never reach into the left 55% of the hero, where the copy is. |
| Home, scrolling away from the hero | Scroll | The headline lifts and fades while the board drifts up and softens. This is a CSS scroll timeline, so it costs no JavaScript. |
| "Latest posts" strip | Look under the hero, hover it | A slow ticker of recent posts. It pauses on hover, and the links work. |
| The sentence under the strip | Scroll to it | Reads, reactions, comments, posts and writers, totalled over the loaded posts, as one sentence instead of four stat tiles. The numbers roll up once. |
| Footer | Scroll to the end | A closing invitation to write. A trace draws in and lands on the Write button, and the logo draws itself, once. |
| Category / sort tabs | Click, or use ← → | The pill and the text colour change in one move: the tab list is drawn twice and the active copy is revealed with `clip-path`. |
| Any post card | Click it | A View Transition morphs the card's cover and title into the article header. Back reverses it and restores your scroll position. |
| Cards (desktop) | Hover | A signal runs along the cover's lit trace once. |
| Featured card | Move the cursor over it | A spotlight follows the pointer. The position is written to the element's style, so React doesn't re-render. |
| Post page | Scroll | The reading-progress bar and the TOC marker track your position. |
| Reactions | Pick one | Counts roll digit by digit (NumberFlow), with a spring pop and a burst. As on the real API, you can hold several reaction types at once and each toggles on its own. |
| Comments | Type, then Ctrl/⌘ + Enter | Posts optimistically. Threads collapse when you click the thread line. Votes roll. |
| Your comment | **Press and hold** "Hold to delete" | The fill takes 1.2 s, linear, while you decide. Let go early and it snaps back in 200 ms. |
| Anywhere | Ctrl/⌘ K, or `/` | Command menu: posts, writers, actions. It opens with no animation on purpose (see below). |
| Bell | Click | The popover scales from the bell, not from its centre. "Mark all read" swaps its label with a blur crossfade. |
| Moon / sun | Click | The new theme spreads out as a circle from where you clicked. |
| Write | Click | A bottom-sheet editor with a draggable handle. Drafts autosave, and publish runs a promise toast. |
| Profiles | Follow, switch tabs, post on the wall | The follow label morphs, follower counts roll, and the tab views crossfade. |

---

## How the skills shaped it

**image-deep-research.** I rendered and measured eight reference sites (linear.app, raycast.com, resend.com, vercel.com/blog, family.co, are.na, rauno.me, emilkowal.ski). Their measured values set the design direction:

- **Ground:** `#07090c`. The reference sites measured Linear `#08090a` and Raycast `#07080a`.
- **One saturated colour:** that's Raycast's move. Ours is the logo blue `#0080C8`, sampled from `public/assets/nobg.png` and brightened to `#2AA3EC` for contrast on dark. It means "signal" everywhere it appears.
- **Serif display over sans body:** that's Resend's move (Domaine 96px over Inter 18px). The free equivalents here are **Instrument Serif** and **Geist**, with **Geist Mono** for metadata.
- **No stock photos:** cover art is generated from each post's slug using the same circuit grammar. Every post gets a unique, on-brand cover with no licensing questions.

**[emilkowalski/skills](https://github.com/emilkowalski/skills)** (MIT). Rules that are visibly applied:

- **Custom curves.** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` and a strong ease-in-out. No `ease-in` anywhere.
- **Durations.** UI motion stays under 300 ms. Exits are faster than entrances (for example, 160 ms in and 110 ms out on popovers).
- **No animation on keyboard-triggered, high-frequency UI.** The command menu opens instantly ("Raycast has no open/close animation").
- **Popovers grow from their trigger.** They use `var(--transform-origin)` and never scale up from `scale(0)`.
- **`scale(0.97)` on press** for every pressable element. Hover effects only apply on devices that can hover.
- **Blur crossfades** for label swaps (Follow → Following, Saving… → Draft saved).
- **Asymmetric hold-to-delete:** slow while you're deciding, fast when the system responds.
- **choreograph.** The hero entrance follows a written timeline (in `src/pages/Home.tsx`): the headline leads, support elements follow with shrinking gaps, and decoration only fades. Feed cards stagger on first load only, never when you filter.
- **performance.** Only `transform`, `opacity` and `clip-path` are animated. Pointer-driven values are written to `element.style` instead of React state. The canvas pauses when it's offscreen.
- **pick-ui-library.** Every library comes from Emil's curated list: base-ui (popover), cmdk (command menu), Sonner (toasts), Vaul (drawer), motion, NumberFlow, zustand, clsx.

**Accessibility.**

- With `prefers-reduced-motion`, the circuit board is drawn but nothing moves on it, view transitions are turned off, and entrances become plain fades.
- Real `<button>`s throughout, with `aria-pressed` on toggles.
- Tabs follow the ARIA tablist pattern and support arrow keys.
- Cards use the stretched-link pattern, so the bookmark button isn't nested inside a link.
- A skip link and visible focus rings.

---

## Layout

```
src/
  lib/          api (live + demo adapter), store (zustand), router (View Transitions), mock data, formatting
  components/   CircuitField (hero canvas), Art (logo, covers, avatars), controls, ReactionBar, Comments, Chrome (nav/⌘K/drawer), ErrorBoundary
  pages/        Home, Post, Profile, NotFound
```

The router is about 100 lines and hand-written. Its one job is to wrap every navigation in `document.startViewTransition`, which is awkward to do through a router library.

## Porting into the main app

The main site's CSP sets `style-src-attr 'none'`. This app sets styles from React and Motion through the CSSOM (`element.style`), which CSP allows. Its HTML entry point doesn't contain any inline `style=""` attributes. The theme bootstrap `<script>` in `index.html` is the one inline script, so it would need the nonce that `sendHtml` already injects.

## Smoothness

Things done specifically so it feels smooth, and one I measured:

- **The hero canvas was the one real jank source, and it is fixed.** Measured in the browser pane (which refreshes at about 240 Hz), the first version had a 95th-percentile frame time of about 50 ms with roughly 25 slow frames in 3 seconds. Now it is about 4 ms, with 1 slow frame in 5 seconds. What changed:
  - The board and the cursor-lit copy are painted once, instead of redrawing a full-screen bitmap every frame.
  - Each comet is one gradient stroke instead of seven strokes.
  - Plain alpha blending replaced a `lighter` blend mode.
  - The cursor light is a CSS mask that moves over a static bright layer, instead of canvas-to-canvas compositing.
  - The loop draws at about 60 fps even on a 144 or 240 Hz display. All of its motion is time-based, so it looks the same.
- **Smoothing is frame-rate independent.** The light trailing your cursor, the node flashes and the featured-card spotlight use time-based easing, so they feel identical at 60 and 144 Hz.
- **No `backdrop-filter` on cards.** There were up to 18 live blurs over the scrolling grid and 3 over the animating canvas. They are plain translucent fills now. Only the nav, which is a single element, still blurs.
- **Featured-card spotlight** is a fixed element moved with `transform`, instead of repainting a large gradient on every mouse move.
- **The hero waits for the display font** (up to 900 ms, with a 1.5 s failsafe in `index.html`), so the headline never visibly swaps typeface mid-entrance.
- **Page changes:** the old page fades out in 140 ms while the new one rises in over 340 ms. Named elements (cover, title, nav) morph separately.
- **Section reveals** (the strip and sentence, featured, most read) fade and rise once as you scroll to them. Images fade in once decoded.
- **On narrow screens**, choosing a tab glides it into view.
- The `layout` animation on the feed grid's parent was removed. The cards already animate their own layout, and the parent's was extra main-thread work.

## Verified vs not

**Verified in a browser (demo data):**

- The hero canvas: renders, the click burst, the cursor light, and the frame timings above.
- Category filtering, including a category whose only post is the featured one.
- Navigation from a card to a post, with no duplicate `view-transition-name`s.
- Reactions, posting and deleting comments (the hold sets up a 1200 ms linear `clip-path` transition), the command menu, the notifications popover and its transform origin, the theme toggle, the compose drawer through to publish, and following someone on a profile.
- Scroll reveals completing, and the featured spotlight trailing the pointer.
- No horizontal scroll at 375 px on the home, post, profile and 404 pages (checked before the latest design changes).
- `tsc` and `vite build` pass.

**Verified in the final landing-page pass (headless Chrome screenshots, demo data):**

- One container for everything: the nav, hero, every home section and the footer share the same left and right edges (they were 24 px apart before).
- The signal tags: five different posts delivered in 20 seconds at each of 1120, 1180, 1280, 1440 and 1920 px wide, and no tag ever overlapped the painted headline, copy or buttons. No tags below 1100 px or with reduced motion, by design.
- The home page at 390 px (no sideways scroll), in the light theme, and with reduced motion (everything visible, nothing moves).
- The post page's table of contents now appears. It used to look for the article's headings before the article was attached, so it never showed. The post title, cover and body now share one left edge.

**Verified against a real server, with curl only (not through this UI):**

- The server's CSRF gate, login, reaction toggling, comment, reply, vote and delete, the follow-status endpoint, and the notifications endpoint. This is what the write layer was built from. It was run against a throwaway MySQL database and the real 3Z0 server, both since shut down.

**Not verified:**

- **The live-mode write layer, the sign-in dialog, the account menu, and real notifications have been written and typecheck, but never exercised in the browser.** Expect rough edges in them.
- Image fade-in (the demo data uses generated SVG covers, so no real images loaded).
- Watching the View Transition morph, the new page-rise, and the theme circle mid-flight. The browser pane was hidden for part of testing.
- Reduced-motion rendering, and touch gestures on a real phone.
- The mobile layout after the latest changes.

**Known cost:** about 247 KB of JS gzipped in a single chunk. Code-splitting the post and profile pages would be the first fix.
