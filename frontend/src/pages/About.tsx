/**
 * /about — our story and the team, from the original About page, in the
 * new design. The layers panel explains how the site files its articles.
 */
import { ArrowUpRight } from 'lucide-react';
import { LAYERS } from '../lib/files';
import { Link, paths } from '../lib/router';
import { PUBLIC_GITHUB_URL, SITE_NAME } from '../lib/site';
import { LogoMark } from '../components/Art';
import { Avatar, Eyebrow } from '../ui/kit';

const TEAM = [
  { name: 'Charlie', role: 'Lead developer and founder' },
  { name: 'Moustafa (Steve)', role: 'Developer' },
];

const linkClass = 'text-ink underline decoration-brand-bright/60 underline-offset-4 transition-colors hover:decoration-brand-bright';

export function About() {
  return (
    <div className="mx-auto max-w-6xl px-5 pb-24 pt-10 sm:px-6 sm:pt-16">
      <header className="max-w-3xl">
        <Eyebrow>About {SITE_NAME}</Eyebrow>
        <h1 className="display mt-4 text-[clamp(2.8rem,6vw,5.4rem)] leading-[1] text-ink">Get to know our story and mission.</h1>
      </header>

      <div className="mt-16 grid gap-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-20">
        <section aria-labelledby="story-title">
          <h2 id="story-title" className="display text-[clamp(2.2rem,4vw,3.2rem)] leading-[1.04] text-ink">
            Our story
          </h2>
          <div className="prose mt-8 max-w-[62ch]">
            <p>
              This project was started by Charlie as a way to share their knowledge and experiences with the world. Steve quickly joined and
              helped with the development and design. It started out as just a place to post our tech-related projects, but it has turned into
              so much more.
            </p>
            <p>
              We are a group of friends who are passionate about technology and innovation. We hope that you enjoy the blog as much as we enjoy
              creating and updating it.
            </p>
            <p>
              In fact, this project helped create our company and brand,{' '}
              <a href="https://z0group.com" target="_blank" rel="noopener noreferrer">
                Z0 Group
              </a>
              .
            </p>
          </div>
        </section>

        <aside aria-labelledby="layers-title" className="lg:pt-3">
          <div className="rounded-md bg-surface/60 p-6 ring-1 ring-line">
            <div className="flex items-center gap-3">
              <LogoMark className="size-8 text-brand-bright" />
              <h2 id="layers-title" className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">
                How articles are filed
              </h2>
            </div>
            <p className="mt-4 text-[14px] leading-relaxed text-ink-2">
              Every article is filed under the layer of the stack it reaches, from the surface people touch down to the kernel.
            </p>
            <ol className="mt-6 space-y-4">
              {LAYERS.map((l, i) => (
                <li key={l.key} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3">
                  <span className="font-mono text-[12px] text-signal">L{i}</span>
                  <span>
                    <span className="block font-mono text-[12px] uppercase tracking-[0.14em] text-ink">{l.name}</span>
                    <span className="mt-0.5 block text-[14px] leading-snug text-ink-2">{l.blurb}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </aside>
      </div>

      <section aria-labelledby="team-title" className="mt-24">
        <h2 id="team-title" className="display text-[clamp(2.2rem,4vw,3.4rem)] leading-[1.04] text-ink">
          The team
        </h2>
        <ul className="mt-10 grid gap-px overflow-hidden rounded-md bg-line ring-1 ring-line sm:grid-cols-2">
          {TEAM.map((m) => (
            <li key={m.name} className="flex items-center gap-5 bg-bg p-6 sm:p-8">
              <Avatar name={m.name} size={64} />
              <div className="min-w-0">
                <h3 className="text-[19px] font-medium text-ink">{m.name}</h3>
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">{m.role}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="involved-title" className="mt-24 rounded-md bg-surface/60 p-6 ring-1 ring-line sm:p-10">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div>
            <Eyebrow>Get involved</Eyebrow>
            <h2 id="involved-title" className="display mt-3 text-[clamp(2rem,3.4vw,2.8rem)] leading-[1.05] text-ink">
              Write for {SITE_NAME}, or just say hello.
            </h2>
            <p className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-ink-2">
              Questions, feedback and contributor applications all come through the contact form. Security reports have{' '}
              <Link to={paths.document('security')} className={linkClass}>
                their own policy
              </Link>
              . Source is on{' '}
              <a href={PUBLIC_GITHUB_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
                GitHub
              </a>
              .
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Link
              to={`${paths.contact()}?category=contributor`}
              className="pressable inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[15px] font-medium text-bg transition-colors hover:bg-white"
            >
              Apply to contribute
            </Link>
            <Link
              to={paths.contact()}
              className="pressable inline-flex h-11 items-center gap-1.5 rounded-full px-5 text-[15px] font-medium text-ink-2 ring-1 ring-line-strong transition-colors hover:bg-surface-2 hover:text-ink"
            >
              Contact us <ArrowUpRight className="size-4" aria-hidden="true" />
            </Link>
            <a
              href={PUBLIC_GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="pressable inline-flex h-11 items-center gap-1.5 rounded-full px-5 text-[15px] font-medium text-ink-2 ring-1 ring-line-strong transition-colors hover:bg-surface-2 hover:text-ink"
            >
              GitHub <ArrowUpRight className="size-4" aria-hidden="true" />
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
