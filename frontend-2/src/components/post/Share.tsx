/**
 * Share the article: X, LinkedIn, or copy the link. The brand marks are
 * inline SVG (lucide no longer ships brand icons).
 */
import { Check, Link2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import clsx from 'clsx';
import type { Post } from '../../lib/types';
import { paths } from '../../lib/router';

export function postUrl(post: Pick<Post, 'slug'>): string {
  return `${window.location.origin}${paths.post(post.slug)}`;
}

/** Copy text to the clipboard, with a fallback for browsers without the async API. */
async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('copy failed');
}

export function copyPostLink(post: Pick<Post, 'slug'>): Promise<boolean> {
  return writeClipboard(postUrl(post)).then(
    () => {
      toast.success('Link copied');
      return true;
    },
    () => {
      toast.error('Could not copy the link');
      return false;
    },
  );
}

function XMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function LinkedInMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
      <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.125 2.062 2.062 0 0 1 0 4.125zM7.119 20.452H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
    </svg>
  );
}

const chip =
  'pressable inline-flex h-9 items-center gap-2 rounded-full bg-surface-2 px-3.5 text-[13.5px] text-ink-2 ring-1 ring-line transition-[color,box-shadow] duration-150 hover:text-ink hover:ring-line-strong';

export function ShareRow({ post, className }: { post: Pick<Post, 'slug' | 'title'>; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const url = encodeURIComponent(postUrl(post));
  const text = encodeURIComponent(post.title);

  return (
    <div className={clsx('flex flex-wrap items-center gap-2', className)} role="group" aria-label="Share this post">
      <span className="mr-1 text-[13.5px] text-ink-3">Share</span>
      <a
        href={`https://twitter.com/intent/tweet?url=${url}&text=${text}`}
        target="_blank"
        rel="noopener noreferrer"
        className={chip}
        aria-label="Share on X (opens in a new tab)"
      >
        <XMark className="size-3.5" /> X
      </a>
      <a
        href={`https://www.linkedin.com/sharing/share-offsite/?url=${url}`}
        target="_blank"
        rel="noopener noreferrer"
        className={chip}
        aria-label="Share on LinkedIn (opens in a new tab)"
      >
        <LinkedInMark className="size-3.5" /> LinkedIn
      </a>
      <button
        type="button"
        className={chip}
        onClick={() =>
          void copyPostLink(post).then((ok) => {
            if (!ok) return;
            setCopied(true);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setCopied(false), 1800);
          })
        }
      >
        {copied ? <Check className="size-4 text-signal" /> : <Link2 className="size-4" />}
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  );
}
