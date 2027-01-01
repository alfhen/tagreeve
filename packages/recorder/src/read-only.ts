import { globToRegExp } from '@tagreeve/core';
import { isValueSegment } from '@tagreeve/decoders';

/** The methods a read-only run lets through without a look. Any other method is a write. */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

export const isWriteMethod = (method: string): boolean => !SAFE_METHODS.has(method.toUpperCase());

/**
 * Playwright 1.64.1's own `--disable-features` list. A second `--disable-features` argument replaces the whole
 * list, so a launch that adds a feature must pass this list too, or storage would be partitioned and the run
 * would no longer see what a default run sees. `read-only.test.ts` compares it with the pinned `playwright-core`.
 */
export const PLAYWRIGHT_DISABLED_FEATURES: readonly string[] = [
  'AvoidUnnecessaryBeforeUnloadCheckSync',
  'DestroyProfileOnBrowserClose',
  'DialMediaRouteProvider',
  'GlobalMediaControls',
  'HttpsUpgrades',
  'LensOverlay',
  'MediaRouter',
  'PaintHolding',
  'ThirdPartyStoragePartitioning',
  'BlockOriginHeaderModificationOnRedirect',
  'AvoidCorsURLLoaderRestartOnRedirect',
  'Translate',
  'AutoDeElevate',
  'OptimizationHints',
  'NetworkTimeServiceQuerying',
  'AimEnabled',
  'msForceBrowserSignIn',
  'msEdgeUpdateLaunchServicesPreferredVersion',
];

/**
 * Isolating sandboxed iframes moves a sandboxed `srcdoc` frame into its own process, and a write it sends while it loads is then
 * never routed. Without the feature that frame stays in its parent's process, where the route handler sees the write.
 */
export const READ_ONLY_EXTRA_DISABLED_FEATURE = 'IsolateSandboxedIframes';

/** The launch argument of a read-only run. */
export const readOnlyLaunchArg = (): string => `--disable-features=${[...PLAYWRIGHT_DISABLED_FEATURES, READ_ONLY_EXTRA_DISABLED_FEATURE].join(',')}`;

/** Whether a path matches one of the scenario's `readOnlyAllow` globs. */
export function allowPathMatcher(globs: readonly string[] | undefined): (pathname: string) => boolean {
  const patterns = (globs ?? []).map((g) => globToRegExp(g));
  return (pathname) => patterns.some((p) => p.test(pathname));
}

/**
 * Only 301, 302, 307 and 308 are redirects that can keep a write method. A 307 or 308 keeps the method, a 301 or 302 keeps it for
 * any method but POST, and a 303 becomes GET. Every other 3xx status (300, 304, 305) is not followed, so it is no hop.
 * Chromium follows a handed-back redirect without routing the next hop, so a hop that keeps a write method is the one the guard must stop.
 */
export function redirectKeepsWrite(status: number, method: string): boolean {
  if (!isWriteMethod(method)) return false;
  if (status === 307 || status === 308) return true;
  return (status === 301 || status === 302) && method.toUpperCase() !== 'POST';
}

/** The host and path of a URL for a message or a saved record: a label or segment that reads as a value prints as (hidden). Never a query or a fragment. */
export const HIDDEN = '(hidden)';
export function maskedLocation(url: string): { host: string; path: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { host: HIDDEN, path: '' };
  }
  const label = (text: string, separator: string): string => text.split(separator).map((s) => (s !== '' && isValueSegment(s) ? HIDDEN : s)).join(separator);
  const address = /^(?:\d{1,3}\.){3}\d{1,3}$|^\[[0-9a-f:]+\]$/i.test(parsed.hostname);
  return { host: address ? parsed.hostname : label(parsed.hostname, '.'), path: label(parsed.pathname, '/') };
}

/** What a block says: the method, the host and the masked path. */
export function blockedText(method: string, url: string): string {
  const { host, path } = maskedLocation(url);
  return `${method.toUpperCase()} ${host}${path}`;
}

/**
 * Whether a request's headers show it was started by the site's own origin. A no-referrer policy can turn Origin into `null` for a
 * same-origin request, which Sec-Fetch-Site still tells from an opaque origin's, whose request is cross-site.
 */
export function initiatedBySite(headers: Record<string, string | undefined>, siteOrigin: string): boolean {
  return headers.origin === siteOrigin || (headers.origin === 'null' && headers['sec-fetch-site'] === 'same-origin');
}
