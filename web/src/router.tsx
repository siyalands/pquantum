// Hash routing: the site is static files with no server, so every route must survive a reload anywhere
// (any static host, IPFS, a file share) without rewrite rules. Parsing rules: lib/route.ts.

import { startTransition, useEffect, useState, type AnchorHTMLAttributes } from 'react';
import { pathFromHash } from './lib/route';
import { prefetchRoute } from './prefetch';

export { match } from './lib/route';

export function currentPath(): string {
  return pathFromHash(window.location.hash);
}

export function useRoute(): string {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    // A transition keeps the current page on screen until the next one is ready (no blank flash while its code loads).
    const on = () => startTransition(() => setPath(currentPath()));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return path;
}

export function navigate(to: string) {
  window.location.hash = to;
}

/** In-site link (always "#/…"). Hover, focus or touch starts loading the page's code and data. */
export function Link({ to, onMouseEnter, onFocus, onTouchStart, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const warm = () => prefetchRoute(to);
  return (
    <a
      href={`#${to.startsWith('/') ? to : '/'}`}
      onMouseEnter={(e) => { warm(); onMouseEnter?.(e); }}
      onFocus={(e) => { warm(); onFocus?.(e); }}
      onTouchStart={(e) => { warm(); onTouchStart?.(e); }}
      {...rest}
    />
  );
}
