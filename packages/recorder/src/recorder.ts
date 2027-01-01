import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MAX_POST_DATA,
  newId,
  nodeNow,
  readVersion,
  pageTimeToEpoch,
  RunWriter,
  canaryPool,
  type CaptureCoverage,
  RECORD_SCHEMA_VERSION,
  type Checkpoint,
  type CheckpointCookie,
  type CollectorReport,
  type ConsentEpoch,
  type DataLayerEvent,
  type DataLayerFrame,
  type RequestFrame,
  type Flag,
  type Canary,
  type Hit,
  type Id,
  type Identity,
  type InvalidReport,
  type NetworkMode,
  type Request,
  type Response,
  type Run,
  type RunRecords,
  type ServerContainerErrorClass,
  type ServerContainerDiagnostics,
  type ServerContainerForwardAnswers,
  type ServerContainerPassThrough,
  type Step,
  type TagReport,
} from '@tagreeve/core';
import { HANDOFF_DONE_BINDING, HANDOFF_STATE_BINDING, HandoffGate, handoffOverlayScript, type HandoffState } from './handoff-overlay.ts';
import { buildEpochs, consentModeChanges, installConsent, type BannerEvent, type BannerResult, type ConsentDriver, type ConsentOptions } from '@tagreeve/consent';
import { decodeRequest, isCollectionEndpoint, platformHostFor, platformHosts, trackerList, type TrackerEntry } from '@tagreeve/decoders';
import { DEFAULT_GRACE_MS } from '@tagreeve/expect';
import {
  chromium,
  request as playwrightRequest,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type BrowserContext,
  type Page,
  type Frame,
  type Request as PwRequest,
  type Response as PwResponse,
  type Route,
} from 'playwright';
import { routeCollector, type CollectorHandler, type ParsedReport } from './collector.ts';
import { createPageNumbers } from './frame-page.ts';
import { COLLECTOR_ORIGIN, SELFTEST_ORIGIN } from './origins.ts';
import { DATALAYER_BINDING, DATALAYER_TALLY, DATALAYER_MUTATED_BINDING, dataLayerEventFromPayload, dataLayerInitScript, hookedLayerNames, setMutationsScript, type DataLayerPayload } from './datalayer.ts';
import type { CompiledPushMutation } from '@tagreeve/expect';
import { buildTallyFlags, PayloadCounts, postedAhead, validateTally, type FrameTally } from './datalayer-tally.ts';
import { buildDataLayerNotHookedFlag, buildDataLayerReassignedFlags, isGoogleHostLoaderUrl, loaderLayerName } from './datalayer-names.ts';
import { parseTagReport, TAG_REPORT_BINDING, type ParsedTagReport } from './tag-report.ts';
import { MARKER_HEADER, MARKER_VALUE } from './server-container/marker.ts';
import { buildCanaryFlags, isFirstParty } from './canary-routes.ts';
import { buildFlags, buildUnloadGapFlags, type FrameRef } from './flags.ts';
import { mergeNetLog, NavigationWindows, parseNetLog, watchNetLogDir, type NetLogRequest } from './netlog.ts';
import { redactHeaders } from './redact.ts';
import { runSelfTest } from './selftest.ts';
import { isKnownVendorCollection, isServerContainerRequest, isStubbedCollection, setCookieNameOf, setCookieNamesOf, stubResponse } from './stub.ts';
import { QUIET_MS, startServerContainerSession, waitForQuiet, type ServerContainerSession } from './server-container/capture.ts';
import { linkServerHits, type InFlightWindow } from './server-container/link.ts';
import { containerPathFor, STAPE_LOADER_LOSES } from './server-container/loader-path.ts';
import { ServerContainerError, type ConfigSource } from './server-container/runner.ts';
import { onTerminate } from './terminate.ts';
import { UNLOAD_BINDING, UNLOAD_FLUSH, unloadScript, type UnloadSendPayload } from './unload.ts';
import { chromeUserAgent } from './user-agent.ts';
import {
  bodyHasContainer,
  isGtmJsUrl,
  isCrossOriginLoaderCandidate,
  isSniffableLoader,
  loaderHint,
  gtmFailureMessage,
  matchGtmRequest,
  parseGtmOverride,
  parseTestGtmOrigin,
  previewFetchUrl,
  testOriginUrl,
  TEST_GTM_ORIGIN_ENV,
  type GtmOverrideInput,
} from './gtm-override.ts';
import { Scrubber } from './gtm-scrub.ts';
import { loopbackIsHostedForTests } from './guard.ts';
import { allowPathMatcher, blockedText, initiatedBySite, isWriteMethod, maskedLocation, readOnlyLaunchArg, redirectKeepsWrite } from './read-only.ts';

export const TAGREEVE_VERSION = readVersion();
const REDACTED_VALUE = '[redacted]';
const TALLY_DEADLINE_MS = 2000;
const TALLY_POSTED_WAIT_MS = 1000;
const TAG_REPORT_QUIET_MS = 500;
const TAG_REPORT_MAX_WAIT_MS = 2500;


export interface ServerContainerOptions {
  configSource: ConfigSource;
  /** The image to run. Ignored by the stand-in of the test seam. */
  image: string;
}

export interface RecorderOptions {
  networkMode: NetworkMode;
  /** Needed by `server` mode: hosts or `*.domain` wildcards whose collection requests pass through. Every other one is still stubbed. */
  serverHosts?: string[];
  /** Directory that receives `<runId>.jsonl`. */
  outDir: string;
  /** The site under test. Requests to other hosts can be flagged as unknown destinations. */
  site: string;
  scenario?: string;
  /** Hosts or `*.domain` wildcards treated as first party besides the site's registrable domain. */
  firstPartyHosts?: string[];
  /** `false` keeps platform hosts as `unknownDestination`. Default: true. */
  platformHosts?: boolean;
  /** Event names or `*` globs that `unloadGap` never reports. */
  unloadGapIgnore?: string[];
  /** Global names to hook besides `dataLayer`. Their pushes carry `DataLayerEvent.layer`. */
  dataLayerNames?: string[];
  /** Stored on the run record as `graceWindowMs`. */
  graceWindowMs?: number;
  /** Installs the in-page Done control for handoff steps. `recordScenario` sets it when the scenario has a handoff. */
  handoffOverlay?: boolean;
  /** `block` stops service workers from registering. Default `allow`. */
  serviceWorkers?: 'allow' | 'block';
  /** Passed to `browser.newContext`. Absent keeps the Playwright default. */
  viewport?: { width: number; height: number };
  /** Sets the context's `locale` and `timezoneId`, and is stored on the run record. Absent keeps the machine's. */
  region?: { name: string; locale: string; timezone: string };
  headed?: boolean;
  /** Autoconsent options, such as extra rule files. */
  autoconsent?: ConsentOptions;
  /** Test only: replaces the Chrome user agent. */
  userAgentOverride?: string;
  /** Test only: sends the context's traffic through this proxy, so a test can see whether a request left the browser. */
  proxyOverride?: string;
  /** Serves the container's workspace build in place of the published one for this run only. */
  gtmOverride?: GtmOverrideInput;
  /** Tracker entries added to the built-in list. */
  trackerList?: readonly TrackerEntry[];
  /** The scenario has a `mutatePushes` step. Only then, and only in `stub` mode, does the dataLayer hook take rules; without it the hook is as it is without the step. */
  mutatePushes?: boolean;
  /**
   * Launches Chromium with `--log-net-log` and adds collection requests that no browser hook reports (unload sends,
   * early sandboxed srcdoc sends) to the record, with `captured: 'netlog'`. Their bodies are not in the log. Off by default.
   * Needs `networkMode: 'live'`: in stub mode those sends would reach the network.
   */
  netLog?: boolean;
  /**
   * Runs the user's server container locally. Every non-load request to a `serverHosts` host goes to it, and the calls it
   * makes to vendors are recorded and answered here, never sent on. Needs `networkMode: 'server'`.
   */
  serverContainer?: ServerContainerOptions;
  /**
   * Stub mode only. A write (a method other than GET, HEAD or OPTIONS) leaves only through the `readOnlyAllow` exception below: a tracker collection request gets the
   * stub's answer, platform telemetry gets a local 204, a fetch or XHR of the top frame on the site origin that matches
   * `readOnlyAllow` is sent, and any other write is aborted. A blocked top-frame navigation fails the running step; every block adds a `readOnlyBlocked` flag.
   */
  readOnly?: boolean;
  /** Path globs of the scenario's `readOnlyAllow`, matched on the `site` origin only. */
  readOnlyAllow?: string[];
  /** The canaries planted on the start URL. Given, the close looks for them in requests to other hosts (`identifierRoute`, `canarySearch`). */
  canaries?: Canary[];
}

export interface StepActivity {
  requests: Request[];
  responses: Response[];
  dataLayerEvents: DataLayerEvent[];
}

export interface RunResult {
  path: string;
  records: RunRecords;
  /** Why the GTM override failed: no request matched, or a preview fetch was not 200. Absent when it worked or none was given. */
  gtmOverrideFailure?: string;
}

function redactRefererQuery(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, /^(?:referer|origin)$/i.test(k) ? redactQuery(v) : v]));
}

function redactQuery(url: string): string {
  try {
    const parsed = new URL(url);
    for (const key of new Set(parsed.searchParams.keys())) parsed.searchParams.set(key, REDACTED_VALUE);
    return parsed.href;
  } catch {
    return url;
  }
}

const MAX_FOLLOWED_HOPS = 10;
/** `ERR_ACCESS_DENIED`, not `ERR_BLOCKED_BY_CLIENT`, which `vendorHostBlocked` reads as a filter on the test machine. */
const READ_ONLY_ABORT = 'accessdenied';
const READ_ONLY_FAILURE = 'blocked by read-only mode';

function isTopLevelFrameRequest(request: PwRequest): boolean {
  try {
    return request.frame().parentFrame() === null;
  } catch {
    return false;
  }
}

function frameUrlOf(request: PwRequest): string | null {
  try {
    return request.frame().url();
  } catch {
    // Requests from workers have no frame.
    return null;
  }
}

function initiatorOf(request: PwRequest): string | null {
  if (request.redirectedFrom()) return 'redirect';
  return request.serviceWorker() ? 'serviceWorker' : null;
}

/** A navigation request sent before its frame existed. Its redirect hops share the entry. */
interface FramelessEntry {
  records: Request[];
  request: PwRequest;
  frame?: RequestFrame;
}

export class Recorder {
  runId: Id<'run'> = newId('run');
  coverage!: CaptureCoverage;
  consent!: ConsentDriver;
  private run!: Run;
  private clockOffset = 0;
  private selfTestPrefix = '';
  private collectorHandler: CollectorHandler = () => undefined;
  private readonly requests = new Map<PwRequest, Request>();
  private readonly extraRequests: Request[] = [];
  private readonly loaderLayers: { id: Id<'req'>; name: string }[] = [];
  private readonly unloadKeys = new Set<string>();
  private readonly routed = new Set<string>();
  /** Memory only: never a record field. */
  private readonly containerFlights = new Map<string, InFlightWindow>();
  private loaderUnwrapped = 0;
  private readonly handedToChromium = new Set<string>();
  private readonly redirectHeaderWithoutRedirect = new Set<string>();
  private readonly selfRecorded = new WeakSet<PwRequest>();
  private readonly responses: Response[] = [];
  private readonly dataLayerEvents: DataLayerEvent[] = [];
  private readonly dataLayerReassigns: Array<{ n: number; t: number; doc: string }> = [];
  private readonly payloadCounts = new PayloadCounts();
  /** Set when the scenario has a `mutatePushes` step: the per-run name the hook takes its rules under. */
  private readonly mutationKey: string | undefined;
  private readonly mutationRules: CompiledPushMutation[] = [];
  private mutationScript: { dispose(): Promise<void> } | undefined;
  private untrappedLayerNames: string[] = [];
  private readonly eventFrames = new Map<string, FrameRef>();
  private readonly frameNumbers = new WeakMap<Frame, number>();
  /** `starts[i]` is when the frame's navigation request number i + 1 was counted. */
  private readonly frameNavigations = new WeakMap<Frame, { starts: number[] }>();
  /** A page token to the document it was first seen in. Memory only, never a record field. */
  private readonly tokenDocuments = new Map<string, string>();
  private frameCount = 0;
  private readonly pageNumber = createPageNumbers();
  /** A popup's first request is sent before its frame exists, so it has no frame until the popup's page event. */
  private readonly framelessNavigations: FramelessEntry[] = [];
  private readonly framelessEntryOf = new Map<string, FramelessEntry>();
  private readonly navigationSeen = new WeakSet<PwRequest>();
  private readonly requestFrameIds = new Map<string, string>();
  private readonly collectorReports: (CollectorReport | InvalidReport)[] = [];
  private readonly tagReports: TagReport[] = [];
  private lastTagReportAt = 0;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly steps: Step[] = [];
  private readonly checkpoints: Checkpoint[] = [];
  private readonly bannerEvents: BannerEvent[] = [];
  private currentStepId: Id<'stp'> | null = null;
  private readonly handoffWindows: { from: number; to: number | null; hold?: true }[] = [];
  readonly handoff = new HandoffGate();
  private closed = false;
  private readonly fetchErrors: string[] = [];
  private readonly loaderCandidates = new Map<string, boolean>();
  private readonly crossOriginScripts = new Set<string>();
  private readonly trackers: readonly TrackerEntry[];
  private readonly readOnlyAllowed: ((pathname: string) => boolean) | undefined;
  /** Blocked writes, one entry per method, host and masked path. Memory only until `close` writes the flags. */
  private readonly readOnlyBlocks = new Map<string, { text: string; via: 'request' | 'redirect'; count: number; ids: Set<string> }>();
  private readOnlyFailure: string | undefined;
  private readOnlyBlock: string | undefined;
  private readonly stubRecorded = new Set<string>();
  private readonly navigations: number[] = [];
  private readonly navigationWindows = new NavigationWindows<PwRequest>();
  private session: ServerContainerSession | undefined;
  private sessionStopped: Promise<void> | undefined;
  private removeSignalHandlers: (() => void) | undefined;
  /** Why the container did not start. Set by `launch`; `recordScenario` ends the run when it is. */
  containerFailure: { errorClass: ServerContainerErrorClass; message: string } | undefined;

  private constructor(
    private readonly options: RecorderOptions,
    private readonly browser: Browser,
    readonly context: BrowserContext,
    private readonly gtmOverride: GtmOverrideInput | undefined,
    private readonly testGtmOrigin: string | undefined,
    private readonly netLogPath: string | undefined,
    private readonly removeNetLogDir: (() => void) | undefined,
  ) {
    this.trackers = [...(options.trackerList ?? []), ...trackerList];
    if (options.mutatePushes && options.networkMode === 'stub') this.mutationKey = `__tagreeve_${randomBytes(9).toString('hex')}`;
    if (options.readOnly) this.readOnlyAllowed = allowPathMatcher(options.readOnlyAllow);
  }

  static async launch(options: RecorderOptions): Promise<Recorder> {
    const testGtmOrigin = parseTestGtmOrigin(process.env[TEST_GTM_ORIGIN_ENV]);
    const gtmOverride = options.gtmOverride === undefined ? undefined : parseGtmOverride(options.gtmOverride);
    if (options.networkMode === 'server' && !options.serverHosts?.length) {
      throw new Error('networkMode "server" needs serverHosts: the hosts whose requests pass through.');
    }
    if (options.serverContainer && options.networkMode !== 'server') {
      throw new Error('serverContainer needs networkMode "server": the hits to the serverHosts are what the container receives.');
    }
    if (options.netLog && options.networkMode !== 'live') {
      throw new Error('netLog needs networkMode "live": in stub mode the requests a frame sends while it unloads would leave the machine.');
    }
    let netLogPath: string | undefined;
    let removeNetLogDir: (() => void) | undefined;
    if (options.netLog) {
      const dir = await mkdtemp(join(tmpdir(), 'tagreeve-netlog-'));
      netLogPath = join(dir, 'netlog.json');
      removeNetLogDir = watchNetLogDir(dir);
    }
    let browser: Browser;
    try {
      browser = await chromium.launch({
        channel: 'chromium',
        headless: !options.headed,
        ...(netLogPath || options.readOnly ? { args: [...(netLogPath ? [`--log-net-log=${netLogPath}`] : []), ...(options.readOnly ? [readOnlyLaunchArg()] : [])] } : {}),
        // Playwright's handlers exit the process once the browser is closed, before the containers are removed.
        ...(options.serverContainer ? { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false } : {}),
      });
    } catch (error) {
      removeNetLogDir?.();
      throw error;
    }
    try {
      const context = await browser.newContext({
        userAgent: options.userAgentOverride ?? chromeUserAgent(browser.version()),
        ...(options.proxyOverride ? { proxy: { server: options.proxyOverride, bypass: 'localhost,127.0.0.1' } } : {}),
        serviceWorkers: options.serviceWorkers ?? 'allow',
        ...(options.viewport ? { viewport: options.viewport } : {}),
        ...(options.region ? { locale: options.region.locale, timezoneId: options.region.timezone } : {}),
      });
      const recorder = new Recorder(options, browser, context, gtmOverride, testGtmOrigin, netLogPath, removeNetLogDir);
      await recorder.init();
      await recorder.startContainer();
      return recorder;
    } catch (error) {
      try {
        await browser.close();
      } catch {
        // The launch error is the one to report.
      } finally {
        removeNetLogDir?.();
      }
      throw error;
    }
  }

  private async init(): Promise<void> {
    const { context } = this;
    // Registered first, so Playwright tries it last: the collector and self-test routes take precedence.
    await context.route('**/*', (route) => this.handleRoute(route));
    await routeCollector(context, () => this.collectorHandler, nodeNow);
    const selfTest = await runSelfTest(context, (h) => (this.collectorHandler = h));
    this.coverage = selfTest.coverage;
    this.clockOffset = selfTest.clockOffset;
    this.selfTestPrefix = selfTest.sourcePrefix;
    this.collectorHandler = (parsed, body, t) => this.storeReport(parsed, body, t);
    this.run = {
      type: 'run',
      id: this.runId,
      scenario: this.options.scenario ?? 'visit',
      site: this.options.site,
      startedAt: nodeNow(),
      recordSchemaVersion: RECORD_SCHEMA_VERSION,
      pingwrightVersion: TAGREEVE_VERSION,
      browser: { name: 'chromium', version: this.browser.version() },
      networkMode: this.options.networkMode,
      gtmOverride: this.gtmOverride
        ? {
            container: this.gtmOverride.container,
            gtmPreview: this.gtmOverride.gtmPreview,
            gtmAuth: '[redacted]',
            expectedTags: this.gtmOverride.expectedTags ?? [],
            applied: [],
          }
        : null,
      ...(this.testGtmOrigin ? { testGtmOrigin: this.testGtmOrigin } : {}),
      containerVersions: {},
      identity: null,
      coverage: selfTest.coverage,
      ...(this.options.graceWindowMs !== undefined ? { graceWindowMs: this.options.graceWindowMs } : {}),
      ...(this.options.viewport ? { viewport: { ...this.options.viewport } } : {}),
      ...(this.options.region ? { region: { name: this.options.region.name, locale: this.options.region.locale, timezone: this.options.region.timezone } } : {}),
      ...(loopbackIsHostedForTests() ? { testLoopbackHosted: true as const } : {}),
      ...(this.options.readOnly ? { readOnly: true as const } : {}),
    };
    await context.exposeBinding(DATALAYER_BINDING, (source, payload: DataLayerPayload) => {
      const isMain = source.frame === source.page.mainFrame();
      if (payload?.reassigned) {
        if (typeof payload.t === 'number') this.dataLayerReassigns.push({ n: this.frameNumber(source.frame), doc: this.frameDocumentId(source.frame), t: pageTimeToEpoch(payload.t, this.clockOffset) });
        return;
      }
      this.payloadCounts.add(payload ?? {}, this.frameNumber(source.frame), hookedLayerNames(this.options.dataLayerNames));
      const event = dataLayerEventFromPayload(payload, this.runId, this.clockOffset, { main: isMain, n: this.frameNumber(source.frame) });
      if (!event) return;
      // A nested push posts before the push that was running around it.
      let at = this.dataLayerEvents.length;
      while (at > 0 && this.dataLayerEvents[at - 1]!.t > event.t) at--;
      this.dataLayerEvents.splice(at, 0, { ...event, stepId: this.currentStepId });
      if (!isMain) this.eventFrames.set(event.id, { id: this.pushDocumentId(source.frame, payload.d, payload.t), url: source.frame.url() });
    });
    if (this.mutationKey !== undefined) {
      await context.exposeBinding(DATALAYER_MUTATED_BINDING, (_source, changed: unknown) => {
        if (typeof changed === 'number' && Number.isInteger(changed) && changed > 0) this.run.mutatedPushes = (this.run.mutatedPushes ?? 0) + changed;
      });
    }
    await context.addInitScript(dataLayerInitScript(this.options.dataLayerNames, this.mutationKey === undefined ? undefined : { key: this.mutationKey }));
    this.consent = await installConsent(context, this.options.autoconsent);
    await context.exposeBinding(TAG_REPORT_BINDING, (source, payload: unknown) => this.recordTagReport(source.frame, payload));
    if (this.options.networkMode !== 'live') {
      await context.exposeBinding(UNLOAD_BINDING, (source, payload: UnloadSendPayload) => this.recordUnloadSend(payload, this.frameDocumentId(source.frame)));
      await context.addInitScript(unloadScript({ readOnly: this.options.readOnly === true }));
    }
    if (this.options.handoffOverlay) {
      await context.exposeBinding(HANDOFF_STATE_BINDING, (source): HandoffState =>
        source.frame === source.page.mainFrame() ? this.handoff.state() : { waiting: false, text: '' });
      await context.exposeBinding(HANDOFF_DONE_BINDING, (source, nonce: unknown) => {
        if (source.frame === source.page.mainFrame()) this.handoff.done(nonce);
      });
      await context.addInitScript(handoffOverlayScript(this.handoff.nonce));
    }
    context.on('request', (request) => void this.recordFor(request));
    context.on('page', (page) => {
      // The run's own first page is numbered 0 when it opens. Every later page is a popup.
      if (this.pageNumber(page) === 0) return;
      this.claimPopups();
    });
    context.on('requestfailed', (request) => {
      const record = this.recordFor(request);
      if (!record) return;
      if (record.outcome === 'passed') record.outcome = 'failed';
      const errorText = request.failure()?.errorText;
      if (errorText) record.failure = errorText;
    });
    context.on('response', (response) => this.track(this.recordResponse(response)));
  }

  private async startContainer(): Promise<void> {
    const { serverContainer } = this.options;
    if (!serverContainer) return;
    const abort = new AbortController();
    const starting = startServerContainerSession({
      configSource: serverContainer.configSource,
      image: serverContainer.image,
      serverHosts: this.options.serverHosts ?? [],
      runId: this.runId,
      signal: abort.signal,
      currentStepId: () => this.currentStepId,
      onReport: (parsed) => this.recordServerReport(parsed),
      onCapture: (request, response) => {
        // The proxy cannot tell which browser request led to a call, so a call is redacted by time: inside a window or within QUIET_MS after it.
        this.extraRequests.push(this.redactForHandoff(request, request.t, QUIET_MS));
        this.responses.push(response);
      },
    });
    // Registered before the start, which is the slowest part: a signal then cancels it and removes what it started.
    this.removeSignalHandlers = onTerminate(async () => {
      abort.abort();
      await this.browser.close().catch(() => undefined);
      const started = await starting.catch(() => undefined);
      if (started) this.session ??= started;
      await this.stopSession();
    });
    try {
      this.session = await starting;
    } catch (error) {
      this.removeSignalHandlers();
      this.removeSignalHandlers = undefined;
      if (!(error instanceof ServerContainerError)) throw error;
      this.containerFailure = { errorClass: error.errorClass, message: error.message };
      return;
    }
    if (this.session.standIn) this.run.testServerContainer = true;
  }

  /** Stops the container, the proxy and the CA once. Safe to call from `close` and from a signal. */
  private stopSession(): Promise<void> {
    this.removeSignalHandlers?.();
    this.removeSignalHandlers = undefined;
    this.sessionStopped ??= (async () => {
      await this.session?.stop();
    })();
    return this.sessionStopped;
  }

  private storeReport(parsed: ParsedReport, body: string, t: number): void {
    if (this.closed) return;
    // The self-test page keeps sending until it is closed, so a late report can arrive after the handler swap.
    if (parsed.ok && parsed.source.startsWith(this.selfTestPrefix)) return;
    if (parsed.ok) {
      this.collectorReports.push({
        type: 'collectorReport',
        id: newId('collectorReport'),
        runId: this.runId,
        t,
        source: parsed.source,
        payload: parsed.payload,
      });
    } else {
      this.collectorReports.push({
        type: 'invalidReport',
        id: newId('collectorReport'),
        runId: this.runId,
        t,
        error: parsed.error,
        body: body.slice(0, MAX_POST_DATA),
      });
    }
  }

  private track(promise: Promise<unknown>): void {
    this.pending.add(promise);
    void promise.finally(() => this.pending.delete(promise));
  }

  private recordTagReport(frame: Frame, payload: unknown): void {
    if (this.closed) return;
    this.lastTagReportAt = Date.now();
    const parsed = parseTagReport(payload, 'web', { runId: this.runId, t: nodeNow(), stepId: this.currentStepId, frame: this.frameRef(frame) });
    if (!parsed.ok) {
      this.collectorReports.push(parsed.invalid);
      return;
    }
    this.tagReports.push(parsed.report);
    if (parsed.version !== null) this.run.containerVersions[parsed.report.container] = parsed.version;
  }

  /** A server report is stored as the proxy parsed it. It is not a container call and does not move the web report wait. */
  private recordServerReport(parsed: ParsedTagReport): void {
    if (this.closed) return;
    if (!parsed.ok) {
      this.collectorReports.push(parsed.invalid);
      return;
    }
    this.tagReports.push(parsed.report);
    if (parsed.version !== null) this.run.containerVersions[parsed.report.container] = parsed.version;
  }

  private frameRef(frame: Frame): DataLayerFrame {
    return { main: frame === frame.page().mainFrame(), n: this.frameNumber(frame) };
  }

  private requestFrameRef(frame: Frame): RequestFrame {
    return { ...this.frameRef(frame), page: this.pageNumber(frame.page()) };
  }

  private frameNumber(frame: Frame): number {
    let number = this.frameNumbers.get(frame);
    if (number === undefined) {
      number = this.frameCount++;
      this.frameNumbers.set(frame, number);
    }
    return number;
  }

  /** A frame document is the frame plus how many navigation requests the frame has started. Held in memory only. */
  private frameDocumentId(frame: Frame): string {
    return `${this.frameNumber(frame)}.${this.frameNavigations.get(frame)?.starts.length ?? 0}`;
  }

  /** The document of a push: the one its token is bound to. A token Node has not bound is decided by the push time when the frame's next navigation was already counted. */
  private pushDocumentId(frame: Frame, token: unknown, pageTime: unknown): string {
    if (typeof token !== 'string') return this.frameDocumentId(frame);
    const bound = this.tokenDocuments.get(token);
    if (bound !== undefined) return bound;
    const starts = this.frameNavigations.get(frame)?.starts ?? [];
    const id =
      typeof pageTime === 'number'
        ? `${this.frameNumber(frame)}.${starts.filter((start) => start <= pageTimeToEpoch(pageTime, this.clockOffset)).length}`
        : this.frameDocumentId(frame);
    this.tokenDocuments.set(token, id);
    return id;
  }

  private countNavigation(request: PwRequest): void {
    if (this.navigationSeen.has(request) || !request.isNavigationRequest()) return;
    this.navigationSeen.add(request);
    try {
      const frame = request.frame();
      const entry = this.frameNavigations.get(frame) ?? { starts: [] };
      entry.starts.push(nodeNow());
      this.frameNavigations.set(frame, entry);
    } catch {
      // Requests from workers have no frame.
    }
  }

  private requestFrameId(request: PwRequest): string | null {
    try {
      return this.frameDocumentId(request.frame());
    } catch {
      return null;
    }
  }

  /** Created on first sight, from either the request event or the route handler, whichever comes first. */
  private recordFor(request: PwRequest): Request | undefined {
    const existing = this.requests.get(request);
    if (existing) return existing;
    this.countNavigation(request);
    const url = request.url();
    // The collector and self-test origins are Tagreeve's own channel, not site traffic.
    if (!/^https?:/.test(url) || url.startsWith(COLLECTOR_ORIGIN) || url.startsWith(SELFTEST_ORIGIN)) return undefined;
    const body = request.postData();
    let frame: RequestFrame | undefined;
    try {
      frame = this.requestFrameRef(request.frame());
    } catch {
      // Requests from workers have no frame.
    }
    let record: Request = {
      type: 'request',
      id: newId('request'),
      runId: this.runId,
      stepId: this.currentStepId,
      t: nodeNow(),
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
      frameUrl: frameUrlOf(request),
      ...(frame ? { frame } : {}),
      initiator: initiatorOf(request),
      headers: redactHeaders(request.headers()),
      postData: body === null ? null : body.slice(0, MAX_POST_DATA),
      outcome: 'passed',
    };
    // Read before handoff redaction, which blanks the query.
    const loaderName = loaderLayerName(record);
    if (loaderName !== undefined) this.loaderLayers.push({ id: record.id, name: loaderName });
    record = this.redactForHandoff(record);
    this.requests.set(request, record);
    if (!frame && request.isNavigationRequest()) this.trackFrameless(request, record);
    const frameId = this.requestFrameId(request);
    if (frameId !== null) this.requestFrameIds.set(record.id, frameId);
    if (request.isNavigationRequest() && isTopLevelFrameRequest(request)) {
      this.navigationWindows.start(request, record.t);
      this.navigations.push(record.t);
    }
    return record;
  }

  private trackFrameless(request: PwRequest, record: Request): void {
    const previous = request.redirectedFrom();
    const earlier = previous ? this.requests.get(previous) : undefined;
    const entry = (earlier && this.framelessEntryOf.get(earlier.id)) || { records: [], request };
    if (!this.framelessEntryOf.has(record.id) && entry.records.length === 0) this.framelessNavigations.push(entry);
    entry.records.push(record);
    this.framelessEntryOf.set(record.id, entry);
    if (entry.frame) record.frame = entry.frame;
    else this.claimPopups();
  }

  /** Asks Playwright for each open entry's frame again. It answers once the popup's page event has fired, so a blank popup that sent no request cannot be paired with another popup's request. */
  private claimPopups(): void {
    for (const entry of this.framelessNavigations) {
      if (entry.frame) continue;
      let frame: RequestFrame;
      try {
        frame = this.requestFrameRef(entry.request.frame());
      } catch {
        continue;
      }
      entry.frame = frame;
      for (const r of entry.records) r.frame = frame;
    }
  }

  /** A person is typing during a handoff, so only requests that decode as tracking hits keep their body and query. */
  private redactForHandoff(record: Request, at = Date.now(), graceMs = 0): Request {
    if (!this.duringHandoff(at, graceMs)) return record;
    if (isCollectionEndpoint(record, this.trackers) || isKnownVendorCollection(record) || decodeRequest(record, undefined, this.trackers).length > 0) return record;
    return {
      ...record,
      url: redactQuery(record.url),
      frameUrl: record.frameUrl === null ? null : redactQuery(record.frameUrl),
      headers: redactRefererQuery(record.headers),
      postData: record.postData === null ? null : REDACTED_VALUE,
      redacted: 'handoff',
    };
  }

  private duringHandoff(at: number, graceMs: number): boolean {
    return this.handoffWindows.some((w) => at >= w.from && (w.to === null || at <= w.to + graceMs));
  }

  /** Requests sent while a handoff is active, including unload sends queued then and replayed later, are stored without their typed values. */
  setHandoff(active: boolean): void {
    if (active) this.handoffWindows.push({ from: Date.now(), to: null });
    else {
      const open = this.handoffWindows.find((w) => w.to === null && !w.hold);
      if (open) open.to = Date.now();
    }
  }

  /** Opens a redaction window that setHandoff(false) never closes. It lasts until the run ends. */
  holdRedaction(): void {
    this.handoffWindows.push({ from: Date.now(), to: null, hold: true });
  }

  private recordUnloadSend(payload: UnloadSendPayload, frameId: string): void {
    if (this.closed || this.unloadKeys.has(payload.key)) return;
    this.unloadKeys.add(payload.key);
    let record: Request = {
      type: 'request',
      id: newId('request'),
      runId: this.runId,
      stepId: this.currentStepId,
      t: nodeNow(),
      method: payload.method,
      url: payload.url,
      resourceType: payload.resourceType,
      frameUrl: payload.frameUrl,
      initiator: 'unload',
      headers: redactHeaders(payload.headers ?? {}),
      postData: payload.postData === null ? null : payload.postData.slice(0, MAX_POST_DATA),
      outcome: 'stubbed',
    };
    record = this.redactForHandoff(record, payload.queuedAt);
    this.requestFrameIds.set(record.id, frameId);
    this.routed.add(record.id);
    this.extraRequests.push(record);
    this.responses.push({ type: 'response', id: newId('response'), requestId: record.id, status: 204, setCookieNames: [] });
  }

  private async readNetLog(): Promise<NetLogRequest[] | undefined> {
    if (!this.netLogPath) return undefined;
    try {
      return parseNetLog(await readFile(this.netLogPath, 'utf8'));
    } catch {
      return undefined;
    } finally {
      this.removeNetLogDir?.();
    }
  }

  private async recordResponse(response: PwResponse): Promise<void> {
    if (this.selfRecorded.has(response.request())) return;
    const record = this.recordFor(response.request());
    if (!record) return;
    this.navigationWindows.respond(response.request(), nodeNow());
    if (this.stubRecorded.has(record.id)) return;
    let setCookieNames: string[] = [];
    try {
      if (response.status() !== 201 && (response.status() < 300 || response.status() >= 400) && (await response.headerValue('location')) !== null) this.redirectHeaderWithoutRedirect.add(record.id);
      setCookieNames = (await response.headerValues('set-cookie')).flatMap(setCookieNameOf);
    } catch {
      // The page closed before the headers arrived.
    }
    this.responses.push({
      type: 'response',
      id: newId('response'),
      requestId: record.id,
      status: response.status(),
      setCookieNames,
    });
  }

  private async handleRoute(route: Route): Promise<void> {
    const record = this.recordFor(route.request());
    if (record) this.routed.add(record.id);
    // Before routeGtm, the container and every `continue`: a write that reaches none of the three answers below is aborted.
    if (this.options.readOnly && isWriteMethod(route.request().method())) {
      await this.routeReadOnlyWrite(route, record);
      return;
    }
    if (record && (await this.routeGtm(route, record))) return;
    if (record && this.session && isServerContainerRequest(record, this.options.serverHosts ?? [])) {
      await this.routeToContainer(route, record, this.session.origin);
      return;
    }
    if (record && this.options.networkMode !== 'live' && this.isStubbedCollection(record)) {
      await this.fulfillStub(route, record);
      return;
    }
    if (record && this.options.networkMode !== 'live') {
      await this.routeWithRedirectCheck(route, record);
      return;
    }
    if (record) this.handedToChromium.add(record.id);
    await route.continue();
  }

  private async fulfillStub(route: Route, record: Request): Promise<void> {
    record.outcome = 'stubbed';
    const stub = stubResponse(record);
    this.stubRecorded.add(record.id);
    this.recordResponseFor(record, stub.status, setCookieNamesOf(stub.headers));
    await route.fulfill({ status: stub.status, headers: stub.headers, body: stub.body });
  }

  /**
   * A write of a read-only run has four ends: the stub's answer for a tracker collection request, a local 204 for platform
   * telemetry, the send of `routeWithRedirectCheck` for a `readOnlyAllow` match, and an abort. None is `route.continue()`.
   */
  private async routeReadOnlyWrite(route: Route, record: Request | undefined): Promise<void> {
    const request = route.request();
    if (record && this.isStubbedCollection(record)) {
      await this.fulfillStub(route, record);
      return;
    }
    if (record && platformHostFor(record, platformHosts.filter((h) => h.purpose === 'telemetry'))) {
      record.outcome = 'stubbed';
      this.recordResponseFor(record, 204, []);
      await route.fulfill({ status: 204 });
      return;
    }
    let pathname = '';
    try {
      pathname = new URL(request.url()).pathname;
    } catch {
      // An unparsable address matches no glob and is blocked below.
    }
    if (record && pathname === '/.well-known/shopify/monorail/unstable/produce_batch' && this.isSameOriginUrl(request.url())) {
      record.outcome = 'stubbed';
      this.recordResponseFor(record, 204, []);
      await route.fulfill({ status: 204 });
      return;
    }
    const listed = this.readOnlyAllowed?.(pathname) === true && this.isSameOriginUrl(request.url());
    let why = '';
    if (listed) {
      const reason = await this.allowRefusal(request);
      if (reason === undefined && record) {
        await this.routeWithRedirectCheck(route, record);
        return;
      }
      why = ` (readOnlyAllow lets through ${reason ?? 'only a recorded request'})`;
    }
    this.blockWrite(request.method(), request.url(), 'request', record?.id, why, request.isNavigationRequest() && isTopLevelFrameRequest(request));
    if (record) {
      this.hideBlocked(record);
      record.outcome = 'failed';
      record.failure = READ_ONLY_FAILURE;
    }
    await route.abort(READ_ONLY_ABORT);
  }

  /**
   * Why a request that matches `readOnlyAllow` may not be sent, or undefined when it may: it must be a fetch or XHR of the top
   * frame whose initiator origin is the site's. The browser's own Origin header names that origin, so an inherited `about:blank`
   * document of another origin or a sandboxed document (origin `null`) is refused, whatever its URL says.
   */
  private async allowRefusal(request: PwRequest): Promise<string | undefined> {
    if (!['fetch', 'xhr'].includes(request.resourceType()) || !this.isFetchableRequest(request)) return 'only a fetch or XHR of the top frame, not a navigation or a child frame';
    const headers = await request.allHeaders();
    let site: string;
    try {
      site = new URL(this.options.site).origin;
    } catch {
      return 'only a request whose initiator origin is the site origin';
    }
    return initiatedBySite(headers, site) ? undefined : 'only a request whose initiator origin is the site origin';
  }

  /** What a saved record of a blocked write keeps: the method, the scheme, the masked host and path. Never a query, a body or a header. */
  private hideBlocked(record: Request): void {
    const { host, path } = maskedLocation(record.url);
    let scheme = 'https:';
    try {
      scheme = new URL(record.url).protocol;
    } catch {
      // The masked host already reads (hidden).
    }
    record.url = `${scheme}//${host}${path}`;
    record.postData = null;
    record.headers = {};
  }

  private blockWrite(method: string, url: string, via: 'request' | 'redirect', recordId?: string, why = '', navigation = false): void {
    const text = blockedText(method, url) + why;
    const key = `${via} ${text}`;
    const entry = this.readOnlyBlocks.get(key) ?? { text, via, count: 0, ids: new Set<string>() };
    entry.count += 1;
    if (recordId !== undefined) entry.ids.add(recordId);
    this.readOnlyBlocks.set(key, entry);
    const message = `read-only mode blocked ${via === 'redirect' ? 'a redirect to ' : ''}${text}`;
    this.readOnlyBlock ??= `read-only mode blocked ${blockedText(method, url)}`;
    if (navigation) this.readOnlyFailure ??= message;
  }

  takeReadOnlyFailure(): string | undefined {
    const failure = this.readOnlyFailure;
    this.readOnlyFailure = undefined;
    return failure;
  }

  takeReadOnlyBlock(): string | undefined {
    const block = this.readOnlyBlock;
    this.readOnlyBlock = undefined;
    return block;
  }

  private readOnlyFlags(): Flag[] {
    return [...this.readOnlyBlocks.values()].map((b) => ({
      type: 'flag',
      id: newId('flag'),
      runId: this.runId,
      kind: 'readOnlyBlocked',
      recordIds: [...b.ids],
      detail: `Read-only mode blocked ${b.count} ${b.via === 'redirect' ? 'redirect(s) to' : 'request(s):'} ${b.text}. Nothing was sent.`,
    }));
  }

  /** Answers a non-load request to a `serverHosts` host with the local container's response. It never reaches the remote host. */
  private async routeToContainer(route: Route, record: Request, origin: string): Promise<void> {
    const original = route.request();
    // A separate client, so the container's loopback address never reads or writes the context cookie jar.
    // allHeaders() holds the Cookie header Chromium would send, so SameSite and credentials mode already apply.
    // The client falls back to its own jar when the header is absent, so each call gets a client with an empty jar that no other call shares.
    // An empty cookie header must never be added: it would go out as an empty Cookie header.
    const { host: _host, ...browserHeaders } = await original.allHeaders();
    void _host;
    // After the browser's headers, so a value the browser sent is replaced. The recorded request keeps the browser's headers.
    const headers = { ...browserHeaders, [MARKER_HEADER]: MARKER_VALUE };
    record.outcome = 'stubbed';
    this.stubRecorded.add(record.id);
    let client: APIRequestContext | undefined;
    try {
      client = await playwrightRequest.newContext();
      const sentAt = nodeNow();
      const { pathAndQuery, unwrapped } = containerPathFor(original.url(), original.method(), original.postData(), this.options.serverHosts);
      // Counted before the fetch: a failed fetch of a translated request is still a translated request.
      if (unwrapped) this.loaderUnwrapped += 1;
      const response = await client.fetch(`${origin}${pathAndQuery}`, {
        method: original.method(),
        headers,
        data: original.postDataBuffer() ?? undefined,
        maxRedirects: 0,
      });
      this.containerFlights.set(record.id, { sentAt, answeredAt: nodeNow() });
      this.recordApiResponse(record, response);
      await route.fulfill({ response });
    } catch (error) {
      record.outcome = 'failed';
      record.failure = abortCode(error);
      await route.abort(abortCode(error));
    } finally {
      await client?.dispose().catch(() => undefined);
    }
  }

  private isStubbedCollection(record: Request): boolean {
    return isStubbedCollection(record, {
      networkMode: this.options.networkMode,
      serverHosts: this.options.serverHosts,
      trackers: this.trackers,
    });
  }

  /** Answers a gtm.js request, directly or through a loader, with the preview build, or from the test origin. Returns false when the request is not one of those. */
  private async routeGtm(route: Route, record: Request): Promise<boolean> {
    const { gtmOverride, testGtmOrigin } = this;
    // record.url may be redacted during a handoff window; match on the live URL.
    const liveUrl = route.request().url();
    let match = gtmOverride === undefined ? undefined : matchGtmRequest(liveUrl, record, gtmOverride);
    if (!match && gtmOverride && isCrossOriginLoaderCandidate(liveUrl, record.resourceType, this.options.site)) this.crossOriginScripts.add(liveUrl);
    if (!match && gtmOverride && !gtmOverride.loader && this.isUnseenLoaderCandidate(liveUrl, record)) {
      const sniff = await this.sniffLoader(route, liveUrl, gtmOverride.container);
      if (!sniff) return false;
      if (!sniff.matched) {
        await route.fulfill({ response: sniff.response });
        return true;
      }
      match = {
        applied: { way: 'loader', loader: 'stape', url: record.url, loses: 'everything the loader does beyond fetching the container' },
        pageParams: new URL(liveUrl).searchParams,
      };
    }
    const applied = match?.applied;
    if (!applied && !(testGtmOrigin && isGtmJsUrl(liveUrl))) return false;
    const target = applied ? previewFetchUrl(gtmOverride!, testGtmOrigin, match!.pageParams) : testOriginUrl(liveUrl, testGtmOrigin!);
    let response: APIResponse;
    try {
      response = await route.fetch({ url: target });
    } catch (error) {
      if (applied) this.run.gtmOverride!.applied.push({ ...applied, status: 0 });
      this.fetchErrors.push(error instanceof Error ? error.message : String(error));
      await route.abort('failed');
      return true;
    }
    if (applied) this.run.gtmOverride!.applied.push({ ...applied, status: response.status() });
    await route.fulfill({ response });
    return true;
  }

  private isUnseenLoaderCandidate(liveUrl: string, record: Request): boolean {
    if (this.loaderCandidates.get(liveUrl) === false) return false;
    if (!isSniffableLoader(liveUrl, record.resourceType, this.options.site, this.options.firstPartyHosts)) return false;
    return !isCollectionEndpoint(record, this.trackers) && !isKnownVendorCollection(record);
  }

  /** Fetches a script that may be a Stape loader and checks whether it is the container. Returns undefined when the fetch fails. A redirect is handed back unchanged, so Chromium follows it and the recorder sees every hop without a second request. */
  private async sniffLoader(route: Route, liveUrl: string, container: string): Promise<{ response: APIResponse; matched: boolean } | undefined> {
    try {
      const response = await route.fetch({ maxRedirects: 0 });
      if (response.status() >= 300 && response.status() < 400) {
        this.loaderCandidates.set(liveUrl, false);
        return { response, matched: false };
      }
      const matched = response.ok() && bodyHasContainer(await response.text(), container);
      this.loaderCandidates.set(liveUrl, matched);
      return { response, matched };
    } catch {
      return undefined;
    }
  }

  private recordServerContainer(
    requests: readonly Request[],
    hits: readonly Hit[],
    counts: { passThrough: ServerContainerPassThrough; passThroughAnswers: Record<keyof ServerContainerPassThrough, ServerContainerForwardAnswers>; refused: number; diagnostics: ServerContainerDiagnostics } | undefined,
    flags: Flag[],
  ): void {
    const options = this.options.serverContainer;
    if (!options) return;
    const fromContainer = new Set(requests.filter((r) => r.captured === 'serverContainer').map((r) => r.id));
    const failure = this.containerFailure;
    const diagnostics = counts && Object.keys(counts.diagnostics).length > 0 ? counts.diagnostics : undefined;
    this.run.serverContainer = {
      image: this.session?.image ?? options.image,
      startedAt: this.session?.startedAt ?? nodeNow(),
      requests: fromContainer.size,
      passThrough: counts?.passThrough ?? { serverjs: 0, config: 0, destination: 0 },
      ...(counts ? { passThroughAnswers: counts.passThroughAnswers } : {}),
      refused: counts?.refused ?? 0,
      // Read after the session stopped, because a late call is counted until the container stops.
      unrecorded: this.session?.unrecorded() ?? { late: 0, incomplete: 0 },
      unlinked: hits.filter((h) => fromContainer.has(h.requestId) && h.via === undefined).length,
      ...(failure ? { error: failure.errorClass } : {}),
      ...(diagnostics ? { diagnostics } : {}),
      ...(this.loaderUnwrapped > 0 ? { loaderUnwrapped: { loader: 'stape' as const, requests: this.loaderUnwrapped, loses: STAPE_LOADER_LOSES } } : {}),
    };
    if (failure) {
      flags.push({ type: 'flag', id: newId('flag'), runId: this.runId, kind: 'serverContainerFailed', recordIds: [], detail: `The server container did not run: ${failure.errorClass}.` });
    }
  }

  private gtmFailure(): string | undefined {
    const applied = this.run.gtmOverride?.applied;
    if (!applied || !this.gtmOverride) return undefined;
    const hint = applied.length === 0 ? loaderHint([...this.loaderCandidates.keys()], [...this.crossOriginScripts]) : '';
    return gtmFailureMessage(this.gtmOverride, applied, this.fetchErrors[0], hint);
  }

  /**
   * Playwright never routes the hops of a redirect chain, so a redirect to a collection endpoint would reach the
   * network in stub mode. Only same-origin, non-navigation requests of the top-level frame are fetched here, and
   * hops are followed only while they stay on that origin: Playwright's request client would otherwise send
   * cookies and Authorization across origins and keep Set-Cookie where Chromium would not.
   * Playwright's request client keeps its own cookie jar, which matches Chromium's rules only for the top-level
   * frame (a sandboxed child frame has an opaque origin, so its requests are cross-site for cookies), and a
   * fulfilled document loses its loopback address space. Everything else goes to Chromium untouched, and a
   * redirect from it to a collection endpoint can still leave the machine (flagged `stubBypass`). The first
   * collection hop gets the stub. A fetch with credentials: 'omit' cannot be seen from Playwright, so it is fetched
   * with the jar cookies (design §5.3).
   */
  private async routeWithRedirectCheck(route: Route, first: Request): Promise<void> {
    const original = route.request();
    if (!this.isFetchableRequest(original)) {
      if (this.options.readOnly && isWriteMethod(first.method)) {
        // A write that reaches here after the allow check lost its frame is never handed to the browser's own send.
        this.blockWrite(first.method, first.url, 'request', first.id);
        this.hideBlocked(first);
        first.outcome = 'failed';
        first.failure = READ_ONLY_FAILURE;
        await route.abort(READ_ONLY_ABORT);
        return;
      }
      this.handedToChromium.add(first.id);
      await route.continue();
      return;
    }
    let method = first.method;
    let postData: Buffer | null = original.postDataBuffer();
    let headers: Record<string, string> = original.headers();
    let url = first.url;
    let response: APIResponse;
    let current = first;
    this.selfRecorded.add(original);
    try {
      response = await route.fetch({ maxRedirects: 0, timeout: 0 });
    } catch (error) {
      await route.abort(abortCode(error));
      return;
    }
    this.recordApiResponse(current, response);
    for (let hops = 0; hops <= MAX_FOLLOWED_HOPS; hops++) {
      const location = response.headers().location;
      const status = response.status();
      if (!location || !this.isRedirectStatus(status)) break;
      let next: URL | null = null;
      try {
        next = new URL(location, url);
      } catch {
        // An unparsable Location is the browser's to reject.
      }
      if (!next || !/^https?:$/.test(next.protocol)) break;
      if (this.options.readOnly && redirectKeepsWrite(status, method)) {
        this.blockWrite(method, next.href, 'redirect', first.id);
        await route.abort(READ_ONLY_ABORT);
        return;
      }
      const toGet = [301, 302].includes(status) ? method === 'POST' : status === 303 && method !== 'HEAD';
      if (toGet) {
        if (method !== 'GET') headers = withoutMethodChangeHeaders(headers);
        method = 'GET';
        postData = null;
      }
      const hop = this.hopRecord(first, next.href, method, headers, postData);
      if (this.isStubbedCollection(hop)) {
        hop.outcome = 'stubbed';
        this.routed.add(hop.id);
        this.extraRequests.push(hop);
        const stub = stubResponse(first);
        this.recordResponseFor(hop, stub.status, setCookieNamesOf(stub.headers));
        await route.fulfill({ status: stub.status, headers: stub.headers, body: stub.body });
        return;
      }
      // The hop past the limit is still checked above, so a collection endpoint there is stubbed, not handed back.
      if (hops === MAX_FOLLOWED_HOPS || !this.isSameOriginUrl(next.href)) break;
      this.extraRequests.push(hop);
      this.routed.add(hop.id);
      current = hop;
      try {
        // route.fetch always falls back to the original request's body, and an explicit empty body adds a
        // content-type, so a hop with no body goes through the context's request client, which shares its cookies.
        response =
          postData === null
            ? await this.context.request.fetch(next.href, { method, headers, maxRedirects: 0, timeout: 0 })
            : await route.fetch({ url: next.href, method, headers, postData, maxRedirects: 0, timeout: 0 });
      } catch (error) {
        await route.abort(abortCode(error));
        return;
      }
      url = next.href;
      this.recordApiResponse(current, response);
    }
    // Chromium applies a handed-back redirect to the original request, so after a method change it must see a
    // 303, or a 307, 308 (any method) or 301/302 (non-POST) re-sends the original method and body to the next host.
    const isRedirect = this.isRedirectStatus(response.status());
    await route.fulfill(method !== first.method && isRedirect ? { response, status: 303 } : { response });
  }

  /** Read-only runs treat only the statuses Chromium follows as redirects, so a 300 or 304 is never followed or turned into a 303. */
  private isRedirectStatus(status: number): boolean {
    return this.options.readOnly ? [301, 302, 303, 307, 308].includes(status) : status >= 300 && status < 400;
  }

  private isSameOriginUrl(url: string): boolean {
    try {
      return new URL(url).origin === new URL(this.options.site).origin;
    } catch {
      return false;
    }
  }

  private isFetchableRequest(request: PwRequest): boolean {
    if (request.isNavigationRequest() || !isTopLevelFrameRequest(request)) return false;
    const frame = frameUrlOf(request);
    if (frame === null || !this.isSameOriginUrl(request.url())) return false;
    return frame === 'about:blank' || this.isSameOriginUrl(frame);
  }

  private hopRecord(first: Request, url: string, method: string, headers: Record<string, string>, postData: Buffer | null): Request {
    const body = postData === null ? null : postData.toString('utf8').slice(0, MAX_POST_DATA);
    const record = this.redactForHandoff({
      ...first,
      id: newId('request'),
      t: nodeNow(),
      method,
      url,
      initiator: 'redirect',
      headers: redactHeaders(headers),
      postData: body,
      outcome: 'passed',
    });
    const frameId = this.requestFrameIds.get(first.id);
    if (frameId !== undefined) this.requestFrameIds.set(record.id, frameId);
    return record;
  }

  private recordResponseFor(record: Request, status: number, setCookieNames: string[]): void {
    this.responses.push({ type: 'response', id: newId('response'), requestId: record.id, status, setCookieNames });
  }

  private recordApiResponse(record: Request, response: APIResponse): void {
    const setCookieNames = response
      .headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .flatMap((h) => setCookieNameOf(h.value));
    this.recordResponseFor(record, response.status(), setCookieNames);
  }

  get site(): string {
    return this.options.site;
  }

  setIdentity(identity: Identity): void {
    this.run.identity = { ...identity };
    this.run.identitySeed = identity.seed;
  }

  get graceWindowMs(): number {
    return this.run.graceWindowMs ?? DEFAULT_GRACE_MS;
  }

  /**
   * The hits of the browser's requests that started at or after `since`, decoded now. Server container calls are not here: they are decoded at close.
   * Each hit comes with its request's URL, for host matching.
   */
  browserHitsSince(since: number): { hit: Hit; url: string }[] {
    return [...this.requests.values(), ...this.extraRequests]
      .filter((r) => r.t >= since && r.captured === undefined)
      .flatMap((r) => decodeRequest(r, undefined, this.trackers).map((hit) => ({ hit, url: r.url })));
  }

  /** Requests, hits and dataLayer events recorded from now on carry this step's id, until the next step begins. */
  beginStep(label: string, index: number): Step {
    const step: Step = { type: 'step', id: newId('step'), runId: this.runId, index, label, startedAt: nodeNow(), endedAt: null };
    this.steps.push(step);
    this.currentStepId = step.id;
    return step;
  }

  /** What the recorder has seen so far while the step ran. */
  stepActivity(step: Step): StepActivity {
    const requests = [...this.requests.values(), ...this.extraRequests].filter((r) => r.stepId === step.id);
    const ids = new Set(requests.map((r) => r.id));
    return {
      requests,
      responses: this.responses.filter((r) => ids.has(r.requestId)),
      dataLayerEvents: this.dataLayerEvents.filter((e) => e.stepId === step.id),
    };
  }

  endStep(step: Step, error?: string): void {
    step.endedAt = nodeNow();
    if (error !== undefined) step.error = error;
  }

  /** Keeps a banner action for the run's epochs. Only actions that were carried out count. Banner times are page-clock readings. */
  recordBanner(result: BannerResult): void {
    if (result.result !== 'ok' || result.action === 'none') return;
    this.bannerEvents.push({
      t: pageTimeToEpoch(result.t, this.clockOffset),
      tEnd: pageTimeToEpoch(result.tEnd, this.clockOffset),
      action: result.action,
    });
  }

  private buildConsentEpochs(): ConsentEpoch[] {
    // The page's consent state comes from its main frame. A gtag call in an embedded frame has its own state.
    const mainFrameEvents = this.dataLayerEvents.filter((e) => e.frame?.main);
    const drafts = buildEpochs(this.bannerEvents, consentModeChanges(mainFrameEvents, Math.min(...this.bannerEvents.map((b) => b.t))), { startT: this.run.startedAt });
    return drafts.map((epoch) => ({
      type: 'consentEpoch',
      id: newId('consentEpoch'),
      runId: this.runId,
      ...epoch,
    }));
  }

  async checkpoint(label: string, step: Step | null): Promise<Checkpoint> {
    const host = new URL(this.options.site).hostname;
    // The value is compared in memory with the canary pool and never stored.
    const pool = this.options.canaries?.length ? canaryPool(this.options.canaries, this.run.identity) : undefined;
    const cookies: CheckpointCookie[] = (await this.context.cookies()).map((c) => {
      const domain = c.domain.replace(/^\./, '');
      const canary = pool?.match(c.value);
      return {
        name: c.name,
        domain: c.domain,
        expires: c.expires > 0 ? c.expires * 1000 : null,
        firstParty: isFirstParty(domain, host, this.options.firstPartyHosts ?? []),
        ...(canary === undefined ? {} : { canary }),
      };
    });
    const checkpoint: Checkpoint = {
      type: 'checkpoint',
      id: newId('checkpoint'),
      runId: this.runId,
      stepId: step?.id ?? this.currentStepId,
      label,
      t: nodeNow(),
      consentState: null,
      cookies,
    };
    this.checkpoints.push(checkpoint);
    return checkpoint;
  }

  async visit(url: string): Promise<Page> {
    const page = await this.context.newPage();
    await page.goto(url, { waitUntil: 'load' });
    return page;
  }

  /**
   * Makes the hook apply `rule` to matching pushes from now to the end of the run. Only the newest init script stays registered. It holds the rules of all steps so far, so
   * the open frames and the documents that load later hold the same rules in the same order. Sets `Run.mutatedPushes`, which then counts
   * the pushes the rules changed. Stub mode answers the vendor collection requests it knows from the recorder; it does not make a run safe from every request (§5.3).
   */
  async addPushMutation(rule: CompiledPushMutation): Promise<void> {
    if (this.options.networkMode !== 'stub') throw new Error(`mutatePushes needs network mode "stub", not "${this.options.networkMode}"`);
    if (this.mutationKey === undefined) throw new Error('mutatePushes was not asked for when the run started');
    this.mutationRules.push(rule);
    const script = setMutationsScript(this.mutationKey, this.mutationRules);
    // The new script holds every rule, so the old one goes only after it is in: a document that starts between the two gets all rules.
    const previous = this.mutationScript;
    this.mutationScript = await this.context.addInitScript(script);
    await previous?.dispose().catch(() => {});
    this.run.mutatedPushes ??= 0;
    for (const page of this.context.pages()) {
      for (const frame of page.frames()) {
        if (frame.url().startsWith('chrome-error:')) continue;
        let installed: unknown;
        try {
          installed = await frame.evaluate(script);
        } catch (error) {
          // A frame that went away or navigated gets the rules from the init script of its next document.
          if (page.isClosed() || frame.isDetached() || /context was destroyed|frame was detached|target closed|has been closed/i.test(String(error))) continue;
          throw new Error('mutatePushes could not be installed in an open frame');
        }
        if (installed !== 'installed') throw new Error('mutatePushes could not be installed in an open frame: the dataLayer hook is not there');
      }
    }
  }

  async wait(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async flushUnloadQueues(): Promise<void> {
    const script = `window.${UNLOAD_FLUSH}?.()`;
    // A page whose main thread is stuck never answers, so the wait is bounded.
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, TALLY_DEADLINE_MS);
    });
    const flushing = Promise.all(this.context.pages().map((page) => page.evaluate(script).catch(() => undefined)));
    await Promise.race([flushing, deadline]);
    clearTimeout(timer);
    await this.wait(50);
  }

  /** Asks each open frame how many items its hooked arrays hold, so a gap against the records can be flagged. */
  private async collectTallies(): Promise<FrameTally[]> {
    const names = hookedLayerNames(this.options.dataLayerNames);
    const tallies: FrameTally[] = [];
    let frames: { frame: Frame; top: boolean }[] = [];
    try {
      // page.frames() lists the main frame first.
      frames = this.context.pages().flatMap((page) => page.frames().map((frame, i) => ({ frame, top: i === 0 })));
    } catch {
      return tallies;
    }
    const script = `window.${DATALAYER_TALLY}?.()`;
    const asking = frames.map(async ({ frame, top }) => {
      try {
        const tally = validateTally(this.frameNumber(frame), await frame.evaluate(script), names);
        if (tally) tallies.push(top ? tally : { ...tally, untrapped: [] });
      } catch {
        // a frame that fails or detaches gets no flag
      }
    });
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, TALLY_DEADLINE_MS);
    });
    await Promise.race([Promise.all(asking), deadline]);
    clearTimeout(timer);
    return [...tallies];
  }

  private async tallyDataLayers(): Promise<Flag[]> {
    const tallies = await this.collectTallies();
    this.untrappedLayerNames = [...new Set(tallies.flatMap((t) => t.untrapped))];
    const start = Date.now();
    while (postedAhead(tallies, this.payloadCounts) && Date.now() - start < TALLY_POSTED_WAIT_MS) await this.wait(20);
    return buildTallyFlags(this.runId, tallies, this.payloadCounts);
  }

  private dataLayerReassignedFlags(requests: Request[]): Flag[] {
    const loaders = requests.filter((r) => isGoogleHostLoaderUrl(r.url)).map((r) => ({ t: r.t, doc: this.requestFrameIds.get(r.id) }));
    return buildDataLayerReassignedFlags({ runId: this.runId, reassigns: this.dataLayerReassigns, loaders });
  }

  private noteContainerExit(): void {
    if (this.session?.containerExited() && !this.containerFailure) {
      this.containerFailure = { errorClass: 'exited', message: 'The server container ended during the run.' };
    }
  }

  /** GTM calls back up to its event timeout after an event, so a report can arrive well after the last step. */
  private async waitForLateTagReports(): Promise<void> {
    if (this.tagReports.every((report) => report.side === 'server')) return;
    await waitForQuiet(() => this.lastTagReportAt, { quietMs: TAG_REPORT_QUIET_MS, maxMs: TAG_REPORT_MAX_WAIT_MS });
  }

  /** Closes the browser, decodes the requests and writes `<outDir>/<runId>.jsonl`. */
  async close(): Promise<RunResult> {
    const closeStartedAt = nodeNow();
    this.noteContainerExit();
    await this.waitForLateTagReports();
    if (this.options.networkMode !== 'live') await this.flushUnloadQueues();
    const tallyFlags = await this.tallyDataLayers();
    if (this.session) {
      const session = this.session;
      await waitForQuiet(() => session.lastCallAt());
      session.stopRecording();
      this.noteContainerExit();
    }
    this.closed = true;
    try {
      await this.browser.close();
    } catch (error) {
      this.removeNetLogDir?.();
      await this.stopSession();
      throw error;
    }
    await Promise.allSettled([...this.pending]);
    const containerCounts = this.session && { passThrough: this.session.passThrough(), passThroughAnswers: this.session.passThroughAnswers(), refused: this.session.refused(), diagnostics: this.session.diagnostics() };
    await this.stopSession();

    const netLog = await this.readNetLog();
    if (netLog) {
      const { requests: added, responses } = mergeNetLog(netLog, [...this.requests.values(), ...this.extraRequests], this.steps, this.trackers, this.runId, this.navigationWindows.list());
      this.extraRequests.push(...added);
      this.responses.push(...responses);
    }
    const requests = [...this.requests.values(), ...this.extraRequests];
    let hits: Hit[] = requests.flatMap((r) => decodeRequest(r, undefined, this.trackers));
    const consentEpochs = this.buildConsentEpochs();
    if (this.session) hits = linkServerHits({ hits, requests, serverHosts: this.options.serverHosts ?? [], identity: this.run.identity, inFlight: this.containerFlights, epochStarts: consentEpochs.map((e) => e.startT) });
    const flags = buildFlags({
      runId: this.runId,
      networkMode: this.options.networkMode,
      siteUrl: this.options.site,
      firstPartyHosts: this.options.firstPartyHosts,
      platformHosts: this.options.platformHosts,
      trackers: this.trackers,
      requests,
      hits,
      identity: this.run.identity,
      dataLayerEvents: this.dataLayerEvents,
      routedRequestIds: this.routed,
      responses: this.responses,
      handedToChromium: this.handedToChromium,
      redirectHeaderWithoutRedirect: this.redirectHeaderWithoutRedirect,
    });
    if (this.options.canaries?.length) {
      flags.push(...buildCanaryFlags({ runId: this.runId, siteUrl: this.options.site, firstPartyHosts: this.options.firstPartyHosts, serverHosts: this.options.serverHosts, requests, hits, checkpoints: this.checkpoints, canaries: this.options.canaries, identity: this.run.identity }));
    }
    if (!this.netLogPath) {
      const embedded = this.dataLayerEvents.filter((e) => !e.frame?.main);
      flags.push(...buildUnloadGapFlags({ runId: this.runId, networkMode: this.options.networkMode, events: embedded, hits, navigations: this.navigations, runEnd: closeStartedAt, eventFrames: this.eventFrames, requestFrames: new Map(requests.map((r) => [r.id, { id: this.requestFrameIds.get(r.id) ?? null, url: r.frameUrl }])), ignore: this.options.unloadGapIgnore }));
    } else if (!netLog) {
      flags.push({ type: 'flag', id: newId('flag'), runId: this.runId, kind: 'netLogUnreadable', recordIds: [], detail: 'The net log could not be read, so requests sent while a frame unloads may be missing.' });
    }
    flags.push(...this.dataLayerReassignedFlags(requests));
    const notHooked = buildDataLayerNotHookedFlag({ runId: this.runId, loaders: this.loaderLayers, hooked: this.options.dataLayerNames ?? [], untrapped: this.untrappedLayerNames });
    if (notHooked) flags.push(notHooked);
    flags.push(...tallyFlags);
    flags.push(...this.readOnlyFlags());
    this.recordServerContainer(requests, hits, containerCounts, flags);
    let records: RunRecords = {
      run: this.run,
      steps: this.steps,
      requests,
      responses: this.responses,
      hits,
      dataLayerEvents: this.dataLayerEvents,
      tagReports: this.tagReports,
      consentEpochs,
      checkpoints: this.checkpoints,
      results: [],
      flags,
      collectorReports: this.collectorReports.filter((r): r is CollectorReport => r.type === 'collectorReport'),
      invalidReports: this.collectorReports.filter((r): r is InvalidReport => r.type === 'invalidReport'),
    };
    const gtmOverrideFailure = this.gtmFailure();
    // Last step: decoding, flags and the built-in checks have seen the raw records.
    const scrubber = this.gtmOverride ? new Scrubber(this.gtmOverride.gtmAuth) : undefined;
    if (scrubber) records = scrubber.records(records);
    const writer = await RunWriter.create(this.options.outDir, records.run);
    try {
      for (const record of [
        ...records.requests,
        ...records.steps,
        ...records.checkpoints,
        ...records.responses,
        ...records.hits,
        ...records.dataLayerEvents,
        ...records.tagReports,
        ...records.consentEpochs,
        ...records.collectorReports,
        ...records.invalidReports,
        ...records.flags,
      ]) {
        await writer.append(record);
      }
    } finally {
      await writer.close();
    }
    const failure = gtmOverrideFailure && scrubber ? scrubber.text(gtmOverrideFailure) : gtmOverrideFailure;
    return { path: writer.path, records, ...(failure ? { gtmOverrideFailure: failure } : {}) };
  }
}

export function launchRecorder(options: RecorderOptions): Promise<Recorder> {
  return Recorder.launch(options);
}

export interface RecordVisitOptions extends RecorderOptions {
  startUrl: string;
  waitMs: number;
}

/** A run for now: visit the start URL, wait, close. */
export async function recordVisit(options: RecordVisitOptions): Promise<RunResult> {
  const recorder = await launchRecorder(options);
  try {
    await recorder.visit(options.startUrl);
    await recorder.wait(options.waitMs);
  } catch (error) {
    await recorder.close().catch(() => undefined);
    throw error;
  }
  return recorder.close();
}

function abortCode(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('ERR_CONNECTION_REFUSED') || message.includes('ECONNREFUSED')) return 'connectionrefused';
  if (message.includes('ERR_NAME_NOT_RESOLVED') || message.includes('ENOTFOUND')) return 'namenotresolved';
  if (message.includes('ETIMEDOUT') || message.includes('ERR_TIMED_OUT')) return 'timedout';
  if (message.includes('ECONNRESET') || message.includes('ERR_CONNECTION_RESET')) return 'connectionreset';
  return 'failed';
}

// Fetch spec and Chromium: a redirect that changes the method to GET drops the body, its headers and Origin.
const BODY_HEADERS = new Set(['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location', 'origin']);

function withoutMethodChangeHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !BODY_HEADERS.has(name.toLowerCase())));
}
