import { createIdentity, type Request } from '@tagreeve/core';
import { parseScenario } from '@tagreeve/expect';
import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TEST_LOOPBACK_IS_HOSTED_ENV, isGuardExemptHost, isLoopbackHost, isSensitiveField } from './guard.ts';
import {
  bannerConsentHandler,
  createCartCheck,
  fillValue,
  hasHandoff,
  playScenario,
  recordScenario,
  resolveSitePath,
  ServerContainerFailure,
  stderrPrint,
  stdinResolver,
  StepError,
} from './steps.ts';

const field = (over: Partial<Parameters<typeof isSensitiveField>[0]> = {}) => ({
  autocomplete: null,
  name: null,
  id: null,
  type: null,
  ...over,
});

test('only loopback hosts are loopback', () => {
  for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '::1', '[::1]']) expect(isLoopbackHost(host)).toBe(true);
  for (const host of ['example.com', 'localhost.example.com', '127.0.0.2', '10.0.0.1', '0.0.0.0', 'shop.localhost.com', '']) {
    expect(isLoopbackHost(host)).toBe(false);
  }
});

describe('the loopback-is-hosted test seam', () => {
  afterEach(() => {
    delete process.env[TEST_LOOPBACK_IS_HOSTED_ENV];
  });

  test('loopback hosts are exempt from the guards without the seam', () => {
    expect(isGuardExemptHost('localhost')).toBe(true);
    expect(isGuardExemptHost('example.com')).toBe(false);
  });

  test('with the seam only the value 1 turns loopback hosts into guarded ones, and no hosted host becomes exempt', () => {
    process.env[TEST_LOOPBACK_IS_HOSTED_ENV] = 'true';
    expect(isGuardExemptHost('localhost')).toBe(true);
    process.env[TEST_LOOPBACK_IS_HOSTED_ENV] = '1';
    for (const host of ['localhost', '127.0.0.1', '::1']) expect(isGuardExemptHost(host)).toBe(false);
    expect(isGuardExemptHost('example.com')).toBe(false);
  });
});

test('card and password fields are sensitive', () => {
  expect(isSensitiveField(field({ autocomplete: 'cc-number' }))).toBe(true);
  expect(isSensitiveField(field({ autocomplete: 'section-pay cc-csc' }))).toBe(true);
  expect(isSensitiveField(field({ type: 'password' }))).toBe(true);
  expect(isSensitiveField(field({ name: 'cardNumber' }))).toBe(true);
  expect(isSensitiveField(field({ id: 'CVV' }))).toBe(true);
  expect(isSensitiveField(field({ name: 'iban' }))).toBe(true);
  expect(isSensitiveField(field({ id: 'user-password' }))).toBe(true);
});

test('ordinary fields are not sensitive', () => {
  expect(isSensitiveField(field({ autocomplete: 'email', name: 'email', id: 'email', type: 'email' }))).toBe(false);
  expect(isSensitiveField(field({ autocomplete: 'address-line1', id: 'address1' }))).toBe(false);
  expect(isSensitiveField(field())).toBe(false);
});

test('fill uses identity fields by name and other values as written', () => {
  const identity = createIdentity(7);
  expect(fillValue('email', identity)).toBe(identity.email);
  expect(fillValue('country', identity)).toBe('US');
  expect(fillValue('SE', identity)).toBe('SE');
  expect(fillValue('4242424242424242', identity)).toBe('4242424242424242');
});

test('visit paths resolve against the site with vars and cannot leave it', () => {
  expect(resolveSitePath('/products/{p}', 'http://localhost:3000', { p: 'tee' })).toBe('http://localhost:3000/products/tee');
  expect(resolveSitePath('cart', 'http://localhost:3000/shop/', {})).toBe('http://localhost:3000/shop/cart');
  expect(() => resolveSitePath('https://elsewhere.example.com/', 'http://localhost:3000', {})).toThrow(/leaves the site/);
  expect(() => resolveSitePath('//elsewhere.example.com/', 'http://localhost:3000', {})).toThrow(/leaves the site/);
});

test('a visit path fills a nested variable fully', () => {
  expect(resolveSitePath('{path}', 'http://localhost:3000', { path: '/p/{x}', x: 'tee' })).toBe('http://localhost:3000/p/tee');
});

test('a visit path gives the same URL for the starts of real scenario files, and keeps an undeclared name', async () => {
  const read = async (name: string) => parseScenario(await readFile(new URL(`../../../e2e/scenarios/${name}`, import.meta.url), 'utf8'));
  const tiles = await read('tiles-role.yml');
  expect(resolveSitePath(tiles.start, 'http://localhost:3000', tiles.vars)).toBe('http://localhost:3000/tiles?theme=radio');
  const server = await read('server-container.yml');
  expect(resolveSitePath(server.start, 'http://localhost:3000', server.vars)).toBe('http://localhost:3000/server-container?email=&extra=0');
  expect(Object.hasOwn({ p: 'x' }, 'nope')).toBe(false);
  expect(resolveSitePath('/p/{nope}', 'http://localhost:3000', { p: 'x' })).toBe('http://localhost:3000/p/%7Bnope%7D');
});

test('hasHandoff is true only for a scenario with a handoff step', () => {
  expect(hasHandoff(parseScenario('start: /\nsteps:\n  - click: a\n'))).toBe(false);
  expect(hasHandoff(parseScenario('start: /\nsteps:\n  - click: a\n  - handoff: Pay\n'))).toBe(true);
});

test('a scenario with a handoff launches headed with the Done control and one without does not', async () => {
  const launched: (boolean | undefined)[] = [];
  const overlay: (boolean | undefined)[] = [];
  const launch = (options: { headed?: boolean; handoffOverlay?: boolean }) => {
    launched.push(options.headed);
    overlay.push(options.handoffOverlay);
    return Promise.reject(new Error('stop'));
  };
  const base = { networkMode: 'stub' as const, outDir: 'unused', site: 'http://localhost', launch: launch as never };
  await recordScenario({ ...base, parsed: parseScenario('start: /\nsteps:\n  - handoff: Pay\n') }).catch(() => undefined);
  await recordScenario({ ...base, parsed: parseScenario('start: /\n') }).catch(() => undefined);
  expect(launched).toEqual([true, false]);
  expect(overlay).toEqual([true, false]);
});

const request = (over: Partial<Request>): Request =>
  ({ method: 'GET', url: 'http://localhost/', postData: null, ...over }) as Request;
const dl = (event: string | null) => ({ event }) as never;

describe('the default cart check', () => {
  const check = (
    requests: Request[],
    events: ReturnType<typeof dl>[] = [],
    responses: { requestId: string; status: number }[] = requests.map((r) => ({ requestId: r.id, status: 200 })),
    pattern?: string,
  ) => createCartCheck(pattern)({ requests, responses: responses as never, dataLayerEvents: events });

  test('wants a cart write, a cart mutation or an add_to_cart event', () => {
    expect(check([])).toBe(false);
    expect(check([request({ url: 'https://shop.example.com/cart.js' })])).toBe(false);
    expect(check([request({ method: 'POST', url: 'https://shop.example.com/cart.js' })])).toBe(false);
    expect(check([request({ method: 'POST', url: 'https://shop.example.com/cart/add.js' })])).toBe(true);
    expect(check([request({ method: 'POST', url: 'https://shop.example.com/cart/clear' })])).toBe(false);
    expect(check([request({ method: 'POST', url: 'https://shop.example.com/api/graphql', postData: '{"query":"mutation { cartLinesAdd }"}' })])).toBe(true);
    expect(check([request({ method: 'POST', url: 'https://shop.example.com/api/graphql', postData: '{"query":"mutation { cartCreate }"}' })])).toBe(true);
    expect(check([], [dl('page_view')])).toBe(false);
    expect(check([], [dl('add_to_cart')])).toBe(true);
  });

  test('knows WooCommerce, Magento, Hydrogen and GET adds', () => {
    expect(check([request({ method: 'POST', url: 'https://shop.example.com/?wc-ajax=add_to_cart' })])).toBe(true);
    expect(check([request({ method: 'POST', url: 'https://shop.example.com/checkout/cart/add/uenc/abc/product/7/' })])).toBe(true);
    expect(check([request({ method: 'POST', url: 'https://shop.example.com/cart' })])).toBe(true);
    expect(check([request({ method: 'GET', url: 'https://shop.example.com/cart' })])).toBe(false);
    expect(check([request({ method: 'GET', url: 'https://shop.example.com/cart/add?id=7' })])).toBe(true);
    expect(check([request({ method: 'GET', url: 'https://shop.example.com/cart/change?id=7' })])).toBe(false);
  });

  test('wants a recorded 2xx response', () => {
    const add = request({ id: 'req_1' as Request['id'], method: 'POST', url: 'https://shop.example.com/cart/add.js' });
    expect(check([add], [], [{ requestId: 'req_1', status: 422 }])).toBe(false);
    expect(check([add], [], [{ requestId: 'req_1', status: 200 }])).toBe(true);
    expect(check([add], [], [{ requestId: 'req_1', status: 302 }])).toBe(true);
    expect(check([add], [], [{ requestId: 'req_1', status: 500 }])).toBe(false);
    expect(check([add], [], [])).toBe(false);
    expect(check([add], [], [{ requestId: 'other', status: 200 }])).toBe(false);
  });

  test('takes a scenario pattern on top', () => {
    const custom = request({ method: 'POST', url: 'https://shop.example.com/api/basket/items' });
    expect(check([custom])).toBe(false);
    expect(check([custom], [], undefined, '/api/basket/')).toBe(true);
  });
});

test('a StepError from a run with a GTM override does not repeat the gtmAuth', async () => {
  const auth = 'pwfake-auth-0001';
  const recorder = {
    site: 'http://localhost',
    setIdentity: () => undefined,
    takeReadOnlyFailure: () => undefined,
    beginStep: () => ({}),
    endStep: () => undefined,
    close: () => Promise.resolve({ path: 'unused', records: {} }),
    context: { pages: () => [{ goto: () => Promise.reject(new Error(`page.goto: net::ERR_FAILED at http://localhost/?gtm_auth=${auth}`)) }] },
  };
  const options = {
    networkMode: 'stub' as const,
    outDir: 'unused',
    site: 'http://localhost',
    parsed: parseScenario('start: /\n'),
    launch: (() => Promise.resolve(recorder)) as never,
  };
  const failure = (o: Parameters<typeof recordScenario>[0]) =>
    recordScenario(o).then(
      () => new Error('no error'),
      (e: Error) => e,
    );
  const plain = await failure(options);
  expect(plain.message).toContain(auth);
  const scrubbed = await failure({ ...options, gtmOverride: { container: 'GTM-PWTEST1', gtmAuth: auth, gtmPreview: 'env-99' } });
  expect(scrubbed.name).toBe('StepError');
  expect(scrubbed.message).not.toContain(auth);
  expect(scrubbed.stack ?? '').not.toContain(auth);
});

test('a value typed into a password field by any selector is not kept in the run identity', async () => {
  const saved: unknown[] = [];
  const locator = (type: string) => ({
    first: () => ({
      evaluate: () => Promise.resolve({ tag: 'input', host: 'localhost', fields: [{ autocomplete: null, name: 'pass', id: 'x', type }] }),
      fill: () => Promise.resolve(),
    }),
  });
  const page = {
    goto: () => Promise.resolve(),
    locator: (selector: string) => locator(selector === '#pw' ? 'password' : 'text'),
  };
  const recorder = {
    site: 'http://localhost',
    setIdentity: (i: unknown) => saved.push(structuredClone(i)),
    takeReadOnlyFailure: () => undefined,
    beginStep: () => ({}),
    endStep: () => undefined,
    checkpoint: () => Promise.resolve(),
    context: { pages: () => [page] },
  };
  const scenario = parseScenario('start: /\nsteps:\n  - fill:\n      "#pw": secret-fake-value\n      "#note": Berlin\n');
  const identity = await playScenario(recorder as never, scenario, { seed: 1 });
  expect(identity.extra).toEqual(['Berlin']);
  expect(JSON.stringify(saved.at(-1))).not.toContain('secret-fake-value');
});

test('a password value is never saved in the identity when the run fails at or before the fill', async () => {
  const saved: unknown[] = [];
  const page = (host: string, clickFails: boolean) => ({
    goto: () => Promise.resolve(),
    locator: (selector: string) => ({
      first: () => ({
        click: () => (clickFails ? Promise.reject(new Error('click timeout')) : Promise.resolve()),
        evaluate: () =>
          Promise.resolve({ tag: 'input', host, fields: [{ autocomplete: null, name: 'pass', id: 'x', type: selector === '#pw' ? 'password' : 'text' }] }),
        fill: () => Promise.resolve(),
      }),
    }),
  });
  const play = (host: string, clickFails: boolean, yaml: string) => {
    const recorder = {
      site: `https://${host}`,
      setIdentity: (i: unknown) => saved.push(structuredClone(i)),
      takeReadOnlyFailure: () => undefined,
      beginStep: () => ({}),
      endStep: () => undefined,
      checkpoint: () => Promise.resolve(),
      context: { pages: () => [page(host, clickFails)] },
    };
    return playScenario(recorder as never, parseScenario(yaml), { seed: 1 });
  };
  await expect(play('shop.example.com', false, 'start: /\nsteps:\n  - fill:\n      "#pw": secret-fake-value\n')).rejects.toThrow(/password field/);
  await expect(
    play('localhost', true, 'start: /\nsteps:\n  - click: "#go"\n  - fill:\n      "#pw": secret-fake-value\n'),
  ).rejects.toThrow(/click timeout/);
  expect(saved.length).toBeGreaterThan(0);
  expect(JSON.stringify(saved)).not.toContain('secret-fake-value');
});

describe('optional fill on a fake page', () => {
  const play = (present: boolean, fillError?: Error) => {
    const record: { skippedFields?: string[] } = {};
    const page = {
      goto: () => Promise.resolve(),
      locator: () => ({
        first: () => ({
          waitFor: () => (present ? Promise.resolve() : Promise.reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))),
          evaluate: () => Promise.resolve({ tag: 'input', host: 'localhost', fields: [{ autocomplete: null, name: 'phone', id: 'phone', type: 'tel' }] }),
          fill: () => (fillError ? Promise.reject(fillError) : Promise.resolve()),
        }),
      }),
    };
    const recorder = {
      site: 'http://localhost',
      setIdentity: () => undefined,
      takeReadOnlyFailure: () => undefined,
      beginStep: () => record,
      endStep: () => undefined,
      checkpoint: () => Promise.resolve(),
      context: { pages: () => [page] },
    };
    const yaml = 'start: /\nsteps:\n  - fill:\n      "#phone": { value: phone, optional: true }\noptions: { optionalTimeout: 300ms }\n';
    return { record, done: playScenario(recorder as never, parseScenario(yaml), { seed: 1 }) };
  };

  test('an absent optional field is skipped and recorded', async () => {
    const { record, done } = play(false);
    await done;
    expect(record.skippedFields).toEqual(['#phone']);
  });

  test('a present but disabled optional field still fails and is not recorded as skipped', async () => {
    const { record, done } = play(true, new Error('element is not enabled'));
    await expect(done).rejects.toThrow(/not enabled/);
    expect(record.skippedFields).toBeUndefined();
  });
});

describe('select and locator steps on a fake page', () => {
  const options = [
    { value: '', label: 'Choose' },
    { value: 'DE', label: 'Germany' },
    { value: 'SE', label: 'Sweden' },
  ];
  const selectPage = (host: string, over: { autocomplete?: string; stays?: number } = {}) => {
    let selected = 0;
    const field = {
      evaluate: (fn: (el: unknown) => unknown) => {
        const source = fn.toString();
        if (source.includes('tagName')) {
          return Promise.resolve({ tag: 'select', host, fields: [{ autocomplete: over.autocomplete ?? null, name: 'countryCode', id: null, type: null }] });
        }
        if (source.includes('selectedIndex')) return Promise.resolve({ index: selected, label: options[selected]!.label });
        return Promise.resolve(options);
      },
      selectOption: (arg: { index: number }) => {
        selected = over.stays ?? arg.index;
        return Promise.resolve([]);
      },
    };
    return { goto: () => Promise.resolve(), locator: () => ({ first: () => field }) };
  };
  const play = (page: unknown, yaml: string, extras: Partial<Record<string, unknown>> = {}, playOptions: Record<string, unknown> = {}) => {
    const saved: { extra?: string[] }[] = [];
    const recorder = {
      site: 'https://shop.example.com',
      setIdentity: (i: { extra?: string[] }) => saved.push(structuredClone(i)),
      takeReadOnlyFailure: () => undefined,
      beginStep: () => ({}),
      endStep: () => undefined,
      checkpoint: () => Promise.resolve(),
      context: { pages: () => [page] },
      ...extras,
    };
    return playScenario(recorder as never, parseScenario(yaml), { seed: 1, ...playOptions }).then((identity) => ({ identity, saved }));
  };
  const select = (value: string) => `start: /\nsteps:\n  - select: { "select[name=countryCode]": ${value} }\n`;

  test('chooses by value, then by label, and adds both to the run identity extras', async () => {
    const byValue = await play(selectPage('shop.example.com'), select('DE'));
    expect(byValue.identity.extra).toEqual(['DE', 'Germany']);
    const byLabel = await play(selectPage('shop.example.com'), select('Sweden'));
    expect(byLabel.identity.extra).toEqual(['SE', 'Sweden']);
    expect(byLabel.saved.at(-1)?.extra).toEqual(['SE', 'Sweden']);
  });

  test('fails when no option matches and when the value is not applied', async () => {
    await expect(play(selectPage('shop.example.com'), select('FR'))).rejects.toThrow(/no option with value or label "FR"/);
    await expect(play(selectPage('shop.example.com', { stays: 0 }), select('DE'))).rejects.toThrow('value not applied (still: Choose)');
  });

  test('a card select is refused on a hosted host and allowed on a loopback host', async () => {
    const card = { autocomplete: 'cc-exp-month' };
    await expect(play(selectPage('shop.example.com', card), select('DE'))).rejects.toThrow(/card or password field. Payments and log-ins must be handoff/);
    const local = await play(selectPage('localhost', card), select('DE'));
    expect(local.identity.extra).toBeUndefined();
  });

  test('an any locator records the index used, and a role locator maps to getByRole', async () => {
    const records: { locator?: number }[] = [];
    const clicked: string[] = [];
    const page = {
      goto: () => Promise.resolve(),
      locator: (selector: string) => ({
        count: () => Promise.resolve(selector === 'text=Two' ? 1 : 0),
        first: () => ({ click: () => (clicked.push(selector), Promise.resolve()) }),
      }),
      getByRole: (role: string, o: { name: string }) => ({ first: () => ({ click: () => (clicked.push(`${role}:${o.name}`), Promise.resolve()) }) }),
    };
    const yaml = "start: /\nsteps:\n  - click: { any: ['#one', 'text=Two'] }\n  - click: { role: radio, name: One }\n";
    await play(page, yaml, {
      takeReadOnlyFailure: () => undefined,
      beginStep: () => {
        const record = {};
        records.push(record);
        return record;
      },
    });
    expect(clicked).toEqual(['text=Two', 'radio:One']);
    expect(records.map((r) => r.locator)).toEqual([undefined, 1, undefined]);
  });

  test('a form lookup that never settles does not hold the click', async () => {
    let clicked = false;
    const page = {
      goto: () => Promise.resolve(),
      locator: () => ({
        count: () => Promise.resolve(1),
        first: () => ({ evaluateHandle: () => new Promise(() => {}), click: () => ((clicked = true), Promise.resolve()) }),
      }),
    };
    const started = Date.now();
    await play(page, 'start: /\nsteps:\n  - click: "#go"\n', {}, { actionTimeoutMs: 5000 });
    expect(clicked).toBe(true);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  describe('the form that a click remembers for the next wait', () => {
    class FakeButton {
      constructor(
        public form: unknown,
        public type = 'submit',
      ) {}
    }
    class FakeInput {
      constructor(
        public form: unknown,
        public type: string,
      ) {}
    }
    const FORM = { fake: 'form' };
    const SUBMIT_CONTROLS = 'button, input[type=submit], input[type=image]';

    // The page's click targets run the real in-page function against a fake element; `inside` is what closest() finds.
    const run = async (clicks: { inside: FakeButton | FakeInput | null }[]) => {
      vi.stubGlobal('HTMLButtonElement', FakeButton);
      vi.stubGlobal('HTMLInputElement', FakeInput);
      const selectors: string[] = [];
      const evaluated: unknown[] = [];
      const looked: unknown[] = [];
      const disposed: unknown[] = [];
      let index = 0;
      const page = {
        goto: () => Promise.resolve(),
        url: () => 'https://shop.example.com/cart',
        evaluate: (_fn: unknown, arg: { form: unknown }) => (evaluated.push(arg.form), Promise.resolve([])),
        locator: () => ({
          count: () => Promise.resolve(1),
          first: () => {
            const click = clicks[index++]!;
            return {
              evaluateHandle: (fn: (el: unknown) => unknown) => {
                const result = fn({ closest: (selector: string) => (selectors.push(selector), click.inside) });
                looked.push(result);
                return Promise.resolve({ asElement: () => result, dispose: () => (disposed.push(result), Promise.resolve()), evaluate: () => Promise.resolve(true), form: result });
              },
              click: () => Promise.resolve(),
            };
          },
        }),
      };
      const yaml = `start: /\nsteps:\n${clicks.map(() => '  - click: "#go"\n').join('')}  - wait: { url: "/thank-you" }\n`;
      const error = await play(page, yaml, { context: { pages: () => [page] }, wait: (ms: number) => new Promise((r) => setTimeout(r, ms)) }, { actionTimeoutMs: 300 }).then(
        () => '',
        (e: Error) => e.message,
      );
      return { selectors, evaluated, looked, disposed, error };
    };

    afterEach(() => vi.unstubAllGlobals());

    test('a click inside a submit button remembers the form of the button', async () => {
      const { selectors, evaluated, error } = await run([{ inside: new FakeButton(FORM) }]);
      expect(error).toContain('page did not reach');
      expect(selectors).toEqual([SUBMIT_CONTROLS]);
      expect(evaluated).toHaveLength(1);
      expect(evaluated[0]).toMatchObject({ form: FORM });
    });

    test.each([
      ['a button of type button', () => new FakeButton(FORM, 'button'), false],
      ['a button of type reset', () => new FakeButton(FORM, 'reset'), false],
      ['an input of type image', () => new FakeInput(FORM, 'image'), true],
      ['an input of type submit', () => new FakeInput(FORM, 'submit'), true],
    ])('a click inside %s', async (_name, make, remembered) => {
      const { evaluated, error } = await run([{ inside: make() }]);
      expect(error).toContain('page did not reach');
      expect(evaluated).toHaveLength(1);
      if (remembered) expect(evaluated[0]).toMatchObject({ form: FORM });
      else expect(evaluated[0]).toBeNull();
    });

    test('a click in no submit control after a submit click makes the next wait pass no form', async () => {
      const { evaluated, looked, disposed, error } = await run([{ inside: new FakeButton(FORM) }, { inside: null }]);
      expect(looked).toEqual([FORM, null]);
      expect(disposed[0]).toBe(FORM);
      expect(error).toContain('page did not reach');
      expect(evaluated).toEqual([null]);
    });
  });

  test('an any locator and the click after it share one step timeout', async () => {
    const started = Date.now();
    let clickTimeout = 0;
    const page = {
      goto: () => Promise.resolve(),
      locator: () => ({
        count: () => Promise.resolve(Date.now() - started > 300 ? 1 : 0),
        first: () => ({ click: (o: { timeout: number }) => ((clickTimeout = o.timeout), Promise.resolve()) }),
      }),
    };
    await play(page, "start: /\nsteps:\n  - click: { any: ['#late'] }\n", {}, { actionTimeoutMs: 1000 });
    expect(clickTimeout).toBeLessThan(1000);
    expect(clickTimeout).toBeGreaterThan(0);
  });

  describe('wait: { url }', () => {
    const waitPage = (reachedAfterMs: number) => {
      const started = Date.now();
      return { goto: () => Promise.resolve(), url: () => (Date.now() - started >= reachedAfterMs ? 'https://shop.example.com/thank-you-late' : 'https://shop.example.com/cart') };
    };
    const wait = (page: unknown, timeoutMs: number) => {
      const started = Date.now();
      const yaml = 'start: /\nsteps:\n  - wait: { url: "/thank-you-late" }\n';
      return play(page, yaml, { context: { pages: () => [page] }, wait: (ms: number) => new Promise((r) => setTimeout(r, ms)) }, { actionTimeoutMs: timeoutMs }).then(() => Date.now() - started);
    };

    test('blocks until a page reaches the path', async () => {
      expect(await wait(waitPage(400), 3000)).toBeGreaterThanOrEqual(350);
    });

    test('fails with the glob and the timeout when the page never gets there', async () => {
      await expect(wait(waitPage(60_000), 300)).rejects.toThrow(/page did not reach \/thank-you-late within /);
    });

    test('appends the blocking controls to the timeout message', async () => {
      const page = { ...waitPage(60_000), evaluate: () => Promise.resolve([{ kind: 'checkbox', name: 'I agree to the terms and conditions', reason: 'required, not ticked' }]) };
      await expect(wait(page, 300)).rejects.toThrow(
        /page did not reach \/thank-you-late within \S+\. Blocking controls: checkbox "I agree to the terms and conditions" \(required, not ticked\)\.$/,
      );
    });

    test('keeps the message as it was when no control blocks', async () => {
      const page = { ...waitPage(60_000), evaluate: () => Promise.resolve([]) };
      await expect(wait(page, 300)).rejects.toThrow(/page did not reach \/thank-you-late within \S+$/);
    });
  });

  test('a locator timeout lists the controls, and not during a handoff', async () => {
    const timeout = Object.assign(new Error('locator.click: Timeout 10ms exceeded.\nCall log: ...'), { name: 'TimeoutError' });
    const page = {
      goto: () => Promise.resolve(),
      getByRole: () => ({ first: () => ({ click: () => Promise.reject(timeout) }) }),
      locator: () => ({ ariaSnapshot: () => Promise.resolve('- button "White (01)"\n- button "Black (02)"') }),
    };
    const yaml = 'start: /\nsteps:\n  - click: { role: radio, name: "White (01)" }\n';
    const failure = await play(page, yaml).then(
      () => '',
      (e: Error) => e.message,
    );
    expect(failure).toBe('step "click-1": locator.click: Timeout 10ms exceeded. No radio controls on the page. Controls on the page: button "White (01)", button "Black (02)".');
    const inHandoff = await play(page, yaml, { handoff: { state: () => ({ waiting: true, text: '' }) } }).then(
      () => '',
      (e: Error) => e.message,
    );
    expect(inHandoff).toBe('step "click-1": locator.click: Timeout 10ms exceeded.');
  });

  test('an addToCart timeout lists the controls, and not during a handoff', async () => {
    const timeout = Object.assign(new Error('locator.click: Timeout 10ms exceeded.\nCall log: ...'), { name: 'TimeoutError' });
    const target = { click: () => Promise.reject(timeout) };
    const page = {
      goto: () => Promise.resolve(),
      locator: () => ({ first: () => target, ariaSnapshot: () => Promise.resolve('- button "White (01)"\n- button "Black (02)"') }),
    };
    const yaml = 'start: /\nsteps:\n  - addToCart: "#pw-missing"\n';
    const failure = await play(page, yaml).then(
      () => '',
      (e: Error) => e.message,
    );
    expect(failure).toBe('step "addToCart-1": locator.click: Timeout 10ms exceeded. Controls on the page: button "White (01)", button "Black (02)".');
    const inHandoff = await play(page, yaml, { handoff: { state: () => ({ waiting: true, text: '' }) } }).then(
      () => '',
      (e: Error) => e.message,
    );
    expect(inHandoff).toBe('step "addToCart-1": locator.click: Timeout 10ms exceeded.');
  });

  test('an addToCart timeout lists buttons first, a click on a CSS selector keeps page order', async () => {
    const timeout = Object.assign(new Error('locator.click: Timeout 10ms exceeded.\nCall log: ...'), { name: 'TimeoutError' });
    const target = { click: () => Promise.reject(timeout) };
    const snapshot = '- link "Home"\n- button "Buy"';
    const page = { goto: () => Promise.resolve(), locator: () => ({ first: () => target, ariaSnapshot: () => Promise.resolve(snapshot) }) };
    const fail = (yaml: string) => play(page, yaml).then(() => '', (e: Error) => e.message);
    expect(await fail('start: /\nsteps:\n  - addToCart: "#pw-missing"\n')).toBe('step "addToCart-1": locator.click: Timeout 10ms exceeded. Controls on the page: button "Buy", link "Home".');
    expect(await fail('start: /\nsteps:\n  - click: "#pw-missing"\n')).toBe('step "click-1": locator.click: Timeout 10ms exceeded. Controls on the page: link "Home", button "Buy".');
  });
});

describe('a server container that did not run', () => {
  const written = { path: 'run.jsonl', records: { run: {} } };
  const fake = (containerFailure: unknown, afterClose?: unknown) => {
    const recorder: Record<string, unknown> = {
      site: 'http://localhost',
      containerFailure,
      setIdentity: () => undefined,
      takeReadOnlyFailure: () => undefined,
      beginStep: () => ({}),
      endStep: () => undefined,
      checkpoint: () => Promise.resolve(),
      close: () => {
        if (afterClose) recorder.containerFailure = afterClose;
        return Promise.resolve(written);
      },
      context: { pages: () => [{ goto: () => Promise.resolve() }] },
    };
    return recorder;
  };
  const options = (recorder: unknown) => ({
    networkMode: 'server' as const,
    outDir: 'unused',
    site: 'http://localhost',
    parsed: parseScenario('start: /\n'),
    launch: (() => Promise.resolve(recorder)) as never,
  });

  test('a failure at launch throws ServerContainerFailure with the written run and plays no step', async () => {
    const recorder = fake({ errorClass: 'imageMissing', message: 'The image is not available.' });
    recorder.beginStep = () => {
      throw new Error('played a step');
    };
    const error = await recordScenario(options(recorder)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerContainerFailure);
    expect((error as ServerContainerFailure).message).toBe('The image is not available.');
    expect((error as ServerContainerFailure).run).toBe(written);
  });

  test('a container that ended during the run throws ServerContainerFailure after the run is written', async () => {
    const recorder = fake(undefined, { errorClass: 'exited', message: 'The server container ended during the run.' });
    const error = await recordScenario(options(recorder)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerContainerFailure);
    expect((error as ServerContainerFailure).run).toBe(written);
  });

  test('a run whose container stayed up returns the result', async () => {
    await expect(recordScenario(options(fake(undefined)))).resolves.toBe(written);
  });
});

// A block during close is counted in the written run and does not fail it.
describe('a read-only block while the browser closes', () => {
  const written = { path: 'run.jsonl', records: { run: {} } };
  const auth = 'pwfake-auth-0002';
  const fake = (afterClose: string | undefined) => {
    let closed = false;
    return {
      site: 'http://localhost',
      containerFailure: undefined,
      setIdentity: () => undefined,
      takeReadOnlyFailure: () => (closed ? afterClose : undefined),
      beginStep: () => ({}),
      endStep: () => undefined,
      checkpoint: () => Promise.resolve(),
      close: () => {
        closed = true;
        return Promise.resolve(written);
      },
      context: { pages: () => [{ goto: () => Promise.resolve() }] },
    };
  };
  const play = (recorder: unknown, extra: object = {}) =>
    recordScenario({ networkMode: 'stub', outDir: 'unused', site: 'http://localhost', parsed: parseScenario('start: /\nsteps:\n  - checkpoint: done\n'), launch: (() => Promise.resolve(recorder)) as never, ...extra });

  test('a block seen after close returns the written run', async () => {
    await expect(play(fake('read-only mode blocked POST forms.example.test/send'))).resolves.toBe(written);
  });

  test('a block during close with a GTM override still returns the written run', async () => {
    await expect(play(fake(`read-only mode blocked POST forms.example.test/${auth}`), { gtmOverride: { container: 'GTM-PWTEST1', gtmAuth: auth, gtmPreview: 'env-99' } })).resolves.toBe(written);
  });

  test('a run with no block returns the result', async () => {
    await expect(play(fake(undefined))).resolves.toBe(written);
  });
});

describe('mutatePushes', () => {
  const recorderFor = (mutatedPushes: number | undefined, added: unknown[]) => ({
    site: 'http://localhost',
    containerFailure: undefined,
    setIdentity: () => undefined,
    beginStep: () => ({}),
    takeReadOnlyFailure: () => undefined,
    endStep: () => undefined,
    checkpoint: () => Promise.resolve(),
    addPushMutation: (rule: unknown) => {
      added.push(rule);
      return Promise.resolve();
    },
    close: () => Promise.resolve({ path: 'run.jsonl', records: { run: { mutatedPushes } } }),
    context: { pages: () => [{ goto: () => Promise.resolve() }] },
  });
  const play = (recorder: unknown, warn: (text: string) => void) =>
    recordScenario({
      networkMode: 'stub',
      outDir: 'unused',
      site: 'http://localhost',
      parsed: parseScenario("start: /\nsteps:\n  - mutatePushes: { event: purchase, set: { 'a.b[*].c': 1 } }\n"),
      launch: (() => Promise.resolve(recorder)) as never,
      warn,
    });

  test('a run that failed after the step with a written count of 0 warns too, and one with no count does not', async () => {
    const warned: string[] = [];
    const failing = (recorder: unknown, warn: (text: string) => void) =>
      recordScenario({
        networkMode: 'stub',
        outDir: 'unused',
        site: 'http://localhost',
        parsed: parseScenario('start: /\nsteps:\n  - mutatePushes: { drop: [a] }\n  - evaluate: x\n'),
        launch: (() => Promise.resolve(recorder)) as never,
        warn,
      }).catch((e: unknown) => e);
    const broken = (recorder: ReturnType<typeof recorderFor>) => ({ ...recorder, context: { pages: () => [{ goto: () => Promise.resolve(), evaluate: () => Promise.reject(new Error('boom')) }] } });
    expect(await failing(broken(recorderFor(0, [])), (t) => warned.push(t))).toBeInstanceOf(StepError);
    expect(warned).toHaveLength(1);
    warned.length = 0;
    expect(await failing(broken(recorderFor(undefined, [])), (t) => warned.push(t))).toBeInstanceOf(StepError);
    expect(warned).toEqual([]);
  });

  test('the recorder is launched for mutation only when the scenario has the step', async () => {
    const launched: Record<string, unknown>[] = [];
    const launch = (options: Record<string, unknown>) => (launched.push(options), Promise.resolve(recorderFor(undefined, [])));
    const base = { networkMode: 'stub' as const, outDir: 'unused', site: 'http://localhost', launch: launch as never };
    await recordScenario({ ...base, parsed: parseScenario('start: /\nsteps:\n  - mutatePushes: { drop: [a] }\n') });
    await recordScenario({ ...base, parsed: parseScenario('start: /\n') });
    expect(launched.map((o) => o.mutatePushes)).toEqual([true, undefined]);
  });

  test('the step hands the compiled rule to the recorder', async () => {
    const added: unknown[] = [];
    await play(recorderFor(1, added), () => undefined);
    expect(added).toEqual([{ event: 'purchase', rename: [], drop: [], set: [{ path: [{ key: 'a', each: false }, { key: 'b', each: true }, { key: 'c', each: false }], value: 1 }] }]);
  });

  test('a run whose rules changed no push warns, and one that changed a push does not', async () => {
    const warned: string[] = [];
    await play(recorderFor(0, []), (t) => warned.push(t));
    expect(warned).toEqual(["mutatePushes changed no push, so the pushes in this run are the page's own."]);
    warned.length = 0;
    await play(recorderFor(2, []), (t) => warned.push(t));
    expect(warned).toEqual([]);
  });
});

describe('handoff text streams', () => {
  test('stdinResolver writes its prompt to the stream it is given', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on('data', (c) => chunks.push(String(c)));
    const done = stdinResolver('text', new AbortController().signal, { input, output });
    input.write('\n');
    await done;
    expect(chunks.join('')).toContain('Press Enter when done.');
  });

  test('stdinResolver prompts on stderr by default, not stdout', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    try {
      const controller = new AbortController();
      const done = stdinResolver('text', controller.signal);
      await new Promise((resolve) => setTimeout(resolve, 20));
      controller.abort();
      await done;
      expect(err.mock.calls.map((c) => String(c[0])).join('')).toContain('Press Enter when done.');
      expect(out).not.toHaveBeenCalled();
    } finally {
      err.mockRestore();
      out.mockRestore();
    }
  });

  test('the default print writes to stderr, not stdout', () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    try {
      stderrPrint('Handoff: x');
      expect(err).toHaveBeenCalledWith('Handoff: x\n');
      expect(out).not.toHaveBeenCalled();
    } finally {
      err.mockRestore();
      out.mockRestore();
    }
  });
});

describe('the addToCart failure message', () => {
  const SHOP = 'https://shop.example.com';
  const answered = async (
    requests: Request[],
    responses: { requestId: string; status: number }[],
    scenarioYaml = 'start: /\nsteps:\n  - addToCart: "#add"\n',
  ): Promise<string> => {
    const page = { goto: () => Promise.resolve(), locator: () => ({ first: () => ({ click: () => Promise.resolve() }) }) };
    const recorder = {
      site: SHOP,
      setIdentity: () => undefined,
      takeReadOnlyFailure: () => undefined,
      beginStep: () => ({}),
      endStep: () => undefined,
      checkpoint: () => Promise.resolve(),
      context: { pages: () => [page] },
      wait: () => Promise.resolve(),
      stepActivity: () => ({ requests, responses, dataLayerEvents: [] }),
    };
    const scenario = parseScenario(scenarioYaml);
    const error = await playScenario(recorder as never, scenario, { seed: 1, cartTimeoutMs: 50 }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(StepError);
    return (error as Error).message;
  };
  const post = (id: `req_${string}`, path: string, over: Partial<Request> = {}) => request({ id, method: 'POST', url: `${SHOP}${path}`, ...over });

  test('names the status and the path, and marks a 429', async () => {
    const message429 = await answered([post('req_1', '/cart/add.js')], [{ requestId: 'req_1', status: 429 }]);
    expect(message429).toContain('click did not add to cart: the store answered 429 (rate limited) to /cart/add.js');
    const message500 = await answered([post('req_1', '/cart/add.js')], [{ requestId: 'req_1', status: 500 }]);
    expect(message500).toContain('click did not add to cart: the store answered 500 to /cart/add.js');
    expect(message500).not.toContain('rate limited');
  });

  test('keeps only the pathname, with value-like segments read as (other)', async () => {
    const url = `${SHOP}/checkout/cart/add/product/12345678?form_key=PWFAKEKEY01`;
    const input = post('req_1', '/', { url, postData: 'id=PWFAKE-BODY-0001' });
    expect(input.url).toContain('12345678');
    expect(input.url).toContain('form_key');
    expect(input.postData).toContain('PWFAKE-BODY-0001');
    const message = await answered([input], [{ requestId: 'req_1', status: 400 }]);
    expect(message).toContain('the store answered 400 to /checkout/cart/add/product/(other)');
    for (const leak of ['12345678', 'form_key', '?', 'shop.example.com', 'PWFAKE-BODY-0001']) expect(message).not.toContain(leak);
  });

  test('masks value segments inside a sandbox prefix', async () => {
    const input = post('req_1', '/web-pixels@build/12345678/sandbox/strict/cart/add.js');
    expect(input.url).toContain('12345678');
    const message = await answered([input], [{ requestId: 'req_1', status: 404 }]);
    expect(message).toContain('the store answered 404 to /(other)/(other)/sandbox/strict/cart/add.js');
    expect(message).not.toContain('12345678');
  });

  test('ignores a response of a cart request that later failed', async () => {
    const failed = post('req_1', '/cart/add.js', { outcome: 'failed' } as Partial<Request>);
    const message = await answered([failed], [{ requestId: 'req_1', status: 429 }]);
    expect(message).toMatch(/click did not add to cart$/);
  });

  test('keeps the plain message with no cart request, a pending one or a failed one', async () => {
    const failed = post('req_1', '/cart/add.js', { outcome: 'failed' } as Partial<Request>);
    for (const requests of [[], [post('req_1', '/cart/add.js')], [failed]]) {
      const message = await answered(requests, []);
      expect(message).toMatch(/click did not add to cart$/);
      expect(message).not.toContain('answered');
    }
  });

  test('names the last 4xx or 5xx answer', async () => {
    const requests = [post('req_1', '/cart/add.js'), post('req_2', '/cart/add.js')];
    const a = await answered(requests, [{ requestId: 'req_1', status: 503 }, { requestId: 'req_2', status: 429 }]);
    expect(a).toContain('the store answered 429 (rate limited) to /cart/add.js');
    expect(a).not.toContain('503');
    const b = await answered(requests, [{ requestId: 'req_1', status: 429 }, { requestId: 'req_2', status: 500 }]);
    expect(b).toContain('the store answered 500 to /cart/add.js');
    expect(b).not.toContain('429');
    expect(b).not.toContain('rate limited');
  });

  test('names an answer to a request that matches the scenario cartRequest pattern', async () => {
    const yaml = 'start: /\nsteps:\n  - addToCart: "#add"\noptions: { cartRequest: /basket }\n';
    const message = await answered([post('req_1', '/basket')], [{ requestId: 'req_1', status: 422 }], yaml);
    expect(message).toContain('the store answered 422 to /basket');
  });

  test('does not name an answer to a request that is not a cart request', async () => {
    const cart = await answered([post('req_1', '/cart/add.js')], [{ requestId: 'req_1', status: 429 }]);
    expect(cart).toContain('the store answered 429');
    const other = await answered([post('req_1', '/cart.js')], [{ requestId: 'req_1', status: 429 }]);
    expect(other).toMatch(/click did not add to cart$/);
    expect(other).not.toContain('429');
  });
});

describe('bannerConsentHandler failure', () => {
  const failed = (note?: string) => ({ detected: true, shown: true, cmp: 'x', action: 'accept', result: 'failed', t: 1, tEnd: 2, ...(note ? { note } : {}) });
  const handle = (answer: 'accept' | 'withdraw', result: unknown) =>
    bannerConsentHandler(answer, { recorder: { consent: { answer: async () => result }, recordBanner: () => {} } as never, page: {} as never, timeoutMs: 3000 });

  test('carries the result note', async () => {
    await expect(handle('accept', failed('the page stayed busy'))).rejects.toThrow('consent accept failed: the page stayed busy');
    await expect(handle('withdraw', failed('the page stayed busy'))).rejects.toThrow('consent withdraw failed: the page stayed busy');
  });

  test('keeps the bare error without a note', async () => {
    await expect(handle('accept', failed())).rejects.toThrow(/^consent accept failed$/);
  });
});

describe('wait: { hit }', () => {
  const ga = 'https://www.google-analytics.com/g/collect?v=2';
  const fixed = [
    { t: 3000, hit: { vendor: 'ga4', event: 'page_view' }, url: ga },
    { t: 5000, hit: { vendor: 'ga4', event: 'scroll' }, url: ga },
    { t: 5500, hit: { vendor: 'ga4', event: 'purchase' }, url: 'http://127.0.0.1:4173/g/collect?v=2' },
  ];
  // Steps start at 2000 (start), 4000 (the first step) and 6000 (the second). A wait counts hits from the start of the step before it.
  const play = (yaml: string) => {
    let started = 0;
    const recorder = {
      site: 'http://localhost',
      setIdentity: () => undefined,
      takeReadOnlyFailure: () => undefined,
      beginStep: () => ({ startedAt: (started += 2000) }),
      endStep: () => undefined,
      checkpoint: () => Promise.resolve(),
      context: { pages: () => [{ goto: () => Promise.resolve(), url: () => 'http://localhost/', locator: () => ({ first: () => ({ click: () => Promise.resolve(), waitFor: () => Promise.resolve() }) }) }] },
      browserHitsSince: (since: number) => fixed.filter((h) => h.t >= since),
      wait: () => new Promise<void>((resolve) => setTimeout(resolve, 20)),
    };
    return playScenario(recorder as never, parseScenario(yaml), { seed: 1, actionTimeoutMs: 300 });
  };
  const failure = async (promise: Promise<unknown>) => (await promise.then(() => new Error('no error'), (e: Error) => e)) as StepError;
  const hit = (body: string) => `start: /\nsteps:\n  - wait: { hit: ${body}, timeout: 300ms }\n`;
  const afterClick = (body: string) => `start: /\nsteps:\n  - click: "#go"\n  - wait: { hit: ${body}, timeout: 300ms }\n`;

  test('H150: a matching hit holds the next step for the recorded grace window', async () => {
    const requestStart = Date.now();
    const starts: number[] = [];
    const recorder = {
      site: 'http://localhost',
      graceWindowMs: 200,
      setIdentity: () => undefined,
      beginStep: () => {
        const startedAt = Date.now();
        starts.push(startedAt);
        return { startedAt };
      },
      takeReadOnlyFailure: () => undefined,
      endStep: () => undefined,
      checkpoint: () => Promise.resolve(),
      context: { pages: () => [{ goto: () => Promise.resolve(), url: () => 'http://localhost/', locator: () => ({ first: () => ({ click: () => Promise.resolve() }) }) }] },
      browserHitsSince: () => [{ hit: { t: requestStart, vendor: 'ga4', event: 'page_view' }, url: ga }],
      wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    };
    await playScenario(recorder as never, parseScenario('start: /\nsteps:\n  - wait: { hit: { vendor: ga4, event: page_view }, timeout: 100ms }\n  - click: "#go"\n'), { seed: 1, actionTimeoutMs: 300 });
    expect(starts[2]! - requestStart).toBeGreaterThan(200);
  });

  test('a hit from before the previous step began does not end the wait, and a timeout is marked and names the hit', async () => {
    const early = '{ vendor: ga4, event: page_view }';
    await expect(play(hit(early))).resolves.toBeDefined();
    const error = await failure(play(afterClick(early)));
    expect(error).toBeInstanceOf(StepError);
    expect(error.hitWaitTimeout).toBe(true);
    expect(error.message).toBe('step "wait-2": no hit ga4 page_view within 300ms');
  });

  test('a hit at or after the previous step start ends the wait', async () => {
    await expect(play(afterClick('{ vendor: ga4, event: scroll }'))).resolves.toBeDefined();
  });

  test('a hit on another host does not end a wait with host', async () => {
    await expect(play(hit('{ vendor: ga4, event: scroll, host: www.google-analytics.com }'))).resolves.toBeDefined();
    const error = await failure(play(hit('{ vendor: ga4, event: scroll, host: sgtm.shop.example }')));
    expect(error.hitWaitTimeout).toBe(true);
    expect(error.message).toBe('step "wait-1": no hit ga4 scroll sgtm.shop.example within 300ms');
  });

  test('vendor, event and host are lists, and host matches with its port or the bare hostname', async () => {
    await expect(play(hit('{ vendor: [meta, ga4], event: [scroll, view_item] }'))).resolves.toBeDefined();
    await expect(play(afterClick('{ vendor: ga4, event: purchase, host: "127.0.0.1:4173" }'))).resolves.toBeDefined();
    await expect(play(afterClick('{ vendor: ga4, event: purchase, host: 127.0.0.1 }'))).resolves.toBeDefined();
    expect((await failure(play(hit('{ vendor: meta, event: scroll }')))).hitWaitTimeout).toBe(true);
    expect((await failure(play(hit('{ vendor: ga4, event: view_item }')))).hitWaitTimeout).toBe(true);
    expect((await failure(play(afterClick('{ vendor: ga4, event: purchase, host: "127.0.0.1:9" }')))).hitWaitTimeout).toBe(true);
  });

  test('a wait with a url that times out is not marked', async () => {
    await expect(play('start: /\nsteps:\n  - wait: { url: "/*", timeout: 200ms }\n')).resolves.toBeDefined();
    const error = await failure(play('start: /\nsteps:\n  - wait: { url: "/never*", timeout: 200ms }\n'));
    expect(error.message).toBe('step "wait-1": page did not reach /never* within 200ms');
    expect(error.hitWaitTimeout).toBe(false);
  });
});

test('a step failure keeps its own reason and adds the first background block', async () => {
  const recorder = {
    site: 'http://localhost', setIdentity: () => undefined,
    beginStep: () => ({}), endStep: () => undefined,
    takeReadOnlyFailure: () => undefined,
    takeReadOnlyBlock: () => 'read-only mode blocked POST forms.example.test/send',
    context: { pages: () => [{ goto: () => Promise.reject(new Error('own failure')) }] },
  };
  const error = await playScenario(recorder as never, parseScenario('start: /\n')).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(StepError);
  expect((error as Error).message).toContain('own failure (read-only mode blocked POST forms.example.test/send in this step)');
});

test('a hit wait timeout keeps exit classification and notes a blocked background write', async () => {
  let step = 0;
  const recorder = {
    site: 'http://localhost', setIdentity: () => undefined,
    beginStep: () => ({ startedAt: ++step * 1000 }), endStep: () => undefined,
    takeReadOnlyFailure: () => undefined,
    takeReadOnlyBlock: () => step === 2 ? 'read-only mode blocked POST forms.example.test/send' : undefined,
    checkpoint: () => Promise.resolve(), browserHitsSince: () => [],
    wait: () => new Promise<void>((resolve) => setTimeout(resolve, 20)),
    context: { pages: () => [{ goto: () => Promise.resolve() }] },
  };
  const scenario = parseScenario('start: /\nsteps:\n  - wait: { hit: { vendor: ga4, event: purchase }, timeout: 100ms }\n');
  const error = await playScenario(recorder as never, scenario).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(StepError);
  expect((error as StepError).hitWaitTimeout).toBe(true);
  expect((error as Error).message).toContain('no hit ga4 purchase within 100ms (read-only mode blocked POST forms.example.test/send in this step)');
});
