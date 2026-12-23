/**
 * Demo data, used when the 3Z0 server isn't reachable. The articles are
 * written to read like the real thing: security research, exploitation,
 * networking and engineering, so the layout is judged against real content.
 */
import type { Author, Comment, Notification, Post, ReactionCounts } from './types';
import { readMinutesFromHtml } from './format';
import { mulberry32, hashString } from './rng';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

export const USERS: Record<string, Author> = {
  ines: {
    username: 'ines',
    displayName: 'Inés Duarte',
    role: 'Vulnerability research',
    bio: 'Reverse engineering, memory safety, and patient crash triage. Writes things down so nobody has to rediscover them.',
    joinedAt: ago(480 * DAY),
    postsCount: 19,
    followers: 4410,
    following: 120,
  },
  devon: {
    username: 'devon',
    displayName: 'Devon Hale',
    role: 'Application security',
    bio: 'Breaking things on purpose so they don’t break by accident. Fuzzers, headers, and threat models.',
    joinedAt: ago(530 * DAY),
    postsCount: 17,
    followers: 2240,
    following: 98,
  },
  jonas: {
    username: 'jonas',
    displayName: 'Jonas Lind',
    role: 'Networks and hardware',
    bio: 'Packet captures, homelabs, and a rack that is definitely too loud for an apartment.',
    joinedAt: ago(220 * DAY),
    postsCount: 12,
    followers: 1377,
    following: 140,
  },
  priya: {
    username: 'priya',
    displayName: 'Priya Raman',
    role: 'Infrastructure',
    bio: 'Build systems, Postgres, queues, and the boring infrastructure that lets the fun stuff exist.',
    joinedAt: ago(300 * DAY),
    postsCount: 31,
    followers: 4012,
    following: 305,
  },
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
  sam: {
    username: 'sam',
    displayName: 'Sam Rivera',
    role: 'Editor',
    bio: 'Keeping 3Z0 accurate, curious and readable. Ask me about the disclosure policy.',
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
  bio: 'Exploring the 3Z0 index.',
  joinedAt: ago(30 * DAY),
  postsCount: 0,
  followers: 12,
  following: 4,
};

function reactions(seed: number, total: number): ReactionCounts {
  const r = mulberry32(seed);
  const w = [5, 3.2, 1.6, 1.1, 0.4, 0.25, 0.9].map((x) => x * (0.6 + r() * 0.8));
  const sum = w.reduce((a, b) => a + b, 0);
  const n = w.map((x) => Math.round((x / sum) * total));
  return { like: n[0]!, love: n[1]!, laugh: n[2]!, wow: n[3]!, sad: n[4]!, angry: n[5]!, fire: n[6]! };
}

type Seed = Omit<Post, 'id' | 'readMinutes' | 'reactions' | 'coverSeed' | 'author' | 'publishedAt'> & {
  author: string;
  ageMs: number;
  reactionTotal: number;
};

const SEEDS: Seed[] = [
  {
    slug: 'from-crash-to-primitive',
    title: 'From crash to primitive: triaging a use-after-free',
    excerpt:
      'A fuzzer hands you a crash. Before anyone says “exploitable”, there are three questions to answer: who freed it, who used it, and what you control in between.',
    category: 'Exploit Development',
    tags: ['memory-safety', 'asan', 'triage'],
    author: 'ines',
    ageMs: 5 * HOUR,
    views: 9120,
    reactionTotal: 684,
    commentCount: 52,
    featured: true,
    contentHtml: `
<p>Every exploit write-up starts with a crash, and most crashes go nowhere. Triage is the unglamorous part in between: turning “it segfaulted” into a precise statement about what the program got wrong, and what an attacker could do with it.</p>
<h2>Start with the crash, not the exploit</h2>
<p>Rebuild the target with AddressSanitizer and replay the input. For a use-after-free, ASan prints three stacks, and each one answers a different question.</p>
<pre><code>ERROR: AddressSanitizer: heap-use-after-free
READ of size 8 at 0x6020000000f0
    #0 session_touch      src/session.c:212
freed by thread T0 here:
    #0 free
    #1 session_close      src/session.c:148
previously allocated by thread T0 here:
    #0 malloc
    #1 session_open       src/session.c:61</code></pre>
<p>The <strong>use</strong> tells you where the dangling pointer is read. The <strong>free</strong> tells you which path released it early. The <strong>allocation</strong> tells you the object’s size, which decides what can later be placed in the same slot.</p>
<h2>Who freed it, who used it</h2>
<p>Here, closing a session freed the object while a timer callback still held a pointer to it. The bug is not in either function alone; it is in the missing ownership rule between them. Write that rule down in one sentence before you go further. If you cannot, you don’t understand the bug yet.</p>
<h2>What a primitive actually is</h2>
<p>A primitive is a capability you can describe without mentioning the bug: “read 8 bytes from an address I choose”, “call a function pointer I control”. Between the free and the stale read there is a window. If something attacker-influenced of the same size is allocated in that window, the stale read returns attacker data.</p>
<blockquote>Exploitability is a claim about the window, not the crash. Measure the window.</blockquote>
<h2>Writing it up</h2>
<p>A good report gives the vendor the three stacks, the ownership rule that was broken, a minimal reproducer, and the narrowest honest description of impact. Overclaiming costs you credibility you will want next time.</p>`,
  },
  {
    slug: 'fuzzing-a-json-parser',
    title: 'Fuzzing a JSON parser until it talks',
    excerpt:
      'A forty-line harness, a seed corpus, and a weekend of CPU time. What coverage-guided fuzzing found in a parser everyone assumed was boring.',
    category: 'Vulnerability Research',
    tags: ['fuzzing', 'libfuzzer', 'parsers'],
    author: 'devon',
    ageMs: 30 * HOUR,
    views: 6240,
    reactionTotal: 455,
    commentCount: 37,
    contentHtml: `
<p>Parsers sit at the edge of almost every system, and they take input from strangers. That makes them the first thing worth fuzzing, even the ones that look finished.</p>
<h2>The harness</h2>
<p>A coverage-guided fuzzer needs one function: take some bytes, feed them to the code under test, return. Everything else is the fuzzer’s job.</p>
<pre><code>int LLVMFuzzerTestOneInput(const uint8_t *data, size_t size) {
  json_doc *doc = json_parse((const char *)data, size);
  if (doc) json_free(doc);
  return 0;
}</code></pre>
<p>Build it with sanitizers on, so silent memory errors become loud ones.</p>
<h2>Seeds and coverage</h2>
<p>Start from a handful of real documents, plus a few deliberately strange ones: deep nesting, huge numbers, invalid UTF-8. The fuzzer mutates them and keeps any input that reaches new code. Within an hour coverage flattened, except in the number parser, which kept finding new paths.</p>
<h2>What it found</h2>
<p>Exponents with hundreds of digits made a length calculation wrap around, and the parser then copied into a buffer sized from the wrapped value. Minimised, the crashing input was nine bytes long.</p>
<h3>What to take away</h3>
<ul><li>Fuzz the boring code. It has had the least attention.</li><li>Keep the corpus in the repository and run it in CI, so regressions surface immediately.</li><li>Minimise every crash before you report it.</li></ul>`,
  },
  {
    slug: 'tls-handshake-byte-by-byte',
    title: 'Reading a TLS 1.3 handshake byte by byte',
    excerpt:
      'Open a packet capture and follow one connection. What is encrypted, what is not, and what an observer on the path still learns.',
    category: 'Networking',
    tags: ['tls', 'wireshark', 'protocols'],
    author: 'jonas',
    ageMs: 2 * DAY + 3 * HOUR,
    views: 5480,
    reactionTotal: 392,
    commentCount: 28,
    contentHtml: `
<p>“It’s encrypted” is true and incomplete. A TLS 1.3 connection still says a fair amount in the clear before the encryption starts. The quickest way to learn exactly what is to read one.</p>
<h2>The ClientHello</h2>
<p>The client speaks first. Its ClientHello lists the cipher suites it supports, a <code>supported_versions</code> extension announcing TLS 1.3, and a <code>key_share</code> with its half of the key exchange. Unless Encrypted Client Hello is in use, it also carries the server name in plain text.</p>
<h2>One round trip</h2>
<p>The server answers with a ServerHello containing its own key share. From that moment both sides can derive handshake keys, so everything after it is encrypted: the server’s extensions, its certificate, the signature proving it holds the private key, and the Finished message.</p>
<pre><code>ClientHello        →   versions, ciphers, key_share, SNI
                   ←   ServerHello (key_share)
                   ←   {EncryptedExtensions, Certificate,
                        CertificateVerify, Finished}
{Finished}         →
[application data] ↔</code></pre>
<h2>What an observer still sees</h2>
<p>Without ECH: the server name, the timing and size of every record, and the IP addresses. That is often enough to know which site you visited, if not what you did there. Encryption protects content; it does not make traffic invisible.</p>`,
  },
  {
    slug: 'threat-modeling-in-an-afternoon',
    title: 'Threat modeling a small web app in an afternoon',
    excerpt:
      'No forty-page template. A whiteboard, one data-flow diagram, and six questions you ask at every trust boundary.',
    category: 'Cybersecurity',
    tags: ['threat-modeling', 'stride', 'appsec'],
    author: 'devon',
    ageMs: 3 * DAY + 6 * HOUR,
    views: 4870,
    reactionTotal: 341,
    commentCount: 25,
    contentHtml: `
<p>Threat modeling has a reputation for ceremony. It doesn’t need it. For a small application, two people and an afternoon find most of what matters.</p>
<h2>Draw the data, not the architecture</h2>
<p>Sketch where data enters, where it is stored, and where it leaves. Browsers, the API, the database, the email provider. Then draw a dashed line wherever the level of trust changes: between the browser and the API, between the API and anything run by someone else.</p>
<h2>Six questions at every boundary</h2>
<p>STRIDE gives you a checklist for each dashed line. Can someone pretend to be someone else? Change data in transit or at rest? Deny having done something? Read what they shouldn’t? Stop the service from working? Do more than they are allowed to?</p>
<blockquote>The output is not a document. It is a short list of things to fix, each with an owner.</blockquote>
<h2>Keep it alive</h2>
<p>Redraw the diagram whenever a new boundary appears: a new third-party integration, a webhook, a background worker with broader permissions. Fifteen minutes each time is cheaper than one incident.</p>`,
  },
  {
    slug: 'reproducible-builds',
    title: 'Reproducible builds, or: why our hashes finally match',
    excerpt:
      'Two machines, the same commit, different binaries. Timestamps, file ordering, locale and build paths, and how we removed each one.',
    category: 'Software Engineering',
    tags: ['supply-chain', 'builds', 'ci'],
    author: 'priya',
    ageMs: 4 * DAY + 2 * HOUR,
    views: 3960,
    reactionTotal: 288,
    commentCount: 21,
    contentHtml: `
<p>If you can’t rebuild a release and get the same bytes, you can’t prove the binary came from the source you published. That is the whole case for reproducible builds, and it is a supply-chain argument more than a tidiness one.</p>
<h2>Where the differences came from</h2>
<p>We built the same commit on two machines and compared archives file by file. Nearly every difference fell into four groups.</p>
<ul><li><strong>Timestamps</strong> embedded in archives and generated files</li><li><strong>File ordering</strong> that followed the filesystem instead of a sort</li><li><strong>Locale and timezone</strong> leaking into generated text</li><li><strong>Absolute build paths</strong> baked into debug information</li></ul>
<h2>Removing them</h2>
<p>We set <code>SOURCE_DATE_EPOCH</code> from the commit time, sorted every archive input, pinned the locale and timezone in CI, and mapped build paths to a fixed prefix. The last difference was a code generator that iterated over a hash map.</p>
<pre><code>export SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
export TZ=UTC LC_ALL=C</code></pre>
<h2>Proving it</h2>
<p>CI now builds every release twice, on different runners, and fails if the hashes differ. Anyone can repeat the check from the source tarball.</p>`,
  },
  {
    slug: 'the-circuit-behind-the-logo',
    title: 'The circuit behind the logo',
    excerpt:
      'Our mark is a trace diagram: one bus, three signals, five nodes. Here is how that shape became the visual language of 3Z0.',
    category: 'Technology',
    tags: ['brand', 'motion', 'webgl'],
    author: 'maya',
    ageMs: 5 * DAY + 8 * HOUR,
    views: 7210,
    reactionTotal: 512,
    commentCount: 40,
    contentHtml: `
<p>Look closely at the 3Z0 mark and you’ll see it isn’t a letter at all. It’s a <strong>trace diagram</strong>: a bus running down the left, three signals branching right, and five nodes where those signals land.</p>
<h2>One bus, three signals</h2>
<p>When we redesigned, the brief was “make it feel alive without making it loud.” The logo already had the idea. Every page is a board; every article is a signal travelling across it. The layered structure on the home page is the same grammar in three dimensions: traces at 0° and 45°, each ending in a ring.</p>
<blockquote>One saturated colour, and it has to mean something. Ours means “signal.”</blockquote>
<h2>Why the layers</h2>
<p>A system is never one surface. Underneath the interface sit the application, the network, memory and the kernel. Stacking the boards made that literal, and gave the scroll somewhere to go: down.</p>
<h2>Keeping it fast</h2>
<p>Every trace is one line, and the light travelling along it is computed on the GPU from the distance along the line, so nothing is re-uploaded per frame. With reduced motion turned on, the structure is drawn once and stays still.</p>`,
  },
  {
    slug: 'csp-nonces-without-breaking-turnstile',
    title: 'Shipping CSP nonces without breaking Turnstile',
    excerpt:
      'We locked style-src-attr and script-src-attr to none. Here is what broke, what we rewrote, and the one third-party widget that fought back.',
    category: 'Cybersecurity',
    tags: ['csp', 'headers', 'turnstile'],
    author: 'devon',
    ageMs: 7 * DAY,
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
    slug: 'what-upnp-tells-strangers',
    title: 'What your router’s UPnP service tells strangers',
    excerpt:
      'UPnP was built for the trusted side of the network. On a surprising number of routers it also answers on the other side.',
    category: 'Networking',
    tags: ['upnp', 'ssdp', 'home-networks'],
    author: 'jonas',
    ageMs: 9 * DAY,
    views: 4310,
    reactionTotal: 296,
    commentCount: 33,
    contentHtml: `
<p>Universal Plug and Play lets a device on your network ask the router to open a port for it. Game consoles and video-call apps rely on it. The design assumes everyone asking is on the local network.</p>
<h2>Discovery</h2>
<p>Devices find each other with SSDP: a multicast search on UDP port 1900, answered with a pointer to an XML description of the device and the services it offers. On the LAN that is convenient. Answered from the internet, it is an inventory.</p>
<h2>When the wrong side answers</h2>
<p>Some routers bind SSDP or the control interface to the WAN as well. At best that leaks the model and firmware version. At worst, the port-mapping service accepts requests from outside, which lets a stranger open holes in your firewall for you. Exposed SSDP is also a well-known amplifier for reflection attacks.</p>
<h2>What to check</h2>
<ul><li>Scan your public address for UDP 1900 from outside your network</li><li>Update the router’s firmware, or disable UPnP if nothing needs it</li><li>Review the current port mappings: you may find forwards nobody remembers creating</li></ul>`,
  },
  {
    slug: 'integer-overflows-in-size-calculations',
    title: 'Integer overflows hide in size calculations',
    excerpt:
      'count × size looks harmless until it wraps. How small allocations become large overflows, and the two-line fix most codebases still skip.',
    category: 'Vulnerability Research',
    tags: ['c', 'integer-overflow', 'allocation'],
    author: 'ines',
    ageMs: 12 * DAY,
    views: 3720,
    reactionTotal: 264,
    commentCount: 19,
    contentHtml: `
<p>Some of the most reliable memory-corruption bugs don’t start with a bad copy. They start with arithmetic that silently wraps around, a few lines earlier.</p>
<h2>The pattern</h2>
<pre><code>uint32_t n = read_u32(input);          // attacker controlled
item *items = malloc(n * sizeof(item)); // may wrap to a small size
for (uint32_t i = 0; i &lt; n; i++)
    items[i] = parse_item(input);       // writes past the end</code></pre>
<p>On a 32-bit size calculation, a large enough <code>n</code> makes the product wrap. The allocation succeeds, but it is tiny, and the loop then writes <code>n</code> items into it.</p>
<h2>Why it survives review</h2>
<p>Each line is reasonable on its own. The bug lives in the relationship between them: the size used to allocate is not the size used to write. Reviewers read lines, not relationships.</p>
<h2>The fix</h2>
<p>Check the multiplication before you use it, or use an allocator that checks it for you.</p>
<pre><code>size_t bytes;
if (__builtin_mul_overflow(n, sizeof(item), &amp;bytes)) return ERR_TOO_BIG;
item *items = malloc(bytes);</code></pre>
<p><code>calloc(n, sizeof(item))</code> performs the same check internally on modern C libraries.</p>`,
  },
  {
    slug: 'rate-limits-with-graceful-fallback',
    title: 'Rate limits that survive Redis going away',
    excerpt:
      'Shared limits need shared state. How our limiter degrades to memory for a few seconds instead of letting everyone through.',
    category: 'Software Engineering',
    tags: ['redis', 'rate-limiting', 'resilience'],
    author: 'priya',
    ageMs: 15 * DAY,
    views: 2980,
    reactionTotal: 176,
    commentCount: 14,
    contentHtml: `
<p>Every limiter wraps a Redis store with a per-process memory fallback. When Redis blips, counts go local for a moment: less accurate, never open.</p>
<h2>Fail closed, quietly</h2>
<p>The failure mode you want is “slightly stricter than intended,” not “unlimited.” And you want one log line summarising the degradation, not one per limiter per request.</p>
<h2>Coming back</h2>
<p>When Redis returns, the limiter switches back on the next request. Local counts are discarded rather than merged: for a window measured in seconds, merging buys accuracy nobody needs and costs complexity everybody pays for.</p>`,
  },
  {
    slug: 'rop-without-the-mystique',
    title: 'Return-oriented programming without the mystique',
    excerpt:
      'When the stack can’t execute, you borrow code that already can. Gadgets, chains, and the mitigations that made it harder.',
    category: 'Exploit Development',
    tags: ['rop', 'mitigations', 'x86-64'],
    author: 'ines',
    ageMs: 19 * DAY,
    views: 4050,
    reactionTotal: 301,
    commentCount: 24,
    contentHtml: `
<p>Once operating systems marked the stack non-executable, injecting your own code stopped working. Return-oriented programming is what came next: instead of bringing code, reuse instructions the program already contains.</p>
<h2>Gadgets</h2>
<p>A gadget is a short instruction sequence that ends in <code>ret</code>. Because <code>ret</code> pops the next address off the stack and jumps to it, a stack full of gadget addresses becomes a program: each gadget does one small thing, then hands control to the next.</p>
<pre><code>0x401a3c:  pop rdi ; ret
0x401b10:  pop rsi ; ret
0x4024f8:  mov qword [rdi], rsi ; ret</code></pre>
<h2>Why it got harder</h2>
<p>Address space layout randomisation moves the code around, so gadget addresses must be leaked first. Control-flow integrity restricts where indirect jumps may land. Hardware shadow stacks keep a protected copy of return addresses and stop a <code>ret</code> to anywhere else.</p>
<h2>Why it still matters</h2>
<p>Mitigations raise the cost; they don’t remove the bug. Understanding ROP is how you judge whether a memory-safety issue is a crash or a compromise, and how much the mitigations in a given build actually buy.</p>`,
  },
  // Older files, so the archive's date ranges and paging have something to work with.
  {
    slug: 'rolling-out-passkeys',
    title: 'Rolling out passkeys on a small site',
    excerpt:
      'Passkeys remove the password, and with it the phishing page. What it took to offer them alongside passwords without locking anyone out.',
    category: 'Cybersecurity',
    tags: ['passkeys', 'webauthn', 'auth'],
    author: 'devon',
    ageMs: 34 * DAY,
    views: 3410,
    reactionTotal: 248,
    commentCount: 22,
    contentHtml: `
<p>A passkey is a key pair. The private half stays on the person’s device or in their password manager; the site stores only the public half and a credential ID. Signing in means signing a challenge with the private key, so there is no shared secret for the site to leak or for a fake page to collect.</p>
<h2>Why phishing stops working</h2>
<p>The browser binds every passkey to the site that created it. A look-alike domain can copy the sign-in page pixel for pixel, but the browser will not offer it the credential, because the origin doesn’t match. The person signing in doesn’t have to notice anything.</p>
<h2>How we rolled it out</h2>
<ul><li>Passwords stayed. A passkey is offered after a normal sign-in, as an upgrade, never as a wall.</li><li>Every passkey gets a name and a last-used date in account settings, so people can see and remove old ones.</li><li>Recovery still goes through verified email. A passkey that a weak recovery path can bypass is only as strong as that path.</li></ul>
<h2>What surprised us</h2>
<p>Most support questions were about devices, not security: “I made it on my phone, why doesn’t my laptop have it?” Synced passkeys answer that for most people. For everyone else, the fix is letting them register more than one.</p>`,
  },
  {
    slug: 'dns-over-https-from-the-network',
    title: 'DNS over HTTPS, seen from the network',
    excerpt:
      'Moving DNS into HTTPS hides lookups from everyone on the path, including the network that used to filter them. What changes, and what doesn’t.',
    category: 'Networking',
    tags: ['dns', 'doh', 'privacy'],
    author: 'jonas',
    ageMs: 47 * DAY,
    views: 3880,
    reactionTotal: 231,
    commentCount: 29,
    contentHtml: `
<p>Classic DNS travels in plain text on UDP port 53. Anyone on the path can read which names you look up, and plenty of networks rely on that: for filtering, for monitoring, or for answering with their own records.</p>
<h2>What DoH changes</h2>
<p>DNS over HTTPS sends the same queries inside ordinary HTTPS, to a resolver the client chooses. On the wire it looks like any other connection to port 443. The network can no longer read or rewrite the lookups, and DNS-based filtering stops seeing them.</p>
<h2>What it doesn’t hide</h2>
<p>The connection that follows the lookup still reveals the destination IP address and, unless Encrypted Client Hello is in use, the server name in the TLS handshake. DoH moves trust from the local network to the resolver. It doesn’t remove the need for it.</p>
<h2>If your network needs filtering</h2>
<ul><li>Firefox checks the canary domain <code>use-application-dns.net</code>. If your resolver answers it with NXDOMAIN, Firefox leaves DoH off by default.</li><li>On managed machines, set the browser’s DoH policy directly instead of relying on the canary.</li><li>At home, run a resolver that speaks DoH itself, so clients get encryption without leaving your filter.</li></ul>`,
  },
  {
    slug: 'moving-from-mysql-to-postgres',
    title: 'Moving a live site from MySQL to Postgres',
    excerpt:
      'Two drivers behind one query layer, a test suite run against both, and the dozen small dialect differences that decide whether it works.',
    category: 'Software Engineering',
    tags: ['postgres', 'mysql', 'migrations'],
    author: 'priya',
    ageMs: 68 * DAY,
    views: 4620,
    reactionTotal: 312,
    commentCount: 41,
    contentHtml: `
<p>We didn’t rewrite the data layer. We put both databases behind the same query function, ran the whole test suite against each, and fixed every difference that showed up. Most of them were small. All of them mattered.</p>
<h2>The differences that bit</h2>
<ul><li><strong>Placeholders.</strong> MySQL uses <code>?</code>; Postgres uses <code>$1</code>, <code>$2</code>. A small shim rewrites them, skipping question marks inside string literals.</li><li><strong>Case.</strong> MySQL’s default collation compares case-insensitively, so <code>LIKE</code> matched “Admin” and “admin”. Postgres doesn’t: those queries became <code>ILIKE</code>, or compare <code>LOWER()</code> on both sides.</li><li><strong>Upserts.</strong> <code>ON DUPLICATE KEY UPDATE</code> becomes <code>ON CONFLICT … DO UPDATE</code>, which has to name the columns of the unique constraint it relies on.</li><li><strong>Grouping.</strong> Postgres refuses a <code>GROUP BY</code> that selects columns it neither groups nor aggregates. Every one of those queries had been relying on MySQL picking a value for it.</li><li><strong>Dates.</strong> <code>DATE_SUB(NOW(), INTERVAL 7 DAY)</code> becomes <code>NOW() - INTERVAL '7 days'</code>.</li></ul>
<h2>Cutting over</h2>
<p>Copy the data, compare row counts and checksums per table, switch reads, watch for a day, then switch writes. Keep the old database read-only for a week. Nobody needed it, which is exactly why it was worth keeping.</p>`,
  },
  {
    slug: 'coordinated-disclosure-start-to-finish',
    title: 'Coordinated disclosure, start to finish',
    excerpt:
      'From the first email to the published advisory: how a report moves, who decides the dates, and what to do when the vendor goes quiet.',
    category: 'Cybersecurity',
    tags: ['disclosure', 'cve', 'process'],
    author: 'sam',
    ageMs: 96 * DAY,
    views: 2760,
    reactionTotal: 205,
    commentCount: 18,
    contentHtml: `
<p>Finding a vulnerability is half the work. The other half is getting it fixed without putting anyone at risk on the way, and that is mostly communication.</p>
<h2>Find the right door</h2>
<p>Look for a <code>security.txt</code> file at <code>/.well-known/security.txt</code> (RFC 9116), a security page, or a bug bounty programme. Send the report there, not to a support queue or a public issue tracker.</p>
<h2>Write a report someone can act on</h2>
<p>Affected versions, a minimal reproduction, the impact stated honestly, and the date you found it. If you propose a disclosure date, say so in the first message; 90 days is a common default.</p>
<h2>While it’s being fixed</h2>
<p>Expect an acknowledgement within days. The CVE ID comes from the vendor if it is a CVE Numbering Authority, or from another CNA if it isn’t. If the vendor goes quiet, a national CERT can help coordinate.</p>
<h2>Publishing</h2>
<p>Publish together with the fix and the vendor’s advisory, and credit everyone involved. The write-up that follows is where 3Z0 comes in.</p>`,
  },
  {
    slug: 'reading-a-patch-to-find-the-bug',
    title: 'Reading a patch to find the bug it fixed',
    excerpt:
      'A security update tells you exactly where to look. Diffing the code before and after is the fastest way to understand a vulnerability, and to judge how urgent the update is.',
    category: 'Vulnerability Research',
    tags: ['patch-diffing', 'reversing', 'n-day'],
    author: 'ines',
    ageMs: 140 * DAY,
    views: 5150,
    reactionTotal: 377,
    commentCount: 34,
    contentHtml: `
<p>When a vendor ships a security fix, the advisory says little. The patch says everything. Comparing the code before and after the update shows which check was missing, and from there, what the bug was.</p>
<h2>Source or binary</h2>
<p>For open source, it is a <code>git diff</code> between two release tags. For a closed binary, tools like BinDiff or Diaphora match functions between the two builds and rank them by how much they changed.</p>
<h2>What fixes look like</h2>
<ul><li>A new bounds check before a copy.</li><li>A size computed in a wider integer type, or checked for overflow.</li><li>A reference taken earlier, or released later.</li><li>An early return on an error path that used to fall through.</li></ul>
<p>Most security patches are small. The function that changed by three lines is usually more interesting than the one rewritten for unrelated reasons.</p>
<h2>Why defenders should care</h2>
<p>A vulnerability that is easy to recover from its patch will be exploited soon after the update is public. Knowing that, you can patch in days instead of waiting for the next maintenance window.</p>`,
  },
  {
    slug: 'what-a-60-fps-budget-buys',
    title: 'What a 60 fps scroll budget actually buys',
    excerpt:
      'Sixteen milliseconds sounds generous until the browser takes its share. Where the time goes in a frame, and how to stay out of the way.',
    category: 'Technology',
    tags: ['performance', 'rendering', 'motion'],
    author: 'maya',
    ageMs: 205 * DAY,
    views: 6020,
    reactionTotal: 418,
    commentCount: 26,
    contentHtml: `
<p>At 60 Hz the browser has 16.7 milliseconds per frame. Not all of it is yours: style, layout, paint and compositing come out of the same budget. On a 120 Hz display the whole frame is 8.3 ms.</p>
<h2>Stay on the compositor</h2>
<p>Changing <code>transform</code> or <code>opacity</code> on an element with its own layer can skip layout and paint entirely. Animating <code>top</code>, <code>width</code> or <code>box-shadow</code> can’t. The same motion costs a fraction of the time when it is expressed as a transform.</p>
<h2>Read, then write</h2>
<p>Reading a layout value such as <code>getBoundingClientRect()</code> after changing a style forces the browser to recalculate layout on the spot. Do all of a frame’s reads first, then all of its writes, and do both inside <code>requestAnimationFrame</code>.</p>
<h2>Measure on the slow machine</h2>
<p>A fast laptop hides everything. Record a trace in the Performance panel with CPU throttling on, and look for long frames, not the average frame rate.</p>`,
  },
  {
    slug: 'shaping-the-heap',
    title: 'Shaping the heap: why a use-after-free becomes reliable',
    excerpt:
      'Allocators are predictable on purpose. How freed memory gets reused, why that makes exploitation repeatable, and what modern glibc does about it.',
    category: 'Exploit Development',
    tags: ['heap', 'glibc', 'mitigations'],
    author: 'ines',
    ageMs: 290 * DAY,
    views: 4480,
    reactionTotal: 340,
    commentCount: 29,
    contentHtml: `
<p>A use-after-free is only useful if the freed memory comes back holding something else. Allocators make that likely, because reusing recently freed memory is good for performance.</p>
<h2>How glibc reuses memory</h2>
<p>Since glibc 2.26, each thread keeps a small cache of freed chunks per size class, the tcache. It is last in, first out: free a 64-byte chunk, ask for 64 bytes again, and you will very likely get the same address back.</p>
<h2>Grooming</h2>
<p>Heap shaping means making a sequence of allocations and frees so the layout is predictable before the bug fires: fill the holes with objects of the victim’s size, trigger the free, then allocate data you control so it lands in the freed slot.</p>
<h2>What mitigations changed</h2>
<p>glibc 2.32 added safe-linking. The pointers that link free chunks together are XORed with the shifted address they are stored at, so overwriting one with a plain value no longer yields a usable pointer. Reuse still happens; corrupting the allocator’s own bookkeeping got much harder.</p>
<h2>Measuring reliability</h2>
<p>Run the trigger hundreds of times and count. Something that works one time in three is a demonstration, not a finding anyone can rely on.</p>`,
  },
  {
    slug: 'a-homelab-vlan-plan',
    title: 'A homelab VLAN plan that survived three moves',
    excerpt:
      'Trusted, IoT, guest, lab and management, each on its own subnet with a firewall in between, and a numbering scheme that is still readable years later.',
    category: 'Networking',
    tags: ['vlans', 'homelab', 'segmentation'],
    author: 'jonas',
    ageMs: 410 * DAY,
    views: 3150,
    reactionTotal: 226,
    commentCount: 37,
    contentHtml: `
<p>Every move meant new rooms and new cabling, and the same network. That only worked because the plan lived in a table, not in my head.</p>
<h2>Five networks</h2>
<ul><li><strong>Trusted</strong>: laptops and phones.</li><li><strong>IoT</strong>: anything with firmware I can’t read.</li><li><strong>Guest</strong>: internet only.</li><li><strong>Lab</strong>: whatever I’m breaking this month.</li><li><strong>Management</strong>: the switch, access point and firewall admin interfaces, reachable from nowhere else.</li></ul>
<h2>Numbering</h2>
<p>The VLAN ID is the third octet: VLAN 20 is 10.0.20.0/24, VLAN 30 is 10.0.30.0/24. Years later, an address still tells you which network it is on without looking anything up.</p>
<h2>Rules between them</h2>
<p>Deny by default between networks, then add exceptions: trusted may reach IoT, IoT may not open connections to trusted. Casting and printing need mDNS across that boundary, so an mDNS reflector forwards discovery between those two networks and nothing else.</p>`,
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
  'Did you consider a different approach here? Curious what the trade-off was.',
  'The part about writing the ownership rule down first is underrated.',
  'Reproduced this on my own setup last night. Thank you for the minimal steps.',
  'Small nit: the second code sample has a typo in the variable name.',
  'Would love a follow-up on how you tested this.',
  'I disagree a little on impact, but the reasoning is solid and I learned something.',
  'Saving this for the next time someone asks me why we do it this way.',
];
const REPLY_BODIES = [
  'Good catch, fixed!',
  'We tried that first. It doubled the latency on cold starts.',
  'Same experience here.',
  'Agreed, this deserves its own write-up.',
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
    { id: 'n1', kind: 'reaction', actor: USERS.ines!, text: 'reacted ❤️ to your comment', target: 'from-crash-to-primitive', createdAt: ago(4 * 60_000), read: false },
    { id: 'n2', kind: 'follow', actor: USERS.jonas!, text: 'started following you', createdAt: ago(52 * 60_000), read: false },
    { id: 'n3', kind: 'comment', actor: USERS.devon!, text: 'replied: “We tried that first…”', target: 'fuzzing-a-json-parser', createdAt: ago(3 * HOUR), read: false },
    { id: 'n4', kind: 'mention', actor: USERS.sam!, text: 'mentioned you in Threat modeling a small web app', target: 'threat-modeling-in-an-afternoon', createdAt: ago(26 * HOUR), read: true },
    { id: 'n5', kind: 'reaction', actor: USERS.priya!, text: 'reacted 👍 to your comment', target: 'reproducible-builds', createdAt: ago(3 * DAY), read: true },
  ];
}

/** The six desks of the publication, in the order the index lists them. */
export const CATEGORIES = [
  'All',
  'Cybersecurity',
  'Vulnerability Research',
  'Exploit Development',
  'Technology',
  'Software Engineering',
  'Networking',
];
