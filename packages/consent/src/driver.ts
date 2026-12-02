import type { BrowserContext, Frame, Page } from 'playwright';
import { bundledRules, contentScriptSource, fixtureRulesPath, mergeRules, readRuleFile } from './rules.ts';

export type BannerAction = 'accept' | 'reject' | 'none';

export interface BannerResult {
  detected: boolean;
  shown: boolean;
  cmp: string | null;
  action: BannerAction;
  result: 'ok' | 'failed' | 'banner not shown';
  /** Why the result is not `ok`, when known. */
  note?: string;
  /**
   * Epoch milliseconds on the page clock when the action reached the page. For `none`, failures and
   * `banner not shown` it is Node time, taken when the wait ended.
   */
  t: number;
  /** Epoch milliseconds on the same clock as `t`, when the action's result arrived. At or after `t`. Equals `t` for `none` and for failures to send. */
  tEnd: number;
}

export interface ConsentOptions {
  /**
   * Rule files to load besides the bundled rules and the fixture-site rules. A rule with the name of a
   * bundled rule replaces it. A rule with another name for the same banner does not take priority;
   * turn the bundled one off with `disabledCmps`.
   */
  ruleFiles?: string[];
  /** Load rules/fixture-site.json. Default true. */
  fixtureRules?: boolean;
  /** How many times autoconsent retries CMP detection. */
  detectRetries?: number;
  /** Names of autoconsent rules to turn off. */
  disabledCmps?: string[];
}

export interface AnswerOptions extends ConsentOptions {
  /** Bounds the banner wait and, separately, the action (start read and result wait), so an answer takes up to about twice this plus 500 ms. */
  timeoutMs?: number;
}

interface ContentMessage {
  type: string;
  cmp?: string;
  result?: boolean;
  id?: string;
  code?: string;
}

interface FrameState {
  detected: boolean;
  cmp: string | null;
  shownT: number | null;
  /** An action used up the popup report; the banner must be detected again before the next answer. */
  acted: boolean;
  /** When autoconsent's detection last started in this frame; 0 until the content script has initialised. */
  detectT: number;
  resultSeq: number;
  result: boolean | null;
}

export class ConsentDriver {
  readonly #frames = new WeakMap<Frame, FrameState>();
  readonly #listeners = new Set<() => void>();
  readonly #rules: string;
  readonly #config: string;
  readonly #detectWindowMs: number;
  readonly options: Required<ConsentOptions>;
  /** Names of the rules sent to autoconsent, one per rule. */
  readonly ruleNames: readonly string[];

  constructor(options: ConsentOptions) {
    this.options = {
      ruleFiles: options.ruleFiles ?? [],
      fixtureRules: options.fixtureRules !== false,
      detectRetries: options.detectRetries ?? 10,
      disabledCmps: options.disabledCmps ?? [],
    };
    const extra = [
      ...(options.fixtureRules === false ? [] : readRuleFile(fixtureRulesPath)),
      ...(options.ruleFiles ?? []).flatMap(readRuleFile),
    ];
    const rules = mergeRules(extra, bundledRules());
    this.ruleNames = rules.map((rule) => String(rule.name));
    this.#rules = JSON.stringify({ autoconsent: rules });
    this.#detectWindowMs = (options.detectRetries ?? 10) * 500 + 1000;
    this.#config = JSON.stringify({
      enabled: true,
      autoAction: null,
      disabledCmps: options.disabledCmps ?? [],
      enablePrehide: false,
      enableCosmeticRules: false,
      detectRetries: options.detectRetries ?? 10,
    });
  }

  async install(context: BrowserContext): Promise<void> {
    await context.exposeBinding('autoconsentSendMessage', (source, msg: ContentMessage) =>
      this.#onMessage(source.frame, msg),
    );
    const source = contentScriptSource();
    await context.addInitScript({ content: source });
    // The init script only reaches documents that load later; inject into the ones already open.
    const frames = context.pages().flatMap((page) => page.frames());
    await Promise.all(frames.map((frame) => frame.evaluate(source).catch(() => {})));
  }

  /** True once autoconsent's content script has started in the frame. */
  isRunningIn(frame: Frame): boolean {
    return (this.#frames.get(frame)?.detectT ?? 0) > 0;
  }

  async #onMessage(frame: Frame, msg: ContentMessage): Promise<void> {
    const state = this.#state(frame);
    switch (msg.type) {
      case 'init':
        this.#frames.set(frame, {
          detected: false,
          cmp: null,
          shownT: null,
          acted: false,
          detectT: Date.now(),
          resultSeq: 0,
          result: null,
        });
        await frame
          .evaluate(`autoconsentReceiveMessage({ type: 'initResp', config: ${this.#config}, rules: ${this.#rules} })`)
          .catch(() => {});
        this.#notify();
        return;
      case 'cmpDetected':
        state.detected = true;
        state.cmp = msg.cmp ?? null;
        break;
      case 'popupFound':
        if (state.shownT === null) state.cmp = msg.cmp ?? state.cmp;
        state.shownT = Date.now();
        break;
      case 'optInResult':
      case 'optOutResult':
        state.resultSeq += 1;
        state.result = msg.result ?? false;
        break;
      case 'eval': {
        const result = await frame.evaluate(msg.code ?? 'false').catch(() => false);
        await frame
          .evaluate(
            `autoconsentReceiveMessage({ id: ${JSON.stringify(msg.id)}, type: 'evalResp', result: ${JSON.stringify(result)} })`,
          )
          .catch(() => {});
        return;
      }
      default:
        return;
    }
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #state(frame: Frame): FrameState {
    let state = this.#frames.get(frame);
    if (!state) {
      state = { detected: false, cmp: null, shownT: null, acted: false, detectT: 0, resultSeq: 0, result: null };
      this.#frames.set(frame, state);
    }
    return state;
  }

  async #waitUntil<T>(find: () => T | undefined, timeoutMs: number): Promise<T | undefined> {
    const found = find();
    if (found !== undefined) return found;
    return new Promise((resolve) => {
      const done = (value: T | undefined) => {
        clearTimeout(timer);
        this.#listeners.delete(check);
        resolve(value);
      };
      const check = () => {
        const value = find();
        if (value !== undefined) done(value);
      };
      const timer = setTimeout(() => done(undefined), timeoutMs);
      this.#listeners.add(check);
    });
  }

  #shownFrame(frames: () => Frame[]): Frame | undefined {
    let best: { frame: Frame; shownT: number } | undefined;
    for (const frame of frames()) {
      const shownT = this.#frames.get(frame)?.shownT;
      if (shownT != null && (!best || shownT > best.shownT)) best = { frame, shownT };
    }
    return best?.frame;
  }

  // Autoconsent reports a popup once per document and gives up looking after its detection
  // retries. Running detection again (rules are already loaded, so none are sent) reports a
  // banner that opened later, or that was reopened after an action.
  async #redetect(frames: Frame[], timeoutMs: number): Promise<void> {
    const now = Date.now();
    await Promise.all(
      frames.map(async (frame) => {
        const state = this.#frames.get(frame);
        if (!state?.detectT || state.shownT != null) return;
        if (!state.acted && now - state.detectT < this.#detectWindowMs) return;
        state.acted = false;
        state.detectT = now;
        // A frame whose page stays busy is skipped at the deadline, and its late settle changes nothing.
        await withDeadline(
          frame.evaluate(`autoconsentReceiveMessage({ type: 'initResp', config: ${this.#config}, rules: null })`),
          timeoutMs,
        );
      }),
    );
  }

  async #waitForBanner(frames: () => Frame[], timeoutMs: number): Promise<Frame | undefined> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      // A frame that reports a banner ends the wait at once, even while another frame's read is still pending.
      const redetect = this.#redetect(frames(), Math.max(0, deadline - Date.now()));
      const early = await Promise.race([
        redetect.then((): Frame | undefined => undefined),
        this.#waitUntil(() => this.#shownFrame(frames), Math.max(0, deadline - Date.now())),
      ]);
      if (early) return early;
      await redetect;
      const remaining = deadline - Date.now();
      const found = await this.#waitUntil(() => this.#shownFrame(frames), Math.max(0, Math.min(remaining, 1000)));
      if (found || remaining <= 1000) return found;
    }
  }

  async answer(target: Page | BrowserContext, action: BannerAction, timeoutMs: number): Promise<BannerResult> {
    const frames = () => ('frames' in target ? target.frames() : target.pages().flatMap((p) => p.frames()));
    const shownFrame = await this.#waitForBanner(frames, timeoutMs);
    if (!shownFrame) {
      const now = Date.now();
      const running = frames().some((f) => this.isRunningIn(f));
      const detected = frames().map((f) => this.#frames.get(f)).filter((s) => s?.detected);
      return {
        detected: detected.length > 0,
        shown: false,
        cmp: detected[0]?.cmp ?? null,
        action,
        result: 'banner not shown',
        ...(running ? {} : { note: 'autoconsent did not start in any frame' }),
        t: now,
        tEnd: now,
      };
    }
    const state = this.#state(shownFrame);
    const base = { detected: true, shown: true, cmp: state.cmp, action };
    if (action === 'none') return { ...base, result: 'ok', t: state.shownT ?? Date.now(), tEnd: state.shownT ?? Date.now() };

    const before = state.resultSeq;
    state.shownT = null;
    state.acted = true;
    // Autoconsent keeps its detected CMP after a first action, so a later message can act again.
    const message = action === 'accept' ? 'optIn' : 'optOut';
    const sentAt = Date.now();
    // A handler that keeps the page busy leaves this read pending, so it stops at the action timeout.
    const started = await withDeadline(
      shownFrame.evaluate(
        // The start is read first: a rule that clicks at once runs the page's handler inside the message.
        `(() => { const t0 = performance.timeOrigin + performance.now(); autoconsentReceiveMessage({ type: '${message}' }); return t0; })()`,
      ) as Promise<number>,
      timeoutMs,
    );
    if (started.status === 'timeout') {
      const failedT = Date.now();
      const note = `the page stayed busy for the consent timeout (${timeoutMs / 1000}s) after the banner action started. The click may still have run. Raise options.consentTimeout if the site's banner handler is slow`;
      return { ...base, result: 'failed', note, t: sentAt, tEnd: failedT };
    }
    if (started.status === 'error') {
      const failedT = Date.now();
      return { ...base, result: 'failed', note: 'the action could not be sent to the page', t: failedT, tEnd: failedT };
    }
    const t = started.value;
    // A navigation replaces the frame's state, so read it afresh and stop waiting once it changes.
    const outcome = await this.#waitUntil<'navigated' | 'ok' | 'rule failed'>(() => {
      const current = this.#frames.get(shownFrame);
      if (current !== state) return 'navigated';
      if (state.resultSeq <= before) return undefined;
      return state.result ? 'ok' : 'rule failed';
    }, Math.max(0, timeoutMs - (Date.now() - sentAt)));
    const reported = outcome === 'ok';
    // The end is read on the page clock too: mixing the host clock with t could put it before a hit sent inside the message.
    const hostEnd = t + (Date.now() - sentAt);
    const readPageEnd = async (): Promise<number> => {
      try {
        return Math.max(hostEnd, (await shownFrame.evaluate('performance.timeOrigin + performance.now()')) as number);
      } catch {
        // The frame is gone after a navigation, so the main frame's page clock gives the end, and the host-clock end stands if that fails too.
        try {
          return Math.max(hostEnd, (await shownFrame.page().mainFrame().evaluate('performance.timeOrigin + performance.now()')) as number);
        } catch {
          return hostEnd;
        }
      }
    };
    // A busy page can leave the read pending, so the end waits a short while at most and then the host-clock end stands.
    const end = await withDeadline(readPageEnd(), 500);
    const tEnd = end.status === 'ok' ? end.value : hostEnd;
    return {
      ...base,
      result: reported ? 'ok' : 'failed',
      ...(reported ? {} : { note: failureNote(outcome, action, state.cmp, timeoutMs) }),
      t,
      tEnd,
    };
  }
}

// Fixed text plus the action, the rule name and the timeout: nothing from the page.
function failureNote(outcome: 'navigated' | 'rule failed' | undefined, action: BannerAction, cmp: string | null, timeoutMs: number): string {
  if (outcome === 'rule failed') {
    const rule = cmp ? ` for ${cmp}` : '';
    return `autoconsent found no ${action} control it could use${rule}. It ran the rule and the rule reported failure, for example because the button was missing`;
  }
  if (outcome === 'navigated') {
    return 'the page or frame navigated before autoconsent reported a result. The click may have run';
  }
  return `autoconsent sent no result within the consent timeout (${timeoutMs / 1000}s). Raise options.consentTimeout if the site is slow`;
}

type Bounded<T> = { status: 'ok'; value: T } | { status: 'error' } | { status: 'timeout' };

// Never rejects. A read that settles after the deadline is absorbed here, so it is not unhandled.
async function withDeadline<T>(read: Promise<T>, timeoutMs: number): Promise<Bounded<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = read.then(
    (value): Bounded<T> => ({ status: 'ok', value }),
    (): Bounded<T> => ({ status: 'error' }),
  );
  const result = await Promise.race([
    settled,
    new Promise<Bounded<T>>((resolve) => {
      timer = setTimeout(() => resolve({ status: 'timeout' }), timeoutMs);
    }),
  ]);
  clearTimeout(timer);
  return result;
}

const drivers = new WeakMap<BrowserContext, ConsentDriver>();

/** Installs the content script in every page of the context, including frames that are already open. */
export async function installConsent(context: BrowserContext, options: ConsentOptions = {}): Promise<ConsentDriver> {
  const existing = drivers.get(context);
  if (existing) {
    assertSameOptions(existing, options);
    return existing;
  }
  const driver = new ConsentDriver(options);
  drivers.set(context, driver);
  await driver.install(context);
  return driver;
}

function assertSameOptions(driver: ConsentDriver, options: ConsentOptions): void {
  for (const key of ['ruleFiles', 'fixtureRules', 'detectRetries', 'disabledCmps'] as const) {
    const wanted = options[key];
    if (wanted !== undefined && JSON.stringify(wanted) !== JSON.stringify(driver.options[key])) {
      throw new Error(
        `Consent is already installed on this context with a different "${key}" option; set options once in installConsent`,
      );
    }
  }
}

export async function answerBanner(
  target: Page | BrowserContext,
  action: BannerAction,
  options: AnswerOptions = {},
): Promise<BannerResult> {
  const context = 'context' in target && typeof target.context === 'function' ? target.context() : (target as BrowserContext);
  const driver = await installConsent(context, options);
  return driver.answer(target, action, options.timeoutMs ?? 10_000);
}
