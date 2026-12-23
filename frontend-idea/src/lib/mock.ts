import type { Author, Comment, Notification, Post, ReactionCounts } from './types';
import { readMinutesFromHtml } from './format';
import { mulberry32, hashString } from './rng';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

export const USERS: Record<string, Author> = {
  maya: {
    username: 'maya',
    displayName: 'Maya Okafor',
    role: 'Design engineer',
    bio: 'I make interfaces feel like they were listening. Motion, type, and the 2px nobody notices.',
    joinedAt: ago(410 * DAY),
    postsCount: 24,
    followers: 3184,
    following: 211,
  },
  devon: {
    username: 'devon',
    displayName: 'Devon Hale',
    role: 'Security',
    bio: 'Breaking things on purpose so they don’t break by accident. CSP enjoyer.',
    joinedAt: ago(530 * DAY),
    postsCount: 17,
    followers: 2240,
    following: 98,
  },
  priya: {
    username: 'priya',
    displayName: 'Priya Raman',
    role: 'Backend',
    bio: 'Postgres, queues, and the boring infrastructure that lets the fun stuff exist.',
    joinedAt: ago(300 * DAY),
    postsCount: 31,
    followers: 4012,
    following: 305,
  },
  jonas: {
    username: 'jonas',
    displayName: 'Jonas Lind',
    role: 'Hardware',
    bio: 'Homelabs, soldering irons, and a rack that is definitely too loud for an apartment.',
    joinedAt: ago(220 * DAY),
    postsCount: 12,
    followers: 1377,
    following: 140,
  },
  sam: {
    username: 'sam',
    displayName: 'Sam Rivera',
    role: 'Editor',
    bio: 'Keeping 3Z0 kind, curious, and readable. Ask me about the guidelines.',
    joinedAt: ago(640 * DAY),
    postsCount: 45,
    followers: 5120,
    following: 612,
  },
};

export const ME: Author = {
  username: 'you',
  displayName: 'You',
  role: 'Reader',
  bio: 'Exploring the new 3Z0 frontend.',
  joinedAt: ago(30 * DAY),
  postsCount: 0,
  followers: 12,
  following: 4,
};

function reactions(seed: number, total: number): ReactionCounts {
  const r = mulberry32(seed);
  const w = [5, 3.2, 1.6, 1.1, 0.4, 0.25].map((x) => x * (0.6 + r() * 0.8));
  const sum = w.reduce((a, b) => a + b, 0);
  const n = w.map((x) => Math.round((x / sum) * total));
  return { like: n[0]!, love: n[1]!, laugh: n[2]!, wow: n[3]!, sad: n[4]!, angry: n[5]! };
}

type Seed = Omit<Post, 'id' | 'readMinutes' | 'reactions' | 'coverSeed' | 'author' | 'publishedAt'> & {
  author: string;
  ageMs: number;
  reactionTotal: number;
};

const SEEDS: Seed[] = [
  {
    slug: 'the-circuit-behind-the-logo',
    title: 'The circuit behind the logo',
    excerpt:
      'Our mark is a trace diagram: one bus, three signals, five nodes. Here is how that shape became the whole visual language of the new 3Z0.',
    category: 'Design',
    tags: ['brand', 'motion', 'canvas'],
    author: 'maya',
    ageMs: 3 * HOUR,
    views: 8420,
    reactionTotal: 612,
    commentCount: 48,
    featured: true,
    contentHtml: `
<p>Look closely at the 3Z0 mark and you’ll see it isn’t a letter at all. It’s a <strong>trace diagram</strong>: a bus running down the left, three signals branching right, and five nodes where those signals land. It reads as an E, a 3, and a circuit board at the same time, which is exactly the point.</p>
<h2>One bus, three signals</h2>
<p>When we started redesigning, the brief was “make it feel alive without making it loud.” Gradients and glassmorphism were out: they look like every other site. The logo already had a better idea hiding in it. Every page is a board; every post is a signal travelling across it.</p>
<p>So the hero on the home page is literally that. A field of traces generated on a grid, routed at 0° and 45° like a real PCB, each ending in a ring. Signals travel along them. Move your cursor and nearby nodes light up. Click, and you fire a pulse from the closest nodes.</p>
<blockquote>The rule we kept coming back to: one saturated colour, and it has to mean something. Ours means “signal.”</blockquote>
<h2>Why canvas, not SVG</h2>
<p>A few hundred traces with animated pulses is a lot of DOM. We render the static board once into an offscreen canvas, then each frame only draws the moving parts: comet-tailed pulses and a soft light that follows the pointer with a little lag, so it feels like it has mass.</p>
<pre><code>// the light trails the pointer instead of snapping to it
light.x += (pointer.x - light.x) * 0.12;
light.y += (pointer.y - light.y) * 0.12;</code></pre>
<p>It pauses when it scrolls offscreen, and with reduced motion turned on you get the board without the pulses: still on brand, no movement.</p>
<h2>Where it goes next</h2>
<p>The same traces generate every post’s cover art from a seed, so posts without a photo still get something unique and recognisably ours. No stock photos, no licensing questions, no two covers alike.</p>`,
  },
  {
    slug: 'csp-nonces-without-breaking-turnstile',
    title: 'Shipping CSP nonces without breaking Turnstile',
    excerpt:
      'We locked style-src-attr and script-src-attr to none. Here is what broke, what we rewrote, and the one third-party widget that fought back.',
    category: 'Security',
    tags: ['csp', 'headers', 'turnstile'],
    author: 'devon',
    ageMs: 26 * HOUR,
    views: 5310,
    reactionTotal: 388,
    commentCount: 31,
    contentHtml: `
<p>A strict Content-Security-Policy is one of the few defences that still works after an attacker finds an injection. We went all the way: per-request nonces, no <code>unsafe-inline</code>, and <code>style-src-attr 'none'</code> so even a stray style attribute is refused.</p>
<h2>What broke</h2>
<p>Everything that used inline handlers. Every <code>onclick</code> attribute, every server-rendered style attribute. We replaced them with delegated <code>data-action</code> listeners and moved colours from inline styles to data attributes applied through the CSSOM, which CSP doesn’t block.</p>
<h2>The widget that fought back</h2>
<p>Cloudflare Turnstile propagates the page nonce into its own nested frames. With <code>strict-dynamic</code> that blocked its internal scripts. We dropped <code>strict-dynamic</code> and allowlisted <code>challenges.cloudflare.com</code> explicitly instead.</p>
<h3>Checklist</h3>
<ul><li>Nonce on every script and style tag, rotated per request</li><li>No inline event handlers anywhere</li><li>A report endpoint, rate-limited, so you can see violations in production</li></ul>`,
  },
  {
    slug: 'reaction-counts-that-dont-lie',
    title: 'Designing reaction counts that don’t lie',
    excerpt:
      'Denormalised counters are fast until they drift. A tour of how we keep six reaction types honest under concurrent writes.',
    category: 'Engineering',
    tags: ['postgres', 'counters', 'concurrency'],
    author: 'priya',
    ageMs: 2 * DAY + 4 * HOUR,
    views: 4120,
    reactionTotal: 251,
    commentCount: 22,
    contentHtml: `
<p>Counting reactions with <code>COUNT(*)</code> on every page view works until it doesn’t. So we denormalised: <code>posts.reaction_count</code> is maintained on write. That trades read cost for a new problem: drift.</p>
<h2>Where drift comes from</h2>
<p>Retries. A connection drops after the database committed, the driver retries, and the increment runs twice. Idempotent writes fix that: upsert the reaction row first, then recompute the counter from the source of truth inside the same transaction.</p>
<h2>Trust, but reconcile</h2>
<p>A nightly job recomputes every counter and logs any post whose stored value disagreed. If that log is ever non-empty, we have a bug to find, not a number to quietly overwrite.</p>`,
  },
  {
    slug: 'a-field-guide-to-clip-path',
    title: 'A field guide to clip-path',
    excerpt:
      'Tabs with perfect colour transitions, hold-to-delete, image reveals. The most underrated CSS property, in five patterns.',
    category: 'Tutorials',
    tags: ['css', 'animation'],
    author: 'maya',
    ageMs: 4 * DAY,
    views: 6950,
    reactionTotal: 540,
    commentCount: 39,
    contentHtml: `
<p><code>clip-path</code> isn’t just for shapes. <code>inset()</code> eats into an element from each side, and it animates without touching layout. That makes it one of the best tools for interface motion.</p>
<h2>Tabs that change colour perfectly</h2>
<p>Render the tab list twice. Style the copy as active and clip it so only the active tab shows. Animate the clip on change. The text colour transition is perfect because it isn’t a transition at all; it’s a reveal. The category tabs on the 3Z0 home page work exactly like this.</p>
<h2>Hold to delete</h2>
<p>A coloured overlay clipped to <code>inset(0 100% 0 0)</code>. On press, transition to <code>inset(0)</code> over 1.2s linear. On release, snap back in 200ms. Slow where the user decides, fast where the system responds. Try it on your own comments.</p>`,
  },
  {
    slug: 'two-hundred-dollar-homelab',
    title: 'A $200 homelab that actually earns its rack space',
    excerpt: 'Three used mini PCs, one managed switch, and a weekend. What I run, what I regret, and the power bill.',
    category: 'Hardware',
    tags: ['homelab', 'k3s', 'networking'],
    author: 'jonas',
    ageMs: 6 * DAY,
    views: 3880,
    reactionTotal: 302,
    commentCount: 57,
    contentHtml: `
<p>You don’t need a 42U rack. Three ex-office mini PCs with 16GB each run a k3s cluster that hosts this blog’s staging environment, a Postgres replica, and far too many dashboards.</p>
<h2>The bill of materials</h2>
<ul><li>3× used mini PC, 16GB RAM, 256GB NVMe: $150</li><li>8-port managed switch: $35</li><li>Short patch cables and a power strip: $15</li></ul>
<h2>What I regret</h2>
<p>Not labelling cables on day one. Future me spent an evening tracing a link light like it was a murder mystery.</p>`,
  },
  {
    slug: 'community-guidelines-v2',
    title: 'Community guidelines, version two',
    excerpt:
      'Shorter, clearer, and written for humans. What changed, why, and how moderation actually works behind the scenes.',
    category: 'Community',
    tags: ['guidelines', 'moderation'],
    author: 'sam',
    ageMs: 9 * DAY,
    views: 2210,
    reactionTotal: 144,
    commentCount: 18,
    contentHtml: `
<p>The old guidelines were 2,400 words. The new ones fit on one screen. Here’s the short version: be curious, be kind, credit your sources, and don’t make moderators’ evenings longer than they need to be.</p>
<h2>How moderation works</h2>
<p>Most of it is invisible. A filter holds a small number of comments for review; a human looks at every one. Warnings come before bans, and every staff action is logged and auditable.</p>`,
  },
  {
    slug: 'rate-limits-with-graceful-fallback',
    title: 'Rate limits that survive Redis going away',
    excerpt:
      'Shared limits need shared state. Here’s how our limiter degrades to memory for a few seconds instead of letting everyone through.',
    category: 'Engineering',
    tags: ['redis', 'rate-limiting', 'resilience'],
    author: 'priya',
    ageMs: 12 * DAY,
    views: 2980,
    reactionTotal: 176,
    commentCount: 14,
    contentHtml: `
<p>Every limiter wraps a Redis store with a per-process memory fallback. When Redis blips, counts go local for a moment: less accurate, never open.</p>
<h2>Fail closed, quietly</h2>
<p>The failure mode you want is “slightly stricter than intended,” not “unlimited.” And you want one log line summarising the degradation, not one per limiter per request.</p>`,
  },
  {
    slug: 'writing-for-sixty-five-characters',
    title: 'Writing for sixty-five characters',
    excerpt: 'Line length, rhythm, and why the best posts here read like a conversation. Notes from a year of editing.',
    category: 'Community',
    tags: ['writing', 'typography'],
    author: 'sam',
    ageMs: 15 * DAY,
    views: 3460,
    reactionTotal: 231,
    commentCount: 26,
    contentHtml: `
<p>Every post on 3Z0 is set at about 65 characters a line. That isn’t an aesthetic choice; it’s where reading stops feeling like work.</p>
<h2>Write the way you’d explain it</h2>
<p>The posts people finish are the ones that sound like a person. Short paragraphs. One idea each. The second sentence earns the third.</p>`,
  },
  {
    slug: 'an-admin-terminal-for-humans',
    title: 'An admin terminal for humans',
    excerpt: 'Slash commands for moderation, with per-command permissions. Why a text box beat another settings page.',
    category: 'Engineering',
    tags: ['admin', 'rbac', 'dx'],
    author: 'devon',
    ageMs: 21 * DAY,
    views: 1890,
    reactionTotal: 120,
    commentCount: 9,
    contentHtml: `
<p><code>/warn</code>, <code>/tempban</code>, <code>/hidecontent</code>. Staff live in the admin panel all day, and a command line turns a five-click task into one line.</p>
<h2>Permissions per command</h2>
<p>Every command checks its own permission before it runs. A moderator can warn; only an admin can change settings. The terminal is a faster door, not a bigger one.</p>`,
  },
];

export const POSTS: Post[] = SEEDS.map((s, i) => {
  const { author, ageMs, reactionTotal, ...rest } = s;
  return {
    ...rest,
    id: String(i + 1),
    author: USERS[author]!,
    publishedAt: ago(ageMs),
    readMinutes: readMinutesFromHtml(s.contentHtml) + 3,
    reactions: reactions(hashString(s.slug), reactionTotal),
    coverSeed: hashString(s.slug),
  };
});

const COMMENT_BODIES = [
  'This is the clearest explanation of this I’ve read. Bookmarking.',
  'Did you consider doing this server-side instead? Curious what the trade-off was.',
  'The part about failing closed is underrated. Most people get this backwards.',
  'Tried this on my own project last night and it just worked. Thank you.',
  'Small nit: the second code sample has a typo in the variable name.',
  'Would love a follow-up on how you tested this.',
  'I disagree a little, but the reasoning is solid and I learned something.',
  'Saving this for the next time someone asks me why we do it this way.',
];
const REPLY_BODIES = [
  'Good catch, fixed!',
  'We tried that first. It doubled the latency on cold starts.',
  'Same experience here.',
  'Agreed, this deserves its own post.',
];

export function mockComments(post: Post): Comment[] {
  const r = mulberry32(post.coverSeed ^ 0x5bd1e995);
  const people = Object.values(USERS).filter((u) => u.username !== post.author.username);
  const pick = <T,>(arr: T[]) => arr[Math.floor(r() * arr.length)]!;
  const out: Comment[] = [];
  const top = 3 + Math.floor(r() * 3);
  for (let i = 0; i < top; i++) {
    const id = `${post.id}-c${i}`;
    out.push({
      id,
      parentId: null,
      author: pick(people),
      body: pick(COMMENT_BODIES),
      createdAt: ago(Math.floor(r() * 20 + 1) * HOUR),
      score: Math.floor(r() * 40) - 3,
    });
    const replies = Math.floor(r() * 3);
    for (let j = 0; j < replies; j++) {
      out.push({
        id: `${id}-r${j}`,
        parentId: id,
        author: j === 0 && r() > 0.4 ? post.author : pick(people),
        body: pick(REPLY_BODIES),
        createdAt: ago(Math.floor(r() * 50 + 5) * 60_000),
        score: Math.floor(r() * 12),
      });
    }
  }
  return out;
}

export function mockNotifications(): Notification[] {
  return [
    { id: 'n1', kind: 'reaction', actor: USERS.maya!, text: 'reacted ❤️ to your comment', target: 'the-circuit-behind-the-logo', createdAt: ago(4 * 60_000), read: false },
    { id: 'n2', kind: 'follow', actor: USERS.jonas!, text: 'started following you', createdAt: ago(52 * 60_000), read: false },
    { id: 'n3', kind: 'comment', actor: USERS.devon!, text: 'replied: “We tried that first…”', target: 'csp-nonces-without-breaking-turnstile', createdAt: ago(3 * HOUR), read: false },
    { id: 'n4', kind: 'mention', actor: USERS.sam!, text: 'mentioned you in Community guidelines, version two', target: 'community-guidelines-v2', createdAt: ago(26 * HOUR), read: true },
    { id: 'n5', kind: 'reaction', actor: USERS.priya!, text: 'reacted 👍 to your comment', target: 'reaction-counts-that-dont-lie', createdAt: ago(3 * DAY), read: true },
  ];
}

export const CATEGORIES = ['All', 'Engineering', 'Design', 'Security', 'Tutorials', 'Hardware', 'Community'];
