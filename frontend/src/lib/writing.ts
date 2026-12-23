/**
 * Publishing is the contributor panel. Everyone else applies through the
 * contact form, which is how the original site took new writers.
 */
import { useEffect, useState } from 'react';
import { useStore } from './store';
import { paths } from './router';

export function useCanWrite() {
  const me = useStore((s) => s.me);
  const live = useStore((s) => s.source === 'live');
  const [canWrite, setCanWrite] = useState(false);

  useEffect(() => {
    if (!live || !me) {
      setCanWrite(false);
      return;
    }
    let alive = true;
    fetch('/api/posts/author/permissions', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive) setCanWrite(!!d?.canCreate);
      })
      .catch(() => {
        if (alive) setCanWrite(false);
      });
    return () => {
      alive = false;
    };
  }, [live, me]);

  return canWrite;
}

export function writingLabel(canWrite: boolean) {
  return canWrite ? 'Write a post' : 'Apply to contribute';
}

/** Contributors open the real editor. Everyone else starts an application. */
export function goWrite(canWrite: boolean, navigate: (to: string) => void) {
  if (canWrite) {
    navigate('/contributor');
    return;
  }
  navigate(`${paths.contact()}?category=contributor`);
}
