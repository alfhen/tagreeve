import type { Id } from './ids.ts';
import type { Identity } from './identity.ts';

export type ConsentValue = 'granted' | 'denied' | 'unknown';

export interface ConsentState {
  analytics: ConsentValue;
  ads: ConsentValue;
  adUserData: ConsentValue;
  adPersonalization: ConsentValue;
}

export interface HitConsent extends ConsentState {
  raw: Record<string, string>;
}

export type NetworkMode = 'stub' | 'server' | 'live';
export type RequestOutcome = 'passed' | 'stubbed' | 'failed';

export interface CaptureCoverage {
  page: boolean;
  iframe: boolean;
  dedicatedWorker: boolean;
  serviceWorker: 'chromium-only';
}

/**
 * Version 1 is the 0.2.0 record shape. Version 2 adds `Hit.fields`, `Hit.fieldsComplete` and `Hit.idFields`,
 * which a version 1 hit does not have. Version 3 adds `Request.captured: 'serverContainer'`, `Hit.via`,
 * `Run.serverContainer` and `Run.testServerContainer`. Version 4 adds `Run.label`, `Run.store` and
 * `DataLayerEvent.frame`, and a `Hit.via` with `by: 'clientId'` may be `exact`. Version 5 adds `TagReport.t`,
 * `TagReport.frame` and `TagReport.client`, `Hit.linkMiss`, `DataLayerEvent.layer`, `Request.frame`, the notes
 * `noTagReports` and `tagNameUnknown`, and the flag kinds `dataLayerReassigned` and `dataLayerNotHooked`.
 * 0.6.0-rc.3 adds, within version 5, the flag kind `dataLayerIncomplete` and the optional field `InvalidReport.got`.
 * 0.6.1 adds, within version 5, the flag kind `possibleRealDataPush` and the `HitLinkMiss.clientId` value `concurrentRequest`.
 * 0.9.0 adds, within version 5, the optional `Request.frame.page`.
 * 0.11.0 adds, within version 5, the note `noServerTagReports`.
 * 0.12.0 adds, within version 5, the optional field `Flag.realData` and the flag kind `vendorHostBlocked`.
 * 0.13.0 adds, within version 5, the flag kind `undecodedPayload`.
 * 0.15.0 adds, within version 5, the notes `exception` and `serverContainerSilent` and the optional field `ServerContainerRecord.diagnostics`.
 * A later change adds, within version 5, the note `serverContainerForward`, the optional field `ServerContainerRecord.passThroughAnswers`, and `ServerContainerRecord.diagnostics` on every container run that counted a line.
 * A later change adds, within version 5, the optional field `ServerContainerRecord.unrecorded`.
 * A new flag kind or a new optional field that an older reader of the same version reads correctly does not bump
 * the version. A new required field, or a changed meaning, does.
 * A record with no version is version 0.
 */
export const RECORD_SCHEMA_VERSION = 5;

export type ServerContainerErrorClass = 'dockerMissing' | 'imageMissing' | 'configRejected' | 'egressOpen' | 'exited' | 'notReady';

/** What the recording proxy forwarded to Google, by class. */
export interface ServerContainerPassThrough {
  serverjs: number;
  config: number;
  destination: number;
}

/** How the forwards of one class were answered. The four counts add up to the class's `passThrough` count. */
export interface ServerContainerForwardAnswers {
  /** Status below 400. */
  ok: number;
  /** Status 400 or more. */
  errorStatus: number;
  /** No answer: a connection error or the forward's time limit. */
  failed: number;
  /** Still open when the run read its counts. */
  unanswered: number;
}

/**
 * What the container's log lines were, by fixed category. The categories are defined in code, so no free text from the log
 * reaches a record. A category with no line is absent.
 */
export const SERVER_CONTAINER_DIAGNOSTIC_CATEGORIES = ['unclaimedRequest', 'tlsError', 'connectionError', 'proxyRefused', 'tagFailure', 'unrecognized'] as const;
export type ServerContainerDiagnosticCategory = (typeof SERVER_CONTAINER_DIAGNOSTIC_CATEGORIES)[number];
export type ServerContainerDiagnostics = Partial<Record<ServerContainerDiagnosticCategory, number>>;

/** Calls the recording missed. Counts only: no URL, method or body. */
export interface ServerContainerUnrecorded {
  /** Vendor calls the proxy answered after the recording stopped, counted until the container stopped. */
  late: number;
  /** Vendor-call requests whose connection closed before the proxy read them. The session's own stop is not counted. */
  incomplete: number;
}

/** Counts and the image only. Never the config, a container ID or a host name of the container. */
export interface ServerContainerRecord {
  /** The image reference, with its digest or ID. */
  image: string;
  startedAt: number;
  /** Calls the container made that were recorded. */
  requests: number;
  passThrough: ServerContainerPassThrough;
  /** How each forward was answered, by class. Counts only: no URL, ID or status code. Absent in a record written without the count. */
  passThroughAnswers?: Record<keyof ServerContainerPassThrough, ServerContainerForwardAnswers>;
  /** `407` answers the proxy sent. */
  refused: number;
  /** Hits decoded from container calls that have no `via`. */
  unlinked: number;
  /** Set when the container did not start or died. */
  error?: ServerContainerErrorClass;
  /** Set when a Stape loader request was sent to the container at its real path. Counts only: the translated URL is never stored. */
  loaderUnwrapped?: { loader: 'stape'; requests: number; loses: string };
  /** Set when the container's log had a line to count; an older record has it only when no hit was decoded from its calls. Counts per fixed category, never log text. */
  diagnostics?: ServerContainerDiagnostics;
  /** Present on every container run from the release that adds it; an older record has none. */
  unrecorded?: ServerContainerUnrecorded;
}

export interface GtmOverrideTag {
  id: string;
  name: string | null;
}

export interface GtmOverrideApplied {
  way: 'direct' | 'loader' | 'replace';
  /** Set for way 'loader'. */
  loader?: 'stape';
  /** The request the page made. Never the preview URL, which carries the auth value. */
  url: string;
  /** The preview fetch's status, or 0 when the fetch failed. */
  status: number;
  /** What the way gives up. Set for 'loader' and 'replace'. */
  loses?: string;
}

export interface GtmOverrideRecord {
  container: string;
  gtmPreview: string;
  gtmAuth: '[redacted]';
  /** Stored for later use, not evaluated. */
  expectedTags: GtmOverrideTag[];
  applied: GtmOverrideApplied[];
}

export interface Canary {
  source: 'urlParam';
  name: string;
  value: string;
}

export interface Run {
  type: 'run';
  id: Id<'run'>;
  /** Stamped by `RunWriter`. Absent only in files written before 0.2, which `readRun` reports as 0. */
  recordSchemaVersion?: number;
  scenario: string;
  site: string;
  startedAt: number;
  pingwrightVersion: string;
  browser: { name: string; version: string };
  networkMode: NetworkMode;
  gtmOverride: GtmOverrideRecord | null;
  /** Set when `TAGREEVE_TEST_GTM_ORIGIN` replaced the GTM origin in gtm.js fetches. */
  testGtmOrigin?: string;
  /** Read from `google_tag_manager[id]` where exposed. From version 5 on it is also written from web tag reports. */
  containerVersions: Record<string, string>;
  identity: Identity | null;
  identitySeed?: number;
  /** Set when the scenario asked for `options.canaries`: the fake click IDs put on the start URL. */
  canaries?: Canary[];
  coverage?: CaptureCoverage;
  /** The grace window the consent epochs were judged with: the scenario's `graceWindow`, or the default. */
  graceWindowMs?: number;
  /** The suite variant this run belongs to. A name, never a file path. */
  variant?: string;
  /** From `--label`: 1 to 40 lowercase letters, digits or hyphens. */
  label?: string;
  /** The store name of a `suite --stores` cell. */
  store?: string;
  /** The consent state of a `suite --consent` cell. */
  consentCell?: 'accept' | 'reject' | 'none' | 'withdraw';
  /** The viewport that was asked for. Absent means the Playwright default. */
  viewport?: { width: number; height: number };
  /** The region the browser context was set to. Absent means the machine's own locale and time zone. */
  region?: { name: string; locale: string; timezone: string };
  /** Set when `TAGREEVE_TEST_LOOPBACK_IS_HOSTED` made the `fill`, `select` and `evaluate` guards treat loopback hosts as hosted. */
  testLoopbackHosted?: true;
  /** Set by a `mutatePushes` step: how many dataLayer pushes its rules changed. 0 means no push changed: the rules matched nothing, or what they matched was already as they set it or could not be changed. A baseline is never saved from a record that has it. */
  mutatedPushes?: number;
  /** Set when `--server-container` ran the user's server container. */
  serverContainer?: ServerContainerRecord;
  /** Set when the stand-in container of `TAGREEVE_TEST_SERVER_CONTAINER_CMD` ran in place of a real one. */
  testServerContainer?: true;
  /** Set when the run had read-only mode on, blocked or not. A block is a `readOnlyBlocked` flag. */
  readOnly?: true;
}

export interface Step {
  type: 'step';
  id: Id<'stp'>;
  runId: Id<'run'>;
  index: number;
  label: string;
  /** Index of the selector in an `any` locator that the step used. */
  locator?: number;
  startedAt: number;
  endedAt: number | null;
  /** What ended a `handoff` step. Absent on other steps and on older records. */
  handoffEnd?: 'done' | 'enter' | 'until' | 'timeout';
  /** Selectors of `optional` fill entries whose field was not on the page. Never values. */
  skippedFields?: string[];
  /** Set on a `payment` step once its first key is typed. `testMode` says whether the user declared the host or the page showed the marker. Never the values. */
  payment?: { provider: string; mode: 'test'; testMode?: 'declared' | 'marker' };
  /** Why the step failed. Absent when it passed. */
  error?: string;
}

export interface Request {
  type: 'request';
  id: Id<'req'>;
  runId: Id<'run'>;
  stepId: Id<'stp'> | null;
  t: number;
  method: string;
  url: string;
  resourceType: string;
  frameUrl: string | null;
  initiator: string | null;
  headers: Record<string, string>;
  postData: string | null;
  outcome: RequestOutcome;
  /** Playwright's errorText for a failed request, such as `net::ERR_ABORTED`. */
  failure?: string;
  /** Set when `postData` and the URL's query values were replaced because a person was typing during a handoff. */
  redacted?: 'handoff';
  /** Sorted lower-case names of the secrets replaced in a server container call's URL, body or headers. Never values. */
  secretsRedacted?: string[];
  /**
   * Absent when a browser hook saw the request. `netlog`: found in Chromium's net log only, so `postData` is null.
   * `serverContainer`: a call the server container made, seen by the recording proxy. It was answered locally.
   */
  captured?: 'netlog' | 'serverContainer';
  /** The frame that made the request. `n` is the run's number for that frame. Never a URL. Absent before version 5, which reads as unknown. */
  frame?: RequestFrame;
}

export interface Response {
  type: 'response';
  id: Id<'res'>;
  requestId: Id<'req'>;
  status: number;
  setCookieNames: string[];
}

export interface HashedId {
  present: boolean;
  /** Whether the hash matches the run's fake identity. Null when the run has no identity or the hash cannot be compared. */
  matchesIdentity: boolean | null;
}

export interface HitIds {
  user_id?: boolean;
  client_id?: boolean;
  /** Hashed identity fields by parameter name. */
  hashes?: Record<string, HashedId>;
  /** Other identifiers (click IDs, decoder-specific names) by presence. */
  [key: string]: boolean | Record<string, HashedId> | undefined;
}

export interface HitVia {
  /** The browser hit this hit most likely came from. */
  hitId: Id<'hit'>;
  by: 'eventId' | 'clientId' | 'identity';
  /**
   * `exact` is proven: by event ID and event name, or by client ID and event name on the one browser hit
   * whose request to the container was in flight, or was answered at most 2000 ms before the call with no other request and no consent change in between. `probable`: a shared value.
   */
  confidence: 'exact' | 'probable';
}

export interface Hit {
  type: 'hit';
  id: Id<'hit'>;
  runId: Id<'run'>;
  stepId: Id<'stp'> | null;
  requestId: Id<'req'>;
  t: number;
  vendor: string;
  event: string | null;
  consent: HitConsent;
  ids: HitIds;
  page: string | null;
  transport: string;
  params: Record<string, string>;
  /**
   * Sorted, unique names of the non-empty fields in the decoded payload of this hit (query, body, `dtdc`).
   * Nested names use dots and arrays collapse to `[]`. Never holds a value. Absent on version 1 records.
   */
  fields?: string[];
  /** False when the decoder could not see the whole payload. A rule that reads `fields` must not pass on such a hit. */
  fieldsComplete?: boolean;
  /** The subset of `fields` taken to be identifiers. Names only. */
  idFields?: string[];
  /** Set on a hit decoded from a server container call that was linked to a browser hit. */
  via?: HitVia;
  /** Set on a server container hit that is not `exact`: why each linking rule did not prove a link. */
  linkMiss?: HitLinkMiss;
}

/**
 * One class name per linking rule. Rule 1 (event ID) is tried first, rule 2 (client ID) only after it.
 * Class names only, never an ID or a value.
 */
export interface HitLinkMiss {
  /** Rule 1. `none`: the call carries no event ID or no event name. `noMatch`: no browser hit has that event ID and event name. `several`: more than one does. */
  eventId: 'none' | 'noMatch' | 'several';
  /**
   * Rule 2, the first reason that applies. `noClientId`: no event name, or no client ID of at least 8 characters.
   * `noSameKeyHit`: no browser hit shares the key. `severalSameKeyHits`: more than one does.
   * `answeredBefore`: one same-key hit, and the call came more than 2000 ms after its answer, a consent epoch started between the hit and the call, there are no epoch starts, or it has no window.
   * `concurrentRequest`: one same-key hit in flight or answered, but another container-routed browser request that shares a client ID
   * or has no decoded hit was sent between that hit and the call.
   */
  clientId: 'noClientId' | 'noSameKeyHit' | 'severalSameKeyHits' | 'answeredBefore' | 'concurrentRequest';
}

export interface DataLayerEvent {
  type: 'dataLayerEvent';
  id: Id<'dle'>;
  runId: Id<'run'>;
  stepId: Id<'stp'> | null;
  t: number;
  event: string | null;
  /** Read after the push returns, because GTM assigns it while handling the push. */
  gtmUniqueEventId: number | null;
  /** The pushed arguments, JSON-safe. A gtag() call is its argument list; any other push is `[item]`. */
  args: unknown[];
  isConsentCommand: boolean;
  /** The frame that made the push. `n` is the run's number for that frame. Absent on a version 3 event, which reads as unknown. */
  frame?: DataLayerFrame;
  /** The name of the hooked global when it is not `dataLayer`. Absent for `dataLayer`. */
  layer?: string;
}

export interface DataLayerFrame {
  main: boolean;
  n: number;
}

/** A request's frame. `page` is the run's number for the page (tab or popup) that holds the frame. Never a URL. Absent before 0.9.0. */
export interface RequestFrame extends DataLayerFrame {
  page?: number;
}

/** The status values GTM reports for a tag. */
export const GTM_TAG_STATUSES: readonly string[] = ['success', 'failure', 'exception', 'timeout'];

export interface TagStatus {
  id: string;
  name: string | null;
  /** One of `GTM_TAG_STATUSES`. Any other string is kept as GTM sent it. */
  status: string;
  executionTime: number | null;
}

export interface TagReport {
  type: 'tagReport';
  id: Id<'tag'>;
  runId: Id<'run'>;
  stepId: Id<'stp'> | null;
  container: string;
  side: 'web' | 'server';
  /** The arrival time of the report on the shared clock, never a time the page gave. Required from version 5. */
  t: number;
  event: string;
  gtmUniqueEventId: number | null;
  /** The frame the report came from, for a web report. */
  frame?: DataLayerFrame;
  /** The server client name. Reserved for the server reporter. */
  client?: string;
  tags: TagStatus[];
}

export interface ConsentEpoch {
  type: 'consentEpoch';
  id: Id<'cep'>;
  runId: Id<'run'>;
  startT: number;
  endT: number | null;
  source: string;
  /** What `epoch(label=<label>)` matches: `undecided` until the visitor answered, then the banner action's outcome, or `withdrawn`. */
  label: 'undecided' | 'granted' | 'denied' | 'mixed' | 'withdrawn';
  /** On a withdrawn epoch, the label it had before: what the banner action or update was. */
  outcome?: 'granted' | 'denied' | 'mixed';
  /** The Consent Mode state in the epoch, which may be mixed. In the undecided epoch it is the default. */
  state: ConsentState;
  /** On an epoch backed by a banner action, when the action started on the shared clock. `startT` is its end, or the paired Consent Mode update when that comes first. Absent on the undecided epoch and on an epoch with no banner action. */
  decisionT?: number;
}

export interface CheckpointCookie {
  name: string;
  domain: string;
  expires: number | null;
  firstParty: boolean;
  /** Set when the cookie value held a canary: the canary's name. The value is never stored. */
  canary?: string;
}

export interface Checkpoint {
  type: 'checkpoint';
  id: Id<'ckp'>;
  runId: Id<'run'>;
  stepId: Id<'stp'> | null;
  label: string;
  /** When the checkpoint was taken, on the same clock as `Request.t`. Absent on older records. */
  t?: number;
  consentState: ConsentState | null;
  cookies: CheckpointCookie[];
}

export interface Result {
  type: 'result';
  id: Id<'rsl'>;
  runId: Id<'run'>;
  expectation: string;
  pass: boolean;
  evidence: string[];
  message?: string;
  /** Set on built-in checks. A failed `warn` result does not change the exit code. Absent means `fail`. */
  severity?: Severity;
  /** Why the result is not a plain pass or fail. */
  note?: ResultNote;
}

export type ResultNote =
  | 'stubNoCookies'
  | 'cannotEvaluateBody'
  | 'fieldsNotRecorded'
  | 'cookieNotStored'
  | 'nestedNameOnly'
  | 'serverSendProbableLink'
  | 'serverSendUnlinked'
  | 'serverContainerRejected'
  | 'serverContainerSilent'
  | 'serverContainerForward'
  | 'noTagReports'
  | 'noServerTagReports'
  | 'tagNameUnknown'
  // A result that holds the findings an option exception took out of a check.
  | 'exception';

export type Severity = 'fail' | 'warn';

export type FlagKind =
  | 'unknownDestination'
  | 'firstPartySubdomain'
  | 'possibleRealData'
  // A `dataLayer` push holds data that is not from the run identity. A warning only: the `possibleRealData` check does not count it.
  | 'possibleRealDataPush'
  | 'sandboxPageUrl'
  | 'stubBypass'
  | 'unloadGap'
  | 'netLogUnreadable'
  | 'serverContainerFailed'
  // `dataLayerReassigned` is written by the per-name init script hook (J08).
  | 'dataLayerReassigned'
  | 'dataLayerNotHooked'
  | 'dataLayerIncomplete'
  // A canary or identity value seen in a request to a non-first-party host. `route` says where it came from and where it went.
  | 'identifierRoute'
  // One per run with canaries: what the route search covered and what it skipped.
  | 'canarySearch'
  // A browser request to a vendor host failed with a code that a DNS or ad-block filter on the test machine gives. One per host, with no path or query.
  | 'vendorHostBlocked'
  // A passed request to the site host has an encoded query payload that no decoder claims, in `stub` mode. One per masked path, masked name and payload kind. The detail holds no value.
  | 'undecodedPayload'
  // A read-only run stopped a write request. One per method, host and masked path. The detail holds no body and no query.
  | 'readOnlyBlocked'
  | (string & {});

/** Where a planted value came from. Names only: a canary name, or `email` or `phone` for the identity. */
export interface RouteSource {
  source: 'urlParam' | 'identity';
  name: string;
}

export interface RouteSink {
  requestId: string;
  host: string;
  vendor: string;
  /** The name of the field that held the value, as `(other)` when it looks like a value. Never a raw value-like name. */
  field: string;
  /** How the value was written: `plain`, `url`, `base64`, `base64url`, `sha256`, or `other` for a cookie prefix such as `GCL.` or `fb.1.`. */
  transform: string;
}

/** `pageUrl`: only in a page or referrer field. `direct`: under its own name, or an identity value. `cookie`: a checkpoint saw it in a first-party cookie before the sink. `unknown`: anywhere else. */
export type RouteKind = 'direct' | 'pageUrl' | 'cookie' | 'unknown';

/** A step between source and sink. `name` is masked like every name in a route. */
export interface CookieHop {
  kind: 'cookie';
  name: string;
  checkpointId: Id<'ckp'>;
}

/** A step from a browser hit to a server call. `hitId` is the browser hit. Only the type lives here. */
export interface HitHop {
  kind: 'hit';
  hitId: Id<'hit'>;
  confidence: HitVia['confidence'];
}

export type RouteHop = CookieHop | HitHop;

export interface FlagRoute {
  kind: RouteKind;
  source: RouteSource;
  sink: RouteSink;
  /** The steps between source and sink. Empty until a hop is traced. */
  hops: RouteHop[];
}

export interface Flag {
  type: 'flag';
  id: Id<'flg'>;
  runId: Id<'run'>;
  kind: FlagKind;
  recordIds: string[];
  detail: string;
  /** Set on an `identifierRoute` flag. */
  route?: FlagRoute;
  /** Set on a `possibleRealData` flag. Where the finding sits, so a check can group it without parsing `detail`. Holds no value. */
  realData?: FlagRealData;
}

export interface FlagRealData {
  /** The request host, with value-like labels masked. Absent when the request has no host. */
  host?: string;
  /** Every place the finding names: `the URL`, `the body` or a field name. `detail` shows at most five. */
  places: string[];
  /** The raw request host is first party by design 5.3. */
  firstParty: boolean;
}

/** A report that arrived at the collector origin and passed schema validation. */
export interface CollectorReport {
  type: 'collectorReport';
  id: Id<'rpt'>;
  runId: Id<'run'>;
  t: number;
  source: string;
  payload: unknown;
}

/** A report that arrived at the collector origin and failed validation. */
export interface InvalidReport {
  type: 'invalidReport';
  id: Id<'rpt'>;
  runId: Id<'run'>;
  t: number;
  error: string;
  /**
   * For a tag report that failed on the type or shape of a field: the type class of the rejected value. Never the value.
   */
  got?: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null' | 'undefined';
  body: string;
}

export type TagreeveRecord =
  | Run
  | Step
  | Request
  | Response
  | Hit
  | DataLayerEvent
  | TagReport
  | ConsentEpoch
  | Checkpoint
  | Result
  | Flag
  | CollectorReport
  | InvalidReport;

export type RecordType = TagreeveRecord['type'];
