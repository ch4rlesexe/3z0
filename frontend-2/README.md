# 3Z0 — frontend 2: the intelligence terminal

A scroll-driven landing page for 3Z0, built on top of `frontend-idea`. It keeps that app's colours, pages, live-API wiring and demo-data fallback, and replaces the home page with one continuous descent through a 3D structure.

```bash
cd frontend-2
npm install
npm run dev          # http://localhost:5174 (frontend-idea stays on 5173)
```

Like `frontend-idea`, the dev server proxies `/api` and `/uploads` to the 3Z0 server (`http://localhost:3000`, or set `VITE_API_TARGET`). If the server isn't running, the app switches to built-in demo articles. The footer says which one you're looking at.

## The idea

"Think beyond the surface", taken literally. The centrepiece is a **stack of five circuit boards**, one per layer of a system:

| Layer | Name | Desk filed there |
| --- | --- | --- |
| L0 | Surface | Technology, Cybersecurity |
| L1 | Application | Software Engineering |
| L2 | Network | Networking |
| L3 | Memory | Vulnerability Research |
| L4 | Kernel | Exploit Development |

Each board is drawn in the logo's grammar: traces at 0° and 45°, each ending in a ring. Articles are **files**. Every one gets a stable designation (`3Z0-XDV-1515`), a desk, a layer, and a generated technical visual instead of a stock photo. Categories the API sends that aren't in the table get a derived code and a layer, so real content never breaks the scheme (`src/lib/files.ts`).

## The scroll

| Scene | What happens |
| --- | --- |
| 01 Initialization | The mark draws itself, "THINK BEYOND THE SURFACE." rises line by line, and the top board wakes from its centre under the headline. |
| 02 Connectivity | The camera closes in. Light floods the top board, signals start running along every trace, and light drops through vias into the layers below. |
| 03 Discovery | The stack separates into an exploded view and the camera lowers its aim down through it. Each layer is named, pinned to its board. |
| 04 Intelligence | Three nodes light up: the featured files, tagged with their IDs. Click a tag to open the article. As the cards rise, each ID lifts off its node and travels into its card, trailing a trace routed at 0° and 45°, then hands over to the card's own ID. Scroll back up and the IDs return to their nodes. |
| 05 Research | "UNDERSTAND WHAT LIES BENEATH." A pinned four-step method, with an instrument per step driven by scroll. |
| 06 Explore | The index: the newest files, searchable, filterable by desk, sortable. Its button opens the archive (`/blog`) with the same filters applied. |

A scene navigator on the right edge (1280 px and wider) shows where you are and jumps between scenes. A depth readout in the corner names the layer the camera is level with.

**Research instruments** (`src/landing/instruments.tsx`) use real content:

- **Observe:** a TCP handshake and a TLS 1.3 opening, message by message.
- **Dissect:** the first 64 bytes of an x86-64 ELF header, with correct field decodes.
- **Reproduce:** the control-flow path to an integer-wrap overflow.
- **Disclose:** a coordinated-disclosure timeline.

## How it's built

- **One timeline drives both layers.** The story is a CSS-sticky stage inside a tall section. A single GSAP ScrollTrigger timeline (`scrub: 0.7`) moves the scene text, and its smoothed progress is handed to the WebGL camera. Text and 3D can't drift apart.
- **Native scrolling.** No smooth-scroll library and no scroll-jacking: wheel, keyboard, find-in-page and anchor links all behave normally.
- **Three.js, lazy-loaded** (`src/landing/stage/StackScene.ts`, its own 136 KB gzipped chunk). The headline paints before it arrives, and the structure fades in when ready. It uses plain Three.js rather than React Three Fiber, to keep one render loop and no extra runtime.
- **Cheap per frame:**
  - All five layers share one geometry per kind: traces, grid, nodes, signal heads, vias and the discovery nodes. That's six draw calls plus dust.
  - A layer's height comes from a uniform array, so separating the stack is a uniform update, not a geometry rebuild.
  - Light running along a trace is computed in the shader from distance-along-line and the clock. Signal heads find their position along each trace in the vertex shader. Nothing is re-uploaded per frame.
  - The loop runs only while the stage is on screen and draws at most ~60 fps. Everything moves by time, so it looks the same at 144 Hz.
- **DOM labels pinned to 3D:**
  - Layer names and file tags are positioned from projected coordinates, written straight to `style.transform` each frame with no React state.
  - Label widths are measured once (and on resize), never inside the loop.
- **The hand-off** (`src/landing/Handoff.tsx`) is a pure function of scroll position. Inside its window it reads the node and card positions each frame and writes transforms to a fixed overlay; nothing goes through React state. It runs at 1024 px and wider, only while the 3D stage is live, and never with reduced motion. Everywhere else the cards simply show their IDs.
- **A fallback that isn't a black box.** If WebGL can't start, a shader won't compile, or the GPU drops the context, the stage shows a still isometric drawing of the same five boards. It's generated from the same board data (`stage/board.ts`, `stage/StackStill.tsx`). A restored context switches back to 3D. Add `?webgl=off` to the URL to see the fallback on any machine.
- **Framer Motion (`motion`)** handles the smaller UI: index filtering, the mobile menu, label swaps.
- **Code-split pages.** The article and profile pages are separate chunks, prefetched once the landing page is idle.

## Responsive and accessible

- **Phones:** the stack is lighter, with fewer traces, no dust and a lower pixel ratio. It shifts up so scene text sits at the bottom. File tags are hidden there (the cards below carry the same IDs), and the research section is unpinned, with each instrument shown complete.
- **Reduced motion:** nothing is scrubbed. The structure is drawn once, fully lit. Scene text and research steps become ordinary sections, and entrances become fades.
- **Screen readers** get every scene. Scene text fades by opacity only, never `visibility`, so all four scene headings stay in the accessibility tree in reading order, wherever the scroll is.
- **HTML and keyboard:**
  - Semantic sections with headings, real links on every card and tag, and a skip link.
  - Visible focus: corner brackets close in on a card when its link has keyboard focus.
  - A `<meta name="description">` and Open Graph tags in `index.html`.
- **Search** is ⌘/Ctrl K from anywhere, or `/` (on `/blog`, `/` goes to the page's own search box instead). It covers files (including by file ID), writers, desks and destinations.

## Pages

| Route | What |
| --- | --- |
| `/` | The landing page above. |
| `/blog` | The archive: every article, with filters (below). `/articles` opens the same page. |
| `/about` | What 3Z0 is, the layers, how findings are handled. **Placeholder copy, written to be edited.** |
| `/p/:slug` | An article, from `frontend-idea`, with the file line, its generated visual, contents and comments. |
| `/u/:username` | A profile, from `frontend-idea`. |

Nav links: Home, Articles (`/blog`), Research (`/#research`, works from any page), About, Search.

## The archive (`/blog`)

The old site's blog page, rebuilt in this design. It keeps every control the old page had: search, sort, tag, categories (called desks here), date range, reset, and Load more.

- **Desks are the main way in.** They sit in a row of tiles under the search box. Each tile has its own small mark, a miniature of the desk's visual on the cards, which moves when you hover or pick it.
  - Click a desk to see only that desk.
  - Once one is picked, the others show a **+** to add them alongside it (Ctrl, ⌘ or Shift-click does the same).
  - Click a picked desk to drop it. **All desks** clears the pick.
  - When the row is wider than the screen (phones, or more desks), it scrolls sideways and the edge with more to see fades.
- **Counts that look ahead.** Each desk and each date range shows how many articles you'd get with the other filters you've already set, so a dead end shows before you click. The counts animate as they change.
- **One toolbar row** holds the rest:
  - **Published:** any time, the last 7, 30 or 90 days, or the last year.
  - **Tag:** a searchable list of the tags in the current results, with counts, so after picking a desk you see that desk's topics. Clicking a tag on any card works too.
  - **Sort:** newest, most relevant (while searching), most reactions, most views, most comments, or oldest.
  - **Cards or list:** cards carry the generated visual; the list is denser for scanning. The choice is remembered.
  - Each button shows its current choice and is lit while it's narrowing the list. Published and Sort are menus built on base-ui's Menu, so arrow keys and type-to-select work.
- **A sentence says what's showing**, for example "6 articles in Exploit Development and Networking, from the last year, tagged #mitigations". **Clear filters** sits beside it.
- **Results** are three across on wide screens. As filters change they rearrange: cards slide to their new places, new ones fade in, and ones that no longer match fade out. With reduced motion the list just updates.
- **Mid-list,** a Filters pill leads back up to the desks.
- **Search terms are marked** in titles and excerpts.
- **The URL holds the state, in the old page's parameters:** `search`, `categories`, `tag`, `date_range`, `sort`, plus the older single `category`. A link into the old `/blog` works here unchanged, and any filtered view can be shared.
- **Data:**
  - Live mode: the server filters, sorts and pages, 12 at a time, through `GET /api/posts` with those same parameters. Desk and tag counts come from `GET /api/posts/filters`. Typing waits for a pause, so a search costs one request.
  - Demo mode: the same filters run in the browser, and results update as you type. The demo data has 19 articles from more than a year, so the date ranges and Load more have something to work with.
  - Counts in live mode: the server only reports totals per category, and the production rate limit (50 list requests a minute) rules out asking once per desk. So desk counts show while desks are the only filter, and hide once a date, tag or search narrows the list, rather than show a wrong number. Date-range counts appear in demo mode only.
- **Coming back from an article** shows the same list at the same scroll position, without reloading.
- **Links in:** an article's desk and tags open the archive already filtered, the ⌘K menu has a Desks group, and the landing page's index opens the archive with its current filters.

Code: `src/pages/Articles.tsx` (the page), `src/archive/` (data hook, desk shelf and marks, toolbar menus, cards and rows), `src/lib/archive.ts` (filters, the URL format, counting, demo-mode filtering).

## Verified vs not

**Verified, in headless Chrome screenshots and the browser pane (demo data):**

- All six scenes at 1440×900, captured at points through the scroll: the hero, connectivity, the exploded stack with all five layer labels on screen, and the three file tags.
- Featured, research (each instrument at its step), index, footer, `/articles`, `/about` and an article page.
- No sideways scroll at 375 px on `/`, `/articles`, `/about`, an article and a profile. Phones overflowed until the research and index grids were pinned to the screen width.
- Reduced motion: no pinning, still structure, every section readable.
- Links: Research from another page lands on the pinned section; opening `/#index` directly lands on the index; clicking a node tag opens its article.
- The hand-off, captured at points through its window: IDs leave their nodes, travel along their traces, and the cards' own IDs take over on landing. On phone and tablet widths the cards show their IDs from the start.
- The fallback with `?webgl=off`: the still drawing renders, the canvas is hidden, and no node tags are shown.
- All four scene headings are exposed to assistive technology (none hidden by `visibility`, `display` or `aria-hidden`).
- The archive at 1440 and 390 px: the desk shelf (including its hover states), the menus open, the tag picker, cards and list, the empty and error states, and no sideways scroll. In demo mode, 29 scripted checks pass. They cover:
  - picking, switching, adding (+ and Ctrl-click) and dropping desks
  - counts that follow the other filters
  - the menus by mouse and keyboard, and the tag picker
  - sort, the summary sentence, Load more and the pill
  - the scroll position after coming back from an article
  - reduced motion, and a one-line toolbar on phones
- The archive's live mode, against a local stand-in for `/api/posts` and `/api/posts/filters` with the real response shapes (so the real database wasn't touched). 28 checks pass, covering:
  - the queries the server receives, and paging without duplicates
  - one request per typed search
  - desks from `/filters` (empty desks hidden, unknown desks given a code)
  - counts hidden once they'd be wrong
  - the error state
- `tsc` and `vite build` pass. No console errors besides the one expected `502` from the check for a running 3Z0 server.

**Not verified:**

- **Frame timing on a real GPU.** Headless Chrome renders WebGL in software, and the browser pane was hidden, so I couldn't measure smoothness the way `frontend-idea`'s hero was measured.
- Touch scrolling on a real phone, and Safari or Firefox: CSS sticky, the WebGL2 shaders and ScrollTrigger all need a check there.
- Live mode against the real API, including articles with real cover images (the duotone treatment). The archive's live mode has only been run against the stand-in above.

**Known cost:** the main chunk is about 306 KB gzipped (React, motion, GSAP, cmdk, vaul, base-ui, the app and its demo articles). The archive is its own 25 KB chunk, most of it base-ui's Menu; it loads in the background once the landing page is idle. Splitting out the command menu and compose drawer, or loading the demo articles only when the server isn't there, would be the next win.
