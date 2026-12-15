/**
 * Browser-runtime helpers. Use the `/client` subpath so this never gets
 * pulled into a Pages Function bundle:
 *
 *   import { upgradeAdminFromMe } from '@falkizar/pages-utils/client';
 *
 * These rely on `document` / `fetch` / `window` and would crash in a
 * Worker context.
 */

import { relativeTime } from './version';
import { REL_TIME_CLASS } from './version-footer';

export interface UpgradeAdminOptions {
  /**
   * Endpoint to fetch. Must return JSON `{ admin: boolean }` (or
   * anything where `.admin` is truthy). Defaults to `/api/me`, which
   * matches the canonical Falkizar `/api/me` shape.
   */
  endpoint?: string;
  /**
   * Class name added to `<body>` when the caller is admin. Defaults to
   * `is-admin`. The `version-footer.css` rules key off this name.
   */
  className?: string;
  /**
   * Custom predicate. By default, treat the response as admin if the
   * parsed JSON has a truthy `admin` field.
   */
  isAdmin?: (json: unknown) => boolean;
  /**
   * AbortSignal for cancellation (e.g. SPA navigation away from the
   * page while the fetch is in flight).
   */
  signal?: AbortSignal;
}

/**
 * Hit `/api/me`, and if the caller is admin, add `is-admin` to `<body>`.
 *
 * Safe to call multiple times — the class is set, not toggled. Safe to
 * call on pages without an /api/me endpoint — failures are swallowed
 * (admin upgrade is a progressive enhancement; non-admin view is fine).
 *
 * Returns the final admin status (true/false), useful for callers that
 * want to chain other progressive-enhancement steps.
 */
export async function upgradeAdminFromMe(
  opts: UpgradeAdminOptions = {},
): Promise<boolean> {
  const endpoint = opts.endpoint ?? '/api/me';
  const className = opts.className ?? 'is-admin';
  const predicate = opts.isAdmin ?? defaultPredicate;

  // Every Layout that renders the footer already calls this, so it's the
  // hook that un-freezes build-time relative times with no app changes.
  refreshRelativeTimes();

  try {
    const res = await fetch(endpoint, {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      signal: opts.signal,
    });
    if (!res.ok) return false;
    const json = await res.json();
    if (predicate(json)) {
      document.body.classList.add(className);
      return true;
    }
    return false;
  } catch {
    // /api/me missing, network down, JSON malformed — non-admin path is
    // the safe fallback. Don't surface anything to the user.
    return false;
  }
}

function defaultPredicate(json: unknown): boolean {
  return !!(json && typeof json === 'object' && (json as Record<string, unknown>).admin);
}

/**
 * Recompute the version footer's relative times ("3h ago") from each
 * `<time class="version__rel" datetime>` element's real timestamp.
 *
 * Needed because Astro renders the footer at build time, which freezes
 * the labels at the build moment. `upgradeAdminFromMe()` calls this for
 * you; call it directly on pages that don't run the admin upgrade.
 *
 * Returns how many labels were updated. Never throws.
 */
export function refreshRelativeTimes(
  root: ParentNode | undefined = typeof document === 'undefined' ? undefined : document,
  now: Date = new Date(),
): number {
  if (!root || typeof root.querySelectorAll !== 'function') return 0;
  let updated = 0;
  try {
    root.querySelectorAll(`time.${REL_TIME_CLASS}[datetime]`).forEach((el) => {
      const iso = el.getAttribute('datetime');
      const label = relativeTime(iso, now);
      if (label === 'unknown') return; // keep the server-rendered text
      el.textContent = label;
      updated++;
    });
  } catch {
    // Progressive enhancement: a stale label beats a broken page.
  }
  return updated;
}
