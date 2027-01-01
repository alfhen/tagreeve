import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { launchRecorder } from '../packages/recorder/src/index.ts';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readRun, type RunRecords } from '../packages/core/src/index.ts';
import { outDir, root, runCli, site } from './cli-helpers.ts';

const RECEIVE = '/read-only/receive';
const write = (host: 'shop' | 'third', path: string) => `${host} POST ${path}`;

async function scenarioFile(name: string, start: string, steps: string, options = '', allow = 'true'): Promise<string> {
  const file = join(outDir, `${name}.yml`);
  await writeFile(file, `start: ${start}\nsteps:\n${steps}\noptions:\n  seed: 1\n  allowUnknownDestination: ${allow}\n${options}`);
  return file;
}

/** A run that stopped on a step prints its record's path last. */
async function recordOfFailure(stderr: string): Promise<RunRecords> {
  const path = /^Record: (.+)$/m.exec(stderr)?.[1];
  expect(path, stderr).toBeDefined();
  return readRun(path!);
}

const run = (file: string, extra: string[] = []) => runCli(['run', file, '--site', site.url, '--out', outDir, '--json', ...extra]);
const blockedFlags = (records: RunRecords) => records.flags.filter((f) => f.kind === 'readOnlyBlocked');
const received = () => site.receivedWrites.filter((w) => w.includes(RECEIVE));

beforeEach(() => {
  site.receivedWrites.length = 0;
});

describe('a write to a host, with and without --read-only', () => {
  // O160-1
  test('a form post to the shop is blocked: the step fails with the method, host and path, and the shop receives nothing', async () => {
    const file = await scenarioFile('ro-own', '/read-only/form', '  - click: "#send-own"\n  - wait: 1s');
    const off = await run(file);
    expect(off.code).toBeLessThan(2);
    expect(received()).toEqual([write('shop', RECEIVE)]);

    site.receivedWrites.length = 0;
    const on = await run(file, ['--read-only']);
    expect(on.code).toBe(2);
    expect(on.stderr).toContain(`read-only mode blocked POST localhost${RECEIVE}`);
    expect(on.stderr).not.toContain('note=');
    expect(received()).toEqual([]);
    const records = await recordOfFailure(on.stderr);
    expect(records.run.readOnly).toBe(true);
    expect(blockedFlags(records)).toHaveLength(1);
    expect(blockedFlags(records)[0]!.detail).toContain(`POST localhost${RECEIVE}`);
  }, 120_000);

  // O160-1
  test('a form post to a second loopback host, standing in for a form service, is blocked the same way', async () => {
    const file = await scenarioFile('ro-third', '/read-only/form', '  - click: "#send-third"\n  - wait: 1s');
    const off = await run(file);
    expect(off.code).toBeLessThan(2);
    expect(received()).toEqual([write('third', RECEIVE)]);

    site.receivedWrites.length = 0;
    const on = await run(file, ['--read-only']);
    expect(on.code).toBe(2);
    expect(on.stderr).toContain(`read-only mode blocked POST 127.0.0.1${RECEIVE}`);
    expect(received()).toEqual([]);
    expect(blockedFlags(await recordOfFailure(on.stderr))).toHaveLength(1);
  }, 120_000);

  // O160-2
  test('a GA4 hit and a readOnlyAllow fetch pass, and the hits equal a run without read-only', async () => {
    // Platform telemetry is judged in 'platform telemetry in a read-only run', behind a loopback proxy, so this CLI run never contacts the vendor.
    const base = '  - click: "#send-ga4"\n  - click: "#send-allowed"\n';
    const allow = '  readOnlyAllow:\n    - /read-only/allowed\n';
    const off = await run(await scenarioFile('ro-pass-off', '/read-only/form', `${base}  - wait: 1s`, allow));
    expect(off.code, off.stderr).toBeLessThan(2);
    site.receivedWrites.length = 0;
    const on = await run(await scenarioFile('ro-pass-on', '/read-only/form', `${base}  - wait: 1s`, allow), ['--read-only']);
    expect(on.code, on.stderr).toBeLessThan(2);
    expect(site.receivedWrites).toEqual(['shop POST /read-only/allowed']);
    expect(blockedFlags(on.records!)).toEqual([]);
    expect(on.records!.run.readOnly).toBe(true);
    const ONLY_THIS_RUN = ['id', 'requestId', 'runId', 'stepId', 't'];
    const contents = (r: RunRecords) => r.hits.map((h) => Object.fromEntries(Object.entries(h).filter(([key]) => !ONLY_THIS_RUN.includes(key))));
    expect(contents(on.records!)).toEqual(contents(off.records!));
    expect(on.records!.hits.map((h) => `${h.vendor} ${h.event}`)).toContain('ga4 fixture_event');
  }, 120_000);

  test('a path that readOnlyAllow does not list stays blocked beside one it does list', async () => {
    const file = await scenarioFile('ro-allow-other', '/read-only/form', '  - click: "#send-allowed"\n  - wait: 1s', '  readOnlyAllow:\n    - /read-only/other\n');
    const on = await run(file, ['--read-only']);
    expect(on.code, on.stderr).toBe(0);
    expect(blockedFlags(on.records!)[0]!.detail).toContain('POST localhost/read-only/allowed');
    expect(site.receivedWrites).toEqual([]);
  }, 120_000);

  test('a listed path is blocked when a form navigation sends it, and the message says why', async () => {
    const file = await scenarioFile('ro-allow-form', '/read-only/form', '  - click: "#send-allowed-form"\n  - wait: 1s', '  readOnlyAllow:\n    - /read-only/allowed\n');
    const on = await run(file, ['--read-only']);
    expect(on.code).toBe(2);
    expect(on.stderr).toContain('read-only mode blocked POST localhost/read-only/allowed (readOnlyAllow lets through only a fetch or XHR of the top frame');
    expect(site.receivedWrites).toEqual([]);
  }, 120_000);

  test('a listed path sent from a top-level page with an opaque origin is blocked, and the message names the origin', async () => {
    const file = await scenarioFile('ro-allow-opaque', '/read-only/opaque', '  - click: "#send"\n  - wait: 1s', '  readOnlyAllow:\n    - /read-only/allowed\n');
    const off = await run(file);
    expect(off.code, off.stderr).toBeLessThan(2);
    expect(site.receivedWrites, 'the case is live without the guard').toContain('shop POST /read-only/allowed');

    site.receivedWrites.length = 0;
    const on = await run(file, ['--read-only']);
    expect(on.code, on.stderr).toBe(0);
    expect(blockedFlags(on.records!)[0]!.detail).toContain('(readOnlyAllow lets through only a request whose initiator origin is the site origin)');
    expect(site.receivedWrites).toEqual([]);
  }, 120_000);

  test('a same-origin write from a page with a no-referrer policy passes a listed path (the browser still sends its Origin, so this is not the null-Origin branch)', async () => {
    const file = await scenarioFile('ro-allow-no-referrer', '/read-only/no-referrer', '  - click: "#send"\n  - wait: 1s', '  readOnlyAllow:\n    - /read-only/allowed\n');
    const on = await run(file, ['--read-only']);
    expect(on.code, on.stderr).toBeLessThan(2);
    expect(site.receivedWrites).toEqual(['shop POST /read-only/allowed']);
  }, 120_000);

  test('a 300 answer to an allowed write is handed back to the page, and the recorder sends no second write', async () => {
    const file = await scenarioFile('ro-allow-300', '/read-only/allowed-307?status=300', '  - click: "#send"\n  - wait: 1s', '  readOnlyAllow:\n    - /read-only/hop-300\n    - /read-only/after-300\n');
    const on = await run(file, ['--read-only']);
    expect(on.code, on.stderr).toBeLessThan(2);
    expect(site.receivedWrites).toEqual(['shop POST /read-only/hop-300']);
    expect(on.records!.dataLayerEvents.filter((e) => e.event === 'fetch_status').map((e) => e.args)).toEqual([[{ event: 'fetch_status', status: 300 }]]);
  }, 120_000);

  test('a 300 that follows a POST turned into a GET reaches the page as a 300, and its Location is not requested', async () => {
    const file = await scenarioFile('ro-allow-302-300', '/read-only/allowed-307?status=302-300', '  - click: "#send"\n  - wait: 1s', '  readOnlyAllow:\n    - /read-only/hop-302\n');
    const on = await run(file, ['--read-only']);
    expect(on.code, on.stderr).toBeLessThan(2);
    expect(site.receivedWrites).toEqual(['shop POST /read-only/hop-302']);
    expect(on.records!.dataLayerEvents.filter((e) => e.event === 'fetch_status').map((e) => e.args)).toEqual([[{ event: 'fetch_status', status: 300 }]]);
  }, 120_000);

  test('the cart request has no exception: addToCart is blocked until readOnlyAllow lists its path', async () => {
    const steps = '  - addToCart: "#send-cart"\n  - wait: 1s';
    const blocked = await run(await scenarioFile('ro-cart-blocked', '/read-only/form', steps), ['--read-only']);
    expect(blocked.code).toBe(2);
    expect(blocked.stderr).toContain('read-only mode blocked POST localhost/cart/add.js');
    expect(site.receivedWrites).toEqual([]);

    const listed = await run(await scenarioFile('ro-cart-listed', '/read-only/form', steps, '  readOnlyAllow:\n    - /cart/add.js\n'), ['--read-only']);
    expect(listed.code, listed.stderr).toBeLessThan(2);
    expect(site.receivedWrites).toEqual(['shop POST /cart/add.js']);
  }, 120_000);
});

/** What reaches the receiver when a plain browser, with no recorder, loads a page and then leaves it. */
async function plainBrowserVisit(page: string): Promise<string[]> {
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const tab = await (await browser.newContext()).newPage();
    await tab.goto(`${site.url}${page}`);
    await tab.waitForTimeout(1000);
    await tab.goto(`${site.url}/read-only/form`);
    await tab.waitForTimeout(1500);
  } finally {
    await browser.close();
  }
  return received();
}

// O160-3: each case is live without the guard, and the receiver gets nothing with it.
describe('prevention, guard off then on', () => {
  // `reaches` is what the shop and the third-party host receive with the guard on: the allowed first write may arrive, never the redirect's destination.
  const cases: { name: string; page: string; allow: string; arrives: string; click?: string; reaches: string[] }[] = [
    { name: 'an early write from a sandboxed srcdoc frame', page: '/read-only/srcdoc', allow: '', arrives: write('third', RECEIVE), reaches: [] },
    { name: 'a 307 from an allowed path', page: '/read-only/allowed-307', allow: '/read-only/hop', arrives: write('third', RECEIVE), click: '#send', reaches: ['shop POST /read-only/hop'] },
    { name: 'a redirect hop after a navigation', page: '/read-only/hop-navigation', allow: '/read-only/hop', arrives: write('third', RECEIVE), click: '#send', reaches: [] },
    { name: 'a redirect hop from a child frame, sent by fetch', page: '/read-only/hop-fetch?via=frame', allow: '/read-only/hop', arrives: write('third', RECEIVE), reaches: [] },
    { name: 'a redirect hop from a cross-origin start, sent by fetch', page: '/read-only/hop-fetch?via=cross', allow: '/read-only/hop', arrives: write('shop', RECEIVE), reaches: [] },
  ];

  for (const c of cases) {
    test(`${c.name}: with the guard off the write reaches the receiver, with it on the receiver gets nothing`, async () => {
      const steps = c.click === undefined ? '  - wait: 3s' : `  - click: ${JSON.stringify(c.click)}\n  - wait: 1s`;
      const options = c.allow ? `  readOnlyAllow:\n    - ${c.allow}\n` : '';
      const file = await scenarioFile(`ro-path-${c.page.split('/').pop()!.replace(/\W/g, '-')}`, c.page, steps, options);

      const off = await run(file);
      expect(off.code).toBeLessThan(2);
      expect(received(), 'the case is live without the guard').toContain(c.arrives);

      site.receivedWrites.length = 0;
      const on = await run(file, ['--read-only']);
      const navigation = c.page === '/read-only/hop-navigation';
      expect(on.code, on.stderr).toBe(navigation ? 2 : 0);
      expect(site.receivedWrites).toEqual(c.reaches);
      expect(blockedFlags(navigation ? await recordOfFailure(on.stderr) : on.records!).length).toBeGreaterThan(0);
    }, 120_000);
  }

  const KINDS = ['beacon', 'keepalive', 'fetch', 'xhr'];
  for (const frame of ['top', 'sandboxed']) {
    const page = frame === 'top' ? '/read-only/unload' : '/read-only/unload-sandbox';
    test(`unload writes from a ${frame} frame (beacon, keepalive, fetch, XHR) and fetchLater: a plain browser sends them, a read-only run does not`, async () => {
      // beacon and keepalive come from the real unload, fetch and XHR from the page's own pagehide before it, and fetchLater from the top frame.
      const wanted = [...KINDS, ...(frame === 'top' ? ['later'] : [])].map((k) => write('third', `${RECEIVE}-${k}`));
      const live = await plainBrowserVisit(page);
      for (const w of wanted) expect(live, `${w} is live in a plain browser`).toContain(w);

      site.receivedWrites.length = 0;
      const file = await scenarioFile(`ro-unload-${frame}`, page, '  - wait: 1s\n  - visit: /read-only/form\n  - wait: 1s');
      const on = await run(file, ['--read-only']);
      expect(on.code, on.stderr).toBeLessThan(2);
      expect(received()).toEqual([]);
      expect(blockedFlags(on.records!)).toEqual([]);
      if (frame === 'top') {
        const stubbed = (kind: string) => on.records!.requests.filter((r) => r.url.endsWith(`${RECEIVE}-${kind}`)).map((r) => r.outcome);
        for (const kind of [...KINDS, 'later']) expect(stubbed(kind), `${kind} is recorded as stubbed`).toContain('stubbed');
      }
    }, 120_000);
  }
});

// O160-2: a loopback proxy stands in for the network, so what leaves Chromium for the telemetry host shows as a CONNECT.
describe('platform telemetry in a read-only run', () => {
  async function visit(readOnly: boolean): Promise<{ connects: string[]; result: unknown; saved: RunRecords }> {
    const connects: string[] = [];
    let result: unknown;
    let saved: RunRecords | undefined;
    const proxy: Server = createServer((_req, res) => res.writeHead(502).end());
    proxy.on('connect', (req, socket) => {
      connects.push(req.url ?? '');
      socket.on('error', () => undefined);
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = proxy.address() as { port: number };
    const recorder = await launchRecorder({ networkMode: 'stub', outDir, site: site.url, ...(readOnly ? { readOnly: true } : {}), proxyOverride: `http://127.0.0.1:${address.port}` });
    try {
      const page = await recorder.context.newPage();
      await page.goto(site.url + '/read-only/form');
      await page.click('#send-telemetry');
      await page.waitForFunction(() => (window as unknown as { dataLayer?: { event: string }[] }).dataLayer?.some((e) => e.event === 'telemetry_result'), undefined, { timeout: 20_000 });
      result = await page.evaluate(() => (window as unknown as { dataLayer: { event: string; result: string }[] }).dataLayer.find((e) => e.event === 'telemetry_result')!.result);
    } finally {
      saved = (await recorder.close()).records;
      await new Promise((resolve) => proxy.close(resolve));
    }
    return { connects, result, saved };
  }

  test('without read-only the request reaches the proxy, and with it the page gets an answer and nothing leaves', async () => {
    const control = await visit(false);
    expect(control.connects.filter((c) => c.includes('shopifysvc.com')), 'the observer sees a request that is let out').toContain('monorail-edge.shopifysvc.com:443');
    expect(control.result).toBe('rejected');
    const guarded = await visit(true);
    // The browser's own background traffic also reaches the proxy, so only the telemetry host is judged.
    expect(guarded.connects.filter((c) => c.includes('shopifysvc.com'))).toEqual([]);
    expect(guarded.result).toBe('resolved');
    // The recorder's own record agrees: the request was stubbed and answered 204.
    const saved = guarded.saved.requests.filter((r) => r.url.includes('monorail-edge.shopifysvc.com'));
    expect(saved.map((r) => r.outcome)).toEqual(['stubbed']);
    const statuses = guarded.saved.responses.filter((r) => r.requestId === saved[0]!.id).map((r) => r.status);
    expect(statuses).not.toEqual([]);
    expect(statuses.every((status) => status === 204)).toBe(true);
  }, 120_000);
});

describe('a write the unload script answers in the page', () => {
  test('the local answer of one XHR send does not outlive a reopen of the same object', async () => {
    const recorder = await launchRecorder({ networkMode: 'stub', outDir, site: site.url, readOnly: true });
    try {
      const page = await recorder.context.newPage();
      await page.goto(site.url + '/read-only/form');
      const seen = await page.evaluate(async () => {
        const x = new XMLHttpRequest();
        const events: string[] = [];
        x.onload = () => events.push('load ' + x.status);
        window.dispatchEvent(new Event('pagehide'));
        x.open('POST', '/read-only/receive-xhr');
        x.send('x');
        x.open('GET', '/read-only/form');
        window.dispatchEvent(new Event('pageshow'));
        await new Promise((r) => setTimeout(r, 300));
        return { status: x.status, readyState: x.readyState, events };
      });
      expect(seen).toEqual({ status: 0, readyState: 1, events: [] });
      const reentered = await page.evaluate(async () => {
        const x = new XMLHttpRequest();
        const events: string[] = [];
        x.onload = () => events.push('load');
        x.onloadend = () => events.push('loadend');
        x.onreadystatechange = () => x.abort();
        window.dispatchEvent(new Event('pagehide'));
        x.open('POST', '/read-only/receive-xhr');
        x.send('x');
        window.dispatchEvent(new Event('pageshow'));
        await new Promise((r) => setTimeout(r, 300));
        return events;
      });
      expect(reentered).toEqual([]);
      const owned = await page.evaluate(async () => {
        const x = new XMLHttpRequest();
        Object.defineProperty(x, 'responseURL', { value: 'page-owned', configurable: true });
        window.dispatchEvent(new Event('pagehide'));
        x.open('POST', '/read-only/receive-xhr');
        x.send('x');
        await new Promise((r) => setTimeout(r, 200));
        const status = x.status;
        x.open('GET', '/read-only/form');
        window.dispatchEvent(new Event('pageshow'));
        return { status, responseURL: x.responseURL, afterReopen: x.status };
      });
      expect(owned).toEqual({ status: 204, responseURL: 'page-owned', afterReopen: 0 });
    } finally {
      await recorder.close();
    }
  }, 60_000);

  test('a hidden-page XHR completes locally with 204 in a read-only run, in the top frame and in a sandboxed frame', async () => {
    const recorder = await launchRecorder({ networkMode: 'stub', outDir, site: site.url, readOnly: true });
    try {
      for (const [path, inFrame] of [['/read-only/unload', false], ['/read-only/unload-sandbox', true]] as const) {
        const page = await recorder.context.newPage();
        await page.goto(site.url + path);
        await page.waitForTimeout(1500);
        const title = inFrame ? await page.frames().find((f) => f !== page.mainFrame())!.title() : await page.title();
        expect(title, path).toBe('xhr 204');
      }
      expect(received()).toEqual([]);
    } finally {
      await recorder.close();
    }
  }, 60_000);
});

// O160-4: the last --disable-features argument is the one Chromium reads, so it must keep Playwright's whole list.
describe('the browser setting', () => {
  async function disabledFeatures(readOnly: boolean): Promise<string[]> {
    const recorder = await launchRecorder({ networkMode: 'stub', outDir, site: site.url, ...(readOnly ? { readOnly: true } : {}) });
    try {
      const page = await recorder.context.newPage();
      await page.goto('chrome://version');
      const line = await page.locator('#command_line').innerText();
      const lists = [...line.matchAll(/--disable-features=(\S+)/g)].map((m) => m[1]!.split(','));
      return lists[lists.length - 1]!;
    } finally {
      await recorder.close();
    }
  }

  test('a read-only launch adds IsolateSandboxedIframes to Playwright\'s list, and a default launch does not', async () => {
    const plain = await disabledFeatures(false);
    expect(plain).not.toContain('IsolateSandboxedIframes');
    expect(plain).toContain('ThirdPartyStoragePartitioning');
    expect(await disabledFeatures(true)).toEqual([...plain, 'IsolateSandboxedIframes']);
  }, 60_000);
});

describe('what a block keeps, and where a write may go next', () => {
  test('a blocked write leaves no query value and no body in the record, the message, the flag or stdout, in either output mode', async () => {
    const file = await scenarioFile('ro-private', '/read-only/private', '  - click: "#send"\n  - wait: 1s');
    const browser = await chromium.launch({ channel: 'chromium' });
    try {
      const page = await browser.newPage();
      await page.goto(site.url + '/read-only/private');
      const sent = page.waitForRequest((request) => request.url().includes('/read-only/receive/'));
      await page.click('#send');
      const request = await sent;
      expect(request.url()).toContain('1234567890123456');
      expect(request.url()).toContain('fake.person@example.test');
      expect(request.postData()).toContain('fake.person@example.test');
      expect(request.headers()['x-fixture-secret']).toBe('fixture-private-header');
    } finally {
      await browser.close();
    }
    site.receivedWrites.length = 0;
    for (const mode of [['--json'], []]) {
      const on = await runCli(['run', file, '--site', site.url, '--out', outDir, ...mode, '--read-only']);
      expect(on.code, on.stderr).toBe(0);
      expect(on.stdout).toContain(`POST localhost${RECEIVE}/(hidden)`);
      for (const text of [on.stderr, on.stdout]) {
        expect(text).not.toContain('fake.person');
        expect(text).not.toContain('email=');
        expect(text).not.toContain('fixture-private-header');
        expect(text).not.toContain('1234567890123456');
      }
      const path = mode.length ? JSON.parse(on.stdout).path : /^Record: (.+)$/m.exec(on.stdout)![1]!;
      const record = await readFile(path, 'utf8');
      expect(record).not.toContain('fake.person');
      expect(record).not.toContain('email=');
      expect(record).not.toContain('fixture-private-header');
      expect(record).not.toContain('1234567890123456');
      expect(record).toContain('(hidden)');
      expect(received()).toEqual([]);
    }
    const scenarios = join(outDir, 'private-suite');
    const output = join(outDir, 'private-suite-runs');
    await mkdir(scenarios);
    await writeFile(join(scenarios, 'private.yml'), await readFile(file, 'utf8'));
    const suite = await runCli(['suite', scenarios, '--site', site.url, '--out', output, '--json', '--read-only']);
    expect(suite.code, suite.stderr).toBe(0);
    const [name] = await readdir(output);
    const manifest = await readFile(join(output, name!, 'suite.json'), 'utf8');
    const htmlPath = join(outDir, 'private-report.html');
    const report = await runCli(['report', join(output, name!), '--html', htmlPath]);
    expect(report.code, report.stderr).toBe(0);
    const html = await readFile(htmlPath, 'utf8');
    expect(received()).toEqual([]);
    const cells = (JSON.parse(manifest) as { cells: { status: string; failed: { checks: string[] } }[] }).cells;
    expect(cells[0]).toMatchObject({ status: 'warn', failed: { checks: ['readOnlyBlocked'] } });
    expect(html).toContain('<span class="status">WARN</span><code>builtin: readOnlyBlocked</code>');
    expect(html).toContain('<tr><td>readOnlyBlocked</td><td>1</td><td>localhost</td></tr>');
    expect(html).not.toContain('/read-only/receive/');
    for (const text of [suite.stdout, manifest, html]) {
      expect(text).not.toContain('fake.person');
      expect(text).not.toContain('fixture-private-header');
      expect(text).not.toContain('1234567890123456');
    }
  }, 180_000);

  // O160-7
  test('a redirect that keeps the write is blocked, and its message names the destination without its query', async () => {
    const file = await scenarioFile('ro-307', '/read-only/allowed-307', '  - click: "#send"\n  - wait: 1s', '  readOnlyAllow:\n    - /read-only/hop\n');
    const on = await run(file, ['--read-only']);
    expect(on.code, on.stderr).toBe(0);
    expect(blockedFlags(on.records!)[0]!.detail).toContain(`POST 127.0.0.1${RECEIVE}`);
    expect(received()).toEqual([]);
    // The hop's Location carries a fake email query: it must appear nowhere the run writes.
    expect(on.stderr + on.stdout).not.toContain('fake.person');
    expect(on.stderr + on.stdout).not.toContain('email=');
    expect(await readFile(JSON.parse(on.stdout).path, 'utf8')).not.toContain('fake.person');
  }, 120_000);
});

describe('suite', () => {
  let dir: string;
  let scenarios: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(outDir, 'ro-suite-'));
    scenarios = join(dir, 'scenarios');
    await mkdir(scenarios);
    await writeFile(join(scenarios, 'form.yml'), 'start: /read-only/form\nsteps:\n  - click: "#send-own"\n  - wait: 1s\noptions:\n  seed: 1\n  allowUnknownDestination: true\n');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function suite(stores: { name: string; readOnly?: boolean }[], extra: string[]) {
    const port = new URL(site.url).port;
    const file = join(dir, 'stores.json');
    await writeFile(
      file,
      JSON.stringify({ storesSchemaVersion: 1, stores: stores.map((s, i) => ({ ...s, site: `http://${i === 0 ? 'localhost' : '127.0.0.1'}:${port}` })) }),
    );
    const out = join(dir, `runs-${extra.join('').replace(/\W/g, '') || 'plain'}`);
    const result = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, [join(root, 'dist/cli.js'), 'suite', scenarios, '--stores', file, '--out', out, '--json', ...extra], { cwd: root }, (error, stdout, stderr) => {
        resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr });
      });
    });
    const [name] = await readdir(out).catch(() => [] as string[]);
    const records: Record<string, RunRecords> = {};
    if (name) {
      for (const store of stores) records[store.name] = await readRun(join(out, name, `form.${store.name}.published.jsonl`)).catch(() => undefined as never);
    }
    return { ...result, records };
  }

  // O160-6
  test('--read-only blocks the post of every store', async () => {
    const r = await suite([{ name: 'a' }, { name: 'b' }], ['--read-only']);
    expect(r.code, r.stderr).toBe(2);
    expect(received()).toEqual([]);
    for (const name of ['a', 'b']) expect(blockedFlags(r.records[name]!)).toHaveLength(1);
  }, 180_000);

  test('a store with readOnly: true is blocked without the flag, and the other store posts as before', async () => {
    const r = await suite([{ name: 'a', readOnly: true }, { name: 'b' }], []);
    expect(received()).toEqual([write('shop', RECEIVE)]);
    expect(blockedFlags(r.records.a!)).toHaveLength(1);
    expect(r.records.a!.run.readOnly).toBe(true);
    expect(blockedFlags(r.records.b!)).toEqual([]);
    expect(r.records.b!.run.readOnly).toBeUndefined();
  }, 180_000);

  test('with neither, every store posts as on main', async () => {
    const r = await suite([{ name: 'a' }, { name: 'b' }], []);
    expect(received()).toEqual([write('shop', RECEIVE), write('shop', RECEIVE)]);
    for (const name of ['a', 'b']) expect(blockedFlags(r.records[name]!)).toEqual([]);
  }, 180_000);
  test('a read-only suite cell warns on a blocked background write and runs every step', async () => {
    await writeFile(join(scenarios, 'form.yml'), 'start: /read-only/background\nsteps:\n  - click: "#later"\n  - wait: 1s\noptions:\n  seed: 1\n  allowUnknownDestination: true\n');
    const r = await suite([{ name: 'a', readOnly: true }, { name: 'b' }], []);
    expect(r.code, r.stderr).toBe(0);
    const cells = (JSON.parse(r.stdout) as { cells: { status: string; failed: { checks: string[] } }[] }).cells;
    expect(cells[0]).toMatchObject({ status: 'warn', failed: { checks: ['readOnlyBlocked'] } });
    expect(cells[1]!.status).toBe('pass');
    expect(r.records.a!.steps).toHaveLength(3);
    expect(r.records.b!.steps).toHaveLength(3);
    expect(received()).toEqual([write('third', `${RECEIVE}-graphql`)]);
  }, 180_000);

});


describe('background writes in a read-only visit', () => {
  test('a blocked load-time fetch warns and later steps run; fail severity fails after all steps', async () => {
    const steps = '  - click: "#later"\n  - wait: 1s';
    const file = await scenarioFile('o180-background', '/read-only/background', steps, '', '[127.0.0.1]');
    const on = await run(file, ['--read-only']);
    expect(on.code, on.stderr).toBe(0);
    expect(on.records!.steps).toHaveLength(3);
    expect(site.receivedWrites).toEqual([]);
    expect(blockedFlags(on.records!)).toHaveLength(1);
    const summary = JSON.parse(on.stdout);
    expect(summary.results.find((r: { expectation: string }) => r.expectation === 'builtin: readOnlyBlocked')).toMatchObject({ pass: false, severity: 'warn', message: expect.stringContaining('127.0.0.1/read-only/receive-graphql POST x1') });
    expect(summary.readOnly.blocked).toBe(1);
    expect(summary.results.filter((r: { pass: boolean; severity: string }) => !r.pass && r.severity === 'warn')).toHaveLength(1);
    const strict = await run(await scenarioFile('o180-strict', '/read-only/background', steps, '  builtins:\n    readOnlyBlocked: fail\n', '[127.0.0.1]'), ['--read-only']);
    expect(strict.code, strict.stderr).toBe(1);
    expect(strict.records!.steps).toHaveLength(3);
    expect(site.receivedWrites).toEqual([]);
  }, 120_000);

  test('blocked load and locally answered pagehide write appear as separate counts', async () => {
    const file = await scenarioFile('o180-unload', '/read-only/background', '  - visit: /read-only/form\n  - wait: 1s');
    const on = await run(file, ['--read-only']);
    expect(on.code, on.stderr).toBe(0);
    expect(JSON.parse(on.stdout).readOnly).toEqual({ blocked: 1, answeredInPage: 1 });
    const text = await runCli(['run', file, '--site', site.url, '--out', outDir, '--read-only']);
    expect(text.stdout).toContain('Read-only: 1 write blocked, 1 answered in the page.');
    expect(text.stdout).toContain('Result: pass with 1 warning');
    expect(site.receivedWrites).toEqual([]);
  }, 120_000);

  test('site-origin Shopify telemetry is answered locally only in read-only mode', async () => {
    const file = await scenarioFile('o180-shopify', '/read-only/shopify', '  - click: "#beacon"\n  - wait: 1s');
    const off = await run(file);
    expect(off.code, off.stderr).toBe(0);
    const plain = JSON.parse(off.stdout) as { readOnly?: unknown; results: { expectation: string }[] };
    expect(plain).not.toHaveProperty('readOnly');
    expect(plain.results.some((r) => r.expectation === 'builtin: readOnlyBlocked')).toBe(false);
    expect(site.receivedWrites).toEqual(['shop POST /.well-known/shopify/monorail/unstable/produce_batch']);
    site.receivedWrites.length = 0;
    const on = await run(file, ['--read-only']);
    expect(on.code, on.stderr).toBe(0);
    expect(site.receivedWrites).toEqual([]);
    expect(blockedFlags(on.records!)).toEqual([]);
    expect(on.records!.requests.find((r) => r.url.includes('/.well-known/shopify/monorail/unstable/produce_batch'))?.outcome).toBe('stubbed');
    const fetchRun = await run(await scenarioFile('o180-fetch-telemetry', '/read-only/shopify', '  - click: "#fetch"\n  - wait: 1s'), ['--read-only']);
    expect(fetchRun.code, fetchRun.stderr).toBe(0);
    expect(fetchRun.records!.dataLayerEvents.find((e) => e.event === 'telemetry_status')?.args).toEqual([{ event: 'telemetry_status', status: 204 }]);
    expect(site.receivedWrites).toEqual([]);
    const controls = await run(await scenarioFile('o180-telemetry-controls', '/read-only/shopify', '  - click: "#other"\n  - click: "#different"\n  - wait: 1s'), ['--read-only']);
    expect(controls.code, controls.stderr).toBe(0);
    expect(blockedFlags(controls.records!)).toHaveLength(2);
    expect(blockedFlags(controls.records!).map((flag) => flag.detail)).toEqual(expect.arrayContaining([
      expect.stringContaining('POST 127.0.0.1/.well-known/shopify/monorail/unstable/produce_batch'),
      expect.stringContaining('POST localhost/read-only/receive-other'),
    ]));
    expect(site.receivedWrites).toEqual([]);
  }, 120_000);
});
