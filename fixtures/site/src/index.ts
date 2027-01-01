import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolveContainer } from './containers.ts';

export interface FixtureSite {
  url: string;
  sgtmUrl: string;
  thirdPartyUrl: string;
  containerUrl: string;
  paymentFrameUrl: string;
  receivedGtmAuth: string[];
  /** `METHOD /path` of each request the mock server container host (`sgtmUrl`) received, in order. */
  sgtmRequests: string[];
  cardSubmits: string[];
  cardExtras: string[];
  /** The body of each `callInWindow` the container shim made, in order: what the tag reporter template sent. */
  tagReportLog: string[];
  /** `<host> METHOD /path` of each write the read-only pages send to a receiver: `shop` or `third`, then the method and path, in order. A write that never arrives is never listed. */
  receivedWrites: string[];
  close(): Promise<void>;
}

const publicDir = new URL('../public/', import.meta.url);

const pages: Record<string, string> = {
  '/': 'index.html',
  '/real-data-first-party': 'real-data-first-party.html',
  '/exception-paths': 'exception-paths.html',
  '/products/fake-tee': 'product.html',
  '/collections/all': 'collection.html',
  '/cart': 'cart.html',
  '/checkout': 'checkout.html',
  '/checkout/payment': 'payment.html',
  '/checkout/test-payment': 'test-payment.html',
  '/checkout/test-payment-dup-first': 'test-payment-dup-first.html',
  '/checkout/test-payment-dup-second': 'test-payment-dup-second.html',
  '/checkout/test-payment-dup-input': 'test-payment-dup-input.html',
  '/checkout/test-payment-split-inside': 'test-payment-split-inside.html',
  '/checkout/test-payment-split-outside': 'test-payment-split-outside.html',
  '/checkout/test-payment-shopify-fields': 'test-payment-shopify-fields.html',
  '/checkout/test-payment-shopify-decoy': 'test-payment-shopify-decoy.html',
  '/thank-you': 'thank-you.html',
  '/thank-you-late': 'thank-you-late.html',
  '/terms-required': 'terms-required.html',
  '/terms-footer': 'terms-footer.html',
  '/terms-aria-invalid': 'terms-aria-invalid.html',
  '/terms-none': 'terms-none.html',
  '/terms-fields': 'terms-fields.html',
  '/terms-reload': 'terms-reload.html',
  '/handoff/until': 'handoff-until.html',
  '/viewport': 'viewport.html',
  '/datalayer-frame': 'datalayer-frame.html',
  '/datalayer-frame-child': 'datalayer-frame-child.html',
  '/datalayer-frame-loader': 'datalayer-frame-loader.html',
  '/datalayer-frame-loader-child': 'datalayer-frame-loader-child.html',
  '/id-handover-frame': 'id-handover-frame.html',
  '/id-handover-frame-child': 'id-handover-frame-child.html',
  '/datalayer-wrap': 'datalayer-wrap.html',
  '/pinterest': 'pinterest.html',
  '/tracker': 'tracker.html',
  '/unload-beacons': 'unload-beacons.html',
  '/unload-beacons-bare': 'unload-beacons-bare.html',
  '/unload-gap': 'unload-gap.html',
  '/unload-gap-checkout': 'unload-gap-checkout.html',
  '/unload-gap-frame-nav': 'unload-gap-frame-nav.html',
  '/unload-gap-frame-nav-frame': 'unload-gap-frame-nav-frame.html',
  '/unload-request-body': 'unload-request-body.html',
  '/compressed-beacon': 'compressed-beacon.html',
  '/meta-gateway': 'meta-gateway.html',
  '/body-paths': 'body-paths.html',
  '/line-separator-body': 'line-separator-body.html',
  '/stable-ids': 'stable-ids.html',
  '/shared-hashes': 'shared-hashes.html',
  '/sgtm-data-tag': 'sgtm-data-tag.html',
  '/sgtm-plain': 'sgtm-plain.html',
  '/server-container': 'server-container.html',
  '/meta-purchase-no-hash': 'meta-purchase-no-hash.html',
  '/delayed-hit': 'delayed-hit.html',
  '/page-load-hit': 'page-load-hit.html',
  '/sgtm-leak': 'sgtm-leak.html',
  '/server-container-link': 'server-container-link.html',
  '/server-container-pinterest': 'server-container-pinterest.html',
  '/identifiers': 'identifiers.html',
  '/cookies': 'cookies.html',
  '/tiles': 'tiles.html',
  '/select': 'select.html',
  '/handoff': 'handoff.html',
  '/handoff/second': 'handoff-second.html',
  '/handoff-patched': 'handoff-patched.html',
  '/set-cookie-unstored': 'set-cookie-unstored.html',
  '/set-cookie-already': 'set-cookie-already.html',
  '/flag-detail': 'flag-detail.html',
  '/stub-bypass': 'stub-bypass.html',
  '/meta-early': 'meta-early.html',
  '/meta-early-ids': 'meta-early-ids.html',
  '/consent-mode-hits': 'consent-mode-hits.html',
  '/consent-mode-order': 'consent-mode-order.html',
  '/consent-update-gap': 'consent-update-gap.html',
  '/consent-first-click': 'consent-first-click.html',
  '/consent-busy-click': 'consent-busy-click.html',
  '/consent-state-mismatch': 'consent-state-mismatch.html',
  '/consent-state-mismatch-frame': 'consent-state-mismatch-frame.html',
  '/double-send': 'double-send.html',
  '/double-send-frame': 'double-send-frame.html',
  '/datalayer-shapes': 'datalayer-shapes.html',
  '/datalayer-alias': 'datalayer-alias.html',
  '/datalayer-alias-child': 'datalayer-alias-child.html',
  '/datalayer-kinds': 'datalayer-kinds.html',
  '/datalayer-build': 'datalayer-build.html',
  '/datalayer-renamed': 'datalayer-renamed.html',
  '/datalayer-theme': 'datalayer-theme.html',
  '/datalayer-identity': 'datalayer-identity.html',
  '/datalayer-event-map': 'datalayer-event-map.html',
  '/datalayer-rules': 'datalayer-rules.html',
  '/container/direct': 'container-direct.html',
  '/container/echo': 'container-echo.html',
  '/container/echo-frame': 'container-echo-frame.html',
  '/container/noversion': 'container-noversion.html',
  '/container/tags': 'container-tags.html',
  '/container/stape': 'container-stape.html',
  '/container/sandbox': 'container-sandbox.html',
  '/container/stape-script': 'container-stape-script.html',
  '/container/sandbox-script': 'container-sandbox-script.html',
  '/container/redirect-script': 'container-redirect-script.html',
  '/click-id-handover': 'click-id-handover.html',
  '/click-id-handover-frame': 'click-id-handover-frame.html',
  '/click-id-relay': 'click-id-relay.html',
  '/click-id-relay-send': 'click-id-relay-send.html',
  '/plain/product': 'plain/product.html',
  '/plain/checkout': 'plain/checkout.html',
  '/plain/thank-you': 'plain/thank-you.html',
  '/vendor-blocked': 'vendor-blocked.html',
  '/tag-scripts': 'tag-scripts.html',
  '/datalayer-frame-gain': 'datalayer-frame-gain.html',
  '/vendor-blocked-hit': 'vendor-blocked-hit.html',
  '/loader-prefix': 'loader-prefix.html',
  '/server-host-path': 'server-host-path.html',
  '/meta-sgtm': 'meta-sgtm.html',
  '/meta-sgtm-identifiers': 'meta-sgtm-identifiers.html',
  '/undecoded-payload': 'undecoded-payload.html',
  '/latin1-payload': 'latin1-payload.html',
  '/datalayer-classes': 'datalayer-classes.html',
  '/read-only/form': 'read-only-form.html',
  '/read-only/background': 'read-only-background.html',
  '/read-only/shopify': 'read-only-shopify.html',
  '/read-only/hop-navigation': 'read-only-hop-navigation.html',
  '/read-only/hop-fetch': 'read-only-hop-fetch.html',
  '/read-only/srcdoc': 'read-only-srcdoc.html',
  '/read-only/private': 'read-only-private.html',
  '/read-only/allowed-307': 'read-only-allowed-307.html',
  '/read-only/opaque': 'read-only-opaque.html',
  '/read-only/no-referrer': 'read-only-no-referrer.html',
  '/read-only/unload': 'read-only-unload.html',
  '/read-only/unload-sandbox': 'read-only-unload-sandbox.html',
  '/read-only/unload-frame': 'read-only-unload.html',
};

/** Paths where a read-only page's writes arrive, on the shop and on the third-party host. Each answers 200 and is listed in `receivedWrites`. */
const isReceiverPath = (path: string): boolean => path.startsWith('/read-only/receive') || path === '/read-only/allowed' || path === '/read-only/after-300' || path === '/cart/add.js' || path === '/.well-known/shopify/monorail/unstable/produce_batch';
/** A write to this path answers 307 with the receiver on the other host, so the browser re-sends the write there. */
const HOP_PATH = '/read-only/hop';
/** A write to this path answers 300 with a same-site Location, which Chromium does not follow. */
const MULTIPLE_PATH = '/read-only/hop-300';

async function drain(req: IncomingMessage): Promise<void> {
  for await (const chunk of req) void chunk;
}

const containerPixelPath = '/web-pixels@0.0.0-fixture/sandbox/container/';
const unloadPixelPath = '/web-pixels@0.0.0-fixture/sandbox/unload/';
const gapPixelPath = '/web-pixels@0.0.0-fixture/sandbox/gap/';
const containerScriptPixelPath = '/web-pixels@0.0.0-fixture/sandbox/container-script/';

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

const testModeMarker = '<p id="pw-test-mode">Test mode</p>';

async function sendFile(res: ServerResponse, file: string, transform?: (html: string) => string, headers: Record<string, string> = {}): Promise<void> {
  const ext = file.slice(file.lastIndexOf('.'));
  try {
    const raw = await readFile(new URL(file, publicDir));
    const body = transform ? transform(raw.toString('utf8')) : raw;
    res.writeHead(200, { 'content-type': contentTypes[ext] ?? 'application/octet-stream', 'cache-control': 'no-store', ...headers });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}

function shopHandler(config: string, thirdPartyUrl: string, received: string[]) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const page = pages[path];
    if (path === '/fixture-config.js') {
      res.writeHead(200, { 'content-type': contentTypes['.js']!, 'cache-control': 'no-store' });
      res.end(config);
    } else if (req.method !== 'GET' && isReceiverPath(path)) {
      await drain(req);
      received.push(`shop ${req.method} ${path}`);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end('{}');
    } else if (req.method === 'POST' && path === '/read-only/hop-302') {
      await drain(req);
      received.push(`shop ${req.method} ${path}`);
      res.writeHead(302, { location: '/read-only/get-300', 'cache-control': 'no-store' }).end();
    } else if (req.method === 'GET' && path === '/read-only/get-300') {
      res.writeHead(300, { location: '/read-only/landed', 'cache-control': 'no-store' }).end();
    } else if (req.method === 'GET' && path === '/read-only/landed') {
      received.push('shop GET /read-only/landed');
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('landed');
    } else if (req.method !== 'GET' && path === MULTIPLE_PATH) {
      await drain(req);
      received.push(`shop ${req.method} ${path}`);
      res.writeHead(300, { location: '/read-only/after-300', 'cache-control': 'no-store' }).end();
    } else if (req.method !== 'GET' && path === HOP_PATH) {
      await drain(req);
      received.push(`shop ${req.method} ${path}`);
      res.writeHead(307, { location: `${thirdPartyUrl}/read-only/receive?email=fake.person@example.test`, 'cache-control': 'no-store' }).end();
    } else if (path.startsWith('/read-only/') && page) {
      await sendFile(res, page, (html) => html.replaceAll('__THIRD__', thirdPartyUrl), path === '/read-only/opaque' ? { 'content-security-policy': 'sandbox allow-scripts' } : undefined);
    } else if (path === '/stub-bypass/hop') {
      const query = new URL(req.url ?? '/', 'http://localhost').search.slice(1);
      res.writeHead(302, { location: `/g/collect?v=2&tid=G-PWTEST0001&en=page_view&${query}`, 'cache-control': 'no-store' }).end();
    } else if (path === '/region') {
      await sendFile(res, 'region.html', (html) => html.replace('__ACCEPT_LANGUAGE__', JSON.stringify(String(req.headers['accept-language'] ?? '')).replace(/</g, '\\u003c')));
    } else if (path === '/session/start') {
      res.writeHead(204, { 'set-cookie': '_pwid=pwfake-0001; Path=/; Max-Age=3600; SameSite=Lax', 'cache-control': 'no-store' }).end();
    } else if (path === '/session/unstored') {
      res.writeHead(204, { 'set-cookie': '_pwunstored=pw-fixture-cookie-value; Domain=other.example; Path=/; Max-Age=3600', 'cache-control': 'no-store' }).end();
    } else if (path === '/session/already') {
      res.writeHead(204, { 'set-cookie': '_pwalready=pw-fixture-cookie-value; Domain=other.example; Path=/; Max-Age=3600', 'cache-control': 'no-store' }).end();
    } else if (/^\/web-pixels@[\w.-]+\/sandbox\/modern\/$/.test(path)) {
      await sendFile(res, 'pixel.html');
    } else if (path === containerPixelPath) {
      await sendFile(res, 'container-frame.html');
    } else if (path === unloadPixelPath) {
      await sendFile(res, 'unload-pixel.html');
    } else if (path === gapPixelPath) {
      await sendFile(res, 'gap-pixel.html');
    } else if (path === containerScriptPixelPath) {
      await sendFile(res, 'container-frame-script.html');
    } else if (path === '/unload-gap') {
      const mode = new URL(req.url ?? '/', 'http://localhost').searchParams.get('mode');
      await sendFile(res, page!, (html) =>
        mode
          ? html
              .replace('src="/web-pixels@0.0.0-fixture/sandbox/gap/"', `src="/web-pixels@0.0.0-fixture/sandbox/gap/?mode=${encodeURIComponent(mode)}"`)
              .replace(/<script>[\s\S]*?<\/script>\n/, '')
          : html,
      );
    } else if (path === '/checkout/test-payment') {
      const mode = new URL(req.url ?? '/', 'http://localhost').searchParams.get('marker');
      await sendFile(res, page!, (html) =>
        mode === 'outside'
          ? html.replace('<!--pw-marker-->', '').replace('<!--pw-marker-outside-->', testModeMarker)
          : html.replace('<!--pw-marker-->', mode === 'off' ? '' : testModeMarker),
      );
    } else if (page) {
      await sendFile(res, page);
    } else if (/^\/assets\/app-[0-9a-f]{64}\.js$/.test(path)) {
      await sendFile(res, 'assets/hashed-app.js');
    } else if (/^\/assets\/[a-z-]+\.(js|css)$/.test(path)) {
      await sendFile(res, path.slice(1));
    } else {
      res.writeHead(404).end('not found');
    }
  };
}

function decodeBase64(value: string | null): string {
  return value ? Buffer.from(value, 'base64').toString('utf8') : '';
}

function sendContainer(res: ServerResponse, params: URLSearchParams, thirdPartyUrl: string, received: string[]): void {
  const auth = params.get('gtm_auth');
  if (auth !== null) received.push(auth);
  const result = resolveContainer(params, thirdPartyUrl);
  if (result.status === 404) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': contentTypes['.js']!, 'cache-control': 'no-store' });
  res.end(result.body);
}

function containerHandler(thirdPartyUrl: string, received: string[]) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/gtm.js') sendContainer(res, url.searchParams, thirdPartyUrl, received);
    else res.writeHead(404).end('not found');
  };
}

// The Stape-style loader script URL hides the path with a fixed transform that is not base64: the reversed string.
function deobfuscate(value: string | null): string {
  return value === null ? '' : [...value].reverse().join('');
}

function sgtmHandler(thirdPartyUrl: string, received: string[], requests: string[]) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    requests.push(`${req.method ?? 'GET'} ${url.pathname}`);
    if (url.pathname === '/pwcookie') {
      res.writeHead(204, { 'set-cookie': '_pwdcid=pwfake-client.0001; Path=/; Max-Age=3600' }).end();
      return;
    }
    const real = url.pathname === '/pwstape' ? decodeBase64(url.searchParams.get('pk')) : '';
    const scriptReal = /^\/[a-z0-9-]+\.js$/.test(url.pathname) ? deobfuscate(url.searchParams.get('k')) : '';
    if (/^\/pwredir-[a-z0-9]+\.js$/.test(url.pathname)) {
      res.writeHead(302, { location: '/g/collect?v=2&tid=G-PWTEST0001&cid=5555555555.6666666666&en=redirect_hit' }).end();
    } else if (scriptReal.startsWith('/gtm.js')) {
      sendContainer(res, new URL(scriptReal, 'http://127.0.0.1').searchParams, thirdPartyUrl, received);
    } else if (real.startsWith('/gtm.js')) {
      sendContainer(res, new URL(real, 'http://127.0.0.1').searchParams, thirdPartyUrl, received);
    } else if (real.startsWith('/gtag/js')) {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end('/* fixture sgtm gtag.js */');
    } else {
      res.writeHead(204).end();
    }
  };
}

function thirdPartyHandler(tagReportLog: string[], received: string[], shopUrl: () => string) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const writePath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (req.method !== 'GET' && (writePath.startsWith('/read-only/receive') || writePath === '/.well-known/shopify/monorail/unstable/produce_batch' || writePath === HOP_PATH)) {
      await drain(req);
      received.push(`third ${req.method} ${writePath}`);
      if (writePath === HOP_PATH) res.writeHead(307, { location: `${shopUrl()}/read-only/receive`, 'cache-control': 'no-store' }).end();
      else res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end('{}');
      return;
    }
    if (req.method === 'POST' && new URL(req.url ?? '/', 'http://127.0.0.1').pathname === '/tag-report-log') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      tagReportLog.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(204, { 'cache-control': 'no-store' }).end();
      return;
    }
    const tagUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const tagScript = /^\/pwtag\/([1-5]\d\d)\//.exec(tagUrl.pathname);
    if (tagScript) {
      const status = Number(tagScript[1]);
      const kind = tagUrl.searchParams.get('t');
      const errorType = kind === 'html' ? { 'content-type': 'text/html; charset=utf-8' } : kind === 'json' ? { 'content-type': 'application/json' } : kind === 'plain+nosniff' ? { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' } : { 'content-type': 'text/javascript; charset=utf-8' };
      res.writeHead(status, { ...(status >= 400 ? errorType : { 'content-type': 'text/javascript; charset=utf-8' }), 'cache-control': 'no-store' });
      res.end(status < 400 ? '/* fixture tag script */' : kind === 'json' ? '{"error":"not found"}' : kind === 'html' || kind === 'plain+nosniff' ? '<!doctype html><title>Not found</title><h1>Not found</h1>' : 'error');
      return;
    }
    if (/^\/extensions\/[0-9a-f-]+\/test-app-426-[0-9a-f]{64}\/assets\/loader\.js$/.test(new URL(req.url ?? '/', 'http://127.0.0.1').pathname)) {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end('/* fixture extension script */');
      return;
    }
    res.writeHead(200, { 'content-type': 'image/gif' });
    res.end(gif);
  };
}

const cardFrames = ['card-frame', 'card-frame-extra-input', 'card-frame-number', 'card-frame-exp', 'card-frame-csc'];

// Documents served under a build path, as Shopify's card host does.
const buildDocs = new Map([
  ['/build/pwtest0/number-ltr.html', 'shopify-number-ltr.html'],
  ['/build/pwtest0/expiry-ltr.html', 'shopify-expiry-ltr.html'],
  ['/build/pwtest0/verification_value-ltr.html', 'shopify-verification_value-ltr.html'],
  ['/build/pwtest0/decoy.html', 'shopify-decoy.html'],
]);

function paymentFrameHandler(submits: string[], extras: string[]) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    const frameName = req.method === 'GET' ? cardFrames.find((name) => path === `/${name}`) : undefined;
    const buildDoc = req.method === 'GET' ? buildDocs.get(path) : undefined;
    if (buildDoc) {
      await sendFile(res, buildDoc);
    } else if (frameName) {
      await sendFile(res, `${frameName}.html`);
    } else if (req.method === 'POST' && path === '/card-submit') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      submits.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(204, { 'cache-control': 'no-store' }).end();
    } else if (req.method === 'POST' && path === '/card-extra') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      extras.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(204, { 'cache-control': 'no-store' }).end();
    } else {
      res.writeHead(404).end('not found');
    }
  };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

export async function startFixtureSite(): Promise<FixtureSite> {
  const received: string[] = [];
  const tagReportLog: string[] = [];
  const receivedWrites: string[] = [];
  let shopUrl = '';
  const thirdPartyRoute = thirdPartyHandler(tagReportLog, receivedWrites, () => shopUrl);
  const thirdParty = createServer((req, res) => void thirdPartyRoute(req, res));
  const thirdPartyUrl = `http://127.0.0.1:${await listen(thirdParty)}`;
  const sgtmRequests: string[] = [];
  const sgtm = createServer(sgtmHandler(thirdPartyUrl, received, sgtmRequests));
  const sgtmUrl = `http://127.0.0.1:${await listen(sgtm)}`;
  const container = createServer(containerHandler(thirdPartyUrl, received));
  const containerUrl = `http://127.0.0.1:${await listen(container)}`;
  const cardSubmits: string[] = [];
  const cardExtras: string[] = [];
  const paymentFrame = createServer((req, res) => void paymentFrameHandler(cardSubmits, cardExtras)(req, res));
  const paymentFrameUrl = `http://127.0.0.1:${await listen(paymentFrame)}`;
  const config = `window.__PW_FIXTURE=${JSON.stringify({ sgtmUrl, thirdPartyUrl, paymentFrameUrl })};`;
  const handler = shopHandler(config, thirdPartyUrl, receivedWrites);
  const shop = createServer((req, res) => void handler(req, res));
  const url = `http://localhost:${await listen(shop)}`;
  shopUrl = url;
  return {
    url,
    sgtmUrl,
    thirdPartyUrl,
    containerUrl,
    paymentFrameUrl,
    receivedGtmAuth: received,
    sgtmRequests,
    cardSubmits,
    cardExtras,
    tagReportLog,
    receivedWrites,
    close: async () => {
      await Promise.all([shop, sgtm, thirdParty, container, paymentFrame].map(closeServer));
    },
  };
}

/** Absolute path of the stand-in server container, for `TAGREEVE_TEST_SERVER_CONTAINER_CMD`. */
export const standInContainerPath = fileURLToPath(new URL('./stand-in-container.ts', import.meta.url));
