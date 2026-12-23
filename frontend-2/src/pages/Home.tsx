/**
 * The landing page: one continuous descent.
 *
 *   Story      scenes 1–4, a sticky WebGL stage scrubbed by scroll
 *   Featured   the files whose nodes lit up at the end of the story
 *   Research   the method, pinned, with live instruments
 *   FileIndex  scene 5: every file, searchable
 *
 * Featured rises over the last of the stage (a gradient, not a cut), so the
 * hand-off from the structure to the files reads as one movement.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Post } from '../lib/types';
import { getHomeFeed } from '../lib/api-site';
import { useStore } from '../lib/store';
import { Link } from '../lib/router';
import { Story } from '../landing/Story';
import { Featured, TileFile } from '../landing/Featured';
import { Research } from '../landing/Research';
import { FileIndex } from '../landing/FileIndex';
import { SceneRail } from '../landing/SceneRail';
import { Handoff } from '../landing/Handoff';
import { ScrollTrigger } from '../landing/gsap';

/** Lead = the post flagged as featured (or the newest); then up to three more, from different desks where possible. */
function pickFiles(posts: Post[] | null): Post[] {
  if (!posts?.length) return [];
  const byDate = [...posts].sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt));
  const lead = posts.find((p) => p.featured) ?? byDate[0]!;
  const out = [lead];
  const desks = new Set([lead.category]);
  for (const p of byDate) {
    if (out.length === 4) break;
    if (p !== lead && !desks.has(p.category)) {
      out.push(p);
      desks.add(p.category);
    }
  }
  for (const p of byDate) {
    if (out.length === 4) break;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

interface FeedSectionProps {
  id: string;
  tag: string;
  title: string;
  posts: Post[];
  viewAll: string;
}

function FeedSection({ id, tag, title, posts, viewAll }: FeedSectionProps) {
  if (!posts.length) return null;
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="relative">
      <div className="mx-auto max-w-6xl px-5 sm:px-6">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">{tag}</p>
            <h2 id={`${id}-title`} className="display mt-4 text-[clamp(2.6rem,5vw,4.4rem)] leading-[1.02] text-ink">
              {title}
            </h2>
          </div>
          <Link
            to={viewAll}
            className="pressable inline-flex h-10 items-center rounded-md px-4 text-sm font-medium text-ink ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2 md:ml-auto"
          >
            View all
          </Link>
        </div>
        <ul className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {posts.slice(0, 6).map((p) => (
            <li key={p.slug}>
              <TileFile post={p} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Home({ posts }: { posts: Post[] | null }) {
  const files = useMemo(() => pickFiles(posts), [posts]);
  const arrived = useRef(false);
  const source = useStore((s) => s.source);
  const me = useStore((s) => s.me);
  const [feeds, setFeeds] = useState<{ featured: Post[]; trending: Post[]; recommended: Post[] } | null>(null);

  // Live-only home feeds. Demo mode keeps the locally picked files and never fetches.
  useEffect(() => {
    if (source !== 'live') {
      setFeeds(null);
      return;
    }
    let alive = true;
    const recommended = me ? getHomeFeed('recommended', 6) : Promise.resolve<Post[]>([]);
    void Promise.allSettled([getHomeFeed('featured', 6), getHomeFeed('trending', 6), recommended]).then(
      ([featured, trending, rec]) => {
        if (!alive) return;
        setFeeds({
          featured: featured.status === 'fulfilled' ? featured.value : [],
          trending: trending.status === 'fulfilled' ? trending.value : [],
          recommended: rec.status === 'fulfilled' ? rec.value : [],
        });
      },
    );
    return () => {
      alive = false;
    };
  }, [source, me?.username]);

  const live = source === 'live';
  const featuredFiles = live && feeds?.featured.length ? feeds.featured : files;

  // Content below the story changes height once posts arrive: re-measure the
  // triggers, and if the page was opened at a #section, go there now that the
  // layout above it is final.
  useEffect(() => {
    if (!posts) return;
    const t = window.setTimeout(() => {
      ScrollTrigger.refresh();
      const id = window.location.hash.slice(1);
      // Opened at a #section: jump there (a smooth scroll would race the re-measure).
      if (id && !arrived.current) {
        const go = () => document.getElementById(decodeURIComponent(id))?.scrollIntoView({ block: 'start' });
        go();
        document.fonts?.ready.then(() => window.setTimeout(go, 120));
      }
      arrived.current = true;
    }, 80);
    return () => window.clearTimeout(t);
  }, [posts, feeds]);

  return (
    <>
      <Story posts={posts} finds={files.slice(0, 3)} />
      <div className="handoff relative z-10 -mt-[30svh] pt-[30svh]">
        {live ? (
          <Featured files={featuredFiles} title="Featured" tag="04 / Featured" id="featured" viewAll="/blog" />
        ) : (
          <Featured files={files} />
        )}
        {live && feeds && feeds.trending.length > 0 && (
          <div className="mt-32">
            <FeedSection id="trending" tag="05 / Trending" title="Trending" posts={feeds.trending} viewAll="/blog?sort=most_views" />
          </div>
        )}
        {live && feeds && me && feeds.recommended.length > 0 && (
          <div className="mt-32">
            <FeedSection id="recommended" tag="05 / For you" title="Recommended for you" posts={feeds.recommended} viewAll="/blog" />
          </div>
        )}
        <div className="mt-32">
          <Research />
        </div>
        <div className="mt-32">
          <FileIndex posts={posts} limit={8} />
        </div>
      </div>
      <SceneRail />
      <Handoff files={files.slice(0, 3)} />
    </>
  );
}
