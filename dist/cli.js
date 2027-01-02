#!/usr/bin/env node

// packages/recorder/src/origins.ts
var COLLECTOR_ORIGIN = "https://collector.tagreeve.invalid";
var SELFTEST_ORIGIN = "https://selftest.tagreeve.invalid";

// packages/recorder/src/user-agent.ts
function osToken() {
  switch (process.platform) {
    case "darwin":
      return "Macintosh; Intel Mac OS X 10_15_7";
    case "win32":
      return "Windows NT 10.0; Win64; x64";
    default:
      return "X11; Linux x86_64";
  }
}
function chromeUserAgent(browserVersion) {
  const major = browserVersion.split(".")[0];
  return `Mozilla/5.0 (${osToken()}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

// packages/core/src/ids.ts
import { randomBytes } from "node:crypto";
var idPrefixes = {
  run: "run",
  step: "stp",
  request: "req",
  response: "res",
  hit: "hit",
  dataLayerEvent: "dle",
  tagReport: "tag",
  consentEpoch: "cep",
  checkpoint: "ckp",
  result: "rsl",
  flag: "flg",
  collectorReport: "rpt"
};
var ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
var TIME_LEN = 10;
var RANDOM_LEN = 16;
var RANDOM_MAX = (1n << 80n) - 1n;
var lastTime = -1;
var lastRandom = 0n;
function encode(value, length) {
  let out = "";
  for (let i = 0; i < length; i++) {
    out = ALPHABET[Number(value & 31n)] + out;
    value >>= 5n;
  }
  return out;
}
function freshRandom() {
  return BigInt("0x" + randomBytes(10).toString("hex")) >> 1n;
}
function ulid(now = Date.now()) {
  let time = now;
  if (time <= lastTime) {
    time = lastTime;
    lastRandom += 1n;
    if (lastRandom > RANDOM_MAX) {
      time += 1;
      lastRandom = freshRandom();
    }
  } else {
    lastRandom = freshRandom();
  }
  lastTime = time;
  return encode(BigInt(time), TIME_LEN) + encode(lastRandom, RANDOM_LEN);
}
function newId(kind, now) {
  return `${idPrefixes[kind]}_${ulid(now)}`;
}
function idKind(id) {
  const sep3 = id.indexOf("_");
  if (sep3 < 0) return void 0;
  const prefix = id.slice(0, sep3);
  const entry = Object.entries(idPrefixes).find(([, p]) => p === prefix);
  return entry ? entry[0] : void 0;
}
var ID_PATTERN = new RegExp(`^[a-z]{3}_[${ALPHABET}]{26}$`);
function isId(value, kind) {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) return false;
  return kind ? value.startsWith(`${idPrefixes[kind]}_`) : idKind(value) !== void 0;
}

// packages/core/src/clock.ts
function nodeNow() {
  return Date.now();
}
var pageNowExpression = "performance.timeOrigin + performance.now()";
function measurePageOffset(nodeTime, pageTime) {
  return nodeTime - pageTime;
}
function bestPageOffset(samples) {
  let best;
  for (const s of samples) {
    const rtt = s.after - s.before;
    const offset = measurePageOffset(s.before + rtt / 2, s.page);
    if (!best || rtt < best.rtt) best = { rtt, offset };
  }
  if (!best) throw new Error("bestPageOffset needs at least one sample");
  return best.offset;
}
function pageTimeToEpoch(pageTime, offset) {
  return pageTime + offset;
}

// packages/core/src/records.ts
var RECORD_SCHEMA_VERSION = 5;
var GTM_TAG_STATUSES = ["success", "failure", "exception", "timeout"];

// packages/core/src/store.ts
import { createReadStream } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { join } from "node:path";
function runFilePath(runsDir, runId) {
  if (!isId(runId, "run")) throw new Error(`invalid run id: ${JSON.stringify(runId)}`);
  return join(runsDir, `${runId}.jsonl`);
}
var RunWriter = class _RunWriter {
  constructor(path, handle) {
    this.path = path;
    this.handle = handle;
  }
  path;
  handle;
  queue = Promise.resolve();
  closed = false;
  static async create(runsDir, run) {
    await mkdir(runsDir, { recursive: true });
    const path = runFilePath(runsDir, run.id);
    const handle = await open(path, "wx");
    const writer = new _RunWriter(path, handle);
    await writer.append({ ...run, recordSchemaVersion: RECORD_SCHEMA_VERSION });
    return writer;
  }
  append(record) {
    if (this.closed) return Promise.reject(new Error("RunWriter is closed"));
    const line = jsonLine(record);
    const next = this.queue.then(() => this.handle.appendFile(line));
    this.queue = next.catch(() => void 0);
    return next;
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    await this.queue;
    await this.handle.close();
  }
};
function jsonText(value) {
  return JSON.stringify(value).replace(/[\u2028\u2029]/g, (c) => c === "\u2028" ? "\\u2028" : "\\u2029");
}
function jsonLine(value) {
  return jsonText(value) + "\n";
}
async function* readLines(input) {
  let rest = "";
  let scanned = 0;
  for await (const chunk of input) {
    rest += chunk;
    let from = 0;
    for (let at = rest.indexOf("\n", Math.max(from, scanned)); at >= 0; at = rest.indexOf("\n", from)) {
      yield rest.slice(from, at);
      from = at + 1;
    }
    rest = rest.slice(from);
    scanned = rest.length;
  }
  if (rest !== "") yield rest;
}
function emptyRecords(run) {
  return {
    run,
    steps: [],
    requests: [],
    responses: [],
    hits: [],
    dataLayerEvents: [],
    tagReports: [],
    consentEpochs: [],
    checkpoints: [],
    results: [],
    flags: [],
    collectorReports: [],
    invalidReports: []
  };
}
function upsert(list7, record) {
  const at = list7.findIndex((r) => r.id === record.id);
  if (at < 0) list7.push(record);
  else list7[at] = record;
}
function validRegion(region) {
  if (typeof region !== "object" || region === null || Array.isArray(region)) return false;
  const { name, locale, timezone } = region;
  return [name, locale, timezone].every((part) => typeof part === "string" && part !== "");
}
function missingRunFields(run) {
  const missing = [];
  if (typeof run.id !== "string" || !isId(run.id, "run")) missing.push("id");
  if (typeof run.scenario !== "string") missing.push("scenario");
  if (typeof run.site !== "string") missing.push("site");
  if (typeof run.startedAt !== "number") missing.push("startedAt");
  if (run.region !== void 0 && !validRegion(run.region)) missing.push("a valid region (name, locale and timezone as text)");
  return missing;
}
async function readRun(path, options = {}) {
  const warn = options.onWarning ?? ((message) => console.warn(message));
  let out;
  let lineNo = 0;
  let badLine = 0;
  for await (const line of readLines(createReadStream(path, "utf8"))) {
    lineNo++;
    if (line.trim() === "") continue;
    if (badLine) throw new Error(`${path}:${badLine}: invalid JSON`);
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      badLine = lineNo;
      continue;
    }
    if (typeof record !== "object" || record === null || Array.isArray(record)) {
      throw new Error(`${path}:${lineNo}: record must be a JSON object`);
    }
    if (!out) {
      if (record.type !== "run") throw new Error(`${path}:${lineNo}: first record must be a run`);
      const missing = missingRunFields(record);
      if (missing.length) throw new Error(`${path}:${lineNo}: run record is missing ${missing.join(", ")}`);
      out = emptyRecords(record);
      const version = record.recordSchemaVersion;
      if (version === void 0) {
        record.recordSchemaVersion = 0;
      } else if (!Number.isInteger(version) || version < 0) {
        throw new Error(`${path}:${lineNo}: recordSchemaVersion must be a non-negative integer`);
      } else if (version > RECORD_SCHEMA_VERSION) {
        warn(
          `${path}: record schema version ${version} is newer than this reader knows (${RECORD_SCHEMA_VERSION}); fields may be missing or misread`
        );
      }
      continue;
    }
    switch (record.type) {
      case "run":
        throw new Error(`${path}:${lineNo}: more than one run record`);
      case "step":
        upsert(out.steps, record);
        break;
      case "request":
        out.requests.push(record);
        break;
      case "response":
        out.responses.push(record);
        break;
      case "hit":
        out.hits.push(record);
        break;
      case "dataLayerEvent":
        out.dataLayerEvents.push(record);
        break;
      case "tagReport":
        out.tagReports.push(record);
        break;
      case "consentEpoch":
        upsert(out.consentEpochs, record);
        break;
      case "checkpoint":
        out.checkpoints.push(record);
        break;
      case "result":
        out.results.push(record);
        break;
      case "flag":
        out.flags.push(record);
        break;
      case "collectorReport":
        out.collectorReports.push(record);
        break;
      case "invalidReport":
        out.invalidReports.push(record);
        break;
      default:
        throw new Error(`${path}:${lineNo}: unknown record type ${String(record.type)}`);
    }
  }
  if (!out) throw new Error(badLine ? `${path}:${badLine}: invalid JSON` : `${path}: empty run file`);
  if (badLine) out.truncatedAtLine = badLine;
  return out;
}

// packages/core/src/identity.ts
import { createHash } from "node:crypto";
import { Faker, base, de, en, en_GB, en_US, sv } from "@faker-js/faker";
var US_AREA_CODES = [201, 202, 206, 212, 213, 214, 305, 312, 404, 415, 512, 602, 617, 702, 718, 808];
var US = {
  locale: [en_US, en, base],
  zip: (faker) => faker.location.zipCode("#####"),
  phone: (faker) => `+1${faker.helpers.arrayElement(US_AREA_CODES)}5550${faker.number.int({ min: 100, max: 199 })}`,
  nationalDigits: (digits2) => digits2.slice(1)
};
var SE = {
  locale: [sv, en, base],
  zip: (faker) => String(faker.number.int({ min: 100, max: 984 })) + " " + faker.string.numeric(2),
  phone: (faker) => `+4670174${String(faker.number.int({ min: 605, max: 699 })).padStart(4, "0")}`,
  nationalDigits: (digits2) => "0" + digits2.slice(2)
};
var GB = {
  locale: [en_GB, en, base],
  // The en_GB locale patterns can give shapes such as "SW54 27L".
  zip: (faker) => faker.helpers.fromRegExp("[A-PR-UWYZ][A-HK-Y]?[0-9] [0-9][ABD-HJLNP-UW-Z]{2}"),
  phone: (faker) => `+447700900${String(faker.number.int({ min: 0, max: 999 })).padStart(3, "0")}`,
  nationalDigits: (digits2) => "0" + digits2.slice(2)
};
var DE = {
  locale: [de, en, base],
  zip: (faker) => faker.location.zipCode(),
  phone: (faker) => `+493023125${String(faker.number.int({ min: 0, max: 999 })).padStart(3, "0")}`,
  nationalDigits: (digits2) => "0" + digits2.slice(2)
};
var COUNTRIES = { US, SE, GB, DE };
var FICTIONAL_PHONE_HINT = {
  US: "+1 <area code> 555 0100 to 0199",
  SE: "+46 70 174 0605 to 0699",
  GB: "+44 7700 900000 to 900999",
  DE: "+49 30 23125000 to 23125999"
};
function hasCountryFormat(country) {
  return Object.hasOwn(COUNTRIES, country.toUpperCase());
}
function createIdentity(seed, options = {}) {
  const country = options.country ?? "US";
  const format = (hasCountryFormat(country) ? COUNTRIES[country.toUpperCase()] : void 0) ?? US;
  const faker = new Faker({ locale: format.locale });
  faker.seed(seed);
  const firstName = faker.person.firstName();
  const lastName = faker.person.lastName();
  const tag = faker.string.alphanumeric({ length: 4, casing: "lower" });
  const phone = format.phone(faker);
  return {
    seed,
    firstName,
    lastName,
    email: `${firstName}.${lastName}.${tag}@example.com`.toLowerCase().replace(/[^a-z0-9.@]/g, ""),
    phone,
    address1: faker.location.streetAddress(),
    city: faker.location.city(),
    zip: format.zip(faker),
    country
  };
}
function normalizeEmail(email) {
  return email.trim().toLowerCase();
}
function normalizePhone(phone) {
  return "+" + phone.replace(/\D/g, "");
}
function sha256(value) {
  const digest2 = createHash("sha256").update(value, "utf8").digest();
  return {
    hex: digest2.toString("hex"),
    base64: digest2.toString("base64"),
    base64url: digest2.toString("base64url")
  };
}
function hashEmail(email) {
  return sha256(normalizeEmail(email));
}
function hashPhone(phone) {
  return sha256(normalizePhone(phone));
}
function hashPhoneDigits(phone) {
  return sha256(phone.replace(/\D/g, ""));
}
var MAX_DEPTH = 3;
var EMAIL = /(?<![a-z0-9._+-])[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
var FILE_EXTENSION = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|css|js|mjs|json|map|woff2?|ttf|otf|eot|wasm|webm)$/i;
var PHONE = /(?<=^|[=\s"']|tel:)\+(?=\d)\d(?:[ .-]?\d){7,14}(?!\d|\+\d)|(?<=^|[=\s"'])\+\d+(?:\+\d+)+(?=$|[&\s"'])|\(\d{3}\)\s?\d{3}[-.\s]\d{4}|(?<![\w-])(?:1[-.\s])?\d{3}[-.\s]\d{3}[-.\s]\d{4}(?![\w-])/g;
var HASH = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/gi;
var NON_PERSONAL_HASH_KEYS = /* @__PURE__ */ new Set([
  "hmac",
  "client_id",
  "clientid",
  "client_id_hash",
  "clientidhash",
  "cid",
  "controllerid",
  "controller_id",
  "visitor_id",
  "visitorid",
  "device_id",
  "deviceid",
  "session_id",
  "sessionid",
  "anonymous_id",
  "anonymousid",
  "state",
  "nonce",
  "csrf",
  "csrf_token",
  "csrftoken"
]);
var REUSABLE_ID_KEYS = /* @__PURE__ */ new Set(["uid", "user_id", "userid", "external_id", "externalid", "id", "uuid", "guid"]);
var KEY_PREFIX = /^(?:epn?|up|upn|cd|ud)[._]/;
var KEY_BEFORE_VALUE = /([\w.[\]-]+)["']?\s*[=:]\s*["']?$/;
var MULTIPART_KEY = /\bname=["']([\w.[\]-]+)["'][^\r\n]*\r?\n(?:[^\r\n]+\r?\n)*\r?\n$/;
var BASE64_TOKEN = /[A-Za-z0-9+/_-]{12,}={0,2}/g;
function tryUrlDecode(text2) {
  if (!/%[0-9a-f]{2}/i.test(text2)) return void 0;
  return text2.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}
var utf8Lenient = new TextDecoder("utf-8");
var EDGE = 4;
var MIN_BYTES_FOR_EDGES = 12;
function binaryShare(text2) {
  let total2 = 0;
  let binary = 0;
  for (const ch of text2) {
    total2++;
    const c = ch.codePointAt(0);
    if (c === 65533 || c < 32 && c !== 9 && c !== 10 && c !== 13 || c === 127) binary++;
  }
  return total2 === 0 ? 0 : binary / total2;
}
function tryBase64Decode(token) {
  const bytes = Buffer.from(token.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (bytes.length < 8) return void 0;
  const text2 = utf8Lenient.decode(bytes);
  const inner = bytes.length >= MIN_BYTES_FOR_EDGES ? [...text2].slice(EDGE, -EDGE) : [...text2];
  if (inner.length < 4) return void 0;
  return binaryShare(inner.join("")) <= 0.05 ? text2 : void 0;
}
function hasUrlEscapes(text2) {
  const decoded = tryUrlDecode(text2);
  return decoded !== void 0 && decoded !== text2;
}
function keyNameBefore(text2, index) {
  const before = text2.slice(Math.max(0, index - 128), index);
  const key = KEY_BEFORE_VALUE.exec(before.slice(-64))?.[1] ?? MULTIPART_KEY.exec(before)?.[1];
  if (!key) return void 0;
  return key.toLowerCase().replace(/[[\]]/g, "_").replace(/^_+|_+$/g, "").replace(KEY_PREFIX, "");
}
function isNonPersonalKey(text2, index) {
  const name = keyNameBefore(text2, index);
  return name !== void 0 && NON_PERSONAL_HASH_KEYS.has(name);
}
function findStableHashes(sources) {
  const seen = /* @__PURE__ */ new Map();
  for (const { requestId, text: text2 } of sources) {
    for (const variant of variants(text2)) {
      if (hasUrlEscapes(variant)) continue;
      for (const m of variant.matchAll(HASH)) {
        const hash = m[0].toLowerCase();
        const name = keyNameBefore(variant, m.index);
        let entry = seen.get(hash);
        if (!entry) seen.set(hash, entry = { keys: /* @__PURE__ */ new Set(), requests: /* @__PURE__ */ new Set(), allIdLike: true });
        const idLike = name !== void 0 && (REUSABLE_ID_KEYS.has(name) || NON_PERSONAL_HASH_KEYS.has(name));
        if (!idLike) entry.allIdLike = false;
        else if (REUSABLE_ID_KEYS.has(name)) {
          entry.keys.add(name.replace(/_/g, ""));
          entry.requests.add(requestId);
        }
      }
    }
  }
  const stable = /* @__PURE__ */ new Set();
  for (const [hash, e] of seen) if (e.allIdLike && (e.keys.size >= 2 || e.requests.size >= 2)) stable.add(hash);
  return stable;
}
var MAX_BOUNDARIES = 8;
var GLUE = /* @__PURE__ */ new Set(["_", "-", "+"]);
function* glueCuts(piece) {
  yield piece;
  const bounds = [];
  for (let i = 0; i < piece.length && bounds.length < MAX_BOUNDARIES; i++) if (GLUE.has(piece[i])) bounds.push(i);
  const tail = [];
  for (let i = piece.length - 1; i >= 0 && tail.length < MAX_BOUNDARIES; i--) if (GLUE.has(piece[i])) tail.push(i);
  const all = [.../* @__PURE__ */ new Set([...bounds, ...tail])];
  if (all.length === 0) return;
  const first = Math.min(...all);
  const last = Math.max(...all);
  for (const i of all) {
    yield piece.slice(i + 1);
    yield piece.slice(0, i);
  }
  if (last > first) yield piece.slice(first + 1, last);
}
function* base64Decodes(text2) {
  for (const token of text2.match(BASE64_TOKEN) ?? []) {
    const pieces = /* @__PURE__ */ new Set([token]);
    if (token.includes("/")) {
      for (const piece of token.split("/")) if (piece.length >= 12) pieces.add(piece);
    }
    const seen = /* @__PURE__ */ new Set();
    const attempt = (candidate) => {
      if (candidate.length < 12 || seen.has(candidate)) return void 0;
      seen.add(candidate);
      return tryBase64Decode(candidate);
    };
    for (const piece of pieces) {
      for (const cut of glueCuts(piece)) {
        for (let offset = 0; offset <= 3; offset++) {
          const decoded = attempt(cut.slice(offset));
          if (decoded !== void 0) {
            yield decoded;
          }
        }
      }
    }
  }
}
var DIGEST_VALUE = "([A-Za-z0-9+/_-]{43}={0,2})(?![A-Za-z0-9+/_=-])";
var IDENTITY_DIGEST_KEY = new RegExp(
  `(?<![\\w.\\[\\]-])(?:em|ph|fn|ln|ud\\[[^\\]&=]+\\]|sha256_(?:email_address|phone_number|first_name|last_name)|user_data\\.[\\w.]+)["']?\\s*[=:]\\s*["']?${DIGEST_VALUE}`,
  "gi"
);
var ADS_USER_DATA = /tv\.1~([^&\s"']*)/gi;
var ADS_FIELD = /^(?:em|ph|fn|ln)\.(.+)$/i;
function isDigest(token) {
  const bare = token.replace(/=+$/, "");
  return bare.length === 43 && Buffer.from(bare.replace(/-/g, "+").replace(/_/g, "/"), "base64").length === 32;
}
function* keyedDigests(text2) {
  for (const m of text2.matchAll(IDENTITY_DIGEST_KEY)) if (isDigest(m[1])) yield m[1];
  for (const m of text2.matchAll(ADS_USER_DATA)) {
    for (const field of m[1].split("~")) {
      const value = ADS_FIELD.exec(field)?.[1];
      if (value !== void 0 && /^[A-Za-z0-9+/_-]{43}={0,2}$/.test(value) && isDigest(value)) yield value;
    }
  }
}
function* readingsOf(text2, fromBase64 = false, depth = 0, seen = /* @__PURE__ */ new Set()) {
  if (seen.has(text2)) return;
  seen.add(text2);
  yield { text: text2, fromBase64 };
  const url = tryUrlDecode(text2);
  if (url !== void 0 && url !== text2) yield* readingsOf(url, fromBase64, depth, seen);
  if (depth >= MAX_DEPTH) return;
  for (const decoded of base64Decodes(text2)) yield* readingsOf(decoded, true, depth + 1, seen);
}
function* variants(text2) {
  for (const reading of readingsOf(text2)) yield reading.text;
}
function readings(text2) {
  return [...variants(text2)];
}
function fieldHashes(...values) {
  const hashes = /* @__PURE__ */ new Set();
  for (const value of values) {
    const lower = value.trim().toLowerCase();
    hashes.add(sha256(lower).hex);
    hashes.add(sha256(lower.replace(/[^\p{L}\p{N}]/gu, "")).hex);
  }
  for (const hex of [...hashes]) {
    const bytes = Buffer.from(hex, "hex");
    hashes.add(bytes.toString("base64").replace(/=+$/, ""));
    hashes.add(bytes.toString("base64url"));
  }
  return hashes;
}
function ownValues(identity) {
  const email = normalizeEmail(identity.email);
  const phone = normalizePhone(identity.phone);
  const extra = identity.extra ?? [];
  const fields2 = [
    email,
    phone,
    phone.slice(1),
    identity.firstName,
    identity.lastName,
    identity.address1,
    identity.city,
    identity.zip,
    identity.country,
    ...extra
  ];
  const hashes = fieldHashes(...fields2);
  const phoneDigits = phone.slice(1);
  const format = (hasCountryFormat(identity.country) ? COUNTRIES[identity.country.toUpperCase()] : void 0) ?? US;
  const extraEmails = extra.map(normalizeEmail).filter((v) => v.includes("@"));
  const extraPhones = extra.map((v) => v.replace(/\D/g, "")).filter((v) => v.length >= 8);
  return { email, phoneDigits, nationalDigits: format.nationalDigits(phoneDigits), hashes, extraEmails, extraPhones };
}
function* candidates(text2, literal = false) {
  for (const { text: variant, fromBase64 } of readingsOf(text2)) {
    if (!hasUrlEscapes(variant)) {
      for (const raw of variant.match(EMAIL) ?? []) {
        const m = literal ? raw : raw.slice(raw.lastIndexOf("+") + 1);
        if (!m.includes("@") || FILE_EXTENSION.test(m)) continue;
        const both = !literal && raw !== m && raw.indexOf("+") === raw.lastIndexOf("+") && !raw.startsWith("+");
        yield { kind: "email", value: m, alternate: both ? raw : void 0, variant, index: 0, fromBase64 };
      }
    }
    for (const m of variant.match(PHONE) ?? []) {
      const digits2 = m.replace(/\D/g, "");
      if (digits2.length < 8 || digits2.length > 15) continue;
      if (/^\+\d+\+/.test(m) && !/^\+\d{1,3}\+/.test(m)) continue;
      yield { kind: "phone", value: m, variant, index: 0, fromBase64 };
    }
    if (!hasUrlEscapes(variant)) {
      for (const m of variant.matchAll(HASH)) yield { kind: "hash", value: m[0].toLowerCase(), variant, index: m.index, fromBase64 };
    }
  }
}
function valueKinds(text2) {
  const kinds = /* @__PURE__ */ new Set();
  for (const c of candidates(text2)) kinds.add(c.kind);
  return kinds;
}
function isOwnEmail(value, own, fromBase64) {
  const email = normalizeEmail(value);
  return own.extraEmails.includes(email) || (fromBase64 ? email.includes(own.email) : email === own.email);
}
function isOwnPhone(digits2, own, fromBase64) {
  if (own.extraPhones.includes(digits2)) return true;
  return fromBase64 ? digits2.includes(own.phoneDigits) || digits2.includes(own.nationalDigits) : digits2 === own.phoneDigits || digits2 === own.nationalDigits;
}
function ownValueKinds(text2, identity, options = {}) {
  const { own, emailHashes, phoneHashes } = ownMatcher(identity);
  const kinds = /* @__PURE__ */ new Set();
  const addHash = (value) => {
    const bare = value.replace(/=+$/, "");
    if (emailHashes.has(bare)) kinds.add("email hash");
    if (phoneHashes.has(bare)) kinds.add("phone hash");
  };
  for (const c of candidates(text2, options.literal)) {
    if (c.kind === "email") {
      if (isOwnEmail(c.value, own, c.fromBase64)) kinds.add("email");
    } else if (c.kind === "phone") {
      if (isOwnPhone(c.value.replace(/\D/g, ""), own, c.fromBase64)) kinds.add("phone");
    } else addHash(c.value.toLowerCase());
  }
  if (/^[+\d\s().-]+$/.test(text2) && isOwnPhone(text2.replace(/\D/g, ""), own, false)) kinds.add("phone");
  for (const variant of variants(text2)) {
    const trimmed = variant.trim();
    addHash(trimmed);
    addHash(trimmed.toLowerCase());
    for (const token of hasUrlEscapes(variant) ? [] : keyedDigests(variant)) addHash(token);
  }
  return kinds;
}
var matchers = /* @__PURE__ */ new WeakMap();
function ownMatcher(identity) {
  const signature = JSON.stringify([identity.email, identity.phone, identity.country, identity.extra ?? []]);
  let matcher = matchers.get(identity);
  if (!matcher || matcher.signature !== signature) {
    const own = ownValues(identity);
    const phoneExtras = (identity.extra ?? []).filter((v) => /^[+\d\s().-]+$/.test(v) && own.extraPhones.includes(v.replace(/\D/g, "")));
    matcher = {
      signature,
      own,
      emailHashes: fieldHashes(own.email, ...own.extraEmails),
      phoneHashes: fieldHashes("+" + own.phoneDigits, own.phoneDigits, ...phoneExtras, ...phoneExtras.map((v) => v.replace(/\D/g, "")), ...phoneExtras.map((v) => "+" + v.replace(/\D/g, "")))
    };
    matchers.set(identity, matcher);
  }
  return matcher;
}
function scan(text2, identity, options = {}) {
  const own = ownValues(identity);
  const found = /* @__PURE__ */ new Map();
  const add2 = (kind, value) => {
    const key = `${kind}:${value}`;
    if (!found.has(key)) found.set(key, { kind, value });
  };
  for (const c of candidates(text2)) {
    if (c.kind === "email") {
      if (isOwnEmail(c.value, own, c.fromBase64)) continue;
      add2("email", c.value);
      if (c.alternate) add2("email", c.alternate);
    } else if (c.kind === "phone") {
      const digits2 = c.value.replace(/\D/g, "");
      if (!isOwnPhone(digits2, own, c.fromBase64)) add2("phone", c.value);
    } else if (!own.hashes.has(c.value) && !options.stableHashes?.has(c.value) && !isNonPersonalKey(c.variant, c.index)) {
      add2("hash", c.value);
    }
  }
  for (const variant of variants(text2)) {
    for (const token of hasUrlEscapes(variant) ? [] : keyedDigests(variant)) {
      if (!own.hashes.has(token.replace(/=+$/, ""))) add2("hash", token);
    }
  }
  return [...found.values()];
}

// packages/core/src/canary.ts
var CANARY_NAMES = ["gclid", "gbraid", "wbraid", "fbclid", "msclkid", "ttclid"];
function canaryValues(seed, cell) {
  const where2 = (cell ?? "run").toUpperCase();
  return CANARY_NAMES.map((name) => ({ source: "urlParam", name, value: `TEST-${name.toUpperCase()}-${seed}-${where2}-0001` }));
}
var CLICK_ID_COOKIE = /^(?:GCL\.[^.]*\.|fb\.1\.\d+\.)(.+)$/;
function formsOf(value) {
  const buffer = Buffer.from(value);
  return [value, encodeURIComponent(value), buffer.toString("base64"), buffer.toString("base64url"), ...fieldHashes(value)];
}
function canaryPool(canaries, identity) {
  const forms = /* @__PURE__ */ new Map();
  const add2 = (name, value) => {
    for (const form of formsOf(value)) if (!forms.has(form)) forms.set(form, name);
  };
  for (const { name, value } of canaries) add2(name, value);
  if (identity) {
    add2("email", identity.email);
    add2("phone", identity.phone);
  }
  const nameOf2 = (text2) => {
    const exact = forms.get(text2);
    if (exact !== void 0) return exact;
    const bare = text2.replace(/=+$/, "");
    if (bare !== text2) {
      const padded = forms.get(bare);
      if (padded !== void 0) return padded;
    }
    const token = CLICK_ID_COOKIE.exec(text2)?.[1];
    return token === void 0 ? void 0 : forms.get(token);
  };
  return {
    forms,
    match(text2) {
      for (const reading of readings(text2)) {
        const name = nameOf2(reading);
        if (name !== void 0) return name;
      }
      return void 0;
    }
  };
}

// packages/core/src/library.ts
var LIBRARY_PATH = /(?:^|\/)(?:gtag\/js|fbevents\.js|signals\/config\/[^/]*)$/;
function isLibraryLoadPath(pathname) {
  return LIBRARY_PATH.test(pathname);
}

// packages/core/src/version.ts
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
function readVersion() {
  for (const rel of ["../package.json", "../../../package.json"]) {
    const file = fileURLToPath(new URL(rel, import.meta.url));
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    if (pkg.name === "tagreeve" && pkg.version) return pkg.version;
  }
  throw new Error("Cannot find the tagreeve package.json");
}

// packages/core/src/glob.ts
function globToRegExp(glob) {
  return new RegExp(`^${glob.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
}

// packages/core/src/limits.ts
var MAX_POST_DATA = 64 * 1024;

// packages/core/src/consent-command.ts
var MAX_ARGUMENTS = 16;
var CONSENT_COMMANDS = /* @__PURE__ */ new Set(["default", "update"]);
function argumentsListOf(args) {
  const [item] = args;
  if (args.length !== 1 || typeof item !== "object" || item === null || Array.isArray(item)) return void 0;
  const keys = Object.keys(item).filter((k) => !k.startsWith("gtm."));
  if (keys.length < 1 || keys.length > MAX_ARGUMENTS || !keys.every((k, i) => k === String(i))) return void 0;
  const list7 = keys.map((_, i) => item[String(i)]);
  return typeof list7[0] === "string" ? list7 : void 0;
}
function consentCommandOf(args) {
  const list7 = typeof args[0] === "string" ? args : argumentsListOf(args);
  if (list7 === void 0 || list7[0] !== "consent" || typeof list7[1] !== "string" || !CONSENT_COMMANDS.has(list7[1])) return void 0;
  return { command: list7[1], signals: list7[2] };
}
var unknownConsent = {
  analytics: "unknown",
  ads: "unknown",
  adUserData: "unknown",
  adPersonalization: "unknown"
};
var signalToField = {
  analytics_storage: "analytics",
  ad_storage: "ads",
  ad_user_data: "adUserData",
  ad_personalization: "adPersonalization"
};
function toValue(raw) {
  return raw === "granted" || raw === "denied" ? raw : "unknown";
}
function consentModeChanges(pushes, firstDecisionT = Infinity, { objectForm = false } = {}) {
  const changes = [];
  let state = unknownConsent;
  let updated = false;
  const listOf = (push) => objectForm && typeof push.args[0] !== "string" ? argumentsListOf(push.args) : push.args;
  const isUpdate = (push) => listOf(push)?.[1] === "update";
  for (const push of [...pushes].sort((a, b) => a.t - b.t || Number(isUpdate(a)) - Number(isUpdate(b)))) {
    const list7 = listOf(push);
    if (!Array.isArray(list7)) continue;
    const [name, command, signals] = list7;
    if (name !== "consent" || command !== "default" && command !== "update") continue;
    if (typeof signals !== "object" || signals === null) continue;
    if (command === "default" && "region" in signals) continue;
    if (command === "default" && (updated || push.t > firstDecisionT)) continue;
    if (command === "update") updated = true;
    const delta = {};
    for (const [signal, field] of Object.entries(signalToField)) {
      if (signal in signals) delta[field] = toValue(signals[signal]);
    }
    state = { ...state, ...delta };
    changes.push({ t: push.t, command, state, signals: delta, ...push.id === void 0 ? {} : { id: push.id } });
  }
  return changes;
}

// packages/core/src/server-hosts.ts
function hostMatches(host, patterns) {
  const h = host.toLowerCase();
  return patterns.some((pattern) => {
    const p = pattern.toLowerCase();
    return p.startsWith("*.") ? h.endsWith(p.slice(1)) : h === p;
  });
}
var LOAD_RESOURCE_TYPES = /* @__PURE__ */ new Set(["script", "stylesheet", "font", "document"]);
var bareHost = (h) => h.replace(/^\[|\]$/g, "");
var MAX_PREFIX_SEGMENTS = 4;
var PREFIX_SEGMENT = /^[A-Za-z0-9._~-]+$/;
function parseServerHostEntry(entry) {
  const slash = entry.indexOf("/");
  if (slash === -1) return entry === "" ? void 0 : { host: entry };
  const host = entry.slice(0, slash);
  const segments = entry.slice(slash + 1).split("/");
  if (host === "" || segments.length > MAX_PREFIX_SEGMENTS) return void 0;
  if (!segments.every((seg) => PREFIX_SEGMENT.test(seg) && seg !== "." && seg !== "..")) return void 0;
  return { host, prefix: `/${segments.join("/")}` };
}
function serverHostOf(entry) {
  return parseServerHostEntry(entry)?.host ?? entry;
}
function serverHostEntryFor(url, serverHosts) {
  let live;
  try {
    live = new URL(url);
  } catch {
    return void 0;
  }
  const host = bareHost(live.hostname);
  let best;
  for (const raw of serverHosts) {
    const entry = parseServerHostEntry(raw);
    if (!entry || !hostMatches(host, [bareHost(entry.host)])) continue;
    const { prefix } = entry;
    if (prefix !== void 0 && live.pathname !== prefix && !live.pathname.startsWith(`${prefix}/`)) continue;
    if (best === void 0 || (prefix?.length ?? 0) > (best.prefix?.length ?? 0)) best = entry;
  }
  return best;
}
function isServerHostUrl(url, serverHosts) {
  return serverHostEntryFor(url, serverHosts) !== void 0;
}
function isServerContainerRequest(req, serverHosts) {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(url.protocol) || !isServerHostUrl(req.url, serverHosts)) return false;
  return !isLibraryLoadPath(url.pathname) && !LOAD_RESOURCE_TYPES.has(req.resourceType);
}

// packages/core/src/vars.ts
var VarCycleError = class extends Error {
  names;
  constructor(names) {
    super(`variables ${names.join(", ")} use each other in a cycle`);
    this.name = "VarCycleError";
    this.names = names;
  }
};
function fillVars(text2, vars) {
  const done = /* @__PURE__ */ new Map();
  const fill = (value, stack) => value.replace(/\{(\w+)\}/g, (match, name) => {
    if (!Object.hasOwn(vars, name)) return match;
    const at = stack.indexOf(name);
    if (at >= 0) throw new VarCycleError(stack.slice(at));
    let filled = done.get(name);
    if (filled === void 0) {
      filled = fill(vars[name], [...stack, name]);
      done.set(name, filled);
    }
    return filled;
  });
  return fill(text2, []);
}

// packages/core/src/vendor-names.ts
var VENDOR_NAMES = {
  ga4: "Google Analytics 4",
  "google-ads": "Google Ads",
  meta: "Meta",
  "meta-capi": "Meta Conversions API",
  "meta-gateway": "Meta Conversions API Gateway",
  "meta-sgtm": "Meta event to the server container",
  pinterest: "Pinterest",
  "pinterest-capi": "Pinterest Conversions API",
  sgtm: "server container",
  linkedin: "LinkedIn",
  "microsoft-uet": "Microsoft UET",
  reddit: "Reddit"
};
function vendorName(key) {
  return Object.hasOwn(VENDOR_NAMES, key) ? VENDOR_NAMES[key] : key;
}

// packages/decoders/src/decoder.ts
var defaultHitId = () => newId("hit");
var vendorKeys = ["ga4", "google-ads", "meta", "meta-capi", "meta-gateway", "meta-sgtm", "pinterest", "pinterest-capi", "sgtm"];

// packages/decoders/src/identifiers.ts
var ANALYTICS_ID_NAMES = ["user_id", "uid", "up.user_id"];
var ADS_IDENTITY_NAMES = [
  "external_id",
  "ud",
  "ud[*]",
  "user_data",
  "user_data.*",
  "em",
  "ph",
  "hashed_email",
  "customer_hashed",
  "cookieData"
];
var CLIENT_ID_HASH_NAMES = ["clientIdHash", "client_id_hash", "cid_hash"];
var META_SGTM_PERSONAL_NAMES = ["email", "phone", "firstname", "lastname", "address", "postcode"];
var CLASSES = [
  { cls: "analytics", patterns: ANALYTICS_ID_NAMES.map(globToRegExp) },
  { cls: "adsIdentity", patterns: ADS_IDENTITY_NAMES.map(globToRegExp) },
  { cls: "clientIdHash", patterns: CLIENT_ID_HASH_NAMES.map(globToRegExp) }
];
var HEX_64 = /^[0-9a-f]{64}$/i;
function listedIdentifierClass(name) {
  return CLASSES.find((c) => c.patterns.some((re) => re.test(name)))?.cls;
}
function isIdentifierField(name, value) {
  return listedIdentifierClass(name) !== void 0 || HEX_64.test(value);
}
function identifierClass(name, vendor) {
  if (vendor === "meta-sgtm" && META_SGTM_PERSONAL_NAMES.includes(name)) return "adsIdentity";
  return listedIdentifierClass(name) ?? "analytics";
}
function identifierSignal(cls, state) {
  if (cls !== "adsIdentity") return { field: "analytics", value: state.analytics };
  return state.adUserData !== "unknown" ? { field: "adUserData", value: state.adUserData } : { field: "ads", value: state.ads };
}

// packages/decoders/src/fields.ts
var OTHER_NAME = "(other)";
var NAME_CHARS = /^[A-Za-z0-9_[\]-]*$/;
var HEX_TOKEN = /^[0-9a-fA-F]{32,}$/;
var DIGEST_TOKEN = /^[A-Za-z0-9_-]{22,}$/;
var LONG_DIGITS = /\d{6,}/;
var BODY_METHODS = /* @__PURE__ */ new Set(["POST", "PUT", "PATCH"]);
function mostlyDigits(segment) {
  const digits2 = segment.replace(/\D/g, "").length;
  return digits2 >= 6 && digits2 * 2 >= segment.length;
}
function looksLikeValueToken(segment) {
  if (segment.length > 64) return true;
  if (HEX_TOKEN.test(segment) || LONG_DIGITS.test(segment) || mostlyDigits(segment)) return true;
  return DIGEST_TOKEN.test(segment) && /[A-Z]/.test(segment) && /[a-z]/.test(segment) && /\d/.test(segment);
}
function isValueSegment(segment) {
  if (looksLikeValueToken(segment) || looksLikeValueToken(segment.replaceAll("-", ""))) return true;
  if (segment.includes("@") || /%[0-9a-fA-F]{2}/.test(segment)) return true;
  return valueKinds(segment).size > 0;
}
function looksLikeValue(segment) {
  return !NAME_CHARS.test(segment) || looksLikeValueToken(segment);
}
function guardFieldName(name) {
  if (name.includes("@")) return OTHER_NAME;
  for (const reading of [name, name.replace(/\[\]/g, "")]) {
    const kinds = valueKinds(reading);
    if (kinds.has("email") || kinds.has("phone")) return OTHER_NAME;
  }
  return name.split(".").map((segment) => looksLikeValue(segment.replace(/\[\]/g, "")) ? OTHER_NAME : segment).join(".");
}
function queryEntries(params) {
  const out = [];
  for (const [name, value] of params) if (value !== "") out.push({ name, value });
  return out;
}
function jsonEntries(value, prefix = "") {
  if (value === null || value === void 0) return [];
  if (Array.isArray(value)) return value.flatMap((item) => jsonEntries(item, `${prefix}[]`));
  if (typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => jsonEntries(child, prefix ? `${prefix}.${key}` : key));
  }
  const text2 = String(value);
  return text2 === "" || prefix === "" ? [] : [{ name: prefix, value: text2 }];
}
function bodyEntries(req) {
  const text2 = req.postData;
  if (!text2 || text2.trim() === "") return { entries: [], parsed: true };
  if (/^\s*[{[]/.test(text2)) {
    try {
      return { entries: jsonEntries(JSON.parse(text2)), parsed: true };
    } catch {
      return { entries: [], parsed: false };
    }
  }
  return { entries: queryEntries(new URLSearchParams(text2)), parsed: true };
}
function splitMultipart(body, headers) {
  const contentType = Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  const m = /multipart\/form-data;.*?boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = m?.[1] ?? m?.[2];
  if (!boundary) return null;
  const [preamble = "", ...rest] = body.split(`--${boundary}`);
  const parts = [];
  const epilogue = [];
  const chunks = [{ raw: preamble, part: null }];
  for (const raw of rest) {
    const part = raw.startsWith("--") ? null : parseChunk(raw);
    if (raw.startsWith("--")) epilogue.push(raw);
    else if (part) parts.push(part);
    chunks.push({ raw, part });
  }
  return { boundary, preamble, parts, epilogue: epilogue.join(`--${boundary}`), chunks };
}
function parseChunk(raw) {
  const split = /\r?\n\r?\n/.exec(raw);
  if (!split) return null;
  const headers = {};
  for (const line of raw.slice(0, split.index).split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  const bodyStart = split.index + split[0].length;
  return { headers, body: raw.slice(bodyStart).replace(/\r?\n$/, ""), raw, bodyStart };
}
function multipartParts(body, headers) {
  return splitMultipart(body, headers)?.parts ?? null;
}
function multipartPartName(part) {
  return /\bname="([^"]*)"/i.exec(part.headers["content-disposition"] ?? "")?.[1];
}
function bodyComplete(req) {
  if (req.postData === null) return !(req.captured === "netlog" && BODY_METHODS.has(req.method.toUpperCase()));
  return req.postData.length < MAX_POST_DATA;
}
function withFields(hit, entries, complete) {
  const fields2 = /* @__PURE__ */ new Set();
  const idFields = /* @__PURE__ */ new Set();
  for (const { name, value, identifier } of entries) {
    const guarded = guardFieldName(name);
    fields2.add(guarded);
    if (identifier || isIdentifierField(name, value)) idFields.add(guarded);
  }
  return { ...hit, fields: [...fields2].sort(), fieldsComplete: complete, idFields: [...idFields].sort() };
}

// packages/decoders/src/ignore-lists.ts
var GA4_BODY_ONLY_IGNORE = [
  "v",
  "tid",
  "gtm",
  "_p",
  "_s",
  "sid",
  "sct",
  "seg",
  "dl",
  "dr",
  "dt",
  "en",
  "cid",
  "ul",
  "sr",
  "_eu",
  "_et",
  "gcs",
  "gcd",
  "npa",
  "dma",
  "dma_cps",
  "are",
  "frm",
  "pscdl",
  "tfd",
  "ec",
  "uaa",
  "uab",
  "uafvl",
  "uam",
  "uamb",
  "uap",
  "uapv",
  "uaw",
  "_ss",
  "_fv",
  "_nsi",
  "_c",
  "_ee",
  "_z",
  "_gaz",
  "tag_exp",
  "_tu",
  "ngs"
];
var META_BODY_ONLY_IGNORE = [
  "id",
  "ev",
  "dl",
  "rl",
  "if",
  "ts",
  "sw",
  "sh",
  "v",
  "r",
  "ec",
  "o",
  "fbp",
  "it",
  "coo",
  "rqm",
  "ler",
  "cdl",
  "plt",
  "pmd[*]",
  "expv2[*]",
  "cs_est",
  "a"
];
var META_CAPI_BODY_ONLY_IGNORE = ["event_name", "event_time", "event_id", "event_source_url", "action_source"];
var PINTEREST_CAPI_BODY_ONLY_IGNORE = ["event_name", "event_time", "event_id", "event_source_url", "action_source"];
var SGTM_BODY_ONLY_IGNORE = ["v", "tid", "event", "en", "dtdc"];
function matchesIgnoreList(name, list7) {
  return list7.some((entry) => globToRegExp(entry).test(name));
}

// packages/decoders/src/sandbox.ts
var SANDBOX_PATH = /\/(?:web-pixels|wpm)@[^/]+\/(?:[^/]+\/)*?sandbox\//;
var SANDBOX_PREFIX = new RegExp(`${SANDBOX_PATH.source}[^/]*`);
function isSandboxPageUrl(page2) {
  if (!page2) return false;
  try {
    return SANDBOX_PATH.test(new URL(page2).pathname);
  } catch {
    return SANDBOX_PATH.test(page2);
  }
}
function stripSandboxPrefix(path) {
  return path.replace(SANDBOX_PREFIX, "") || "/";
}
function maskValuePath(path, mask) {
  const maskSegments = (part) => part.split("/").map((segment) => isValueSegment(segment) ? mask : segment).join("/");
  const prefix = SANDBOX_PREFIX.exec(path);
  if (!prefix) return maskSegments(path);
  const end = prefix.index + prefix[0].length;
  return maskSegments(path.slice(0, prefix.index)) + prefix[0] + maskSegments(path.slice(end));
}

// packages/decoders/src/page-fields.ts
var PINTEREST_PAGE = "ad.loc";
var PAGE_FIELDS = {
  ga4: { page: ["dl"], referrer: ["dr"] },
  "google-ads": { page: ["url", "dl"], referrer: ["ref"] },
  meta: { page: ["dl"], referrer: ["rl"] },
  "meta-capi": { page: ["event_source_url"], referrer: [] },
  "meta-gateway": { page: ["website_context.location"], referrer: ["website_context.referrer"] },
  "meta-sgtm": { page: ["page_location"], referrer: ["page_referrer"] },
  pinterest: { page: [PINTEREST_PAGE], referrer: [] },
  "pinterest-capi": { page: ["event_source_url"], referrer: [] },
  sgtm: { page: ["page_location"], referrer: [] },
  tracker: { page: ["dl", "page_location", "page_url", "url", "u", "loc", "href"], referrer: [] }
};

// packages/decoders/src/base64.ts
var ALPHABET2 = /^[A-Za-z0-9+/_-]+={0,2}$/;
function base64Bytes(value) {
  const v = value.replace(/ /g, "+");
  if (v.length < 4 || !ALPHABET2.test(v)) return void 0;
  const bare = v.replace(/=+$/, "");
  if (bare.length % 4 === 1) return void 0;
  return Buffer.from(bare.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}
function decodeBase64Text(value) {
  const text2 = base64Bytes(value)?.toString("utf8");
  return text2 === void 0 || text2.includes("\uFFFD") ? void 0 : text2;
}
function decodeBase64Latin1(value) {
  return base64Bytes(value)?.toString("latin1");
}
var DECODED_PATH = /^\/[^/\s\\][\x21-\x7e]*$/;

// packages/decoders/src/google-ads.ts
var ADS_HOSTS = ["googleadservices.com", "doubleclick.net", "google.com", "googlesyndication.com"];
var PINGS = [
  /^\/pagead\/(?:viewthrough)?conversion\/(\w+)\/?$/,
  /^\/pagead\/1p-conversion\/(\w+)\/?$/,
  /^\/pagead\/1p-user-list\/(\w+)\/?$/,
  /^\/rmkt\/collect\/(\w+)(?:\/\w+)?\/?$/,
  /^\/ccm\/(?:s\/)?collect\/?$/
];
var REMARKETING = /^\/(?:pagead\/(?:viewthroughconversion|1p-user-list)|rmkt\/collect|ccm\/(?:s\/)?collect)(?:\/|$)/;
var GOOGLE_REGIONAL = /^(?:[a-z0-9-]+\.)*google\.(?:com?\.)?[a-z]{2}$/;
function hostMatches2(host) {
  return GOOGLE_REGIONAL.test(host) || ADS_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}
function pingPath(req) {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return void 0;
  }
  if (!hostMatches2(url.hostname)) return void 0;
  for (const re of PINGS) {
    const m = re.exec(url.pathname);
    if (m) return { url, id: m[1] };
  }
  return void 0;
}
function pingParams(req, url) {
  const p = new URLSearchParams(url.search);
  if (req.method === "POST" && req.postData) {
    for (const [k, v] of new URLSearchParams(req.postData)) p.set(k, v);
  }
  return p;
}
function googleAdsClickIds(req) {
  const ping = pingPath(req);
  return ping ? [{ gclid: pingParams(req, ping.url).get("gclid") || void 0 }] : [];
}
function googleAdsHitIds(req) {
  const ping = pingPath(req);
  if (!ping) return [];
  const p = pingParams(req, ping.url);
  return [{ gclid: p.get("gclid") || void 0, gbraid: p.get("gbraid") || void 0, wbraid: p.get("wbraid") || void 0, user_id: (p.get("userId") ?? p.get("uid")) || void 0, event_id: p.get("ep.event_id") || void 0 }];
}
var isAdsPing = (req) => pingPath(req) !== void 0;
function isGtmBeacon(req) {
  try {
    const url = new URL(req.url);
    return url.hostname === "www.googletagmanager.com" && url.pathname === "/td";
  } catch {
    return false;
  }
}
var googleAds = {
  name: "google-ads",
  match: isAdsPing,
  isCollectionEndpoint: (req) => isAdsPing(req) || isGtmBeacon(req),
  decode(req, newHitId = defaultHitId) {
    const ping = pingPath(req);
    if (!ping) return [];
    const p = pingParams(req, ping.url);
    const ids = {};
    for (const key of ["gclid", "gbraid", "wbraid"]) if (p.get(key)) ids[key] = true;
    const params = {};
    const conversionId = ping.id ?? p.get("tid")?.replace(/^AW-/, "") ?? /AW-(\d+)/.exec(p.get("gtm") ?? "")?.[1];
    if (conversionId) params.conversionId = conversionId;
    for (const [from, to] of [
      ["label", "label"],
      ["value", "value"],
      ["currency_code", "currency"]
    ]) {
      const v = p.get(from);
      if (v) params[to] = v;
    }
    if (p.get("userId") ?? p.get("uid")) ids.user_id = true;
    const oid = p.get("oid");
    if (oid) params.transaction_id = oid;
    for (const [k, v] of p) {
      const name = k.startsWith("ep.") ? k.slice(3) : k.startsWith("epn.") ? k.slice(4) : void 0;
      if (name && name !== "conversionId") params[name] = v;
    }
    return [
      withFields({
        type: "hit",
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: "google-ads",
        event: p.get("en") ?? (REMARKETING.test(ping.url.pathname) ? "remarketing" : "conversion"),
        consent: decodeGa4Consent(p),
        ids,
        page: p.get(PAGE_FIELDS["google-ads"].page[0]) ?? p.get(PAGE_FIELDS["google-ads"].page[1]),
        transport: req.resourceType === "ping" ? "beacon" : req.resourceType,
        params
      }, queryEntries(p), bodyComplete(req))
    ];
  }
};

// packages/decoders/src/meta.ts
var META_HOSTS = /* @__PURE__ */ new Set(["facebook.com", "www.facebook.com"]);
function isMetaTr(req) {
  try {
    const url = new URL(req.url);
    return META_HOSTS.has(url.hostname) && /^\/tr\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}
function bodyFields(req) {
  const body = req.postData ?? "";
  const parts = multipartParts(body, req.headers);
  if (!parts) return new URLSearchParams(body);
  const fields2 = [];
  for (const part of parts) {
    const name = multipartPartName(part);
    if (name !== void 0) fields2.push([name, part.body]);
  }
  return fields2;
}
function allParams(req) {
  const merged = new URLSearchParams(new URL(req.url).search);
  if (req.method === "POST" && req.postData) {
    for (const [k, v] of bodyFields(req)) merged.set(k, v);
  }
  return merged;
}
function metaClickIds(req) {
  if (!isMetaTr(req)) return [];
  const p = allParams(req);
  return [{ fbp: p.get("fbp") || void 0, fbc: p.get("fbc") || void 0 }];
}
function metaEventIds(req) {
  return isMetaTr(req) ? [allParams(req).get("eid") || void 0] : [];
}
var meta = {
  name: "meta",
  match: isMetaTr,
  isCollectionEndpoint: isMetaTr,
  decode(req, newHitId = defaultHitId) {
    if (!isMetaTr(req)) return [];
    const p = allParams(req);
    const ids = {};
    const params = {};
    const pixel = p.get("id");
    if (pixel) params.pixelId = pixel;
    const eid = p.get("eid");
    if (eid) params.eid = eid;
    for (const [k, v] of p) {
      const cd = /^cd\[(.+)\]$/.exec(k);
      if (cd?.[1]) params[cd[1]] = v;
    }
    const udNames = { em: "hashedEmail", ph: "hashedPhone" };
    for (const [k, v] of p) {
      const ud = /^ud\[(.+)\]$/.exec(k);
      if (!ud?.[1] || v === "") continue;
      const name = udNames[ud[1]] ?? ud[1];
      ids[name] = true;
      params[name] = v;
    }
    return [
      withFields({
        type: "hit",
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: "meta",
        event: p.get("ev"),
        consent: {
          ads: "unknown",
          analytics: "unknown",
          adUserData: "unknown",
          adPersonalization: "unknown",
          raw: {}
        },
        ids,
        page: p.get(PAGE_FIELDS.meta.page[0]),
        transport: req.resourceType === "ping" ? "beacon" : req.resourceType,
        params
      }, queryEntries(p), bodyComplete(req))
    ];
  }
};

// packages/decoders/src/meta-capi.ts
var HASH_FIELDS = ["em", "ph", "fn", "ln", "ct", "zp", "country", "external_id"];
var META_CAPI_PARAM_NAMES = {
  em: "hashedEmail",
  ph: "hashedPhone",
  fn: "user_data.first_name",
  ln: "user_data.last_name",
  ct: "user_data.city",
  zp: "user_data.postal_code",
  country: "user_data.country"
};
function metaCapiBaseParam(name) {
  return name.replace(/\.\d+$/, "");
}
var PRESENCE_FIELDS = ["fbp", "fbc"];
var EVENTS_PATH = /^\/v\d+(?:\.\d+)?\/(\d+)\/events\/?$/;
function eventsPixel(req) {
  try {
    const url = new URL(req.url);
    return url.hostname === "graph.facebook.com" ? EVENTS_PATH.exec(url.pathname)?.[1] : void 0;
  } catch {
    return void 0;
  }
}
function isMetaCapiEndpoint(req) {
  return eventsPixel(req) !== void 0;
}
function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function str(v) {
  const first = Array.isArray(v) ? v[0] : v;
  if (typeof first === "string") return first === "" ? void 0 : first;
  return typeof first === "number" ? String(first) : void 0;
}
function strs(v) {
  return (Array.isArray(v) ? v : [v]).flatMap((item) => {
    if (typeof item === "string") return item === "" ? [] : [item];
    return typeof item === "number" ? [String(item)] : [];
  });
}
function eventItems(body) {
  if (!body) return void 0;
  try {
    const json = /^\s*[{[]/.test(body) ? JSON.parse(body) : JSON.parse(new URLSearchParams(body).get("data") ?? "");
    const data = isObject(json) ? json.data : json;
    return Array.isArray(data) && data.every(isObject) ? data : void 0;
  } catch {
    return void 0;
  }
}
function decodeItem(item, req, pixel, newHitId, complete) {
  const userData2 = isObject(item.user_data) ? item.user_data : {};
  const ids = {};
  const hashes = {};
  const params = { pixelId: pixel };
  for (const field of HASH_FIELDS) {
    const values = strs(userData2[field]);
    if (values.length === 0) continue;
    hashes[field] = { present: true, matchesIdentity: null };
    const param = META_CAPI_PARAM_NAMES[field];
    if (param) values.forEach((value, i) => params[i === 0 ? param : `${param}.${i}`] = value);
  }
  if (Object.keys(hashes).length > 0) ids.hashes = hashes;
  for (const field of PRESENCE_FIELDS) if (str(userData2[field])) ids[field] = true;
  const eventId = str(item.event_id);
  if (eventId) {
    ids.event_id = true;
    params.eventId = eventId;
  }
  return withFields({
    type: "hit",
    id: newHitId(),
    runId: req.runId,
    stepId: req.stepId,
    requestId: req.id,
    t: req.t,
    vendor: "meta-capi",
    event: str(item.event_name) ?? null,
    consent: { ads: "unknown", analytics: "unknown", adUserData: "unknown", adPersonalization: "unknown", raw: {} },
    ids,
    page: str(item[PAGE_FIELDS["meta-capi"].page[0]]) ?? null,
    transport: req.resourceType === "ping" ? "beacon" : req.resourceType,
    params
  }, jsonEntries(item), complete);
}
function metaCapiClickIds(req) {
  if (req.method.toUpperCase() !== "POST" || eventsPixel(req) === void 0) return [];
  const read = (item) => {
    const userData2 = isObject(item.user_data) ? item.user_data : {};
    return { fbp: str(userData2.fbp), fbc: str(userData2.fbc) };
  };
  return (eventItems(req.postData) ?? [{}]).map(read);
}
function metaCapiEventIds(req) {
  if (req.method.toUpperCase() !== "POST" || eventsPixel(req) === void 0) return [];
  return (eventItems(req.postData) ?? [{}]).map((item) => str(item.event_id));
}
var metaCapi = {
  name: "meta-capi",
  match: (req) => req.method.toUpperCase() === "POST" && eventsPixel(req) !== void 0,
  isCollectionEndpoint: isMetaCapiEndpoint,
  decode(req, newHitId = defaultHitId) {
    const pixel = eventsPixel(req);
    if (req.method.toUpperCase() !== "POST" || pixel === void 0) return [];
    const items = eventItems(req.postData);
    if (!items) return [decodeItem({}, req, pixel, newHitId, false)];
    const complete = bodyComplete(req);
    return items.map((item) => decodeItem(item, req, pixel, newHitId, complete));
  }
};

// packages/decoders/src/meta-gateway.ts
var META_GATEWAY_BODY_ONLY_IGNORE = ["website_context.*", "smart_setup.*", "event_meta_info.*"];
var PIXEL_ID = /^\d{6,20}$/;
function isObject2(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
var str2 = (v) => typeof v === "string" && v !== "" ? v : void 0;
function gatewayBody(req) {
  if (req.method.toUpperCase() !== "POST" || !req.postData) return void 0;
  try {
    if (new URL(req.url).pathname !== "/events") return void 0;
    const body = JSON.parse(req.postData);
    if (!isObject2(body)) return void 0;
    const pixel = body["fb.pixel_id"];
    return typeof pixel === "string" && PIXEL_ID.test(pixel) && typeof body.event_name === "string" ? body : void 0;
  } catch {
    return void 0;
  }
}
function metaGatewayClickIds(req) {
  const body = gatewayBody(req);
  return body ? [{ fbp: str2(body["fb.fbp"]), fbc: str2(body["fb.clickID"]) }] : [];
}
function metaGatewayEventIds(req) {
  const body = gatewayBody(req);
  return body ? [str2(body.event_id)] : [];
}
var metaGateway = {
  name: "meta-gateway",
  match: (req) => gatewayBody(req) !== void 0,
  isCollectionEndpoint: (req) => gatewayBody(req) !== void 0,
  decode(req, newHitId = defaultHitId) {
    const body = gatewayBody(req);
    if (!body) return [];
    const ids = {};
    if (str2(body["fb.fbp"])) ids.fbp = true;
    if (str2(body["fb.clickID"])) ids.fbc = true;
    const params = { "fb.pixel_id": body["fb.pixel_id"] };
    const eventId = str2(body.event_id);
    if (eventId) {
      ids.event_id = true;
      params.event_id = eventId;
    }
    const context = isObject2(body.website_context) ? body.website_context : {};
    return [
      withFields({
        type: "hit",
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: "meta-gateway",
        event: str2(body.event_name) ?? null,
        consent: { ads: "unknown", analytics: "unknown", adUserData: "unknown", adPersonalization: "unknown", raw: {} },
        ids,
        page: str2(context[PAGE_FIELDS["meta-gateway"].page[0].slice("website_context.".length)]) ?? null,
        transport: req.resourceType === "ping" ? "beacon" : req.resourceType,
        params
      }, jsonEntries(body), bodyComplete(req))
    ];
  }
};

// packages/decoders/src/encoded-query.ts
function isJsonObject(text2) {
  if (!text2.trimStart().startsWith("{")) return false;
  try {
    const parsed = JSON.parse(text2);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}
function encodedQueryValues(url) {
  let params;
  try {
    params = new URL(url).searchParams;
  } catch {
    return [];
  }
  const out = [];
  for (const [name, value] of params) {
    const text2 = decodeBase64Text(value);
    if (text2 === void 0) {
      const latin1 = decodeBase64Latin1(value);
      if (latin1 !== void 0 && isJsonObject(latin1)) out.push({ name, kind: "json", text: latin1 });
      continue;
    }
    if (isJsonObject(text2)) out.push({ name, kind: "json", text: text2 });
    else if (DECODED_PATH.test(text2) && text2.includes("?")) out.push({ name, kind: "path", text: text2 });
  }
  return out;
}

// packages/decoders/src/meta-sgtm.ts
var META_SGTM_BODY_ONLY_IGNORE = ["user_agent", "meta_data.ad_storage", "meta_data.ad_user_data"];
var PIXEL_ID2 = /^\d{6,20}$/;
var PAYLOAD_PARAM = "a";
function isObject3(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
var str3 = (v) => typeof v === "string" && v !== "" ? v : void 0;
function parse(req) {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return void 0;
  }
  if (url.pathname.split("/").pop() !== "s") return void 0;
  const value = encodedQueryValues(req.url).find((v) => v.name === PAYLOAD_PARAM && v.kind === "json");
  if (!value) return void 0;
  let payload;
  try {
    payload = JSON.parse(value.text);
  } catch {
    return void 0;
  }
  if (!isObject3(payload) || !str3(payload.event_name) || !str3(payload.event_id) || !isObject3(payload.meta_data)) return void 0;
  const pixel = payload.meta_data.pixel_id;
  if (typeof pixel !== "string" || !PIXEL_ID2.test(pixel)) return void 0;
  return { url, payload, meta: payload.meta_data };
}
function metaSgtmClickIds(req) {
  const parsed = parse(req);
  return parsed ? [{ fbp: str3(parsed.meta._fbp), fbc: str3(parsed.meta._fbc) }] : [];
}
function metaSgtmEventIds(req) {
  const parsed = parse(req);
  return parsed ? [str3(parsed.payload.event_id)] : [];
}
var metaSgtm = {
  name: "meta-sgtm",
  match: (req) => parse(req) !== void 0,
  isCollectionEndpoint: (req) => parse(req) !== void 0,
  decode(req, newHitId = defaultHitId) {
    const parsed = parse(req);
    if (!parsed) return [];
    const { url, payload, meta: meta2 } = parsed;
    const ids = { event_id: true };
    if (str3(meta2._fbp)) ids.fbp = true;
    if (str3(meta2._fbc)) ids.fbc = true;
    const posted = req.method === "POST" ? bodyEntries(req) : { entries: [], parsed: true };
    let payloadFields = [];
    let payloadRead = true;
    try {
      payloadFields = jsonEntries(payload).map((e) => {
        const v = payload[e.name];
        return META_SGTM_PERSONAL_NAMES.includes(e.name) && typeof v === "string" && v.trim() !== "" ? { ...e, identifier: true } : e;
      });
    } catch {
      payloadRead = false;
    }
    const others = [...url.searchParams].filter(([name]) => name !== PAYLOAD_PARAM);
    return [
      withFields({
        type: "hit",
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: "meta-sgtm",
        event: str3(payload.event_name) ?? null,
        consent: { ads: "unknown", analytics: "unknown", adUserData: "unknown", adPersonalization: "unknown", raw: {} },
        ids,
        page: str3(payload[PAGE_FIELDS["meta-sgtm"].page[0]]) ?? null,
        transport: req.resourceType === "ping" ? "beacon" : req.resourceType,
        params: { pixel_id: meta2.pixel_id, event_id: payload.event_id }
      }, [...payloadFields, ...queryEntries(others), ...posted.entries], bodyComplete(req) && posted.parsed && payloadRead)
    ];
  }
};

// packages/decoders/src/pinterest.ts
function onCollectionHost(req) {
  try {
    const url = new URL(req.url);
    return url.hostname === "ct.pinterest.com" ? url : void 0;
  } catch {
    return void 0;
  }
}
function isPinterestCollect(req) {
  const url = onCollectionHost(req);
  return url !== void 0 && /^\/(?:v3|user)\/?$/.test(url.pathname);
}
function isPinterestHost(req) {
  return onCollectionHost(req) !== void 0;
}
function jsonObject(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
function text(value) {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : void 0;
}
function flatten(prefix, value, out) {
  const s = text(value);
  if (s !== void 0) {
    if (prefix) out[prefix === "event_id" ? "eventId" : prefix] = s;
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, child] of Object.entries(value)) flatten(prefix ? `${prefix}.${k}` : k, child, out);
  }
}
function bracketKeys(name) {
  const m = /^(ed|pd)((?:\[[^\]]+\])+)$/.exec(name);
  if (!m?.[1] || !m[2]) return void 0;
  return { group: m[1], path: m[2].slice(1, -1).split("][").join(".") };
}
function pinterestEventIds(req) {
  if (!isPinterestCollect(req)) return [];
  const p = new URL(req.url).searchParams;
  let eventId = text(jsonObject(p.get("ed")).event_id);
  for (const [name, value] of p) if (value && bracketKeys(name)?.group === "ed" && bracketKeys(name)?.path === "event_id") eventId = value;
  return [eventId || void 0];
}
var pinterest = {
  name: "pinterest",
  match: isPinterestCollect,
  isCollectionEndpoint: isPinterestHost,
  decode(req, newHitId = defaultHitId) {
    if (!isPinterestCollect(req)) return [];
    const p = new URL(req.url).searchParams;
    const ed = jsonObject(p.get("ed"));
    const pd = jsonObject(p.get("pd"));
    const ad = jsonObject(p.get("ad"));
    const params = {};
    const tid = p.get("tid");
    if (tid) params.tagId = tid;
    flatten("", ed, params);
    let em = text(pd.em);
    for (const [name, value] of p) {
      const key = bracketKeys(name);
      if (!key || !value) continue;
      if (key.group === "pd") {
        if (key.path === "em") em = value;
      } else {
        params[key.path === "event_id" ? "eventId" : key.path] = value;
      }
    }
    const ids = {};
    if (em) {
      ids.hashedEmail = true;
      params.hashedEmail = em;
    }
    const entries = [];
    let complete = true;
    for (const [name, value] of p) {
      if (value === "") continue;
      if (name !== "ed" && name !== "pd" && name !== "ad") {
        entries.push(...queryEntries([[name, value]]));
        continue;
      }
      const parsed = jsonObject(value);
      if (Object.keys(parsed).length === 0 && value.trim() !== "{}") complete = false;
      entries.push(...jsonEntries(parsed, name));
    }
    return [
      withFields({
        type: "hit",
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: "pinterest",
        event: p.get("event") ?? (/^\/user\/?$/.test(new URL(req.url).pathname) ? "user" : null),
        consent: {
          ads: "unknown",
          analytics: "unknown",
          adUserData: "unknown",
          adPersonalization: "unknown",
          raw: {}
        },
        ids,
        page: text(ad[PAGE_FIELDS.pinterest.page[0].slice("ad.".length)]) ?? null,
        transport: req.resourceType === "ping" ? "beacon" : req.resourceType,
        params
      }, entries, complete)
    ];
  }
};

// packages/decoders/src/pinterest-capi.ts
var EVENTS_PATH2 = /^\/v5\/ad_accounts\/([^/]+)\/events\/?$/;
function eventsAccount(req) {
  try {
    const url = new URL(req.url);
    return url.hostname === "api.pinterest.com" ? EVENTS_PATH2.exec(url.pathname)?.[1] : void 0;
  } catch {
    return void 0;
  }
}
function isPinterestCapiEndpoint(req) {
  return eventsAccount(req) !== void 0;
}
function pinterestEventKey(name) {
  return name.toLowerCase().replaceAll("_", "");
}
function isObject4(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function str4(v) {
  const first = Array.isArray(v) ? v[0] : v;
  if (typeof first === "string") return first === "" ? void 0 : first;
  return typeof first === "number" ? String(first) : void 0;
}
function eventItems2(body) {
  if (!body) return void 0;
  try {
    const json = JSON.parse(body);
    const data = isObject4(json) ? json.data : void 0;
    return Array.isArray(data) && data.every(isObject4) ? data : void 0;
  } catch {
    return void 0;
  }
}
function decodeItem2(item, req, newHitId, complete) {
  const userData2 = isObject4(item.user_data) ? item.user_data : {};
  const ids = {};
  const params = {};
  const email = str4(userData2.em);
  if (email) {
    ids.hashedEmail = true;
    params.hashedEmail = email;
  }
  const eventId = str4(item.event_id);
  if (eventId) {
    ids.event_id = true;
    params.eventId = eventId;
  }
  return withFields({
    type: "hit",
    id: newHitId(),
    runId: req.runId,
    stepId: req.stepId,
    requestId: req.id,
    t: req.t,
    vendor: "pinterest-capi",
    event: str4(item.event_name) ?? null,
    consent: { ads: "unknown", analytics: "unknown", adUserData: "unknown", adPersonalization: "unknown", raw: {} },
    ids,
    page: str4(item[PAGE_FIELDS["pinterest-capi"].page[0]]) ?? null,
    transport: req.resourceType === "ping" ? "beacon" : req.resourceType,
    params
  }, jsonEntries(item), complete);
}
function pinterestCapiEventIds(req) {
  if (req.method.toUpperCase() !== "POST" || eventsAccount(req) === void 0) return [];
  return (eventItems2(req.postData) ?? [{}]).map((item) => str4(item.event_id));
}
var pinterestCapi = {
  name: "pinterest-capi",
  match: (req) => req.method.toUpperCase() === "POST" && eventsAccount(req) !== void 0,
  isCollectionEndpoint: isPinterestCapiEndpoint,
  decode(req, newHitId = defaultHitId) {
    if (req.method.toUpperCase() !== "POST" || eventsAccount(req) === void 0) return [];
    const items = eventItems2(req.postData);
    if (!items) return [decodeItem2({}, req, newHitId, false)];
    const complete = bodyComplete(req);
    return items.map((item) => decodeItem2(item, req, newHitId, complete));
  }
};

// packages/decoders/src/sgtm-data-client.ts
function parseObject(text2) {
  if (!text2) return {};
  try {
    const json = JSON.parse(text2);
    return json !== null && typeof json === "object" && !Array.isArray(json) ? json : {};
  } catch {
    return {};
  }
}
var parseDtdc = (value) => parseObject(value ? decodeBase64Text(value) : void 0);
var str5 = (v) => typeof v === "string" && v !== "" ? v : void 0;
var hasId = (v) => str5(v) !== void 0 || typeof v === "number" && Number.isFinite(v);
var USER_DATA_FIELDS = ["email_address", "phone_number", "first_name", "last_name", "street", "city", "postal_code", "country"];
function isObject5(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
var firstOf = (v) => Array.isArray(v) ? v.find((x) => str5(x) !== void 0 || isObject5(x)) : v;
function userData(...sources) {
  const out = {};
  for (const source of sources) {
    const hasUserData = isObject5(source.user_data);
    const fields2 = hasUserData ? source.user_data : source;
    const addressValue = firstOf(fields2.address);
    const address = isObject5(addressValue) ? addressValue : {};
    for (const field of USER_DATA_FIELDS) {
      const value = str5(firstOf(fields2[field])) ?? str5(firstOf(address[field]));
      if (value && out[`user_data.${field}`] === void 0) out[`user_data.${field}`] = value;
    }
  }
  return out;
}
function dataRequest(req, viaLoader) {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return void 0;
  }
  if (url.pathname !== "/data") return void 0;
  if (viaLoader) return url;
  const p = url.searchParams;
  if (Object.keys(parseDtdc(p.get("dtdc"))).length > 0) return url;
  if (p.has("v") && (p.has("event") || p.has("en"))) return url;
  const body = req.method === "POST" ? parseObject(req.postData) : {};
  if (str5(body.event_name) && str5(body[PAGE_FIELDS.sgtm.page[0]])) return url;
  return isCutDataBody(req) ? url : void 0;
}
function isCutDataBody(req) {
  if (req.method !== "POST" || req.postData === null || bodyComplete(req) || !req.postData.startsWith("{")) return false;
  return /"event_name"\s*:/.test(req.postData) && new RegExp(`"${PAGE_FIELDS.sgtm.page[0]}"\\s*:`).test(req.postData);
}
var idText = (v) => str5(v) ?? (typeof v === "number" && Number.isFinite(v) ? String(v) : void 0);
function sgtmDataClientHitIds(req) {
  const real = dataRequest(req, false) ? req : unwrapStapeLoader(req);
  const url = real && dataRequest(real, real !== req);
  if (!real || !url) return [];
  const body = real.method === "POST" ? parseObject(real.postData) : {};
  const dtdc = parseDtdc(url.searchParams.get("dtdc"));
  return [{ client_id: url.searchParams.get("cid") || idText(body.client_id) || idText(dtdc.client_id), user_id: url.searchParams.get("uid") || idText(body.user_id) || idText(dtdc.user_id), event_id: url.searchParams.get("event_id") || idText(body.event_id) || idText(dtdc.event_id) }];
}
var sgtmDataClient = {
  name: "sgtm-data-client",
  match: (req, viaLoader = false) => dataRequest(req, viaLoader) !== void 0,
  isCollectionEndpoint: (req, viaLoader = false) => dataRequest(req, viaLoader) !== void 0,
  decode(req, newHitId = defaultHitId, viaLoader = false) {
    const url = dataRequest(req, viaLoader);
    if (!url) return [];
    const p = url.searchParams;
    const dtdc = parseDtdc(p.get("dtdc"));
    const body = req.method === "POST" ? parseObject(req.postData) : {};
    const posted = req.method === "POST" ? bodyEntries(req) : { entries: [], parsed: true };
    const queryFields = queryEntries([...p].filter(([k]) => k !== "dtdc"));
    const dtdcRaw = p.get("dtdc");
    const entries = [...queryFields, ...jsonEntries(dtdc), ...posted.entries];
    const complete = bodyComplete(req) && posted.parsed && (!dtdcRaw || Object.keys(dtdc).length > 0);
    const ids = {};
    if (p.get("cid") || hasId(body.client_id)) ids.client_id = true;
    if (p.get("uid") || hasId(body.user_id)) ids.user_id = true;
    const params = {};
    const tid = p.get("tid");
    if (tid) params.tid = tid;
    const hostname2 = str5(dtdc.page_hostname) ?? str5(body.page_hostname);
    if (hostname2) params.page_hostname = hostname2;
    Object.assign(params, userData(dtdc, body));
    return [
      withFields({
        type: "hit",
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: "sgtm",
        event: p.get("event") ?? p.get("en") ?? str5(dtdc.event_name) ?? str5(body.event_name) ?? null,
        consent: decodeGa4Consent(p),
        ids,
        page: str5(dtdc[PAGE_FIELDS.sgtm.page[0]]) ?? str5(body[PAGE_FIELDS.sgtm.page[0]]) ?? null,
        transport: req.resourceType === "ping" ? "beacon" : req.resourceType,
        params
      }, entries, complete)
    ];
  }
};

// packages/decoders/src/direct-decoders.ts
function directDecoders() {
  return [ga4, meta, metaCapi, metaGateway, metaSgtm, pinterest, pinterestCapi, googleAds, sgtmDataClient];
}

// packages/decoders/src/stape-custom-loader.ts
var STAPE_LOADER_TRANSPORT = "stape-loader";
function unwrapStapeLoader(req) {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return void 0;
  }
  if (!/^(?:\/[^/]+)+$/.test(url.pathname)) return void 0;
  const asRequest = { ...req, method: req.method ?? "GET" };
  if (directDecoders().some((d) => d.match(asRequest))) return void 0;
  const real = [];
  for (const [, value] of url.searchParams) {
    const decoded = decodeBase64Text(value);
    if (decoded && DECODED_PATH.test(decoded)) real.push(decoded);
  }
  if (real.length !== 1) return void 0;
  try {
    return { ...req, url: new URL(real[0], url.origin).href };
  } catch {
    return void 0;
  }
}
function createStapeCustomLoader(inner) {
  return {
    name: "stape-custom-loader",
    match(req) {
      const real = unwrapStapeLoader(req);
      return real !== void 0 && inner.some((d) => d.match(real, true));
    },
    isCollectionEndpoint(req) {
      const real = unwrapStapeLoader(req);
      return real !== void 0 && inner.some((d) => d.isCollectionEndpoint(real, true));
    },
    decode(req, newHitId = defaultHitId) {
      const real = unwrapStapeLoader(req);
      if (!real) return [];
      return inner.filter((d) => d.match(real, true)).flatMap((d) => d.decode(real, newHitId, true)).map((hit) => ({ ...hit, transport: `${hit.transport} via ${STAPE_LOADER_TRANSPORT}` }));
    }
  };
}

// packages/decoders/src/ga4.ts
function parseUrl(url) {
  try {
    return new URL(url);
  } catch {
    return void 0;
  }
}
function isGa4Collect(req) {
  const url = parseUrl(req.url);
  return url?.pathname.endsWith("/g/collect") === true && url.searchParams.get("v") === "2";
}
function gcsValue(flag2) {
  if (flag2 === "1") return "granted";
  if (flag2 === "0") return "denied";
  return "unknown";
}
var GCD_SIGNALS = ["ad_storage", "analytics_storage", "ad_user_data", "ad_personalization"];
var GCD_LETTERS = {
  p: { notSet: false, default: "denied", update: "unknown" },
  q: { notSet: false, default: "denied", update: "denied" },
  r: { notSet: false, default: "denied", update: "granted" },
  t: { notSet: false, default: "granted", update: "unknown" },
  m: { notSet: false, default: "unknown", update: "denied" },
  n: { notSet: false, default: "unknown", update: "granted" },
  u: { notSet: false, default: "granted", update: "denied" },
  v: { notSet: false, default: "granted", update: "granted" },
  l: { notSet: true }
};
var gcdLetterAt = (gcd, i) => gcd[2 + 2 * i];
function gcdSignals(gcd) {
  if (!gcd || gcd.length < 9) return void 0;
  const out = {};
  GCD_SIGNALS.forEach((name, i) => {
    out[name] = GCD_LETTERS[gcdLetterAt(gcd, i)] ?? { notSet: false, default: "unknown", update: "unknown" };
  });
  return out;
}
var SAME_STATE_PAIRS = /* @__PURE__ */ new Set(["pq", "qp", "tv", "vt"]);
function sameGcdState(a, b) {
  if (a.length < 9 || a.length !== b.length) return false;
  const signalIndexes = GCD_SIGNALS.map((_, i) => 2 + 2 * i);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (!signalIndexes.includes(i) || !SAME_STATE_PAIRS.has(a[i] + b[i])) return false;
  }
  return true;
}
function gcdLetters(gcd) {
  if (!gcdSignals(gcd)) return void 0;
  return GCD_SIGNALS.map((_, i) => gcdLetterAt(gcd, i) in GCD_LETTERS ? gcdLetterAt(gcd, i) : "?");
}
function gcdValue(signal) {
  if (signal.notSet) return "unknown";
  return signal.update !== "unknown" ? signal.update : signal.default;
}
function parseGcd(gcd) {
  const signals = gcdSignals(gcd);
  return signals && GCD_SIGNALS.map((name) => gcdValue(signals[name]));
}
function pick(...values) {
  return values.find((v) => v === "granted" || v === "denied") ?? "unknown";
}
function decodeGa4Consent(params) {
  const raw = {};
  const gcs = params.get("gcs") ?? void 0;
  const gcd = params.get("gcd") ?? void 0;
  if (gcs) raw.gcs = gcs;
  if (gcd) raw.gcd = gcd;
  const g = /^G1([01])([01])/.exec(gcs ?? "");
  const d = parseGcd(gcd);
  return {
    ads: pick(gcsValue(g?.[1]), d?.[0]),
    analytics: pick(gcsValue(g?.[2]), d?.[1]),
    adUserData: pick(d?.[2]),
    adPersonalization: pick(d?.[3]),
    raw
  };
}
function transport(resourceType) {
  return resourceType === "ping" ? "beacon" : resourceType;
}
function eventLines(req) {
  const base2 = new URL(req.url).searchParams;
  const lines = (req.postData ?? "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return [base2];
  return lines.map((line) => {
    const own = new URLSearchParams(line);
    const merged = new URLSearchParams(base2);
    for (const key of new Set(own.keys())) merged.delete(key);
    for (const [k, v] of own) merged.append(k, v);
    return merged;
  });
}
function eventParams(p) {
  const out = {};
  for (const [k, v] of p) {
    if (k.startsWith("ep.")) out[k.slice(3)] = v;
    else if (k.startsWith("epn.")) out[k.slice(4)] = v;
  }
  return out;
}
function ga4HitIds(req) {
  const real = isGa4Collect(req) ? req : unwrapStapeLoader(req);
  if (!real || !isGa4Collect(real)) return [];
  return eventLines(real).map((p) => ({ cid: p.get("cid") || void 0, sid: p.get("sid") || void 0, uid: p.get("uid") || void 0, eventId: p.get("ep.event_id") || void 0 }));
}
function ga4HitConsentUpdates(req) {
  const real = isGa4Collect(req) ? req : unwrapStapeLoader(req);
  if (!real || !isGa4Collect(real)) return [];
  return eventLines(real).map((p) => p.get("gcu") === "1");
}
function ga4ClickIds(req) {
  const real = isGa4Collect(req) ? req : unwrapStapeLoader(req);
  if (!real || !isGa4Collect(real)) return [];
  return eventLines(real).map((p) => ({ gclid: p.get("gclid") || void 0 }));
}
var ga4 = {
  name: "ga4",
  match: isGa4Collect,
  isCollectionEndpoint: isGa4Collect,
  decode(req, newHitId = defaultHitId) {
    if (!isGa4Collect(req)) return [];
    const complete = bodyComplete(req);
    return eventLines(req).map((p) => {
      const ids = {};
      if (p.get("cid")) ids.client_id = true;
      if (p.get("uid")) ids.user_id = true;
      const tid = p.get("tid");
      return withFields({
        type: "hit",
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: "ga4",
        event: p.get("en"),
        consent: decodeGa4Consent(p),
        ids,
        page: p.get(PAGE_FIELDS.ga4.page[0]),
        transport: transport(req.resourceType),
        params: { ...eventParams(p), ...tid ? { tid } : {} }
      }, queryEntries(p), complete);
    });
  }
};

// packages/decoders/src/click-ids.ts
function clickIdsOf(req) {
  const real = unwrapStapeLoader(req);
  for (const r of real ? [req, real] : [req]) {
    const found = [ga4ClickIds, googleAdsClickIds, metaClickIds, metaCapiClickIds, metaGatewayClickIds, metaSgtmClickIds].map((read) => read(r)).find((entries) => entries.length > 0);
    if (found) return found;
  }
  return [];
}

// packages/decoders/src/export-ids.ts
var EXPORT_IDS = {
  ga4: ["client_id", "user_id", "gclid", "event_id"],
  sgtm: ["client_id", "user_id", "event_id"],
  "google-ads": ["gclid", "gbraid", "wbraid", "user_id", "event_id"],
  meta: ["fbp", "fbc", "event_id"],
  "meta-capi": ["fbp", "fbc", "event_id"],
  "meta-gateway": ["fbp", "fbc", "event_id"],
  "meta-sgtm": ["fbp", "fbc", "event_id"],
  pinterest: ["event_id"],
  "pinterest-capi": ["event_id"]
};
function readOwn(req, read) {
  const direct2 = read(req);
  if (direct2.length > 0) return direct2;
  const real = unwrapStapeLoader(req);
  return real ? read(real) : [];
}
var withEventIds = (entries, eventIds) => entries.map((entry, i) => ({ ...entry, event_id: eventIds[i] }));
function readers(vendor, req) {
  switch (vendor) {
    case "ga4": {
      const own = ga4HitIds(req);
      return ga4ClickIds(req).map((click, i) => ({ client_id: own[i]?.cid, user_id: own[i]?.uid, gclid: click.gclid, event_id: own[i]?.eventId }));
    }
    case "sgtm":
      return sgtmDataClientHitIds(req);
    case "google-ads":
      return readOwn(req, googleAdsHitIds);
    case "meta":
      return readOwn(req, (r) => withEventIds(metaClickIds(r), metaEventIds(r)));
    case "meta-capi":
      return readOwn(req, (r) => withEventIds(metaCapiClickIds(r), metaCapiEventIds(r)));
    case "meta-gateway":
      return readOwn(req, (r) => withEventIds(metaGatewayClickIds(r), metaGatewayEventIds(r)));
    case "meta-sgtm":
      return readOwn(req, (r) => withEventIds(metaSgtmClickIds(r), metaSgtmEventIds(r)));
    case "pinterest":
      return readOwn(req, (r) => pinterestEventIds(r).map((event_id) => ({ event_id })));
    case "pinterest-capi":
      return readOwn(req, (r) => pinterestCapiEventIds(r).map((event_id) => ({ event_id })));
    default:
      return [];
  }
}
function exportIdsOf(req, hits) {
  const position = /* @__PURE__ */ new Map();
  const cache = /* @__PURE__ */ new Map();
  return hits.map((hit) => {
    const index = position.get(hit.vendor) ?? 0;
    position.set(hit.vendor, index + 1);
    if (!Object.hasOwn(EXPORT_IDS, hit.vendor)) return {};
    if (!cache.has(hit.vendor)) cache.set(hit.vendor, readers(hit.vendor, req));
    const read = cache.get(hit.vendor)[index] ?? {};
    const out = {};
    for (const name of EXPORT_IDS[hit.vendor]) if (read[name]) out[name] = read[name];
    return out;
  });
}

// packages/decoders/src/tracker-list.ts
var trackerList = [
  {
    vendor: "linkedin",
    host: "px.ads.linkedin.com",
    paths: ["/wa"],
    source: "https://www.linkedin.com/help/lms/answer/a425696"
  },
  {
    vendor: "linkedin",
    host: "px.ads.linkedin.com",
    source: "https://www.linkedin.com/help/lms/answer/a425696"
  },
  {
    vendor: "microsoft-uet",
    host: "bat.bing.com",
    paths: ["/action/0"],
    source: "https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_proc_uetv2addtag"
  },
  {
    vendor: "reddit",
    host: "alb.reddit.com",
    source: "https://business.reddithelp.com/articles/Knowledge/reddit-pixel"
  }
];
var trackerVendorKeys = [...new Set(trackerList.map((e) => e.vendor))];
function hostMatches3(pattern, hostname2) {
  if (pattern.startsWith("*.")) return hostname2.endsWith(pattern.slice(1));
  return hostname2 === pattern;
}
function pathMatches(prefix, pathname) {
  if (prefix.endsWith("/")) return pathname.startsWith(prefix);
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}
function trackerFor(req, list7 = trackerList) {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return void 0;
  }
  return list7.find(
    (e) => hostMatches3(e.host, url.hostname) && (!e.paths || e.paths.some((p) => pathMatches(p, url.pathname)))
  );
}
var HOST = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
function parseEntry(raw, at) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${at}: must be an object`);
  const o = raw;
  for (const k of Object.keys(o)) {
    if (!["vendor", "host", "paths", "source"].includes(k)) throw new Error(`${at}: unknown field "${k}"`);
  }
  const { vendor, host, paths, source } = o;
  if (typeof vendor !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(vendor)) {
    throw new Error(`${at}: "vendor" must be a lowercase key such as "tiktok"`);
  }
  if (vendorKeys.includes(vendor)) {
    throw new Error(`${at}: "vendor" "${vendor}" is a built-in decoder key; choose another key`);
  }
  if (typeof host !== "string" || !HOST.test(host)) {
    throw new Error(`${at}: "host" must be a lowercase host such as "t.example.com" or "*.example.com"`);
  }
  if (paths !== void 0 && (!Array.isArray(paths) || paths.length === 0 || !paths.every((p) => typeof p === "string" && p.startsWith("/")))) {
    throw new Error(`${at}: "paths" must be a non-empty list of strings that start with "/"`);
  }
  if (typeof source !== "string" || !isHttps(source)) {
    throw new Error(`${at}: "source" must be an https link to the vendor's docs`);
  }
  return paths === void 0 ? { vendor, host, source } : { vendor, host, paths, source };
}
function isHttps(s) {
  try {
    return new URL(s).protocol === "https:";
  } catch {
    return false;
  }
}
function parseTrackerList(json) {
  if (!Array.isArray(json)) throw new Error("tracker list: must be a JSON array of entries");
  return json.map((raw, i) => parseEntry(raw, `tracker list entry ${i}`));
}

// packages/decoders/src/tracker.ts
var LOADS = /* @__PURE__ */ new Set(["script", "stylesheet", "font", "document"]);
var EVENT_PARAMS = ["event", "ev", "event_name", "en", "evt", "ea"];
function trackerCollection(req, list7 = trackerList) {
  const entry = trackerFor(req, list7);
  if (!entry) return void 0;
  if (entry.paths) return entry;
  if (isLibraryLoadPath(new URL(req.url).pathname)) return void 0;
  return LOADS.has(req.resourceType) ? void 0 : entry;
}
function carriesData(req) {
  if (req.resourceType !== "image" && req.resourceType !== "other") return true;
  return new URL(req.url).search.length > 1 || !!req.postData;
}
function firstParam(params, names) {
  for (const name of names) {
    const value = params.get(name);
    if (value) return value;
  }
  return null;
}
function decodeTracker(req, list7 = trackerList, newHitId = defaultHitId) {
  const entry = trackerCollection(req, list7);
  if (!entry) return [];
  if (!entry.paths && !carriesData(req)) return [];
  const params = new URL(req.url).searchParams;
  const body = bodyEntries(req);
  return [
    withFields({
      type: "hit",
      id: newHitId(),
      runId: req.runId,
      stepId: req.stepId,
      requestId: req.id,
      t: req.t,
      vendor: entry.vendor,
      event: firstParam(params, EVENT_PARAMS),
      consent: { ads: "unknown", analytics: "unknown", adUserData: "unknown", adPersonalization: "unknown", raw: {} },
      ids: {},
      page: firstParam(params, PAGE_FIELDS.tracker.page) ?? (isSandboxPageUrl(req.frameUrl) ? null : req.frameUrl),
      transport: "tracker-list",
      params: {}
    }, [...queryEntries(params), ...body.entries], body.parsed && bodyComplete(req))
  ];
}

// packages/decoders/src/registry.ts
var direct = directDecoders();
var decoders = [...direct, createStapeCustomLoader(direct)];
function decodeRequest(req, newHitId, trackers = trackerList) {
  const matched = decoders.filter((d) => d.match(req));
  if (matched.length > 0) return matched.flatMap((d) => d.decode(req, newHitId));
  return decodeTracker(req, trackers, newHitId);
}
function isCollectionEndpoint(req, trackers = trackerList) {
  return decoders.some((d) => d.isCollectionEndpoint(req)) || trackerCollection(req, trackers) !== void 0;
}

// packages/decoders/src/platform-hosts.ts
var platformHosts = [
  {
    platform: "shopify",
    host: "cdn.shopify.com",
    purpose: "cdn",
    source: "https://shopify.dev/docs/storefronts/headless/hydrogen/content-security-policy"
  },
  {
    platform: "shopify",
    host: "monorail-edge.shopifysvc.com",
    purpose: "telemetry",
    source: "https://shopify.dev/docs/storefronts/headless/hydrogen/analytics/validation"
  },
  {
    platform: "shopify",
    host: "pay.shopify.com",
    purpose: "payments",
    source: "https://shopify.dev/docs/api/commerce-components/pay"
  },
  {
    platform: "shopify",
    host: "shop.app",
    purpose: "payments",
    source: "https://shopify.dev/docs/api/commerce-components/pay"
  },
  {
    platform: "shopify",
    host: "cdn.shopifycloud.com",
    purpose: "cdn",
    source: "https://shopify.dev/docs/api/commerce-components/pay"
  },
  {
    platform: "shopify",
    host: "*.shopifysvc.com",
    purpose: "telemetry",
    source: "https://shopify.dev/docs/api/commerce-components/pay"
  }
];
function hostMatches4(pattern, hostname2) {
  return pattern.startsWith("*.") ? hostname2.endsWith(pattern.slice(1)) : hostname2 === pattern;
}
function pathMatches2(prefix, pathname) {
  if (prefix.endsWith("/")) return pathname.startsWith(prefix);
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}
function platformHostFor(req, list7 = platformHosts) {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return void 0;
  }
  return list7.find((e) => hostMatches4(e.host, url.hostname) && (!e.paths || e.paths.some((p) => pathMatches2(p, url.pathname))));
}

// packages/decoders/src/event-names.ts
var SHOPIFY_TO_GA4 = {
  product_added_to_cart: "add_to_cart",
  product_removed_from_cart: "remove_from_cart",
  product_viewed: "view_item",
  collection_viewed: "view_item_list",
  cart_viewed: "view_cart",
  checkout_started: "begin_checkout",
  payment_info_submitted: "add_payment_info",
  checkout_shipping_info_submitted: "add_shipping_info",
  checkout_completed: "purchase",
  search_submitted: "search"
};
function ga4EventName(name) {
  return Object.hasOwn(SHOPIFY_TO_GA4, name) ? SHOPIFY_TO_GA4[name] : name;
}

// packages/decoders/src/vendor-hosts.ts
var vendorDomains = [
  { domain: "google-analytics.com", vendors: ["ga4"], refusedAsServerHost: true },
  { domain: "analytics.google.com", vendors: ["ga4"], refusedAsServerHost: true },
  { domain: "googletagmanager.com", vendors: ["ga4", "google-ads"], refusedAsServerHost: true },
  { domain: "doubleclick.net", vendors: ["google-ads"], refusedAsServerHost: true },
  { domain: "googleadservices.com", vendors: ["google-ads"], refusedAsServerHost: true },
  { domain: "googlesyndication.com", vendors: ["google-ads"], refusedAsServerHost: true },
  { domain: "google.com", vendors: ["ga4", "google-ads"], refusedAsServerHost: true },
  { domain: "facebook.com", vendors: ["meta"], refusedAsServerHost: true },
  { domain: "facebook.net", vendors: ["meta", "meta-gateway"], refusedAsServerHost: true },
  { domain: "pinterest.com", vendors: ["pinterest"], refusedAsServerHost: true },
  { domain: "pinimg.com", vendors: ["pinterest"] },
  { domain: "licdn.com", vendors: ["linkedin"] },
  { domain: "redditstatic.com", vendors: ["reddit"] }
];
var refusedServerHostDomains = vendorDomains.filter((d) => d.refusedAsServerHost).map((d) => d.domain);
function vendorsOfHost(host, trackers) {
  const h = host.toLowerCase();
  const keys = [];
  for (const { domain, vendors } of vendorDomains) {
    if (h === domain || h.endsWith(`.${domain}`)) keys.push(...vendors);
  }
  for (const entry of trackers) {
    if (hostMatches(h, [entry.host])) keys.push(entry.vendor);
  }
  return [...new Set(keys)];
}

// packages/recorder/src/stub.ts
var GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
function corsHeaders(headers) {
  const out = {
    "access-control-allow-origin": headers.origin ?? "*",
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    vary: "Origin"
  };
  const requested = headers["access-control-request-headers"];
  if (requested) out["access-control-allow-headers"] = requested;
  return out;
}
var CAPI_ANSWER = Buffer.from('{"events_received":1,"messages":[],"fbtrace_id":"pw-fixture"}');
var PINTEREST_CAPI_ANSWER = Buffer.from('{"num_events_received":1,"num_events_processed":1,"events":[{"status":"processed","error_message":""}]}');
function stubResponse(req) {
  const cors = corsHeaders(req.headers);
  if (req.url !== void 0 && isMetaCapiEndpoint({ url: req.url })) {
    return { status: 200, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" }, body: CAPI_ANSWER };
  }
  if (req.url !== void 0 && isPinterestCapiEndpoint({ url: req.url })) {
    return { status: 200, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" }, body: PINTEREST_CAPI_ANSWER };
  }
  switch (req.resourceType) {
    case "image":
      return { status: 200, headers: { ...cors, "content-type": "image/gif", "cache-control": "no-store" }, body: GIF };
    case "script":
      return { status: 200, headers: { ...cors, "content-type": "application/javascript", "cache-control": "no-store" }, body: Buffer.alloc(0) };
    case "document":
      return { status: 200, headers: { ...cors, "content-type": "text/html", "cache-control": "no-store" }, body: Buffer.alloc(0) };
    default:
      return { status: 204, headers: cors };
  }
}
var VENDOR_HOST = /(^|\.)(facebook\.com|facebook\.net|doubleclick\.net|googleadservices\.com|googlesyndication\.com|googletagmanager\.com)$|^(www\.)?google\.com$/;
var COLLECTION_PATH = /^\/(?:tr|pagead\/(?:viewthroughconversion|conversion|1p-[\w-]+)|rmkt|ccm|td)(?:\/|$)/;
var SITE_FUNCTION_PATH = /^\/(?:recaptcha|maps|plugins|dialog|login)(?:\/|$)/;
function isKnownVendorCollection(req) {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return false;
  }
  if (!VENDOR_HOST.test(url.hostname)) return false;
  if (isLibraryLoadPath(url.pathname)) return false;
  if (COLLECTION_PATH.test(url.pathname)) return true;
  if (SITE_FUNCTION_PATH.test(url.pathname)) return false;
  return !LOAD_RESOURCE_TYPES.has(req.resourceType);
}
function isStubbedCollection(req, options) {
  if (!isCollectionEndpoint(req, options.trackers) && !isKnownVendorCollection(req)) return false;
  if (options.networkMode !== "server") return true;
  return !isServerHostUrl(req.url, options.serverHosts ?? []);
}
function setCookieNamesOf(headers) {
  return Object.entries(headers).filter(([name]) => name.toLowerCase() === "set-cookie").flatMap(([, value]) => value.split("\n")).flatMap((c) => setCookieNameOf(c));
}
function setCookieNameOf(line) {
  const pair = line.split(";")[0];
  const eq = pair.indexOf("=");
  const name = eq > 0 ? pair.slice(0, eq).trim() : "";
  return name ? [name] : [];
}

// packages/recorder/src/collector.ts
var MAX_BODY_BYTES = 64 * 1024;
var MAX_SOURCE_LENGTH = 64;
function parseCollectorBody(body) {
  if (!body) return { ok: false, error: "empty body" };
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) return { ok: false, error: `body over ${MAX_BODY_BYTES} bytes` };
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, error: "body is not JSON" };
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return { ok: false, error: "body must be a JSON object" };
  }
  const payload = json;
  const source = payload.source;
  if (typeof source !== "string" || source === "" || source.length > MAX_SOURCE_LENGTH) {
    return { ok: false, error: `"source" must be a string of 1 to ${MAX_SOURCE_LENGTH} characters` };
  }
  return { ok: true, source, payload };
}
function parseCollectorRequest(method, url, body) {
  if (method === "POST") return { parsed: parseCollectorBody(body), body: body ?? "" };
  return { parsed: { ok: false, error: `${method} request, reports must be POST` }, body: url };
}
async function routeCollector(context, handler, now) {
  await context.route(`${COLLECTOR_ORIGIN}/**`, async (route) => {
    const request = route.request();
    if (request.method() !== "OPTIONS") {
      const { parsed, body } = parseCollectorRequest(request.method(), request.url(), request.postData());
      handler()(parsed, body, now());
    }
    await route.fulfill({ status: 204, headers: corsHeaders(request.headers()) });
  });
}

// packages/expect/src/scenario.ts
import { LineCounter, parseDocument } from "yaml";

// packages/expect/src/hosts.ts
import { getDomain, getPublicSuffix } from "tldts";
var HOST_PATTERN = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;
function isHostPattern(value) {
  return typeof value === "string" && HOST_PATTERN.test(value);
}
var LOOPBACK = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
var EXTRA_SHARED_SUFFIXES = /* @__PURE__ */ new Set(["wordpress.com"]);
function isPublicSuffix(domain) {
  if (EXTRA_SHARED_SUFFIXES.has(domain)) return true;
  const opts = { allowPrivateDomains: true };
  if (getPublicSuffix(domain, opts) === domain) return true;
  const child = `pw-probe.${domain}`;
  return getPublicSuffix(child, opts) === child;
}
function bareDomain(pattern) {
  return pattern.toLowerCase().replace(/^\*\./, "");
}
function sameOrBelow(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}
function isFirstPartyHost(host, siteHost, firstPartyHosts = []) {
  if (host === siteHost || hostMatches(host, firstPartyHosts)) return true;
  const domain = getDomain(siteHost, { allowPrivateDomains: true });
  return domain !== null && getDomain(host, { allowPrivateDomains: true }) === domain;
}
function isLoopbackPattern(pattern) {
  return LOOPBACK.has(pattern.toLowerCase());
}
function isServerHostPattern(value) {
  if (typeof value !== "string") return false;
  const entry = parseServerHostEntry(value);
  return entry !== void 0 && (isHostPattern(entry.host) || isLoopbackPattern(entry.host));
}
function isSpecificServerHost(entry) {
  const pattern = serverHostOf(entry);
  if (isLoopbackPattern(pattern)) return true;
  const domain = bareDomain(pattern);
  const wildcard = pattern.startsWith("*.");
  if (wildcard && isPublicSuffix(domain)) return false;
  const owned = [...refusedServerHostDomains, ...trackerList.map((entry2) => bareDomain(entry2.host))];
  return !owned.some((vendor) => sameOrBelow(domain, vendor) || wildcard && sameOrBelow(vendor, domain));
}

// packages/expect/src/value-class.ts
var VALUE_CLASSES = ["empty", "gid variant", "gid product", "gid other", "uuid", "hash", "email", "url", "date", "currency code", "numeric", "phone", "text"];
function valueClass(value) {
  if (value === "") return "empty";
  if (/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(value)) return "gid variant";
  if (/^gid:\/\/shopify\/Product\/\d+$/.test(value)) return "gid product";
  if (/^gid:\/\/[^/]+\/[^/]+\/[^/]+$/.test(value)) return "gid other";
  if (/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) return "uuid";
  const kinds = valueKinds(value);
  if (kinds.has("hash")) return "hash";
  if (kinds.has("email")) return "email";
  if (/^https?:\/\//i.test(value)) return "url";
  if (/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value)) return "date";
  if (/^[A-Z]{3}$/.test(value)) return "currency code";
  if (/^\+\d{8,15}$/.test(value)) return "phone";
  if (/^[+-]?\d+(?:\.\d+)?$/.test(value)) return "numeric";
  if (kinds.has("phone")) return "phone";
  return "text";
}

// packages/expect/src/push-shape.ts
var PUSH_FRAME_KINDS = ["main", "embedded", "unknown"];
var NO_EVENT = "(no event)";
var NO_STEP = "(no step)";
var EVENT_CHARS = /^[A-Za-z0-9_.:-]+$/;
var MAX_DEPTH2 = 8;
var MAX_PATHS = 200;
var SHAPE_LIMITS = { paths: MAX_PATHS, depth: MAX_DEPTH2 };
var NO_LIMITS = { paths: Infinity, depth: Infinity };
var GTAG_COMMANDS = /* @__PURE__ */ new Set(["config", "consent", "event", "get", "js", "set"]);
var GTAG_OTHER = "gtag (other)";
var PUSH_KINDS = ["gtag", "object"];
var PUSH_TYPES = ["string", "number", "boolean", "null", "object", "array"];
var MAX_PUSH_PATH = 128;
function pathProblem(path) {
  if (/\[\d+\]/.test(path)) return "has a numbered index, write [*] for any item, as the --json push shapes show it";
  if (path.length > MAX_PUSH_PATH) return `is at most ${MAX_PUSH_PATH} characters`;
  const plain = path.startsWith("**.") ? path.slice(3) : path;
  if (plain === "") return "must be a key path such as ecommerce.value";
  const reading = (s) => s.replace(/\[\*\]/g, "").replace(/\*/g, "x");
  const unsafe = guardFieldName(reading(plain)) !== reading(plain) || plain.split(".").some((s) => reading(s) === "" || guardFieldName(reading(s)) !== reading(s) || isValueSegment(reading(s)));
  return unsafe ? "must be a key path as the --json push shapes show it, and this one reads like a value" : void 0;
}
function isEventLabel(name) {
  return name !== OTHER_NAME && safeName(name) === name || name === NO_EVENT || /^(?:consent [a-z_]+|gtag (?:config|consent|event|get|js|set))$/.test(name);
}
function safeName(name) {
  return EVENT_CHARS.test(name) && !isValueSegment(name) && guardFieldName(name) === name ? name : OTHER_NAME;
}
function safeKey(key) {
  return guardFieldName(key) === key && !isValueSegment(key) ? key : OTHER_NAME;
}
function typeOf(value) {
  if (value === null || value === void 0) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}
function walk(value, path, depth, out, limits, classes) {
  const children = typeof value !== "object" || value === null ? [] : Array.isArray(value) ? value.map((v) => ["[*]", v]) : Object.entries(value);
  if (children.length === 0 || depth >= limits.depth) {
    if (path === "" || !out.has(path) && out.size >= limits.paths) return;
    (out.get(path) ?? out.set(path, /* @__PURE__ */ new Set()).get(path)).add(typeOf(value));
    if (typeof value === "string" && classes) (classes.get(path) ?? classes.set(path, /* @__PURE__ */ new Set()).get(path)).add(valueClass(value));
    return;
  }
  for (const [key, child] of children) {
    walk(child, key === "[*]" ? `${path}[*]` : path === "" ? safeKey(key) : `${path}.${safeKey(key)}`, depth + 1, out, limits, classes);
  }
}
function startsWithString(args) {
  return typeof args[0] === "string";
}
function commandOf(e) {
  if (startsWithString(e.args)) return { list: e.args, fromObject: false };
  const list7 = argumentsListOf(e.args);
  return list7 !== void 0 && startsWithString(list7) ? { list: list7, fromObject: true } : void 0;
}
function isObjectConsent(command) {
  return command?.fromObject === true && consentCommandOf(command.list) !== void 0;
}
function commandLabel(command) {
  const [name, second] = command.list;
  if (command.fromObject && typeof second === "string") {
    if (isObjectConsent(command)) return `consent ${second}`;
    if (name === "event") return safeName(second);
  }
  return GTAG_COMMANDS.has(name) ? `gtag ${name}` : GTAG_OTHER;
}
function eventLabel(e, command) {
  if (e.isConsentCommand) return `consent ${String(e.args[1])}`;
  if (e.event !== null) return safeName(e.event);
  return command === void 0 ? NO_EVENT : commandLabel(command);
}
function labelKind(label) {
  return label.startsWith("consent ") ? "consent" : label.startsWith("gtag ") ? "gtag" : "event";
}
function frameKind(e) {
  return e.frame === void 0 ? "unknown" : e.frame.main ? "main" : "embedded";
}
function pushRootsOf(e, command = commandOf(e)) {
  if (e.event?.startsWith("gtm.")) return [];
  if (command?.fromObject && command.list[0] === "event" && typeof command.list[1] === "string" && command.list[1].startsWith("gtm.")) return [];
  if (e.isConsentCommand || isObjectConsent(command)) {
    const signals = (command?.fromObject ? command.list : e.args)[2];
    return typeof signals === "object" && signals !== null ? Object.entries(signals).map(([name, value]) => [safeKey(name), value]) : [];
  }
  if (command !== void 0) return command.list.slice(command.list[0] === "set" ? 1 : 2).map((arg) => ["", arg]);
  return e.args.map((arg) => ["", arg]);
}
function collectPaths(e, command, into, limits, classes) {
  for (const [path, value] of pushRootsOf(e, command)) walk(value, path, 0, into, limits, classes);
}
function pushShapeOf(e) {
  const command = commandOf(e);
  const paths = /* @__PURE__ */ new Map();
  collectPaths(e, command, paths, NO_LIMITS);
  return { event: eventLabel(e, command), kind: command === void 0 ? "object" : "gtag", frame: frameKind(e), paths };
}
function pushClassesOf(e) {
  const classes = /* @__PURE__ */ new Map();
  collectPaths(e, commandOf(e), /* @__PURE__ */ new Map(), NO_LIMITS, classes);
  return classes;
}
function pushShapes(records) {
  const labels = new Map((records.steps ?? []).map((s) => [s.id, s.label]));
  const steps = /* @__PURE__ */ new Map();
  for (const e of records.dataLayerEvents) {
    const step = e.stepId === null ? NO_STEP : labels.get(e.stepId) ?? NO_STEP;
    const command = commandOf(e);
    const event = eventLabel(e, command);
    const kind = command === void 0 ? "object" : "gtag";
    const frame = frameKind(e);
    const groups = steps.get(step) ?? steps.set(step, /* @__PURE__ */ new Map()).get(step);
    const key = JSON.stringify([event, kind, frame]);
    const group = groups.get(key) ?? groups.set(key, { shape: { event, kind, frame, count: 0, paths: [], ids: [] }, types: /* @__PURE__ */ new Map(), classes: /* @__PURE__ */ new Map() }).get(key);
    group.shape.count += 1;
    group.shape.ids.push(e.id);
    collectPaths(e, command, group.types, SHAPE_LIMITS, group.classes);
  }
  return {
    pushes: records.dataLayerEvents.length,
    steps: [...steps].map(([step, groups]) => ({
      step,
      events: [...groups.values()].map(({ shape, types, classes }) => ({
        ...shape,
        paths: [...types].map(([path, set]) => ({ path, types: [...set].sort(), ...classes.has(path) ? { classes: [...classes.get(path)].sort() } : {} }))
      }))
    }))
  };
}

// packages/expect/src/push-mutation.ts
var SEGMENT = /^([A-Za-z_$][\w$-]*)(\[\*\])?$/;
var UNSAFE_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
function parsePushPath(text2) {
  const segments = [];
  for (const part of text2.split(".")) {
    const match = SEGMENT.exec(part);
    if (!match) return "is not a path such as ecommerce.items[*].item_id: keys of letters, digits, _, $ and -, joined by dots";
    if (UNSAFE_KEYS.has(match[1])) return "has a key that cannot be used in a path";
    segments.push({ key: match[1], each: match[2] !== void 0 });
  }
  if (segments.at(-1).each) return "ends in [*]; name the key of each item";
  return segments;
}
function isPushKeyName(text2) {
  const match = SEGMENT.exec(text2);
  return match !== null && match[2] === void 0 && !UNSAFE_KEYS.has(match[1]);
}
function compilePushMutation(mutation) {
  const path = (text2) => {
    const parsed = parsePushPath(text2);
    if (typeof parsed === "string") throw new Error(parsed);
    return parsed;
  };
  return {
    ...mutation.event === void 0 ? {} : { event: mutation.event },
    rename: Object.entries(mutation.rename ?? {}).map(([from, to]) => ({ path: path(from), to })),
    drop: (mutation.drop ?? []).map(path),
    set: Object.entries(mutation.set ?? {}).map(([at, value]) => ({ path: path(at), value }))
  };
}

// packages/expect/src/payment-providers.ts
var PAYMENT_PROVIDERS = [
  {
    id: "shopify-bogus",
    docs: "https://help.shopify.com/en/manual/checkout-settings/test-orders",
    cards: ["1", "2", "3"],
    expiry: "12/40",
    cvc: "123"
  },
  {
    id: "shopify-test",
    docs: "https://help.shopify.com/en/manual/payments/shopify-payments/testing-shopify-payments",
    cards: ["4242424242424242", "5555555555554444"],
    expiry: "12/40",
    cvc: "123"
  },
  {
    id: "fixture",
    docs: "https://github.com/alfhen/tagreeve/blob/main/fixtures/site/README.md",
    cards: ["4242424242424242"],
    expiry: "12/40",
    cvc: "123",
    loopbackOnly: true
  }
];
function findPaymentProvider(id) {
  return PAYMENT_PROVIDERS.find((p) => p.id === id);
}
function canonicalCard(provider, card) {
  const compact = card.replace(/[\s-]/g, "");
  return provider.cards.includes(compact) ? compact : void 0;
}

// packages/expect/src/scenario.ts
var ABSENT = "absent";
var consentFields = ["analytics", "ads", "adUserData", "adPersonalization"];
var HIT_WAIT_MIN_MS = 100;
var VIEWPORT_MIN = 200;
var VIEWPORT_MAX = 4e3;
function isViewportSide(n) {
  return typeof n === "number" && Number.isInteger(n) && n >= VIEWPORT_MIN && n <= VIEWPORT_MAX;
}
function parseViewportText(text2) {
  const match = /^(\d{1,5})x(\d{1,5})$/.exec(text2);
  if (!match) return void 0;
  const viewport = { width: Number(match[1]), height: Number(match[2]) };
  return isViewportSide(viewport.width) && isViewportSide(viewport.height) ? viewport : void 0;
}
var VIEWPORT_HINT = `a size such as 390x844, with each side from ${VIEWPORT_MIN} to ${VIEWPORT_MAX}`;
var EXCEPTION_CHECKS = ["possibleRealData"];
var MAX_EXCEPTIONS = 50;
var MAX_EXCEPTION_DAYS = 366;
var EXCEPTION_KEYS = ["check", "host", "path", "reason", "until"];
var MAX_EXCEPTION_TEXT = 200;
var DAY_MS = 864e5;
function runDate(at) {
  return at.toISOString().slice(0, 10);
}
function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}
function isCalendarDate(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}
function exceptionExpired(exception, today) {
  return exception.until < today;
}
var CONSENT_SIGNALS = ["ad_storage", "analytics_storage", "ad_user_data", "ad_personalization"];
var CONSENT_MODES = ["basic", "advanced"];
var MAX_CONSENT_REGIONS = 20;
var REGION_CODE = /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/;
var CONSENT_MODE_KEYS = ["mode", "default", "accept", "region"];
var BUILTIN_NAMES = ["unknownDestination", "sandboxPageUrl", "possibleRealData", "deniedIdentifiers", "earlyIdentifiers", "consentModeSetup", "consentModeOrder", "consentStateMismatch", "earlyIdentityPush", "idHandover", "doubleSend", "clickIdHandover", "serverContainerRejected", "serverContainerSilent", "serverContainerForward", "tagScriptFailed", "identifierRoute", "readOnlyBlocked"];
var SEVERITIES = ["fail", "warn"];
var IDENTITY_FIELDS = ["firstName", "lastName", "email", "phone", "address1", "city", "zip", "country"];
var ScenarioError = class extends Error {
  issues;
  constructor(issues) {
    super(issues.join("\n"));
    this.name = "ScenarioError";
    this.issues = issues;
  }
};
var VENDOR_KEYS = /* @__PURE__ */ new Set(["vendor", "event", "page", "transport", "host", "outcome", "count", "before", "in", "after", "from", "sentBy"]);
var GROUP_KEYS = ["consent", "ids", "params", "identity", "body"];
var COOKIE_RULE_KEYS = ["cookie", "before", "in", "after", "from"];
var TAG_RULE_KEYS = ["tag", "count", "after", "from"];
var PUSH_RULE_KEYS = ["dataLayer", "count", "before", "in", "after", "from"];
var PUSH_SELECTOR_KEYS = ["event", "has", "types", "classes", "kind", "frame"];
var MAX_PUSH_PATHS = 50;
var TAG_SELECTOR_KEYS = ["id", "name", "container", "event", "status", "side"];
var MAX_TAG_TEXT = 200;
var BODY_KEYS = ["has", "only", "ignore"];
var MAX_FIELD_NAME = 64;
var CONSENT_VALUES = ["granted", "denied", "unknown"];
var OUTCOMES = ["passed", "stubbed", "failed"];
var NETWORKS = ["stub", "server"];
var CONSENT_ANSWERS = ["accept", "reject", "none", "withdraw"];
var STEP_KINDS = ["visit", "click", "fill", "select", "consent", "wait", "addToCart", "evaluate", "mutatePushes", "checkpoint", "handoff", "payment"];
var TOP_KEYS = ["start", "vars", "identity", "steps", "expect", "options"];
var OPTION_KEYS = ["network", "seed", "consentTimeout", "graceWindow", "optionalTimeout", "allowUnknownDestination", "firstPartyHosts", "identifierRouteAllow", "platformHosts", "cartRequest", "unloadGapIgnore", "dataLayerNames", "builtins", "identifierFields", "serverHosts", "viewport", "withdrawWith", "withdrawWait", "canaries", "consentMode", "exceptions", "readOnlyAllow"];
var MAX_DATALAYER_NAMES = 8;
var DATALAYER_NAME_PATTERN = /^[A-Za-z_$][\w$]{0,63}$/;
var NEVER_TRAPPED_NAMES = ["location", "Shopify", "__proto__", "constructor", "prototype"];
function isDataLayerName(name) {
  return typeof name === "string" && DATALAYER_NAME_PATTERN.test(name) && !NEVER_TRAPPED_NAMES.includes(name);
}
var HOST_HINT = ", each a host such as cdn.example.com or a wildcard such as *.example.com";
function isRegExp(source) {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}
function isHostList(v) {
  return Array.isArray(v) && v.every(isHostPattern);
}
var MAX_READ_ONLY_ALLOW = 20;
var READ_ONLY_ALLOW_PATH = /^\/[A-Za-z0-9._~\-/*%]{0,198}$/;
function isReadOnlyAllowEntry(v) {
  return typeof v === "string" && READ_ONLY_ALLOW_PATH.test(v);
}
function isMap(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function parseDuration(value) {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : void 0;
  if (typeof value !== "string") return void 0;
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m)?$/.exec(value.trim());
  if (!m) return void 0;
  const unit = m[2] ?? "ms";
  return Number(m[1]) * (unit === "m" ? 6e4 : unit === "s" ? 1e3 : 1);
}
function durationAt(value, path, fail) {
  const ms = parseDuration(value);
  if (ms === void 0) fail(path, "must be a duration such as 4s, 500ms or 2m");
  return ms;
}
function parseCount(value) {
  const text2 = String(value).trim();
  const m = /^(>=|<=|>|<|=)?\s*(\d+)$/.exec(text2);
  if (!m || typeof value !== "string" && typeof value !== "number") return void 0;
  return { op: m[1] ?? "=", n: Number(m[2]) };
}
function countHolds(count2, actual) {
  switch (count2.op) {
    case ">=":
      return actual >= count2.n;
    case ">":
      return actual > count2.n;
    case "<=":
      return actual <= count2.n;
    case "<":
      return actual < count2.n;
    case "=":
      return actual === count2.n;
  }
}
function describeCount(count2) {
  return count2.op === "=" ? String(count2.n) : `${count2.op}${count2.n}`;
}
function parseConsentMode(v, p, fail) {
  if (!isMap(v) || Object.keys(v).length === 0) {
    fail(p, `must be a mapping with at least one of ${CONSENT_MODE_KEYS.join(", ")}`);
    return void 0;
  }
  const expected = {};
  const signalsHint = `${CONSENT_SIGNALS.join(", ")}`;
  for (const [key, value] of Object.entries(v)) {
    const kp = [...p, key];
    if (key === "mode") {
      if (typeof value === "string" && CONSENT_MODES.includes(value)) expected.mode = value;
      else fail(kp, `must be ${CONSENT_MODES.join(" or ")}`);
    } else if (key === "default") {
      if (value === "denied" || value === "granted") expected.default = value;
      else if (isMap(value) && Object.keys(value).length > 0 && Object.entries(value).every(([n, x]) => CONSENT_SIGNALS.includes(n) && (x === "granted" || x === "denied"))) {
        expected.default = value;
      } else fail(kp, `must be denied, granted, or a mapping of ${signalsHint} to granted or denied`);
    } else if (key === "accept") {
      if (Array.isArray(value) && value.length > 0 && value.every((x) => typeof x === "string" && CONSENT_SIGNALS.includes(x))) {
        expected.accept = [...new Set(value)];
      } else fail(kp, `must be a list of signals from ${signalsHint}`);
    } else if (key === "region") {
      if (!Array.isArray(value) || value.length === 0 || value.length > MAX_CONSENT_REGIONS) fail(kp, `must be a list of 1 to ${MAX_CONSENT_REGIONS} region codes such as DK or US-CA`);
      else if (!value.every((x) => typeof x === "string" && REGION_CODE.test(x))) fail(kp, "each region must be a code such as DK or US-CA");
      else expected.region = [...new Set(value)];
    } else fail(kp, `unknown key, expected one of ${CONSENT_MODE_KEYS.join(", ")}`);
  }
  return expected;
}
function parseExceptions(v, p, fail, source, today) {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_EXCEPTIONS) {
    fail(p, `must be a list of 1 to ${MAX_EXCEPTIONS} entries, each { check, host, path, reason, until }`);
    return void 0;
  }
  const out = [];
  v.forEach((item, i) => {
    const ep = [...p, i];
    if (!isMap(item)) return fail(ep, "must be a mapping with check, host, reason and until, and an optional path");
    let ok = true;
    const bad2 = (key, message) => {
      ok = false;
      fail([...ep, key], message);
    };
    for (const key of Object.keys(item)) if (!EXCEPTION_KEYS.includes(key)) bad2(key, `unknown key, expected one of ${EXCEPTION_KEYS.join(", ")}`);
    const { check, host, path, reason, until } = item;
    if (!EXCEPTION_CHECKS.includes(check)) bad2("check", `required, must be ${EXCEPTION_CHECKS.join(" or ")}`);
    if (!isHostPattern(host)) bad2("host", `required, must be a host such as cdn.example.com or a wildcard such as *.example.com`);
    if (path !== void 0 && !(typeof path === "string" && /^\/[^\s\u0000-\u001f\u007f]*$/.test(path) && path.length <= MAX_EXCEPTION_TEXT)) bad2("path", "must be a path glob that starts with /, such as /collect/*");
    if (typeof reason !== "string" || reason.trim() === "" || reason.length > MAX_EXCEPTION_TEXT || /[\u0000-\u001f\u007f]/.test(reason)) bad2("reason", `required, must be one line of text of at most ${MAX_EXCEPTION_TEXT} characters`);
    if (until === void 0) bad2("until", "required, must be a date such as 2026-12-31");
    else if (!isCalendarDate(until)) bad2("until", "must be a calendar date such as 2026-12-31");
    else if (daysBetween(today, until) > MAX_EXCEPTION_DAYS) bad2("until", `must be at most ${MAX_EXCEPTION_DAYS} days after the run date`);
    if (ok) out.push({ check, host, ...path === void 0 ? {} : { path }, reason: reason.trim(), until, source });
  });
  return out;
}
function parseOptions(raw, path, fail, { keys = OPTION_KEYS, echo = true, source = "scenario", today = /* @__PURE__ */ new Date() } = {}) {
  const options = {};
  if (!isMap(raw)) fail(path, "must be a mapping");
  else
    for (const [k, v] of Object.entries(raw)) {
      const p = [...path, k];
      if (!keys.includes(k)) fail(p, `unknown option, expected one of ${keys.join(", ")}`);
      else if (k === "network") {
        if (v === "live") fail(p, "live is not allowed in a scenario. Pass --network live on the command line.");
        else if (typeof v === "string" && NETWORKS.includes(v)) options.network = v;
        else fail(p, `must be one of ${NETWORKS.join(", ")}`);
      } else if (k === "seed") {
        if (typeof v === "number" && Number.isInteger(v)) options.seed = v;
        else fail(p, "must be an integer");
      } else if (k === "allowUnknownDestination") {
        if (typeof v === "boolean" || isHostList(v)) options.allowUnknownDestination = v;
        else fail(p, `must be true, false or a list of hosts${HOST_HINT}`);
      } else if (k === "platformHosts") {
        if (typeof v === "boolean") options.platformHosts = v;
        else fail(p, "must be true or false");
      } else if (k === "cartRequest") {
        if (typeof v === "string" && v !== "" && isRegExp(v)) options.cartRequest = v;
        else fail(p, 'must be a regular expression such as "/api/cart/add"');
      } else if (k === "unloadGapIgnore") {
        if (Array.isArray(v) && v.every((x) => typeof x === "string" && x !== "")) options.unloadGapIgnore = v;
        else fail(p, "must be a list of event names or globs such as consent_*");
      } else if (k === "dataLayerNames") {
        const names = Array.isArray(v) ? v : [];
        if (!Array.isArray(v) || v.length === 0 || v.length > MAX_DATALAYER_NAMES) fail(p, `must be a list of 1 to ${MAX_DATALAYER_NAMES} global names such as myLayer`);
        else if (!names.every(isDataLayerName)) {
          fail(p, `each name must be a plain identifier of at most 64 characters (letters, digits, _ and $), and not ${NEVER_TRAPPED_NAMES.join(", ")}`);
        } else options.dataLayerNames = [...new Set(v)];
      } else if (k === "serverHosts") {
        if (!Array.isArray(v) || v.length === 0 || !v.every(isServerHostPattern)) fail(p, `must be a non-empty list of hosts${HOST_HINT}, each optionally followed by a path prefix such as sgtm.example.com/path`);
        else {
          const bad2 = v.find((host) => !isSpecificServerHost(host));
          if (bad2 !== void 0) fail(p, `${echo ? `"${bad2}"` : "a host in the list"} is a vendor host or a wildcard on a public suffix. List the server container's own host, such as sgtm.example.com or *.example.com`);
          else options.serverHosts = v;
        }
      } else if (k === "viewport") {
        if (isMap(v) && Object.keys(v).length === 2 && isViewportSide(v.width) && isViewportSide(v.height)) options.viewport = { width: v.width, height: v.height };
        else fail(p, `must be { width, height }, integers from ${VIEWPORT_MIN} to ${VIEWPORT_MAX}. The preset "mobile" does not exist`);
      } else if (k === "withdrawWith") {
        if (typeof v === "string" && v.trim() !== "") options.withdrawWith = v;
        else fail(p, 'must be a selector such as "#cookie-settings"');
      } else if (k === "canaries") {
        if (typeof v === "boolean") options.canaries = v;
        else fail(p, "must be true or false");
      } else if (k === "identifierFields") {
        if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === "string" && x !== "")) fail(p, "must be a non-empty list of field names or globs such as user_data.*");
        else if (v.some((x) => x.length > MAX_FIELD_NAME)) fail(p, `field names are at most ${MAX_FIELD_NAME} characters`);
        else options.identifierFields = v;
      } else if (k === "consentMode") {
        const expected = parseConsentMode(v, p, fail);
        if (expected) options.consentMode = expected;
      } else if (k === "builtins") {
        if (!isMap(v)) fail(p, `must be a mapping of check name to ${SEVERITIES.join(" or ")}`);
        else {
          const builtins = {};
          for (const [name, severity] of Object.entries(v)) {
            const bp = [...p, name];
            if (!BUILTIN_NAMES.includes(name)) fail(bp, `unknown builtin check, expected one of ${BUILTIN_NAMES.join(", ")}`);
            else if (typeof severity !== "string" || !SEVERITIES.includes(severity))
              fail(bp, `must be ${SEVERITIES.join(" or ")}`);
            else builtins[name] = severity;
          }
          options.builtins = builtins;
        }
      } else if (k === "firstPartyHosts") {
        if (isHostList(v)) options.firstPartyHosts = v;
        else fail(p, `must be a list of hosts${HOST_HINT}`);
      } else if (k === "identifierRouteAllow") {
        if (isHostList(v)) options.identifierRouteAllow = v;
        else fail(p, `must be a list of hosts${HOST_HINT}`);
      } else if (k === "readOnlyAllow") {
        if (Array.isArray(v) && v.length >= 1 && v.length <= MAX_READ_ONLY_ALLOW && v.every(isReadOnlyAllowEntry)) options.readOnlyAllow = v;
        else fail(p, `must be a list of 1 to ${MAX_READ_ONLY_ALLOW} entries, each a path on the site's own origin such as /cart/add.js or /api/cart/*`);
      } else if (k === "exceptions") {
        const list7 = parseExceptions(v, p, fail, source, runDate(today));
        if (list7) options.exceptions = list7;
      } else if (k === "withdrawWait") {
        const ms = typeof v === "string" && /^\d+(?:\.\d+)?(?:ms|s|m)$/.test(v.trim()) ? parseDuration(v) : void 0;
        if (ms === void 0 || ms > 6e4) fail(p, "must be <n>ms, <n>s or <n>m, from 0s to 60s");
        else options.withdrawWait = ms;
      } else {
        const ms = durationAt(v, p, fail);
        if (ms === void 0) continue;
        if (k === "consentTimeout") options.consentTimeout = ms;
        else if (k === "optionalTimeout") {
          if (ms < 100 || ms > 3e4) fail(p, "must be from 100ms to 30s");
          else options.optionalTimeout = ms;
        } else options.graceWindow = ms;
      }
    }
  return options;
}
function parseScenario(text2, extraVendorKeys = [], settings = {}) {
  const lines = new LineCounter();
  const doc = parseDocument(text2, { lineCounter: lines, uniqueKeys: true });
  const issues = [];
  const lineOf = (path) => {
    for (let n = path.length; n >= 0; n--) {
      const node = doc.getIn(path.slice(0, n), true);
      if (node?.range) return lines.linePos(node.range[0] ?? 0).line;
    }
    return 1;
  };
  const fail = (path, message) => {
    const where2 = path.reduce((acc, p) => typeof p === "number" ? `${acc}[${p}]` : acc ? `${acc}.${p}` : p, "");
    issues.push(`line ${lineOf(path)}: ${where2 ? `${where2}: ` : ""}${message}`);
  };
  for (const e of doc.errors) issues.push(`line ${e.linePos?.[0].line ?? 1}: ${e.message.split("\n")[0]}`);
  if (issues.length) throw new ScenarioError(issues);
  const raw = doc.toJS();
  if (!isMap(raw)) throw new ScenarioError(["line 1: a scenario must be a YAML mapping"]);
  for (const key of Object.keys(raw)) if (!TOP_KEYS.includes(key)) fail([key], `unknown key, expected one of ${TOP_KEYS.join(", ")}`);
  let start = "";
  if (typeof raw.start !== "string" || !raw.start) fail(["start"], "required, a path such as /products/{product}");
  else start = raw.start;
  const vars = {};
  if (raw.vars !== void 0) {
    if (!isMap(raw.vars)) fail(["vars"], "must be a mapping of names to values");
    else
      for (const [k, v] of Object.entries(raw.vars)) {
        if (typeof v === "string" || typeof v === "number") vars[k] = String(v);
        else fail(["vars", k], "must be a string or number");
      }
  }
  const warnings = [];
  const identity = {};
  if (raw.identity !== void 0) {
    if (!isMap(raw.identity)) fail(["identity"], `must be a mapping of identity fields to values, from ${IDENTITY_FIELDS.join(", ")}`);
    else
      for (const [k, v] of Object.entries(raw.identity)) {
        if (!IDENTITY_FIELDS.includes(k)) fail(["identity", k], `unknown identity field, expected one of ${IDENTITY_FIELDS.join(", ")}`);
        else if (typeof v !== "string" || !v.trim()) fail(["identity", k], "must be a non-empty string");
        else {
          identity[k] = v;
        }
      }
    for (const [k, v] of Object.entries(identity)) {
      const problem = realDataWarning(v, identity.country);
      if (problem) warnings.push(`line ${lineOf(["identity", k])}: identity.${k}: ${problem}; do not write personal data in a scenario`);
    }
  }
  const checkVars = (value, path) => {
    for (const m of value.matchAll(/\{(\w+)\}/g)) {
      if (!Object.hasOwn(vars, m[1])) fail(path, `uses {${m[1]}} but vars has no "${m[1]}"`);
    }
  };
  if (start) checkVars(start, ["start"]);
  const steps = [];
  const stepLabels2 = /* @__PURE__ */ new Set(["start"]);
  if (raw.steps !== void 0) {
    if (!Array.isArray(raw.steps)) fail(["steps"], "must be a list");
    else raw.steps.forEach((item, i) => parseStep(item, i));
  }
  function parseStep(item, i) {
    const path = ["steps", i];
    const line = lineOf(path);
    const keys = isMap(item) ? Object.keys(item).filter((k) => k !== "label") : [];
    if (!isMap(item) || keys.length !== 1) {
      fail(path, `a step is a mapping with exactly one key, one of ${STEP_KINDS.join(", ")}, and an optional label`);
      return;
    }
    const kind = keys[0];
    const value = item[kind];
    let label = `${kind}-${i + 1}`;
    if (item.label !== void 0) {
      if (typeof item.label === "string" && /^[\w.-]+$/.test(item.label)) label = item.label;
      else fail([...path, "label"], "must be a string of letters, digits, dots, dashes and underscores");
    } else if (kind === "checkpoint" && typeof value === "string" && value) label = value;
    const add2 = (body) => {
      if (stepLabels2.has(label)) fail([...path, ...item.label === void 0 ? [kind] : ["label"]], `duplicate step label "${label}"`);
      stepLabels2.add(label);
      steps.push({ ...body, label, line });
    };
    const str6 = () => {
      if (typeof value === "string" && value) return value;
      fail([...path, kind], "must be a non-empty string");
      return void 0;
    };
    const locator = (v = value, at = [...path, kind]) => {
      if (typeof v === "string" && v) return v;
      if (!isMap(v)) {
        fail(at, "must be a non-empty selector or a mapping with role and name, or any");
        return void 0;
      }
      const keys2 = Object.keys(v);
      if (keys2.includes("any")) {
        const list7 = v.any;
        if (keys2.length > 1) fail(at, "any cannot be combined with other keys");
        else if (!Array.isArray(list7) || list7.length === 0 || !list7.every((x) => typeof x === "string" && x !== "")) {
          fail([...at, "any"], "must be a non-empty list of selectors");
        } else return { any: list7 };
        return void 0;
      }
      const unknown = keys2.find((k) => !["role", "name", "exact"].includes(k));
      if (unknown !== void 0) fail([...at, unknown], "unknown key, expected role, name, exact or any");
      else if (typeof v.role !== "string" || !/^[a-z]+$/.test(v.role)) fail([...at, "role"], "must be a role name such as button or radio");
      else if (v.name !== void 0 && (typeof v.name !== "string" || v.name === "")) fail([...at, "name"], "must be a non-empty string");
      else if (v.exact !== void 0 && typeof v.exact !== "boolean") fail([...at, "exact"], "must be true or false");
      else if (v.exact !== void 0 && v.name === void 0) fail([...at, "exact"], "needs a name");
      else {
        return {
          role: v.role,
          ...v.name !== void 0 ? { name: v.name } : {},
          ...v.exact !== void 0 ? { exact: v.exact } : {}
        };
      }
      return void 0;
    };
    const pushMutation = (v, at) => {
      const maskedFail = (where2, message) => {
        const shown2 = where2.map((x) => typeof x === "string" && !/^[A-Za-z_$][\w$-]*$/.test(x) ? OTHER_NAME : typeof x === "string" && isValueSegment(x) ? OTHER_NAME : x);
        const text3 = shown2.reduce((acc, x) => typeof x === "number" ? `${acc}[${x}]` : acc ? `${acc}.${x}` : x, "");
        issues.push(`line ${lineOf(where2)}: ${text3}: ${message}`);
      };
      if (!isMap(v)) {
        fail(at, "must be a mapping with event, rename, drop or set");
        return void 0;
      }
      const before = issues.length;
      const out = {};
      const checkPath2 = (text3, where2) => {
        const parsed = parsePushPath(text3);
        if (typeof parsed === "string") maskedFail(where2, parsed);
      };
      for (const [key, raw2] of Object.entries(v)) {
        const where2 = [...at, key];
        if (key === "event") {
          if (typeof raw2 === "string" && raw2) out.event = raw2;
          else fail(where2, "must be a non-empty event name");
        } else if (key === "rename") {
          if (!isMap(raw2) || Object.keys(raw2).length === 0) fail(where2, "must be a mapping of path to the new key name");
          else {
            out.rename = {};
            for (const [from, to] of Object.entries(raw2)) {
              checkPath2(from, [...where2, from]);
              if (typeof to === "string" && isPushKeyName(to)) out.rename[from] = to;
              else maskedFail([...where2, from], "must be a key name of letters, digits, _, $ and -");
            }
          }
        } else if (key === "drop") {
          if (!Array.isArray(raw2) || raw2.length === 0 || !raw2.every((x) => typeof x === "string")) fail(where2, "must be a list of paths");
          else {
            raw2.forEach((x, n) => checkPath2(x, [...where2, n]));
            out.drop = raw2;
          }
        } else if (key === "set") {
          if (!isMap(raw2) || Object.keys(raw2).length === 0) fail(where2, "must be a mapping of path to a string, number, true, false or null");
          else {
            out.set = {};
            for (const [to, value2] of Object.entries(raw2)) {
              checkPath2(to, [...where2, to]);
              if (value2 === null || typeof value2 === "string" || typeof value2 === "boolean" || typeof value2 === "number" && Number.isFinite(value2)) out.set[to] = value2;
              else maskedFail([...where2, to], "must be a string, a finite number, true, false or null");
            }
          }
        } else maskedFail(where2, "unknown key, expected event, rename, drop or set");
      }
      if (issues.length > before) return void 0;
      if (out.rename === void 0 && out.drop === void 0 && out.set === void 0) {
        fail(at, "needs at least one of rename, drop or set");
        return void 0;
      }
      return out;
    };
    const hitWait = (v, at) => {
      if (!isMap(v)) {
        fail(at, "must be a mapping with vendor, and optionally event and host");
        return void 0;
      }
      const before = issues.length;
      const out = {};
      for (const [key, raw2] of Object.entries(v)) {
        if (key !== "vendor" && key !== "event" && key !== "host") {
          fail([...at, key], "unknown key, expected vendor, event or host");
          continue;
        }
        const items = Array.isArray(raw2) ? raw2 : [raw2];
        if (items.length === 0 || !items.every((x) => typeof x === "string" && x)) fail([...at, key], "must be a string or a list of strings");
        else if (key === "vendor") {
          const known = [...vendorKeys, ...trackerVendorKeys, ...extraVendorKeys];
          const bad2 = items.find((x) => !known.includes(x));
          if (bad2 !== void 0) fail([...at, key], `unknown vendor "${bad2}"`);
          else out.vendor = items;
        } else out[key] = items;
      }
      if (issues.length === before && out.vendor === void 0) fail(at, "needs vendor");
      return issues.length === before ? out : void 0;
    };
    const urlMatcher = (v, at) => {
      if (typeof v === "string" && v) return { glob: v };
      if (isMap(v) && Object.keys(v).length === 1 && "matches" in v) {
        if (typeof v.matches !== "string" || !v.matches) fail([...at, "matches"], "must be a non-empty regular expression");
        else
          try {
            new RegExp(v.matches);
            return { matches: v.matches };
          } catch {
            fail([...at, "matches"], `"${v.matches}" is not a valid regular expression`);
          }
        return void 0;
      }
      fail(at, 'must be a path glob such as "/thank-you*" or a mapping with matches');
      return void 0;
    };
    const condition = (v, at) => {
      if (!isMap(v)) {
        fail(at, "must be a mapping with url, or a locator (role and name, any, or selector)");
        return void 0;
      }
      if ("url" in v) {
        if (Object.keys(v).length > 1) fail(at, "url cannot be combined with other keys");
        else {
          const url = urlMatcher(v.url, [...at, "url"]);
          if (url) return { url };
        }
        return void 0;
      }
      if ("selector" in v) {
        if (Object.keys(v).length > 1) fail(at, "selector cannot be combined with other keys");
        else if (typeof v.selector !== "string" || !v.selector) fail([...at, "selector"], "must be a non-empty selector");
        else return { locator: v.selector };
        return void 0;
      }
      const l = locator(v, at);
      return l === void 0 ? void 0 : { locator: l };
    };
    switch (kind) {
      case "visit": {
        const v = str6();
        if (v !== void 0) {
          checkVars(v, [...path, kind]);
          add2({ kind, value: v });
        }
        return;
      }
      case "click": {
        const v = locator();
        if (v !== void 0) add2({ kind, value: v });
        return;
      }
      case "addToCart":
      case "evaluate":
      case "checkpoint": {
        const v = str6();
        if (v !== void 0) add2({ kind, value: v });
        return;
      }
      case "handoff": {
        if (!isMap(value)) {
          const v = str6();
          if (v !== void 0) add2({ kind, value: v });
          return;
        }
        const at = [...path, kind];
        const unknown = Object.keys(value).find((k) => !["text", "until", "settle", "timeout"].includes(k));
        if (unknown !== void 0) {
          fail([...at, unknown], "unknown key, expected text, until, settle or timeout");
          return;
        }
        const errors = issues.length;
        if (typeof value.text !== "string" || !value.text) fail([...at, "text"], "must be a non-empty string");
        const until = value.until === void 0 ? void 0 : condition(value.until, [...at, "until"]);
        const duration = (key) => {
          if (value[key] === void 0) return void 0;
          return durationAt(value[key], [...at, key], fail);
        };
        const settle = duration("settle");
        const timeout = duration("timeout");
        if (value.settle !== void 0 && value.until === void 0) fail([...at, "settle"], "needs until");
        if (issues.length > errors) return;
        add2({
          kind,
          value: value.text,
          ...until ? { until, settle: settle ?? 5e3 } : {},
          ...timeout !== void 0 ? { timeout } : {}
        });
        return;
      }
      case "payment": {
        const at = [...path, kind];
        if (!isMap(value)) {
          fail(at, "must be a mapping with provider and card");
          return;
        }
        const unknown = Object.keys(value).find((k) => !["provider", "card"].includes(k));
        if (unknown !== void 0) {
          fail([...at, unknown], "unknown key, expected provider or card");
          return;
        }
        const provider = typeof value.provider === "string" ? findPaymentProvider(value.provider) : void 0;
        if (!provider) {
          fail([...at, "provider"], `must be one of ${PAYMENT_PROVIDERS.map((p) => p.id).join(", ")}`);
          return;
        }
        const card = typeof value.card === "string" || typeof value.card === "number" ? canonicalCard(provider, String(value.card)) : void 0;
        if (card === void 0) {
          fail([...at, "card"], `is not a documented test value of ${provider.id}, see ${provider.docs}`);
          return;
        }
        add2({ kind, value: { provider: provider.id, card } });
        return;
      }
      case "mutatePushes": {
        const mutation = pushMutation(value, [...path, kind]);
        if (mutation) add2({ kind, value: mutation });
        return;
      }
      case "select": {
        if (!isMap(value) || Object.keys(value).length === 0) {
          fail([...path, kind], "must be a mapping of selector to option value or label");
          return;
        }
        const fields2 = {};
        for (const [sel, v] of Object.entries(value)) {
          if (typeof v === "string" && v) fields2[sel] = v;
          else if (typeof v === "number") fail([...path, kind, sel], `must be a string, so quote it ("${v}") to keep leading zeros`);
          else fail([...path, kind, sel], "must be a non-empty string");
        }
        add2({ kind, value: fields2 });
        return;
      }
      case "fill": {
        if (!isMap(value) || Object.keys(value).length === 0) {
          fail([...path, kind], "must be a mapping of selector to value");
          return;
        }
        const fields2 = {};
        const optional = [];
        for (const [sel, raw2] of Object.entries(value)) {
          let v = raw2;
          if (isMap(raw2)) {
            const extra = Object.keys(raw2).filter((key) => key !== "value" && key !== "optional");
            if (extra.length || typeof raw2.value !== "string" || !raw2.value || raw2.optional !== true) {
              fail([...path, kind, sel], "must be a string, or { value: <string>, optional: true }");
              continue;
            }
            v = raw2.value;
            optional.push(sel);
          }
          if (typeof v === "string" && v) {
            fields2[sel] = v;
            const problem = SECRET_FIELD.test(sel) ? void 0 : realDataWarning(v, identity.country);
            if (problem) warnings.push(`line ${lineOf([...path, "fill", sel])}: steps[${i}].fill.${sel}: ${problem}; fill uses the run identity, so do not write personal data in a scenario`);
          } else fail([...path, kind, sel], "must be a non-empty string");
        }
        add2(optional.length ? { kind, value: fields2, optional } : { kind, value: fields2 });
        return;
      }
      case "consent": {
        if (typeof value === "string" && CONSENT_ANSWERS.includes(value)) add2({ kind, value });
        else fail([...path, kind], `must be one of ${CONSENT_ANSWERS.join(", ")}`);
        return;
      }
      case "wait": {
        const ms = parseDuration(value);
        if (ms !== void 0) add2({ kind, value: ms });
        else if (typeof value === "string" && /^\s*\d/.test(value)) fail([...path, kind], `"${value}" is not a duration such as 4s, 500ms or 2m`);
        else if (typeof value === "string" && value.trim()) add2({ kind, value: { selector: value } });
        else if (isMap(value) && "hit" in value) {
          const unknown = Object.keys(value).find((k) => k !== "hit" && k !== "timeout");
          if (unknown !== void 0) fail([...path, kind, unknown], "hit only takes timeout");
          else {
            const hit = hitWait(value.hit, [...path, kind, "hit"]);
            let timeout;
            if ("timeout" in value) {
              timeout = durationAt(value.timeout, [...path, kind, "timeout"], fail);
              if (timeout !== void 0 && timeout < HIT_WAIT_MIN_MS) {
                fail([...path, kind, "timeout"], `must be at least ${HIT_WAIT_MIN_MS}ms`);
                timeout = void 0;
              }
            }
            if (hit && (!("timeout" in value) || timeout !== void 0)) add2({ kind, value: timeout === void 0 ? { hit } : { hit, timeout } });
          }
        } else if (isMap(value) && "url" in value) {
          if (Object.keys(value).some((k) => k !== "url" && k !== "timeout")) fail([...path, kind], "url only takes timeout");
          else {
            const url = urlMatcher(value.url, [...path, kind, "url"]);
            let timeout;
            if ("timeout" in value) {
              timeout = durationAt(value.timeout, [...path, kind, "timeout"], fail);
            }
            if (url && (!("timeout" in value) || timeout !== void 0)) add2({ kind, value: timeout === void 0 ? { url } : { url, timeout } });
          }
        } else if (isMap(value)) {
          const v = locator();
          if (v !== void 0) add2({ kind, value: { selector: v } });
        } else fail([...path, kind], "must be a duration such as 4s, 500ms or 2m, a selector, or a locator mapping");
        return;
      }
      default:
        fail([...path, kind], `unknown step "${kind}", expected one of ${STEP_KINDS.join(", ")}`);
    }
  }
  const expectOut = { must: [], mustNot: [] };
  if (raw.expect !== void 0) {
    if (!isMap(raw.expect)) fail(["expect"], "must be a mapping with must and mustNot lists");
    else {
      for (const key of Object.keys(raw.expect)) if (key !== "must" && key !== "mustNot") fail(["expect", key], "unknown key, expected must or mustNot");
      for (const kind of ["must", "mustNot"]) {
        const list7 = raw.expect[kind];
        if (list7 === void 0) continue;
        if (!Array.isArray(list7)) fail(["expect", kind], "must be a list");
        else
          list7.forEach((entry, i) => {
            const rule = parseRule(kind, entry, ["expect", kind, i]);
            if (rule) expectOut[kind].push(rule);
          });
      }
    }
  }
  function parseTagSelector(v, path) {
    if (!isMap(v)) {
      fail(path, "must be a mapping with id or name");
      return void 0;
    }
    const before = issues.length;
    const tag = {};
    const text3 = (key, raw2, max) => {
      const value = typeof raw2 === "number" ? String(raw2) : raw2;
      if (typeof value !== "string" || !value) fail([...path, key], "must be a non-empty string");
      else if (value.length > max) fail([...path, key], `is at most ${max} characters`);
      else return value;
      return void 0;
    };
    for (const [key, raw2] of Object.entries(v)) {
      const p = [...path, key];
      if (key === "id") tag.id = text3(key, raw2, MAX_FIELD_NAME);
      else if (key === "name") tag.name = text3(key, raw2, MAX_TAG_TEXT);
      else if (key === "event") tag.event = text3(key, raw2, MAX_TAG_TEXT);
      else if (key === "container") {
        if (typeof raw2 === "string" && /^GTM-[A-Z0-9]+$/.test(raw2)) tag.container = raw2;
        else fail(p, "must be a container ID such as GTM-XXXXXXX");
      } else if (key === "status") {
        const items = Array.isArray(raw2) ? raw2 : [raw2];
        if (items.length === 0 || !items.every((x) => typeof x === "string" && x && x.length <= MAX_FIELD_NAME)) fail(p, "must be a status or a list of statuses");
        else if (!items.every((x) => GTM_TAG_STATUSES.includes(x))) fail(p, `must be one of ${GTM_TAG_STATUSES.join(", ")}`);
        else tag.status = items;
      } else if (key === "side") {
        if (raw2 === "web" || raw2 === "server") tag.side = raw2;
        else fail(p, "must be web or server");
      } else fail(p, `unknown key, expected one of ${TAG_SELECTOR_KEYS.join(", ")}`);
    }
    if (tag.id === void 0 === (tag.name === void 0) && issues.length === before) fail(path, "needs exactly one of id or name");
    return issues.length === before ? tag : void 0;
  }
  function parsePushSelector(v, path) {
    if (!isMap(v)) {
      fail(path, "must be a mapping with event");
      return void 0;
    }
    const before = issues.length;
    let event;
    const selector = {};
    const paths = (key, list7) => {
      const problem = list7.map(pathProblem).find((x) => x !== void 0);
      if (problem !== void 0) fail([...path, key], problem);
      return problem === void 0;
    };
    for (const [key, raw2] of Object.entries(v)) {
      const p = [...path, key];
      if (!PUSH_SELECTOR_KEYS.includes(key)) {
        const message = `unknown key, expected one of ${PUSH_SELECTOR_KEYS.join(", ")}`;
        if (pathProblem(key) === void 0) fail(p, message);
        else issues.push(`line ${lineOf(p)}: ${[...path, OTHER_NAME].reduce((acc, x) => typeof x === "number" ? `${acc}[${x}]` : acc ? `${acc}.${x}` : x, "")}: ${message}`);
      } else if (key === "event") {
        if (typeof raw2 === "string" && raw2 !== "" && raw2.length <= MAX_PUSH_PATH && isEventLabel(raw2)) event = raw2;
        else fail(p, "must be an event name as the --json push shapes show it, such as purchase. A name that reads (other) there cannot be matched");
      } else if (key === "has") {
        if (!Array.isArray(raw2) || raw2.length === 0 || raw2.length > MAX_PUSH_PATHS || !raw2.every((x) => typeof x === "string" && x !== "")) {
          fail(p, `must be a list of 1 to ${MAX_PUSH_PATHS} key paths such as ecommerce.transaction_id`);
        } else if (paths(key, raw2)) selector.has = raw2;
      } else if (key === "types") {
        const entries = isMap(raw2) ? Object.entries(raw2) : [];
        if (entries.length === 0 || entries.length > MAX_PUSH_PATHS) fail(p, `must be a mapping of 1 to ${MAX_PUSH_PATHS} key paths to a type, such as ecommerce.value: number`);
        else if (paths(key, entries.map(([k]) => k))) {
          const types = /* @__PURE__ */ Object.create(null);
          const known = (x) => typeof x === "string" && [...PUSH_TYPES, ABSENT].includes(x);
          for (const [k, t] of entries) {
            if (typeof t === "string" && PUSH_TYPES.includes(t)) types[k] = t;
            else if (Array.isArray(t) && t.length > 0 && t.every(known)) types[k] = t;
            else fail([...p, k], `must be one of ${PUSH_TYPES.join(", ")}, or a list of them that may include ${ABSENT}`);
          }
          selector.types = types;
        }
      } else if (key === "classes") {
        const entries = isMap(raw2) ? Object.entries(raw2) : [];
        if (entries.length === 0 || entries.length > MAX_PUSH_PATHS) fail(p, `must be a mapping of 1 to ${MAX_PUSH_PATHS} key paths to a value class or a list of them, and a list may include ${ABSENT}, such as ecommerce.currency: currency code`);
        else if (paths(key, entries.map(([k]) => k))) {
          const classes = /* @__PURE__ */ Object.create(null);
          for (const [k, c] of entries) {
            const list7 = Array.isArray(c) ? c : [c];
            const allowed = Array.isArray(c) ? [...VALUE_CLASSES, ABSENT] : VALUE_CLASSES;
            if (list7.length > 0 && list7.every((x) => typeof x === "string" && allowed.includes(x))) classes[k] = list7;
            else fail([...p, k], `must be one value class or a non-empty list of them, from ${VALUE_CLASSES.join(", ")}`);
          }
          selector.classes = classes;
        }
      } else if (key === "kind") {
        if (typeof raw2 === "string" && PUSH_KINDS.includes(raw2)) selector.kind = raw2;
        else fail(p, `must be one of ${PUSH_KINDS.join(", ")}`);
      } else if (typeof raw2 === "string" && PUSH_FRAME_KINDS.includes(raw2)) selector.frame = raw2;
      else fail(p, `must be one of ${PUSH_FRAME_KINDS.join(", ")}`);
    }
    if (event === void 0 && issues.length === before) fail(path, "needs event");
    return issues.length === before && event !== void 0 ? { ...selector, event } : void 0;
  }
  function parseRule(kind, entry, path) {
    if (!isMap(entry)) {
      fail(path, "must be a mapping of filters and rule keys");
      return void 0;
    }
    const before = issues.length;
    const flat = {};
    for (const [k, v] of Object.entries(entry)) {
      if (GROUP_KEYS.includes(k) && isMap(v)) {
        for (const [sub, sv2] of Object.entries(v)) flat[`${k}.${sub}`] = sv2;
      } else flat[k] = v;
    }
    const filter = { consent: {}, ids: {}, params: {} };
    const rule = { kind, description: JSON.stringify(entry), line: lineOf(path), filter };
    const list7 = (key, v, allowed) => {
      const items = Array.isArray(v) ? v : [v];
      if (items.length === 0 || !items.every((x) => typeof x === "string" && x)) {
        fail([...path, key], "must be a string or a list of strings");
        return void 0;
      }
      const out = items;
      const bad2 = allowed ? out.find((x) => !allowed.includes(x)) : void 0;
      if (bad2 !== void 0) {
        fail([...path, key], `"${bad2}" is not valid, expected one of ${allowed.join(", ")}`);
        return void 0;
      }
      return out;
    };
    for (const [k, v] of Object.entries(flat)) {
      const p = [...path, k];
      if (k.startsWith("consent.")) {
        const field = k.slice(8);
        if (!consentFields.includes(field)) fail(p, `unknown consent field, expected one of ${consentFields.join(", ")}`);
        else if (typeof v === "string" && CONSENT_VALUES.includes(v)) filter.consent[field] = v;
        else fail(p, `must be one of ${CONSENT_VALUES.join(", ")}`);
      } else if (k.startsWith("ids.")) {
        const name = k.slice(4);
        if (/^hashes(?:\.|$)/.test(name) && !/^hashes(?:\.[^.]+(?:\.matchesIdentity)?)?$/.test(name)) {
          fail(p, "is not valid, expected ids.hashes, ids.hashes.<param> or ids.hashes.<param>.matchesIdentity");
        } else if (v === true) filter.ids[k.slice(4)] = "present";
        else if (v === false) filter.ids[k.slice(4)] = "absent";
        else if (typeof v === "string" || typeof v === "number") filter.ids[k.slice(4)] = String(v);
        else fail(p, "must be present, absent or a value");
      } else if (k.startsWith("params.")) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") filter.params[k.slice(7)] = String(v);
        else fail(p, "must be a string or number");
      } else if (k === "identity.hashesMatch") {
        if (v !== true) fail(p, "must be true");
        else if (kind === "mustNot") fail(p, "is only valid under must");
        else rule.hashesMatch = true;
      } else if (k.startsWith("body.")) {
        const key = k.slice(5);
        if (!BODY_KEYS.includes(key)) fail(p, `unknown key, expected one of ${BODY_KEYS.map((b) => `body.${b}`).join(", ")}`);
        else if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === "string" && x !== "")) fail(p, "must be a non-empty list of field names");
        else if (v.some((x) => x.length > MAX_FIELD_NAME)) fail(p, `field names are at most ${MAX_FIELD_NAME} characters`);
        else if (v.some((x) => x === "**.")) fail(p, '"**." needs a name after the dot');
        else (rule.body ??= {})[key] = v;
      } else if (k === "cookie") {
        const l = list7(k, v);
        if (l?.some((name) => name.length > MAX_FIELD_NAME)) fail(p, `cookie names are at most ${MAX_FIELD_NAME} characters`);
        else if (l) rule.cookie = l;
      } else if (k === "tag") {
        const tag = parseTagSelector(v, p);
        if (tag) rule.tag = tag;
      } else if (k === "dataLayer") {
        const selector = parsePushSelector(v, p);
        if (selector) rule.dataLayer = selector;
      } else if (k === "vendor") {
        const l = list7(k, v, [...vendorKeys, ...trackerVendorKeys, ...extraVendorKeys]);
        if (l) filter.vendor = l;
      } else if (k === "event" || k === "transport" || k === "host") {
        const l = list7(k, v);
        if (l) filter[k] = l;
      } else if (k === "sentBy") {
        if (v === "browser" || v === "server") filter.sentBy = v;
        else fail(p, "must be browser or server");
      } else if (k === "outcome") {
        const l = list7(k, v, OUTCOMES);
        if (l) filter.outcome = l;
      } else if (k === "page") {
        if (typeof v === "string" && v) filter.page = { equals: v };
        else if (isMap(v) && Object.keys(v).length === 1 && typeof v.matches === "string") {
          try {
            new RegExp(v.matches);
            filter.page = { matches: v.matches };
          } catch (e) {
            fail(p, `invalid regular expression: ${e.message}`);
          }
        } else fail(p, "must be a string or { matches: <regex> }");
      } else if (k === "count") {
        const c = parseCount(v);
        if (!c) fail(p, 'must be a number or a comparison such as ">=2", "0" or "<3"');
        else if (kind === "mustNot") fail(p, "is only valid under must; mustNot means none");
        else rule.count = c;
      } else if (k === "before") {
        if (v === "consent") rule.before = "consent";
        else fail(p, 'must be "consent"');
      } else if (k === "in") {
        const m = typeof v === "string" ? /^epoch\(\s*([\w=]+)\s*\)$/.exec(v) : null;
        if (m && validEpochSelector(m[1])) rule.inEpoch = m[1];
        else fail(p, "must be epoch(undecided), epoch(granted), epoch(denied), epoch(<field>=<value>) or epoch(label=<label>)");
      } else if (k === "after") {
        if (typeof v !== "string" || !v) fail(p, "must be a step label");
        else if (!stepLabels2.has(v)) fail(p, `"${v}" is not a step label, defined labels: ${[...stepLabels2].join(", ") || "none"}`);
        else rule.after = v;
      } else if (k === "from") {
        if (typeof v !== "string" || !v) fail(p, "must be a step label");
        else if (!stepLabels2.has(v)) fail(p, `"${v}" is not a step label, defined labels: ${[...stepLabels2].join(", ") || "none"}`);
        else rule.from = v;
      } else if (VENDOR_KEYS.has(k)) {
        fail(p, "invalid");
      } else {
        fail(p, "unknown key");
      }
    }
    if (rule.cookie) {
      const mixed = Object.keys(flat).filter((k) => !COOKIE_RULE_KEYS.includes(k));
      if (mixed.length) fail(path, `cookie cannot be combined with ${mixed.join(", ")}; it only takes before, in, after and from`);
    }
    if (rule.tag) {
      if (rule.before || rule.inEpoch) fail(path, "consent scopes (before, in) on tag rules are not built; use after or from");
      const mixed = Object.keys(flat).filter((k) => !TAG_RULE_KEYS.includes(k) && k !== "before" && k !== "in");
      if (mixed.length) fail(path, `tag cannot be combined with ${mixed.join(", ")}; it only takes count, after and from`);
    }
    if (rule.dataLayer) {
      const mixed = Object.keys(flat).filter((k) => !PUSH_RULE_KEYS.includes(k));
      if (mixed.length) fail(path, `dataLayer cannot be combined with ${mixed.join(", ")}; it only takes count, before, in, after and from`);
      if (kind === "mustNot" && rule.dataLayer.types) fail([...path, "dataLayer", "types"], "is only valid under must");
      if (kind === "mustNot" && rule.dataLayer.classes) fail([...path, "dataLayer", "classes"], "is only valid under must");
    }
    if (rule.from && rule.after) fail(path, "use either from or after, not both");
    if (rule.before && rule.inEpoch) fail(path, "use either before or in, not both");
    if (rule.body?.has && rule.body.only) fail(path, "body.has and body.only cannot be in the same entry");
    if (rule.body && rule.hashesMatch) fail(path, "identity.hashesMatch cannot be combined with body.has or body.only");
    if (rule.body?.ignore && !rule.body.only) fail(path, "body.ignore is only valid with body.only");
    return issues.length === before ? rule : void 0;
  }
  const options = raw.options === void 0 ? {} : parseOptions(raw.options, ["options"], fail, settings.today ? { today: settings.today } : {});
  if (issues.length) throw new ScenarioError(issues);
  return { start, vars, identity, steps, expect: expectOut, options, warnings };
}
var EPOCH_LABELS = ["undecided", "granted", "denied", "mixed", "withdrawn"];
function validEpochSelector(selector) {
  if (["undecided", "granted", "denied"].includes(selector)) return true;
  const m = /^(\w+)=(\w+)$/.exec(selector);
  if (m?.[1] === "label") return EPOCH_LABELS.includes(m[2]);
  return !!m && consentFields.includes(m[1]) && CONSENT_VALUES.includes(m[2]);
}
var RESERVED_EMAIL_DOMAIN = /(?:^|\.)(?:example\.(?:com|net|org)|[^.]+\.(?:test|invalid|example|localhost))$/i;
var SECRET_FIELD = /card|cvc|cvv|iban|password|cc-/i;
var PHONE_SHAPE = /^(?:\+\d{8,15}|\+?[\d\s]*\(\d{3}\)\s?\d{3}[-.\s]\d{4}|\+?\d{0,3}[-.\s]?\d{3}[-.\s]\d{3}[-.\s]\d{4})$/;
var FICTIONAL_PHONE = [
  /^1\d{3}55501\d\d$/,
  /^4670174(?:060[5-9]|06[1-9]\d)$/,
  /^447700900\d{3}$/,
  /^442079460\d{3}$/,
  /^441632960\d{3}$/,
  /^493023125\d{3}$/,
  /^4917139200\d{2}$/,
  /^49176040690\d{2}$/,
  /^44(?:113|114|115|116|117|118|121|131|141|151|161)4960\d{3}$/
];
function looksLikeRealData(value) {
  const email = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/.exec(value.trim());
  if (email) return RESERVED_EMAIL_DOMAIN.test(email[1]) ? void 0 : "email";
  const text2 = value.trim();
  if (!PHONE_SHAPE.test(text2)) return void 0;
  const digits2 = text2.replace(/\D/g, "");
  const international = digits2.length > 10 || text2.startsWith("+");
  const nationalUs = !international && /^\d{3}55501\d\d$/.test(digits2);
  return nationalUs || FICTIONAL_PHONE.some((range) => range.test(digits2)) ? void 0 : "phone";
}
var REAL_MOBILE_PREFIX = { DE: /^49(?:15|16|17)/, GB: /^447/, SE: /^467/ };
var DIAL_CODE_COUNTRY = [["49", "DE"], ["46", "SE"], ["44", "GB"], ["1", "US"]];
function phoneWarning(value, declaredCountry) {
  const digits2 = value.replace(/\D/g, "");
  const international = value.trim().startsWith("+");
  const fromDialCode = international ? DIAL_CODE_COUNTRY.find(([code]) => digits2.startsWith(code))?.[1] : void 0;
  const country = fromDialCode ?? (international ? void 0 : declaredCountry?.toUpperCase() ?? "US");
  const reasons = ["it is not in a fictional range"];
  if (country && REAL_MOBILE_PREFIX[country]?.test(digits2)) reasons.push("its mobile prefix is a real one");
  const hint = country && FICTIONAL_PHONE_HINT[country];
  const range = hint ? `use ${hint}` : "no fictional range is known for it";
  return `looks like a real phone (${reasons.join(" and ")}${country ? ` for ${country}` : ""}); ${range}`;
}
function realDataWarning(value, country) {
  const kind = looksLikeRealData(value);
  return kind === "phone" ? phoneWarning(value, country) : kind && `looks like a real ${kind}`;
}

// packages/expect/src/region.ts
var REGION_NAME = /^[a-z][a-z0-9-]{0,23}$/;
var REGION_NAME_HINT = "lowercase letters, digits and hyphens, 1 to 24 characters, starting with a letter";
var MAX_LOCALE = 35;
function canonicalLocale(value) {
  if (typeof value !== "string" || value === "" || value.length > MAX_LOCALE || !/^[A-Za-z0-9-]+$/.test(value)) return void 0;
  try {
    const [canonical] = Intl.getCanonicalLocales(value);
    return canonical;
  } catch {
    return void 0;
  }
}
function canonicalTimezone(value) {
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(value) || value.length > 64) return void 0;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return void 0;
  }
}
function isMap2(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function parseRegionSpec(raw, fail) {
  if (!isMap2(raw)) {
    fail("must be a mapping with locale and timezone");
    return void 0;
  }
  let ok = true;
  for (const key of Object.keys(raw)) {
    if (key === "locale" || key === "timezone") continue;
    ok = false;
    fail("unknown key, expected locale and timezone", key);
  }
  const locale = canonicalLocale(raw.locale);
  const timezone = canonicalTimezone(raw.timezone);
  if (locale === void 0) {
    ok = false;
    fail("must be a locale such as de-DE", "locale");
  }
  if (timezone === void 0) {
    ok = false;
    fail("must be an IANA time zone such as Europe/Berlin", "timezone");
  }
  return ok ? { locale, timezone } : void 0;
}
function resolveRegion(choice, presets) {
  if (choice === void 0) return { ok: true };
  if (!REGION_NAME.test(choice)) return { ok: false, message: `--region is not a region name: use ${REGION_NAME_HINT}.` };
  const preset = presets && Object.hasOwn(presets, choice) ? presets[choice] : void 0;
  if (preset === void 0) {
    const names = Object.keys(presets ?? {});
    return { ok: false, message: `--region is not defined. ${names.length ? `The project config defines ${names.join(", ")}.` : "The project config has no regions key."}` };
  }
  return { ok: true, region: { name: choice, locale: preset.locale, timezone: preset.timezone } };
}

// packages/expect/src/consent-matrix.ts
var CONSENT_STATES = ["accept", "reject", "none", "withdraw"];
function isConsentState(value) {
  return CONSENT_STATES.includes(value);
}
function ownConsentState(scenario) {
  const first = scenario.steps.find((s) => s.kind === "consent");
  return first?.kind === "consent" ? first.value : void 0;
}
function ruleCount(scenario) {
  return scenario.expect.must.length + scenario.expect.mustNot.length;
}
function withConsent(scenario, state) {
  const at = scenario.steps.findIndex((s) => s.kind === "consent");
  const expect = state === ownConsentState(scenario) ? { must: [...scenario.expect.must], mustNot: [...scenario.expect.mustNot] } : { must: [], mustNot: [] };
  if (at < 0) return { ...scenario, steps: [...scenario.steps], expect };
  const first = scenario.steps[at];
  const withdrawWith = scenario.options.withdrawWith;
  const inserted = state === "withdraw" && withdrawWith !== void 0 ? [
    { kind: "consent", value: "accept", label: first.label, line: first.line },
    { kind: "wait", value: scenario.options.withdrawWait ?? 1e3, label: "", line: first.line },
    { kind: "click", value: withdrawWith, label: "", line: first.line },
    { kind: "consent", value: "withdraw", label: "", line: first.line }
  ] : [{ kind: "consent", value: state, label: first.label, line: first.line }];
  const shift = inserted.length - 1;
  const moved = [...scenario.steps.slice(0, at), ...inserted, ...scenario.steps.slice(at + 1)].map((step, i) => {
    const was = i < at ? i : i - shift;
    const inserting = i >= at && i < at + inserted.length;
    const renamed = step.label === "" || !inserting && step.label === `${step.kind}-${was + 1}`;
    return { step, renamed };
  });
  const taken = new Set(moved.filter((m) => !m.renamed).map((m) => m.step.label));
  const steps = moved.map(({ step, renamed }, i) => {
    if (!renamed) return step;
    let label = `${step.kind}-${i + 1}`;
    for (let n = 2; taken.has(label); n++) label = `${step.kind}-${i + 1}-${n}`;
    taken.add(label);
    return { ...step, label };
  });
  return { ...scenario, steps, expect };
}

// packages/expect/src/consent-mode-setup.ts
var CONSENT_MODE_URL = "https://developers.google.com/tag-platform/security/guides/consent";
var GOOGLE_VENDORS = /* @__PURE__ */ new Set(["ga4", "google-ads"]);
var TAG_ID = /^[A-Za-z]{1,3}-[A-Za-z0-9]{4,20}$/;
var MAX_LISTED = 5;
var MAX_LETTER_SETS = 3;
function tagId(hit) {
  const conversionId = hit.params.conversionId;
  const tid = hit.vendor === "ga4" ? hit.params.tid : conversionId && /^\d+$/.test(conversionId) ? `AW-${conversionId}` : void 0;
  return tid && TAG_ID.test(tid) ? tid : `${hit.vendor === "ga4" ? "GA4" : "Google Ads"} (no tag ID)`;
}
function list(names) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
function lettersNote(sets) {
  const shown2 = [...sets].slice(0, MAX_LISTED).map(([tid, letters]) => `${tid} ${[...letters].slice(0, MAX_LETTER_SETS).join(", ")}`).join("; ");
  return sets.size > MAX_LISTED ? `${shown2}; and ${sets.size - MAX_LISTED} more` : shown2;
}
function consentModeSetup(hits, dataLayer) {
  const google = hits.filter((h) => GOOGLE_VENDORS.has(h.vendor));
  if (google.length === 0) return { pass: true, evidence: [], message: "Expected Consent Mode signals to be set on Google hits, found no Google hits." };
  const unset = /* @__PURE__ */ new Map();
  const v1Only = /* @__PURE__ */ new Set();
  const letterSets = /* @__PURE__ */ new Map();
  const evidence = [];
  let noGcd = 0;
  let showsDefault = false;
  for (const hit of google) {
    const signals = gcdSignals(hit.consent.raw.gcd);
    if (!signals) {
      noGcd++;
      continue;
    }
    const tid = tagId(hit);
    const set = letterSets.get(tid) ?? /* @__PURE__ */ new Set();
    set.add(gcdLetters(hit.consent.raw.gcd).join(""));
    letterSets.set(tid, set);
    const hasDefault = GCD_SIGNALS.some((n) => {
      const s = signals[n];
      return !s.notSet && s.default !== "unknown";
    });
    if (hasDefault) showsDefault = true;
    const missing = GCD_SIGNALS.filter((n) => signals[n].notSet);
    if (missing.length === 0) continue;
    evidence.push(hit.id);
    const names = unset.get(tid) ?? /* @__PURE__ */ new Set();
    for (const n of missing) names.add(n);
    unset.set(tid, names);
    const v1Default = [signals.ad_storage, signals.analytics_storage].every((s) => !s.notSet && s.default !== "unknown");
    if (v1Default && signals.ad_user_data.notSet && signals.ad_personalization.notSet) v1Only.add(tid);
  }
  if (noGcd === google.length) {
    return { pass: true, evidence: [], message: "Expected Consent Mode signals to be set on Google hits, but no Google hit carried a readable gcd, so the setup was not judged." };
  }
  const missingNote = noGcd > 0 ? ` ${noGcd} Google hit${noGcd === 1 ? "" : "s"} carried no readable gcd, so the setup was not judged for ${noGcd === 1 ? "it" : "them"}.` : "";
  if (unset.size > 0) {
    const groups = [...unset].map(([tid, names]) => {
      const ordered = GCD_SIGNALS.filter((n) => names.has(n));
      const note = v1Only.has(tid) ? " (a default for ad_storage and analytics_storage only, without the two v2 signals)" : "";
      const unsetFirst = [...letterSets.get(tid) ?? []].sort((a, b) => Number(b.includes("l")) - Number(a.includes("l")));
      const letters = unsetFirst.slice(0, MAX_LETTER_SETS).join(", ");
      return `Google tag ${tid} never set ${list(ordered)}${note} (gcd letters: ${letters})`;
    });
    const shown2 = groups.slice(0, MAX_LISTED).join("; ");
    const more = groups.length > MAX_LISTED ? `; and ${groups.length - MAX_LISTED} more` : "";
    return {
      pass: false,
      evidence,
      message: `${evidence.length} Google hit${evidence.length === 1 ? "" : "s"} show a Consent Mode signal that was never set: ${shown2}${more}.${missingNote} See ${CONSENT_MODE_URL}`
    };
  }
  const pushed = dataLayer.some((e) => consentCommandOf(e.args)?.command === "default");
  if (showsDefault && !pushed) {
    return { pass: true, evidence: [], message: `Consent Mode signals are set on every Google hit${noGcd > 0 ? " that carried a readable gcd" : ""}; default set outside the dataLayer (template API, TCF or other) (gcd letters: ${lettersNote(letterSets)}).${missingNote}` };
  }
  return { pass: true, evidence: [], message: `Expected Consent Mode signals to be set on Google hits, found every signal set (gcd letters: ${lettersNote(letterSets)}).${missingNote}` };
}

// packages/expect/src/frame-consent.ts
var DEFAULT_LAYER = "dataLayer";
function layerOf(event) {
  return event.layer ?? DEFAULT_LAYER;
}
function inFrameLayer(event, frameN, layer) {
  return event.frame?.n === frameN && layerOf(event) === layer;
}
function frameConsent(events, frameN, layer = DEFAULT_LAYER) {
  const own = events.filter((e) => inFrameLayer(e, frameN, layer));
  const changes = consentModeChanges(own.map((e) => ({ t: e.t, id: e.id, args: e.args })), Infinity, { objectForm: true });
  const commandTimes = own.filter((e) => consentCommandOf(e.args) !== void 0).map((e) => e.t);
  return {
    changes,
    commandTimes,
    stateAt(t, inclusive = true) {
      let state = unknownConsent;
      const setBy = {};
      for (const change of changes) {
        if (inclusive ? change.t > t : change.t >= t) break;
        state = change.state;
        for (const field of Object.keys(change.signals)) {
          if (change.id !== void 0) setBy[field] = { command: change.command, id: change.id };
        }
      }
      return { state, setBy };
    }
  };
}

// packages/expect/src/consent-mode-order.ts
var FIELD_OF = signalToField;
var LATE_UPDATE = "the consent update came more than 2 s after the banner action, so the update gap was not judged";
var LATE_STATE = "the consent update came more than 2 s after the banner action and left a state that differs from the decision, so the update gap and the state after the decision were not judged";
var NO_UPDATE = "the consent update was not in the dataLayer, so the update gap and the state after the decision were not judged";
function list2(names) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
function argsList(args) {
  return typeof args[0] === "string" ? args : argumentsListOf(args);
}
function frameKind2(event) {
  return event.frame === void 0 ? "frame of unknown kind" : event.frame.main ? "main frame" : "sub frame";
}
function isGtmJs(event) {
  const [item] = event.args;
  return event.event === "gtm.js" || typeof item === "object" && item !== null && item.event === "gtm.js";
}
function valueOf(raw) {
  return raw === "granted" || raw === "denied" ? raw : void 0;
}
function resolveDefault(option) {
  if (option === void 0) return {};
  if (typeof option === "string") return Object.fromEntries(CONSENT_SIGNALS.map((s) => [s, option]));
  return { ...option };
}
function namesOf(signals) {
  const set = new Set(signals);
  return CONSENT_SIGNALS.filter((s) => set.has(s));
}
function hasNotJudgedNote(result) {
  return result.pass && !!result.message && /^builtin: [A-Za-z]+$/.test(result.expectation) && /\bnot judged\b/.test(result.message);
}
function consentModeOrder({ dataLayer, hits, epochs, epochAt, expected }) {
  const pushes = [...dataLayer].sort((a, b) => a.t - b.t);
  const commandOf3 = (e) => consentCommandOf(e.args);
  const defaultPushed = pushes.some((e) => commandOf3(e)?.command === "default");
  if (!defaultPushed && !expected) return void 0;
  const findings = [];
  const notes = /* @__PURE__ */ new Set();
  const google = hits.filter((h) => GOOGLE_VENDORS.has(h.vendor));
  const queues = /* @__PURE__ */ new Map();
  for (const e of pushes) {
    const key = `${e.frame?.n ?? -1}\0${layerOf(e)}`;
    queues.set(key, [...queues.get(key) ?? [], e]);
  }
  let judged = 0;
  for (const queue of queues.values()) {
    const first = queue.findIndex((e) => commandOf3(e)?.command === "default");
    if (first < 0) continue;
    const where2 = `${frameKind2(queue[first])} ${layerOf(queue[first])}`;
    const config = queue.findIndex((e) => argsList(e.args)?.[0] === "config");
    if (config < 0) {
      notes.add(`order was not judged in the ${where2}: ${queue.slice(0, first).some(isGtmJs) ? "gtm.js came before the default and no config command was pushed" : "no config command was pushed"}`);
    } else if (config < first) {
      judged++;
      findings.push({
        text: `In the ${where2} the consent default was pushed after the first config command. Google reads the setup in the order of the queue, so a config before the default can send a hit with no default.`,
        evidence: [queue[config].id, queue[first].id]
      });
    } else judged++;
  }
  const main2 = pushes.filter((e) => e.frame?.main === true);
  const mainUpdates = main2.filter((e) => commandOf3(e)?.command === "update");
  const decided = epochs.filter((e) => e.label !== "undecided").sort((a, b) => a.startT - b.startT);
  const firstDecisionT = Math.min(decided[0]?.startT ?? Infinity, mainUpdates[0]?.t ?? Infinity);
  const mainDefaults = main2.filter((e) => commandOf3(e)?.command === "default" && e.t <= firstDecisionT);
  const pushedRegions = /* @__PURE__ */ new Set();
  const globalDefaults = [];
  for (const e of mainDefaults) {
    const signals = commandOf3(e).signals;
    if (typeof signals !== "object" || signals === null) continue;
    const region = signals.region;
    if (region !== void 0) {
      for (const code of Array.isArray(region) ? region : [region]) if (typeof code === "string") pushedRegions.add(code);
      continue;
    }
    const values = {};
    for (const s of CONSENT_SIGNALS) {
      const value = valueOf(signals[s]);
      if (!value) continue;
      values[s] = value;
    }
    globalDefaults.push({ id: e.id, values });
  }
  const expectedDefault = resolveDefault(expected?.default);
  const firstDefault = mainDefaults[0];
  const pushedState = firstDefault?.frame && frameConsent(dataLayer, firstDefault.frame.n, layerOf(firstDefault)).changes.filter((c) => c.command === "default" && c.t <= firstDecisionT).at(-1)?.state;
  const defaultOf = (s) => expectedDefault[s] ?? (pushedState ? valueOf(pushedState[FIELD_OF[s]]) : void 0);
  const defaultDeniesAll = CONSENT_SIGNALS.every((s) => defaultOf(s) === "denied");
  const grants = (e) => CONSENT_SIGNALS.some((s) => e.state[FIELD_OF[s]] === "granted");
  const lateEpochs = /* @__PURE__ */ new Map();
  for (const epoch of decided) {
    if (mainUpdates.length === 0) {
      if (grants(epoch)) notes.add(NO_UPDATE);
      continue;
    }
    const update = mainUpdates.find((u) => u.t >= epoch.startT && (epoch.endT === null || u.t < epoch.endT));
    const next = update || epoch.endT === null ? void 0 : epochs.filter((e) => e.startT >= epoch.endT).sort((a, b) => a.startT - b.startT)[0];
    const lateUpdate = next?.source === "consentMode" && next.decisionT === void 0 ? mainUpdates.find((u) => u.t === next.startT) : void 0;
    const closing = update ?? lateUpdate;
    if (!closing) continue;
    const late = /* @__PURE__ */ new Map();
    for (const hit of google) {
      if (hit.t < Math.min(epoch.decisionT ?? epoch.startT, epoch.startT) || hit.t >= closing.t) continue;
      const denied = CONSENT_SIGNALS.filter((s) => epoch.state[FIELD_OF[s]] === "granted" && hit.consent[FIELD_OF[s]] === "denied");
      if (denied.length > 0) late.set(hit, denied);
    }
    if (!update) {
      lateEpochs.set(epoch, next);
      if (late.size > 0) notes.add(LATE_UPDATE);
      continue;
    }
    if (late.size === 0) continue;
    const signals = namesOf([...late.values()].flat());
    findings.push({
      text: `${late.size} Google hit${late.size === 1 ? " was" : "s were"} sent after the decision and before the update push of the main frame, and ${late.size === 1 ? "says" : "say"} ${list2(signals)} denied where the decision grants ${signals.length === 1 ? "it" : "them"}.`,
      evidence: [...[...late.keys()].map((h) => h.id), update.id]
    });
  }
  if (expected) {
    const mismatches = globalDefaults.flatMap((d) => {
      const wrong = CONSENT_SIGNALS.filter((s) => expectedDefault[s] !== void 0 && d.values[s] !== void 0 && d.values[s] !== expectedDefault[s]);
      return wrong.length > 0 ? [{ id: d.id, wrong, values: d.values }] : [];
    });
    if (mismatches.length > 0) {
      const described = CONSENT_SIGNALS.flatMap((s) => {
        const first = mismatches.find((m) => m.wrong.includes(s));
        return first ? [`${s} is ${first.values[s]}, expected ${expectedDefault[s]}`] : [];
      });
      findings.push({
        text: `The main frame default does not match the setup the scenario states: ${list2(described)}.`,
        evidence: mismatches.map((m) => m.id)
      });
    }
    if (expected.region && mainDefaults.length > 0) {
      const missing = expected.region.filter((code) => !pushedRegions.has(code));
      if (missing.length > 0) {
        findings.push({
          text: `The scenario expects a regional default for ${list2(missing)}, and the main frame pushed none for ${missing.length === 1 ? "it" : "them"}. The test machine has no region, so the check reads the push only.`,
          evidence: mainDefaults.map((e) => e.id)
        });
      }
    }
    if (expected.mode) {
      const undecided = epochs.find((e) => e.label === "undecided");
      if (!undecided || undecided.endT === null) {
        notes.add(`the decision was not seen, possibly made outside the dataLayer, so mode ${expected.mode} was not judged`);
      } else {
        const early = google.filter((h) => epochAt(h.t)?.label === "undecided");
        if (expected.mode === "basic" && early.length > 0) {
          findings.push({
            text: `Mode basic expects no Google hit before the decision, and ${early.length} Google hit${early.length === 1 ? " was" : "s were"} sent before it.`,
            evidence: early.map((h) => h.id)
          });
        }
        if (expected.mode === "advanced") {
          const grantedOver = /* @__PURE__ */ new Map();
          for (const hit of early) {
            const over = CONSENT_SIGNALS.filter((s) => (defaultOf(s) ?? valueOf(undecided.state[FIELD_OF[s]])) === "denied" && hit.consent[FIELD_OF[s]] === "granted");
            if (over.length > 0) grantedOver.set(hit, over);
          }
          if (grantedOver.size > 0) {
            const signals = namesOf([...grantedOver.values()].flat());
            findings.push({
              text: `Mode advanced expects the hits before the decision to show the default, and ${grantedOver.size} Google hit${grantedOver.size === 1 ? "" : "s"} grant${grantedOver.size === 1 ? "s" : ""} ${list2(signals)} where the default denies ${signals.length === 1 ? "it" : "them"}.`,
              evidence: [...grantedOver.keys()].map((h) => h.id)
            });
          }
        }
      }
    }
    const accepted = new Set(expected.accept ?? CONSENT_SIGNALS);
    const updateFrame = mainUpdates[0]?.frame;
    const replay = updateFrame && frameConsent(dataLayer, updateFrame.n, layerOf(mainUpdates[0]));
    decided.forEach((epoch, i) => {
      const outcome = epoch.label === "withdrawn" ? epoch.outcome : epoch.label;
      if (outcome !== "granted" && outcome !== "denied") return;
      const update = mainUpdates.find((u) => u.t >= epoch.startT && (epoch.endT === null || u.t < epoch.endT));
      if (!update || !replay) {
        const noUpdateNeeded = outcome === "denied" && i === 0 && defaultDeniesAll;
        if (noUpdateNeeded) notes.add("no update was needed: the default denies all four");
        if (!lateEpochs.has(epoch)) {
          if (!noUpdateNeeded) notes.add(NO_UPDATE);
        } else {
          const n = lateEpochs.get(epoch);
          const nextOutcome = n?.label === "withdrawn" ? n.outcome : n?.label;
          if (nextOutcome !== outcome) {
            notes.delete(LATE_UPDATE);
            notes.add(LATE_STATE);
          }
        }
        return;
      }
      const { state, setBy } = replay.stateAt(epoch.endT ?? Infinity, false);
      const wrong = CONSENT_SIGNALS.filter((s) => {
        const actual = valueOf(state[FIELD_OF[s]]);
        const want = outcome === "denied" ? "denied" : accepted.has(s) ? "granted" : defaultOf(s);
        return actual !== void 0 && want !== void 0 && actual !== want;
      });
      if (wrong.length === 0) return;
      const what = outcome === "denied" ? "reject" : "accept";
      findings.push({
        text: `After the ${what} the main frame state is not what the scenario states: ${list2(wrong.map((s) => `${s} is ${state[FIELD_OF[s]]}`))}. ${what === "accept" ? "An" : "A"} ${what} should ${outcome === "denied" ? "deny all four signals" : `grant ${list2(namesOf(accepted))} and keep the others as the default`}.`,
        evidence: [update.id, ...new Set(wrong.map((s) => setBy[FIELD_OF[s]]?.id).filter((id) => id !== void 0))]
      });
    });
    const showsDefault = google.some((h) => {
      const signals = gcdSignals(h.consent.raw.gcd);
      return signals !== void 0 && GCD_SIGNALS.some((n) => !signals[n].notSet && signals[n].default !== "unknown");
    });
    if (!defaultPushed && showsDefault) notes.add("the default was set outside the dataLayer (template API, TCF or other), so the order was not judged");
    const compared = globalDefaults.some((d) => CONSENT_SIGNALS.some((s) => expectedDefault[s] !== void 0 && d.values[s] !== void 0));
    const stated = [
      expected.default !== void 0 && !compared ? "default" : "",
      expected.region && mainDefaults.length === 0 ? "region" : ""
    ].filter(Boolean);
    if (stated.length > 0 && !showsDefault) notes.add(`${mainDefaults.length === 0 ? "no main-frame default" : "no main-frame global default that sets a stated signal"} was in the dataLayer before the first decision, so the stated ${stated.join(" and ")} ${stated.length === 1 ? "was" : "were"} not judged`);
    if (expected.default !== void 0 && compared && !showsDefault) {
      const unset = CONSENT_SIGNALS.filter((s) => expectedDefault[s] !== void 0 && !globalDefaults.some((d) => d.values[s] !== void 0));
      if (unset.length > 0) notes.add(`no main-frame global default before the first decision set ${list2(unset)}, so the stated default for ${unset.length === 1 ? "it" : "them"} was not judged`);
    }
  }
  const evidence = [...new Set(findings.flatMap((f) => f.evidence))];
  if (findings.length > 0) {
    const also = notes.size > 0 ? ` Also: ${[...notes].join("; ")}.` : "";
    return { pass: false, evidence, message: `${findings.map((f) => f.text).join(" ")}${also} See ${CONSENT_MODE_URL}` };
  }
  if (notes.size > 0) return { pass: true, evidence: [], message: [...notes].join("; ") };
  return {
    pass: true,
    evidence: [],
    message: expected ? "Expected Consent Mode to be set up as the scenario states, and in order, found it so." : `Expected the consent default before the first config command in each queue, found it so (${judged} queue${judged === 1 ? "" : "s"}).`
  };
}

// packages/expect/src/document.ts
var aborted = (r) => r.outcome === "failed" && r.failure === "net::ERR_ABORTED";
var isDocument = (r) => r.resourceType === "document" && !aborted(r);
function navigationTimes(ctx, frame) {
  const sameFrame2 = (r) => {
    if (!(frame && r.frame)) return r.frame?.main !== false;
    if (r.frame.n === frame.n) return true;
    return !frame.main && r.frame.main && frame.page !== void 0 && r.frame.page === frame.page;
  };
  return [...ctx.visits.map((v) => v.t), ...[...ctx.requests.values()].filter((r) => isDocument(r) && sameFrame2(r)).map((r) => r.t)];
}
function pageLoadTimes(ctx, frame) {
  const mains = [...ctx.requests.values()].filter((r) => isDocument(r) && r.frame?.main !== false).sort((a, b) => a.t - b.t);
  const samePage = (page2) => frame?.page === void 0 || page2 === void 0 || page2 === frame.page;
  const visits = ctx.visits.filter((v) => samePage(mains.find((r) => r.stepId === v.stepId)?.frame?.page)).map((v) => v.t);
  return [...visits, ...mains.filter((r) => samePage(r.frame?.page)).map((r) => r.t)];
}

// packages/expect/src/consent-state-mismatch.ts
var STABLE_MS = 2e3;
var TAG_ID2 = /^[A-Za-z]{1,3}-[A-Za-z0-9]{4,20}$/;
var MAX_LISTED2 = 5;
var SKIPS = {
  noFrame: "for no frame",
  ambiguous: "as ambiguous, since the layers of the frame disagree",
  unstable: "for an unstable window",
  defaultOnly: "as a default-only denial",
  newDocument: "as in a new document"
};
function list3(names) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
function tagId2(hit) {
  const conversionId = hit.params.conversionId;
  const tid = hit.vendor === "ga4" ? hit.params.tid : conversionId && /^\d+$/.test(conversionId) ? `AW-${conversionId}` : void 0;
  return tid && TAG_ID2.test(tid) ? tid : "(no tag ID)";
}
function consentStateMismatch({ dataLayer, hits, requests, visits }) {
  const frames = /* @__PURE__ */ new Map();
  const framesOf = (n) => {
    let found = frames.get(n);
    if (!found) {
      const own = dataLayer.filter((e) => e.frame?.n === n);
      const layers = [...new Set(own.map(layerOf))].map((layer) => ({ layer, consent: frameConsent(dataLayer, n, layer) })).filter((l) => l.consent.commandTimes.length > 0);
      found = { layers, events: new Map(own.map((e) => [e.id, e])), commandTimes: layers.flatMap((l) => l.consent.commandTimes) };
      frames.set(n, found);
    }
    return found;
  };
  const skipped = { noFrame: 0, ambiguous: 0, unstable: 0, defaultOnly: 0, newDocument: 0 };
  const reported = /* @__PURE__ */ new Map();
  const evidence = [];
  const loadsByPage = /* @__PURE__ */ new Map();
  let considered = 0;
  for (const hit of hits) {
    if (!GOOGLE_VENDORS.has(hit.vendor)) continue;
    const granted = CONSENT_SIGNALS.filter((s) => hit.consent[signalToField[s]] === "granted");
    if (CONSENT_SIGNALS.every((s) => hit.consent[signalToField[s]] === "unknown")) continue;
    const request = requests.get(hit.requestId);
    if (!request) continue;
    const frame = request.frame;
    if (!frame) {
      skipped.noFrame++;
      continue;
    }
    const layers = framesOf(frame.n);
    if (layers.layers.length === 0) continue;
    considered++;
    const states = layers.layers.map((l) => l.consent.stateAt(hit.t));
    const valuesOf = (s) => states.map((st) => st.state[signalToField[s]]);
    if (granted.some((s) => valuesOf(s).includes("granted") && valuesOf(s).includes("denied"))) {
      skipped.ambiguous++;
      continue;
    }
    const denied = granted.filter((s) => valuesOf(s).includes("denied"));
    if (denied.length === 0) continue;
    const pushes = /* @__PURE__ */ new Map();
    for (const s of denied) {
      for (const st of states) {
        const by = st.state[signalToField[s]] === "denied" ? st.setBy[signalToField[s]] : void 0;
        if (by?.command === "update") pushes.set(s, by.id);
      }
    }
    if (pushes.size === 0) {
      skipped.defaultOnly++;
      continue;
    }
    if (layers.commandTimes.some((t) => Math.abs(t - hit.t) <= STABLE_MS)) {
      skipped.unstable++;
      continue;
    }
    let loads = loadsByPage.get(frame.page);
    if (!loads) {
      loads = pageLoadTimes({ requests, visits }, frame);
      loadsByPage.set(frame.page, loads);
    }
    const live = [...pushes].filter(([, id]) => {
      const at = layers.events.get(id)?.t ?? -Infinity;
      return !loads.some((t) => t > at && t <= hit.t);
    });
    if (live.length === 0) {
      skipped.newDocument++;
      continue;
    }
    const key = `${frame.main}\0${hit.vendor}\0${tagId2(hit)}`;
    const entry = reported.get(key) ?? { frame: frame.main ? "main frame" : "sub frame", vendor: hit.vendor, tag: tagId2(hit), hits: /* @__PURE__ */ new Set(), signals: /* @__PURE__ */ new Set() };
    entry.hits.add(hit.id);
    for (const [s] of live) entry.signals.add(s);
    reported.set(key, entry);
    evidence.push(hit.id, ...live.map(([, id]) => id));
  }
  if (considered === 0) return void 0;
  const skipNote = Object.keys(SKIPS).filter((k) => skipped[k] > 0).map((k) => `${skipped[k]} hit${skipped[k] === 1 ? "" : "s"} skipped ${SKIPS[k]}`).join("; ");
  const note = skipNote ? ` ${skipNote[0].toUpperCase()}${skipNote.slice(1)}.` : "";
  if (reported.size === 0) {
    return { pass: true, evidence: [], message: `Expected no Google hit to say granted for a signal that the dataLayer of its frame denied by a consent update, found none.${note}` };
  }
  const lines = [...reported.values()].map((e) => {
    const signals = CONSENT_SIGNALS.filter((s) => e.signals.has(s));
    return `${e.hits.size} ${e.vendor} hit${e.hits.size === 1 ? "" : "s"} for ${e.tag} in the ${e.frame} said granted for ${list3(signals)}`;
  });
  const shown2 = lines.slice(0, MAX_LISTED2).join("; ");
  const more = lines.length > MAX_LISTED2 ? `; and ${lines.length - MAX_LISTED2} more` : "";
  return {
    pass: false,
    evidence: [...new Set(evidence)],
    message: `Expected a Google hit not to say granted for a signal that the dataLayer of its frame denied by a consent update: ${shown2}${more}. The hit and the dataLayer disagree. Either the page changed consent without a push, or the tag read an old state. See ${CONSENT_MODE_URL}.${note}`
  };
}

// packages/expect/src/identifier-route.ts
var MAX_LINES = 5;
var NOT_SEARCHED = "headers, including Referer and Cookie, not searched";
function stateForbids(state) {
  const known = consentFields.map((f) => state[f]).filter((v) => v !== "unknown");
  if (known.length === 0 || known.every((v) => v === "denied")) return true;
  return state.analytics === "denied" || state.adUserData === "denied";
}
function epochForbids(epoch) {
  if (!epoch) return true;
  if (epoch.label === "granted") return false;
  if (epoch.label === "mixed") return stateForbids(epoch.state);
  return true;
}
function hitForbids(hit, epochs, grace) {
  const own = GOOGLE_VENDORS.has(hit.vendor) && consentFields.some((f) => hit.consent[f] !== "unknown");
  return own ? stateForbids(effectiveConsentAt(hit, epochs, grace)) : epochForbids(epochForHit(epochs, hit.t, grace));
}
function judgeServerCall(hits, hitsById, epochs, grace) {
  const linked = hits.flatMap((h) => {
    const browser = h.via ? hitsById.get(h.via.hitId) : void 0;
    return h.via && browser ? [{ confidence: h.via.confidence, browser }] : [];
  });
  const exact = linked.filter((l) => l.confidence === "exact");
  if (exact.some((l) => hitForbids(l.browser, epochs, grace))) return { level: "fail" };
  if (hits.length > 0 && exact.length === hits.length) return { level: "ok" };
  if (hits.length > 0 && linked.length === hits.length) return { level: "warn", note: "serverSendProbableLink" };
  return { level: "warn", note: "serverSendUnlinked" };
}
function judge(route, request, hits, hitsById, epochs, grace) {
  const pageOnly = route.kind === "pageUrl";
  const failLevel = pageOnly ? "warn" : "fail";
  if (request?.captured === "serverContainer") {
    const at = epochForHit(epochs, request.t, grace);
    const upTo = at ? epochs.slice(0, epochs.indexOf(at) + 1) : [];
    if (upTo.every(epochForbids)) return { level: failLevel };
    const verdict = judgeServerCall(hits, hitsById, epochs, grace);
    return verdict.level === "fail" ? { level: failLevel } : verdict;
  }
  const forbidden = hits.length > 0 ? hits.some((h) => hitForbids(h, epochs, grace)) : epochForbids(request ? epochForHit(epochs, request.t, grace) : void 0);
  return { level: forbidden ? failLevel : "ok" };
}
function routeLine(route, level, note) {
  const from = route.source.source === "identity" ? `identity ${route.source.name}` : `url param ${route.source.name}`;
  const base2 = `${from} -> request to ${route.sink.host}, param ${route.sink.field}, ${route.sink.transform}`;
  if (note === "serverSendUnlinked") return `${base2} (server container call, consent was granted before it)`;
  if (note === "serverSendProbableLink") return `${base2} (server container call, probable link)`;
  return route.kind === "pageUrl" && level === "warn" ? `${base2} (page URL only)` : base2;
}
var count = (text2, re) => Number(re.exec(text2)?.[1] ?? 0);
function searchedText(search) {
  const requests = /Searched (\d+) requests?/.exec(search.detail)?.[1];
  const reasons = [
    [count(search.detail, /compressed or binary body (\d+)/), "compressed or binary body"],
    [count(search.detail, /body cut at 64 KiB (\d+)/), "body cut at 64 KiB"],
    [count(search.detail, /net-log request with no body (\d+)/), "net-log request with no body"]
  ];
  const parts = reasons.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`);
  const skipped = `skipped ${search.recordIds.length}${parts.length > 0 ? ` (${parts.join(", ")})` : ""}`;
  const forms = /\bas (plain text.+?)\. Searched:/.exec(search.detail)?.[1];
  if (requests === void 0 || forms === void 0) return `${search.detail} ${NOT_SEARCHED}; ${skipped}.`;
  return `searched forms (${forms}) in the URL, body and decoded fields of ${requests} request${requests === "1" ? "" : "s"}; ${NOT_SEARCHED}; ${skipped}.`;
}
function identifierRoute(records, graceMs, override, allow = []) {
  const search = records.find((r) => r.type === "flag" && r.kind === "canarySearch");
  if (!search) return void 0;
  const epochs = records.filter((r) => r.type === "consentEpoch").sort((a, b) => a.startT - b.startT);
  const requests = new Map(records.filter((r) => r.type === "request").map((r) => [r.id, r]));
  const hitsByRequest = /* @__PURE__ */ new Map();
  const hitsById = /* @__PURE__ */ new Map();
  for (const r of records) if (r.type === "hit") hitsById.set(r.id, r);
  for (const r of records) if (r.type === "hit") hitsByRequest.set(r.requestId, [...hitsByRequest.get(r.requestId) ?? [], r]);
  const routes2 = records.filter((r) => r.type === "flag" && r.kind === "identifierRoute" && r.route !== void 0);
  const findings = [];
  const allowedByHost = /* @__PURE__ */ new Map();
  let judged = 0;
  for (const { route } of routes2) {
    if (allow.length > 0 && hostMatches(route.sink.host, allow)) {
      allowedByHost.set(route.sink.host, (allowedByHost.get(route.sink.host) ?? 0) + 1);
      continue;
    }
    judged++;
    const requestId = route.sink.requestId;
    const { level, note: note2 } = judge(route, requests.get(requestId), hitsByRequest.get(requestId) ?? [], hitsById, epochs, graceMs);
    if (level !== "ok") findings.push({ line: routeLine(route, level, note2), level, requestId, note: note2 });
  }
  const allowedText = allowedByHost.size === 0 ? "" : ` (allowed by identifierRouteAllow: ${[...allowedByHost].map(([host, n]) => `${n} route${n === 1 ? "" : "s"} to ${host}`).join(", ")})`;
  const sorted = [...findings.filter((f) => f.level === "fail"), ...findings.filter((f) => f.level === "warn")];
  if (sorted.length === 0) {
    const allowed = judged;
    const head = allowed > 0 ? `No planted value reached a sink while consent forbade it (${allowed} route${allowed === 1 ? "" : "s"} allowed by consent); ` : allowedByHost.size > 0 ? "No planted value reached a judged sink; " : "No planted value found in the ";
    return { pass: true, evidence: [], message: `${head}${searchedText(search)}${allowedText}`, severity: override ?? "fail" };
  }
  const failing = sorted.some((f) => f.level === "fail");
  const shown2 = sorted.slice(0, MAX_LINES).map((f) => f.line).join("; ");
  const more = sorted.length > MAX_LINES ? `; and ${sorted.length - MAX_LINES} more` : "";
  const note = failing ? void 0 : sorted.find((f) => f.note === "serverSendUnlinked")?.note ?? sorted.find((f) => f.note)?.note;
  return {
    pass: false,
    evidence: [...new Set(sorted.map((f) => f.requestId))],
    message: `Expected no planted value to reach a sink while consent forbids it, found ${sorted.length}: ${shown2}${more}. Headers, including Referer and Cookie, were not searched.${allowedText}`,
    severity: failing ? override ?? "fail" : "warn",
    ...note && { note }
  };
}

// packages/expect/src/early-identity-push.ts
var MAX_DEPTH3 = 8;
var MAX_LISTED3 = 5;
var MIN_BARE_LOCAL = 6;
var AT_MARKERS = ["@", "_at_", "%40", "(at)"];
var SEP = "[^a-z0-9]*";
var loose = (part) => part.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(SEP);
var holdsLocalPart = (key, identity) => {
  const [local = "", domain = ""] = identity.email.toLowerCase().split("@");
  const looseLocal = loose(local);
  if (looseLocal === "") return false;
  const k = key.toLowerCase();
  if (local.length >= MIN_BARE_LOCAL && new RegExp(looseLocal).test(k)) return true;
  const [label = "", next = ""] = domain.split(".");
  const atMarkers = AT_MARKERS.map((m) => m.replace(/[()]/g, "\\$&")).join("|");
  const alternatives = [`${SEP}(?:${atMarkers})`];
  if (loose(label) !== "") {
    const nextLabel = loose(next);
    const endsLabel = `(?=$|[^a-z0-9]${nextLabel === "" ? "" : `|${nextLabel}`})`;
    alternatives.push(`${SEP}${loose(label)}${endsLabel}`);
  }
  return new RegExp(`${looseLocal}(?:${alternatives.join("|")})`).test(k);
};
var safeKey2 = (key, identity) => {
  if (guardFieldName(key) !== key || isValueSegment(key)) return OTHER_NAME;
  return holdsLocalPart(key, identity) || ownValueKinds(key, identity, { literal: true }).size > 0 ? OTHER_NAME : key;
};
function ownLeaves(value, path, key, identity, depth, out) {
  if (depth > MAX_DEPTH3) return;
  if (typeof value === "string" || typeof value === "number") {
    const kinds = ownValueKinds(`${key}=${value}`, identity, { literal: true });
    for (const k of ownValueKinds(String(value), identity)) kinds.add(k);
    if (kinds.size === 0) return;
    const name = path || "(value)";
    const found = out.get(name) ?? /* @__PURE__ */ new Set();
    for (const k of kinds) found.add(k);
    out.set(name, found);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) ownLeaves(item, `${path}[]`, key, identity, depth + 1, out);
    return;
  }
  for (const [k, child] of Object.entries(value)) {
    const childPath = path === "" ? safeKey2(k, identity) : `${path}.${safeKey2(k, identity)}`;
    const keyKinds = ownValueKinds(k, identity, { literal: true });
    if (keyKinds.size > 0) {
      const found = out.get(childPath) ?? /* @__PURE__ */ new Set();
      for (const kind of keyKinds) found.add(kind);
      out.set(childPath, found);
    }
    ownLeaves(child, childPath, k, identity, depth + 1, out);
  }
}
var withoutConsent = (epoch) => epoch.label === "mixed" ? epoch.state.adUserData === "denied" || epoch.state.analytics === "denied" : ["undecided", "denied", "withdrawn"].includes(epoch.label);
function earlyIdentityPush(pushes, place, identity) {
  if (!identity) {
    return { pass: true, evidence: [], message: "No identity was given and the run record holds none, so the pushes before consent were not judged." };
  }
  const found = [];
  for (const push of pushes) {
    const epoch = place(push.t);
    if (!epoch || !withoutConsent(epoch)) continue;
    const leaves = /* @__PURE__ */ new Map();
    for (const arg of push.args) ownLeaves(arg, "", "", identity, 0, leaves);
    if (leaves.size > 0) found.push({ id: push.id, leaves });
  }
  if (found.length === 0) return { pass: true, evidence: [], message: "Expected no test identity in dataLayer pushes before consent, found none." };
  const describe = (f) => `${f.id} (${[...f.leaves].map(([path, kinds]) => `${path}: ${[...kinds].join(", ")}`).join("; ")})`;
  const more = found.length > MAX_LISTED3 ? `; and ${found.length - MAX_LISTED3} more` : "";
  return {
    pass: false,
    evidence: found.map((f) => f.id),
    message: `Expected no test identity in dataLayer pushes before consent, found ${found.length}: ${found.slice(0, MAX_LISTED3).map(describe).join("; ")}${more}.`
  };
}

// packages/expect/src/double-send.ts
import { isDeepStrictEqual } from "node:util";

// packages/expect/src/event-map.ts
var EVENT_NAME = /^[A-Za-z0-9_.: -]{1,200}$/;
var PATH_NAME = /^[A-Za-z0-9_.()[\]*-]{1,200}$/;
var ROOT = ".";
var TOP_KEYS2 = /* @__PURE__ */ new Set(["events", "paths"]);
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function objectEntries(text2, from) {
  let i = from;
  const skipSpace = () => {
    while (i < text2.length && /\s/.test(text2[i])) i++;
  };
  const readString = () => {
    const begin = i++;
    while (i < text2.length && text2[i] !== '"') i += text2[i] === "\\" ? 2 : 1;
    i++;
    return JSON.parse(text2.slice(begin, i));
  };
  const skipValue = () => {
    skipSpace();
    const c = text2[i];
    if (c === '"') {
      readString();
    } else if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      i++;
      skipSpace();
      while (text2[i] !== close) {
        if (c === "{") {
          readString();
          skipSpace();
          i++;
        }
        skipValue();
        skipSpace();
        if (text2[i] === ",") i++;
        skipSpace();
      }
      i++;
    } else {
      while (i < text2.length && !/[\s,}\]]/.test(text2[i])) i++;
    }
  };
  const entries = [];
  i++;
  skipSpace();
  while (text2[i] !== "}") {
    const key = readString();
    skipSpace();
    i++;
    skipSpace();
    const start = i;
    skipValue();
    entries.push({ key, start, end: i });
    skipSpace();
    if (text2[i] === ",") i++;
    skipSpace();
  }
  return entries;
}
var valueOf2 = (text2, e) => JSON.parse(text2.slice(e.start, e.end));
function parseEventMap(text2, file) {
  let json;
  try {
    json = JSON.parse(text2);
  } catch {
    throw new Error(`${file}: the event map is not valid JSON.`);
  }
  if (!isRecord(json)) throw new Error(`${file}: the event map must be a JSON object.`);
  const top = objectEntries(text2, text2.indexOf("{"));
  top.forEach((e, i) => {
    if (!TOP_KEYS2.has(e.key)) throw new Error(`${file}: top-level key ${i + 1} is not "events" or "paths".`);
  });
  const map = { events: /* @__PURE__ */ Object.create(null), paths: /* @__PURE__ */ Object.create(null) };
  const events = json.events ?? {};
  if (!isRecord(events)) throw new Error(`${file}: "events" must be an object.`);
  const eventsEntry = !isRecord(json.events) ? void 0 : top.findLast((e) => e.key === "events");
  (eventsEntry === void 0 ? [] : objectEntries(text2, eventsEntry.start)).forEach((e, i) => {
    const to = valueOf2(text2, e);
    if (!EVENT_NAME.test(e.key)) throw new Error(`${file}: "events" key ${i + 1} is not an event name.`);
    if (typeof to !== "string" || !EVENT_NAME.test(to)) throw new Error(`${file}: "events" key ${i + 1} must map to an event name.`);
    map.events[e.key] = to;
  });
  const paths = json.paths ?? {};
  if (!isRecord(paths)) throw new Error(`${file}: "paths" must be an object.`);
  const pathsEntry = !isRecord(json.paths) ? void 0 : top.findLast((e) => e.key === "paths");
  (pathsEntry === void 0 ? [] : objectEntries(text2, pathsEntry.start)).forEach((e, i) => {
    const at = `"paths" key ${i + 1}`;
    const renames = valueOf2(text2, e);
    if (!EVENT_NAME.test(e.key)) throw new Error(`${file}: ${at} is not an event name.`);
    if (!isRecord(renames)) throw new Error(`${file}: ${at} must be an object.`);
    const out = /* @__PURE__ */ Object.create(null);
    const inner = objectEntries(text2, e.start);
    if (inner.some((p) => p.key === ROOT) && inner.length > 1) throw new Error(`${file}: ${at} with the "${ROOT}" source key takes no other key.`);
    inner.forEach((p, j) => {
      const to = valueOf2(text2, p);
      if (!PATH_NAME.test(p.key)) throw new Error(`${file}: ${at}, key ${j + 1} is not a key path.`);
      if (typeof to !== "string" || to !== ROOT && !PATH_NAME.test(to)) throw new Error(`${file}: ${at}, key ${j + 1} must map to a key path.`);
      if (p.key === ROOT && to === ROOT) throw new Error(`${file}: ${at}, key ${j + 1} must name a key path to move the root under.`);
      out[p.key] = to;
    });
    map.paths[e.key] = out;
  });
  return map;
}
function builtInEventName(event) {
  return labelKind(event) === "event" ? ga4EventName(event) : event;
}
function renamePath(path, renames) {
  const bySpecificity = Object.entries(renames).sort(([x], [y]) => y.length - x.length);
  for (const [from, to] of bySpecificity) {
    if (path === from) return to === ROOT ? void 0 : to;
    if (path.startsWith(`${from}.`) || path.startsWith(`${from}[`)) {
      const rest = path.slice(from.length);
      return to === ROOT ? rest.replace(/^\./, "") : `${to}${rest}`;
    }
  }
  return path;
}
function mapPushGroups(groups, rename3, paths, pathKeys) {
  return groups.map((g) => {
    const event = rename3(g.event);
    const key = pathKeys(g.event, event).find((k) => paths !== void 0 && Object.hasOwn(paths, k));
    const renames = key === void 0 ? void 0 : paths?.[key];
    if (!renames) return { ...g, event };
    const under = Object.hasOwn(renames, ROOT) ? renames[ROOT] : void 0;
    if (under !== void 0) {
      const moved = g.paths.map((p) => ({ ...p, path: p.path.startsWith("[") ? `${under}${p.path}` : `${under}.${p.path}` }));
      return { ...g, event, ...g.kind === void 0 ? {} : { kind: "object" }, paths: g.paths.some((p) => p.path === "event") ? g.paths : [{ path: "event", types: ["string"] }, ...moved] };
    }
    const toGtag = Object.values(renames).includes(ROOT);
    const mapped = [];
    for (const p of g.paths) {
      if (toGtag && p.path === "event") continue;
      const path = renamePath(p.path, renames);
      if (path !== void 0) mapped.push({ ...p, path });
    }
    return { ...g, event, ...toGtag && g.kind !== void 0 ? { kind: "gtag" } : {}, paths: mapped };
  });
}
function mappedEventName(event, userMap) {
  return builtInEventName(userEventName(event, userMap?.events));
}
function userEventName(event, user) {
  const named = builtInEventName(event);
  return user !== void 0 && Object.hasOwn(user, event) ? user[event] : user !== void 0 && Object.hasOwn(user, named) ? user[named] : named;
}
function pathKeysFor(userMap, own, fallback) {
  const targets = new Set(Object.values(userMap?.events ?? {}));
  return (recorded, final) => [...own(recorded, final), ...fallback(recorded).filter((k) => !targets.has(k))];
}
function normalizePushGroups(groups, userMap) {
  const user = userMap?.events;
  const pathKeys = pathKeysFor(userMap, (recorded, final) => [final, userEventName(recorded, user)], (recorded) => [recorded]);
  return mapPushGroups(groups, (event) => mappedEventName(event, userMap), userMap?.paths, pathKeys);
}
function keepPushGroups(groups, userMap) {
  const pathKeys = pathKeysFor(userMap, (recorded) => [recorded], (recorded) => [builtInEventName(recorded)]);
  return mapPushGroups(groups, (event) => event, userMap?.paths, pathKeys);
}

// packages/expect/src/double-send.ts
var WINDOW_MS = 1e3;
var TAG_KEYS = { ga4: "tid", meta: "pixelId" };
var TAG_ID3 = { ga4: /^[A-Za-z]{1,3}-[A-Za-z0-9]{4,20}$/, meta: /^\d{5,20}$/ };
var MAX_LISTED4 = 5;
var sameParams = (a, b) => isDeepStrictEqual(Object.entries(a).sort(), Object.entries(b).sort());
var isObject6 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function pushedName(args) {
  const first = args[0];
  if (first === "event") return typeof args[1] === "string" ? args[1] : void 0;
  if (Array.isArray(first)) return first[0] === "event" && typeof first[1] === "string" ? first[1] : void 0;
  if (!isObject6(first)) return void 0;
  if (typeof first.event === "string") return first.event;
  return first[0] === "event" && typeof first[1] === "string" ? first[1] : void 0;
}
function stripped(value) {
  if (Array.isArray(value)) return value.filter((v) => typeof v !== "function").map(stripped);
  if (!isObject6(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([k, v]) => !k.startsWith("gtm.") && typeof v !== "function").map(([k, v]) => [k, stripped(v)]));
}
function list4(names) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
function doubleSend({ dataLayer, hits, requests, visits }) {
  const byRequest = /* @__PURE__ */ new Map();
  for (const hit of hits) {
    if (!(hit.vendor in TAG_KEYS)) continue;
    byRequest.set(hit.requestId, [...byRequest.get(hit.requestId) ?? [], hit]);
  }
  const groups = /* @__PURE__ */ new Map();
  for (const [requestId, own] of byRequest) {
    const req = requests.get(requestId);
    if (!req?.frame) continue;
    const ids = own[0].vendor === "ga4" ? ga4HitIds(req) : [];
    const updates = own[0].vendor === "ga4" ? ga4HitConsentUpdates(req) : [];
    own.forEach((hit, i) => {
      if (hit.event === null) return;
      const cid = ids[i]?.cid;
      if (hit.vendor === "ga4" && !cid) return;
      const name = mappedEventName(hit.event);
      const rawTag = hit.params[TAG_KEYS[hit.vendor]];
      const key = JSON.stringify([hit.vendor, rawTag ?? null, name, cid ?? null]);
      const tag = rawTag !== void 0 && TAG_ID3[hit.vendor].test(rawTag) ? rawTag : void 0;
      const group = groups.get(key) ?? { vendor: hit.vendor, tag, name, hits: [] };
      group.hits.push({ hit, frame: req.frame, cid, update: updates[i] === true });
      groups.set(key, group);
    });
  }
  const loadsByPage = /* @__PURE__ */ new Map();
  const loadsOf = (frame) => {
    let loads = loadsByPage.get(frame.page);
    if (!loads) {
      loads = pageLoadTimes({ requests, visits }, frame);
      loadsByPage.set(frame.page, loads);
    }
    return loads;
  };
  const loadBetween = (a, b) => loadsOf(b.frame).some((t) => t > a.hit.t && t <= b.hit.t);
  const pairable = (a, b) => {
    if (b.hit.t - a.hit.t > WINDOW_MS) return false;
    if (a.frame.page !== void 0 && b.frame.page !== void 0 && a.frame.page !== b.frame.page) return false;
    if (a.hit.vendor === "ga4") {
      if (a.update !== b.update) return false;
      if (a.hit.consent.raw.gcs !== b.hit.consent.raw.gcs || a.hit.consent.raw.gcd !== b.hit.consent.raw.gcd) return false;
    }
    return sameParams(a.hit.params, b.hit.params) && !loadBetween(a, b);
  };
  let candidates2 = 0;
  const lines = [];
  for (const group of groups.values()) {
    const sorted = [...group.hits].sort((a, b) => a.hit.t - b.hit.t);
    if (sorted.length < 2) continue;
    if (sorted.some((c, i) => i > 0 && !loadBetween(sorted[i - 1], c))) candidates2++;
    const parent = sorted.map((_, i) => i);
    const root = (i) => parent[i] === i ? i : parent[i] = root(parent[i]);
    const paired = /* @__PURE__ */ new Set();
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length && sorted[j].hit.t - sorted[i].hit.t <= WINDOW_MS; j++) {
        if (!pairable(sorted[i], sorted[j])) continue;
        parent[root(j)] = root(i);
        paired.add(i).add(j);
      }
    }
    const clusters = /* @__PURE__ */ new Map();
    for (const i of paired) clusters.set(root(i), [...clusters.get(root(i)) ?? [], sorted[i]]);
    for (const cluster of clusters.values()) {
      const frames = new Set(cluster.map((c) => c.frame.n));
      const kinds = [...cluster.some((c) => c.frame.main) ? ["main frame"] : [], ...cluster.some((c) => !c.frame.main) ? ["sub frame"] : []];
      const count2 = cluster.length === 2 && frames.size === 1 ? "twice" : `${cluster.length} times`;
      const subject = `${group.vendor} ${guardFieldName(group.name)}${group.tag ? ` for ${group.tag}` : ""}`;
      let note = "";
      if (frames.size === 1) note = `; ${pushNote(cluster, group.name)}`;
      lines.push({ text: `${subject} was sent ${count2} from the ${list4(kinds)}${note}`, evidence: cluster.map((c) => c.hit.id) });
    }
  }
  function pushNote(cluster, name) {
    const first = cluster[0];
    const frameN = first.frame.n;
    const loads = loadsOf(first.frame);
    const start = Math.max(-Infinity, ...loads.filter((t) => t <= first.hit.t));
    const end = Math.min(Infinity, ...loads.filter((t) => t > first.hit.t));
    const pushes = dataLayer.filter((e) => e.frame?.n === frameN && e.t > start && e.t < end && Math.abs(e.t - first.hit.t) <= WINDOW_MS).filter((e) => {
      const pushed = pushedName(e.args);
      return pushed !== void 0 && mappedEventName(pushed) === name;
    }).sort((a, b) => a.t - b.t);
    const bodies = pushes.map((p) => stripped(p.args));
    const twice = pushes.some((p, i) => pushes.some((q, j) => j > i && q.t - p.t <= WINDOW_MS && isDeepStrictEqual(bodies[i], bodies[j])));
    if (twice) return "the event was also pushed twice";
    if (pushes.length >= 2) return `the event was pushed ${pushes.length} times with different contents`;
    return "one push or none was recorded";
  }
  if (candidates2 === 0 && lines.length === 0) return void 0;
  if (lines.length === 0) {
    return { pass: true, evidence: [], message: `Expected no event to be sent twice within ${WINDOW_MS} ms with equal params, found none.` };
  }
  const shown2 = lines.slice(0, MAX_LISTED4).map((l) => l.text).join("; ");
  const more = lines.length > MAX_LISTED4 ? `; and ${lines.length - MAX_LISTED4} more` : "";
  return {
    pass: false,
    evidence: [...new Set(lines.flatMap((l) => l.evidence))],
    message: `Expected no event to be sent twice within ${WINDOW_MS} ms with equal params: ${shown2}${more}. Two tags, two triggers or two containers can each send the same event.`
  };
}

// packages/expect/src/id-handover.ts
var MAX_LISTED5 = 3;
var hostOf = (url) => {
  if (!url) return void 0;
  try {
    return new URL(url).hostname || void 0;
  } catch {
    return void 0;
  }
};
var contextLabel = (req, hit) => `${req.frame.main ? "main frame" : "sub frame"} on ${hostOf(hit.page) ?? hostOf(req.frameUrl) ?? "an unknown host"}`;
var passMessage = (byTid) => {
  if ([...byTid.values()].some((contexts) => contexts.size >= 2)) return "Expected the GA4 client and session ID to carry over between contexts, found no difference.";
  const labels = new Set([...byTid.values()].flatMap((contexts) => [...contexts.keys()]));
  if (labels.size === 0) return "Saw no context to compare, so the ID handover was not judged.";
  if (labels.size === 1) return `Only one context qualified for comparison (${[...labels][0]}), so the ID handover was not judged.`;
  return "Saw no measurement ID in more than one context, so the ID handover was not judged.";
};
function idHandover(hits, requests) {
  const byRequest = /* @__PURE__ */ new Map();
  for (const hit of hits) {
    if (hit.vendor !== "ga4") continue;
    byRequest.set(hit.requestId, [...byRequest.get(hit.requestId) ?? [], hit]);
  }
  const byTid = /* @__PURE__ */ new Map();
  for (const [requestId, group] of byRequest) {
    const req = requests.get(requestId);
    if (!req?.frame) continue;
    const ids = ga4HitIds(req);
    group.forEach((hit, i) => {
      const cid = ids[i]?.cid;
      if (!cid || !hit.params.tid || hit.consent.analytics === "denied") return;
      const label = contextLabel(req, hit);
      const contexts = byTid.get(hit.params.tid) ?? /* @__PURE__ */ new Map();
      const context = contexts.get(label) ?? { label, seen: [] };
      context.seen.push({ hitId: hit.id, cid, sid: ids[i]?.sid });
      contexts.set(label, context);
      byTid.set(hit.params.tid, contexts);
    });
  }
  const problems = [];
  const evidence = /* @__PURE__ */ new Set();
  const flag2 = (text2, a, b) => {
    problems.push(text2);
    for (const s of [...a.seen, ...b.seen]) evidence.add(s.hitId);
  };
  for (const [tid, contexts] of byTid) {
    const list7 = [...contexts.values()];
    for (let i = 0; i < list7.length; i++) {
      for (let j = i + 1; j < list7.length; j++) {
        const a = list7[i];
        const b = list7[j];
        const cidsB = new Set(b.seen.map((s) => s.cid));
        const shared = new Set(a.seen.map((s) => s.cid).filter((c) => cidsB.has(c)));
        if (shared.size === 0) {
          flag2(`${tid}: client ID differs between ${a.label} and ${b.label}`, a, b);
          continue;
        }
        const sidsOf = (c, cid) => new Set(c.seen.filter((s) => s.cid === cid && s.sid).map((s) => s.sid));
        const differs = [...shared].some((cid) => {
          const sidsA = sidsOf(a, cid);
          const sidsB = sidsOf(b, cid);
          return sidsA.size > 0 && sidsB.size > 0 && ![...sidsA].some((v) => sidsB.has(v));
        });
        if (differs) flag2(`${tid}: session ID differs between ${a.label} and ${b.label}`, a, b);
      }
    }
  }
  if (problems.length === 0) return { pass: true, evidence: [], message: passMessage(byTid) };
  const more = problems.length > MAX_LISTED5 ? `; and ${problems.length - MAX_LISTED5} more` : "";
  return {
    pass: false,
    evidence: [...evidence],
    message: `Expected the GA4 client and session ID to carry over between contexts, found ${problems.length} difference${problems.length === 1 ? "" : "s"}: ${problems.slice(0, MAX_LISTED5).join("; ")}${more}.`
  };
}

// packages/expect/src/click-id-handover.ts
var NAMES = ["gclid", "fbc", "fbp"];
var VENDORS = /* @__PURE__ */ new Set(["ga4", "google-ads", "meta", "meta-capi", "meta-gateway", "meta-sgtm"]);
var MAX_LISTED6 = 3;
var FBC_FORM = /^fb\.\d+\.\d+\.(.+)$/s;
var compareKey = (name, value) => {
  const fbclid = name === "fbc" ? FBC_FORM.exec(value)?.[1] : void 0;
  return fbclid === void 0 ? `w:${value}` : `c:${fbclid}`;
};
var list5 = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
function clickIdHandover(hits, requests) {
  const byRequest = /* @__PURE__ */ new Map();
  for (const hit of hits) {
    if (!VENDORS.has(hit.vendor)) continue;
    byRequest.set(hit.requestId, [...byRequest.get(hit.requestId) ?? [], hit]);
  }
  const byName2 = /* @__PURE__ */ new Map();
  for (const [requestId, group] of byRequest) {
    const req = requests.get(requestId);
    if (!req?.frame) continue;
    const entries = clickIdsOf(req);
    group.forEach((hit, i) => {
      if (hit.consent.ads === "denied") return;
      for (const name of NAMES) {
        const value = entries[i]?.[name];
        if (!value) continue;
        const label = contextLabel(req, hit);
        const contexts = byName2.get(name) ?? /* @__PURE__ */ new Map();
        const context = contexts.get(label) ?? { label, values: /* @__PURE__ */ new Set(), hitIds: [] };
        context.values.add(compareKey(name, value));
        context.hitIds.push(hit.id);
        contexts.set(label, context);
        byName2.set(name, contexts);
      }
    });
  }
  if (byName2.size === 0) return void 0;
  const problems = [];
  const evidence = /* @__PURE__ */ new Set();
  const compared = [];
  const oneContext = [];
  for (const name of NAMES) {
    const contexts = [...byName2.get(name)?.values() ?? []];
    if (contexts.length === 0) continue;
    if (contexts.length === 1) {
      oneContext.push(name);
      continue;
    }
    compared.push(name);
    for (let i = 0; i < contexts.length; i++) {
      for (let j = i + 1; j < contexts.length; j++) {
        const a = contexts[i];
        const b = contexts[j];
        if ([...a.values].some((v) => b.values.has(v))) continue;
        problems.push(`${name} differs between ${a.label} and ${b.label}`);
        for (const id of [...a.hitIds, ...b.hitIds]) evidence.add(id);
      }
    }
  }
  if (problems.length > 0) {
    const more = problems.length > MAX_LISTED6 ? `; and ${problems.length - MAX_LISTED6} more` : "";
    return {
      pass: false,
      evidence: [...evidence],
      message: `Expected click IDs to carry over between contexts, found ${problems.length} difference${problems.length === 1 ? "" : "s"}: ${problems.slice(0, MAX_LISTED6).join("; ")}${more}.`
    };
  }
  const seen = (names) => `${list5(names)} ${names.length === 1 ? "was" : "were each"} seen in one context only`;
  const message = compared.length === 0 ? `${seen(oneContext)}, so the click ID handover was not judged.` : `Expected click IDs to carry over between contexts, found no difference in ${list5(compared)}.${oneContext.length > 0 ? ` ${seen(oneContext)} and not judged.` : ""}`;
  return { pass: true, evidence: [], message };
}

// packages/expect/src/tag-script-failed.ts
var MASK = "(other)";
var PLAIN_EXTENSION = /^(.+)(\.[a-z]{1,5})$/;
var VALUE_CHARS = /[@=]|%[0-9a-fA-F]{2}/;
function maskFileName(name) {
  const plain = PLAIN_EXTENSION.exec(name);
  const stem = plain ? plain[1] : name;
  const marked = VALUE_CHARS.test(name);
  if (!marked && !isValueSegment(name) && !isValueSegment(stem) && !stem.split(".").some(isValueSegment)) return name;
  return plain && !marked ? `${MASK}${plain[2]}` : MASK;
}
function maskedPath(pathname) {
  const cut = pathname.lastIndexOf("/");
  return `${maskValuePath(pathname.slice(0, cut + 1), MASK)}${maskFileName(pathname.slice(cut + 1))}`;
}
var BLOCKED = "net::ERR_BLOCKED_BY_ORB";
var HOST_CAP = 5;
function scriptHost(request, serverHosts) {
  if (request.captured !== void 0 || request.resourceType !== "script") return void 0;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return void 0;
  }
  if (!/^https?:$/.test(url.protocol)) return void 0;
  return isServerHostUrl(request.url, serverHosts) || vendorsOfHost(url.hostname, trackerList).length > 0 ? url : void 0;
}
function tagScriptFailed(requests, responses, serverHosts) {
  const statusOf2 = /* @__PURE__ */ new Map();
  for (const r of responses) statusOf2.set(r.requestId, Math.max(statusOf2.get(r.requestId) ?? 0, r.status));
  let loaded = 0;
  const groups = /* @__PURE__ */ new Map();
  const hosts = /* @__PURE__ */ new Map();
  let anyBlocked = false;
  const evidence = [];
  for (const request of requests) {
    if (request.outcome === "stubbed") continue;
    const url = scriptHost(request, serverHosts);
    const status = statusOf2.get(request.id);
    const blocked = status === void 0 && request.outcome === "failed" && request.failure === BLOCKED;
    if (!url || status === void 0 && !blocked) continue;
    loaded++;
    const host = url.hostname.toLowerCase();
    hosts.set(host, (hosts.get(host) ?? 0) + 1);
    if (status !== void 0 && status < 400) continue;
    evidence.push(request.id);
    if (blocked) anyBlocked = true;
    const label = `${host}${maskedPath(url.pathname)} ${status === void 0 ? "blocked by the browser, status unknown" : status}`;
    const group = groups.get(label) ?? { count: 0 };
    group.count++;
    groups.set(label, group);
  }
  if (loaded === 0) return void 0;
  if (evidence.length === 0) {
    const named = [...hosts].sort((a, b) => b[1] - a[1]);
    const clauses2 = named.slice(0, HOST_CAP).map(([host, count2]) => `${host} x${count2}`);
    const more = named.length - HOST_CAP;
    if (more > 0) clauses2.push(`and ${more} more host${more === 1 ? "" : "s"}`);
    return { pass: true, evidence: [], message: `All ${loaded} tag script load${loaded === 1 ? "" : "s"} answered: ${clauses2.join(", ")}.` };
  }
  const clauses = [...groups].map(([label, { count: count2 }]) => `${label} x${count2}`);
  const verb = anyBlocked ? "failed to load" : "answered an error";
  return {
    pass: false,
    evidence,
    message: `${evidence.length} tag script load${evidence.length === 1 ? "" : "s"} ${verb}: ${clauses.join(", ")}.`
  };
}

// packages/expect/src/read-only-blocked.ts
function parseReadOnlyBlockedFlag(flag2) {
  const match = /^Read-only mode blocked (\d+) (?:request\(s\):|redirect\(s\) to) (\S+) (\S+?)(?: \(readOnlyAllow|\. Nothing was sent\.)/.exec(flag2.detail);
  const count2 = Number(/^Read-only mode blocked (\d+) /.exec(flag2.detail)?.[1] ?? 1) || 1;
  return { count: count2, label: match ? `${match[3]} ${match[2]}` : "(location unavailable)" };
}
function readOnlyBlocked(flags2) {
  const groups = /* @__PURE__ */ new Map();
  const evidence = [];
  let total2 = 0;
  for (const flag2 of flags2) {
    if (flag2.kind !== "readOnlyBlocked") continue;
    const { count: count2, label } = parseReadOnlyBlockedFlag(flag2);
    total2 += count2;
    groups.set(label, (groups.get(label) ?? 0) + count2);
    evidence.push(flag2.id, ...flag2.recordIds);
  }
  if (!total2) return { pass: true, evidence: [], message: "No write was blocked." };
  const clauses = [...groups].map(([label, count2]) => `${label} x${count2}`);
  const more = clauses.length > 10 ? `, and ${clauses.length - 10} more` : "";
  return { pass: false, evidence, message: `${total2} write${total2 === 1 ? " was" : "s were"} blocked and not sent: ${clauses.slice(0, 10).join(", ")}${more}.` };
}

// packages/expect/src/server-container-rejected.ts
var NO_ANSWER = "no answer";
var COUNTS = /^(\d+) of (\d+) requests to the server container were rejected/;
function isGtmDiagnosticPing(request, serverHosts) {
  const entry = serverHostEntryFor(request.url, serverHosts);
  if (!entry) return false;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  const path = entry.prefix === void 0 ? url.pathname : url.pathname.slice(entry.prefix.length);
  return path === "/a" && (url.searchParams.get("id") ?? "").startsWith("GTM-");
}
function rejectedCounts(message) {
  const m = COUNTS.exec(message ?? "");
  return m ? { rejected: Number(m[1]), counted: Number(m[2]) } : null;
}
function serverHostRequestCount(requests, serverHosts) {
  return requests.filter(
    (r) => !r.captured && r.outcome !== "passed" && r.initiator !== "unload" && isServerContainerRequest(r, serverHosts)
  ).length;
}
function countedRequests(requests, serverHosts) {
  return browserRequests(requests, serverHosts).filter((r) => !isGtmDiagnosticPing(r, serverHosts));
}
function browserRequests(requests, serverHosts) {
  return requests.filter(
    (r) => !r.captured && r.outcome !== "passed" && r.initiator !== "unload" && r.initiator !== "redirect" && isServerContainerRequest(r, serverHosts)
  );
}
function pingsLeftOut(requests, serverHosts) {
  return browserRequests(requests, serverHosts).length - countedRequests(requests, serverHosts).length;
}
function serverContainerRejected(requests, responses, serverHosts) {
  const statusOf2 = new Map(responses.map((r) => [r.requestId, r.status]));
  const counted = countedRequests(requests, serverHosts);
  const pings = pingsLeftOut(requests, serverHosts);
  const left = pings > 0 ? ` (${pings} GTM diagnostic ping${pings === 1 ? "" : "s"} left out)` : "";
  if (counted.length === 0) return { pass: true, evidence: [], message: `No requests to the server container to check${left}.` };
  const rejected = counted.filter((r) => {
    const status = statusOf2.get(r.id);
    return status === void 0 || status >= 400;
  });
  const warn = rejected.length >= 2 && rejected.length * 2 > counted.length;
  if (!warn) {
    return { pass: true, evidence: [], message: `${rejected.length} of ${counted.length} requests to the server container were rejected${left}.` };
  }
  const byStatus = /* @__PURE__ */ new Map();
  let unanswered = 0;
  for (const r of rejected) {
    const status = statusOf2.get(r.id);
    if (status === void 0) unanswered++;
    else byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
  }
  const parts = [...byStatus].sort((a, b) => a[0] - b[0]).map(([status, n]) => `${status}: ${n}`);
  if (unanswered > 0) parts.push(`${NO_ANSWER}: ${unanswered}`);
  return {
    pass: false,
    evidence: rejected.map((r) => r.id),
    message: `${rejected.length} of ${counted.length} requests to the server container were rejected (${parts.join(", ")})${left}.`
  };
}
function serverContainerSilent(input) {
  const counted = countedRequests(input.requests, input.serverHosts);
  if (counted.length === 0) return { pass: true, evidence: [], message: "No requests to the server container to check." };
  if (!input.rejected.pass) return { pass: true, evidence: [], message: "Not judged: the server container rejected most browser requests." };
  const statusOf2 = new Map(input.responses.map((r) => [r.requestId, r.status]));
  const answered = counted.filter((r) => {
    const status = statusOf2.get(r.id);
    return status !== void 0 && status < 400;
  });
  if (answered.length === 0) return { pass: true, evidence: [], message: "Not judged: the server container answered no browser request." };
  if (input.decodedCalls > 0) return { pass: true, evidence: answered.map((r) => r.id), message: `The server container sent ${input.decodedCalls} vendor call${input.decodedCalls === 1 ? "" : "s"}.` };
  const parts = [
    `The server container answered ${answered.length} of ${counted.length} browser requests and sent no vendor call that Tagreeve decodes (${input.containerCalls} other call${input.containerCalls === 1 ? "" : "s"}).`
  ];
  if (input.rejectCell) parts.push("A reject cell may send nothing by design.");
  if (input.hasDiagnostics) parts.push("The record keeps fixed diagnostic categories and counts.");
  return { pass: false, evidence: answered.map((r) => r.id), message: parts.join(" ") };
}
var FORWARD_CLASSES = ["serverjs", "config", "destination"];
var CLASS_LABEL = { serverjs: "server.js", config: "config", destination: "destination" };
function serverContainerForward(answers, hasDiagnostics) {
  const clauses = [];
  let total2 = 0;
  for (const name of FORWARD_CLASSES) {
    const a = answers[name];
    const asked = a.ok + a.errorStatus + a.failed + a.unanswered;
    total2 += asked;
    const parts = [
      a.errorStatus > 0 && `error status: ${a.errorStatus}`,
      a.failed > 0 && `no answer: ${a.failed}`,
      a.unanswered > 0 && `still open: ${a.unanswered}`
    ].filter(Boolean);
    if (parts.length > 0) clauses.push(`${asked - a.ok} of ${asked} ${CLASS_LABEL[name]} loads the server container asked Google for did not succeed (${parts.join(", ")}).`);
  }
  if (clauses.length === 0) {
    return { pass: true, evidence: [], message: total2 === 0 ? "The server container asked Google for no load." : `All ${total2} Google load${total2 === 1 ? "" : "s"} of the server container succeeded.` };
  }
  const message = [...clauses];
  const d = answers.destination;
  if (d.errorStatus + d.failed + d.unanswered > 0) message.push("A GA4 property whose destination did not load gets no calls.");
  if (hasDiagnostics) message.push("The record keeps fixed diagnostic categories and counts.");
  return { pass: false, evidence: [], message: message.join(" ") };
}

// packages/expect/src/push-rules.ts
function fieldGlob(pattern) {
  if (!pattern.startsWith("**.")) return globToRegExp(pattern);
  return new RegExp(`^(?:.*\\.)?${globToRegExp(pattern.slice(3)).source.slice(1, -1)}$`);
}
function withContainers(leaves) {
  const all = /* @__PURE__ */ new Map();
  const add2 = (path, types) => {
    const set = all.get(path) ?? all.set(path, /* @__PURE__ */ new Set()).get(path);
    for (const t of types) set.add(t);
  };
  for (const [path, types] of leaves) {
    add2(path, types);
    for (let i = 1; i < path.length; i++) {
      if (path[i] === ".") add2(path.slice(0, i), ["object"]);
      else if (path.startsWith("[*]", i)) add2(path.slice(0, i), ["array"]);
    }
  }
  return all;
}
var plural = (n, word) => `${n} ${word}${n === 1 ? "" : /(s|x|ch|sh)$/.test(word) ? "es" : "s"}`;
function holdsPath(push, matcher) {
  for (const path of push.paths.keys()) if (matcher.test(path)) return true;
  return false;
}
function typesAt(push, matcher) {
  const found = /* @__PURE__ */ new Set();
  for (const [path, types] of push.paths) if (matcher.test(path)) for (const t of types) found.add(t);
  return found.size === 0 ? ["absent"] : [...found].sort();
}
function leafKindsAt(push, matcher) {
  const found = /* @__PURE__ */ new Set();
  for (const [path, types] of push.paths) {
    if (!matcher.test(path)) continue;
    for (const t of types) {
      if (t !== "string") found.add(t);
    }
    for (const c of push.classes?.get(path) ?? []) found.add(c);
  }
  return found.size === 0 ? ["absent"] : [...found].sort();
}
var allowedOf = (listed) => Array.isArray(listed) ? listed : [listed];
function* below(value, rel = "") {
  yield [rel, value];
  if (typeof value !== "object" || value === null) return;
  if (Array.isArray(value)) for (const v of value) yield* below(v, `${rel}[*]`);
  else for (const [k, v] of Object.entries(value)) yield* below(v, `${rel}.${safeKey(k)}`);
}
function itemsAt(roots, pattern, classify) {
  const parts = pattern.split("[*]");
  if (parts.length === 1) return void 0;
  const first = fieldGlob(parts[0]);
  const rest = parts.slice(1).map((part) => globToRegExp(part));
  const items = [];
  const seen = /* @__PURE__ */ new Set();
  const ids = /* @__PURE__ */ new Map();
  let empty = 0;
  const visit2 = (array, level) => {
    const key = `${ids.get(array) ?? ids.set(array, ids.size).get(array)}@${level}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (array.length === 0) empty += 1;
    for (const element of array) {
      const matcher = rest[level];
      if (level === rest.length - 1) {
        const item = { types: /* @__PURE__ */ new Set(), kinds: /* @__PURE__ */ new Set() };
        for (const [rel, node] of below(element)) {
          if (!matcher.test(rel)) continue;
          item.types.add(typeOf(node));
          item.kinds.add(typeof node === "string" && classify ? valueClass(node) : typeOf(node));
        }
        items.push(item);
        continue;
      }
      let found = false;
      for (const [rel, node] of below(element)) {
        if (!Array.isArray(node) || !matcher.test(rel)) continue;
        found = true;
        visit2(node, level + 1);
      }
      if (!found) items.push({ types: /* @__PURE__ */ new Set(), kinds: /* @__PURE__ */ new Set() });
    }
  };
  for (const [path, value] of roots) {
    for (const [rel, node] of below(value, path)) {
      if (Array.isArray(node) && first.test(rel.startsWith(".") ? rel.slice(1) : rel)) visit2(node, 0);
    }
  }
  return { items, empty };
}
function checkPath(selected, path, listed, flat, pick2, classify, evidence) {
  const matcher = fieldGlob(path);
  const found = /* @__PURE__ */ new Map();
  for (const p of selected) {
    const read = path.includes("[*]") ? itemsAt(pushRootsOf(p.event), path, classify) : void 0;
    const items = read?.items ?? [];
    const byItem = items.length > 0;
    const readings2 = byItem ? items.map((item) => pick2(item).size === 0 ? ["absent"] : [...pick2(item)].sort()) : [read === void 0 ? flat(p, matcher) : ["absent"]];
    const wrong = readings2.filter((r) => r.some((k) => !listed.includes(k)));
    const empty = byItem && !listed.includes("absent") ? read?.empty ?? 0 : 0;
    if (wrong.length === 0 && empty === 0) continue;
    evidence.add(p.id);
    const label = [.../* @__PURE__ */ new Set([...wrong.flat().filter((k) => !listed.includes(k)), ...empty > 0 ? ["absent"] : []])].sort().join(" or ");
    const t = found.get(label) ?? found.set(label, { pushes: 0, itemPushes: 0, bad: 0, total: 0, empty: 0 }).get(label);
    t.pushes += 1;
    t.empty += empty;
    if (byItem) {
      t.itemPushes += 1;
      t.bad += wrong.length;
      t.total += readings2.length;
    }
  }
  if (found.size === 0) return void 0;
  const text2 = [...found].map(([label, t]) => {
    const parts = [];
    if (t.itemPushes > 0) parts.push(`${t.bad} of ${plural(t.total, "item")}`);
    if (t.empty > 0) parts.push(`${t.empty} empty ${t.empty === 1 ? "array" : "arrays"}`);
    if (t.itemPushes > 0 && t.pushes > t.itemPushes) parts.push(`${plural(t.pushes - t.itemPushes, "push")} with no items`);
    return `${label} in ${plural(t.pushes, "push")}${parts.length ? ` (${parts.join(", ")})` : ""}`;
  });
  return `${path} should be ${listed.join(" or ")}, found ${text2.join(", ")}`;
}
function evaluatePushRule(rule, input) {
  const sel = rule.dataLayer;
  const matching = input.pushes.map((e) => {
    const shape = pushShapeOf(e);
    return { id: e.id, event: e, t: e.t, shape, paths: withContainers(shape.paths) };
  }).filter((p) => p.shape.event === sel.event && (sel.kind === void 0 || p.shape.kind === sel.kind) && (sel.frame === void 0 || p.shape.frame === sel.frame));
  const selected = matching.filter((p) => input.inScope(p.t));
  const { where: where2 } = input;
  const qualifiers = [sel.kind, sel.frame && `${sel.frame} frame`].filter(Boolean);
  const subject = `"${sel.event}" push${qualifiers.length ? ` (${qualifiers.join(", ")})` : ""}`;
  const before = `${matching.length} before narrowing`;
  const matchers2 = (sel.has ?? []).map(fieldGlob);
  if (rule.kind === "mustNot") {
    const offenders = matchers2.length ? selected.filter((p) => matchers2.some((m) => holdsPath(p, m))) : selected;
    const holding2 = sel.has ? ` holding any of ${sel.has.join(", ")}` : "";
    const found = offenders.length === 0 ? "found none" : `found ${plural(offenders.length, "push")}`;
    const pass2 = offenders.length === 0;
    const warn = pass2 && input.hookIncomplete;
    if (warn) {
      return {
        pass: false,
        evidence: [],
        message: `Expected no ${subject}${holding2}${where2}, found none (${before}), but the pushes could not all be read: the dataLayer hook is incomplete here, so a push may have been missed.`,
        severity: "warn"
      };
    }
    return { pass: pass2, evidence: offenders.map((p) => p.id), message: `Expected no ${subject}${holding2}${where2}, ${found} (${before}).` };
  }
  if (sel.types) {
    const problems = [];
    const evidence = /* @__PURE__ */ new Set();
    for (const [path, listed] of Object.entries(sel.types)) {
      const problem = checkPath(selected, path, allowedOf(listed), typesAt, (item) => item.types, false, evidence);
      if (problem) problems.push(problem);
    }
    if (problems.length) {
      return { pass: false, evidence: [...evidence], message: `Expected every ${subject}${where2} to have the types in dataLayer.types: ${problems.join("; ")} (${before}).` };
    }
  }
  if (sel.classes) {
    const problems = [];
    const evidence = /* @__PURE__ */ new Set();
    for (const p of selected) p.classes = pushClassesOf(p.event);
    for (const [path, listed] of Object.entries(sel.classes)) {
      const problem = checkPath(selected, path, listed, leafKindsAt, (item) => item.kinds, true, evidence);
      if (problem) problems.push(problem);
    }
    if (problems.length) {
      return { pass: false, evidence: [...evidence], message: `Expected every ${subject}${where2} to have the value classes in dataLayer.classes: ${problems.join("; ")} (${before}).` };
    }
  }
  const holders = matchers2.length ? selected.filter((p) => matchers2.every((m) => holdsPath(p, m))) : selected;
  const count2 = rule.count ?? { op: ">=", n: 1 };
  const pass = countHolds(count2, holders.length);
  const typed = sel.types ? ` with types ${Object.entries(sel.types).map(([path, type]) => `${path}: ${allowedOf(type).join(" or ")}`).join(", ")}` : "";
  const classed = sel.classes ? ` with classes ${Object.entries(sel.classes).map(([path, list7]) => `${path}: ${list7.join(" or ")}`).join(", ")}` : "";
  const holding = `${sel.has ? ` holding ${sel.has.join(", ")}` : ""}${typed}${classed}`;
  const unseenPushCouldBreak = sel.types !== void 0 || sel.classes !== void 0 || count2.op === "<=" || count2.op === "<" || count2.op === "=";
  if (pass && input.hookIncomplete && unseenPushCouldBreak) {
    return {
      pass: false,
      evidence: holders.map((p) => p.id),
      message: `Expected ${describeCount(count2)} ${subject}${holding}${where2}, found ${holders.length} of ${selected.length} (${before}), but the pushes could not all be read: the dataLayer hook is incomplete here, so a push may have been missed.`,
      severity: "warn"
    };
  }
  return {
    pass,
    evidence: (pass ? holders : selected).map((p) => p.id),
    message: `Expected ${describeCount(count2)} ${subject}${holding}${where2}, found ${holders.length} of ${selected.length} (${before}).`
  };
}

// packages/expect/src/tags.ts
var TAG_REPORTER_HINT = "tagreeve template web --json";
var SERVER_TAG_REPORTER_HINT = "tagreeve template server --json";
var MAX_LISTED7 = 5;
var STATUS_WORD = /^[a-z_]{1,20}$/;
var ID_WORD = /^[\w.-]{1,40}$/;
var SERVER_CONTAINER_IDLE_MESSAGE = "cannot evaluate: no request reached the server container";
var REJECT_CELL_SENTENCE = "A reject cell may send nothing by design.";
var COARSE_SEPARATORS = /[\s/=:?&#|,;]+/;
var NAME_SEPARATORS = /[\s/=:?&#|,;._+()[\]{}<>'"`]+/;
var ALNUM_RUNS = /[^A-Za-z0-9]+/;
function maskTagName(name) {
  const kinds = valueKinds(name);
  if (kinds.has("email") || kinds.has("phone")) return OTHER_NAME;
  return [...name.split(COARSE_SEPARATORS), ...name.split(NAME_SEPARATORS), ...name.split(ALNUM_RUNS)].some((part) => isValueSegment(part)) ? OTHER_NAME : name;
}
function maskTagId(id) {
  return ID_WORD.test(id) ? id : OTHER_NAME;
}
function maskStatus(status) {
  return STATUS_WORD.test(status) ? status : OTHER_NAME;
}
function nameOf(report, tag, expected) {
  if (tag.name) return { name: tag.name, from: "report" };
  const named = report.container === expected?.container ? expected.tags.find((t) => t.id === tag.id)?.name : void 0;
  return named ? { name: named, from: "expectedTags" } : void 0;
}
var tagLabel = (id, name) => name ? `${maskTagId(id)} ${maskTagName(name)}` : maskTagId(id);
function expectedTagsOf(run) {
  const override = run?.gtmOverride;
  return override ? { container: override.container, tags: override.expectedTags } : void 0;
}
function listWithMore(items, max) {
  return items.length > max ? `${items.slice(0, max).join(", ")} and ${items.length - max} more` : items.join(", ");
}
function listLabels(labels) {
  return listWithMore(labels, MAX_LISTED7);
}
function evaluateTagRule(rule, input) {
  const selector = rule.tag;
  const reports = input.reports.filter((r) => (!selector.container || r.container === selector.container) && (!selector.side || r.side === selector.side));
  if (reports.length === 0) {
    const from = selector.container ?? "any container";
    if (selector.side === "server" && input.serverContainerIdle)
      return {
        pass: false,
        evidence: [],
        message: `${SERVER_CONTAINER_IDLE_MESSAGE}, so there is no tag report from ${from} on the server side. Check that options.serverHosts names the host the site sends to.${input.rejectCell ? ` ${REJECT_CELL_SENTENCE}` : ""}`,
        note: "noServerTagReports"
      };
    if (selector.side === "server" && input.serverContainerRan)
      return {
        pass: false,
        evidence: [],
        message: `cannot evaluate: the server container ran and sent no tag report from ${from} on the server side. The likely cause is a config that serves the published version, not the workspace preview.`,
        note: "noServerTagReports"
      };
    return { pass: false, evidence: [], message: `cannot evaluate: no tag report from ${from}${selector.side ? ` on the ${selector.side} side` : ""}.`, note: selector.side === "server" ? "noServerTagReports" : "noTagReports" };
  }
  const narrowed = [];
  let kept = reports;
  if (selector.event) {
    const event = globToRegExp(selector.event);
    kept = kept.filter((r) => event.test(r.event));
    narrowed.push(`for event ${maskTagName(selector.event)}`);
  }
  if (input.window) {
    const { at, text: text2 } = input.window;
    kept = kept.filter((r) => r.t >= at);
    narrowed.push(text2);
  }
  const statuses = selector.status && new Set(selector.status);
  const byName2 = selector.name ? globToRegExp(selector.name) : void 0;
  const anyName = selector.name !== void 0 && /^\*+$/.test(selector.name);
  const matches = [];
  const unknown = /* @__PURE__ */ new Set();
  let unknownEntries = 0;
  for (const report of kept)
    for (const tag of report.tags) {
      if (statuses && !statuses.has(tag.status)) continue;
      if (byName2) {
        const named = nameOf(report, tag, input.expected);
        if (!named && anyName) matches.push({ report, id: tag.id, name: null });
        else if (!named) {
          unknown.add(report.id);
          unknownEntries += 1;
        } else if (byName2.test(named.name)) matches.push({ report, id: tag.id, name: named.name });
      } else if (tag.id === selector.id) matches.push({ report, id: tag.id, name: nameOf(report, tag, input.expected)?.name ?? null });
    }
  const want = rule.kind === "must" ? rule.count ?? { op: ">=", n: 1 } : { op: "=", n: 0 };
  const verdicts2 = new Set(Array.from({ length: unknownEntries + 1 }, (_, k) => countHolds(want, matches.length + k)));
  if (verdicts2.size > 1) {
    return {
      pass: false,
      evidence: [...unknown],
      message: `cannot evaluate: ${unknownEntries} tag entr${unknownEntries === 1 ? "y has" : "ies have"} no name in the report or in expectedTags.`,
      note: "tagNameUnknown"
    };
  }
  const where2 = narrowed.length ? ` ${narrowed.join(", ")}` : "";
  const evidence = [...new Set(matches.map((m) => m.report.id))];
  const labels = [...new Set(matches.map((m) => tagLabel(m.id, m.name)))];
  const found = matches.length ? `found ${matches.length} matching tag entr${matches.length === 1 ? "y" : "ies"} in ${evidence.length} report${evidence.length === 1 ? "" : "s"} (${listLabels(labels)})` : "found none";
  const expected = rule.kind === "must" ? `Expected ${describeCount(want)} matching tag entries${where2}` : `Expected no matching tag entries${where2}`;
  return { pass: countHolds(want, matches.length), evidence, message: `${expected}, ${found}.` };
}
var byId = (a, b) => a.id.localeCompare(b.id, "en", { numeric: true });
var tagsKey = (container, side) => side === "server" ? `${container}/server` : container;
function summarizeTags(reports, expected) {
  const out = {};
  const containers = [...new Set(reports.map((r) => r.container))].sort();
  for (const container of containers)
    for (const side of ["web", "server"]) {
      const own = reports.filter((r) => r.container === container && r.side === "server" === (side === "server"));
      if (own.length === 0) continue;
      const fired = /* @__PURE__ */ new Map();
      for (const report of own)
        for (const tag of report.tags) {
          const entry = fired.get(tag.id) ?? { id: maskTagId(tag.id), name: null, nameFrom: null, count: 0, statuses: {} };
          const named = nameOf(report, tag, expected);
          if (named && (entry.nameFrom === null || entry.nameFrom === "expectedTags" && named.from === "report")) {
            entry.name = maskTagName(named.name);
            entry.nameFrom = named.from;
          }
          entry.count += 1;
          const status = maskStatus(tag.status);
          entry.statuses[status] = (entry.statuses[status] ?? 0) + 1;
          fired.set(tag.id, entry);
        }
      let notFired = null;
      if (side === "web" && expected?.container === container) {
        const seen = new Set(own.flatMap((r) => r.tags.map((t) => t.id)));
        notFired = expected.tags.filter((t) => !seen.has(t.id)).map((t) => ({ id: maskTagId(t.id), name: t.name ? maskTagName(t.name) : null })).sort(byId);
      }
      out[tagsKey(container, side)] = { reports: own.length, fired: [...fired.values()].sort(byId), notFired, side };
    }
  if (expected && !(expected.container in out)) out[expected.container] = { reports: 0, hint: TAG_REPORTER_HINT, side: "web" };
  return Object.keys(out).length ? out : void 0;
}

// packages/expect/src/evaluate.ts
var DEFAULT_GRACE_MS = 50;
var MAX_LISTED8 = 5;
var MAX_NAMES = 12;
function groupRealData(findings) {
  const groups = /* @__PURE__ */ new Map();
  for (const { detail, data } of findings) {
    if (!data) {
      groups.set(`\0${groups.size}:${detail}`, { count: 1, firstParty: false });
      continue;
    }
    for (const place of data.places) {
      const key = data.host ? `${place} at ${data.host}` : place;
      const g = groups.get(key) ?? { count: 0, firstParty: true };
      g.count += 1;
      g.firstParty &&= data.firstParty;
      groups.set(key, g);
    }
  }
  return [...groups].map(([key, g]) => {
    const legacy = key.startsWith("\0");
    const marked = !legacy && g.firstParty;
    return { text: legacy ? key.slice(key.indexOf(":") + 1) : `${key} x${g.count}${marked ? " (first party)" : ""}`, count: g.count, firstParty: marked };
  }).sort((a, b) => b.count - a.count || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
}
function evaluate(records, scenario, options = {}) {
  const runRecord = records.find((r) => r.type === "run");
  const runId = runRecord?.id ?? records.find((r) => "runId" in r)?.runId ?? newId("run");
  const allHits = records.filter((r) => r.type === "hit");
  const allRequests = new Map(records.filter((r) => r.type === "request").map((r) => [r.id, r]));
  const index = judgeIndex(allHits, allRequests);
  const containerRan = Boolean(runRecord && (runRecord.serverContainer || runRecord.testServerContainer) && !runRecord.serverContainer?.error);
  const ctx = {
    hits: allHits,
    requests: allRequests,
    index,
    serverHitIds: new Set(allHits.filter((h) => isServerHit(h, index)).map((h) => h.id)),
    epochs: records.filter((r) => r.type === "consentEpoch").sort((a, b) => a.startT - b.startT),
    steps: records.filter((r) => r.type === "step"),
    responses: records.filter((r) => r.type === "response"),
    checkpoints: records.filter((r) => r.type === "checkpoint"),
    tagReports: records.filter((r) => r.type === "tagReport"),
    dataLayerEvents: records.filter((r) => r.type === "dataLayerEvent"),
    flags: records.filter((r) => r.type === "flag"),
    visits: records.filter((r) => r.type === "step").filter((st) => scenario.steps.some((s) => s.kind === "visit" && s.label === st.label)).map((st) => ({ stepId: st.id, t: st.startedAt })),
    expectedTags: expectedTagsOf(runRecord),
    networkMode: runRecord?.networkMode,
    grace: options.graceWindowMs ?? scenario.options.graceWindow ?? DEFAULT_GRACE_MS,
    identity: options.identity ?? identityOf(runRecord),
    siteHost: siteHostOf(runRecord),
    firstPartyHosts: scenario.options.firstPartyHosts ?? [],
    serverContainerRan: containerRan,
    serverContainerIdle: containerRan && serverHostRequestCount([...allRequests.values()], scenario.options.serverHosts ?? []) === 0,
    rejectCell: runRecord?.consentCell === "reject",
    today: options.today ?? (runRecord?.startedAt ? new Date(runRecord.startedAt) : /* @__PURE__ */ new Date()),
    exceptionReport: options.exceptionReport
  };
  const results = [];
  const add2 = (expectation2, pass, evidence, message, severity, note, timeJudged = false) => {
    const settled = settleServerSends(pass, evidence, severity, note, timeJudged, ctx);
    results.push({
      type: "result",
      id: newId("result"),
      runId,
      expectation: expectation2,
      pass,
      evidence,
      message,
      ...settled.severity && { severity: settled.severity },
      ...settled.note && { note: settled.note }
    });
  };
  const rejected = containerRan ? serverContainerRejected([...ctx.requests.values()], ctx.responses, scenario.options.serverHosts ?? []) : void 0;
  if (rejected && !rejected.pass) ctx.serverContainerRan = false;
  const silent = containerRan && rejected ? silentOf(records, ctx, scenario, rejected, runRecord) : void 0;
  const answers = runRecord?.serverContainer?.passThroughAnswers;
  const forward = containerRan && answers ? serverContainerForward(answers, Object.keys(runRecord?.serverContainer?.diagnostics ?? {}).length > 0) : void 0;
  for (const kind of ["mustNot", "must"])
    for (const rule of scenario.expect[kind]) {
      const outcome = evaluateRule(rule, ctx);
      const { pass, evidence, message } = outcome;
      const ownNote = outcome.note === "nestedNameOnly" ? void 0 : outcome.note;
      const absence = kind === "must" ? !pass : pass;
      if (rejected && !rejected.pass && absence && (kind === "mustNot" || outcome.absent) && !ownNote && rule.filter.sentBy !== "browser" && !rule.tag && !rule.dataLayer && !rule.cookie) {
        add2(`${kind}: ${rule.description}`, false, evidence, REJECTED_MESSAGE, "warn", "serverContainerRejected");
        continue;
      }
      if (silent && !silent.pass && kind === "mustNot" && pass && !outcome.note && rule.filter.sentBy !== "browser" && !rule.tag && !rule.dataLayer && !rule.cookie) {
        add2(`${kind}: ${rule.description}`, false, evidence, SILENT_MESSAGE, "warn", "serverContainerSilent");
        continue;
      }
      if (forward && !forward.pass && kind === "mustNot" && pass && !outcome.note && rule.filter.sentBy !== "browser" && !rule.tag && !rule.dataLayer && !rule.cookie && (!rule.filter.vendor?.length || rule.filter.vendor.some((v) => v === "ga4" || v === "google-ads"))) {
        add2(`${kind}: ${rule.description}`, false, evidence, FORWARD_MESSAGE, "warn", "serverContainerForward");
        continue;
      }
      const passes = (c) => evaluateRuleHits(rule, c).pass;
      const scoped = !rule.tag && !rule.dataLayer && isScoped(rule);
      const failureRests = scoped && !pass && failureRestsOnProbableLink(ctx, passes, rule);
      const note = ownNote ?? (pass && scoped && passRestsOnProbableLink(ctx, passes, rule) ? "serverSendProbableLink" : outcome.note);
      const countRests = kind === "must" && failureRests && !ownNote;
      add2(`${kind}: ${rule.description}`, pass, evidence, message, countRests ? "warn" : outcome.severity, countRests ? "serverSendProbableLink" : note, scoped && (pass || failureRests));
    }
  builtInChecks(records, scenario, ctx, add2, rejected, silent, forward);
  return results;
}
function silentOf(records, ctx, scenario, rejected, runRecord) {
  const calls = [...ctx.requests.values()].filter((r) => r.captured === "serverContainer");
  return serverContainerSilent({
    requests: [...ctx.requests.values()],
    responses: ctx.responses,
    serverHosts: scenario.options.serverHosts ?? [],
    rejected,
    decodedCalls: ctx.serverHitIds.size,
    containerCalls: calls.length,
    rejectCell: ctx.rejectCell === true,
    hasDiagnostics: Boolean(runRecord?.serverContainer?.diagnostics)
  });
}
var REJECTED_MESSAGE = "cannot evaluate: the server container rejected most browser requests";
var SILENT_MESSAGE = "cannot evaluate: the server container sent no vendor call";
var FORWARD_MESSAGE = "cannot evaluate: a Google load of the server container failed";
var countNeedsMore = (count2, actual) => !countHolds(count2, actual) && (count2.op === ">=" || count2.op === ">" || count2.op === "=" && actual < count2.n);
var isScoped = (rule) => Boolean(rule.before || rule.inEpoch || rule.after || rule.from || consentFields.some((f) => rule.filter.consent[f]));
function ruleWindowStart(rule, ctx) {
  const label = rule.from ?? rule.after;
  if (!label) return void 0;
  const step = ctx.steps.find((s) => s.label === label);
  if (!step) {
    const known = ctx.steps.map((s) => s.label).join(", ") || "none";
    return { pass: false, evidence: [], message: `Expected a step labelled "${label}", but the run has steps: ${known}.` };
  }
  return rule.from ? { at: step.startedAt, text: `from ${label}` } : { at: step.endedAt ?? step.startedAt, text: `after ${label}` };
}
var MAX_SEARCHED_HITS = 10;
var dependsOnWhichHits = (rule) => rule.count?.op === "=" || Boolean(rule.body || rule.hashesMatch);
var isPlainExactCount = (rule) => rule.count?.op === "=" && !rule.body && !rule.hashesMatch;
function placementsChange(ctx, rule, unlinked, probable, base2) {
  const byLink = scopedIds(rule, ctx);
  const byOwnTime = new Set(probable.filter((h) => scopedIds(rule, asBrowserHits(ctx, [h])).has(h.id)).map((h) => h.id));
  const reach = probable.filter((h) => byLink.has(h.id) || byOwnTime.has(h.id));
  if (unlinked.length + reach.length === 0) return false;
  const reachIds = new Set(reach.map((h) => h.id));
  const run = (placed, selected) => {
    const chosen = new Set(selected.map((h) => h.id));
    const moved = asBrowserHits(ctx, selected.filter((h) => !byLink.has(h.id)));
    const placedCtx = { ...moved, hits: moved.hits.filter((h) => chosen.has(h.id) || !reachIds.has(h.id)), anywhere: new Set(placed.map((h) => h.id)) };
    return evaluateRuleHits(rule, placedCtx).pass !== base2;
  };
  if (!dependsOnWhichHits(rule)) return run(unlinked, reach) || run([], []);
  const prefixes = isPlainExactCount(rule);
  if (!prefixes && unlinked.length + reach.length > MAX_SEARCHED_HITS) return true;
  if (prefixes) {
    for (let k = 0; k <= unlinked.length + reach.length; k++) {
      const u = Math.min(k, unlinked.length);
      if (run(unlinked.slice(0, u), reach.slice(0, k - u))) return true;
    }
    return false;
  }
  for (let u = 0; u < 2 ** unlinked.length; u++) {
    const placed = unlinked.filter((_, i) => u & 2 ** i);
    for (let code = 0; code < 2 ** reach.length; code++) if (run(placed, reach.filter((_, i) => code & 2 ** i))) return true;
  }
  return false;
}
function evaluateRule(rule, ctx) {
  const outcome = evaluateRuleHits(rule, ctx);
  if (rule.cookie || rule.tag || rule.dataLayer || !isScoped(rule)) return outcome;
  const unjudged = ctx.hits.filter((h) => isUnlinkedServerHit(h, ctx.index) && matchesFilter(h, { ...rule.filter, consent: {} }, ctx));
  if (unjudged.length === 0) return outcome;
  if (rule.kind === "mustNot") {
    if (!outcome.pass) return outcome;
  } else {
    let changes = placementsChange(ctx, rule, unjudged, [], outcome.pass);
    if (!changes) {
      const probable = probableHits(ctx, rule);
      changes = probable.length > 0 && !placementsChange(ctx, rule, [], probable, outcome.pass) && placementsChange(ctx, rule, unjudged, probable, outcome.pass);
    }
    if (!changes) return outcome;
  }
  return {
    pass: false,
    evidence: [...outcome.evidence, ...unjudged.map((h) => h.id)],
    message: `${outcome.message} Cannot evaluate: ${unjudged.length} server container hit${unjudged.length === 1 ? " has" : "s have"} no link to a browser hit, so no consent state or time applies to ${unjudged.length === 1 ? "it" : "them"}.`,
    note: "serverSendUnlinked"
  };
}
function asBrowserHits(ctx, hits) {
  const requests = new Map(ctx.requests);
  for (const h of hits) {
    const request = requests.get(h.requestId);
    if (!request) continue;
    const own = { ...request };
    delete own.captured;
    requests.set(h.requestId, own);
  }
  return { ...ctx, requests, index: judgeIndex(ctx.hits, requests) };
}
function probableHits(ctx, rule) {
  const probable = ctx.hits.filter((h) => h.via?.confidence === "probable" && viaHitOf(h, ctx.index) !== void 0);
  return rule ? probable.filter((h) => matchesFilter(h, { ...rule.filter, consent: {} }, ctx)) : probable;
}
function passRestsOnProbableLink(ctx, passes, rule) {
  const probable = probableHits(ctx, rule);
  if (probable.length === 0) return false;
  if (!rule) return !passes(asBrowserHits(ctx, probable));
  return placementsChange(ctx, rule, [], probable, true);
}
function failureRestsOnProbableLink(ctx, passes, rule) {
  const probable = probableHits(ctx, rule);
  if (probable.length === 0) return false;
  const ids = new Set(probable.map((h) => h.id));
  const leftOut = () => passes({ ...ctx, hits: ctx.hits.filter((h) => !ids.has(h.id)) });
  if (!rule) return passes(asBrowserHits(ctx, probable)) || leftOut();
  return placementsChange(ctx, rule, [], probable, false);
}
function scopedHits(rule, ctx) {
  const anywhere = (h) => ctx.anywhere?.has(h.id) ?? false;
  let hits = ctx.hits.filter((h) => matchesFilter(h, anywhere(h) ? { ...rule.filter, consent: {} } : rule.filter, ctx));
  const total2 = hits.length;
  const narrowed = [];
  if (rule.before) {
    hits = hits.filter((h) => anywhere(h) || isBeforeConsent(h, ctx));
    narrowed.push("before consent");
  }
  if (rule.inEpoch) {
    const selector = rule.inEpoch;
    hits = hits.filter((h) => anywhere(h) || inEpoch(h, selector, ctx));
    narrowed.push(`in epoch(${selector})`);
  }
  const windowStart = ruleWindowStart(rule, ctx);
  if (windowStart && "message" in windowStart) return windowStart;
  if (windowStart) {
    const { at: start, text: text2 } = windowStart;
    hits = hits.filter((h) => {
      if (anywhere(h)) return true;
      const at = judgedAt(h, ctx.index);
      return at !== void 0 && at >= start;
    });
    narrowed.push(text2);
  }
  return { hits, total: total2, narrowed };
}
var scopedIds = (rule, ctx) => {
  const scope = scopedHits(rule, ctx);
  return new Set("hits" in scope ? scope.hits.map((h) => h.id) : []);
};
function evaluateRuleHits(rule, ctx) {
  if (rule.tag) {
    const window2 = ruleWindowStart(rule, ctx);
    if (window2 && "message" in window2) return window2;
    return evaluateTagRule(rule, { reports: ctx.tagReports, expected: ctx.expectedTags, window: window2, serverContainerRan: ctx.serverContainerRan, serverContainerIdle: ctx.serverContainerIdle, rejectCell: ctx.rejectCell });
  }
  if (rule.cookie) return evaluateCookieRule(rule, rule.cookie, ctx);
  if (rule.dataLayer) return evaluatePushRuleIn(rule, ctx);
  const scope = scopedHits(rule, ctx);
  if ("message" in scope) return scope;
  const { hits, total: total2, narrowed } = scope;
  const where2 = narrowed.length ? ` ${narrowed.join(", ")}` : "";
  const vacuous = rule.before ? vacuousBeforeConsent(rule, ctx) : void 0;
  if (rule.body) return evaluateBodyRule(rule, rule.body, hits, where2, total2, vacuous);
  const ids = hits.map((h) => h.id);
  const found = `found ${hits.length} matching hit${hits.length === 1 ? "" : "s"}${narrowed.length ? ` (${total2} before narrowing)` : ""}`;
  if (rule.kind === "mustNot") {
    return {
      pass: hits.length === 0,
      evidence: ids,
      message: (hits.length === 0 ? `Expected no matching hits${where2}, found none.` : `Expected no matching hits${where2}, ${found}.`) + (vacuous ? ` ${vacuous}` : "")
    };
  }
  const count2 = rule.count ?? { op: ">=", n: 1 };
  const pass = countHolds(count2, hits.length);
  const message = `Expected ${describeCount(count2)} matching hits${where2}, ${found}.${vacuous ? ` ${vacuous}` : ""}`;
  if (pass && rule.hashesMatch && hits.length > 0) {
    const check = checkHashes(hits, ctx);
    if (check.pass) return { pass: true, evidence: check.evidence, message: `${message} ${check.message}` };
    const matched = `${hits.length} hit${hits.length === 1 ? "" : "s"} matched ${describeSelector(rule.filter)}${where2}`;
    const headline = check.headline ?? (countHolds(count2, 0) ? UNMATCHED_HEADLINE : `Expected ${describeCount(count2)} hits matching all conditions, found 0.`);
    return { pass: false, evidence: check.evidence, message: `${headline} ${matched}, but identity.hashesMatch failed: ${check.message}` };
  }
  return { pass, evidence: ids, message, ...countNeedsMore(count2, hits.length) && { absent: true } };
}
var STUB_NO_COOKIES = "stub mode: stubbed endpoints set no cookies";
function cookieSightings(matchers2, ctx) {
  const out = [];
  const wanted = (name) => matchers2.some((m) => m.test(name));
  for (const response of ctx.responses) {
    const request = ctx.requests.get(response.requestId);
    const t = request?.t;
    const host = request && hostOf2(request.url);
    for (const name of response.setCookieNames) if (wanted(name)) out.push({ name, evidence: response.requestId, t, source: "Set-Cookie", ...host && { host } });
  }
  for (const checkpoint of ctx.checkpoints)
    for (const cookie of checkpoint.cookies) if (wanted(cookie.name)) out.push({ name: cookie.name, evidence: checkpoint.id, t: checkpoint.t, source: `checkpoint "${checkpoint.label}"` });
  return out;
}
function hostOf2(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return void 0;
  }
}
function domainMatches(host, cookieDomain) {
  const domain = cookieDomain.replace(/^\./, "").toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}
var STORAGE_MARGIN_MS = 50;
var STORED_RANK = { stored: 3, notStored: 2, alreadySet: 1, unknown: 0 };
function storedState(sighting, ctx) {
  if (sighting.t === void 0 || !sighting.host) return "unknown";
  const t = sighting.t;
  const host = sighting.host;
  const holds = (c) => c.cookies.some((k) => k.name === sighting.name && domainMatches(host, k.domain));
  const before = ctx.checkpoints.filter((c) => c.t !== void 0 && c.t < t).sort((a, b) => b.t - a.t)[0];
  if (before && holds(before)) return "alreadySet";
  const later = ctx.checkpoints.filter((c) => c.t !== void 0 && c.t > t + STORAGE_MARGIN_MS);
  if (later.length === 0) return "unknown";
  return later.some(holds) ? "stored" : "notStored";
}
var STORED_TEXT = { stored: "stored by the browser", notStored: "no later checkpoint has it", alreadySet: "the cookie was already set before this response" };
function storageText(sightings, ctx) {
  const byName2 = /* @__PURE__ */ new Map();
  for (const sighting of sightings.filter((x) => x.source === "Set-Cookie")) {
    const state = storedState(sighting, ctx);
    const previous = byName2.get(sighting.name);
    if (previous === void 0 || STORED_RANK[state] > STORED_RANK[previous]) byName2.set(sighting.name, state);
  }
  const named = (want) => [...byName2].filter(([, state]) => state === want).map(([name]) => guardFieldName(name)).sort();
  const stored = named("stored");
  const notStored = named("notStored");
  const alreadySet = named("alreadySet");
  const groups = [
    { state: "stored", names: stored, mixed: "stored by the browser" },
    { state: "notStored", names: notStored, mixed: "no later checkpoint has" },
    { state: "alreadySet", names: alreadySet, mixed: "the cookie was already set before this response" }
  ];
  const present = groups.filter((g) => g.names.length);
  if (!present.length) return void 0;
  const text2 = present.length === 1 ? STORED_TEXT[present[0].state] : present.map((g) => `${g.mixed}: ${listNames(g.names)}`).join("; ");
  return { text: text2, notStored: notStored.length > 0 };
}
function beforeConsentAt(t, ctx) {
  const epoch = epochForHit(ctx.epochs, t, ctx.grace);
  return !epoch || epoch === ctx.epochs[0] && epoch.label === "undecided";
}
function inEpochAt(t, selector, ctx) {
  const epoch = epochForHit(ctx.epochs, t, ctx.grace);
  if (selector === "undecided") return !epoch || epoch.label === "undecided";
  if (!epoch) return false;
  if (selector.startsWith("label=")) return epoch.label === selector.slice("label=".length);
  if (selector === "granted" || selector === "denied") return (epoch.outcome ?? epoch.label) === selector;
  return stateMatches(epoch.state, selector);
}
function evaluateCookieRule(rule, patterns, ctx) {
  let sightings = cookieSightings(patterns.map((p) => globToRegExp(p)), ctx);
  const total2 = sightings.length;
  const narrowed = [];
  const windowStart = ruleWindowStart(rule, ctx);
  if (windowStart && "message" in windowStart) return windowStart;
  const timed = rule.before || rule.inEpoch || windowStart !== void 0;
  const unplaced = timed ? sightings.filter((s) => s.t === void 0) : [];
  if (timed) sightings = sightings.filter((s) => s.t !== void 0);
  const keep = (test) => {
    sightings = sightings.filter((s) => test(s.t));
  };
  if (rule.before) {
    keep((t) => beforeConsentAt(t, ctx));
    narrowed.push("before consent");
  }
  if (rule.inEpoch) {
    const selector = rule.inEpoch;
    keep((t) => inEpochAt(t, selector, ctx));
    narrowed.push(`in epoch(${selector})`);
  }
  if (windowStart) {
    keep((t) => t >= windowStart.at);
    narrowed.push(windowStart.text);
  }
  const where2 = narrowed.length ? ` ${narrowed.join(", ")}` : "";
  const headerNames = new Set(sightings.filter((s) => s.source === "Set-Cookie").map((s) => s.name));
  sightings = sightings.filter((s) => s.source === "Set-Cookie" || !headerNames.has(s.name));
  const evidence = [...new Set(sightings.map((s) => s.evidence))];
  const wantedCount = rule.kind === "must" ? { op: ">=", n: 1 } : { op: "=", n: 0 };
  const low = countHolds(wantedCount, sightings.length);
  if (low !== countHolds(wantedCount, sightings.length + unplaced.length)) {
    return {
      pass: false,
      evidence: unplaced.map((s) => s.evidence),
      message: `cannot evaluate: ${unplaced.length} matching cookie${unplaced.length === 1 ? "" : "s"} in a checkpoint with no time${where2}.`
    };
  }
  const names = [...new Set(sightings.map((s) => guardFieldName(s.name)))].sort();
  const sources = [...new Set(sightings.map((s) => s.source))];
  const headerOnly = sources.length === 1 && sources[0] === "Set-Cookie";
  const requests = new Set(sightings.map((s) => s.evidence)).size;
  const storage = sightings.length ? storageText(sightings, ctx) : void 0;
  const count2 = headerOnly ? `${requests} request${requests === 1 ? "" : "s"}` : `${total2} before narrowing`;
  const found = sightings.length ? `found ${listNames(names)} from ${sources.join(" and ")} (${count2})${storage ? `; ${storage.text}` : ""}${sources.some((s) => s !== "Set-Cookie") ? ". A checkpoint shows the cookie was present then, not when it was set" : ""}` : `found no matching cookie (${total2} before narrowing)`;
  const expected = rule.kind === "must" ? `Expected a matching cookie${where2}` : `Expected no matching cookie${where2}`;
  const stubbed = low && rule.kind === "mustNot" && ctx.networkMode === "stub";
  return {
    pass: low,
    evidence,
    message: `${expected}, ${found}.${stubbed ? ` ${STUB_NO_COOKIES}` : ""}`,
    ...stubbed && { note: "stubNoCookies" },
    ...storage?.notStored && { note: "cookieNotStored" }
  };
}
function evaluatePushRuleIn(rule, ctx) {
  const windowStart = ruleWindowStart(rule, ctx);
  if (windowStart && "message" in windowStart) return windowStart;
  const narrowed = [];
  if (rule.before) narrowed.push("before consent");
  if (rule.inEpoch) narrowed.push(`in epoch(${rule.inEpoch})`);
  if (windowStart) narrowed.push(windowStart.text);
  const inScope2 = (t) => (!rule.before || beforeConsentAt(t, ctx)) && (!rule.inEpoch || inEpochAt(t, rule.inEpoch, ctx)) && (!windowStart || t >= windowStart.at);
  const hookIncomplete = ctx.flags.some(
    (f) => (f.kind === "dataLayerIncomplete" || f.kind === "dataLayerNotHooked") && (f.recordIds.length === 0 || f.recordIds.some((id) => loaderReachesScope(ctx.requests.get(id), ctx, inScope2, windowStart?.at)))
  );
  return evaluatePushRule(rule, { pushes: ctx.dataLayerEvents, inScope: inScope2, where: narrowed.length ? ` ${narrowed.join(", ")}` : "", hookIncomplete });
}
function loaderReachesScope(loader, ctx, inScope2, windowStartAt) {
  if (!loader) return true;
  const navigations = navigationTimes({ requests: ctx.requests, visits: ctx.visits }, loader.frame);
  const start = Math.max(-Infinity, ...navigations.filter((t) => t <= loader.t));
  const end = Math.min(Infinity, ...navigations.filter((t) => t > loader.t));
  const candidates2 = [start, loader.t, windowStartAt, ...ctx.epochs.flatMap((e) => [e.startT, e.startT - ctx.grace])].filter(
    (t) => t !== void 0 && t >= start && t < end
  );
  return candidates2.some(inScope2);
}
var NOT_RECORDED = "cannot evaluate: field names not recorded";
var BODY_CUT = "cannot evaluate: body not fully recorded";
var VENDOR_IGNORE = { ga4: GA4_BODY_ONLY_IGNORE, meta: META_BODY_ONLY_IGNORE, "meta-capi": META_CAPI_BODY_ONLY_IGNORE, "meta-gateway": META_GATEWAY_BODY_ONLY_IGNORE, "meta-sgtm": META_SGTM_BODY_ONLY_IGNORE, "pinterest-capi": PINTEREST_CAPI_BODY_ONLY_IGNORE, sgtm: SGTM_BODY_ONLY_IGNORE };
function listNames(names) {
  return names.length > MAX_NAMES ? `${names.slice(0, MAX_NAMES).join(", ")} and ${names.length - MAX_NAMES} more` : names.join(", ");
}
function cannotEvaluate(unreadable2, where2) {
  const notRecorded = unreadable2.some((h) => !h.fields);
  return {
    pass: false,
    evidence: unreadable2.map((h) => h.id),
    message: `${notRecorded ? NOT_RECORDED : BODY_CUT}: ${unreadable2.length} selected hit${unreadable2.length === 1 ? "" : "s"}${where2}.`,
    note: notRecorded ? "fieldsNotRecorded" : "cannotEvaluateBody"
  };
}
function nestedNames(plain, hits) {
  const wanted = new Set(plain);
  const found = /* @__PURE__ */ new Set();
  for (const hit of hits)
    for (const field of hit.fields ?? []) if (field.includes(".") && wanted.has(field.slice(field.lastIndexOf(".") + 1))) found.add(guardFieldName(field));
  return [...found].sort();
}
function evaluateBodyRule(rule, body, selected, where2, total2, vacuous) {
  const tail = vacuous ? ` ${vacuous}` : "";
  const narrowed = `${selected.length} selected hit${selected.length === 1 ? "" : "s"}${where2}`;
  if (body.has) {
    const matchers2 = body.has.map(fieldGlob);
    const unreadable3 = [];
    const matching = [];
    for (const hit of selected) {
      if (!hit.fields) {
        unreadable3.push(hit);
        continue;
      }
      const names2 = hit.fields.filter((f) => matchers2.some((m) => m.test(f)));
      if (names2.length) matching.push({ hit, names: names2 });
      else if (hit.fieldsComplete === false) unreadable3.push(hit);
    }
    const count2 = rule.kind === "must" ? rule.count ?? { op: ">=", n: 1 } : { op: "=", n: 0 };
    const low = countHolds(count2, matching.length);
    const undecided = Array.from({ length: unreadable3.length }, (_, k) => countHolds(count2, matching.length + k + 1)).some((holds) => holds !== low);
    if (undecided) return cannotEvaluate(unreadable3, where2);
    const names = [...new Set(matching.flatMap((m) => m.names))].sort();
    const evidence = matching.map((m) => m.hit.id);
    const found = matching.length ? `found ${matching.length} hit${matching.length === 1 ? "" : "s"} with body.has fields: ${listNames(names)}` : "found no hit with the body.has fields";
    const expected = rule.kind === "must" ? `Expected ${describeCount(count2)} hits with body.has fields${where2}` : `Expected no hit with body.has fields${where2}`;
    const nested = matching.length ? [] : nestedNames(body.has.filter((n) => !n.includes("*")), selected);
    const nestedText = nested.length ? `; no top-level match; nested fields with this name: ${listNames(nested)}` : "";
    return { pass: low, evidence, ...rule.kind === "must" && countNeedsMore(count2, matching.length) && { absent: true }, message: `${expected}, ${found} (${total2} before narrowing)${nestedText}.${tail}`, ...nested.length && { note: "nestedNameOnly" } };
  }
  const only = body.only;
  const allowed = [...only, ...body.ignore ?? []].map(fieldGlob);
  if (rule.kind === "must") {
    const count2 = rule.count ?? { op: ">=", n: 1 };
    if (!countHolds(count2, selected.length))
      return { pass: false, evidence: selected.map((h) => h.id), message: `Expected ${describeCount(count2)} matching hits${where2}, found ${selected.length}.${tail}`, ...countNeedsMore(count2, selected.length) && { absent: true } };
  }
  const unreadable2 = [];
  const offenders = [];
  for (const hit of selected) {
    if (!hit.fields) {
      unreadable2.push(hit);
      continue;
    }
    const vendorIgnore = VENDOR_IGNORE[hit.vendor] ?? [];
    const outside = hit.fields.filter((f) => !allowed.some((m) => m.test(f)) && !matchesIgnoreList(f, vendorIgnore));
    if (outside.length) offenders.push({ hit, outside });
    else if (hit.fieldsComplete === false) unreadable2.push(hit);
  }
  if (offenders.length) {
    const lines = offenders.slice(0, MAX_LISTED8).map((o) => `${o.hit.id} has fields outside body.only: ${listNames(o.outside)} (${o.outside.length} of ${o.hit.fields.length})`);
    const more = offenders.length > MAX_LISTED8 ? ` and ${offenders.length - MAX_LISTED8} more hits` : "";
    return { pass: false, evidence: offenders.map((o) => o.hit.id), message: `${lines.join("; ")}${more}.${tail}` };
  }
  if (unreadable2.length) return cannotEvaluate(unreadable2, where2);
  return { pass: true, evidence: selected.map((h) => h.id), message: `All ${narrowed} have only fields allowed by body.only.${tail}` };
}
function describeSelector(filter) {
  const parts = [
    filter.vendor && "vendor",
    filter.event && "event",
    filter.host && "host",
    filter.transport && "transport",
    filter.page && "page",
    filter.outcome && "outcome",
    filter.sentBy && "sentBy",
    Object.keys(filter.ids).length > 0 && "ids",
    Object.keys(filter.params).length > 0 && "params",
    Object.keys(filter.consent).length > 0 && "consent"
  ].filter((p) => !!p);
  if (parts.length === 0) return "the selector";
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
function vacuousBeforeConsent(rule, ctx) {
  const vendors = rule.filter.vendor;
  if (!vendors || vendors.some((v) => GOOGLE_VENDORS.has(v))) return void 0;
  const first = ctx.epochs[0];
  const state = first?.label === "undecided" ? first.state : void 0;
  const blocked = consentFields.filter((f) => {
    const want = rule.filter.consent[f];
    return want !== void 0 && (state?.[f] ?? "unknown") !== want;
  });
  if (!blocked.length) return void 0;
  return `This rule cannot match: before consent, ${vendors.join(", ")} hits take the undecided state, where ${blocked.join(", ")} is not ${rule.filter.consent[blocked[0]]}.`;
}
function matchesFilter(hit, f, ctx) {
  if (f.vendor && !f.vendor.includes(hit.vendor)) return false;
  if (f.event && (hit.event === null || !f.event.includes(hit.event))) return false;
  const effective = effectiveConsent(hit, ctx);
  for (const field of consentFields) {
    const want = f.consent[field];
    if (want && effective[field] !== want) return false;
  }
  for (const [name, want] of Object.entries(f.ids)) {
    const have = idValue(hit, name, ctx);
    const compared = name.endsWith(".matchesIdentity");
    const present = compared ? have === true : have !== void 0 && have !== false;
    const absent = compared ? have === false : !present;
    if (want === "present") {
      if (!present) return false;
    } else if (want === "absent") {
      if (!absent) return false;
    } else if (String(have) !== want) return false;
  }
  if (f.page) {
    if (hit.page === null) return false;
    if ("equals" in f.page ? hit.page !== f.page.equals : !new RegExp(f.page.matches).test(hit.page)) return false;
  }
  if (f.sentBy && ctx.serverHitIds.has(hit.id) !== (f.sentBy === "server")) return false;
  if (f.transport && !f.transport.includes(hit.transport)) return false;
  for (const [name, want] of Object.entries(f.params)) if (hit.params[name] !== want) return false;
  if (f.host || f.outcome) {
    const request = ctx.requests.get(hit.requestId);
    if (!request) return false;
    if (f.host && !hostForms(request.url).some((form) => f.host.includes(form))) return false;
    if (f.outcome && !f.outcome.includes(request.outcome)) return false;
  }
  return true;
}
function idValue(hit, name, ctx) {
  if (name === "hashes") return Object.values(hit.ids.hashes ?? {}).some((h) => h.present);
  if (Object.hasOwn(hit.ids, name)) {
    const flat = hit.ids[name];
    if (typeof flat !== "object") return flat;
  }
  const [head, field, prop, ...rest] = name.split(".");
  if (head !== "hashes" || !field || rest.length) return void 0;
  const hash = hit.ids.hashes && Object.hasOwn(hit.ids.hashes, field) ? hit.ids.hashes[field] : void 0;
  if (!hash) return void 0;
  if (prop === void 0) return hash.present;
  return prop === "matchesIdentity" ? hash.matchesIdentity ?? capiMatchesIdentity(hit, field, ctx.identity) : void 0;
}
function hostForms(url) {
  try {
    const { host, hostname: hostname2 } = new URL(url);
    return [host, hostname2, hostname2.replace(/^\[|\]$/g, "")];
  } catch {
    return [""];
  }
}
function revokes(prev, next) {
  if (next.label === "withdrawn") return true;
  const before = prev.state;
  const after = next.state;
  return !!before && !!after && consentFields.some((f) => before[f] === "granted" && after[f] === "denied");
}
function epochForHit(epochs, t, graceMs = DEFAULT_GRACE_MS) {
  let found;
  epochs.forEach((e, i) => {
    const start = i === 0 ? e.label === "undecided" ? -Infinity : e.startT : revokes(epochs[i - 1], e) ? e.startT : e.startT - graceMs;
    if (t >= start) found = e;
  });
  return found;
}
function judgeIndex(hits, requests) {
  return {
    hits: new Map(hits.map((h) => [h.id, h])),
    requests: requests instanceof Map ? requests : new Map(requests.map((r) => [r.id, r]))
  };
}
function isServerHit(hit, index) {
  return index.requests.get(hit.requestId)?.captured === "serverContainer";
}
function viaHitOf(hit, index) {
  if (!hit.via || !isServerHit(hit, index)) return void 0;
  const via = index.hits.get(hit.via.hitId);
  return via && !isServerHit(via, index) ? via : void 0;
}
function isUnlinkedServerHit(hit, index) {
  return isServerHit(hit, index) && !viaHitOf(hit, index);
}
function judgedAt(hit, index) {
  if (!isServerHit(hit, index)) return hit.t;
  return viaHitOf(hit, index)?.t;
}
function epochOf(hit, ctx) {
  const t = judgedAt(hit, ctx.index);
  return t === void 0 ? void 0 : epochForHit(ctx.epochs, t, ctx.grace);
}
function onlyProbableServerHits(evidence, ctx) {
  return evidence.length > 0 && evidence.every((id) => {
    const hit = ctx.index.hits.get(id);
    return hit?.via?.confidence === "probable" && viaHitOf(hit, ctx.index) !== void 0;
  });
}
function settleServerSends(pass, evidence, severity, note, timeJudged, ctx) {
  if (!pass && note === "serverSendUnlinked") return { severity: "warn", note };
  if (note || !timeJudged) return { severity, note };
  const judged = evidence.filter((id) => {
    const hit = ctx.index.hits.get(id);
    return !hit || !isUnlinkedServerHit(hit, ctx.index);
  });
  if (!onlyProbableServerHits(judged, ctx)) return { severity, note };
  if (judged.length < evidence.length && !pass) return { severity: "warn", note: "serverSendUnlinked" };
  return { severity: pass ? severity : "warn", note: "serverSendProbableLink" };
}
function effectiveConsent(hit, ctx) {
  return effectiveConsentAt(hit, ctx.epochs, ctx.grace, ctx.index);
}
function effectiveConsentAt(hit, epochs, graceMs, index) {
  const t = index ? judgedAt(hit, index) : hit.t;
  if (t === void 0) return { analytics: "unknown", ads: "unknown", adUserData: "unknown", adPersonalization: "unknown" };
  const source = index && viaHitOf(hit, index) || hit;
  const base2 = epochForHit(epochs, t, graceMs)?.state;
  const own = GOOGLE_VENDORS.has(source.vendor) && consentFields.some((f) => source.consent[f] !== "unknown");
  const pick2 = (f) => {
    if (own) return source.consent[f];
    return base2 ? base2[f] : "unknown";
  };
  return {
    analytics: pick2("analytics"),
    ads: pick2("ads"),
    adUserData: pick2("adUserData"),
    adPersonalization: pick2("adPersonalization")
  };
}
function stateMatches(state, selector) {
  if (selector === "undecided") return false;
  if (selector === "granted" || selector === "denied") {
    const known = consentFields.map((f) => state[f]).filter((v) => v !== "unknown");
    return known.length > 0 && known.every((v) => v === selector);
  }
  const [field, value] = selector.split("=");
  return state[field] === value;
}
function inUndecidedEpoch(hit, ctx) {
  if (isUnlinkedServerHit(hit, ctx.index)) return false;
  const epoch = epochOf(hit, ctx);
  return !epoch || epoch.label === "undecided";
}
function isBeforeConsent(hit, ctx) {
  if (isUnlinkedServerHit(hit, ctx.index)) return false;
  const epoch = epochOf(hit, ctx);
  return !epoch || epoch === ctx.epochs[0] && epoch.label === "undecided";
}
function inEpoch(hit, selector, ctx) {
  if (isUnlinkedServerHit(hit, ctx.index)) return false;
  if (selector === "undecided") return inUndecidedEpoch(hit, ctx);
  if (selector.startsWith("label=")) return epochOf(hit, ctx)?.label === selector.slice("label=".length);
  if ((selector === "granted" || selector === "denied") && !GOOGLE_VENDORS.has(hit.vendor)) {
    const epoch = epochOf(hit, ctx);
    return (epoch?.outcome ?? epoch?.label) === selector;
  }
  return stateMatches(effectiveConsent(hit, ctx), selector);
}
var UNMATCHED_HEADLINE = "Expected every hashed identity value to match the run identity.";
var EMAIL_PARAM = /^(?:em|ud\[em\]|hashedEmail|sha256_email_address|user_data\.email_address)$/;
var PHONE_PARAM = /^(?:ph|ud\[ph\]|hashedPhone|sha256_phone_number|user_data\.phone_number)$/;
var FIELD_PARAMS = {
  "user_data.first_name": (i) => i.firstName,
  "user_data.last_name": (i) => i.lastName,
  "user_data.street": (i) => i.address1,
  "user_data.city": (i) => i.city,
  "user_data.postal_code": (i) => i.zip,
  "user_data.country": (i) => i.country
};
var FIELD_LABELS = {
  "user_data.first_name": "first name",
  "user_data.last_name": "last name",
  "user_data.street": "street",
  "user_data.city": "city",
  "user_data.postal_code": "postal code",
  "user_data.country": "country"
};
function fieldLabel(name) {
  return EMAIL_PARAM.test(name) ? "email" : PHONE_PARAM.test(name) ? "phone" : FIELD_LABELS[name] ?? name;
}
function joinLabels(labels) {
  const all = [...labels];
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0] ?? "";
}
var PLAIN_ADDRESS_PARAMS = /* @__PURE__ */ new Set(["user_data.city", "user_data.postal_code", "user_data.country"]);
var PLAIN_ADDRESS_VENDORS = /* @__PURE__ */ new Set(["sgtm"]);
var HASH_REQUIRED_VENDORS = /* @__PURE__ */ new Set(["meta-capi"]);
var DIGEST_SHAPE = /^(?:[0-9a-f]{64}|[A-Za-z0-9+/_-]{43}=?)$/i;
function allForms(h) {
  return [h.hex, h.base64, h.base64url];
}
function identityParamName(vendor, name) {
  return vendor === "meta-capi" ? metaCapiBaseParam(name) : name;
}
function hashJudge(identity) {
  const emailHashes = new Set(allForms(hashEmail(identity.email)));
  const phone = hashPhone(identity.phone);
  const phoneHashes = /* @__PURE__ */ new Set([...allForms(phone), ...allForms(sha256(identity.phone.replace(/\D/g, "")))]);
  const plain = /* @__PURE__ */ new Set([identity.email.toLowerCase(), identity.phone.toLowerCase(), identity.phone.replace(/\D/g, "")]);
  const extra = identity.extra ?? [];
  return (vendor, rawName, value) => {
    const name = identityParamName(vendor, rawName);
    const field = FIELD_PARAMS[name]?.(identity);
    const accepted = field === void 0 ? [] : [field, ...extra];
    const known = EMAIL_PARAM.test(name) ? emailHashes : PHONE_PARAM.test(name) ? phoneHashes : field !== void 0 ? fieldHashes(...accepted) : void 0;
    if (!known || !value) return void 0;
    if (PLAIN_ADDRESS_PARAMS.has(name) && PLAIN_ADDRESS_VENDORS.has(vendor) && !DIGEST_SHAPE.test(value)) return "plain";
    if (known.has(value)) return "match";
    const typed = value.trim().toLowerCase();
    if (plain.has(typed) || accepted.some((v) => v.trim().toLowerCase() === typed)) return "unhashed";
    return PLAIN_ADDRESS_PARAMS.has(name) && HASH_REQUIRED_VENDORS.has(vendor) && !DIGEST_SHAPE.test(value) ? "plainRequired" : "wrong";
  };
}
function capiMatchesIdentity(hit, field, identity) {
  const base2 = Object.hasOwn(META_CAPI_PARAM_NAMES, field) ? META_CAPI_PARAM_NAMES[field] : void 0;
  if (hit.vendor !== "meta-capi" || !identity || !base2) return null;
  const judge3 = hashJudge(identity);
  const verdicts2 = Object.entries(hit.params).filter(([name]) => metaCapiBaseParam(name) === base2).map(([name, value]) => judge3(hit.vendor, name, value)).filter((v) => v !== void 0);
  return verdicts2.length === 0 ? null : verdicts2.every((v) => v === "match");
}
function checkHashes(hits, ctx) {
  const identity = ctx.identity;
  if (!identity) {
    return {
      pass: false,
      evidence: hits.map((h) => h.id),
      headline: "Expected every hashed identity value to match the run identity, but it could not be checked.",
      message: "no run identity was given, so the hashes could not be checked."
    };
  }
  const judge3 = hashJudge(identity);
  const withHash = [];
  const wrong = [];
  const unhashed = [];
  const plainRequired = [];
  const wrongFields = /* @__PURE__ */ new Set();
  const wrongParams = /* @__PURE__ */ new Set();
  const matchedFields = /* @__PURE__ */ new Set();
  const unhashedFields = /* @__PURE__ */ new Set();
  const plainRequiredFields = /* @__PURE__ */ new Set();
  const plainRequiredVendors = /* @__PURE__ */ new Set();
  const plainAddressFields = /* @__PURE__ */ new Set();
  const uncheckedFields = /* @__PURE__ */ new Set();
  for (const hit of hits) {
    let seen = false;
    let bad2 = false;
    let raw = false;
    let plainHit = false;
    if (hit.vendor === "meta") {
      for (const id of Object.keys(hit.ids)) if (id !== "hashedEmail" && id !== "hashedPhone") uncheckedFields.add(guardFieldName(id));
    }
    for (const [name, value] of Object.entries(hit.params)) {
      const verdict = judge3(hit.vendor, name, value);
      if (!verdict) continue;
      const label = fieldLabel(identityParamName(hit.vendor, name));
      if (verdict === "plain") {
        plainAddressFields.add(label);
        continue;
      }
      if (verdict === "plainRequired") {
        plainRequiredFields.add(label);
        plainHit = true;
        continue;
      }
      seen = true;
      if (verdict === "match") {
        matchedFields.add(label);
        continue;
      }
      bad2 = true;
      if (verdict === "unhashed") {
        raw = true;
        unhashedFields.add(label);
      } else {
        wrongFields.add(label);
        wrongParams.add(name);
      }
    }
    if (seen) withHash.push(hit.id);
    if (bad2) wrong.push(hit.id);
    if (raw) unhashed.push(hit.id);
    if (plainHit) {
      plainRequired.push(hit.id);
      plainRequiredVendors.add(vendorName(hit.vendor));
    }
  }
  const several = hits.length > 1;
  const they = several ? "they" : "it";
  const of = (n) => several ? ` (${n} of ${hits.length} hits)` : "";
  if (unhashed.length) {
    return { pass: false, evidence: unhashed, headline: UNMATCHED_HEADLINE, message: `${they} carried an unhashed ${joinLabels(unhashedFields)}${of(unhashed.length)}.` };
  }
  if (wrong.length) {
    const matching = new Set([...matchedFields].filter((f) => !wrongFields.has(f)));
    const message = `the hashed ${joinLabels(wrongFields)} values ${they} carried do not match the run identity${of(wrong.length)}. Not matching: ${[...wrongParams].join(", ")}.` + (matching.size ? ` Matching: ${joinLabels(matching)}.` : "");
    return { pass: false, evidence: wrong, headline: UNMATCHED_HEADLINE, message };
  }
  if (plainRequired.length) {
    const who = joinLabels(plainRequiredVendors);
    return {
      pass: false,
      evidence: plainRequired,
      headline: UNMATCHED_HEADLINE,
      message: `${they} carried a plain ${joinLabels(plainRequiredFields)}, not a hash${of(plainRequired.length)}. ${who} ${plainRequiredVendors.size > 1 ? "take" : "takes"} these hashed.`
    };
  }
  if (!withHash.length && uncheckedFields.size) {
    return {
      pass: false,
      evidence: hits.map((h) => h.id),
      message: `${several ? "none of the hits carried a" : "the hit carried no"} hashed email or phone, only ${joinLabels(uncheckedFields)} that Tagreeve does not check.`
    };
  }
  if (!withHash.length && plainAddressFields.size) {
    return {
      pass: false,
      evidence: hits.map((h) => h.id),
      message: `${several ? "none of the hits carried a" : "the hit carried no"} hashed identity field, only plain ${joinLabels(plainAddressFields)} that Tagreeve does not check.`
    };
  }
  if (!withHash.length) {
    return {
      pass: false,
      evidence: hits.map((h) => h.id),
      message: `${several ? "none of the hits carried any" : "the hit carried no"} identity fields (no hashed or plain email, phone, name or address); matching done server side, for example by a conversions API, is not visible to Tagreeve.`
    };
  }
  return { pass: true, evidence: withHash, message: `Hashed values in ${withHash.length} hit(s) match the run identity.` };
}
function pageWithoutQuery(page2) {
  if (!page2) return "";
  try {
    const url = new URL(page2.startsWith("//") ? `http:${page2}` : page2);
    return `${url.host}${maskValuePath(url.pathname, "(other)")}`;
  } catch {
    return maskValuePath(page2.split(/[?#]/)[0].replace(/\s/g, "%20"), "(other)");
  }
}
function flagHost(flag2, ctx) {
  const urls = [ctx.requests.get(flag2.recordIds[0] ?? "")?.url, /\s(\S+)$/.exec(flag2.detail)?.[1]];
  for (const url of urls) {
    try {
      if (url) return new URL(url).hostname;
    } catch {
      continue;
    }
  }
  return "";
}
function countByHost(flags2, ctx) {
  const counts = /* @__PURE__ */ new Map();
  for (const f of flags2) {
    const host = flagHost(f, ctx) || "(unknown host)";
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  return [...counts].map(([host, n]) => `${host} x${n}`).join(", ");
}
var DEFAULT_SEVERITY = { earlyIdentifiers: "warn", consentModeSetup: "warn", consentModeOrder: "warn", consentStateMismatch: "warn", earlyIdentityPush: "warn", idHandover: "warn", doubleSend: "warn", clickIdHandover: "warn", serverContainerRejected: "warn", serverContainerSilent: "warn", serverContainerForward: "warn", tagScriptFailed: "warn", readOnlyBlocked: "warn" };
function builtInChecks(records, scenario, ctx, addResult, rejected, silent, forward) {
  const add2 = (name, pass, evidence2, message, note, timeJudged = false) => addResult(
    `builtin: ${name}`,
    pass,
    evidence2,
    message,
    scenario.options.builtins?.[name] ?? DEFAULT_SEVERITY[name] ?? "fail",
    note,
    timeJudged
  );
  const flags2 = records.filter((r) => r.type === "flag");
  if (records.some((r) => r.type === "run" && r.readOnly)) {
    const result = readOnlyBlocked(flags2);
    add2("readOnlyBlocked", result.pass, result.evidence, result.message);
  }
  const unknown = flags2.filter((f) => f.kind === "unknownDestination");
  const allow = scenario.options.allowUnknownDestination;
  const allowedHosts = Array.isArray(allow) ? allow : [];
  const isAllowed = (f) => allow === true || hostMatches(flagHost(f, ctx), allowedHosts);
  const blocked = unknown.filter((f) => !isAllowed(f));
  const allowedCount = unknown.length - blocked.length;
  add2(
    "unknownDestination",
    blocked.length === 0,
    blocked.length === 0 ? unknown.map((f) => f.id) : blocked.flatMap((f) => [f.id, ...f.recordIds]),
    blocked.length > 0 ? `Expected no requests to unknown destinations, found ${blocked.length}: ${countByHost(blocked, ctx)}.` : unknown.length > 0 ? `Unknown destinations allowed by the scenario; ${allowedCount} flagged.` : "Expected no requests to unknown destinations, found none."
  );
  const sandboxed = ctx.hits.filter((h) => isSandboxPageUrl(h.page));
  add2(
    "sandboxPageUrl",
    sandboxed.length === 0,
    sandboxed.map((h) => h.id),
    sandboxed.length === 0 ? "Expected no hit to carry a sandbox URL as its page, found none." : `Expected no hit to carry a sandbox URL as its page, found ${sandboxed.length}: ${pageWithoutQuery(sandboxed[0].page)}.`
  );
  for (const check of [deniedIdentifiersCheck, earlyIdentifiersCheck]) {
    const passes = (c) => {
      let pass = true;
      check(scenario, c, (_name, p, _evidence, _message, note) => void (pass = p || note === "serverSendUnlinked"));
      return pass;
    };
    check(
      scenario,
      ctx,
      (name, pass, evidence2, message, note) => add2(name, pass, evidence2, message, note ?? (pass && passRestsOnProbableLink(ctx, passes) ? "serverSendProbableLink" : void 0), pass || failureRestsOnProbableLink(ctx, passes))
    );
  }
  const consentMode = consentModeSetup(
    ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)),
    records.filter((r) => r.type === "dataLayerEvent")
  );
  add2("consentModeSetup", consentMode.pass, consentMode.evidence, consentMode.message);
  const order = consentModeOrder({
    dataLayer: ctx.dataLayerEvents,
    hits: ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)),
    epochs: ctx.epochs,
    epochAt: (t) => epochForHit(ctx.epochs, t, ctx.grace),
    expected: scenario.options.consentMode
  });
  if (order) add2("consentModeOrder", order.pass, order.evidence, order.message);
  const mismatch = consentStateMismatch({
    dataLayer: ctx.dataLayerEvents,
    hits: ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)),
    requests: ctx.requests,
    visits: ctx.visits
  });
  if (mismatch) add2("consentStateMismatch", mismatch.pass, mismatch.evidence, mismatch.message);
  const early = earlyIdentityPush(
    records.filter((r) => r.type === "dataLayerEvent"),
    (t) => epochForHit(ctx.epochs, t, ctx.grace),
    ctx.identity
  );
  add2("earlyIdentityPush", early.pass, early.evidence, early.message);
  const handover = idHandover(ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)), ctx.requests);
  add2("idHandover", handover.pass, handover.evidence, handover.message);
  const doubled = doubleSend({
    dataLayer: ctx.dataLayerEvents,
    hits: ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)),
    requests: ctx.requests,
    visits: ctx.visits
  });
  if (doubled) add2("doubleSend", doubled.pass, doubled.evidence, doubled.message);
  const clicks = clickIdHandover(ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)), ctx.requests);
  if (clicks) add2("clickIdHandover", clicks.pass, clicks.evidence, clicks.message);
  const real = flags2.filter((f) => f.kind === "possibleRealData");
  const flagged = new Set(real.flatMap((f) => f.recordIds));
  const scope = { siteHost: ctx.siteHost, firstPartyHosts: ctx.firstPartyHosts };
  const leaks = ctx.identity ? findForeignData(ctx.requests.values(), ctx.hits, ctx.identity, [], scope).filter((l) => !flagged.has(l.requestId)) : [];
  const allFindings = [
    ...real.map((f) => ({ detail: f.detail, data: f.realData, evidence: [f.id, ...f.recordIds], requestIds: f.recordIds })),
    ...leaks.map((l) => ({ detail: l.detail, data: { host: l.host, places: l.places, firstParty: l.firstParty }, evidence: l.evidence, requestIds: [l.requestId] }))
  ];
  const today = runDate(ctx.today);
  const exceptions = (scenario.options.exceptions ?? []).filter((e) => e.check === "possibleRealData").map((e) => ({ e, active: !exceptionExpired(e, today), matcher: exceptionMatcher(e) }));
  const taken = exceptions.map(() => []);
  const kept = [];
  const live = exceptions.flatMap((x, i) => x.active ? [{ i, matcher: x.matcher }] : []);
  const places = /* @__PURE__ */ new Map();
  const placeOf = (id) => {
    if (!places.has(id)) {
      let place;
      try {
        const url = new URL(ctx.requests.get(id)?.url ?? "");
        place = { host: url.hostname, path: url.pathname };
      } catch {
        place = void 0;
      }
      places.set(id, place);
    }
    return places.get(id);
  };
  for (const finding of allFindings) {
    const place = live.length === 0 ? void 0 : finding.requestIds.map(placeOf).find((p) => p !== void 0);
    const matching = place ? live.filter((x) => x.matcher(place)).map((x) => x.i) : [];
    for (const i of matching) taken[i].push(finding);
    if (matching.length === 0) kept.push(finding);
  }
  const findings = kept;
  const evidence = kept.flatMap((f) => f.evidence);
  const groups = groupRealData(findings);
  const shownGroups = groups.slice(0, MAX_LISTED8);
  const shown2 = shownGroups.map((g) => g.text).join("; ");
  const more = groups.length > MAX_LISTED8 ? `; and ${groups.length - MAX_LISTED8} more group${groups.length - MAX_LISTED8 === 1 ? "" : "s"}` : "";
  const landing = shownGroups.some((g) => g.firstParty) ? " A value sent to a first-party host may come from the landing URL." : "";
  const problems = findings;
  if (!ctx.identity && real.length === 0) {
    add2(
      "possibleRealData",
      false,
      [],
      "Cannot check for data that is not from the run identity: no identity was given and no possibleRealData flags exist."
    );
  } else {
    add2(
      "possibleRealData",
      problems.length === 0,
      evidence,
      problems.length === 0 ? "Expected no data that is not from the run identity, found none." : `Expected no data that is not from the run identity, found ${problems.length}: ${shown2}${more}.${landing}`
    );
  }
  ctx.exceptionReport?.push(
    ...exceptions.map(({ e, active }, i) => ({ check: e.check, host: safeHost(e.host), ...e.path === void 0 ? {} : { path: safeText(e.path) }, reason: safeText(e.reason), until: e.until, source: e.source, matches: taken[i].length, expired: !active }))
  );
  exceptions.forEach(({ e }, i) => {
    const matched = taken[i];
    if (matched.length === 0) return;
    const where2 = `${safeHost(e.host)}${e.path === void 0 ? "" : safeText(e.path)}`;
    addResult(
      "builtin: possibleRealData",
      false,
      matched.flatMap((f) => f.evidence),
      `Exception for ${where2} in force until ${e.until} (${safeText(e.reason)}) left ${matched.length} possibleRealData finding${matched.length === 1 ? "" : "s"} out of the check.`,
      "warn",
      "exception"
    );
  });
  const route = identifierRoute(records, ctx.grace, scenario.options.builtins?.identifierRoute, scenario.options.identifierRouteAllow);
  if (route) addResult("builtin: identifierRoute", route.pass, route.evidence, route.message, route.severity, route.note);
  if (rejected) {
    add2("serverContainerRejected", rejected.pass, rejected.evidence, rejected.message);
  }
  if (silent) add2("serverContainerSilent", silent.pass, silent.evidence, silent.message);
  if (forward) add2("serverContainerForward", forward.pass, forward.evidence, forward.message);
  const tagScripts = tagScriptFailed([...ctx.requests.values()], ctx.responses, scenario.options.serverHosts ?? []);
  if (tagScripts) add2("tagScriptFailed", tagScripts.pass, tagScripts.evidence, tagScripts.message);
}
var DENIABLE = ["analytics", "ads", "adUserData"];
function unlinkedWithIdentifiers(ctx) {
  return ctx.hits.filter((h) => isUnlinkedServerHit(h, ctx.index) && (!h.idFields || !h.fields || h.idFields.length > 0 || h.fieldsComplete === false));
}
function judgedBySendTime(hit, ctx) {
  if (epochForHit(ctx.epochs, hit.t, ctx.grace)?.label !== "granted") return false;
  const state = effectiveConsentAt(hit, ctx.epochs, ctx.grace);
  if (consentFields.some((f) => state[f] === "denied")) return false;
  const own = GOOGLE_VENDORS.has(hit.vendor) && consentFields.some((f) => hit.consent[f] !== "unknown");
  return !own || consentFields.every((f) => hit.consent[f] === "granted");
}
function unjudgedIdentifiers(ctx) {
  return unlinkedWithIdentifiers(ctx).filter((h) => !judgedBySendTime(h, ctx));
}
function sendTimeNote(ctx) {
  const n = unlinkedWithIdentifiers(ctx).filter((h) => judgedBySendTime(h, ctx)).length;
  if (n === 0) return "";
  return ` ${n} unlinked server hit${n === 1 ? "" : "s"} judged by ${n === 1 ? "its" : "their"} send time (granted).`;
}
function cannotJudgeUnlinked(hits, when) {
  const n = hits.length;
  return {
    evidence: hits.map((h) => h.id),
    message: `Cannot evaluate: ${n} server container hit${n === 1 ? " has" : "s have"} no link to a browser hit and carr${n === 1 ? "ies" : "y"} identifiers, so no consent state applies to ${n === 1 ? "it" : "them"} ${when}.`
  };
}
function identifierClasses(vendor, idFields, fields2, extra) {
  const classes = new Map(idFields.map((n) => [n, identifierClass(n, vendor)]));
  for (const n of fields2) if (!classes.has(n) && extra.some((re) => re.test(n))) classes.set(n, "analytics");
  return classes;
}
function deniedIdentifiersCheck(scenario, ctx, add2) {
  const extra = (scenario.options.identifierFields ?? []).map(globToRegExp);
  const leaking = [];
  const unreadable2 = [];
  const found = /* @__PURE__ */ new Map();
  for (const hit of ctx.hits) {
    const state = effectiveConsent(hit, ctx);
    if (!DENIABLE.some((f) => state[f] === "denied")) continue;
    if (!hit.idFields || !hit.fields) {
      unreadable2.push(hit);
      continue;
    }
    const classes = identifierClasses(hit.vendor, hit.idFields, hit.fields, extra);
    let flagged = false;
    for (const [name, cls] of classes) {
      const signal = identifierSignal(cls, state);
      if (signal.value !== "denied") continue;
      flagged = true;
      const key = `${hit.vendor}\0${signal.field}`;
      found.set(key, (found.get(key) ?? /* @__PURE__ */ new Set()).add(name));
    }
    if (flagged) leaking.push(hit);
    else if (hit.fieldsComplete === false) unreadable2.push(hit);
  }
  if (leaking.length > 0) {
    const groups = [...found].map(([key, names]) => {
      const [vendor, signal] = key.split("\0");
      return `${vendor} ${listNames([...names].sort())} (${signal} denied)`;
    });
    const shown2 = groups.slice(0, MAX_LISTED8).join(", ");
    const more = groups.length > MAX_LISTED8 ? `, and ${groups.length - MAX_LISTED8} more` : "";
    const cut = unreadable2.length > 0 ? ` ${unreadable2.length} more hit${unreadable2.length === 1 ? "" : "s"} could not be read.` : "";
    const unjudged = unjudgedIdentifiers(ctx);
    add2(
      "deniedIdentifiers",
      false,
      [...leaking.map((h) => h.id), ...unjudged.map((h) => h.id)],
      `${leaking.length} hit${leaking.length === 1 ? " carries" : "s carry"} identifiers while consent is denied: ${shown2}${more}.${cut}${unjudged.length > 0 ? ` ${cannotJudgeUnlinked(unjudged, "for denied consent").message}` : ""}`
    );
  } else if (unreadable2.length > 0) {
    const unjudged = unjudgedIdentifiers(ctx);
    const notRecorded = unreadable2.some((h) => !h.idFields || !h.fields);
    add2(
      "deniedIdentifiers",
      false,
      [...unreadable2.map((h) => h.id), ...unjudged.map((h) => h.id)],
      `${notRecorded ? NOT_RECORDED : BODY_CUT}: ${unreadable2.length} hit${unreadable2.length === 1 ? "" : "s"} sent while consent is denied.${unjudged.length > 0 ? ` ${cannotJudgeUnlinked(unjudged, "for denied consent").message}` : ""}`,
      notRecorded ? "fieldsNotRecorded" : "cannotEvaluateBody"
    );
  } else if (unjudgedIdentifiers(ctx).length > 0) {
    const unjudged = unjudgedIdentifiers(ctx);
    const { evidence, message } = cannotJudgeUnlinked(unjudged, "for denied consent");
    add2("deniedIdentifiers", false, evidence, message, "serverSendUnlinked");
  } else {
    add2("deniedIdentifiers", true, [], `Expected no identifiers on hits sent while consent is denied, found none.${sendTimeNote(ctx)}`);
  }
}
function earlyIdentifiersCheck(scenario, ctx, add2) {
  const extra = (scenario.options.identifierFields ?? []).map(globToRegExp);
  const early = [];
  const unreadable2 = [];
  const found = /* @__PURE__ */ new Map();
  for (const hit of ctx.hits) {
    if (!isBeforeConsent(hit, ctx)) continue;
    if (!hit.idFields || !hit.fields) {
      unreadable2.push(hit);
      continue;
    }
    const state = effectiveConsent(hit, ctx);
    let flagged = false;
    for (const [name, cls] of identifierClasses(hit.vendor, hit.idFields, hit.fields, extra)) {
      const signal = identifierSignal(cls, state);
      if (signal.value !== "unknown") continue;
      flagged = true;
      const key = `${hit.vendor}\0${signal.field}`;
      found.set(key, (found.get(key) ?? /* @__PURE__ */ new Set()).add(name));
    }
    if (flagged) early.push(hit);
    else if (hit.fieldsComplete === false) unreadable2.push(hit);
  }
  const hitsWord = (n) => `hit${n === 1 ? "" : "s"}`;
  if (early.length > 0) {
    const groups = [...found].map(([key, names]) => {
      const [vendor, signal] = key.split("\0");
      return `${vendor} ${listNames([...names].sort())} (${signal} unknown)`;
    });
    const shown2 = groups.slice(0, MAX_LISTED8).join(", ");
    const more = groups.length > MAX_LISTED8 ? `, and ${groups.length - MAX_LISTED8} more` : "";
    const cut = unreadable2.length > 0 ? ` ${unreadable2.length} more ${hitsWord(unreadable2.length)} could not be read.` : "";
    const unjudged = unjudgedIdentifiers(ctx);
    add2(
      "earlyIdentifiers",
      false,
      [...early.map((h) => h.id), ...unjudged.map((h) => h.id)],
      `${early.length} ${hitsWord(early.length)} ${early.length === 1 ? "carries" : "carry"} identifiers before the consent answer: ${shown2}${more}.${cut}${unjudged.length > 0 ? ` ${cannotJudgeUnlinked(unjudged, "before the consent answer").message}` : ""}`
    );
  } else if (unreadable2.length > 0) {
    const unjudged = unjudgedIdentifiers(ctx);
    const notRecorded = unreadable2.some((h) => !h.idFields || !h.fields);
    add2(
      "earlyIdentifiers",
      false,
      [...unreadable2.map((h) => h.id), ...unjudged.map((h) => h.id)],
      `${notRecorded ? NOT_RECORDED : BODY_CUT}: ${unreadable2.length} ${hitsWord(unreadable2.length)} sent before the consent answer.${unjudged.length > 0 ? ` ${cannotJudgeUnlinked(unjudged, "before the consent answer").message}` : ""}`,
      notRecorded ? "fieldsNotRecorded" : "cannotEvaluateBody"
    );
  } else if (unjudgedIdentifiers(ctx).length > 0) {
    const unjudged = unjudgedIdentifiers(ctx);
    const { evidence, message } = cannotJudgeUnlinked(unjudged, "before the consent answer");
    add2("earlyIdentifiers", false, evidence, message, "serverSendUnlinked");
  } else {
    add2("earlyIdentifiers", true, [], `Expected no identifiers on hits sent before the consent answer, found none.${sendTimeNote(ctx)}`);
  }
}
function siteHostOf(run) {
  try {
    return run?.site ? new URL(run.site).hostname || void 0 : void 0;
  } catch {
    return void 0;
  }
}
function identityOf(run) {
  const id = run?.identity;
  if (!id) return void 0;
  const fields2 = ["firstName", "lastName", "email", "phone", "address1", "city", "zip", "country"];
  const values = id;
  return fields2.every((f) => typeof values[f] === "string") ? id : void 0;
}
function globMatches(parts, text2) {
  if (parts.length === 1) return parts[0] === text2;
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (text2.length < first.length + last.length || !text2.startsWith(first) || !text2.endsWith(last)) return false;
  let at = first.length;
  const end = text2.length - last.length;
  for (let i = 1; i < parts.length - 1; i++) {
    const found = text2.indexOf(parts[i], at);
    if (found < 0 || found + parts[i].length > end) return false;
    at = found + parts[i].length;
  }
  return true;
}
function exceptionMatcher(exception) {
  const parts = exception.path?.split("*");
  return ({ host, path }) => hostMatches(host, [exception.host]) && (parts === void 0 || globMatches(parts, path));
}
function safeHost(host) {
  const wildcard = host.startsWith("*.");
  const shown2 = requestHost(`http://${wildcard ? host.slice(2) : host}/`) ?? OTHER_NAME;
  return wildcard ? `*.${shown2}` : shown2;
}
function safeText(text2) {
  const reads = (t) => valueKinds(t).size > 0 || valueKinds(t.replaceAll("-", ".")).size > 0 || valueKinds(t.replace(/\s+/g, "")).size > 0;
  const hasValue = text2.split(/[\s/]+/).some((part) => part !== "" && (isValueSegment(part) || reads(part)));
  return hasValue || reads(text2) ? OTHER_NAME : text2;
}
function pathOf(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}
var ASSET_TYPES = /* @__PURE__ */ new Set(["image", "script", "stylesheet", "font", "media"]);
var HASH_FILE_SEGMENT = /\/[0-9a-f]{64}\.[a-z0-9]{1,5}(?=$|\/)/gi;
var NAMED_HASH_IN_SEGMENT = /(?<=\/[^/=;]+[-_.])[0-9a-f]{64}(?=\.[a-z0-9]{1,8}(?:$|\/))/gi;
var NAMED_HASH_NOT_GIF = /(?<=\/[^/=;]+[-_.])[0-9a-f]{64}(?=\.(?!gif(?:$|\/))[a-z0-9]{1,8}(?:$|\/))/gi;
var NAMED_HASH_TYPES = /* @__PURE__ */ new Set(["script", "stylesheet", "font", "media", "fetch", "xhr"]);
var NAMED_HASH_IN_FOLDER = /(?<=\/[^/=;]+[-_.])[0-9a-f]{64}(?=\/)/gi;
var NAMED_HASH_FOLDER_TYPES = /* @__PURE__ */ new Set(["script", "stylesheet", "font"]);
var HEX64 = /^[0-9a-f]{64}$/i;
var isObject7 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function blankOperation(op) {
  if (!isObject7(op)) return;
  for (const key of Object.keys(op)) {
    if (/^(?:id|sha256hash)$/i.test(key) && typeof op[key] === "string" && HEX64.test(op[key])) op[key] = "";
  }
  const extensions = typeof op.extensions === "string" ? parseJson(op.extensions) : op.extensions;
  if (isObject7(extensions) && isObject7(extensions.persistedQuery)) {
    const pq = extensions.persistedQuery;
    if (typeof pq.sha256Hash === "string" && HEX64.test(pq.sha256Hash)) pq.sha256Hash = "";
    if (typeof op.extensions === "string") op.extensions = JSON.stringify(extensions);
  }
}
function parseJson(text2) {
  try {
    return JSON.parse(text2);
  } catch {
    return void 0;
  }
}
function blankedJson(text2) {
  const parsed = parseJson(text2);
  if (parsed === void 0 || typeof parsed !== "object" || parsed === null) return text2;
  for (const op of Array.isArray(parsed) ? parsed : [parsed]) blankOperation(op);
  return JSON.stringify(parsed);
}
function blankedExtensions(text2) {
  const parsed = parseJson(text2);
  if (parsed === void 0) return text2;
  const wrapper = { extensions: parsed };
  blankOperation(wrapper);
  return JSON.stringify(wrapper.extensions);
}
function blankedParams(params) {
  const out = new URLSearchParams();
  const blanked = /* @__PURE__ */ new Set();
  for (const [key, value] of params) {
    const name = key.toLowerCase();
    if ((name === "id" || name === "sha256hash") && HEX64.test(value) && !blanked.has(name)) {
      blanked.add(name);
      out.append(key, "");
    } else if (key === "extensions") out.append(key, blankedExtensions(value));
    else out.append(key, value);
  }
  return out;
}
function withoutPersistedQueryIds(url, postData) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { url, postData };
  }
  if (!/\/graphql/i.test(parsed.pathname)) return { url, postData };
  if (!/persisted/i.test(parsed.pathname) && !/persistedQuery/.test(parsed.search + postData)) return { url, postData };
  parsed.search = blankedParams(parsed.searchParams).toString();
  let body = postData;
  if (/^\s*[[{]/.test(postData)) body = blankedJson(postData);
  else if (postData.includes("=")) body = blankedParams(new URLSearchParams(postData)).toString();
  return { url: parsed.href, postData: body };
}
var PREFETCH_FILE_TYPES = [
  [/\.m?js$/i, "script"],
  [/\.css$/i, "stylesheet"],
  [/\.(?:woff2?|ttf|otf)$/i, "font"]
];
function loadType(request, pathname) {
  if (request.resourceType !== "other" || request.method !== "GET") return request.resourceType;
  const key = Object.keys(request.headers).find((name) => name.toLowerCase() === "sec-purpose");
  if (key === void 0 || !/^prefetch/i.test(request.headers[key].trim())) return request.resourceType;
  return PREFETCH_FILE_TYPES.find(([ext]) => ext.test(pathname))?.[1] ?? request.resourceType;
}
function scannedUrls(request, url, isHit) {
  try {
    const parsed = new URL(url);
    const maskNamed = (type2) => {
      if (isHit) return;
      if (NAMED_HASH_TYPES.has(type2)) parsed.pathname = parsed.pathname.replace(NAMED_HASH_IN_SEGMENT, "");
      else if (type2 === "image") parsed.pathname = parsed.pathname.replace(NAMED_HASH_NOT_GIF, "");
    };
    maskNamed(request.resourceType);
    if (ASSET_TYPES.has(request.resourceType)) parsed.pathname = parsed.pathname.replace(HASH_FILE_SEGMENT, "/");
    const stable = parsed.href;
    const type = loadType(request, parsed.pathname);
    if (type !== request.resourceType) {
      maskNamed(type);
      if (ASSET_TYPES.has(type)) parsed.pathname = parsed.pathname.replace(HASH_FILE_SEGMENT, "/");
    }
    if (!isHit && NAMED_HASH_FOLDER_TYPES.has(type)) parsed.pathname = parsed.pathname.replace(NAMED_HASH_IN_FOLDER, (m) => "_".repeat(m.length));
    return { stable, scan: parsed.href };
  } catch {
    return { stable: url, scan: url };
  }
}
function queryOf(url) {
  const start = url.indexOf("?");
  if (start < 0) return "";
  const end = url.indexOf("#", start);
  return url.slice(start + 1, end < 0 ? void 0 : end);
}
function rawHostIsFirstParty(url, { siteHost, firstPartyHosts = [] }) {
  if (siteHost === void 0 && firstPartyHosts.length === 0) return false;
  try {
    const { hostname: hostname2 } = new URL(url);
    return hostname2 !== "" && isFirstPartyHost(hostname2, siteHost ?? "", firstPartyHosts);
  } catch {
    return false;
  }
}
function requestHost(url) {
  try {
    const { hostname: hostname2 } = new URL(url);
    if (!hostname2) return void 0;
    const before = hostname2.split(".").slice(0, -2).join(".");
    const kinds = valueKinds(before);
    const dottedBefore = valueKinds(before.replaceAll("-", "."));
    const masked = kinds.has("email") || kinds.has("phone") || dottedBefore.has("email") || dottedBefore.has("phone") ? [OTHER_NAME, ...hostname2.split(".").slice(-2).map((label) => isValueSegment(label) ? OTHER_NAME : label)].join(".") : hostname2.split(".").map((label) => isValueSegment(label) ? OTHER_NAME : label).join(".");
    const left = valueKinds(masked);
    if (left.has("email") || left.has("phone")) return OTHER_NAME;
    const dotted = valueKinds(masked.replaceAll("-", "."));
    if (dotted.has("email") || dotted.has("phone")) return OTHER_NAME;
    const labels = hostname2.split(".");
    if (!/\d/.test(masked) || !labels.some((label) => label.includes("-") && isValueSegment(label))) return masked;
    const opened = labels.map((label) => isValueSegment(label) && !label.includes("-") ? OTHER_NAME : label).join(".");
    const openedKinds = valueKinds(opened.replaceAll("-", "."));
    return openedKinds.has("email") || openedKinds.has("phone") ? OTHER_NAME : masked;
  } catch {
    return void 0;
  }
}
function pathSegments(url) {
  try {
    return new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    return [];
  }
}
var BINARY_CONTENT_TYPE = /^(?:application\/(?:octet-stream|gzip|x-gzip|zip|zlib|x-protobuf|protobuf|grpc|msgpack|x-msgpack)|image\/(?!svg\+xml)[^;\s]+|audio\/[^;\s]+|video\/[^;\s]+)\s*(?:;|$)/i;
var BINARY_SHARE = 0.1;
var BINARY_MIN_LENGTH = 16;
function headersSayBinary(headers) {
  const header = (name) => Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1]?.trim().toLowerCase() ?? "";
  const encoding = header("content-encoding");
  if (encoding !== "" && encoding !== "identity") return true;
  return BINARY_CONTENT_TYPE.test(header("content-type"));
}
function isBinaryBody(headers, body) {
  if (headersSayBinary(headers)) return true;
  return isBinaryText(body);
}
function isBinaryText(body) {
  if (body.length < BINARY_MIN_LENGTH) return false;
  return binaryShare(body) >= BINARY_SHARE;
}
function leafTexts(text2) {
  const out = [];
  const isJson = /^\s*[{[]/.test(text2);
  if (!isJson) {
    for (const segment of text2.split("&")) {
      const eq = segment.indexOf("=");
      if (eq < 0 || eq === segment.length - 1) continue;
      const rawName = segment.slice(0, eq).replace(/\[\]|%5B%5D/gi, "");
      const [decoded] = new URLSearchParams(segment).keys();
      out.push({ text: `${rawName}${segment.slice(eq)}`, where: decoded ? guardFieldName(decoded) : "the body", leaf: true });
    }
    return out;
  }
  const { entries, parsed } = bodyEntries({ postData: text2 });
  if (parsed) {
    for (const { name, value } of entries) {
      const path = name.split(".");
      path[path.length - 1] = path[path.length - 1].replace(/\[\]/g, "");
      const where2 = guardFieldName(name);
      if (path.length > 1) out.push({ text: path.slice(0, -1).join("."), where: where2, leaf: true, name: true });
      out.push({ text: `${path[path.length - 1]}=${value}`, where: where2, leaf: true });
    }
  }
  return out;
}
function withoutBinaryParts(split, wholeIsBinary) {
  const cut = (part) => wholeIsBinary && isBinaryBody(part.headers, part.body);
  return split.chunks.map(({ raw, part }) => part && cut(part) ? raw.slice(0, part.bodyStart) : raw).join(`--${split.boundary}`);
}
function withoutBinaryLines(body) {
  if (!isBinaryText(body)) return body;
  return body.split(/(?<=\n)/).filter((line) => !isBinaryText(line.replace(/\r?\n$/, ""))).join("");
}
function bodyTexts(headers, body) {
  if (body === "" || headersSayBinary(headers)) return [];
  const split = splitMultipart(body, headers);
  if (split?.parts.length) {
    const wholeIsBinary = isBinaryText(body);
    const named = split.parts.flatMap((part) => {
      const name = multipartPartName(part);
      if (wholeIsBinary && isBinaryBody(part.headers, part.body)) return [];
      return name === void 0 ? leafTexts(part.body) : [{ text: `${name}=${part.body}`, where: guardFieldName(name), leaf: true }];
    });
    return [{ text: withoutBinaryParts(split, wholeIsBinary), where: "the body" }, ...named];
  }
  const isJson = /^\s*[{[]/.test(body) && bodyEntries({ postData: body }).parsed;
  if (!isJson && /[\r\n]/.test(body.trim())) {
    const lines = body.split(/\r?\n/).filter((line) => line.trim() !== "" && !isBinaryText(line));
    return [{ text: withoutBinaryLines(body), where: "the body" }, ...lines.flatMap(leafTexts)];
  }
  return isBinaryText(body) ? [] : [{ text: body, where: "the body" }, ...leafTexts(body)];
}
var JSON_ESCAPES = { n: "\n", r: "\r", t: "	", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };
function jsonUnescaped(text2) {
  return text2.replace(/\\(?:u([0-9a-f]{4})|(.))/gi, (m, hex, ch) => hex ? String.fromCharCode(parseInt(hex, 16)) : JSON_ESCAPES[ch] ?? m);
}
function percentLayers(text2) {
  const layers = [text2];
  for (let i = 0; i < 4; i++) {
    const next = text2.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
    if (next === text2) break;
    layers.push(text2 = next);
  }
  return layers;
}
function bodyForms(raw) {
  const stripped2 = raw.replace(/\[\]|%5B%5D/gi, "");
  const textForms = new Set(percentLayers(stripped2).flatMap((layer) => [layer, jsonUnescaped(layer)]));
  const decoded = [...textForms].flatMap((form) => readings(form)).filter((form) => !textForms.has(form));
  return { textForms, decoded };
}
function isEdgeShift(a, b, bodies) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (!long.includes(short)) return false;
  let sawLong = false;
  const ok = bodies.every(({ textForms, decoded }) => {
    return [...textForms, ...decoded].every((text2) => {
      if (text2.includes(long)) {
        if (textForms.has(text2)) sawLong = true;
      } else if (textForms.has(text2)) return true;
      const covered = [];
      for (let i = text2.indexOf(long); i >= 0; i = text2.indexOf(long, i + 1)) covered.push([i, i + long.length]);
      for (let i = text2.indexOf(short); i >= 0; i = text2.indexOf(short, i + 1)) {
        if (!covered.some(([from, to]) => i >= from && i + short.length <= to)) return false;
      }
      return true;
    });
  });
  return ok && sawLong;
}
function mergeEdgeReadings(found, bodies) {
  const best = (f) => Math.min(...f.where.values());
  const valueOf4 = (key, kind) => key.slice(kind.length + 1);
  const fields2 = [...found].filter(([, f]) => best(f) < 2 && !f.urlOnly);
  let forms;
  for (const [key, f] of [...found]) {
    if (best(f) < 2 || [...f.where.keys()].some((w) => w !== "the body")) continue;
    const value = valueOf4(key, f.kind);
    const twin = fields2.find(([k, other]) => other.kind === f.kind && isEdgeShift(valueOf4(k, other.kind), value, forms ??= bodies.map(bodyForms)));
    if (!twin) continue;
    for (const [w, tier] of f.where) twin[1].where.set(w, Math.min(tier, twin[1].where.get(w) ?? tier));
    found.delete(key);
  }
}
var PLUGIN_EVENT_ID = /^ob3_plugin-set_[0-9a-f]{64}$/i;
function isPluginEventIdField(vendor, name, value) {
  return PLUGIN_EVENT_ID.test(value) && (vendor === "meta" && name === "eid" || vendor === "meta-gateway" && name === "event_id");
}
function decodedForm(text2) {
  try {
    return decodeURIComponent(text2.replace(/\+/g, " "));
  } catch {
    return text2;
  }
}
function blankedEidPairs(text2) {
  return text2.split("&").map((pair) => {
    const eq = pair.indexOf("=");
    return eq > 0 && decodedForm(pair.slice(0, eq)) === "eid" && PLUGIN_EVENT_ID.test(decodedForm(pair.slice(eq + 1))) ? pair.slice(0, eq + 1) : pair;
  }).join("&");
}
function blankedTopLevelEventId(body) {
  let depth = 0;
  let lastKey;
  let out = "";
  for (let i = 0; i < body.length; ) {
    const ch = body[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < body.length && body[j] !== '"') j += body[j] === "\\" ? 2 : 1;
      const token = body.slice(i, j + 1);
      let value;
      try {
        value = JSON.parse(token);
      } catch {
        return body;
      }
      const isValue = depth === 1 && lastKey !== void 0;
      if (isValue && lastKey === "event_id" && typeof value === "string" && PLUGIN_EVENT_ID.test(value)) out += '""';
      else out += token;
      if (depth === 1 && !isValue && /^\s*:/.test(body.slice(j + 1))) lastKey = value;
      else if (isValue) lastKey = void 0;
      i = j + 1;
      continue;
    }
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") depth--;
    else if (ch === "," && depth === 1) lastKey = void 0;
    else if (depth === 1 && lastKey !== void 0 && !/[\s:]/.test(ch)) lastKey = void 0;
    out += ch;
    i++;
  }
  return out;
}
function withoutPluginEventId(url, postData, headers, vendors) {
  if (!vendors) return { url, postData };
  let nextUrl = url;
  let nextBody = postData;
  if (vendors.has("meta")) {
    const start = url.indexOf("?");
    if (start >= 0) {
      const query = queryOf(url);
      nextUrl = url.slice(0, start + 1) + blankedEidPairs(query) + url.slice(start + 1 + query.length);
    }
    const split = postData === "" ? null : splitMultipart(postData, headers);
    if (split?.parts.length) {
      nextBody = split.chunks.map(({ raw, part }) => {
        if (!part || multipartPartName(part) !== "eid" || !PLUGIN_EVENT_ID.test(part.body)) return raw;
        return raw.slice(0, part.bodyStart) + raw.slice(part.bodyStart + part.body.length);
      }).join(`--${split.boundary}`);
    } else if (!/^\s*[[{]/.test(postData) && !/[\r\n]/.test(postData.trim())) nextBody = blankedEidPairs(postData);
  }
  if (vendors.has("meta-gateway") && /^\s*\{/.test(nextBody)) nextBody = blankedTopLevelEventId(nextBody);
  return { url: nextUrl, postData: nextBody };
}
var META_ERROR_REPORT_HASH = /(?<=[?&]|%3F|%26|%253F|%2526)(hme(?:=|%3D|%253D))[0-9a-f]{64}(?![0-9a-f])/gi;
function withoutMetaBuildHash(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname.toLowerCase() !== "connect.facebook.net" || !/^\/+log\/error$/.test(parsed.pathname)) return url;
  const start = url.indexOf("?");
  if (start < 0) return url;
  const query = queryOf(url);
  return url.slice(0, start + 1) + query.replace(META_ERROR_REPORT_HASH, "$1") + url.slice(start + 1 + query.length);
}
var META_CONFIG_URL = /^https?:\/\/([^/?#\s]+)(\/signals\/config\/\d+)\?[^\s\x00-\x1f#]*$/i;
function isMetaConfigUrl(text2) {
  const m = META_CONFIG_URL.exec(text2);
  return m !== null && m[1].toLowerCase() === "connect.facebook.net" && /^\/signals\/config\/\d+$/.test(m[2]);
}
function blankedConfigValue(text2) {
  if (!isMetaConfigUrl(text2)) return text2;
  const cut = text2.indexOf("?") + 1;
  return text2.slice(0, cut) + text2.slice(cut).replace(/(^|&)(hme=)[0-9a-fA-F]{64}(?=&|$)/g, (_, lead, name) => `${lead}${name}${"x".repeat(64)}`);
}
var CONFIG_JSON_START = /^\s*[[{"]/;
function withDecodedChanges(raw, value, next) {
  const starts = [];
  for (let i = 0; i < raw.length; i += raw[i] === "\\" ? raw[i + 1] === "u" ? 6 : 2 : 1) starts.push(i);
  starts.push(raw.length);
  if (starts.length - 1 !== value.length || next.length !== value.length) return raw;
  const chars = raw.split("");
  for (let k = 0; k < value.length; k++) {
    if (value[k] === next[k]) continue;
    if (starts[k + 1] - starts[k] !== 1) return raw;
    chars[starts[k]] = next[k];
  }
  return chars.join("");
}
function blankedConfigJson(text2) {
  if (!CONFIG_JSON_START.test(text2) || !/hme/i.test(text2)) return text2;
  try {
    JSON.parse(text2);
  } catch {
    return text2;
  }
  return text2.replace(/"((?:[^"\\]|\\.)*)"(\s*:)?/g, (literal, body, key) => {
    if (key || !/hme/i.test(body)) return literal;
    const value = JSON.parse(`"${body}"`);
    const asJson = blankedConfigJson(value);
    const next = asJson !== value ? asJson : blankedConfigValue(value);
    return next === value ? literal : `"${withDecodedChanges(body, value, next)}"`;
  });
}
function blankedJsonLines(text2) {
  const parts = text2.replace(/\r?\n$/, "").split(/(\r?\n)/);
  if (parts.length < 3) return void 0;
  for (let i = 0; i < parts.length; i += 2) {
    try {
      JSON.parse(parts[i]);
    } catch {
      return void 0;
    }
  }
  const trailing = /\r?\n$/.exec(text2)?.[0] ?? "";
  return parts.map((part, i) => i % 2 === 0 ? blankedConfigJson(part) : part).join("") + trailing;
}
function blankedConfigPairs(text2) {
  return text2.split("&").map((pair) => {
    const eq = pair.indexOf("=");
    return eq <= 0 || !/^[\w.[\]%+-]+$/.test(pair.slice(0, eq)) ? pair : pair.slice(0, eq + 1) + blankedConfigValue(pair.slice(eq + 1));
  }).join("&");
}
function isFormContentType(headers) {
  const key = Object.keys(headers).find((name) => name.toLowerCase() === "content-type");
  return key !== void 0 && /^\s*application\/x-www-form-urlencoded\s*(;|$)/i.test(headers[key]);
}
function withoutMetaConfigHash(url, postData, headers) {
  let nextUrl = url;
  const hash = url.indexOf("#");
  const end = hash < 0 ? url.length : hash;
  const start = url.indexOf("?");
  if (start >= 0 && start < end) {
    const whole = blankedConfigValue(url.slice(0, end));
    nextUrl = (whole !== url.slice(0, end) ? whole : url.slice(0, start + 1) + blankedConfigPairs(queryOf(url))) + url.slice(end);
  }
  if (postData === "" || !/hme/i.test(postData)) return { url: nextUrl, postData };
  let nextBody = postData;
  const split = splitMultipart(postData, headers);
  const lines = split?.parts.length ? void 0 : blankedJsonLines(postData);
  if (split?.parts.length) {
    nextBody = split.chunks.map(({ raw, part }) => {
      if (!part || multipartPartName(part) === void 0 || /\bfilename\*?=/i.test(part.headers["content-disposition"] ?? "")) return raw;
      const asJson = blankedConfigJson(part.body);
      const blanked = asJson !== part.body ? asJson : blankedConfigValue(part.body);
      return raw.slice(0, part.bodyStart) + blanked + raw.slice(part.bodyStart + part.body.length);
    }).join(`--${split.boundary}`);
  } else if (lines !== void 0) nextBody = lines;
  else if (CONFIG_JSON_START.test(postData)) nextBody = blankedConfigJson(postData);
  else if (isFormContentType(headers) && !/[\r\n]/.test(postData.trim())) nextBody = blankedConfigPairs(postData);
  return { url: nextUrl, postData: nextBody };
}
function findForeignData(requests, hits, identity, dataLayerEvents = [], options = {}) {
  const byRequest = /* @__PURE__ */ new Map();
  const slot = (key, stepId) => {
    let entry = byRequest.get(key);
    if (!entry) byRequest.set(key, entry = { texts: [], stable: [], hitIds: [], stepId });
    return entry;
  };
  const vendorsByRequest = /* @__PURE__ */ new Map();
  for (const hit of hits) {
    const set = vendorsByRequest.get(hit.requestId) ?? /* @__PURE__ */ new Set();
    set.add(hit.vendor);
    vendorsByRequest.set(hit.requestId, set);
  }
  for (const event of dataLayerEvents) {
    const entry = slot(event.id, event.stepId);
    entry.push = true;
    const body = JSON.stringify(event.args);
    entry.texts.push({ text: body, where: "the body" }, ...leafTexts(body));
    for (const t of entry.texts) entry.stable.push(t);
  }
  const hitRequests = new Set(hits.map((h) => h.requestId));
  for (const request of requests) {
    if (request.resourceType === "script" && isLibraryLoadPath(pathOf(request.url))) continue;
    const persisted = withoutPersistedQueryIds(request.url, request.postData ?? "");
    const { stable: url, scan: scanUrl } = scannedUrls(request, persisted.url, hitRequests.has(request.id));
    const entry = slot(request.id, request.stepId);
    entry.host = requestHost(request.url);
    entry.firstParty = rawHostIsFirstParty(request.url, options);
    const requestTexts = (u, body) => {
      const innerByName = /* @__PURE__ */ new Map();
      for (const { name, kind, text: text2 } of encodedQueryValues(u)) {
        const inner = kind === "path" ? leafTexts(text2.slice(text2.indexOf("?") + 1)) : leafTexts(text2);
        const key = guardFieldName(name);
        innerByName.set(key, [...innerByName.get(key) ?? [], ...inner]);
      }
      return [
        ...[u, ...pathSegments(u)].map((text2) => ({ text: text2, where: "the URL" })),
        ...leafTexts(queryOf(u)).map((t) => {
          const inner = encodedQueryValues(`https://x.example/?${t.text}`).length > 0 ? innerByName.get(t.where) : void 0;
          return { ...t, url: true, ...inner ? { inner } : {} };
        }),
        ...bodyTexts(request.headers, body)
      ];
    };
    const pluginBlanked = withoutPluginEventId(scanUrl, persisted.postData, request.headers, vendorsByRequest.get(request.id));
    const blanked = withoutMetaConfigHash(withoutMetaBuildHash(pluginBlanked.url), pluginBlanked.postData, request.headers);
    const rawTexts = requestTexts(url, persisted.postData);
    for (const t of rawTexts) entry.stable.push(t);
    for (const t of blanked.url === url && blanked.postData === persisted.postData ? rawTexts : requestTexts(blanked.url, blanked.postData)) entry.texts.push(t);
  }
  for (const hit of hits) {
    const entry = slot(hit.requestId, hit.stepId);
    entry.hitIds.push(hit.id);
    for (const [key, value] of Object.entries(hit.params)) {
      const text2 = { text: `${key}=${value}`, where: guardFieldName(key) };
      entry.stable.push(text2);
      entry.texts.push(isPluginEventIdField(hit.vendor, key, String(value)) ? { ...text2, text: `${key}=` } : text2);
    }
  }
  const stableFrom = (entries) => findStableHashes([...entries].flatMap(([requestId, entry]) => entry.stable.map(({ text: text2 }) => ({ requestId, text: text2 }))));
  const requestStable = stableFrom([...byRequest].filter(([, entry]) => !entry.push));
  const pushStable = stableFrom(byRequest);
  const out = [];
  for (const [requestId, entry] of byRequest) {
    const found = /* @__PURE__ */ new Map();
    for (const { text: text2, where: where2, leaf, name, url, inner } of entry.texts) {
      const tier = where2 === "the URL" || where2 === "the body" ? 2 : leaf ? 1 : 0;
      for (const m of scan(text2, identity, { stableHashes: entry.push ? pushStable : requestStable })) {
        if (name && m.kind === "phone") continue;
        const key = `${m.kind}:${m.value}`;
        const seen = found.get(key) ?? { kind: m.kind, where: /* @__PURE__ */ new Map(), urlOnly: true, plain: /* @__PURE__ */ new Set() };
        if (!url && tier < 2) seen.urlOnly = false;
        seen.where.set(where2, Math.min(tier, seen.where.get(where2) ?? tier));
        if (!inner) seen.plain.add(where2);
        found.set(key, seen);
      }
    }
    if (found.size === 0) continue;
    for (const { where: outer, inner } of entry.texts) {
      if (!inner) continue;
      const named = /* @__PURE__ */ new Map();
      for (const { text: text2, where: where2, name } of inner) {
        if (where2 === "the body") continue;
        for (const m of scan(text2, identity, { stableHashes: entry.push ? pushStable : requestStable })) {
          if (name && m.kind === "phone") continue;
          const key = `${m.kind}:${m.value}`;
          if (!found.get(key)?.where.has(outer)) continue;
          named.set(key, (named.get(key) ?? /* @__PURE__ */ new Set()).add(where2));
        }
      }
      for (const [key, names] of named) {
        const seen = found.get(key);
        const tier = seen.where.get(outer);
        if (!seen.plain.has(outer)) seen.where.delete(outer);
        for (const n of names) seen.where.set(n, Math.min(tier, seen.where.get(n) ?? tier));
      }
    }
    mergeEdgeReadings(
      found,
      entry.texts.filter((t) => t.where === "the body" && !t.leaf).map((t) => t.text)
    );
    const kinds = [...new Set([...found.values()].map((f) => f.kind))].join(", ");
    const places = /* @__PURE__ */ new Set();
    for (const { where: where2 } of found.values()) {
      const best = Math.min(...where2.values());
      for (const [w, tier] of where2) if (tier === best) places.add(w);
    }
    const shown2 = [...places].map((w) => entry.push && w === "the body" ? "the push" : w).sort();
    const in_ = shown2.length > 5 ? `${shown2.slice(0, 5).join(", ")} and ${shown2.length - 5} more` : shown2.join(", ");
    const step = entry.stepId ? ` in step ${entry.stepId}` : "";
    out.push({
      source: entry.push ? "push" : "request",
      requestId,
      detail: `${entry.push ? "dataLayer push" : "request"} ${requestId}${step} carries ${found.size} ${kinds} value(s) that are not from the run identity, in ${in_}${entry.host ? ` at ${entry.host}` : ""}`,
      evidence: [requestId, ...entry.hitIds, ...entry.stepId ? [entry.stepId] : []],
      ...entry.host === void 0 || entry.push ? {} : { host: entry.host },
      places: shown2,
      firstParty: !entry.push && entry.firstParty === true
    });
  }
  return out;
}

// packages/expect/src/state-table.ts
var EVENT_NAME2 = /^[\w.:-]+(?: [\w.:-]+)*$/;
var byName = (x, y) => x < y ? -1 : x > y ? 1 : 0;
var MAX_EVENT_WORDS = 6;
var MAX_EVENT_DIGITS = 3;
function spacedNameOk(name) {
  if (name.includes("@") || (name.match(/\d/g)?.length ?? 0) > MAX_EVENT_DIGITS) return false;
  if (name.split(" ").length > MAX_EVENT_WORDS) return false;
  const words2 = name.split(/[ .:]/).filter(Boolean);
  for (let i = 0; i < words2.length; i++) {
    for (let j = i + 1; j <= words2.length; j++) {
      const span = words2.slice(i, j).join("");
      if (isValueSegment(span)) return false;
      const kinds = valueKinds(span);
      if (kinds.has("email") || kinds.has("phone")) return false;
    }
  }
  return true;
}
function guardName(name, isEvent = false) {
  if (isEvent && (name.length > 64 || !EVENT_NAME2.test(name))) return OTHER_NAME;
  if (isEvent && /[ :]/.test(name)) return spacedNameOk(name) ? name : OTHER_NAME;
  return guardFieldName(name) === name && !isValueSegment(name) ? name : OTHER_NAME;
}
function idNames(ids) {
  const names = [];
  for (const [name, value] of Object.entries(ids)) {
    if (value === true) names.push(guardName(name));
    else if (name === "hashes" && value && typeof value === "object") {
      for (const [hash, h] of Object.entries(value)) if (h.present) names.push(`hashes.${guardName(hash)}`);
    }
  }
  return names;
}
function countedHits(state, run) {
  if (state === "accept") return run.hits;
  const epochs = [...run.consentEpochs].sort((a, b) => a.startT - b.startT);
  const index = judgeIndex(run.hits, run.requests);
  const grace = run.run.graceWindowMs ?? DEFAULT_GRACE_MS;
  return run.hits.filter((hit) => {
    const t = judgedAt(hit, index);
    const label = t === void 0 ? void 0 : epochForHit(epochs, t, grace)?.label;
    return state === "withdraw" ? label === "withdrawn" : label !== "granted";
  });
}
function stateTable(records) {
  const tallies = /* @__PURE__ */ new Map();
  for (const state of CONSENT_STATES) {
    for (const run of records[state] ?? []) {
      for (const hit of countedHits(state, run)) {
        const row = tallies.get(hit.vendor) ?? tallies.set(hit.vendor, {}).get(hit.vendor);
        const tally = row[state] ??= { hits: 0, events: /* @__PURE__ */ new Set(), fields: /* @__PURE__ */ new Set(), ids: /* @__PURE__ */ new Set() };
        tally.hits++;
        if (hit.event) tally.events.add(guardName(hit.event, true));
        for (const f of hit.fields ?? []) tally.fields.add(guardName(f));
        for (const id of idNames(hit.ids)) tally.ids.add(id);
      }
    }
  }
  const vendors = [];
  const vendorsNotInAccept = {};
  for (const vendor of [...tallies.keys()].sort(byName)) {
    const row = tallies.get(vendor);
    const states = {};
    const notInAccept = {};
    for (const state of CONSENT_STATES) {
      if ((records[state] ?? []).length === 0) continue;
      const tally = row[state];
      states[state] = { hits: tally?.hits ?? 0, events: [...tally?.events ?? []].sort(byName), fields: [...tally?.fields ?? []].sort(byName), ids: [...tally?.ids ?? []].sort(byName) };
      if (state === "accept" || !tally || (records.accept ?? []).length === 0) continue;
      const accept = row.accept;
      notInAccept[state] = {
        events: [...tally.events].filter((e) => !accept?.events.has(e)).sort(byName),
        fields: [...tally.fields].filter((f) => !accept?.fields.has(f)).sort(byName)
      };
      if (!accept) (vendorsNotInAccept[state] ??= []).push(vendor);
    }
    vendors.push({ vendor, states, notInAccept });
  }
  return { vendors, vendorsNotInAccept };
}

// packages/expect/src/diff.ts
var NO_EPOCH = "none";
var SERVER_UNLINKED = "server";
function diffRuns(a, b, options = {}) {
  const result = { warnings: [], added: [], removed: [], changed: [], countMismatches: [], flags: [] };
  const versionA = a.run.recordSchemaVersion ?? 0;
  const versionB = b.run.recordSchemaVersion ?? 0;
  if (versionA !== versionB) {
    result.warnings.push(
      `The runs have different record schema versions (${versionA} and ${versionB}). The diff may show changes that are only differences in the record shape.`
    );
  }
  const stepsA = stepLabels(a);
  const stepsB = stepLabels(b);
  const groupsA = groupHits(a, options);
  const groupsB = groupHits(b, options);
  const ids = [.../* @__PURE__ */ new Set([...groupsA.keys(), ...groupsB.keys()])].sort();
  for (const id of ids) {
    const ga = groupsA.get(id);
    const gb = groupsB.get(id);
    const key = (ga ?? gb).key;
    const hitsA = ga?.hits ?? [];
    const hitsB = gb?.hits ?? [];
    if (hitsA.length !== hitsB.length) result.countMismatches.push({ key, a: hitsA.length, b: hitsB.length });
    const paired = Math.min(hitsA.length, hitsB.length);
    for (let i = 0; i < paired; i++) {
      const ha = hitsA[i];
      const hb = hitsB[i];
      const consent = consentChanges(ha, hb);
      const idChanges = idPresenceChanges(ha.ids, hb.ids);
      if (consent.length || idChanges.length) {
        result.changed.push({ key, a: ref(ha, stepsA), b: ref(hb, stepsB), consent, ids: idChanges });
      }
    }
    for (const h of hitsA.slice(paired)) result.removed.push({ key, ...ref(h, stepsA) });
    for (const h of hitsB.slice(paired)) result.added.push({ key, ...ref(h, stepsB) });
  }
  result.flags = flagChanges(a, b);
  const pushesA = pushGroups(a);
  const pushesB = pushGroups(b);
  if (pushesA.length > 0 || pushesB.length > 0) {
    result.dataLayer = diffPushes(pushesA, pushesB, { acrossFrames: options.acrossFrames, epochOrder: epochOrder(b), eventMap: options.eventMap });
    result.warnings.push(...result.dataLayer.kindChanged.map(kindChangeWarning));
  }
  return result;
}
function kindChangeWarning(k) {
  return `push kind changed: ${k.event}${k.renamedFrom === void 0 ? "" : ` (renamed from ${k.renamedFrom})`}`;
}
function kindsMerged(a, b) {
  return [...a, ...b].some((g) => g.kind === void 0);
}
function neighbourEpochs(order, from, to) {
  const i = order.indexOf(from);
  const j = order.indexOf(to);
  return i >= 0 && j >= 0 && Math.abs(i - j) === 1 && order.filter((l) => l === from || l === to).length === 2;
}
function epochOrder(run) {
  return [...run.consentEpochs].sort((x, y) => x.startT - y.startT).map((e) => e.label);
}
function pushGroups(run) {
  const epochs = [...run.consentEpochs].sort((x, y) => x.startT - y.startT);
  const byEpoch = /* @__PURE__ */ new Map();
  for (const e of run.dataLayerEvents) {
    const label = epochForHit(epochs, e.t)?.label ?? NO_EPOCH;
    byEpoch.set(label, [...byEpoch.get(label) ?? [], e]);
  }
  const groups = /* @__PURE__ */ new Map();
  for (const [epoch, dataLayerEvents] of [...byEpoch].sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0)) {
    for (const step of pushShapes({ steps: run.steps, dataLayerEvents }).steps) {
      for (const shape of step.events) {
        const id = JSON.stringify([epoch, shape.event, shape.kind, shape.frame]);
        const entry = groups.get(id) ?? groups.set(id, { group: { epoch, event: shape.event, kind: shape.kind, frame: shape.frame, paths: [] }, types: /* @__PURE__ */ new Map(), classes: /* @__PURE__ */ new Map() }).get(id);
        for (const p of shape.paths) {
          const set = entry.types.get(p.path) ?? entry.types.set(p.path, /* @__PURE__ */ new Set()).get(p.path);
          for (const t of p.types) set.add(t);
          if (p.classes) {
            const classes = entry.classes.get(p.path) ?? entry.classes.set(p.path, /* @__PURE__ */ new Set()).get(p.path);
            for (const c of p.classes) classes.add(c);
          }
        }
      }
    }
  }
  return [...groups].sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0).map(([, { group, types, classes }]) => ({
    ...group,
    paths: [...types].sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0).map(([path, set]) => ({ path, types: [...set].sort(), ...classes.has(path) ? { classes: [...classes.get(path)].sort() } : {} }))
  }));
}
var withoutJoin = (g) => {
  const copy = { ...g };
  delete copy.joinedTo;
  return copy;
};
function pushNodes(groups, acrossFrames, mergeKinds) {
  const nodes = /* @__PURE__ */ new Map();
  for (const g of groups) {
    const frame = acrossFrames ? "any" : g.frame;
    const kind = mergeKinds ? void 0 : g.kind;
    const id = JSON.stringify([g.epoch, g.event, kind ?? null, frame]);
    const node = nodes.get(id) ?? { epoch: g.epoch, event: g.event, ...kind === void 0 ? {} : { kind }, frame, frames: [], types: /* @__PURE__ */ new Map(), classes: /* @__PURE__ */ new Map(), ...g.renamedFrom === void 0 ? {} : { renamedFrom: g.renamedFrom }, ...g.joinedTo === void 0 ? {} : { joinedTo: g.joinedTo } };
    if (!node.frames.includes(g.frame)) node.frames.push(g.frame);
    for (const p of g.paths) node.types.set(p.path, [.../* @__PURE__ */ new Set([...node.types.get(p.path) ?? [], ...p.types])].sort());
    for (const p of g.paths) if (p.classes) node.classes.set(p.path, [.../* @__PURE__ */ new Set([...node.classes.get(p.path) ?? [], ...p.classes])].sort());
    nodes.set(id, node);
  }
  return nodes;
}
var nodeRef = (n, renamedFrom = n.renamedFrom) => ({
  epoch: n.epoch,
  event: n.event,
  ...n.kind === void 0 ? {} : { kind: n.kind },
  frame: n.frame,
  ...renamedFrom === void 0 ? {} : { renamedFrom }
});
var epochEventId = (g) => JSON.stringify([g.epoch, g.event]);
var byEventThenEpoch = (x, y) => x.event < y.event ? -1 : x.event > y.event ? 1 : x.epoch < y.epoch ? -1 : x.epoch > y.epoch ? 1 : 0;
function pairNames(a, b, userMap, context = {}) {
  const inA = new Set(a.map(epochEventId));
  const inB = new Set(b.map(epochEventId));
  const unique = (groups) => [...new Map(groups.map((g) => [epochEventId(g), g])).values()];
  const onlyA = unique(a.filter((g) => !inB.has(epochEventId(g)))).sort(byEventThenEpoch);
  const onlyB = unique(b.filter((g) => !inA.has(epochEventId(g)))).sort(byEventThenEpoch);
  const movedNames = new Set(onlyA.map((g) => g.event).filter((n) => onlyB.some((g) => g.event === n)));
  const normalized = normalizePushGroups(a, userMap);
  const shapeOf = (groups, from, epoch, event) => JSON.stringify(
    [...pushNodes(groups.filter((_, i) => from[i].epoch === epoch && from[i].event === event), context.acrossFrames ?? false, context.mergeKinds ?? false).values()].map((n) => JSON.stringify([n.kind ?? null, n.frame, typesId(n)])).sort()
  );
  const canMove = (from, to) => neighbourEpochs(context.epochOrder ?? [], from.epoch, to.epoch) && shapeOf(normalized, a, from.epoch, from.event) === shapeOf(b, b, to.epoch, to.event);
  const taken = new Set(inA);
  const claimed = /* @__PURE__ */ new Set();
  const joined = /* @__PURE__ */ new Map();
  const joinedEpoch = /* @__PURE__ */ new Map();
  const pair = (sameEpoch) => {
    for (const from of onlyA) {
      if (joined.has(epochEventId(from)) || !sameEpoch && movedNames.has(from.event)) continue;
      const want = mappedEventName(from.event, userMap);
      const to = onlyB.find(
        (g) => !claimed.has(epochEventId(g)) && builtInEventName(g.event) === want && !taken.has(JSON.stringify([from.epoch, g.event])) && (sameEpoch ? g.epoch === from.epoch : !movedNames.has(g.event) && canMove(from, g))
      );
      if (to === void 0) continue;
      claimed.add(epochEventId(to));
      taken.add(JSON.stringify([from.epoch, to.event]));
      joined.set(epochEventId(from), to.event);
      joinedEpoch.set(epochEventId(from), to.epoch);
    }
  };
  pair(true);
  pair(false);
  const kept = keepPushGroups(a, userMap);
  return normalized.map((g, i) => {
    const recorded = a[i];
    const to = joined.get(epochEventId(recorded));
    if (to === void 0) return withoutJoin(kept[i]);
    const target = joinedEpoch.get(epochEventId(recorded));
    return { ...withoutJoin(g), event: to, renamedFrom: recorded.event, ...target === recorded.epoch ? {} : { joinedTo: target } };
  });
}
function typesId(n) {
  return JSON.stringify([...n.types].sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0));
}
function withoutEventName(n, other) {
  if (n.kind !== "object" || !n.types.has("event") || other.types.has("event")) return n;
  const types = new Map(n.types);
  types.delete("event");
  return { ...n, types };
}
function diffPushes(a, b, options = {}) {
  const result = { eventsAdded: [], eventsRemoved: [], pathsAdded: [], pathsRemoved: [], pathsMoved: [], typeChanges: [], classChanges: [], moved: [], kindChanged: [], changed: false };
  const mergeKinds = kindsMerged(a, b);
  const order = options.epochOrder ?? [];
  const na = pushNodes(pairNames(a, b, options.eventMap, { epochOrder: order, acrossFrames: options.acrossFrames, mergeKinds }), options.acrossFrames ?? false, mergeKinds);
  const nb = pushNodes(b, options.acrossFrames ?? false, mergeKinds);
  const gone = [];
  const fresh = [];
  const compare = (x, y) => {
    for (const [path, types] of y.types) {
      const before = x.types.get(path);
      if (!before) result.pathsAdded.push({ ...nodeRef(y, x.renamedFrom), path, types });
      else if (before.join() !== types.join()) result.typeChanges.push({ ...nodeRef(y, x.renamedFrom), path, a: before, b: types });
      else {
        const a2 = x.classes.get(path);
        const b2 = y.classes.get(path);
        if (a2 && b2 && a2.join() !== b2.join()) result.classChanges.push({ ...nodeRef(y, x.renamedFrom), path, a: a2, b: b2 });
      }
    }
    for (const [path, types] of x.types) if (!y.types.has(path)) result.pathsRemoved.push({ ...nodeRef(x), path, types });
    if (x.frames.slice().sort().join() !== y.frames.slice().sort().join()) {
      result.moved.push({ event: y.event, ...x.renamedFrom === void 0 ? {} : { renamedFrom: x.renamedFrom }, kind: "frame", ...y.kind === void 0 ? {} : { pushKind: y.kind }, epoch: y.epoch, from: x.frames.slice().sort().join("+"), to: y.frames.slice().sort().join("+") });
    }
  };
  for (const id of [.../* @__PURE__ */ new Set([...na.keys(), ...nb.keys()])].sort()) {
    const x = na.get(id);
    const y = nb.get(id);
    if (!x) fresh.push(y);
    else if (!y) gone.push(x);
    else compare(x, y);
  }
  const sole = (nodes, n) => [...nodes.values()].filter((o) => o.epoch === n.epoch && o.event === n.event && o.frame === n.frame).length === 1;
  for (const g of [...gone]) {
    const f = fresh.find((o) => o.epoch === g.epoch && o.event === g.event && o.frame === g.frame && g.kind !== void 0 && o.kind !== void 0 && sole(na, g) && sole(nb, o));
    if (!f) continue;
    gone.splice(gone.indexOf(g), 1);
    fresh.splice(fresh.indexOf(f), 1);
    result.kindChanged.push({ epoch: g.epoch, event: g.event, frame: g.frame, from: g.kind, to: f.kind, ...g.renamedFrom === void 0 ? {} : { renamedFrom: g.renamedFrom } });
    compare(withoutEventName(g, f), withoutEventName(f, g));
  }
  const taken = /* @__PURE__ */ new Set();
  const moveEpoch = (g, to) => {
    taken.add(to);
    result.moved.push({ event: g.event, ...g.renamedFrom === void 0 ? {} : { renamedFrom: g.renamedFrom }, kind: "epoch", ...g.kind === void 0 ? {} : { pushKind: g.kind }, frame: g.frame, from: g.epoch, to: to.epoch });
  };
  const loose2 = [];
  for (const g of gone) {
    const bound = g.joinedTo === void 0 ? void 0 : fresh.find((f) => !taken.has(f) && f.epoch === g.joinedTo && f.event === g.event && f.kind === g.kind && f.frame === g.frame);
    if (bound) moveEpoch(g, bound);
    else loose2.push(g);
  }
  for (const g of loose2) {
    const match = fresh.find(
      (f) => !taken.has(f) && f.event === g.event && f.kind === g.kind && f.frame === g.frame && typesId(f) === typesId(g) && neighbourEpochs(order, g.epoch, f.epoch)
    );
    if (!match) {
      result.eventsRemoved.push({ ...nodeRef({ ...g, renamedFrom: void 0 }), event: g.renamedFrom ?? g.event });
      continue;
    }
    moveEpoch(g, match);
  }
  for (const f of fresh) if (!taken.has(f)) result.eventsAdded.push(nodeRef(f));
  const paired = /* @__PURE__ */ new Set();
  for (const r of result.pathsRemoved) {
    const to = result.pathsAdded.find(
      (n) => !paired.has(n) && n.event === r.event && n.kind === r.kind && n.frame === r.frame && n.path === r.path && n.types.join() === r.types.join() && neighbourEpochs(order, r.epoch, n.epoch)
    );
    if (!to) continue;
    paired.add(to);
    paired.add(r);
    result.pathsMoved.push({ event: r.event, ...r.renamedFrom === void 0 ? {} : { renamedFrom: r.renamedFrom }, path: r.path, types: r.types, frame: r.frame, ...r.kind === void 0 ? {} : { pushKind: r.kind }, from: r.epoch, to: to.epoch });
  }
  result.pathsRemoved = result.pathsRemoved.filter((r) => !paired.has(r));
  result.pathsAdded = result.pathsAdded.filter((n) => !paired.has(n));
  result.changed = result.eventsAdded.length + result.eventsRemoved.length + result.pathsAdded.length + result.pathsRemoved.length + result.typeChanges.length + result.classChanges.length + result.kindChanged.length > 0;
  return result;
}
function hitShape(run, options = {}) {
  const out = [];
  const groups = groupHits(run, options);
  for (const id of [...groups.keys()].sort()) {
    const group = groups.get(id);
    const tuples = /* @__PURE__ */ new Map();
    for (const hit of group.hits) {
      const fields2 = shapeFields(hit);
      const tupleId2 = JSON.stringify(fields2);
      const tuple = tuples.get(tupleId2) ?? { ...fields2, count: 0 };
      tuple.count += 1;
      tuples.set(tupleId2, tuple);
    }
    out.push({ key: group.key, tuples: [...tuples].sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0).map(([, t]) => t) });
  }
  return out;
}
function shapeFields(hit) {
  const consent = {};
  for (const f of consentFields) consent[f] = hit.consent[f];
  for (const f of ["gcs", "gcd"]) consent[f] = hit.consent.raw[f] ?? "";
  const ids = [...idPresence(hit.ids)].filter(([, present]) => present).map(([name]) => name).sort();
  return { consent, ids };
}
var keyId = (k) => JSON.stringify([k.epoch, k.vendor, k.event, k.page ?? null]);
var groupId = (k) => JSON.stringify([k.vendor, k.event, k.page ?? null]);
var tupleId = (t) => JSON.stringify([Object.entries(t.consent).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0), t.ids]);
function sameButGcdLetters(x, y) {
  const { gcd: gx = "", ...cx } = x.consent;
  const { gcd: gy = "", ...cy } = y.consent;
  return JSON.stringify([Object.entries(cx).sort(), x.ids]) === JSON.stringify([Object.entries(cy).sort(), y.ids]) && sameGcdState(gx, gy);
}
var total = (k) => (k?.tuples ?? []).reduce((n, t) => n + t.count, 0);
function tupleCounts(k) {
  const out = /* @__PURE__ */ new Map();
  for (const t of k?.tuples ?? []) out.set(tupleId(t), (out.get(tupleId(t)) ?? 0) + t.count);
  return out;
}
function contains(big, small) {
  for (const [id, n] of small) if ((big.get(id) ?? 0) < n) return false;
  return true;
}
function surplusByIds(k, other) {
  const out = /* @__PURE__ */ new Map();
  const rest = tupleCounts(other);
  for (const t of k?.tuples ?? []) {
    const id = tupleId(t);
    const used = Math.min(rest.get(id) ?? 0, t.count);
    rest.set(id, (rest.get(id) ?? 0) - used);
    const extra = t.count - used;
    if (extra > 0) out.set(JSON.stringify(t.ids), (out.get(JSON.stringify(t.ids)) ?? 0) + extra);
  }
  return out;
}
function sameCounts(x, y) {
  return x.size === y.size && contains(x, y) && contains(y, x);
}
function findMove(epochs, order) {
  const changed = [...epochs].filter(([, e]) => total(e.a) !== total(e.b));
  if (changed.length !== 2) return void 0;
  const [[e1, v1], [e2, v2]] = changed;
  const d1 = total(v1.b) - total(v1.a);
  if (d1 + total(v2.b) - total(v2.a) !== 0) return void 0;
  const [from, to] = d1 < 0 ? [[e1, v1], [e2, v2]] : [[e2, v2], [e1, v1]];
  if (!neighbourEpochs(order, from[0], to[0])) return void 0;
  if (!contains(tupleCounts(from[1].a), tupleCounts(from[1].b))) return void 0;
  if (!contains(tupleCounts(to[1].b), tupleCounts(to[1].a))) return void 0;
  if (!sameCounts(surplusByIds(from[1].a, from[1].b), surplusByIds(to[1].b, to[1].a))) return void 0;
  return { from: from[0], to: to[0], count: Math.abs(d1) };
}
function diffShapes(a, b, options = {}) {
  const result = { added: [], removed: [], countChanges: [], gcdLetters: [], moved: [], drift: false };
  const ia = new Map(a.map((k) => [keyId(k.key), k]));
  const ib = new Map(b.map((k) => [keyId(k.key), k]));
  const groups = /* @__PURE__ */ new Map();
  for (const [side, index] of [["a", ia], ["b", ib]]) {
    for (const k of index.values()) {
      const epochs = groups.get(groupId(k.key)) ?? /* @__PURE__ */ new Map();
      epochs.set(k.key.epoch, { ...epochs.get(k.key.epoch), [side]: k });
      groups.set(groupId(k.key), epochs);
    }
  }
  const skipped = /* @__PURE__ */ new Set();
  for (const epochs of groups.values()) {
    const move = findMove(epochs, options.epochOrder ?? []);
    if (!move) continue;
    const key = (epochs.get(move.from).a ?? epochs.get(move.from).b).key;
    result.moved.push({ vendor: key.vendor, event: key.event, ...key.page === void 0 ? {} : { page: key.page }, ...move });
    for (const label of [move.from, move.to]) skipped.add(keyId({ ...key, epoch: label }));
  }
  for (const id of [.../* @__PURE__ */ new Set([...ia.keys(), ...ib.keys()])].sort()) {
    if (skipped.has(id)) continue;
    const ka = ia.get(id);
    const kb = ib.get(id);
    const key = (ka ?? kb).key;
    const ta = new Map((ka?.tuples ?? []).map((t) => [tupleId(t), t]));
    const tb = new Map((kb?.tuples ?? []).map((t) => [tupleId(t), t]));
    const lost = [...ta].map(([tid, t]) => ({ tid, t, left: tb.has(tid) ? Math.max(0, t.count - tb.get(tid).count) : t.count, covered: 0 })).filter((l) => l.left > 0);
    for (const [tid, t] of tb) {
      const before = ta.get(tid);
      let need = before ? Math.max(0, t.count - before.count) : t.count;
      let first;
      while (need > 0) {
        const cand = lost.find((l) => l.left > 0 && l.tid !== tid && sameButGcdLetters(l.t, t));
        if (!cand) break;
        const n = Math.min(need, cand.left);
        need -= n;
        cand.left -= n;
        if (!tb.has(cand.tid)) cand.covered += n;
        first ??= cand;
        result.gcdLetters.push({ key, consent: t.consent, ids: t.ids, a: cand.t.consent.gcd ?? "", b: t.consent.gcd ?? "" });
      }
      if (before) {
        if (before.count !== t.count) result.countChanges.push({ key, consent: t.consent, ids: t.ids, a: before.count, b: t.count });
      } else if (first && !tb.has(first.tid)) {
        first.left = 0;
        first.covered += need;
        if (first.t.count !== t.count) result.countChanges.push({ key, consent: t.consent, ids: t.ids, a: first.t.count, b: t.count });
      } else if (first && need > 0) {
        if (first.t.count !== t.count) result.countChanges.push({ key, consent: t.consent, ids: t.ids, a: first.t.count, b: t.count });
      } else if (need > 0) {
        const gone = lost.find((l) => l.covered > 0 && !tb.has(l.tid) && sameButGcdLetters(l.t, t));
        if (gone) {
          gone.covered += t.count;
          if (gone.t.count !== gone.covered) result.countChanges.push({ key, consent: t.consent, ids: t.ids, a: gone.t.count, b: gone.covered });
        } else result.added.push({ key, consent: t.consent, ids: t.ids, wholeKey: !ka });
      }
    }
    for (const l of lost) {
      if (l.left <= 0 || tb.has(l.tid)) continue;
      if (l.left < l.t.count) result.countChanges.push({ key, consent: l.t.consent, ids: l.t.ids, a: l.t.count, b: l.t.count - l.left });
      else result.removed.push({ key, consent: l.t.consent, ids: l.t.ids, wholeKey: !kb });
    }
  }
  result.drift = result.added.length > 0 || result.removed.length > 0;
  return result;
}
function shownPage(page2) {
  try {
    return new URL(page2).pathname;
  } catch {
    const cut = page2.split(/[?#]/, 1)[0] ?? "";
    return cut.startsWith("/") ? cut : "(other)";
  }
}
function ref(h, steps) {
  return { hitId: h.id, t: h.t, step: h.stepId ? steps.get(h.stepId) ?? "" : "", page: h.page === null ? null : shownPage(h.page) };
}
function stepLabels(run) {
  return new Map(run.steps.map((s) => [s.id, s.label]));
}
function groupHits(run, options) {
  const epochs = [...run.consentEpochs].sort((x, y) => x.startT - y.startT);
  const frames = new Map(run.requests.map((r) => [r.id, r.frameUrl]));
  const index = judgeIndex(run.hits, run.requests);
  const placedAt = new Map(run.hits.map((h) => [h, judgedAt(h, index)]));
  const groups = /* @__PURE__ */ new Map();
  for (const hit of [...run.hits].sort((x, y) => (placedAt.get(x) ?? Infinity) - (placedAt.get(y) ?? Infinity) || x.t - y.t)) {
    const at = placedAt.get(hit);
    const key = {
      epoch: at === void 0 ? SERVER_UNLINKED : epochForHit(epochs, at)?.label ?? NO_EPOCH,
      vendor: hit.vendor,
      event: hit.event ?? ""
    };
    if (options.byPage) key.page = pagePath(hit.page ?? frames.get(hit.requestId) ?? null);
    const id = JSON.stringify(key);
    const group = groups.get(id) ?? { key, hits: [] };
    group.hits.push(hit);
    groups.set(id, group);
  }
  return groups;
}
function pagePath(page2) {
  if (page2 === null) return "";
  let path;
  try {
    path = stripSandboxPrefix(new URL(page2).pathname);
  } catch {
    path = stripSandboxPrefix(page2);
  }
  return maskValuePath(path, "*");
}
function consentChanges(a, b) {
  const changes = [];
  for (const f of consentFields) {
    if (a.consent[f] !== b.consent[f]) changes.push({ field: f, a: a.consent[f], b: b.consent[f] });
  }
  for (const f of ["gcs", "gcd"]) {
    const va = a.consent.raw[f];
    const vb = b.consent.raw[f];
    if (va !== vb) changes.push({ field: f, a: va ?? "", b: vb ?? "" });
  }
  return changes;
}
function idPresence(ids) {
  const out = /* @__PURE__ */ new Map();
  for (const [name, value] of Object.entries(ids)) {
    if (typeof value === "boolean") out.set(name, value);
    else if (name === "hashes" && value) {
      for (const [hash, h] of Object.entries(value)) out.set(`hashes.${hash}`, h.present);
    }
  }
  return out;
}
function idPresenceChanges(a, b) {
  const pa = idPresence(a);
  const pb = idPresence(b);
  const names = [.../* @__PURE__ */ new Set([...pa.keys(), ...pb.keys()])].sort();
  const changes = [];
  for (const name of names) {
    const va = pa.get(name) ?? false;
    const vb = pb.get(name) ?? false;
    if (va !== vb) changes.push({ field: name, a: va ? "present" : "absent", b: vb ? "present" : "absent" });
  }
  return changes;
}
function hostOf3(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}
function allowedFlagIds(run) {
  const platform = run.flags.filter((f) => f.kind === "platformHost").map((f) => f.id);
  const check = run.results.find((r) => r.expectation === "builtin: unknownDestination");
  if (!check) return new Set(platform);
  const unknown = run.flags.filter((f) => f.kind === "unknownDestination").map((f) => f.id);
  const blocked = new Set(check.pass ? [] : check.evidence);
  return /* @__PURE__ */ new Set([...platform, ...unknown.filter((id) => !blocked.has(id))]);
}
function flagCounts(run) {
  const requestHosts = new Map(run.requests.map((r) => [r.id, hostOf3(r.url)]));
  const hitHosts = new Map(run.hits.map((h) => [h.id, requestHosts.get(h.requestId) ?? ""]));
  const allowedIds = allowedFlagIds(run);
  const counts = /* @__PURE__ */ new Map();
  for (const flag2 of run.flags) {
    const host = flag2.recordIds.map((id) => requestHosts.get(id) ?? hitHosts.get(id)).find((h) => h) ?? "";
    const key = JSON.stringify([host, flag2.kind]);
    const count2 = counts.get(key) ?? { n: 0, allowed: true };
    count2.n += 1;
    count2.allowed &&= allowedIds.has(flag2.id);
    counts.set(key, count2);
  }
  return counts;
}
function flagChanges(a, b) {
  const ca = flagCounts(a);
  const cb = flagCounts(b);
  const changes = [];
  for (const key of [.../* @__PURE__ */ new Set([...ca.keys(), ...cb.keys()])].sort()) {
    const na = ca.get(key);
    const nb = cb.get(key);
    if ((na?.n ?? 0) === (nb?.n ?? 0)) continue;
    const [host, kind] = JSON.parse(key);
    const allowed = (!na || na.allowed) && (!nb || nb.allowed);
    changes.push({ host, kind, a: na?.n ?? 0, b: nb?.n ?? 0, allowed });
  }
  return changes;
}

// packages/expect/src/project-config.ts
import { LineCounter as LineCounter2, Scalar, isAlias, isMap as isYamlMap, isPair, isScalar, parseDocument as parseDocument2, visit } from "yaml";
var configSchemaVersion = 1;
var ProjectConfigError = class extends Error {
  /** One per problem. Each names the file, the line and the key, never a value. */
  issues;
  constructor(issues) {
    super(issues.join("\n"));
    this.name = "ProjectConfigError";
    this.issues = issues;
  }
};
var CONFIG_KEYS = ["configSchemaVersion", "site", "out", "options", "regions"];
var CONFIG_OPTION_KEYS = ["allowUnknownDestination", "builtins", "firstPartyHosts", "platformHosts", "serverHosts", "unloadGapIgnore", "dataLayerNames", "identifierFields", "exceptions"];
var REFUSED_KEYS = ["network", "serverContainer", "serverContainerConfig", "allowTestPayment", "gtmOverride"];
var SCENARIO_ONLY_KEYS = ["readOnlyAllow"];
var CONTROL_BYTE = /[\u0000-\u001f\u007f]/;
function isMap3(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function validSite(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}
function parseProjectConfig(text2, file, settings = {}) {
  const lines = new LineCounter2();
  const doc = parseDocument2(text2, { lineCounter: lines, uniqueKeys: true, logLevel: "error" });
  const issues = [];
  const lineAt = (node) => node?.range ? lines.linePos(node.range[0]).line : 1;
  const lineOf = (path) => {
    for (let n = path.length; n >= 0; n--) {
      const node = doc.getIn(path.slice(0, n), true);
      if (node?.range) return lineAt(node);
    }
    return 1;
  };
  const keyLine = (parent, key) => {
    const map = parent.length ? doc.getIn(parent, true) : doc.contents;
    if (isYamlMap(map)) {
      for (const pair of map.items) if (isPair(pair) && isScalar(pair.key) && pair.key.value === key) return lineAt(pair.key);
    }
    return lineOf(parent);
  };
  const report = (line, where2, message) => {
    issues.push(`${file}: line ${line}${where2 ? `, ${where2}` : ""}: ${message}`);
  };
  const fail = (path, message) => report(lineOf(path), path.join("."), message);
  for (const e of doc.errors) issues.push(`${file}: line ${e.linePos?.[0].line ?? 1}: not valid YAML`);
  if (issues.length) throw new ProjectConfigError(issues);
  const refuse = (node) => {
    report(lineAt(node), "", "anchors, aliases, tags and merge keys are not allowed in the project config");
    return visit.BREAK;
  };
  visit(doc, {
    Pair(_, pair) {
      const key = pair.key;
      if (isScalar(key) && typeof key.value === "string" && key.type === Scalar.PLAIN && CONTROL_BYTE.test(key.value)) {
        report(lineAt(key), "", "a key holds a control character");
        return visit.BREAK;
      }
      if (!isScalar(key) || typeof key.value !== "string" || key.type !== Scalar.PLAIN || key.value === "<<") return refuse(isScalar(key) || isAlias(key) ? key : key);
    },
    Node(_, node) {
      if (isAlias(node) || node.anchor || node.tag) return refuse(node);
    }
  });
  if (issues.length) throw new ProjectConfigError(issues);
  let raw;
  try {
    raw = doc.toJS({ logLevel: "silent" });
  } catch {
    throw new ProjectConfigError([`${file}: line 1: not valid YAML`]);
  }
  if (!isMap3(raw)) throw new ProjectConfigError([`${file}: line 1: the project config must be a YAML mapping`]);
  const checkKeys = (map, parent, allowed) => {
    for (const key of Object.keys(map)) {
      const where2 = [...parent, key].join(".");
      if (REFUSED_KEYS.includes(key)) report(keyLine(parent, key), where2, "not allowed in the project config. Pass it on the command line.");
      else if (SCENARIO_ONLY_KEYS.includes(key)) report(keyLine(parent, key), where2, "not allowed in the project config. Set it in a scenario.");
      else if (!allowed.includes(key)) report(keyLine(parent, key), where2, `unknown key, expected one of ${allowed.join(", ")}`);
    }
  };
  checkKeys(raw, [], CONFIG_KEYS);
  if (raw.configSchemaVersion === void 0) report(1, "configSchemaVersion", `required. Add the line "configSchemaVersion: ${configSchemaVersion}" at the top of the file.`);
  else if (raw.configSchemaVersion !== configSchemaVersion) fail(["configSchemaVersion"], `must be ${configSchemaVersion}`);
  const config = { options: {} };
  if (raw.site !== void 0) {
    if (validSite(raw.site)) config.site = raw.site;
    else fail(["site"], "must be an http or https URL with no user name or password");
  }
  if (raw.out !== void 0) {
    if (typeof raw.out === "string" && raw.out !== "") config.out = raw.out;
    else fail(["out"], "must be a folder path");
  }
  if (raw.options !== void 0) {
    if (isMap3(raw.options)) {
      checkKeys(raw.options, ["options"], CONFIG_OPTION_KEYS);
      const known = Object.fromEntries(Object.entries(raw.options).filter(([k]) => CONFIG_OPTION_KEYS.includes(k)));
      config.options = parseOptions(known, ["options"], fail, { keys: CONFIG_OPTION_KEYS, echo: false, source: "config", ...settings.today && { today: settings.today } });
    } else fail(["options"], "must be a mapping");
  }
  if (raw.regions !== void 0) {
    if (isMap3(raw.regions)) {
      const regions = {};
      for (const [name, value] of Object.entries(raw.regions)) {
        if (!REGION_NAME.test(name)) {
          report(keyLine(["regions"], name), "regions", `a region name must be ${REGION_NAME_HINT}`);
          continue;
        }
        const spec = parseRegionSpec(value, (message, key) => report(keyLine(key === void 0 ? ["regions"] : ["regions", name], key ?? name), ["regions", name, ...key === void 0 ? [] : [key]].join("."), message));
        if (spec) regions[name] = spec;
      }
      config.regions = regions;
    } else fail(["regions"], "must be a mapping of region names to { locale, timezone }");
  }
  if (issues.length) throw new ProjectConfigError(issues);
  return config;
}
function mergeOptions(config, scenario) {
  const merged = { ...config, ...scenario };
  if (config.builtins || scenario.builtins) merged.builtins = { ...config.builtins, ...scenario.builtins };
  if (config.exceptions || scenario.exceptions) merged.exceptions = [...config.exceptions ?? [], ...scenario.exceptions ?? []];
  return merged;
}

// packages/recorder/src/datalayer.ts
var DATALAYER_BINDING = "__tagreeveDataLayer";
var DEFAULT_DATALAYER = "dataLayer";
var DATALAYER_TALLY = "__tagreeveTally";
var DATALAYER_MUTATED_BINDING = "__tagreeveMutated";
function setMutationsScript(key, rules) {
  return `(() => {
  const key = ${JSON.stringify(key)};
  const rules = ${JSON.stringify(rules)};
  const slot = window[key];
  if (typeof slot === 'function') {
    slot(rules);
    return 'installed';
  }
  const held = slot !== null && typeof slot === 'object' && Array.isArray(slot.rules) ? slot.rules : [];
  if (rules.length >= held.length) Object.defineProperty(window, key, { value: { rules }, configurable: true });
  return 'held';
})()`;
}
function hookedLayerNames(names = []) {
  return [.../* @__PURE__ */ new Set([DEFAULT_DATALAYER, ...names.filter((name) => name !== DEFAULT_DATALAYER && isDataLayerName(name))])];
}
function dataLayerInitScript(names = [], mutation) {
  return `(() => {
  const binding = ${JSON.stringify(DATALAYER_BINDING)};
  const names = ${JSON.stringify(hookedLayerNames(names))};
  const unsafe = ${JSON.stringify(NEVER_TRAPPED_NAMES)};
  const MAX = 10000;
  const token = (() => {
    try {
      return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2);
    }
  })();
  const seq = {};
  const mutationKey = ${JSON.stringify(mutation?.key ?? null)};
  const mutatedBinding = ${JSON.stringify(DATALAYER_MUTATED_BINDING)};
  // Rules live here, never on a page global, so a page without the run's key cannot turn mutation on.
  let rules = [];
  if (mutationKey !== null) {
    const held = window[mutationKey];
    if (held !== null && typeof held === 'object' && Array.isArray(held.rules)) rules = held.rules;
    Object.defineProperty(window, mutationKey, {
      value: (next) => {
        if (Array.isArray(next) && next.length >= rules.length) rules = next;
      },
      configurable: true,
    });
  }
  // Items of the push call in progress, so a wrapper and the base push it ends in change a push once.
  const pending = new WeakSet();
  const NOT_ENTERED = { mine: [], changed: 0 };
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const isArgs = (value) => Object.prototype.toString.call(value) === '[object Arguments]';
  // A gtag command is an arguments object: it is not a plain push and is never changed.
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && !isArgs(value);
  // Every object the path reaches before its last key, over the items of each [*] segment.
  const parents = (root, path) => {
    let level = [root];
    for (const { key, each } of path.slice(0, -1)) {
      const next = [];
      for (const object of level) {
        if (!isObject(object) || !own(object, key)) continue;
        const value = object[key];
        if (each) {
          if (Array.isArray(value)) next.push(...value);
        } else next.push(value);
      }
      level = next;
    }
    return level.filter(isObject);
  };
  // Gives the object an own data key with the value, without running a setter. Says whether it holds the value now; a frozen or locked key is no change.
  const put = (parent, key, value) => {
    const current = Object.getOwnPropertyDescriptor(parent, key);
    if (current) {
      if (!('value' in current)) return false;
      if (current.configurable) Object.defineProperty(parent, key, { value });
      else if (current.writable) parent[key] = value;
      else return false;
    } else {
      if (!Object.isExtensible(parent)) return false;
      Object.defineProperty(parent, key, { value, writable: true, enumerable: true, configurable: true });
    }
    const now = Object.getOwnPropertyDescriptor(parent, key);
    return !!now && 'value' in now && Object.is(now.value, value);
  };
  // A path whose getter throws loses only its own operation: what earlier operations changed stays counted.
  const apply = (rule, item) => {
    let did = false;
    for (const { path, to } of rule.rename) {
      try {
        const key = path[path.length - 1].key;
        for (const parent of parents(item, path)) {
          const from = Object.getOwnPropertyDescriptor(parent, key);
          // Both keys stay as they were unless the source can go and the destination can take its value.
          if (key === to || !from || !from.configurable || !('value' in from)) continue;
          if (!put(parent, to, from.value)) continue;
          delete parent[key];
          did = true;
        }
      } catch {}
    }
    for (const path of rule.drop) {
      try {
        const key = path[path.length - 1].key;
        for (const parent of parents(item, path)) {
          if (own(parent, key) && delete parent[key]) did = true;
        }
      } catch {}
    }
    for (const { path, value } of rule.set) {
      try {
        const key = path[path.length - 1].key;
        for (const parent of parents(item, path)) {
          const current = Object.getOwnPropertyDescriptor(parent, key);
          if (current && 'value' in current && Object.is(current.value, value)) continue;
          if (put(parent, key, value)) did = true;
        }
      } catch {}
    }
    return did;
  };
  const countMutated = (n) => {
    try {
      const send = window[mutatedBinding];
      if (typeof send === 'function') Promise.resolve(send(n)).catch(() => {});
    } catch {}
  };
  // Changes the items of one push call that no outer wrapper of the same call has changed, and counts the ones it changed.
  // Page code can break iterators and make a getter throw, so every item is read by index and on its own, and nothing here throws into the push.
  const enter = (items) => {
    const mine = [];
    let changed = 0;
    try {
      if (rules.length === 0) return { mine, changed };
      for (let i = 0; i < items.length; i++) {
        try {
          const item = items[i];
          if (!isObject(item) || pending.has(item)) continue;
          pending.add(item);
          mine[mine.length] = item;
          let did = false;
          for (let r = 0; r < rules.length; r++) {
            try {
              const rule = rules[r];
              if (rule.event !== undefined && item.event !== rule.event) continue;
              if (apply(rule, item)) did = true;
            } catch {}
          }
          if (did) changed++;
        } catch {}
      }
    } catch {}
    if (changed > 0) countMutated(changed);
    return { mine, changed };
  };
  const leave = (mine) => {
    try {
      for (let i = 0; i < mine.length; i++) pending.delete(mine[i]);
    } catch {}
  };
  const clock = () => performance.timeOrigin + performance.now();
  const plain = (k, v) => (typeof v === 'function' || v instanceof Node ? undefined : v);
  // Keeps the top levels, so the event name and ids survive a large push. Deeper values become a marker.
  const shrink = (value, depth, max) => {
    if (typeof value === 'string') return value.length > 500 ? value.slice(0, 500) : value;
    if (typeof value !== 'object' || value === null || value instanceof Node) return value;
    if (depth >= max) return '[truncated]';
    if (Array.isArray(value)) return value.map((item) => shrink(item, depth + 1, max));
    const out = {};
    for (const key of Object.keys(value)) out[key] = shrink(value[key], depth + 1, max);
    return out;
  };
  const safe = (args) => {
    try {
      const text = JSON.stringify(args, plain);
      if (text.length <= MAX) return text;
      for (const max of [6, 4, 3, 2]) {
        const smaller = JSON.stringify(shrink(args, 0, max), plain);
        if (smaller.length <= MAX) return smaller;
      }
      return JSON.stringify(['[truncated]']);
    } catch {
      return JSON.stringify(['[unserializable]']);
    }
  };
  const post = (payload) => {
    try {
      const send = window[binding];
      if (typeof send !== 'function') return false;
      Promise.resolve(send(payload)).catch(() => {});
      return true;
    } catch {
      return false;
    }
  };
  const argsOf = (item) => safe(isArgs(item) ? Array.from(item) : [item]);
  const stampOf = (item) => {
    try {
      const id = item !== null && typeof item === 'object' ? item['gtm.uniqueEventId'] : undefined;
      return typeof id === 'number' ? id : undefined;
    } catch {
      return undefined;
    }
  };
  const defer = queueMicrotask;
  const callIt = Reflect.apply;
  // Nothing here may throw into page code, so every entry point swallows its errors.
  const guarded = (fn) => (...a) => {
    try {
      return fn(...a);
    } catch {
      return undefined;
    }
  };
  const hooks = new WeakMap();
  const wrappers = new WeakMap();
  // In a run with a mutatePushes step, page code always gets a push that changes its items first, so a wrapper it adds around it, such as GTM's, reads the changed ones, also through a reference it kept from before the step.
  const mutating = (fn) => {
    if (typeof fn !== 'function') return fn;
    let wrapper = wrappers.get(fn);
    if (!wrapper) {
      // A proxy passes the page's own properties on the function through, so a marker a consumer's installer left on it still reads true.
      wrapper = new Proxy(fn, {
        apply(target, thisArg, items) {
          const entered = enter(items);
          try {
            return callIt(target, thisArg, items);
          } finally {
            leave(entered.mine);
          }
        },
      });
      wrappers.set(fn, wrapper);
    }
    return wrapper;
  };
  let reading = false;
  // Page code always sees the function it assigned to push last. Only items appended at the end are recorded:
  // through the base push, which wrappers save and call through, or by length growth for pushes that skip it.
  const hook = (layer, layerName) => {
    if (!Array.isArray(layer)) return;
    const existing = hooks.get(layer);
    if (existing) return existing;
    // Another frame's hook owns this array; a second one would replace the page's push and record twice.
    if (Object.prototype.hasOwnProperty.call(layer, '__tagreeveHooked')) return;
    try {
      Object.defineProperty(layer, '__tagreeveHooked', { value: true });
    } catch {}
    const info = { a: (seq[layerName] = (seq[layerName] || 0) + 1), posted: 0 };
    let known = 0;
    let prefix = [];
    let queued = false;
    const intact = (length) => {
      try {
        if (length < known) return false;
        for (let i = 0; i < known; i++) if (!Object.is(layer[i], prefix[i])) return false;
        return true;
      } catch {
        return false;
      }
    };
    const resync = (length) => {
      known = length;
      prefix = new Array(length);
      try {
        for (let i = 0; i < length; i++) prefix[i] = layer[i];
      } catch {}
    };
    // A changed slot before the known length means an in-place edit (unshift, splice, sort, shrink): record nothing.
    const fresh = (trusted) => {
      const length = layer.length;
      if (!trusted && !intact(length)) {
        resync(length);
        return [];
      }
      const added = [];
      for (let i = known; i < length; i++) {
        try {
          const present = i in layer;
          const item = layer[i];
          prefix[i] = item;
          if (present) added.push(item);
        } catch {
          prefix[i] = undefined;
        }
      }
      known = length;
      return added;
    };
    // The id is read in a microtask, so an id a wrapper sets after the push returned is picked up.
    const report = (added, t) => {
      const items = [];
      for (const item of added) {
        try {
          items.push({ item, args: argsOf(item) });
        } catch {}
      }
      if (items.length === 0) return;
      info.posted += items.length;
      const at = t === undefined ? clock() : t;
      defer(guarded(() => {
        for (const { item, args } of items) {
          const payload = { t: at, args, uid: stampOf(item), d: token, a: info.a };
          if (layerName !== 'dataLayer') payload.layer = layerName;
          if (!post(payload)) info.posted -= 1;
        }
      }));
    };
    const sync = guarded(() => {
      queued = false;
      report(fresh(false));
    });
    const schedule = guarded(() => {
      if (queued) return;
      queued = true;
      defer(sync);
    });
    const base = Object.prototype.hasOwnProperty.call(layer, 'push') ? Array.prototype.push : layer.push;
    const own = Object.getOwnPropertyDescriptor(layer, 'push');
    const record = function (...items) {
      let t;
      let synced = false;
      try {
        if (this === layer) {
          if (layer.length !== known) sync();
          synced = layer.length === known;
          t = clock();
        }
      } catch {}
      const entered = mutationKey === null ? NOT_ENTERED : enter(items);
      try {
        return callIt(base, this, items);
      } finally {
        if (entered !== NOT_ENTERED) leave(entered.mine);
        try {
          if (this === layer) report(fresh(synced), t);
        } catch {}
      }
    };
    let assigned = own && 'value' in own ? own.value : record;
    const state = { info, name: layerName, sync, schedule };
    hooks.set(layer, state);
    // A push accessor the page defined stays in place; the growth check still records.
    const foreign = own && !('value' in own);
    try {
      if (!foreign) Object.defineProperty(layer, 'push', {
        configurable: true,
        enumerable: false,
        get: guarded(() => {
          schedule();
          return mutationKey === null ? assigned : mutating(assigned);
        }),
        set: guarded((fn) => {
          assigned = fn;
          schedule();
        }),
      });
    } catch {}
    try {
      report(fresh(false));
    } catch {}
    return state;
  };
  const current = {};
  const syncAll = guarded(() => {
    for (const name of names) {
      const state = hooks.get(current[name]);
      if (state) state.sync();
    }
  });
  for (const event of ['DOMContentLoaded', 'load', 'pagehide']) {
    try {
      addEventListener(event, syncAll);
    } catch {}
  }
  const trappable = (name) => {
    if (unsafe.includes(name)) return false;
    const found = Object.getOwnPropertyDescriptor(window, name);
    if (!found) return !(name in window);
    return found.configurable === true && 'value' in found && Array.isArray(found.value);
  };
  const untrapped = [];
  for (const name of names) {
    if (!trappable(name)) {
      untrapped.push(name);
      continue;
    }
    current[name] = window[name];
    try {
      hook(current[name], name);
    } catch {}
    Object.defineProperty(window, name, {
      configurable: true,
      enumerable: true,
      get: () => {
        try {
          if (!reading) {
            const state = hooks.get(current[name]);
            if (state) state.schedule();
          }
        } catch {}
        return current[name];
      },
      set: (value) => {
        const previous = current[name];
        current[name] = value;
        try {
          const old = hooks.get(previous);
          if (old) old.sync();
          if (old && name === 'dataLayer' && Array.isArray(value) && value !== previous) post({ t: clock(), args: '[]', reassigned: true });
          hook(value, name);
        } catch {}
      },
    });
  }
  // Text, so page code cannot change the answer by replacing an Array method.
  const untrappedText = JSON.stringify(untrapped);
  Object.defineProperty(window, ${JSON.stringify(DATALAYER_TALLY)}, {
    value: () => {
      const arrays = [];
      // Page code can break Set or the array iterator; the untrapped list must still come back.
      try {
        const seen = new Set();
        for (const name of names) {
          try {
            let layer;
            reading = true;
            try {
              layer = window[name];
            } finally {
              reading = false;
            }
            if (!Array.isArray(layer) || seen.has(layer)) continue;
            seen.add(layer);
            const state = hooks.get(layer);
            // Another frame's hook owns it and that frame counts it.
            if (!state && Object.prototype.hasOwnProperty.call(layer, '__tagreeveHooked')) continue;
            if (state) state.sync();
            arrays.push({ layer: state ? state.name : name, a: state ? state.info.a : null, length: layer.length, posted: state ? state.info.posted : 0 });
          } catch {}
        }
      } catch {}
      return { d: token, arrays, untrapped: untrappedText };
    },
  });
})();`;
}
function isConsentCommand(args) {
  return args[0] === "consent" && (args[1] === "default" || args[1] === "update");
}
function eventName(args) {
  if (args[0] === "event" && typeof args[1] === "string") return args[1];
  const first = args[0];
  if (typeof first === "object" && first !== null && !Array.isArray(first)) {
    const name = first.event;
    return typeof name === "string" ? name : null;
  }
  return null;
}
function uniqueEventId(args) {
  const first = args[0];
  if (typeof first !== "object" || first === null) return null;
  const id = first["gtm.uniqueEventId"];
  return typeof id === "number" ? id : null;
}
function dataLayerEventFromPayload(payload, runId, offset, frame) {
  let args;
  try {
    args = JSON.parse(payload.args);
  } catch {
    return void 0;
  }
  if (!Array.isArray(args) || typeof payload.t !== "number" || payload.reassigned) return void 0;
  const t = pageTimeToEpoch(payload.t, offset);
  return {
    type: "dataLayerEvent",
    id: newId("dataLayerEvent"),
    runId,
    stepId: null,
    t,
    event: eventName(args),
    gtmUniqueEventId: typeof payload.uid === "number" ? payload.uid : uniqueEventId(args),
    args,
    isConsentCommand: isConsentCommand(args),
    frame: { main: frame.main, n: frame.n },
    ...isDataLayerName(payload.layer) && payload.layer !== DEFAULT_DATALAYER ? { layer: payload.layer } : {}
  };
}

// packages/recorder/src/flags.ts
var ALWAYS_DATA = /* @__PURE__ */ new Set(["fetch", "xhr", "ping", "beacon"]);
var DATA_WITH_PAYLOAD = /* @__PURE__ */ new Set(["image", "other"]);
function parse2(url) {
  try {
    return new URL(url);
  } catch {
    return void 0;
  }
}
function inScope(host, { siteHost, firstPartyHosts = [] }) {
  return isFirstPartyHost(host, siteHost, firstPartyHosts);
}
function undecodedDataHost(req, trackers) {
  const url = parse2(req.url);
  if (!url || !/^https?:$/.test(url.protocol)) return void 0;
  if (decoders.some((d) => d.match(req)) || isCollectionEndpoint(req, trackers) || isKnownVendorCollection(req)) return void 0;
  const carriesData2 = ALWAYS_DATA.has(req.resourceType) || DATA_WITH_PAYLOAD.has(req.resourceType) && (url.search.length > 1 || !!req.postData);
  return carriesData2 ? url.hostname : void 0;
}
function isUnknownDestination(req, scope, trackers = trackerList) {
  const host = undecodedDataHost(req, trackers);
  return host !== void 0 && !inScope(host, typeof scope === "string" ? { siteHost: scope } : scope);
}
function isFirstPartySubdomain(req, scope, trackers = trackerList) {
  const host = undecodedDataHost(req, trackers);
  return host !== void 0 && host !== scope.siteHost && inScope(host, scope);
}
function flag(runId, kind, recordIds, detail, realData) {
  return { type: "flag", id: newId("flag"), runId, kind, recordIds, detail, ...realData ? { realData } : {} };
}
function buildFlags({ runId, networkMode, siteUrl, firstPartyHosts, trackers = trackerList, platformHosts: platformHosts2 = true, requests, hits, identity, dataLayerEvents = [], routedRequestIds, responses = [], handedToChromium = /* @__PURE__ */ new Set(), redirectHeaderWithoutRedirect = /* @__PURE__ */ new Set() }) {
  const answered = new Set(responses.map((r) => r.requestId));
  const scope = { siteHost: parse2(siteUrl)?.hostname ?? "", firstPartyHosts };
  const flags2 = [];
  for (const req of requests) {
    const fromContainer = req.captured === "serverContainer";
    const unknown = fromContainer ? undecodedDataHost(req, trackers) !== void 0 : isUnknownDestination(req, scope, trackers);
    if (unknown) {
      const kind = !fromContainer && platformHosts2 && platformHostFor(req) ? "platformHost" : "unknownDestination";
      flags2.push(flag(runId, kind, [req.id], `${fromContainer ? "from the server container: " : ""}${req.method} ${req.url}`));
    } else if (!fromContainer && isFirstPartySubdomain(req, scope, trackers)) {
      flags2.push(flag(runId, "firstPartySubdomain", [req.id], `${req.method} ${req.url}`));
    }
    if (!fromContainer && networkMode !== "live" && !routedRequestIds.has(req.id) && (isCollectionEndpoint(req, trackers) || isKnownVendorCollection(req))) {
      const why = req.initiator === "redirect" ? "It followed a redirect" : "It was not routed";
      flags2.push(flag(runId, "stubBypass", [req.id], `${why}, so it was not stubbed: ${req.url}`));
    }
    if (networkMode !== "live" && handedToChromium.has(req.id)) {
      const failedUnanswered = req.outcome === "failed" && req.failure === "net::ERR_FAILED" && !answered.has(req.id);
      if (failedUnanswered || redirectHeaderWithoutRedirect.has(req.id)) {
        const why = failedUnanswered ? "It failed with no response" : "Its response carries a Location header but is not a redirect";
        flags2.push(flag(runId, "possibleRedirectHop", [req.id], `${why}; Chromium may have followed a redirect that was not recorded and not stubbed: ${req.url}`));
      }
    }
  }
  for (const hit of hits) {
    if (isSandboxPageUrl(hit.page)) {
      flags2.push(flag(runId, "sandboxPageUrl", [hit.id, hit.requestId], `${hit.vendor} received ${hit.page} as the page`));
    }
  }
  if (identity) {
    for (const leak of findForeignData(requests, hits, identity, dataLayerEvents, scope)) {
      if (leak.source === "push") {
        flags2.push(flag(runId, "possibleRealDataPush", leak.evidence, leak.detail));
        continue;
      }
      const realData = { ...leak.host === void 0 ? {} : { host: leak.host }, places: leak.places, firstParty: leak.firstParty };
      flags2.push(flag(runId, "possibleRealData", leak.evidence, leak.detail, realData));
    }
  }
  flags2.push(...vendorHostBlockedFlags(runId, requests, trackers));
  if (networkMode === "stub") flags2.push(...undecodedPayloadFlags(runId, requests, scope.siteHost, trackers));
  return flags2;
}
function undecodedPayloadFlags(runId, requests, siteHost, trackers) {
  const groups = /* @__PURE__ */ new Map();
  for (const req of requests) {
    if (req.captured === "serverContainer" || req.outcome !== "passed") continue;
    const host = undecodedDataHost(req, trackers);
    if (host === void 0 || host !== siteHost || platformHostFor(req)) continue;
    const values = encodedQueryValues(req.url);
    if (values.length === 0) continue;
    const segments = new URL(req.url).pathname.split("/").map((s) => s !== "" && isValueSegment(s) ? OTHER_NAME : s);
    const path = segments.join("/");
    const masked = segments.includes(OTHER_NAME);
    for (const { name: raw, kind } of values) {
      const name = guardFieldName(raw);
      const key = JSON.stringify([host, path, name, kind]);
      const group = groups.get(key) ?? { host, path, name, kind, masked, ids: /* @__PURE__ */ new Set() };
      group.ids.add(req.id);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map((g) => {
    const lead = `${g.host}${g.path}: ${g.ids.size} request(s) with an encoded payload in "${g.name}" matched no decoder, so stub mode did not stub them.`;
    let advice = "";
    if (g.kind === "path") advice = " It looks like a custom loader request for a path that no decoder knows.";
    else if (!g.masked && !g.path.endsWith("/")) advice = " A tracker list entry for this path stubs them, and every other request to the path or under it (--tracker-list).";
    return flag(runId, "undecodedPayload", [...g.ids], lead + advice);
  });
}
var BLOCKED_CODES = /* @__PURE__ */ new Set(["net::ERR_CONNECTION_REFUSED", "net::ERR_NAME_NOT_RESOLVED", "net::ERR_ADDRESS_INVALID", "net::ERR_BLOCKED_BY_CLIENT"]);
function codeCounts(counts) {
  const parts = [...counts].sort((a, b) => b[1] - a[1]);
  if (parts.length === 1) return `${parts[0][1] === 1 ? "1 request" : `${parts[0][1]} requests`} failed with ${parts[0][0]}`;
  const total2 = parts.reduce((sum, [, n]) => sum + n, 0);
  return `${total2} requests failed: ${parts.map(([code, n]) => `${n} with ${code}`).join(", ")}`;
}
function vendorHostBlockedFlags(runId, requests, trackers) {
  const byHost = /* @__PURE__ */ new Map();
  for (const req of requests) {
    if (req.captured === "serverContainer" || req.outcome !== "failed" || !req.failure || !BLOCKED_CODES.has(req.failure)) continue;
    const host = parse2(req.url)?.hostname.toLowerCase();
    if (!host) continue;
    const entry = byHost.get(host) ?? { ids: [], codes: /* @__PURE__ */ new Map() };
    entry.ids.push(req.id);
    entry.codes.set(req.failure, (entry.codes.get(req.failure) ?? 0) + 1);
    byHost.set(host, entry);
  }
  const flags2 = [];
  for (const [host, { ids, codes }] of byHost) {
    const vendors = vendorsOfHost(host, trackers);
    if (vendors.length === 0) continue;
    flags2.push(flag(runId, "vendorHostBlocked", ids, `${host} (${vendors.join(", ")}): ${codeCounts(codes)}. A DNS or ad-block filter on this machine may block it.`));
  }
  return flags2;
}
var UNLOAD_GAP_WINDOW_MS = 1e4;
var UNLOAD_GAP_SLACK_MS = 1e3;
var GA4_EVENTS = /* @__PURE__ */ new Set([
  "add_payment_info",
  "add_shipping_info",
  "add_to_cart",
  "add_to_wishlist",
  "begin_checkout",
  "generate_lead",
  "login",
  "purchase",
  "refund",
  "remove_from_cart",
  "search",
  "select_content",
  "select_item",
  "select_promotion",
  "share",
  "sign_up",
  "view_cart",
  "view_item",
  "view_item_list",
  "view_promotion"
]);
function sameFrame(a, b) {
  if (!b) return false;
  if (a.id !== null && b.id !== null) return a.id === b.id;
  return a.url !== null && a.url === b.url;
}
function unloadGapAdvice(networkMode) {
  return networkMode === "live" ? "which is not captured without --net-log" : "which stub mode cannot capture. Add the name to options.unloadGapIgnore if the hit is not needed, or check it in a live run with --network live --net-log";
}
function buildUnloadGapFlags({ runId, networkMode, events, hits, navigations, runEnd, eventFrames, requestFrames, ignore = [] }) {
  const ignored = ignore.map(globToRegExp);
  const ga4Hits = hits.filter((h) => h.vendor === "ga4");
  const unloadPoints = runEnd === void 0 ? navigations : [...navigations, runEnd];
  const flags2 = [];
  for (const event of events) {
    const name = event.event;
    if (name === null || event.isConsentCommand || name.startsWith("gtm.") || ignored.some((re) => re.test(name))) continue;
    const navigation = unloadPoints.find((n) => n >= event.t);
    if (navigation === void 0 || navigation - event.t > UNLOAD_GAP_WINDOW_MS) continue;
    const expected = ga4EventName(name);
    const ga4Name = GA4_EVENTS.has(expected);
    const literalGa4Name = GA4_EVENTS.has(name);
    if (!literalGa4Name && !hits.some((h) => h.event === name)) continue;
    if (!literalGa4Name && ga4Hits.length === 0) continue;
    const covered = (h) => h.t >= event.t && h.t <= navigation + UNLOAD_GAP_SLACK_MS && h.event === name;
    if (ga4Hits.length === 0 && hits.some(covered)) continue;
    if (ga4Hits.some((h) => h.t >= event.t && h.t <= navigation + UNLOAD_GAP_SLACK_MS && h.event !== null && (h.event === name || h.event === expected || !ga4Name && GA4_EVENTS.has(h.event)))) continue;
    const eventFrame = eventFrames?.get(event.id);
    if (eventFrame !== void 0 && ga4Hits.some((h) => h.t >= event.t && h.t <= navigation + UNLOAD_GAP_SLACK_MS && sameFrame(eventFrame, requestFrames?.get(h.requestId)))) continue;
    const seconds = ((navigation - event.t) / 1e3).toFixed(1);
    const unload = navigation === runEnd && !navigations.includes(navigation) ? "the run ended" : "the page navigated";
    flags2.push(
      flag(
        runId,
        "unloadGap",
        [event.id],
        `A frame pushed "${guardFieldName(name) === name && !isValueSegment(name) ? name : OTHER_NAME}" ${seconds} s before ${unload} and no ga4 hit for it was recorded after it. The frame may have sent the hit while unloading, ${unloadGapAdvice(networkMode)} (design \xA75.3).`
      )
    );
  }
  return flags2;
}

// packages/recorder/src/selftest.ts
import { randomUUID } from "node:crypto";
var RESEND_MS = 200;
var repeat = (send) => `${send} setInterval(() => { ${send} }, ${RESEND_MS});`;
var beacon = (source) => `navigator.sendBeacon('${COLLECTOR_ORIGIN}/report', JSON.stringify({ source: '${source}' }));`;
function selfTestPage(sources) {
  const iframeScript = `addEventListener('load', () => setTimeout(() => { ${repeat(beacon(sources.iframe))} }, 100));`;
  const workerScript = `const send = () => fetch('${COLLECTOR_ORIGIN}/report', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ source: '${sources.dedicatedWorker}' }) }); send(); setInterval(send, ${RESEND_MS});`;
  return `<!doctype html><meta charset="utf-8"><title>Tagreeve self-test</title>
<script>
${repeat(beacon(sources.page))}
new Worker(URL.createObjectURL(new Blob([${JSON.stringify(workerScript)}], { type: 'text/javascript' })));
</script>
<iframe sandbox="allow-scripts" srcdoc="${`<script>${iframeScript}</script>`.replaceAll('"', "&quot;")}"></iframe>`;
}
async function runSelfTest(context, setCollectorHandler, timeoutMs = 1e4) {
  const sourcePrefix = `selftest:${randomUUID()}:`;
  const SOURCES = { page: `${sourcePrefix}page`, iframe: `${sourcePrefix}iframe`, dedicatedWorker: `${sourcePrefix}worker` };
  const seen = /* @__PURE__ */ new Set();
  let done = () => void 0;
  const allSeen = new Promise((resolve5) => done = resolve5);
  setCollectorHandler((parsed) => {
    if (parsed.ok) seen.add(parsed.source);
    if (Object.values(SOURCES).every((s) => seen.has(s))) done();
  });
  const route = (url) => url.origin === SELFTEST_ORIGIN;
  await context.route(route, (r) => r.fulfill({ status: 200, contentType: "text/html", body: selfTestPage(SOURCES) }));
  const page2 = await context.newPage();
  try {
    await page2.goto(`${SELFTEST_ORIGIN}/`);
    const timer = setTimeout(done, timeoutMs);
    await allSeen;
    clearTimeout(timer);
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const before = nodeNow();
      const pageTime = await page2.evaluate(pageNowExpression);
      samples.push({ before, page: pageTime, after: nodeNow() });
    }
    return {
      coverage: {
        page: seen.has(SOURCES.page),
        iframe: seen.has(SOURCES.iframe),
        dedicatedWorker: seen.has(SOURCES.dedicatedWorker),
        serviceWorker: "chromium-only"
      },
      clockOffset: bestPageOffset(samples),
      sourcePrefix
    };
  } finally {
    await page2.close();
    await context.unroute(route);
  }
}

// packages/recorder/src/recorder.ts
import { randomBytes as randomBytes5 } from "node:crypto";
import { mkdtemp as mkdtemp2, readFile } from "node:fs/promises";
import { tmpdir as tmpdir3 } from "node:os";
import { join as join5 } from "node:path";

// packages/recorder/src/handoff-overlay.ts
import { randomUUID as randomUUID2 } from "node:crypto";
var HANDOFF_STATE_BINDING = "__pwHandoffState";
var HANDOFF_DONE_BINDING = "__pwHandoffDone";
var HANDOFF_HOST_ID = "tagreeve-handoff";
var HANDOFF_WAKE_EVENT = "tagreeve-handoff-wake";
var HANDOFF_REMINDER_MS = 6e4;
var HANDOFF_WAKE_LIMIT_MS = 2e3;
var HandoffGate = class {
  nonce = randomUUID2();
  text = null;
  finish = null;
  begin(text2) {
    this.text = text2;
    return new Promise((resolve5) => {
      this.finish = resolve5;
    });
  }
  end() {
    this.text = null;
    this.finish = null;
  }
  state() {
    return { waiting: this.text !== null, text: this.text ?? "" };
  }
  done(nonce) {
    if (typeof nonce !== "string" || nonce !== this.nonce || !this.finish) return false;
    this.finish();
    return true;
  }
};
async function boundedWake(wake, limitMs = HANDOFF_WAKE_LIMIT_MS) {
  let timer;
  const limit = new Promise((resolve5) => {
    timer = setTimeout(resolve5, limitMs);
  });
  try {
    await Promise.race([wake(), limit]);
  } catch {
  } finally {
    clearTimeout(timer);
  }
}
async function waitForHandoff(wait) {
  const abort = new AbortController();
  const timers = [];
  const after = (ms, value) => new Promise((resolve5) => {
    timers.push(setTimeout(() => resolve5(value), ms));
  });
  const reminder = setInterval(() => wait.print(`Still waiting for the handoff: ${wait.text}`), wait.reminderMs ?? HANDOFF_REMINDER_MS);
  const fromButton = wait.gate.begin(wait.text);
  try {
    if (wait.wake) void boundedWake(wait.wake);
    const person = [fromButton.then(() => "done"), wait.resolver(wait.text, abort.signal).then(() => "enter")];
    const matched = wait.until ? wait.until.then(() => "until", () => new Promise(() => {
    })) : void 0;
    const first = await Promise.race([
      ...person,
      ...matched ? [matched] : [],
      ...wait.timeoutMs === void 0 ? [] : [after(wait.timeoutMs, "timeout")]
    ]);
    if (first !== "until") return first;
    if (!wait.settleMs) return "until";
    return await Promise.race([...person, after(wait.settleMs, "until")]);
  } finally {
    clearInterval(reminder);
    for (const timer of timers) clearTimeout(timer);
    abort.abort();
    wait.gate.end();
  }
}
function handoffOverlayScript(nonce) {
  return `(() => {
  if (window.top !== window) return;
  const NONCE = ${JSON.stringify(nonce)};
  const HOST_ID = ${JSON.stringify(HANDOFF_HOST_ID)};
  const WAKE = ${JSON.stringify(HANDOFF_WAKE_EVENT)};
  const stateFn = window[${JSON.stringify(HANDOFF_STATE_BINDING)}];
  const doneFn = window[${JSON.stringify(HANDOFF_DONE_BINDING)}];
  if (typeof stateFn !== 'function' || typeof doneFn !== 'function') return;
  const IMPORTANT = {
    all: 'initial', position: 'fixed', right: '16px', bottom: '16px', left: 'auto', top: 'auto',
    display: 'block', visibility: 'visible', opacity: '1', 'pointer-events': 'auto',
    width: 'max-content', 'max-width': 'min(420px, calc(100vw - 32px))', height: 'auto', margin: '0', transform: 'none',
    'z-index': '2147483647',
  };
  const STOPPED = ['pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'contextmenu', 'auxclick', 'touchstart', 'touchend', 'keydown', 'keyup', 'keypress'];
  let host = null;
  let label = null;
  let dropped = null;
  const toText = String;
  const uncurry = Function.prototype.bind.bind(Function.prototype.call);
  const addListener = uncurry(EventTarget.prototype.addEventListener);
  const getter = (proto, name) => Object.getOwnPropertyDescriptor(proto, name).get;
  const setter = (proto, name) => Object.getOwnPropertyDescriptor(proto, name).set;
  const setText = uncurry(setter(Node.prototype, 'textContent'));
  const setTitle = uncurry(setter(HTMLElement.prototype, 'title'));
  const getStyle = uncurry(getter(HTMLElement.prototype, 'style'));
  const setProp = uncurry(CSSStyleDeclaration.prototype.setProperty);
  const appendChild = uncurry(Element.prototype.append);
  const appendToRoot = uncurry(DocumentFragment.prototype.append);
  const removeNode = uncurry(Element.prototype.remove);
  const getRoot = uncurry(getter(Document.prototype, 'documentElement'));
  const getParent = uncurry(getter(Node.prototype, 'parentNode'));
  const getBox = uncurry(Element.prototype.getBoundingClientRect);
  const getTarget = uncurry(getter(Event.prototype, 'target'));
  const getX = uncurry(getter(MouseEvent.prototype, 'clientX'));
  const getY = uncurry(getter(MouseEvent.prototype, 'clientY'));
  const getPointerId = uncurry(getter(PointerEvent.prototype, 'pointerId'));
  const stopPropagation = uncurry(Event.prototype.stopPropagation);
  const capture = uncurry(Element.prototype.setPointerCapture);
  const trustedOf = uncurry(Object.getOwnPropertyDescriptor(new Event('x'), 'isTrusted').get);
  const trusted = (event) => { try { return trustedOf(event) === true; } catch { return false; } };
  const apply = (el, styles) => { const style = getStyle(el); for (const k in styles) setProp(style, k, styles[k], 'important'); };
  const build = () => {
    host = document.createElement('div');
    host.id = HOST_ID;
    apply(host, IMPORTANT);
    const root = host.attachShadow({ mode: 'closed' });
    const pill = document.createElement('div');
    label = document.createElement('span');
    const button = document.createElement('button');
    button.type = 'button';
    setText(button, 'Done');
    appendChild(pill, label, button);
    appendToRoot(root, pill);
    apply(pill, { display: 'flex', 'align-items': 'flex-start', gap: '10px', padding: '6px 6px 6px 12px', background: '#1d2530', color: '#fff', font: '13px/1.3 system-ui, sans-serif', 'border-radius': '14px', 'box-sizing': 'border-box', 'max-width': '100%', 'box-shadow': '0 2px 10px rgba(0,0,0,.35)', cursor: 'grab', 'user-select': 'none', 'touch-action': 'none' });
    apply(label, { display: '-webkit-box', '-webkit-box-orient': 'vertical', '-webkit-line-clamp': '4', overflow: 'hidden', 'overflow-wrap': 'anywhere', 'min-width': '0' });
    apply(button, { all: 'unset', 'box-sizing': 'border-box', background: '#2f7d4f', color: '#fff', padding: '4px 14px', 'align-self': 'stretch', display: 'flex', 'align-items': 'center', 'border-radius': '999px', 'font-weight': '600', cursor: 'pointer', 'flex-shrink': '0' });
    addListener(button, 'click', (event) => {
      if (!trusted(event)) return;
      Promise.resolve(doneFn(NONCE)).catch(() => {});
    });
    let grab = null;
    addListener(pill, 'pointerdown', (event) => {
      if (getTarget(event) === button) return;
      const box = getBox(host);
      grab = { dx: getX(event) - box.left, dy: getY(event) - box.top };
      capture(pill, getPointerId(event));
    });
    addListener(pill, 'pointermove', (event) => {
      if (!grab) return;
      const box = getBox(host);
      const left = Math.min(Math.max(0, getX(event) - grab.dx), Math.max(0, innerWidth - box.width));
      const top = Math.min(Math.max(0, getY(event) - grab.dy), Math.max(0, innerHeight - box.height));
      dropped = { left: left + 'px', top: top + 'px', right: 'auto', bottom: 'auto' };
      apply(host, dropped);
    });
    const release = () => { grab = null; };
    addListener(pill, 'pointerup', release);
    addListener(pill, 'pointercancel', release);
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }');
      root.adoptedStyleSheets = [sheet];
    } catch {}
    const stop = (event) => stopPropagation(event);
    for (const type of STOPPED) {
      addListener(root, type, stop);
      addListener(host, type, stop);
    }
  };
  const show = (text) => {
    setText(label, text);
    setTitle(label, text);
    apply(host, IMPORTANT);
    if (dropped) apply(host, dropped);
    const parent = getRoot(document);
    if (parent && getParent(host) !== parent) appendChild(parent, host);
  };
  const hide = () => { if (host && getParent(host)) removeNode(host); };
  let timer = null;
  const stopPolling = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
  let generation = 0;
  const tick = async () => {
    const began = generation;
    let state;
    try { state = await stateFn(); } catch { return; }
    if (state && state.waiting) {
      show(toText(state.text));
      return;
    }
    if (began !== generation) return;
    hide();
    stopPolling();
  };
  const start = () => {
    generation++;
    if (timer === null) timer = setInterval(tick, 500);
    tick();
  };
  build();
  addListener(window, WAKE, start);
  start();
})();`;
}

// packages/consent/src/rules.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join as join2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var require2 = createRequire(import.meta.url);
var bundledFixtureRules = fileURLToPath2(new URL("./rules/fixture-site.json", import.meta.url));
var fixtureRulesPath = existsSync2(bundledFixtureRules) ? bundledFixtureRules : fileURLToPath2(new URL("../rules/fixture-site.json", import.meta.url));
function readRuleFile(path) {
  const parsed = JSON.parse(readFileSync2(path, "utf8"));
  if (!parsed || !Array.isArray(parsed.autoconsent)) {
    throw new Error(`Rule file ${path} must be a JSON object with an "autoconsent" array of rules`);
  }
  return parsed.autoconsent;
}
function bundledRules() {
  return require2("@duckduckgo/autoconsent/rules/rules.json").autoconsent;
}
function contentScriptSource() {
  const entry = require2.resolve("@duckduckgo/autoconsent");
  return readFileSync2(join2(dirname(entry), "autoconsent.playwright.js"), "utf8");
}
function mergeRules(extra, bundled) {
  const names = new Set(extra.map((rule) => rule.name));
  return [...extra, ...bundled.filter((rule) => !names.has(rule.name))];
}

// packages/consent/src/driver.ts
var ConsentDriver = class {
  #frames = /* @__PURE__ */ new WeakMap();
  #listeners = /* @__PURE__ */ new Set();
  #rules;
  #config;
  #detectWindowMs;
  options;
  /** Names of the rules sent to autoconsent, one per rule. */
  ruleNames;
  constructor(options) {
    this.options = {
      ruleFiles: options.ruleFiles ?? [],
      fixtureRules: options.fixtureRules !== false,
      detectRetries: options.detectRetries ?? 10,
      disabledCmps: options.disabledCmps ?? []
    };
    const extra = [
      ...options.fixtureRules === false ? [] : readRuleFile(fixtureRulesPath),
      ...(options.ruleFiles ?? []).flatMap(readRuleFile)
    ];
    const rules = mergeRules(extra, bundledRules());
    this.ruleNames = rules.map((rule) => String(rule.name));
    this.#rules = JSON.stringify({ autoconsent: rules });
    this.#detectWindowMs = (options.detectRetries ?? 10) * 500 + 1e3;
    this.#config = JSON.stringify({
      enabled: true,
      autoAction: null,
      disabledCmps: options.disabledCmps ?? [],
      enablePrehide: false,
      enableCosmeticRules: false,
      detectRetries: options.detectRetries ?? 10
    });
  }
  async install(context) {
    await context.exposeBinding(
      "autoconsentSendMessage",
      (source2, msg) => this.#onMessage(source2.frame, msg)
    );
    const source = contentScriptSource();
    await context.addInitScript({ content: source });
    const frames = context.pages().flatMap((page2) => page2.frames());
    await Promise.all(frames.map((frame) => frame.evaluate(source).catch(() => {
    })));
  }
  /** True once autoconsent's content script has started in the frame. */
  isRunningIn(frame) {
    return (this.#frames.get(frame)?.detectT ?? 0) > 0;
  }
  async #onMessage(frame, msg) {
    const state = this.#state(frame);
    switch (msg.type) {
      case "init":
        this.#frames.set(frame, {
          detected: false,
          cmp: null,
          shownT: null,
          acted: false,
          detectT: Date.now(),
          resultSeq: 0,
          result: null
        });
        await frame.evaluate(`autoconsentReceiveMessage({ type: 'initResp', config: ${this.#config}, rules: ${this.#rules} })`).catch(() => {
        });
        this.#notify();
        return;
      case "cmpDetected":
        state.detected = true;
        state.cmp = msg.cmp ?? null;
        break;
      case "popupFound":
        if (state.shownT === null) state.cmp = msg.cmp ?? state.cmp;
        state.shownT = Date.now();
        break;
      case "optInResult":
      case "optOutResult":
        state.resultSeq += 1;
        state.result = msg.result ?? false;
        break;
      case "eval": {
        const result = await frame.evaluate(msg.code ?? "false").catch(() => false);
        await frame.evaluate(
          `autoconsentReceiveMessage({ id: ${JSON.stringify(msg.id)}, type: 'evalResp', result: ${JSON.stringify(result)} })`
        ).catch(() => {
        });
        return;
      }
      default:
        return;
    }
    this.#notify();
  }
  #notify() {
    for (const listener of this.#listeners) listener();
  }
  #state(frame) {
    let state = this.#frames.get(frame);
    if (!state) {
      state = { detected: false, cmp: null, shownT: null, acted: false, detectT: 0, resultSeq: 0, result: null };
      this.#frames.set(frame, state);
    }
    return state;
  }
  async #waitUntil(find, timeoutMs) {
    const found = find();
    if (found !== void 0) return found;
    return new Promise((resolve5) => {
      const done = (value) => {
        clearTimeout(timer);
        this.#listeners.delete(check);
        resolve5(value);
      };
      const check = () => {
        const value = find();
        if (value !== void 0) done(value);
      };
      const timer = setTimeout(() => done(void 0), timeoutMs);
      this.#listeners.add(check);
    });
  }
  #shownFrame(frames) {
    let best;
    for (const frame of frames()) {
      const shownT = this.#frames.get(frame)?.shownT;
      if (shownT != null && (!best || shownT > best.shownT)) best = { frame, shownT };
    }
    return best?.frame;
  }
  // Autoconsent reports a popup once per document and gives up looking after its detection
  // retries. Running detection again (rules are already loaded, so none are sent) reports a
  // banner that opened later, or that was reopened after an action.
  async #redetect(frames, timeoutMs) {
    const now = Date.now();
    await Promise.all(
      frames.map(async (frame) => {
        const state = this.#frames.get(frame);
        if (!state?.detectT || state.shownT != null) return;
        if (!state.acted && now - state.detectT < this.#detectWindowMs) return;
        state.acted = false;
        state.detectT = now;
        await withDeadline(
          frame.evaluate(`autoconsentReceiveMessage({ type: 'initResp', config: ${this.#config}, rules: null })`),
          timeoutMs
        );
      })
    );
  }
  async #waitForBanner(frames, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    for (; ; ) {
      const redetect = this.#redetect(frames(), Math.max(0, deadline - Date.now()));
      const early = await Promise.race([
        redetect.then(() => void 0),
        this.#waitUntil(() => this.#shownFrame(frames), Math.max(0, deadline - Date.now()))
      ]);
      if (early) return early;
      await redetect;
      const remaining2 = deadline - Date.now();
      const found = await this.#waitUntil(() => this.#shownFrame(frames), Math.max(0, Math.min(remaining2, 1e3)));
      if (found || remaining2 <= 1e3) return found;
    }
  }
  async answer(target, action, timeoutMs) {
    const frames = () => "frames" in target ? target.frames() : target.pages().flatMap((p) => p.frames());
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
        result: "banner not shown",
        ...running ? {} : { note: "autoconsent did not start in any frame" },
        t: now,
        tEnd: now
      };
    }
    const state = this.#state(shownFrame);
    const base2 = { detected: true, shown: true, cmp: state.cmp, action };
    if (action === "none") return { ...base2, result: "ok", t: state.shownT ?? Date.now(), tEnd: state.shownT ?? Date.now() };
    const before = state.resultSeq;
    state.shownT = null;
    state.acted = true;
    const message = action === "accept" ? "optIn" : "optOut";
    const sentAt = Date.now();
    const started = await withDeadline(
      shownFrame.evaluate(
        // The start is read first: a rule that clicks at once runs the page's handler inside the message.
        `(() => { const t0 = performance.timeOrigin + performance.now(); autoconsentReceiveMessage({ type: '${message}' }); return t0; })()`
      ),
      timeoutMs
    );
    if (started.status === "timeout") {
      const failedT = Date.now();
      const note = `the page stayed busy for the consent timeout (${timeoutMs / 1e3}s) after the banner action started. The click may still have run. Raise options.consentTimeout if the site's banner handler is slow`;
      return { ...base2, result: "failed", note, t: sentAt, tEnd: failedT };
    }
    if (started.status === "error") {
      const failedT = Date.now();
      return { ...base2, result: "failed", note: "the action could not be sent to the page", t: failedT, tEnd: failedT };
    }
    const t = started.value;
    const outcome = await this.#waitUntil(() => {
      const current = this.#frames.get(shownFrame);
      if (current !== state) return "navigated";
      if (state.resultSeq <= before) return void 0;
      return state.result ? "ok" : "rule failed";
    }, Math.max(0, timeoutMs - (Date.now() - sentAt)));
    const reported = outcome === "ok";
    const hostEnd = t + (Date.now() - sentAt);
    const readPageEnd = async () => {
      try {
        return Math.max(hostEnd, await shownFrame.evaluate("performance.timeOrigin + performance.now()"));
      } catch {
        try {
          return Math.max(hostEnd, await shownFrame.page().mainFrame().evaluate("performance.timeOrigin + performance.now()"));
        } catch {
          return hostEnd;
        }
      }
    };
    const end = await withDeadline(readPageEnd(), 500);
    const tEnd = end.status === "ok" ? end.value : hostEnd;
    return {
      ...base2,
      result: reported ? "ok" : "failed",
      ...reported ? {} : { note: failureNote(outcome, action, state.cmp, timeoutMs) },
      t,
      tEnd
    };
  }
};
function failureNote(outcome, action, cmp, timeoutMs) {
  if (outcome === "rule failed") {
    const rule = cmp ? ` for ${cmp}` : "";
    return `autoconsent ran the ${action} rule${rule} and the rule reported failure. A control it needs may be missing, or a step after the click may have failed`;
  }
  if (outcome === "navigated") {
    return "the page or frame navigated before autoconsent reported a result. The click may have run";
  }
  return `autoconsent sent no result within the consent timeout (${timeoutMs / 1e3}s). Raise options.consentTimeout if the site is slow`;
}
async function withDeadline(read, timeoutMs) {
  let timer;
  const settled = read.then(
    (value) => ({ status: "ok", value }),
    () => ({ status: "error" })
  );
  const result = await Promise.race([
    settled,
    new Promise((resolve5) => {
      timer = setTimeout(() => resolve5({ status: "timeout" }), timeoutMs);
    })
  ]);
  clearTimeout(timer);
  return result;
}
var drivers = /* @__PURE__ */ new WeakMap();
async function installConsent(context, options = {}) {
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
function assertSameOptions(driver, options) {
  for (const key of ["ruleFiles", "fixtureRules", "detectRetries", "disabledCmps"]) {
    const wanted = options[key];
    if (wanted !== void 0 && JSON.stringify(wanted) !== JSON.stringify(driver.options[key])) {
      throw new Error(
        `Consent is already installed on this context with a different "${key}" option; set options once in installConsent`
      );
    }
  }
}

// packages/consent/src/epochs.ts
var DEFAULT_LEAD_WINDOW_MS = 50;
var DEFAULT_PAIR_WINDOW_MS = 2e3;
function labelOf(state) {
  const known = Object.values(state).filter((v) => v !== "unknown");
  if (known.length > 0 && known.every((v) => v === "granted")) return "granted";
  if (known.length > 0 && known.every((v) => v === "denied")) return "denied";
  return "mixed";
}
function stateOf(action) {
  const v = action === "accept" ? "granted" : "denied";
  return { analytics: v, ads: v, adUserData: v, adPersonalization: v };
}
function bannerFor(banners, t, pairWindowMs, leadWindowMs) {
  const before = banners.findLastIndex((b) => b.t <= t && t <= (b.tEnd ?? b.t) + pairWindowMs);
  if (before >= 0) return before;
  return banners.findIndex((b) => b.t > t && b.t - t <= leadWindowMs);
}
function mergeChanges(banners, updates, pairWindowMs, leadWindowMs) {
  const sortedBanners = [...banners].sort((a, b) => a.t - b.t);
  const owned = sortedBanners.map(() => []);
  const changes = [];
  for (const update of updates) {
    const i = bannerFor(sortedBanners, update.t, pairWindowMs, leadWindowMs);
    if (i >= 0) owned[i].push(update);
    else changes.push({ t: update.t, source: "consentMode", state: update.state, label: labelOf(update.state), decision: false });
  }
  sortedBanners.forEach((banner, i) => {
    const own = owned[i];
    const bannerT = banner.tEnd ?? banner.t;
    const firstUpdateT = own[0]?.t ?? Infinity;
    changes.push({
      t: Math.min(bannerT, firstUpdateT),
      source: firstUpdateT < bannerT ? "consentMode" : "banner",
      state: own[own.length - 1]?.state ?? stateOf(banner.action),
      label: labelOf(stateOf(banner.action)),
      decision: true,
      decisionT: banner.t
    });
  });
  return changes.sort((a, b) => a.t - b.t);
}
function buildEpochs(banners, modeChanges, options) {
  const sorted = [...modeChanges].sort((a, b) => a.t - b.t || Number(a.command === "update") - Number(b.command === "update"));
  const firstUpdateT = sorted.find((c) => c.command === "update")?.t ?? Infinity;
  const firstDecisionT = Math.min(firstUpdateT, ...banners.map((b) => b.t));
  let initial = unknownConsent;
  let running = unknownConsent;
  const updates = [];
  for (const change of sorted) {
    if (change.command === "default") {
      if (change.t > firstDecisionT) continue;
      initial = running = { ...running, ...change.signals };
    } else {
      running = { ...running, ...change.signals };
      updates.push({ ...change, state: running });
    }
  }
  const pairWindowMs = options.pairWindowMs ?? DEFAULT_PAIR_WINDOW_MS;
  const epochs = [
    { startT: options.startT, endT: null, source: "start", state: initial, label: "undecided" }
  ];
  for (const change of mergeChanges(banners, updates, pairWindowMs, options.leadWindowMs ?? DEFAULT_LEAD_WINDOW_MS)) {
    const current = epochs[epochs.length - 1];
    const label = change.label;
    if (current.label === "undecided" && !change.decision && !Object.values(change.state).includes("granted")) {
      current.state = change.state;
      continue;
    }
    const sameState = JSON.stringify(current.state) === JSON.stringify(change.state);
    if (!change.decision && sameState) continue;
    if (sameState && current.label === label) continue;
    current.endT = change.t;
    epochs.push({ startT: change.t, endT: null, source: change.source, state: change.state, label, ...change.decisionT === void 0 ? {} : { decisionT: change.decisionT } });
  }
  return markWithdrawals(epochs);
}
function markWithdrawals(epochs) {
  const granted = /* @__PURE__ */ new Set();
  for (const epoch of epochs) {
    if (epoch.label === "undecided" || epoch.label === "withdrawn") continue;
    const signals = Object.entries(epoch.state);
    if (signals.some(([signal, value]) => value === "denied" && granted.has(signal))) {
      epoch.outcome = epoch.label;
      epoch.label = "withdrawn";
    }
    for (const [signal, value] of signals) if (value === "granted") granted.add(signal);
  }
  return epochs;
}

// packages/recorder/src/recorder.ts
import {
  chromium,
  request as playwrightRequest
} from "playwright";

// packages/recorder/src/frame-page.ts
function createPageNumbers() {
  const numbers = /* @__PURE__ */ new WeakMap();
  let next = 0;
  return (page2) => {
    let number = numbers.get(page2);
    if (number === void 0) {
      number = next++;
      numbers.set(page2, number);
    }
    return number;
  };
}

// packages/recorder/src/datalayer-tally.ts
var MAX_TALLY_KEYS = 256;
var PayloadCounts = class _PayloadCounts {
  counts = /* @__PURE__ */ new Map();
  cappedDocuments = /* @__PURE__ */ new Set();
  static key(frame, d, layer, a) {
    return `${frame}\0${d}\0${layer}\0${a ?? ""}`;
  }
  static documentKey(frame, d) {
    return `${frame}\0${d}`;
  }
  add(payload, frame, names) {
    const { d, a } = payload;
    const layer = payload.layer === void 0 ? "dataLayer" : payload.layer;
    if (typeof d !== "string" || d.length > 64 || !Number.isSafeInteger(a) || a < 0) return;
    if (typeof layer !== "string" || !names.includes(layer)) return;
    const key = _PayloadCounts.key(frame, d, layer, a);
    const seen = this.counts.get(key);
    if (seen !== void 0) this.counts.set(key, seen + 1);
    else if (this.counts.size < MAX_TALLY_KEYS) this.counts.set(key, 1);
    else this.cappedDocuments.add(_PayloadCounts.documentKey(frame, d));
  }
  /** `undefined` for a document that had a key refused at the cap. */
  received(frame, d, layer, a) {
    const seen = this.counts.get(_PayloadCounts.key(frame, d, layer, a));
    if (seen !== void 0) return seen;
    return this.cappedDocuments.has(_PayloadCounts.documentKey(frame, d)) ? void 0 : 0;
  }
};
var isCount = (value) => Number.isSafeInteger(value) && value >= 0;
function parseNames(text2) {
  if (typeof text2 !== "string" || text2.length > 4096) return [];
  try {
    const parsed = JSON.parse(text2);
    return Array.isArray(parsed) ? parsed.filter((n) => typeof n === "string") : [];
  } catch {
    return [];
  }
}
function validateTally(frame, value, names) {
  if (typeof value !== "object" || value === null) return null;
  const { d, arrays, untrapped } = value;
  if (typeof d !== "string" || d.length > 64 || !Array.isArray(arrays)) return null;
  const kept = [];
  for (const entry of arrays) {
    if (typeof entry !== "object" || entry === null) continue;
    const { layer, a, length, posted } = entry;
    if (typeof layer !== "string" || !names.includes(layer)) continue;
    if (!isCount(length) || !isCount(posted) || !(a === null || isCount(a))) continue;
    kept.push({ layer, a, length, posted });
  }
  const untrappedKept = parseNames(untrapped).filter((n) => n !== DEFAULT_DATALAYER && names.includes(n));
  return { frame, d, arrays: kept, untrapped: [...new Set(untrappedKept)] };
}
function postedAhead(tallies, counts) {
  return tallies.some(
    (tally) => tally.arrays.some((array) => {
      if (array.a === null) return false;
      const received = counts.received(tally.frame, tally.d, array.layer, array.a);
      return received !== void 0 && received < array.posted;
    })
  );
}
function buildTallyFlags(runId, tallies, counts) {
  const flags2 = [];
  const done = /* @__PURE__ */ new Set();
  for (const tally of tallies) {
    for (const array of tally.arrays) {
      const received = counts.received(tally.frame, tally.d, array.layer, array.a);
      if (received === void 0 || array.length <= received) continue;
      const once = `${tally.frame}\0${array.layer}`;
      if (done.has(once)) continue;
      done.add(once);
      flags2.push({
        type: "flag",
        id: newId("flag"),
        runId,
        kind: "dataLayerIncomplete",
        recordIds: [],
        detail: `Frame ${tally.frame}: ${array.layer} holds ${array.length} items, and ${received} were recorded. A page script may have replaced ${array.layer}.push or the array.`
      });
    }
  }
  return flags2;
}

// packages/recorder/src/gtm-override.ts
import { getDomain as getDomain2 } from "tldts";
var GTM_ORIGIN = "https://www.googletagmanager.com";
var TEST_GTM_ORIGIN_ENV = "TAGREEVE_TEST_GTM_ORIGIN";
var CONTAINER = /^GTM-[A-Z0-9]+$/;
var AUTH = /^[A-Za-z0-9_-]+$/;
var PREVIEW = /^env-\d+$/;
var GtmOverrideError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "GtmOverrideError";
  }
};
function parseGtmOverride(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new GtmOverrideError("the GTM override must be a JSON object");
  const o = input;
  const known = /* @__PURE__ */ new Set(["container", "gtmAuth", "gtmPreview", "expectedTags", "loader"]);
  if (Object.keys(o).some((k) => !known.has(k))) {
    throw new GtmOverrideError("the GTM override has unknown fields. Allowed: container, gtmAuth, gtmPreview, expectedTags, loader");
  }
  if (typeof o.container !== "string" || !CONTAINER.test(o.container)) {
    throw new GtmOverrideError("container must be a string that matches ^GTM-[A-Z0-9]+$");
  }
  if (typeof o.gtmAuth !== "string" || !AUTH.test(o.gtmAuth)) {
    throw new GtmOverrideError('gtmAuth must be a non-empty string of letters, digits, "-" and "_"');
  }
  if (typeof o.gtmPreview !== "string" || !PREVIEW.test(o.gtmPreview)) {
    throw new GtmOverrideError("gtmPreview must look like env-12");
  }
  const expectedTags = [];
  if (o.expectedTags !== void 0) {
    if (!Array.isArray(o.expectedTags)) throw new GtmOverrideError("expectedTags must be a list");
    for (const [i, tag] of o.expectedTags.entries()) {
      const t = tag;
      if (typeof t !== "object" || t === null || typeof t.id !== "string" || t.id === "") {
        throw new GtmOverrideError(`expectedTags[${i}] needs a string id`);
      }
      if (t.name !== void 0 && t.name !== null && typeof t.name !== "string") {
        throw new GtmOverrideError(`expectedTags[${i}].name must be a string`);
      }
      expectedTags.push({ id: t.id, name: typeof t.name === "string" ? t.name : null });
    }
  }
  const result = { container: o.container, gtmAuth: o.gtmAuth, gtmPreview: o.gtmPreview, expectedTags };
  if (o.loader !== void 0) result.loader = parseLoader(o.loader);
  return result;
}
function parseLoader(input) {
  const bad2 = (m) => new GtmOverrideError(m);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw bad2('loader must be an object like {"replace": "<script URL>"} or {"match": "<regex>"}');
  }
  const l = input;
  if (Object.keys(l).some((k) => k !== "replace" && k !== "match")) throw bad2("loader has unknown fields. Allowed: replace, match");
  if (l.replace === void 0 && l.match === void 0) throw bad2("loader needs replace (a script URL) or match (a regex)");
  const result = {};
  if (l.replace !== void 0) {
    if (typeof l.replace !== "string") throw bad2("loader.replace must be a script URL");
    let url;
    try {
      url = new URL(l.replace);
    } catch {
      throw bad2("loader.replace must be an absolute http or https URL");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") throw bad2("loader.replace must be an absolute http or https URL");
    result.replace = url.href;
  }
  if (l.match !== void 0) {
    if (typeof l.match !== "string" || l.match === "") throw bad2("loader.match must be a non-empty regular expression string");
    try {
      new RegExp(l.match);
    } catch {
      throw bad2("loader.match is not a valid regular expression");
    }
    result.match = l.match;
  }
  return result;
}
function parseTestGtmOrigin(value) {
  if (value === void 0 || value === "") return void 0;
  const bad2 = () => new GtmOverrideError(`${TEST_GTM_ORIGIN_ENV} must be http://localhost, http://127.0.0.1 or http://[::1], with an optional port and nothing else`);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw bad2();
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "http:" || !loopback || /[?#@]/.test(value) || url.username || url.password || url.pathname !== "/") throw bad2();
  return url.origin;
}
function isGtmJsUrl(url) {
  try {
    const u = new URL(url);
    return u.origin === GTM_ORIGIN && u.pathname === "/gtm.js";
  } catch {
    return false;
  }
}
function matchesGtmContainer(url, container) {
  return isGtmJsUrl(url) && new URL(url).searchParams.get("id") === container;
}
function matchesLoaderContainer(inner, container) {
  try {
    const u = new URL(inner);
    return u.pathname === "/gtm.js" && u.searchParams.get("id") === container;
  } catch {
    return false;
  }
}
function previewFetchUrl(override, origin = GTM_ORIGIN, pageParams) {
  const q = new URLSearchParams({ id: override.container, gtm_auth: override.gtmAuth, gtm_preview: override.gtmPreview, gtm_cookies_win: "x" });
  for (const name of ["l", "gtm_debug"]) {
    const value = pageParams?.get(name);
    if (value) q.set(name, value);
  }
  return `${origin}/gtm.js?${q.toString()}`;
}
function sameUrl(a, b) {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false;
  }
}
function matchGtmRequest(liveUrl, record, override) {
  if (matchesGtmContainer(liveUrl, override.container)) {
    return { applied: { way: "direct", url: record.url }, pageParams: new URL(liveUrl).searchParams };
  }
  const replaced = override.loader?.replace !== void 0 && sameUrl(liveUrl, override.loader.replace) || matchesLoaderPattern(liveUrl, record.resourceType, override.loader);
  if (replaced) {
    return {
      applied: { way: "replace", url: record.url, loses: "everything the loader does beyond fetching the container" },
      pageParams: new URL(liveUrl).searchParams
    };
  }
  const inner = record.resourceType === "script" ? unwrapStapeLoader({ ...record, url: liveUrl }) : void 0;
  if (inner && matchesLoaderContainer(inner.url, override.container)) {
    return {
      applied: { way: "loader", loader: "stape", url: record.url, loses: "nothing known; the loader script runs unchanged" },
      pageParams: new URL(inner.url).searchParams
    };
  }
  return void 0;
}
function testOriginUrl(requestUrl, origin) {
  const u = new URL(requestUrl);
  return `${origin}${u.pathname}${u.search}`;
}
function matchesLoaderPattern(url, resourceType, loader) {
  return resourceType === "script" && loader?.match !== void 0 && new RegExp(loader.match).test(url);
}
var GOOGLE_HOST = /(^|\.)(googletagmanager|google-analytics|googleadservices|doubleclick)\.(com|net)$/;
function isLoaderCandidate(url, resourceType) {
  if (resourceType !== "script") return false;
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && !GOOGLE_HOST.test(u.hostname) && u.pathname.endsWith(".js") && u.search !== "";
  } catch {
    return false;
  }
}
function isSameOrigin(url, site) {
  try {
    return new URL(url).origin === new URL(site).origin;
  } catch {
    return false;
  }
}
function isCrossOriginLoaderCandidate(url, resourceType, site) {
  return isLoaderCandidate(url, resourceType) && !isSameOrigin(url, site);
}
function isSniffableLoader(url, resourceType, site, firstPartyHosts = []) {
  return isCrossOriginLoaderCandidate(url, resourceType, site) && isLoaderHost(url, site, firstPartyHosts);
}
function isLoaderHost(url, site, firstPartyHosts = []) {
  try {
    const siteHost = new URL(site).hostname;
    const host = new URL(url).hostname;
    const loopback = (h) => ["localhost", "127.0.0.1", "[::1]"].includes(h);
    if (loopback(siteHost)) return loopback(host);
    if (hostMatches(host, firstPartyHosts)) return true;
    const domain = getDomain2(siteHost, { allowPrivateDomains: true });
    return domain !== null && getDomain2(host, { allowPrivateDomains: true }) === domain;
  } catch {
    return false;
  }
}
function bodyHasContainer(body, container) {
  if (!body.includes("google_tag_manager")) return false;
  const escaped = container.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`).test(body);
}
function withoutQueryValues(url) {
  try {
    const u = new URL(url);
    const keys = [...new Set(u.searchParams.keys())];
    return `${u.origin}${u.pathname}${keys.length ? `?${keys.map((k) => `${k}=\u2026`).join("&")}` : ""}`;
  } catch {
    return "(unparsable URL)";
  }
}
var REPLACE_OR_MATCH = '"loader": {"replace": "<script URL>"} or {"match": "<regex>"}';
function loaderHint(sniffed, seen) {
  const checked = new Set(sniffed.map(withoutQueryValues));
  const urls = [...new Set([...sniffed, ...seen].map(withoutQueryValues))].slice(0, 10);
  if (urls.length === 0) return `. If the page uses a custom loader, add ${REPLACE_OR_MATCH} to the override file`;
  const unchecked = urls.some((u) => !checked.has(u));
  const advice = unchecked ? "; to have the default way check a host automatically, add it to options.firstPartyHosts" : "";
  return `. Cross-origin scripts that were not the container (query values hidden): ${urls.join(", ")}. If one is your loader, add ${REPLACE_OR_MATCH} to the override file${advice}`;
}
function gtmFailureMessage(override, applied, fetchError, hint = "") {
  const { container } = override;
  const replace = override.loader?.replace;
  if (applied.length === 0) {
    return `no container request matched: the page never requested https://www.googletagmanager.com/gtm.js?id=${container}, a Stape-style loader for it${replace ? `, or ${replace}` : ""}, and no loader script held the container${hint}`;
  }
  const bad2 = applied.find((a) => a.status !== 200);
  if (bad2) {
    if (bad2.status === 0) return `the preview build of ${container} could not be fetched${fetchError ? `: ${fetchError}` : ""}`;
    const note = bad2.status === 404 ? " (the environment may have no version)" : "";
    return `the preview build of ${container} returned status ${bad2.status}${note}`;
  }
  if (replace && !applied.some((a) => a.way === "replace")) return `loader.replace was set but the page never requested ${replace}`;
  return void 0;
}

// packages/recorder/src/datalayer-names.ts
var GOOGLE_TAG_ID = /^(GTM|G|GT|AW|DC)-[A-Z0-9]+$/;
var LOADER_PATH = /\/(gtm\.js|gtag\/js)$/;
function isGoogleHostLoaderUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname === "www.googletagmanager.com" && LOADER_PATH.test(parsed.pathname);
  } catch {
    return false;
  }
}
function loaderName(url, googleOnly) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return void 0;
  }
  if (!LOADER_PATH.test(parsed.pathname)) return void 0;
  if (googleOnly && !GOOGLE_HOST.test(parsed.hostname) && !GOOGLE_TAG_ID.test(parsed.searchParams.get("id") ?? "")) return void 0;
  const name = parsed.searchParams.get("l");
  return name === null || name === "" ? void 0 : name;
}
function loaderLayerName(req) {
  const direct2 = loaderName(req.url, true);
  if (direct2 !== void 0) return direct2;
  const real = unwrapStapeLoader(req);
  return real ? loaderName(real.url, false) : void 0;
}
var MAX_LISTED_NAMES = 5;
function buildDataLayerNotHookedFlag(input) {
  const untrapped = new Set(input.untrapped ?? []);
  const hooked = new Set([DEFAULT_DATALAYER, ...input.hooked].filter((name) => !untrapped.has(name)));
  const misses = input.loaders.filter((l) => !hooked.has(l.name));
  if (misses.length === 0) return void 0;
  const names = [...new Set(misses.map((m) => isDataLayerName(m.name) && !isValueSegment(m.name) ? `"${m.name}"` : "(other)"))];
  const listed = names.slice(0, MAX_LISTED_NAMES).join(", ");
  const rest = names.length - MAX_LISTED_NAMES;
  const shown2 = rest > 0 ? `${listed} and ${rest} more` : listed;
  const plural4 = names.length > 1;
  const advice = misses.every((m) => untrapped.has(m.name) && input.hooked.includes(m.name)) ? "The page defines them in a way the hook cannot trap." : "Add them to options.dataLayerNames.";
  return {
    type: "flag",
    id: newId("flag"),
    runId: input.runId,
    kind: "dataLayerNotHooked",
    recordIds: misses.map((m) => m.id),
    detail: plural4 ? `Google loaders name the data layers ${shown2}, which are not hooked, so pushes to them are not recorded. ${advice}` : `A Google loader names the data layer ${shown2}, which is not hooked, so pushes to it are not recorded. ${advice.replace("them", "it")}`
  };
}
function buildDataLayerReassignedFlags(input) {
  const frames = new Set(input.reassigns.filter((r) => input.loaders.some((l) => l.doc === r.doc && l.t <= r.t)).map((r) => r.n));
  return [...frames].sort((a, b) => a - b).map((n) => ({
    type: "flag",
    id: newId("flag"),
    runId: input.runId,
    kind: "dataLayerReassigned",
    recordIds: [],
    detail: `Frame ${n} replaced window.dataLayer with a new array after a Google loader request. Pushes to the new array are still recorded.`
  }));
}

// packages/recorder/src/tag-report.ts
var TAG_REPORT_BINDING = "tagreeveTagReport";
var MAX_EVENT = 256;
var MAX_VERSION = 32;
var MAX_TAGS = 500;
var MAX_TAG_ID = 32;
var MAX_STATUS = 32;
var MAX_NAME = 256;
var MAX_CLIENT = 256;
var CONTAINER2 = /^GTM-[A-Z0-9]+$/;
var TAG_ID4 = /^[0-9]+$/;
var isBad = (value) => typeof value === "object" && value !== null && "bad" in value;
function typeClass(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  const type = typeof value;
  return type === "string" || type === "number" || type === "boolean" || type === "undefined" ? type : "object";
}
var bad = (what, value) => ({ bad: what, got: typeClass(value) });
function digits(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  if (typeof value === "string" && value.length <= MAX_TAG_ID && TAG_ID4.test(value)) return value;
  return null;
}
function parseTag(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return bad("tag", raw);
  const tag = raw;
  const id = digits(tag.id);
  if (id === null) return bad("tagId", tag.id);
  if (typeof tag.status !== "string" || tag.status.length > MAX_STATUS) return bad("tagStatus", tag.status);
  const time = tag.executionTime ?? null;
  if (time !== null && (typeof time !== "number" || !Number.isFinite(time))) return bad("executionTime", time);
  const name = tag.name ?? null;
  if (name !== null && (typeof name !== "string" || name.length > MAX_NAME)) return bad("tagName", name);
  return { id, name, status: tag.status, executionTime: time };
}
function invalidTagReport(what, got, ctx) {
  return {
    ok: false,
    invalid: {
      type: "invalidReport",
      id: newId("collectorReport"),
      runId: ctx.runId,
      t: ctx.t,
      error: `tagReport:${what}`,
      got,
      body: ""
    }
  };
}
function parseTagReport(payload, side, ctx) {
  const fail = (what, got) => invalidTagReport(what, got, ctx);
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return fail("payload", typeClass(payload));
  const p = payload;
  if (typeof p.container !== "string" || !CONTAINER2.test(p.container)) return fail("container", typeClass(p.container));
  if (typeof p.event !== "string" || p.event.length > MAX_EVENT) return fail("event", typeClass(p.event));
  const uniqueId = p.gtmUniqueEventId ?? null;
  if (uniqueId !== null && (typeof uniqueId !== "number" || !Number.isFinite(uniqueId))) return fail("gtmUniqueEventId", typeClass(uniqueId));
  const rawVersion = p.version ?? null;
  const version = typeof rawVersion === "number" ? digits(rawVersion) : typeof rawVersion === "string" && rawVersion.length <= MAX_VERSION ? rawVersion : null;
  if (rawVersion !== null && version === null) return fail("version", typeClass(rawVersion));
  const rawClient = side === "server" ? p.client ?? null : null;
  if (rawClient !== null && (typeof rawClient !== "string" || rawClient.length > MAX_CLIENT)) return fail("client", typeClass(rawClient));
  if (!Array.isArray(p.tags) || p.tags.length > MAX_TAGS) return fail("tags", typeClass(p.tags));
  const tags = [];
  for (const raw of p.tags) {
    const tag = parseTag(raw);
    if (isBad(tag)) return fail(tag.bad, tag.got);
    tags.push(tag);
  }
  const report = {
    type: "tagReport",
    id: newId("tagReport"),
    runId: ctx.runId,
    stepId: ctx.stepId,
    container: p.container,
    side,
    t: ctx.t,
    event: p.event,
    gtmUniqueEventId: uniqueId,
    ...rawClient !== null ? { client: rawClient } : {},
    ...ctx.frame ? { frame: { main: ctx.frame.main, n: ctx.frame.n } } : {},
    tags
  };
  return { ok: true, report, version };
}
function parseServerReportRequest(method, body, ctx) {
  if (method !== "POST") return invalidTagReport("method", "string", ctx);
  let payload;
  try {
    payload = JSON.parse(body ?? "");
  } catch {
    return invalidTagReport("json", "string", ctx);
  }
  return parseTagReport(payload, "server", ctx);
}

// packages/recorder/src/server-container/marker.ts
var MARKER_HEADER = "x-tagreeve";
var MARKER_VALUE = "1";

// packages/recorder/src/canary-routes.ts
var BODY_FIELD = "(body)";
var PATH_FIELD = "(path)";
var FRAGMENT_FIELD = "(fragment)";
var MAX_DEPTH4 = 2;
var COMPRESSED = /^(?:gzip|br|deflate|zstd|compress)\b/i;
var BINARY = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/;
function transformForms(value) {
  const buffer = Buffer.from(value);
  return [
    [value, "plain"],
    [encodeURIComponent(value), "url"],
    [buffer.toString("base64"), "base64"],
    [buffer.toString("base64url"), "base64url"],
    ...[...fieldHashes(value)].map((hash) => [hash, "sha256"])
  ];
}
function parse3(url) {
  try {
    return new URL(url);
  } catch {
    return void 0;
  }
}
function decodeOrSame(text2) {
  try {
    return decodeURIComponent(text2);
  } catch {
    return text2;
  }
}
function isFirstParty(host, siteHost, firstPartyHosts) {
  return isFirstPartyHost(host, siteHost, firstPartyHosts);
}
function isBinaryBody2(req) {
  const encoding = Object.entries(req.headers).find(([name]) => name.toLowerCase() === "content-encoding")?.[1];
  if (encoding !== void 0 && COMPRESSED.test(encoding.trim())) return true;
  return req.postData !== null && BINARY.test(req.postData);
}
function pairsOf(text2) {
  const url = /^https?:\/\//i.test(text2) ? parse3(text2) : void 0;
  if (url) {
    const hash = url.hash.slice(1);
    return [...url.searchParams, ...hash.includes("=") ? new URLSearchParams(hash) : []];
  }
  if (!text2.includes("=")) return [];
  return text2.split(/[&;]\s*/).flatMap((pair) => {
    const eq = pair.indexOf("=");
    return eq < 0 ? [] : [[pair.slice(0, eq), pair.slice(eq + 1)]];
  });
}
function scan2(text2, pool, transforms, depth = 0) {
  const found = /* @__PURE__ */ new Map();
  const layers = readings(text2);
  const name = pool.match(text2);
  if (name !== void 0) {
    const read = layers.map((layer) => transforms.get(layer) ?? transforms.get(layer.replace(/=+$/, ""))).find((t) => t !== void 0);
    found.set(name, { name, transform: read ?? "other" });
  }
  if (depth < MAX_DEPTH4) {
    for (const layer of layers) {
      for (const [, value] of pairsOf(layer)) {
        for (const inner of scan2(value, pool, transforms, depth + 1)) if (!found.has(inner.name)) found.set(inner.name, inner);
      }
    }
  }
  return [...found.values()];
}
function occurrencesOf(req, url, hits, searchBody, pool, transforms) {
  const out = [];
  const add2 = (raw, value, field = pool.match(raw) === void 0 ? guardFieldName(raw) : OTHER_NAME) => {
    for (const { name, transform } of scan2(value, pool, transforms)) {
      if (!out.some((o) => o.name === name && o.transform === transform && o.field === field && o.value === value)) out.push({ name, transform, raw, field, value });
    }
  };
  for (const [key, value] of url.searchParams) {
    add2(key, value);
    add2(key, key, OTHER_NAME);
  }
  for (const segment of url.pathname.split("/")) if (segment) add2(PATH_FIELD, decodeOrSame(segment), PATH_FIELD);
  const hash = url.hash.slice(1);
  if (hash.includes("=")) {
    for (const [key, value] of new URLSearchParams(hash)) {
      add2(key, value);
      add2(key, key, OTHER_NAME);
    }
  } else if (hash) add2(FRAGMENT_FIELD, hash, FRAGMENT_FIELD);
  if (searchBody && req.postData) {
    for (const { name, value } of bodyEntries(req).entries) {
      add2(name, value);
      add2(name, name, OTHER_NAME);
    }
    for (const [form, name] of pool.forms) {
      if (req.postData.includes(form) && !out.some((o) => o.name === name)) out.push({ name, transform: transforms.get(form) ?? "other", raw: BODY_FIELD, field: BODY_FIELD, value: form });
    }
  }
  for (const hit of hits) {
    for (const [key, value] of Object.entries(hit.params)) {
      add2(key, value);
      add2(key, key, OTHER_NAME);
    }
  }
  return out;
}
function pageFieldsOf(vendor) {
  const fields2 = PAGE_FIELDS[vendor];
  return fields2 ? [...fields2.page, ...fields2.referrer] : [];
}
function routeKind(occurrences, pageFields, pages, identity) {
  if (identity) return { kind: "direct", chosen: occurrences[0] };
  const own = occurrences.find((o) => o.raw === o.name);
  if (own) return { kind: "direct", chosen: own };
  const isPage = (o) => pageFields.has(o.raw) || pages.has(o.value);
  const other = occurrences.find((o) => !isPage(o));
  return other ? { kind: "unknown", chosen: other } : { kind: "pageUrl", chosen: occurrences[0] };
}
function firstSighting(checkpoints, canary, t) {
  let best;
  for (const checkpoint of checkpoints) {
    if (checkpoint.t === void 0 || checkpoint.t >= t || best && best.checkpoint.t <= checkpoint.t) continue;
    const cookie = checkpoint.cookies.find((c) => c.firstParty && c.canary === canary);
    if (cookie) best = { checkpoint, cookie };
  }
  return best;
}
function linkedHit(own, byId2, pool) {
  const via = (own.find((h) => h.via?.confidence === "exact") ?? own.find((h) => h.via))?.via;
  const browser = via && byId2.get(via.hitId);
  if (!via || !browser) return void 0;
  return { hop: { kind: "hit", hitId: via.hitId, confidence: via.confidence }, label: browser.event === null ? browser.vendor : `${browser.vendor} ${pool.match(browser.event) === void 0 ? guardFieldName(browser.event) : OTHER_NAME}` };
}
var plural2 = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
function buildCanaryFlags(input) {
  const { runId, siteUrl, firstPartyHosts = [], serverHosts = [], requests, hits, checkpoints = [], canaries, identity = null } = input;
  if (canaries.length === 0) return [];
  const pool = input.pool ?? canaryPool(canaries, identity);
  const transforms = /* @__PURE__ */ new Map();
  const values = [...canaries.map((c) => c.value), ...identity ? [identity.email, identity.phone] : []];
  for (const value of values) for (const [form, transform] of transformForms(value)) if (!transforms.has(form)) transforms.set(form, transform);
  const canaryNames = new Set(canaries.map((c) => c.name));
  const siteHost = parse3(siteUrl)?.hostname ?? "";
  const hitsByRequest = /* @__PURE__ */ new Map();
  const hitsById = new Map(hits.map((h) => [h.id, h]));
  for (const hit of hits) hitsByRequest.set(hit.requestId, [...hitsByRequest.get(hit.requestId) ?? [], hit]);
  const flags2 = [];
  const skipped = { binary: /* @__PURE__ */ new Set(), cut: /* @__PURE__ */ new Set(), netLog: /* @__PURE__ */ new Set() };
  let searched = 0;
  for (const req of requests) {
    const url = parse3(req.url);
    if (!url || !/^https?:$/.test(url.protocol)) continue;
    if (isFirstParty(url.hostname, siteHost, firstPartyHosts) || isServerHostUrl(req.url, serverHosts)) continue;
    searched += 1;
    const binary = isBinaryBody2(req);
    if (binary) skipped.binary.add(req.id);
    else if (req.postData !== null && req.postData.length >= MAX_POST_DATA) skipped.cut.add(req.id);
    if (req.captured === "netlog" && req.postData === null && req.method !== "GET" && req.method !== "HEAD") skipped.netLog.add(req.id);
    const own = hitsByRequest.get(req.id) ?? [];
    const occurrences = occurrencesOf(req, url, own, !binary, pool, transforms);
    const vendor = own[0]?.vendor ?? "unknown";
    const pageFields = new Set(own.flatMap((h) => pageFieldsOf(h.vendor)));
    const pages = new Set(own.flatMap((h) => h.page ? [h.page] : []));
    for (const name of new Set(occurrences.map((o) => o.name))) {
      const { kind, chosen } = routeKind(occurrences.filter((o) => o.name === name), pageFields, pages, !canaryNames.has(name));
      const source = canaryNames.has(name) ? { source: "urlParam", name } : { source: "identity", name };
      const seen = kind === "unknown" && source.source === "urlParam" ? firstSighting(checkpoints, name, req.t) : void 0;
      const cookie = seen ? [{ kind: "cookie", name: pool.match(seen.cookie.name) === void 0 ? guardFieldName(seen.cookie.name) : OTHER_NAME, checkpointId: seen.checkpoint.id }] : [];
      const linked = req.captured === "serverContainer" ? linkedHit(own, hitsById, pool) : void 0;
      const hops = [...cookie, ...linked ? [linked.hop] : []];
      const route = { kind: seen ? "cookie" : kind, source, sink: { requestId: req.id, host: url.hostname, vendor, field: chosen.field, transform: chosen.transform }, hops };
      const from = source.source === "urlParam" ? `url param ${name}` : `identity ${name}`;
      const viaCookie = seen ? ` -> cookie ${cookie[0].name} (checkpoint ${seen.checkpoint.label})` : "";
      const tail = linked ? ` -> hit (${linked.label}) -> server call (${vendor}, ${chosen.field}, ${chosen.transform}), link ${linked.hop.confidence}` : ` -> request to ${url.hostname}, param ${chosen.field}, ${chosen.transform}`;
      flags2.push({ type: "flag", id: newId("flag"), runId, kind: "identifierRoute", recordIds: [req.id], detail: `${from}${viaCookie}${tail}`, route });
    }
  }
  const ids = [.../* @__PURE__ */ new Set([...skipped.binary, ...skipped.cut, ...skipped.netLog])];
  const what = `${plural2(canaries.length, "canary value")}${identity ? " and the identity email and phone" : ""}`;
  const detail = `Searched ${plural2(searched, "request")} to non-first-party hosts for ${what} as plain text, URL-encoded, base64, base64url and SHA-256 (hex, base64, base64url), and with the GCL. and fb.1. cookie prefixes. Searched: URL, body and decoded fields. Not searched: headers (Referer and Cookie). Skipped: compressed or binary body ${skipped.binary.size}, body cut at 64 KiB ${skipped.cut.size}, net-log request with no body ${skipped.netLog.size}.`;
  flags2.push({ type: "flag", id: newId("flag"), runId, kind: "canarySearch", recordIds: ids, detail });
  return flags2;
}

// packages/recorder/src/redact.ts
var REDACTED_HEADERS = /* @__PURE__ */ new Set(["authorization", "proxy-authorization", "cookie", "set-cookie", "access-token", "x-api-key"]);
var REDACTED = "[redacted]";
function secretHeaderNamesIn(headers) {
  return Object.keys(headers).map((k) => k.toLowerCase()).filter((k) => REDACTED_HEADERS.has(k));
}
function redactHeaders(headers) {
  return Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k, REDACTED_HEADERS.has(k.toLowerCase()) ? REDACTED : v])
  );
}
var SECRET_VALUE_NAMES = ["access_token", "appsecret_proof"];
var SECRET_NAME_SET = new Set(SECRET_VALUE_NAMES);
var NAMES2 = SECRET_VALUE_NAMES.join("|");
var IN_URL = new RegExp(`([?&;])(${NAMES2})=[^&#]*`, "gi");
var IN_FORM = new RegExp(`(^|&)(${NAMES2})=[^&]*`, "gi");
var IN_JSON = new RegExp(`("(?:${NAMES2})"\\s*:\\s*)("(?:[^"\\\\]|\\\\.)*"|[^,}\\]\\s]+)`, "gi");
function redactSecretsInUrl(url) {
  return url.replace(IN_URL, `$1$2=${REDACTED}`);
}
function redactSecretsInBody(body) {
  return body.replace(IN_JSON, `$1"${REDACTED}"`).replace(IN_FORM, `$1$2=${REDACTED}`);
}
function collectNames(scan4) {
  const found = /* @__PURE__ */ new Set();
  scan4((_, ...groups) => {
    for (const g of groups) if (typeof g === "string" && SECRET_NAME_SET.has(g.toLowerCase())) found.add(g.toLowerCase());
    return "";
  });
  return [...found];
}
function secretNamesInUrl(url) {
  return collectNames((note) => url.replace(IN_URL, note));
}
function secretNamesInBody(body) {
  return collectNames((note) => {
    const afterJson = body.replace(IN_JSON, (m) => note(m, m.slice(1, m.indexOf('"', 1))) + `"${REDACTED}"`);
    afterJson.replace(IN_FORM, note);
  });
}

// packages/recorder/src/netlog-dir.ts
import { rmSync } from "node:fs";

// packages/recorder/src/terminate.ts
var SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
function onTerminate(handler, raise = (signal) => void process.kill(process.pid, signal)) {
  const listeners = [];
  const remove = () => listeners.forEach(([signal, listener]) => process.off(signal, listener));
  for (const signal of SIGNALS) {
    const listener = () => {
      remove();
      void Promise.resolve().then(() => handler(signal)).catch(() => void 0).finally(() => {
        if (process.listenerCount(signal) === 0) raise(signal);
      });
    };
    listeners.push([signal, listener]);
    process.on(signal, listener);
  }
  return remove;
}

// packages/recorder/src/netlog-dir.ts
function watchNetLogDir(dir) {
  const remove = () => {
    process.off("exit", remove);
    stopWatching();
    rmSync(dir, { recursive: true, force: true });
  };
  const stopWatching = onTerminate(remove);
  process.on("exit", remove);
  return remove;
}

// packages/recorder/src/netlog.ts
function parseFile(text2) {
  try {
    return JSON.parse(text2);
  } catch {
    return JSON.parse(text2.replace(/,?\s*$/, "") + "]}");
  }
}
function headerMap(lines) {
  const out = {};
  if (!Array.isArray(lines)) return out;
  for (const line of lines) {
    if (typeof line !== "string") continue;
    const at = line.indexOf(":");
    if (at > 0) out[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}
function parseNetLog(text2) {
  const { constants: constants2, events } = parseFile(text2);
  const types = constants2.logEventTypes;
  const errorNames = new Map(Object.entries(constants2.netError).map(([name, code]) => [code, name]));
  const offset = Number(constants2.timeTickOffset);
  const bySource = /* @__PURE__ */ new Map();
  for (const event of events) {
    const params = event.params ?? {};
    const id = event.source.id;
    if (event.type === types.URL_REQUEST_START_JOB && typeof params.url === "string") {
      const method = typeof params.method === "string" ? params.method : "GET";
      if (bySource.has(id) || method === "OPTIONS") continue;
      bySource.set(id, {
        t: Number(event.time) + offset,
        method,
        url: params.url,
        headers: {},
        status: null,
        failure: null
      });
      continue;
    }
    const entry = bySource.get(id);
    if (!entry) continue;
    if (event.type === types.HTTP_TRANSACTION_SEND_REQUEST_HEADERS) {
      entry.headers = headerMap(params.headers);
    } else if (event.type === types.HTTP_TRANSACTION_READ_RESPONSE_HEADERS && Array.isArray(params.headers)) {
      const status = /^HTTP\/\S+\s+(\d{3})/.exec(String(params.headers[0]));
      if (status) entry.status = Number(status[1]);
    } else if (typeof params.net_error === "number" && params.net_error !== 0 && entry.failure === null) {
      const name = errorNames.get(params.net_error);
      if (name) entry.failure = `net::${name}`;
    }
  }
  return [...bySource.values()];
}
var UNLOAD_WINDOW_MS = 5e3;
var COMMIT_SLACK_MS = 1500;
var inUnloadWindow = (windows, t) => windows.some((w) => t >= w.from && t <= (w.to === null ? w.from + UNLOAD_WINDOW_MS : w.to + COMMIT_SLACK_MS));
var NavigationWindows = class {
  first;
  windows = /* @__PURE__ */ new Map();
  start(request, t) {
    let root = request;
    for (let prev = root.redirectedFrom(); prev; prev = root.redirectedFrom()) root = prev;
    this.first ??= root;
    if (root !== this.first) this.windows.set(request, { from: t, to: null });
  }
  respond(request, t) {
    const window2 = this.windows.get(request);
    if (window2) window2.to = t;
  }
  list() {
    return [...this.windows.values()];
  }
};
function mergeNetLog(entries, recorded, steps, trackers, runId, navigations = []) {
  const seen = /* @__PURE__ */ new Map();
  for (const r of recorded) {
    const key = `${r.method} ${r.url}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const requests = [];
  const responses = [];
  for (const entry of entries) {
    if (entry.method === "OPTIONS") continue;
    const key = `${entry.method} ${entry.url}`;
    const count2 = seen.get(key) ?? 0;
    if (count2 > 0) {
      seen.set(key, count2 - 1);
      continue;
    }
    const candidate = { method: entry.method, url: entry.url, resourceType: "other", postData: null };
    if (!/^https?:/.test(entry.url) || !(isCollectionEndpoint(candidate, trackers) || isKnownVendorCollection(candidate))) continue;
    const step = steps.findLast((s) => s.startedAt <= entry.t);
    const record = {
      type: "request",
      id: newId("request"),
      runId,
      stepId: step?.id ?? null,
      t: entry.t,
      method: entry.method,
      url: entry.url,
      resourceType: "other",
      frameUrl: null,
      initiator: inUnloadWindow(navigations, entry.t) ? "unload" : "netlog",
      headers: redactHeaders(entry.headers),
      postData: null,
      outcome: entry.failure ? "failed" : "passed",
      captured: "netlog",
      ...entry.failure ? { failure: entry.failure } : {}
    };
    requests.push(record);
    if (entry.status !== null) responses.push({ type: "response", id: newId("response"), requestId: record.id, status: entry.status, setCookieNames: [] });
  }
  return { requests, responses };
}

// packages/recorder/src/server-container/capture.ts
import { tmpdir as tmpdir2 } from "node:os";

// packages/recorder/src/guard.ts
var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
var SENSITIVE_NAME = /card|cvc|cvv|iban|password/i;
function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(host.toLowerCase());
}
var TEST_LOOPBACK_IS_HOSTED_ENV = "TAGREEVE_TEST_LOOPBACK_IS_HOSTED";
function loopbackIsHostedForTests() {
  return process.env[TEST_LOOPBACK_IS_HOSTED_ENV] === "1";
}
function isGuardExemptHost(host) {
  return !loopbackIsHostedForTests() && isLoopbackHost(host);
}
function isSensitiveField(field) {
  const autocomplete = (field.autocomplete ?? "").toLowerCase().split(/\s+/);
  return autocomplete.some((token) => token.startsWith("cc-")) || (field.type ?? "").toLowerCase() === "password" || SENSITIVE_NAME.test(field.name ?? "") || SENSITIVE_NAME.test(field.id ?? "");
}
var HANDOFF_REQUIRED = "Payments and log-ins must be handoff steps on any site that is not on this machine.";
var SENSITIVE_WRITE_TRAP = `(() => {
  const name = new RegExp(${JSON.stringify(SENSITIVE_NAME.source)}, 'i');
  const sensitive = (e) => {
    const autocomplete = (e.getAttribute('autocomplete') || '').toLowerCase().split(/\\s+/);
    return autocomplete.some((t) => t.startsWith('cc-')) || (e.getAttribute('type') || '').toLowerCase() === 'password' ||
      name.test(e.getAttribute('name') || '') || name.test(e.getAttribute('id') || '');
  };
  const state = { blocked: false };
  const restores = [];
  const refuse = () => { state.blocked = true; throw new Error('card and password fields cannot be set by a script'); };
  for (const proto of [HTMLInputElement.prototype, HTMLTextAreaElement.prototype]) {
    for (const prop of ['value', 'defaultValue']) {
      const original = Object.getOwnPropertyDescriptor(proto, prop);
      if (!original || !original.set) continue;
      Object.defineProperty(proto, prop, { ...original, set(v) { if (sensitive(this)) refuse(); original.set.call(this, v); } });
      restores.push(() => Object.defineProperty(proto, prop, original));
    }
  }
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (attr, v) {
    const isField = this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement;
    if (isField && /^value$/i.test(String(attr)) && sensitive(this)) refuse();
    if (isField && /^type$/i.test(String(attr)) && /^password$/i.test(String(v))) refuse();
    return setAttribute.call(this, attr, v);
  };
  restores.push(() => { Element.prototype.setAttribute = setAttribute; });
  const setAttributeNS = Element.prototype.setAttributeNS;
  Element.prototype.setAttributeNS = function (ns, attr, v) {
    const isField = this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement;
    if (isField && /^(?:[^:]*:)?value$/i.test(String(attr)) && sensitive(this)) refuse();
    return setAttributeNS.call(this, ns, attr, v);
  };
  restores.push(() => { Element.prototype.setAttributeNS = setAttributeNS; });
  const attrValue = Object.getOwnPropertyDescriptor(Attr.prototype, 'value');
  if (attrValue && attrValue.set) {
    Object.defineProperty(Attr.prototype, 'value', { ...attrValue, set(v) {
      const owner = this.ownerElement;
      const isField = owner instanceof HTMLInputElement || owner instanceof HTMLTextAreaElement;
      if (isField && this.name.toLowerCase() === 'value' && sensitive(owner)) refuse();
      attrValue.set.call(this, v);
    } });
    restores.push(() => Object.defineProperty(Attr.prototype, 'value', attrValue));
  }
  window.__tagreeveTrap = { state, release: () => restores.forEach((r) => r()) };
})()`;

// packages/recorder/src/server-container/ca.ts
import { generateKeyPairSync, randomBytes as randomBytes2 } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync as rmSync2, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join as join3 } from "node:path";
import forge from "node-forge";
var DAY_MS2 = 24 * 60 * 60 * 1e3;
function serial() {
  const bytes = randomBytes2(16);
  bytes[0] = (bytes[0] ?? 0) & 127 | 64;
  return bytes.toString("hex");
}
function newKeyPair() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const priv = forge.pki.privateKeyFromPem(privateKey.export({ type: "pkcs1", format: "pem" }).toString());
  return { privateKey: priv, publicKey: forge.pki.rsa.setPublicKey(priv.n, priv.e) };
}
function createRunCa(tempRoot) {
  mkdirSync(tempRoot, { recursive: true });
  const dir = mkdtempSync(join3(tempRoot, "tagreeve-ca-"));
  chmodSync(dir, 493);
  const caKeys = newKeyPair();
  const leafKeys = newKeyPair();
  const leafKeyPem = forge.pki.privateKeyToPem(leafKeys.privateKey);
  const now = Date.now();
  const caCert = forge.pki.createCertificate();
  caCert.publicKey = caKeys.publicKey;
  caCert.serialNumber = serial();
  caCert.validity.notBefore = new Date(now - 60 * 60 * 1e3);
  caCert.validity.notAfter = new Date(now + 2 * DAY_MS2);
  const caName = [{ name: "commonName", value: `Tagreeve run CA ${randomBytes2(4).toString("hex")}` }];
  caCert.setSubject(caName);
  caCert.setIssuer(caName);
  caCert.setExtensions([
    { name: "basicConstraints", cA: true, critical: true },
    { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
    { name: "subjectKeyIdentifier" }
  ]);
  caCert.sign(caKeys.privateKey, forge.md.sha256.create());
  const certPem = forge.pki.certificateToPem(caCert);
  const certPath = join3(dir, "ca.pem");
  writeFileSync(certPath, certPem, { mode: 420 });
  chmodSync(certPath, 420);
  const leaves = /* @__PURE__ */ new Map();
  function leafFor(host) {
    const name = host.toLowerCase();
    const cached = leaves.get(name);
    if (cached) return cached;
    const cert = forge.pki.createCertificate();
    cert.publicKey = leafKeys.publicKey;
    cert.serialNumber = serial();
    cert.validity.notBefore = new Date(now - 60 * 60 * 1e3);
    cert.validity.notAfter = new Date(now + 2 * DAY_MS2);
    cert.setSubject([{ name: "commonName", value: name.slice(0, 64) }]);
    cert.setIssuer(caCert.subject.attributes);
    const altName = isIP(name) ? { type: 7, ip: name } : { type: 2, value: name };
    cert.setExtensions([
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
      { name: "extKeyUsage", serverAuth: true },
      { name: "subjectAltName", altNames: [altName] }
    ]);
    cert.sign(caKeys.privateKey, forge.md.sha256.create());
    const leaf = { certPem: forge.pki.certificateToPem(cert), keyPem: leafKeyPem };
    leaves.set(name, leaf);
    return leaf;
  }
  return {
    certPath,
    certPem,
    leafFor,
    close() {
      rmSync2(dir, { recursive: true, force: true });
    }
  };
}

// packages/recorder/src/server-container/proxy.ts
import { createHash as createHash2, randomBytes as randomBytes3, timingSafeEqual } from "node:crypto";
import http from "node:http";
import tls from "node:tls";

// packages/recorder/src/server-container/forward-list.ts
var forwardList = [
  { class: "serverjs", host: "www.googletagmanager.com", path: "/static/serverjs/", match: "prefix" },
  { class: "config", host: "www.googletagmanager.com", path: "/server.js", match: "exact" },
  { class: "destination", host: "www.googletagmanager.com", path: "/s/gtag/destination", match: "exact" }
];
var FORWARD_METHODS = /* @__PURE__ */ new Set(["GET", "HEAD"]);
function isUnsafePath(pathname) {
  return /(^|\/)(\.|%2e){1,2}(\/|$)/i.test(pathname) || pathname.includes("\\") || /%2f|%5c/i.test(pathname);
}
function classifyForward(method, url) {
  if (!FORWARD_METHODS.has(method)) return void 0;
  if (url.protocol !== "https:") return void 0;
  if (url.port !== "" && url.port !== "443") return void 0;
  if (isUnsafePath(url.pathname)) return void 0;
  for (const row of forwardList) {
    if (url.hostname !== row.host) continue;
    const hit = row.match === "exact" ? url.pathname === row.path : url.pathname.startsWith(row.path);
    if (hit) return row.class;
  }
  return void 0;
}

// packages/recorder/src/server-container/proxy.ts
var SERVER_REPORT_PATH = "/server-tag-report";
function isServerReportUrl(url) {
  return url.origin === COLLECTOR_ORIGIN && url.pathname === SERVER_REPORT_PATH;
}
var USERNAME = "tagreeve";
var MAX_BODY_BYTES2 = 1024 * 1024;
var IDLE_TIMEOUT_MS = 3e4;
var UNSPECIFIED_ADDRESSES = /* @__PURE__ */ new Set(["0.0.0.0", "::", "::ffff:0.0.0.0"]);
function isUnspecifiedHost(host) {
  const bare = host.replace(/^\[|\]$/g, "");
  if (bare === "") return true;
  try {
    const normalized = new URL(`http://${bare.includes(":") ? `[${bare}]` : bare}`).hostname.replace(/^\[|\]$/g, "");
    return UNSPECIFIED_ADDRESSES.has(normalized) || normalized === "::ffff:0:0";
  } catch {
    return false;
  }
}
function digest(value) {
  return createHash2("sha256").update(value).digest();
}
function parseConnectTarget(authority) {
  if (!authority) return void 0;
  try {
    const u = new URL(`https://${authority}`);
    if (u.username || u.password || u.pathname !== "/" || u.search || u.hash) return void 0;
    const port = u.port === "" ? "443" : u.port;
    const hostname2 = u.hostname.replace(/^\[|\]$/g, "");
    if (hostname2 === "") return void 0;
    return { hostname: hostname2, origin: `https://${u.hostname}${port === "443" ? "" : `:${port}`}` };
  } catch {
    return void 0;
  }
}
async function createRecordingProxy(options) {
  if (isUnspecifiedHost(options.host)) throw new Error("The proxy must not listen on a wildcard address.");
  const credential = randomBytes3(24).toString("base64url");
  const expected = digest(`Basic ${Buffer.from(`${USERNAME}:${credential}`).toString("base64")}`);
  const idleMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const maxBody = options.maxBodyBytes ?? MAX_BODY_BYTES2;
  const counts = { serverjs: 0, config: 0, destination: 0 };
  const settled = {
    serverjs: { ok: 0, errorStatus: 0, failed: 0 },
    config: { ok: 0, errorStatus: 0, failed: 0 },
    destination: { ok: 0, errorStatus: 0, failed: 0 }
  };
  let closed = false;
  let refusedCount = 0;
  const sockets = /* @__PURE__ */ new Set();
  const tunnelTargets = /* @__PURE__ */ new WeakMap();
  const contexts = /* @__PURE__ */ new Map();
  function track(socket) {
    sockets.add(socket);
    socket.setTimeout?.(idleMs);
    socket.on("timeout", () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.on("close", () => sockets.delete(socket));
  }
  function authorized(headers) {
    const given = headers["proxy-authorization"];
    if (typeof given !== "string") return false;
    return timingSafeEqual(digest(given), expected);
  }
  function reject407(res) {
    refusedCount += 1;
    res.writeHead(407, { "Proxy-Authenticate": 'Basic realm="tagreeve"', "Content-Length": "0", Connection: "close" });
    res.end();
  }
  async function readBody(req) {
    const chunks = [];
    let size = 0;
    let complete = true;
    for await (const chunk of req) {
      if (size >= maxBody) {
        complete = false;
        continue;
      }
      const room = maxBody - size;
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      if (part.length < chunk.length) complete = false;
      chunks.push(part);
      size += part.length;
    }
    return { body: Buffer.concat(chunks), complete };
  }
  async function dispatch(req, res, url) {
    const receivedAt = Date.now();
    const method = req.method ?? "GET";
    const isReport = Boolean(options.report) && isServerReportUrl(url);
    const forwardClass = isReport ? void 0 : classifyForward(method, url);
    let read;
    try {
      read = await readBody(req);
      if (!req.complete) throw new Error("closed before the end of the request");
    } catch (error) {
      if (!isReport && !forwardClass && !closed) options.onIncomplete?.();
      throw error;
    }
    const { body, complete } = read;
    const headers = { ...req.headers };
    delete headers["proxy-authorization"];
    const request = {
      method,
      url: url.href,
      headers,
      body,
      bodyComplete: complete,
      receivedAt
    };
    let answer;
    try {
      if (options.report && isReport) {
        try {
          options.report(request);
        } catch {
        }
        res.writeHead(204).end();
        return;
      }
      if (forwardClass) {
        counts[forwardClass] += 1;
        try {
          answer = await options.forward(request);
        } catch (error) {
          if (!closed) settled[forwardClass].failed += 1;
          throw error;
        }
        if (!closed) settled[forwardClass][answer.status < 400 ? "ok" : "errorStatus"] += 1;
      } else {
        answer = await options.handler(request);
      }
    } catch {
      answer = { status: 502 };
    }
    res.writeHead(answer.status, answer.headers);
    res.end(answer.body);
  }
  function onPlainRequest(req, res) {
    if (!authorized(req.headers)) {
      reject407(res);
      return;
    }
    let url;
    try {
      url = new URL(req.url ?? "");
    } catch {
      res.writeHead(400, { "Content-Length": "0" }).end();
      return;
    }
    if (url.protocol !== "http:") {
      res.writeHead(400, { "Content-Length": "0" }).end();
      return;
    }
    dispatch(req, res, url).catch(() => res.destroy());
  }
  function onTunnelRequest(req, res) {
    const target = tunnelTargets.get(req.socket);
    if (!target || !req.url?.startsWith("/")) {
      res.writeHead(400, { "Content-Length": "0" }).end();
      return;
    }
    let url;
    try {
      url = new URL(target.origin + req.url);
    } catch {
      res.writeHead(400, { "Content-Length": "0" }).end();
      return;
    }
    if (url.origin !== target.origin) {
      res.writeHead(400, { "Content-Length": "0" }).end();
      return;
    }
    dispatch(req, res, url).catch(() => res.destroy());
  }
  function secureContextFor(hostname2) {
    let context = contexts.get(hostname2);
    if (!context) {
      const leaf = options.ca.leafFor(hostname2);
      context = tls.createSecureContext({ key: leaf.keyPem, cert: leaf.certPem });
      contexts.set(hostname2, context);
    }
    return context;
  }
  const tunnelServer = http.createServer(onTunnelRequest);
  const server = http.createServer(onPlainRequest);
  server.on("connect", (req, socket, head) => {
    track(socket);
    if (!authorized(req.headers)) {
      refusedCount += 1;
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="tagreeve"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    const target = parseConnectTarget(req.url);
    if (!target) {
      socket.end("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      return;
    }
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) socket.unshift(head);
    const secure = new tls.TLSSocket(socket, {
      isServer: true,
      secureContext: secureContextFor(target.hostname)
    });
    tunnelTargets.set(secure, target);
    track(secure);
    tunnelServer.emit("connection", secure);
  });
  server.on("connection", (socket) => track(socket));
  await new Promise((resolve5, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.off("error", reject);
      resolve5();
    });
  });
  const address = server.address();
  if (address && typeof address === "object" && isUnspecifiedHost(address.address)) {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve5) => server.close(() => resolve5()));
    throw new Error("The proxy must not listen on a wildcard address.");
  }
  const port = typeof address === "object" && address ? address.port : options.port;
  return {
    host: options.host,
    port,
    username: USERNAME,
    credential,
    passThrough: () => ({ ...counts }),
    passThroughAnswers: () => {
      const out = {};
      for (const forwardClass of Object.keys(counts)) {
        const { ok, errorStatus, failed } = settled[forwardClass];
        out[forwardClass] = { ok, errorStatus, failed, unanswered: counts[forwardClass] - ok - errorStatus - failed };
      }
      return out;
    },
    refused: () => refusedCount,
    async close() {
      closed = true;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve5) => server.close(() => resolve5()));
    }
  };
}

// packages/recorder/src/server-container/runner.ts
import { spawn } from "node:child_process";
import { randomBytes as randomBytes4 } from "node:crypto";
import { readFileSync as readFileSync3, statSync } from "node:fs";
import http2 from "node:http";
import { lookup } from "node:dns/promises";
import net from "node:net";
import { hostname } from "node:os";
import { isAbsolute } from "node:path";

// packages/recorder/src/gtm-scrub.ts
var REDACTED2 = "[redacted]";
var MAX_DEPTH5 = 8;
var BASE64_TOKEN2 = /[A-Za-z0-9+/_-]{8,}={0,2}/g;
var QUERY_LIKE = /^[\w.[\]-]+=[^&\s]*(?:&[\w.[\]-]+=[^&\s]*)*$/;
function decodeBase64Text2(value) {
  const v = value.replace(/ /g, "+");
  if (v.length < 4 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(v)) return void 0;
  const bare = v.replace(/=+$/, "");
  if (bare.length % 4 === 1) return void 0;
  return Buffer.from(bare.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1");
}
function urlDecode(text2) {
  try {
    return decodeURIComponent(text2);
  } catch {
    return text2;
  }
}
function queryValues(text2) {
  const query = text2.includes("?") ? text2.slice(text2.indexOf("?") + 1) : text2;
  return query.split("&").flatMap((pair) => pair.includes("=") ? [pair.slice(pair.indexOf("=") + 1)] : []);
}
function containsSecret(text2, secret, depth = 0) {
  if (text2.length < secret.length) return false;
  if (text2.includes(secret)) return true;
  if (depth >= MAX_DEPTH5) return false;
  const next = depth + 1;
  const decoded = urlDecode(text2);
  if (decoded !== text2 && containsSecret(decoded, secret, next)) return true;
  const whole = decodeBase64Text2(text2);
  if (whole !== void 0 && containsSecret(whole, secret, next)) return true;
  if (/[?&=]/.test(text2)) {
    for (const value of queryValues(text2)) {
      if (value !== text2 && containsSecret(value, secret, next)) return true;
    }
  }
  for (const token of text2.match(BASE64_TOKEN2) ?? []) {
    if (token === text2) continue;
    const inner = decodeBase64Text2(token);
    if (inner !== void 0 && containsSecret(inner, secret, next)) return true;
  }
  return false;
}
var Scrubber = class {
  constructor(secret) {
    this.secret = secret;
  }
  secret;
  /** The whole string becomes `[redacted]` if any decoded layer holds the secret. */
  value(text2) {
    return containsSecret(text2, this.secret) ? REDACTED2 : text2;
  }
  pairs(query) {
    return query.split("&").map((pair) => {
      const eq = pair.indexOf("=");
      if (eq < 0) return this.value(pair);
      return containsSecret(pair.slice(eq + 1), this.secret) ? `${pair.slice(0, eq + 1)}${REDACTED2}` : pair;
    }).join("&");
  }
  /** Each query value that holds the secret is redacted. A secret anywhere else in the URL redacts the whole URL. */
  url(url) {
    const hash = url.indexOf("#");
    const base2 = hash < 0 ? url : url.slice(0, hash);
    const q = base2.indexOf("?");
    const out = q < 0 ? url : `${base2.slice(0, q)}?${this.pairs(base2.slice(q + 1))}${hash < 0 ? "" : url.slice(hash)}`;
    return this.value(out);
  }
  /** Flag detail ends with a URL. A whole-redacted URL keeps its origin so the host can still be reported. */
  flagDetail(detail) {
    const split = /^(.*\s)(https?:\/\/\S+)$/s.exec(detail);
    if (!split) return this.value(detail);
    const url = this.url(split[2]);
    if (url !== REDACTED2) return this.value(split[1]) + url;
    try {
      const origin = new URL(split[2]).origin;
      return this.value(split[1]) + (containsSecret(origin, this.secret) ? REDACTED2 : `${origin}/${REDACTED2}`);
    } catch {
      return REDACTED2;
    }
  }
  /** A form-encoded body (one or more lines) loses only the values that hold the secret. Any other body is redacted whole. */
  body(body) {
    const lines = body.split("\n");
    if (lines.every((line) => line === "" || QUERY_LIKE.test(line))) {
      return lines.map((line) => line === "" ? line : this.pairs(line)).join("\n");
    }
    return this.value(body);
  }
  /** Free text such as CLI output: occurrences are replaced, and a line that still holds the secret in a decoded layer is redacted. */
  text(text2) {
    return text2.split("\n").map((line) => this.value(line.split(this.secret).join(REDACTED2))).join("\n");
  }
  deep(input) {
    if (typeof input === "string") return this.value(input);
    if (Array.isArray(input)) return input.map((item) => this.deep(item));
    if (typeof input === "object" && input !== null) {
      return Object.fromEntries(Object.entries(input).map(([k, v]) => [this.value(k), this.deep(v)]));
    }
    return input;
  }
  records(records) {
    const { requests, flags: flags2, ...rest } = records;
    return {
      ...this.deep(rest),
      flags: flags2.map((f) => ({ ...this.deep({ ...f, detail: "" }), detail: this.flagDetail(f.detail) })),
      requests: requests.map((r) => ({
        ...this.deep({ ...r, url: "", postData: null }),
        url: this.url(r.url),
        postData: r.postData === null ? null : this.body(r.postData)
      }))
    };
  }
};

// packages/recorder/src/server-container/diagnostics.ts
var CATEGORY_PATTERNS = [
  ["tlsError", /certificate|CERT_|self[- ]signed|UNABLE_TO_VERIFY|\bTLS\b|\bSSL\b|handshake/i],
  ["proxyRefused", /\b407\b|proxy authentication/i],
  ["connectionError", /ECONN\w*|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|socket hang up|fetch failed|timed out|timeout/i],
  ["unclaimedRequest", /no client (?:claimed|handled|matched)|not claimed by any client|unclaimed request/i],
  ["tagFailure", /\btags?\b[^\n]*(?:fail|error|exception)|(?:fail|error)[^\n]*\btag\b|sendHttpRequest|vendor call failed/i]
];
function classifyLogLine(line) {
  if (line.trim() === "") return void 0;
  for (const [category, pattern] of CATEGORY_PATTERNS) if (pattern.test(line)) return category;
  return "unrecognized";
}
function createDiagnosticsCounter() {
  const counts = {};
  return {
    add(line) {
      const category = classifyLogLine(line);
      if (category) counts[category] = (counts[category] ?? 0) + 1;
    },
    counts: () => ({ ...counts })
  };
}

// packages/recorder/src/server-container/image.ts
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as join4 } from "node:path";
var GOOGLE_IMAGE = "gcr.io/cloud-tagging-10302018/gtm-cloud-image@sha256:5ebac98d14121e2f9f64556648edf075d534826ca57dbbe47b60716690c97536";
var NODE_BUILD_IMAGE = "node:24@sha256:e7add2a490bb17d97b485b8641bd88455fff7839ade0f5eba493c3508124d413";
var DISTROLESS_IMAGE = "gcr.io/distroless/nodejs24-debian12@sha256:61f4f4341db81820c24ce771b83d202eb6452076f58628cd536cc7d94a10978b";
var BASE_ENV = "TAGREEVE_SERVER_CONTAINER_BASE";
var IMAGE_REPOSITORY = "tagreeve-sgtm";
var NAME_PREFIX = "tagreeve-sgtm-";
var OWNER_PID_LABEL = "tagreeve.owner.pid";
var OWNER_HOST_LABEL = "tagreeve.owner.host";
var DIGEST_REFERENCE = /^[a-z0-9][a-z0-9./_:-]*@sha256:[0-9a-f]{64}$/;
function isDigestReference(reference) {
  return DIGEST_REFERENCE.test(reference);
}
var DOCKERFILE = `ARG GOOGLE_IMAGE=${GOOGLE_IMAGE}
FROM --platform=linux/amd64 \${GOOGLE_IMAGE} AS google

FROM ${NODE_BUILD_IMAGE} AS build
WORKDIR /app
COPY --from=google /app/package.json /app/server_bin.js /app/health_checker_bin.js ./
COPY --from=google /app/node_modules ./node_modules
RUN npm rebuild re2

FROM ${DISTROLESS_IMAGE}
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production
CMD ["server_bin.js"]
`;
var NODE_BIN = "/nodejs/bin/node";
var RELAY_SCRIPT = `const net = require('node:net');
for (const entry of String(process.env.RELAY_MAP || '').split(',')) {
  const [listen, target] = entry.split('=');
  const cut = target.lastIndexOf(':');
  const host = target.slice(0, cut);
  const port = Number(target.slice(cut + 1));
  net.createServer((client) => {
    const upstream = net.connect(port, host);
    client.pipe(upstream);
    upstream.pipe(client);
    const end = () => { client.destroy(); upstream.destroy(); };
    client.on('error', end);
    upstream.on('error', end);
    client.on('close', end);
    upstream.on('close', end);
  }).listen(Number(listen), '0.0.0.0');
}
`;
var PROBE_HOST = "www.googletagmanager.com";
var PROBE_SCRIPT = `const net = require('node:net');
const dns = require('node:dns');
const result = { connect: false, dns: false };
const connect = new Promise((resolve) => {
  const socket = net.connect({ host: process.argv[1], port: 443, timeout: 4000 });
  socket.on('connect', () => { result.connect = true; socket.destroy(); resolve(); });
  socket.on('timeout', () => { socket.destroy(); resolve(); });
  socket.on('error', () => resolve());
});
const lookup = new Promise((resolve) => {
  dns.lookup(${JSON.stringify(PROBE_HOST)}, (error) => { result.dns = !error; resolve(); });
});
Promise.all([connect, lookup]).then(() => { console.log(JSON.stringify(result)); process.exit(0); });
`;
function runDocker(args, options = {}) {
  return new Promise((resolve5) => {
    execFile("docker", [...args], { env: options.env ?? process.env, timeout: options.timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) {
        resolve5({ code: 0, stdout, stderr, missing: false });
        return;
      }
      const code = error.code;
      resolve5({ code: typeof code === "number" ? code : 1, stdout, stderr, missing: code === "ENOENT", ...typeof code === "string" ? { spawnCode: code } : {} });
    });
  });
}
var DOCKER_INSTALL_URL = "https://docs.docker.com/get-docker/";
var DOCKER_NEEDED_MESSAGE = `Docker is needed for --server-container. Install it from ${DOCKER_INSTALL_URL}`;
var DOCKER_NOT_RUNNING_MESSAGE = "Docker is installed, but its engine does not answer. Start Docker and try again.";
var DOCKER_NO_ACCESS_MESSAGE = "Docker is installed, but it refused access. Check that this user may run the docker command and use the Docker socket, then try again.";
var ACCESS_DENIED = /permission denied|access is denied/i;
function dockerUnavailableMessage(docker) {
  if (docker.missing) return DOCKER_NEEDED_MESSAGE;
  return docker.denied ? DOCKER_NO_ACCESS_MESSAGE : DOCKER_NOT_RUNNING_MESSAGE;
}
async function checkDockerPresent(env) {
  const version = await runDocker(["version", "--format", "{{.Server.Version}}"], { env, timeoutMs: 3e4 });
  const ok = !version.missing && version.code === 0;
  const denied = !ok && !version.missing && (version.spawnCode === "EACCES" || version.spawnCode === void 0 && ACCESS_DENIED.test(version.stderr));
  return { ok, denied, missing: version.missing, serverVersion: ok ? version.stdout.trim() : "" };
}
function imageTag(version) {
  return `${IMAGE_REPOSITORY}:${version}`;
}
function baseImage(env) {
  const override = env[BASE_ENV];
  if (override === void 0 || override === "") return GOOGLE_IMAGE;
  if (!isDigestReference(override)) throw new Error(`${BASE_ENV} must be an image reference with a digest (name@sha256:<64 hex>).`);
  return override;
}
async function buildImage(options) {
  const env = options.env ?? process.env;
  const base2 = baseImage(env);
  if ((options.arch ?? process.arch) !== "arm64") return { status: "not-needed", image: base2 };
  const docker = await checkDockerPresent(env);
  if (!docker.ok) return { status: "dockerMissing", message: dockerUnavailableMessage(docker) };
  const tag = imageTag(options.version);
  const dir = await mkdtemp(join4(options.tempRoot ?? tmpdir(), "tagreeve-image-"));
  try {
    await writeFile(join4(dir, "Dockerfile"), DOCKERFILE);
    const built = await runDocker(["build", "--platform", "linux/arm64", "--build-arg", `GOOGLE_IMAGE=${base2}`, "--tag", tag, dir], { env });
    if (built.missing) return { status: "dockerMissing", message: DOCKER_NEEDED_MESSAGE };
    if (built.code !== 0) return { status: "failed", message: built.stderr.trim().split("\n").slice(-10).join("\n") };
    const inspected = await runDocker(["image", "inspect", "--format", "{{.Id}}", tag], { env });
    return { status: "built", tag, imageId: inspected.code === 0 ? inspected.stdout.trim() : tag };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// packages/recorder/src/server-container/runner.ts
var CONFIG_ENV = "TAGREEVE_SERVER_CONTAINER_CONFIG";
var TEST_COMMAND_ENV = "TAGREEVE_TEST_SERVER_CONTAINER_CMD";
var ServerContainerError = class extends Error {
  errorClass;
  constructor(errorClass, message) {
    super(message);
    this.name = "ServerContainerError";
    this.errorClass = errorClass;
  }
};
var ServerContainerUsageError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "ServerContainerUsageError";
  }
};
var RELAY_PROXY_PORT = 3128;
var CONTAINER_PORT = 8080;
var CA_MOUNT = "/tagreeve/ca.pem";
var READY_TIMEOUT_MS = 6e4;
var READY_POLL_MS = 500;
var LOG_LINES = 20;
var MIN_ENGINE_MAJOR = 26;
function loadContainerConfig(source, env = process.env) {
  let raw;
  if (source.kind === "file") {
    try {
      const stat10 = statSync(source.path);
      if (!stat10.isFile()) throw new Error("not a file");
      if (process.platform !== "win32" && (stat10.mode & 63) !== 0) {
        throw new ServerContainerError("configRejected", "The server container config file must be mode 0600. Run: chmod 600 <file>");
      }
      raw = readFileSync3(source.path, "utf8");
    } catch (error) {
      if (error instanceof ServerContainerError) throw error;
      throw new ServerContainerError("configRejected", "The server container config file cannot be read.");
    }
  } else {
    raw = env[CONFIG_ENV];
  }
  const config = (raw ?? "").trim();
  if (authPartOf(config) === void 0) {
    throw new ServerContainerError("configRejected", "The server container config is not the base64 of id=GTM-...&env=N&auth=...");
  }
  return config;
}
function optionalConfig(source, env) {
  try {
    return loadContainerConfig(source, env);
  } catch {
    return "";
  }
}
function authPartOf(config) {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(config)) return void 0;
  const params = new URLSearchParams(Buffer.from(config.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  if (!params.get("id")?.startsWith("GTM-")) return void 0;
  return params.get("auth") ?? "";
}
function createLogScrubber(secrets) {
  const scrubbers = secrets.filter((s) => s.length > 0).map((s) => new Scrubber(s));
  return (line) => {
    const cut = line.replace(/https?:\/\/[^\s"'<>]+/g, (url) => {
      try {
        return `${new URL(url).origin}/...`;
      } catch {
        return "[url]";
      }
    });
    return scrubbers.reduce((text2, scrubber) => scrubber.text(text2), cut);
  };
}
function resolveStandInCommand(env, serverHosts) {
  const value = env[TEST_COMMAND_ENV];
  if (value === void 0 || value === "") return void 0;
  const reject = (reason) => {
    throw new ServerContainerUsageError(`${TEST_COMMAND_ENV} is not usable: ${reason}.`);
  };
  if (!isAbsolute(value)) reject("it must be an absolute path");
  let mode;
  try {
    const stat10 = statSync(value);
    if (!stat10.isFile()) reject("it must be a regular file");
    mode = stat10.mode;
  } catch (error) {
    if (error instanceof ServerContainerUsageError) throw error;
    return reject("the file does not exist");
  }
  if ((mode & 2) !== 0) reject("the file must not be world-writable");
  if (!serverHosts.every((entry) => isLoopbackHost(serverHostOf(entry)))) reject("it works only when every serverHosts host is loopback");
  return value;
}
function pickFreePort() {
  return new Promise((resolve5, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve5(port));
    });
  });
}
async function findProxyListenHost(env = process.env, platform = process.platform) {
  if (platform !== "linux") return "127.0.0.1";
  const result = await runDocker(["network", "inspect", "bridge", "--format", "{{range .IPAM.Config}}{{.Gateway}} {{end}}"], { env });
  if (result.missing) throw new ServerContainerError("dockerMissing", "Docker is needed for --server-container.");
  const gateway = result.stdout.split(/\s+/).find((part) => net.isIPv4(part));
  if (result.code !== 0 || !gateway) throw new ServerContainerError("notReady", "The Docker bridge address could not be found.");
  return gateway;
}
function ownerLabels() {
  return ["--label", `${OWNER_PID_LABEL}=${process.pid}`, "--label", `${OWNER_HOST_LABEL}=${hostname()}`];
}
function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
var OBJECT_FORMAT = `{{.ID}}	{{.Label "${OWNER_PID_LABEL}"}}	{{.Label "${OWNER_HOST_LABEL}"}}`;
async function sweepOrphans(options = {}) {
  const host = options.host ?? hostname();
  const alive = options.isAlive ?? pidAlive;
  const removed = [];
  const kinds = [
    { list: ["ps", "-a"], remove: ["rm", "-f"] },
    { list: ["network", "ls"], remove: ["network", "rm"] }
  ];
  for (const kind of kinds) {
    const listing = await runDocker([...kind.list, "--filter", `label=${OWNER_PID_LABEL}`, "--format", OBJECT_FORMAT], { env: options.env });
    if (listing.code !== 0) continue;
    for (const line of listing.stdout.split("\n")) {
      const [id, pidText, ownerHost] = line.split("	");
      if (!id || !pidText || ownerHost !== host || !/^\d+$/.test(pidText)) continue;
      const pid = Number(pidText);
      if (pid === process.pid || alive(pid)) continue;
      const result = await runDocker([...kind.remove, id], { env: options.env });
      if (result.code === 0) removed.push(id);
    }
  }
  return removed;
}
async function resolveIPv4(host) {
  return (await lookup(host, { family: 4 })).address;
}
function probeHealth(origin) {
  return new Promise((resolve5) => {
    const req = http2.get(`${origin}/healthz`, { timeout: 2e3 }, (res) => {
      res.resume();
      resolve5(res.statusCode === 200);
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve5(false));
  });
}
function followOutput(child, push) {
  let ended = false;
  for (const stream of [child.stdout, child.stderr]) {
    let pending = "";
    stream?.setEncoding("utf8");
    stream?.on("data", (chunk) => {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      lines.forEach(push);
    });
    stream?.on("end", () => {
      if (pending) push(pending);
    });
  }
  child.on("exit", () => {
    ended = true;
  });
  child.on("error", () => {
    ended = true;
  });
  return { process: child, ended: () => ended };
}
async function checkServerContainerHost(options) {
  const env = options.env ?? process.env;
  const docker = await checkDockerPresent(env);
  if (!docker.ok) throw new ServerContainerError("dockerMissing", dockerUnavailableMessage(docker));
  const major = Number(/^(\d+)\./.exec(docker.serverVersion)?.[1]);
  if (Number.isInteger(major) && major < MIN_ENGINE_MAJOR) {
    throw new ServerContainerError("egressOpen", `Docker Engine ${docker.serverVersion} forwards DNS from internal networks (CVE-2024-29018). Upgrade Docker to ${MIN_ENGINE_MAJOR} or newer.`);
  }
  if ((await runDocker(["image", "inspect", "--format", "{{.Id}}", options.image], { env })).code !== 0) {
    throw new ServerContainerError("imageMissing", await imageMissingMessage(options.image, env));
  }
}
async function imageMissingMessage(image, env) {
  const plain = `The image ${image} is not available. Run: tagreeve server-container build`;
  if (!image.startsWith(`${IMAGE_REPOSITORY}:`)) return plain;
  const list7 = await runDocker(["image", "ls", "--format", "{{.Tag}}", IMAGE_REPOSITORY], { env, timeoutMs: 3e4 });
  if (list7.code !== 0) return plain;
  const tags = list7.stdout.split("\n").map((line) => line.trim()).filter((tag) => tag !== "" && tag !== "<none>");
  return `The image ${image} is not available. Local ${IMAGE_REPOSITORY} images: ${tags.length > 0 ? tags.join(", ") : "none"}. Run: tagreeve server-container build`;
}
async function startServerContainer(options) {
  const env = options.env ?? process.env;
  const standIn = resolveStandInCommand(env, options.serverHosts);
  const config = standIn === void 0 ? loadContainerConfig(options.configSource, env) : optionalConfig(options.configSource, env);
  const username = options.proxyUsername ?? "tagreeve";
  const authPart = authPartOf(config);
  const scrub2 = createLogScrubber([config, authPart ?? "", options.proxyCredential]);
  const lines = [];
  const diagnostics = createDiagnosticsCounter();
  const push = (line) => {
    const scrubbed = scrub2(line);
    diagnostics.add(scrubbed);
    lines.push(scrubbed);
    if (lines.length > LOG_LINES) lines.shift();
  };
  const tail = () => lines.length > 0 ? `
Last lines of the container log:
${lines.join("\n")}` : "";
  const pickPort = options.pickPort ?? pickFreePort;
  const readyTimeoutMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS;
  const pollMs = options.pollMs ?? READY_POLL_MS;
  const baseEnv = { ...env };
  delete baseEnv[CONFIG_ENV];
  const cleanups = [];
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    for (const cleanup of cleanups.reverse()) await cleanup().catch(() => void 0);
  };
  const checkAborted = () => {
    if (options.signal?.aborted) throw new ServerContainerError("notReady", "The start was cancelled.");
  };
  async function waitReady(origin, follower) {
    const deadline = Date.now() + readyTimeoutMs;
    for (; ; ) {
      checkAborted();
      if (await probeHealth(origin)) return;
      if (follower.ended()) throw new ServerContainerError("exited", `The server container exited before it was ready.${tail()}`);
      if (Date.now() >= deadline) throw new ServerContainerError("notReady", `The server container was not ready after ${Math.round(readyTimeoutMs / 1e3)} s.${tail()}`);
      await new Promise((resolve5) => setTimeout(resolve5, pollMs));
    }
  }
  try {
    if (standIn !== void 0) {
      const port = await pickPort();
      const proxyUrl2 = `http://${username}:${options.proxyCredential}@${options.proxyHost ?? "127.0.0.1"}:${options.proxyPort}`;
      const child2 = spawn(standIn, [], {
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        env: { PATH: env.PATH ?? "", HTTP_PROXY: proxyUrl2, NODE_EXTRA_CA_CERTS: options.caPath, PORT: String(port) }
      });
      const follower2 = followOutput(child2, push);
      cleanups.push(async () => void child2.kill("SIGKILL"));
      const origin2 = `http://127.0.0.1:${port}`;
      await waitReady(origin2, follower2);
      return { origin: origin2, logTail: () => [...lines], diagnostics: diagnostics.counts, hasExited: follower2.ended, stop };
    }
    const docker = (args, extraEnv = {}, timeoutMs) => runDocker(args, { env: { ...baseEnv, ...extraEnv }, timeoutMs });
    await checkServerContainerHost({ image: options.image, env: baseEnv });
    await sweepOrphans({ env: baseEnv });
    const runId = options.runId ?? randomBytes4(4).toString("hex");
    const names = {
      network: `${NAME_PREFIX}net-${runId}`,
      probe: `${NAME_PREFIX}probe-${runId}`,
      relay: `${NAME_PREFIX}relay-${runId}`,
      container: `${NAME_PREFIX}${runId}`
    };
    const labels = ownerLabels();
    const created = await docker(["network", "create", "--internal", ...labels, names.network]);
    if (created.code !== 0) throw new ServerContainerError("notReady", "The internal Docker network could not be created.");
    cleanups.push(async () => void await docker(["network", "rm", names.network]));
    checkAborted();
    let probeAddress;
    try {
      probeAddress = await (options.resolveProbeHost ?? resolveIPv4)(PROBE_HOST);
    } catch {
      throw new ServerContainerError("notReady", `${PROBE_HOST} could not be resolved here, so the egress check cannot run. The container was not started.`);
    }
    if (!net.isIPv4(probeAddress)) throw new ServerContainerError("notReady", `${PROBE_HOST} did not resolve to an IPv4 address. The container was not started.`);
    const probe2 = await docker(["run", "--rm", "--name", names.probe, "--network", names.network, ...labels, "--entrypoint", NODE_BIN, options.image, "-e", PROBE_SCRIPT, probeAddress], {}, 6e4);
    checkAborted();
    let outcome;
    try {
      outcome = JSON.parse(probe2.stdout.trim().split("\n").pop() ?? "");
    } catch {
      outcome = void 0;
    }
    if (!outcome || outcome.connect !== false || outcome.dns !== false) {
      throw new ServerContainerError("egressOpen", `The internal network is not closed: a direct connection or a DNS lookup of ${PROBE_HOST} got out, or the check did not finish. The container was not started.`);
    }
    const publishedPort = await pickPort();
    const relay = await docker([
      "run",
      "-d",
      "--rm",
      "--name",
      names.relay,
      ...labels,
      "--add-host",
      "host.docker.internal:host-gateway",
      "-p",
      `127.0.0.1:${publishedPort}:${CONTAINER_PORT}`,
      "-e",
      `RELAY_MAP=${RELAY_PROXY_PORT}=host.docker.internal:${options.proxyPort},${CONTAINER_PORT}=${names.container}:${CONTAINER_PORT}`,
      "--entrypoint",
      NODE_BIN,
      options.image,
      "-e",
      RELAY_SCRIPT
    ]);
    if (relay.code !== 0) throw new ServerContainerError("notReady", "The relay container could not be started.");
    cleanups.push(async () => void await docker(["rm", "-f", names.relay]));
    checkAborted();
    const joined = await docker(["network", "connect", names.network, names.relay]);
    if (joined.code !== 0) throw new ServerContainerError("notReady", "The relay container could not join the internal network.");
    const proxyUrl = `http://${username}:${options.proxyCredential}@${names.relay}:${RELAY_PROXY_PORT}`;
    const started = await docker(
      [
        "run",
        "-d",
        "--rm",
        "--name",
        names.container,
        "--network",
        names.network,
        ...labels,
        "-e",
        "CONTAINER_CONFIG",
        "-e",
        "HTTP_PROXY",
        "-e",
        `NODE_EXTRA_CA_CERTS=${CA_MOUNT}`,
        "-v",
        `${options.caPath}:${CA_MOUNT}:ro`,
        options.image
      ],
      { CONTAINER_CONFIG: config, HTTP_PROXY: proxyUrl }
    );
    if (started.code !== 0) throw new ServerContainerError("notReady", `The server container could not be started.
${started.stderr.split("\n").map(scrub2).slice(-LOG_LINES).join("\n")}`);
    cleanups.push(async () => void await docker(["rm", "-f", names.container]));
    checkAborted();
    const child = spawn("docker", ["logs", "--follow", names.container], { shell: false, stdio: ["ignore", "pipe", "pipe"], env: baseEnv });
    const follower = followOutput(child, push);
    cleanups.push(async () => void child.kill("SIGKILL"));
    const origin = `http://127.0.0.1:${publishedPort}`;
    await waitReady(origin, follower);
    return { origin, logTail: () => [...lines], diagnostics: diagnostics.counts, hasExited: follower.ended, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
function defaultServerContainerImage(version, env = process.env, arch = process.arch) {
  if (arch === "arm64") return imageTag(version);
  try {
    return baseImage(env);
  } catch (error) {
    throw new ServerContainerUsageError(error.message);
  }
}
async function describeImage(image, env) {
  if (isDigestReference(image)) return image;
  const inspected = await runDocker(["image", "inspect", "--format", "{{.Id}}", image], { env });
  const id = inspected.stdout.trim();
  return inspected.code === 0 && id ? `${image}@${id}` : image;
}

// packages/recorder/src/server-container/capture.ts
var TEST_UPSTREAM_ENV = "TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM";
var GOOGLE_ORIGIN = "https://www.googletagmanager.com";
var QUIET_MS = 1e3;
var MAX_QUIET_WAIT_MS = 5e3;
var FORWARD_TIMEOUT_MS = 3e4;
var STAND_IN_IMAGE = "stand-in";
function flattenHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === void 0) continue;
    out[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return out;
}
function captureServerContainerCall(call, context) {
  const text2 = call.body.length === 0 ? null : call.body.toString("utf8");
  const headers = flattenHeaders(call.headers);
  const secretsRedacted = [
    .../* @__PURE__ */ new Set([...secretNamesInUrl(call.url), ...text2 === null ? [] : secretNamesInBody(text2), ...secretHeaderNamesIn(headers)])
  ].sort();
  return {
    type: "request",
    id: newId("request"),
    runId: context.runId,
    stepId: context.stepId,
    t: call.receivedAt,
    method: call.method,
    url: redactSecretsInUrl(call.url),
    resourceType: "fetch",
    frameUrl: null,
    initiator: "serverContainer",
    headers: redactHeaders(headers),
    postData: text2 === null ? null : redactSecretsInBody(text2).slice(0, MAX_POST_DATA),
    outcome: "stubbed",
    captured: "serverContainer",
    ...secretsRedacted.length > 0 && { secretsRedacted }
  };
}
function serverContainerAnswer(request) {
  const stub = stubResponse({ resourceType: "fetch", headers: {}, url: request.url });
  return { status: stub.status, headers: stub.headers, ...stub.body ? { body: stub.body } : {} };
}
function resolveUpstreamOrigin(env, serverHosts) {
  const value = env[TEST_UPSTREAM_ENV];
  if (value === void 0 || value === "") return GOOGLE_ORIGIN;
  const reject = (reason) => {
    throw new ServerContainerUsageError(`${TEST_UPSTREAM_ENV} is not usable: ${reason}.`);
  };
  if (resolveStandInCommand(env, serverHosts) === void 0) reject(`it works only with ${TEST_COMMAND_ENV}`);
  let url;
  try {
    url = new URL(value);
  } catch {
    return reject("it must be an http:// origin");
  }
  if (url.protocol !== "http:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) reject("it must be an http:// origin");
  if (!isLoopbackHost(url.hostname.replace(/^\[|\]$/g, ""))) reject("it must be a loopback origin");
  return url.origin;
}
function createForward(origin, doFetch = fetch, sessionSignal) {
  return async (request) => {
    const matched = new URL(request.url);
    const response = await doFetch(`${origin}${matched.pathname}${matched.search}`, {
      method: request.method,
      headers: { accept: "*/*" },
      redirect: "manual",
      signal: sessionSignal ? AbortSignal.any([sessionSignal, AbortSignal.timeout(FORWARD_TIMEOUT_MS)]) : AbortSignal.timeout(FORWARD_TIMEOUT_MS)
    });
    const headers = {};
    for (const name of ["content-type", "cache-control"]) {
      const value = response.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    return { status: response.status, headers, body: new Uint8Array(await response.arrayBuffer()) };
  };
}
async function waitForQuiet(lastCallAt, options = {}) {
  const { quietMs = QUIET_MS, maxMs = MAX_QUIET_WAIT_MS, now = Date.now, sleep: sleep2 = (ms) => new Promise((resolve5) => setTimeout(resolve5, ms)) } = options;
  const start = now();
  for (; ; ) {
    const at = now();
    const remaining2 = Math.max(lastCallAt(), start) + quietMs - at;
    if (remaining2 <= 0 || at >= start + maxMs) return;
    await sleep2(Math.min(remaining2, start + maxMs - at));
  }
}
function createSessionTaps(options) {
  let recording = true;
  let captured = 0;
  let lastCallAt = 0;
  let countingLate = true;
  let countingIncomplete = true;
  let late = 0;
  let incomplete = 0;
  return {
    handler: (call) => {
      const answer = serverContainerAnswer({ url: call.url });
      if (!recording) {
        if (countingLate) late += 1;
      } else {
        const request = captureServerContainerCall(call, { runId: options.runId, stepId: options.currentStepId() });
        const response = { type: "response", id: newId("response"), requestId: request.id, status: answer.status, setCookieNames: [] };
        captured += 1;
        lastCallAt = Date.now();
        options.onCapture(request, response);
      }
      return answer;
    },
    report: (call) => {
      if (!recording) return;
      const body = call.bodyComplete ? call.body.toString("utf8") : null;
      options.onReport(parseServerReportRequest(call.method, body, { runId: options.runId, t: call.receivedAt, stepId: options.currentStepId() }));
    },
    captured: () => captured,
    lastCallAt: () => lastCallAt,
    stopRecording: () => {
      recording = false;
    },
    stopCountingIncomplete: () => {
      countingIncomplete = false;
    },
    stopCountingLate: () => {
      countingLate = false;
    },
    unrecorded: () => ({ late, incomplete }),
    incomplete: () => {
      if (countingIncomplete) incomplete += 1;
    }
  };
}
async function startServerContainerSession(options) {
  const env = options.env ?? process.env;
  const standIn = resolveStandInCommand(env, options.serverHosts) !== void 0;
  const upstream = resolveUpstreamOrigin(env, options.serverHosts);
  let ca;
  let proxy;
  let container;
  const stopForwards = new AbortController();
  const taps = createSessionTaps(options);
  try {
    const listenHost = standIn ? "127.0.0.1" : await findProxyListenHost(env);
    ca = createRunCa(options.tempRoot ?? tmpdir2());
    proxy = await createRecordingProxy({
      host: listenHost,
      port: 0,
      ca,
      forward: createForward(upstream, fetch, stopForwards.signal),
      handler: taps.handler,
      report: taps.report,
      onIncomplete: taps.incomplete
    });
    container = await startServerContainer({
      configSource: options.configSource,
      proxyPort: proxy.port,
      proxyHost: listenHost,
      proxyCredential: proxy.credential,
      proxyUsername: proxy.username,
      caPath: ca.certPath,
      image: options.image,
      serverHosts: options.serverHosts,
      env,
      ...options.signal && { signal: options.signal }
    });
    const image = standIn ? STAND_IN_IMAGE : await describeImage(options.image, env);
    const startedAt = nodeNow();
    const running = { ca, proxy, container };
    return {
      origin: container.origin,
      image,
      startedAt,
      standIn,
      captured: taps.captured,
      lastCallAt: taps.lastCallAt,
      containerExited: () => running.container.hasExited(),
      stopRecording: taps.stopRecording,
      passThrough: () => running.proxy.passThrough(),
      passThroughAnswers: () => running.proxy.passThroughAnswers(),
      refused: () => running.proxy.refused(),
      unrecorded: taps.unrecorded,
      diagnostics: () => running.container.diagnostics(),
      async stop() {
        taps.stopCountingIncomplete();
        stopForwards.abort();
        await running.container.stop().catch(() => void 0);
        taps.stopCountingLate();
        await running.proxy.close().catch(() => void 0);
        running.ca.close();
      }
    };
  } catch (error) {
    stopForwards.abort();
    await container?.stop().catch(() => void 0);
    await proxy?.close().catch(() => void 0);
    ca?.close();
    throw error;
  }
}

// packages/recorder/src/server-container/link.ts
var MIN_VALUE_LENGTH = 8;
var CLIENT_ID_NAMES = /* @__PURE__ */ new Set(["cid", "client_id", "clientid", "fbp"]);
function eventIdOf(hit) {
  if (hit.vendor === "meta-gateway" || hit.vendor === "meta-sgtm") return void 0;
  return hit.params.eventId ?? hit.params.eid ?? hit.params.event_id;
}
function sameEventName(server, browser) {
  if (server.vendor === "pinterest-capi" && browser.vendor === "pinterest" && server.event !== null && browser.event !== null) {
    return pinterestEventKey(server.event) === pinterestEventKey(browser.event);
  }
  return server.event === browser.event;
}
function collectNamed(value, names, out) {
  if (Array.isArray(value)) {
    for (const item of value) collectNamed(item, names, out);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (names.has(key.toLowerCase()) && (typeof item === "string" || typeof item === "number")) out.add(String(item));
      else collectNamed(item, names, out);
    }
  }
}
function clientIdsOf(request) {
  const found = /* @__PURE__ */ new Set();
  const addQuery = (query) => {
    for (const [key, value] of query) if (CLIENT_ID_NAMES.has(key.toLowerCase().replace(/^ud\[(.*)\]$/, "$1"))) found.add(value);
  };
  try {
    addQuery(new URL(request.url).searchParams);
  } catch {
  }
  const unwrapped = unwrapStapeLoader(request);
  if (unwrapped) {
    try {
      addQuery(new URL(unwrapped.url).searchParams);
    } catch {
    }
  }
  const body = request.postData;
  if (body) {
    try {
      collectNamed(JSON.parse(body), CLIENT_ID_NAMES, found);
    } catch {
      for (const line of body.split(/\r?\n/)) addQuery(new URLSearchParams(line));
    }
  }
  return new Set([...found].filter((v) => v.length >= MIN_VALUE_LENGTH));
}
function holdsIdentity(request, identity) {
  if (!identity?.email) return false;
  const email = identity.email.trim().toLowerCase();
  const values = [email, hashEmail(identity.email).hex].filter((v) => v.length >= MIN_VALUE_LENGTH);
  const raw = `${request.url}
${request.postData ?? ""}`;
  let decoded = "";
  try {
    decoded = decodeURIComponent(raw);
  } catch {
  }
  const text2 = `${raw}
${decoded}`.toLowerCase();
  return values.some((v) => text2.includes(v));
}
var LATER_HIT_WINDOW_MS = 5e3;
var ANSWERED_WINDOW_MS = 2e3;
function sharedKind(server, browser) {
  if (server.eventId && server.eventId.length >= MIN_VALUE_LENGTH && server.eventId === browser.eventId) return "eventId";
  for (const id of server.clientIds) if (browser.clientIds.has(id)) return "clientId";
  if (server.identity && browser.identity) return "identity";
  return void 0;
}
function linkServerHits({ hits, requests, serverHosts, identity, inFlight, epochStarts }) {
  const byId2 = new Map(requests.map((r) => [r.id, r]));
  const facts = hits.map((hit) => {
    const request = byId2.get(hit.requestId);
    const onServerHost = request ? isServerHostUrl(request.url, serverHosts) : false;
    return {
      hit,
      request,
      eventId: eventIdOf(hit),
      clientIds: request ? clientIdsOf(request) : /* @__PURE__ */ new Set(),
      identity: request ? holdsIdentity(request, identity) : false,
      onServerHost
    };
  });
  const hitRequestIds = new Set(hits.map((h) => h.requestId));
  const metaSgtmRequestIds = new Set(hits.filter((h) => h.vendor === "meta-sgtm").map((h) => h.requestId));
  const sentAtOf = (requestId, t) => inFlight?.get(requestId)?.sentAt ?? t;
  const hasConcurrentRequest = (only, from, to, callClientIds) => requests.some((r) => {
    if (r.captured === "serverContainer" || r.id === only.hit.requestId || r.initiator === "unload" || !isServerContainerRequest(r, serverHosts)) return false;
    const sentAt = sentAtOf(r.id, r.t);
    if (sentAt < from || sentAt > to) return false;
    if (!hitRequestIds.has(r.id) || metaSgtmRequestIds.has(r.id)) return true;
    return [...clientIdsOf(r)].some((id) => callClientIds.has(id));
  });
  const isServer = (f) => f.request?.captured === "serverContainer";
  const browser = facts.filter((f) => !isServer(f));
  const sortedStarts = epochStarts ? [...epochStarts].sort((a, b) => a - b) : void 0;
  const nextEpochStart = (callAt) => {
    let lo = 0;
    let hi = sortedStarts.length;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (sortedStarts[mid] > callAt) hi = mid;
      else lo = mid + 1;
    }
    return sortedStarts[lo] ?? Infinity;
  };
  return facts.map((f) => {
    if (!isServer(f)) return f.hit;
    const callAt = f.request?.t;
    const epochEnd = callAt !== void 0 && sortedStarts ? nextEpochStart(callAt) : void 0;
    const exact = f.eventId === void 0 ? [] : browser.filter((b) => {
      if (b.eventId !== f.eventId || !sameEventName(f.hit, b.hit)) return false;
      if (callAt === void 0) return true;
      const sentAt = sentAtOf(b.hit.requestId, b.hit.t);
      return sentAt <= callAt || epochEnd !== void 0 && f.eventId.length >= MIN_VALUE_LENGTH && sentAt - callAt <= LATER_HIT_WINDOW_MS && sentAt < epochEnd;
    });
    if (exact.length === 1) return { ...f.hit, via: { hitId: exact[0].hit.id, by: "eventId", confidence: "exact" } };
    const eventIdMiss = f.eventId === void 0 || f.hit.event === null ? "none" : exact.length === 0 ? "noMatch" : "several";
    const sameKey = callAt === void 0 || f.hit.event === null ? [] : browser.filter((b) => {
      if (!b.onServerHost || b.hit.event !== f.hit.event) return false;
      const sentAt = sentAtOf(b.hit.requestId, b.hit.t);
      if (sentAt > callAt) return false;
      for (const id of f.clientIds) if (b.clientIds.has(id)) return true;
      return false;
    });
    const only = sameKey.length === 1 ? sameKey[0] : void 0;
    const window2 = only && inFlight?.get(only.hit.requestId);
    const inFlightNow = only !== void 0 && window2 && callAt !== void 0 && callAt < window2.answeredAt;
    const answeredNow = only !== void 0 && window2 && callAt !== void 0 && sortedStarts !== void 0 && callAt >= window2.answeredAt;
    const concurrent = (inFlightNow || answeredNow) && hasConcurrentRequest(only, window2.sentAt, callAt, f.clientIds);
    if (inFlightNow && !concurrent) {
      return { ...f.hit, via: { hitId: only.hit.id, by: "clientId", confidence: "exact" } };
    }
    if (answeredNow && !concurrent && callAt - window2.answeredAt <= ANSWERED_WINDOW_MS && !sortedStarts.some((t) => t > window2.sentAt && t <= callAt)) {
      return { ...f.hit, via: { hitId: only.hit.id, by: "clientId", confidence: "exact" } };
    }
    const clientIdMiss = f.hit.event === null || f.clientIds.size === 0 ? "noClientId" : sameKey.length === 0 ? "noSameKeyHit" : sameKey.length > 1 ? "severalSameKeyHits" : concurrent ? "concurrentRequest" : "answeredBefore";
    const linkMiss = { eventId: eventIdMiss, clientId: clientIdMiss };
    const earlier = browser.flatMap((b) => {
      const by = b.hit.t <= f.hit.t ? sharedKind(f, b) : void 0;
      return by ? [{ b, by }] : [];
    });
    const pool = earlier.some((c) => c.b.onServerHost) ? earlier.filter((c) => c.b.onServerHost) : earlier;
    const latest = pool.reduce((best, c) => best === void 0 || c.b.hit.t >= best.b.hit.t ? c : best, void 0);
    return latest ? { ...f.hit, via: { hitId: latest.b.hit.id, by: latest.by, confidence: "probable" }, linkMiss } : { ...f.hit, linkMiss };
  });
}

// packages/recorder/src/server-container/loader-path.ts
var SERVER_CLIENT_PATHS = /* @__PURE__ */ new Set(["/g/collect", "/data"]);
var STAPE_LOADER_LOSES = "what Stape's hosting layer does with a loader request: its own headers, Cookie Keeper and any change to the path or body";
function containerPathFor(url, method, postData, serverHosts = []) {
  let live;
  try {
    live = new URL(url);
  } catch {
    return { pathAndQuery: url, unwrapped: false };
  }
  const prefix = serverHostEntryFor(url, serverHosts)?.prefix;
  const path = prefix === void 0 ? live.pathname : live.pathname.slice(prefix.length) || "/";
  const unchanged = { pathAndQuery: `${path}${live.search}`, unwrapped: false };
  const real = unwrapStapeLoader({ url, method, postData: postData ?? null });
  if (!real) return unchanged;
  try {
    const target = new URL(real.url);
    if (!SERVER_CLIENT_PATHS.has(target.pathname)) return unchanged;
    return { pathAndQuery: `${target.pathname}${target.search}`, unwrapped: true };
  } catch {
    return unchanged;
  }
}

// packages/recorder/src/unload.ts
var UNLOAD_BINDING = "__tagreeveUnloadSend";
var UNLOAD_FLUSH = "__tagreeveFlushUnload";
var readOnlyPart = `
  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  const nativeAbort = XMLHttpRequest.prototype.abort;
  // A local answer belongs to one send: open and abort drop it and invalidate its queued events.
  const reset = (xhr) => {
    xhr.__tagreeveToken = null;
    for (const name of xhr.__tagreeveInstalled || []) delete xhr[name];
    xhr.__tagreeveInstalled = [];
  };
  XMLHttpRequest.prototype.abort = function () {
    reset(this);
    return nativeAbort.apply(this, arguments);
  };
  XMLHttpRequest.prototype.open = function (method, url) {
    reset(this);
    this.__tagreeveWrite = isWrite(method) ? { method: String(method).toUpperCase(), url } : null;
    return nativeOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const write = this.__tagreeveWrite;
    if (!write || !isLeaving()) return nativeSend.apply(this, arguments);
    enqueue(write.method, write.url, 'fetch', body, null);
    const xhr = this;
    const token = (xhr.__tagreeveToken = {});
    const answer = { readyState: 4, status: 204, statusText: 'No Content', responseText: '', response: '', responseURL: new URL(String(write.url), location.href).href };
    // Each step re-checks the token: a listener that reopens or aborts the object during an event ends the old send's events.
    const live = () => xhr.__tagreeveToken === token;
    setTimeout(() => {
      if (!live()) return;
      // A property the page defined on this object stays its own, and reset leaves it alone.
      xhr.__tagreeveInstalled = Object.keys(answer).filter((name) => !Object.prototype.hasOwnProperty.call(xhr, name));
      for (const name of xhr.__tagreeveInstalled) Object.defineProperty(xhr, name, { configurable: true, get: () => answer[name] });
      xhr.dispatchEvent(new Event('readystatechange'));
      if (live()) xhr.dispatchEvent(new ProgressEvent('load'));
      if (live()) xhr.dispatchEvent(new ProgressEvent('loadend'));
    }, 0);
    return undefined;
  };
  if (typeof window.fetchLater === 'function') {
    const nativeLater = window.fetchLater;
    window.fetchLater = function (input, init) {
      const method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
      if (!isWrite(method)) return nativeLater.apply(this, arguments);
      const url = input instanceof Request ? input.url : input;
      const body = init && init.body != null ? init.body : null;
      enqueue(String(method).toUpperCase(), url, 'fetch', body, null);
      return { activated: false };
    };
  }
`;
function unloadScript({ readOnly }) {
  return `(() => {
  const binding = ${JSON.stringify(UNLOAD_BINDING)};
  const STORE = '__tagreeveUnloadQueue';
  let leaving = false;
  const readOnly = ${readOnly};
  const isWrite = (method) => !/^(GET|HEAD|OPTIONS)$/i.test(String(method || 'GET'));
  const isLeaving = () => leaving || document.visibilityState === 'hidden';
  addEventListener('pagehide', () => { leaving = true; }, true);
  addEventListener('beforeunload', () => { leaving = true; }, true);
  addEventListener('pageshow', () => { leaving = false; }, true);
  const load = () => {
    try { return JSON.parse(sessionStorage.getItem(STORE) || '[]'); } catch { return []; }
  };
  const save = (queue) => {
    try { sessionStorage.setItem(STORE, JSON.stringify(queue)); } catch {}
  };
  const deliver = (entry) => {
    const send = window[binding];
    if (typeof send !== 'function') return;
    send(entry).then(() => save(load().filter((e) => e.key !== entry.key)), () => {});
  };
  window.${UNLOAD_FLUSH} = () => { for (const entry of load()) deliver(entry); };
  const serialise = (body) => {
    if (typeof body === 'string') return { postData: body, headers: {} };
    if (body == null) return { postData: null, headers: {} };
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const boundary = '----tagreeve' + Math.random().toString(36).slice(2);
      let text = '';
      for (const [name, value] of body) {
        const file = typeof value === 'string' ? null : value;
        text += '--' + boundary + '\\r\\nContent-Disposition: form-data; name="' + name + '"' +
          (file ? '; filename="' + file.name + '"\\r\\nContent-Type: ' + (file.type || 'application/octet-stream') : '') +
          '\\r\\n\\r\\n' + (file ? '[file]' : value) + '\\r\\n';
      }
      return { postData: text + '--' + boundary + '--\\r\\n', headers: { 'content-type': 'multipart/form-data; boundary=' + boundary } };
    }
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
      return { postData: body.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' } };
    }
    return { postData: '[non-text body]', headers: {} };
  };
  const enqueue = (method, url, resourceType, body, contentType) => {
    const { postData, headers } = serialise(body);
    if (contentType && !(typeof FormData !== 'undefined' && body instanceof FormData)) headers['content-type'] = contentType;
    const entry = {
      key: Math.random().toString(36).slice(2) + Date.now().toString(36),
      method,
      url: new URL(String(url), location.href).href,
      resourceType,
      postData,
      headers,
      frameUrl: location.href,
      queuedAt: Date.now(),
    };
    save([...load(), entry]);
    deliver(entry);
  };
  const beacon = navigator.sendBeacon;
  navigator.sendBeacon = function (url, data) {
    if (!isLeaving()) return beacon.call(this, url, data);
    enqueue('POST', url, 'ping', data, null);
    return true;
  };
  // A Request body is a stream that cannot be read synchronously while the page unloads, so the constructor keeps the source body.
  const requestBodies = new WeakMap();
  const NativeRequest = window.Request;
  window.Request = new Proxy(NativeRequest, {
    construct(target, args, newTarget) {
      const request = Reflect.construct(target, args, newTarget);
      const init = args[1];
      const body = init && init.body != null ? init.body : args[0] instanceof NativeRequest ? requestBodies.get(args[0]) : undefined;
      if (body !== undefined) requestBodies.set(request, body);
      return request;
    },
  });
  const nativeClone = NativeRequest.prototype.clone;
  NativeRequest.prototype.clone = function () {
    const copy = nativeClone.call(this);
    if (requestBodies.has(this)) requestBodies.set(copy, requestBodies.get(this));
    return copy;
  };
  const nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    const keepalive = (init && init.keepalive) || (input instanceof Request && input.keepalive);
    const method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
    if (!isLeaving() || !(keepalive || (readOnly && isWrite(method)))) return nativeFetch.apply(this, arguments);
    const url = input instanceof Request ? input.url : input;
    let contentType = null;
    try { contentType = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined)).get('content-type'); } catch {}
    const body = init && init.body != null ? init.body : input instanceof Request ? requestBodies.get(input) ?? (input.body ? input.body : null) : null;
    enqueue(method.toUpperCase(), url, 'fetch', body, contentType);
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  ${readOnly ? readOnlyPart : ""}
  window.${UNLOAD_FLUSH}();
})();`;
}

// packages/recorder/src/read-only.ts
var SAFE_METHODS = /* @__PURE__ */ new Set(["GET", "HEAD", "OPTIONS"]);
var isWriteMethod = (method) => !SAFE_METHODS.has(method.toUpperCase());
var PLAYWRIGHT_DISABLED_FEATURES = [
  "AvoidUnnecessaryBeforeUnloadCheckSync",
  "DestroyProfileOnBrowserClose",
  "DialMediaRouteProvider",
  "GlobalMediaControls",
  "HttpsUpgrades",
  "LensOverlay",
  "MediaRouter",
  "PaintHolding",
  "ThirdPartyStoragePartitioning",
  "BlockOriginHeaderModificationOnRedirect",
  "AvoidCorsURLLoaderRestartOnRedirect",
  "Translate",
  "AutoDeElevate",
  "OptimizationHints",
  "NetworkTimeServiceQuerying",
  "AimEnabled",
  "msForceBrowserSignIn",
  "msEdgeUpdateLaunchServicesPreferredVersion"
];
var READ_ONLY_EXTRA_DISABLED_FEATURE = "IsolateSandboxedIframes";
var readOnlyLaunchArg = () => `--disable-features=${[...PLAYWRIGHT_DISABLED_FEATURES, READ_ONLY_EXTRA_DISABLED_FEATURE].join(",")}`;
function allowPathMatcher(globs) {
  const patterns = (globs ?? []).map((g) => globToRegExp(g));
  return (pathname) => patterns.some((p) => p.test(pathname));
}
function redirectKeepsWrite(status, method) {
  if (!isWriteMethod(method)) return false;
  if (status === 307 || status === 308) return true;
  return (status === 301 || status === 302) && method.toUpperCase() !== "POST";
}
var HIDDEN = "(hidden)";
function maskedLocation(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { host: HIDDEN, path: "" };
  }
  const label = (text2, separator) => text2.split(separator).map((s) => s !== "" && isValueSegment(s) ? HIDDEN : s).join(separator);
  const address = /^(?:\d{1,3}\.){3}\d{1,3}$|^\[[0-9a-f:]+\]$/i.test(parsed.hostname);
  return { host: address ? parsed.hostname : label(parsed.hostname, "."), path: label(parsed.pathname, "/") };
}
function blockedText(method, url) {
  const { host, path } = maskedLocation(url);
  return `${method.toUpperCase()} ${host}${path}`;
}
function initiatedBySite(headers, siteOrigin) {
  return headers.origin === siteOrigin || headers.origin === "null" && headers["sec-fetch-site"] === "same-origin";
}

// packages/recorder/src/recorder.ts
var TAGREEVE_VERSION = readVersion();
var REDACTED_VALUE = "[redacted]";
var TALLY_DEADLINE_MS = 2e3;
var TALLY_POSTED_WAIT_MS = 1e3;
var TAG_REPORT_QUIET_MS = 500;
var TAG_REPORT_MAX_WAIT_MS = 2500;
function redactRefererQuery(headers) {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, /^(?:referer|origin)$/i.test(k) ? redactQuery(v) : v]));
}
function redactQuery(url) {
  try {
    const parsed = new URL(url);
    for (const key of new Set(parsed.searchParams.keys())) parsed.searchParams.set(key, REDACTED_VALUE);
    return parsed.href;
  } catch {
    return url;
  }
}
var MAX_FOLLOWED_HOPS = 10;
var READ_ONLY_ABORT = "accessdenied";
var READ_ONLY_FAILURE = "blocked by read-only mode";
function isTopLevelFrameRequest(request) {
  try {
    return request.frame().parentFrame() === null;
  } catch {
    return false;
  }
}
function frameUrlOf(request) {
  try {
    return request.frame().url();
  } catch {
    return null;
  }
}
function initiatorOf(request) {
  if (request.redirectedFrom()) return "redirect";
  return request.serviceWorker() ? "serviceWorker" : null;
}
var Recorder = class _Recorder {
  constructor(options, browser, context, gtmOverride, testGtmOrigin, netLogPath, removeNetLogDir) {
    this.options = options;
    this.browser = browser;
    this.context = context;
    this.gtmOverride = gtmOverride;
    this.testGtmOrigin = testGtmOrigin;
    this.netLogPath = netLogPath;
    this.removeNetLogDir = removeNetLogDir;
    this.trackers = [...options.trackerList ?? [], ...trackerList];
    if (options.mutatePushes && options.networkMode === "stub") this.mutationKey = `__tagreeve_${randomBytes5(9).toString("hex")}`;
    if (options.readOnly) this.readOnlyAllowed = allowPathMatcher(options.readOnlyAllow);
  }
  options;
  browser;
  context;
  gtmOverride;
  testGtmOrigin;
  netLogPath;
  removeNetLogDir;
  runId = newId("run");
  coverage;
  consent;
  run;
  clockOffset = 0;
  selfTestPrefix = "";
  collectorHandler = () => void 0;
  requests = /* @__PURE__ */ new Map();
  extraRequests = [];
  loaderLayers = [];
  unloadKeys = /* @__PURE__ */ new Set();
  routed = /* @__PURE__ */ new Set();
  /** Memory only: never a record field. */
  containerFlights = /* @__PURE__ */ new Map();
  loaderUnwrapped = 0;
  handedToChromium = /* @__PURE__ */ new Set();
  redirectHeaderWithoutRedirect = /* @__PURE__ */ new Set();
  selfRecorded = /* @__PURE__ */ new WeakSet();
  responses = [];
  dataLayerEvents = [];
  dataLayerReassigns = [];
  payloadCounts = new PayloadCounts();
  /** Set when the scenario has a `mutatePushes` step: the per-run name the hook takes its rules under. */
  mutationKey;
  mutationRules = [];
  mutationScript;
  untrappedLayerNames = [];
  eventFrames = /* @__PURE__ */ new Map();
  frameNumbers = /* @__PURE__ */ new WeakMap();
  /** `starts[i]` is when the frame's navigation request number i + 1 was counted. */
  frameNavigations = /* @__PURE__ */ new WeakMap();
  /** A page token to the document it was first seen in. Memory only, never a record field. */
  tokenDocuments = /* @__PURE__ */ new Map();
  frameCount = 0;
  pageNumber = createPageNumbers();
  /** A popup's first request is sent before its frame exists, so it has no frame until the popup's page event. */
  framelessNavigations = [];
  framelessEntryOf = /* @__PURE__ */ new Map();
  navigationSeen = /* @__PURE__ */ new WeakSet();
  requestFrameIds = /* @__PURE__ */ new Map();
  collectorReports = [];
  tagReports = [];
  lastTagReportAt = 0;
  pending = /* @__PURE__ */ new Set();
  steps = [];
  checkpoints = [];
  bannerEvents = [];
  currentStepId = null;
  handoffWindows = [];
  handoff = new HandoffGate();
  closed = false;
  fetchErrors = [];
  loaderCandidates = /* @__PURE__ */ new Map();
  crossOriginScripts = /* @__PURE__ */ new Set();
  trackers;
  readOnlyAllowed;
  /** Blocked writes, one entry per method, host and masked path. Memory only until `close` writes the flags. */
  readOnlyBlocks = /* @__PURE__ */ new Map();
  readOnlyFailure;
  readOnlyBlock;
  stubRecorded = /* @__PURE__ */ new Set();
  navigations = [];
  navigationWindows = new NavigationWindows();
  session;
  sessionStopped;
  removeSignalHandlers;
  /** Why the container did not start. Set by `launch`; `recordScenario` ends the run when it is. */
  containerFailure;
  static async launch(options) {
    const testGtmOrigin = parseTestGtmOrigin(process.env[TEST_GTM_ORIGIN_ENV]);
    const gtmOverride = options.gtmOverride === void 0 ? void 0 : parseGtmOverride(options.gtmOverride);
    if (options.networkMode === "server" && !options.serverHosts?.length) {
      throw new Error('networkMode "server" needs serverHosts: the hosts whose requests pass through.');
    }
    if (options.serverContainer && options.networkMode !== "server") {
      throw new Error('serverContainer needs networkMode "server": the hits to the serverHosts are what the container receives.');
    }
    if (options.netLog && options.networkMode !== "live") {
      throw new Error('netLog needs networkMode "live": in stub mode the requests a frame sends while it unloads would leave the machine.');
    }
    let netLogPath;
    let removeNetLogDir;
    if (options.netLog) {
      const dir = await mkdtemp2(join5(tmpdir3(), "tagreeve-netlog-"));
      netLogPath = join5(dir, "netlog.json");
      removeNetLogDir = watchNetLogDir(dir);
    }
    let browser;
    try {
      browser = await chromium.launch({
        channel: "chromium",
        headless: !options.headed,
        ...netLogPath || options.readOnly ? { args: [...netLogPath ? [`--log-net-log=${netLogPath}`] : [], ...options.readOnly ? [readOnlyLaunchArg()] : []] } : {},
        // Playwright's handlers exit the process once the browser is closed, before the containers are removed.
        ...options.serverContainer ? { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false } : {}
      });
    } catch (error) {
      removeNetLogDir?.();
      throw error;
    }
    try {
      const context = await browser.newContext({
        userAgent: options.userAgentOverride ?? chromeUserAgent(browser.version()),
        ...options.proxyOverride ? { proxy: { server: options.proxyOverride, bypass: "localhost,127.0.0.1" } } : {},
        serviceWorkers: options.serviceWorkers ?? "allow",
        ...options.viewport ? { viewport: options.viewport } : {},
        ...options.region ? { locale: options.region.locale, timezoneId: options.region.timezone } : {}
      });
      const recorder = new _Recorder(options, browser, context, gtmOverride, testGtmOrigin, netLogPath, removeNetLogDir);
      await recorder.init();
      await recorder.startContainer();
      return recorder;
    } catch (error) {
      try {
        await browser.close();
      } catch {
      } finally {
        removeNetLogDir?.();
      }
      throw error;
    }
  }
  async init() {
    const { context } = this;
    await context.route("**/*", (route) => this.handleRoute(route));
    await routeCollector(context, () => this.collectorHandler, nodeNow);
    const selfTest = await runSelfTest(context, (h) => this.collectorHandler = h);
    this.coverage = selfTest.coverage;
    this.clockOffset = selfTest.clockOffset;
    this.selfTestPrefix = selfTest.sourcePrefix;
    this.collectorHandler = (parsed, body, t) => this.storeReport(parsed, body, t);
    this.run = {
      type: "run",
      id: this.runId,
      scenario: this.options.scenario ?? "visit",
      site: this.options.site,
      startedAt: nodeNow(),
      recordSchemaVersion: RECORD_SCHEMA_VERSION,
      pingwrightVersion: TAGREEVE_VERSION,
      browser: { name: "chromium", version: this.browser.version() },
      networkMode: this.options.networkMode,
      gtmOverride: this.gtmOverride ? {
        container: this.gtmOverride.container,
        gtmPreview: this.gtmOverride.gtmPreview,
        gtmAuth: "[redacted]",
        expectedTags: this.gtmOverride.expectedTags ?? [],
        applied: []
      } : null,
      ...this.testGtmOrigin ? { testGtmOrigin: this.testGtmOrigin } : {},
      containerVersions: {},
      identity: null,
      coverage: selfTest.coverage,
      ...this.options.graceWindowMs !== void 0 ? { graceWindowMs: this.options.graceWindowMs } : {},
      ...this.options.viewport ? { viewport: { ...this.options.viewport } } : {},
      ...this.options.region ? { region: { name: this.options.region.name, locale: this.options.region.locale, timezone: this.options.region.timezone } } : {},
      ...loopbackIsHostedForTests() ? { testLoopbackHosted: true } : {},
      ...this.options.readOnly ? { readOnly: true } : {}
    };
    await context.exposeBinding(DATALAYER_BINDING, (source, payload) => {
      const isMain = source.frame === source.page.mainFrame();
      if (payload?.reassigned) {
        if (typeof payload.t === "number") this.dataLayerReassigns.push({ n: this.frameNumber(source.frame), doc: this.frameDocumentId(source.frame), t: pageTimeToEpoch(payload.t, this.clockOffset) });
        return;
      }
      this.payloadCounts.add(payload ?? {}, this.frameNumber(source.frame), hookedLayerNames(this.options.dataLayerNames));
      const event = dataLayerEventFromPayload(payload, this.runId, this.clockOffset, { main: isMain, n: this.frameNumber(source.frame) });
      if (!event) return;
      let at = this.dataLayerEvents.length;
      while (at > 0 && this.dataLayerEvents[at - 1].t > event.t) at--;
      this.dataLayerEvents.splice(at, 0, { ...event, stepId: this.currentStepId });
      if (!isMain) this.eventFrames.set(event.id, { id: this.pushDocumentId(source.frame, payload.d, payload.t), url: source.frame.url() });
    });
    if (this.mutationKey !== void 0) {
      await context.exposeBinding(DATALAYER_MUTATED_BINDING, (_source, changed) => {
        if (typeof changed === "number" && Number.isInteger(changed) && changed > 0) this.run.mutatedPushes = (this.run.mutatedPushes ?? 0) + changed;
      });
    }
    await context.addInitScript(dataLayerInitScript(this.options.dataLayerNames, this.mutationKey === void 0 ? void 0 : { key: this.mutationKey }));
    this.consent = await installConsent(context, this.options.autoconsent);
    await context.exposeBinding(TAG_REPORT_BINDING, (source, payload) => this.recordTagReport(source.frame, payload));
    if (this.options.networkMode !== "live") {
      await context.exposeBinding(UNLOAD_BINDING, (source, payload) => this.recordUnloadSend(payload, this.frameDocumentId(source.frame)));
      await context.addInitScript(unloadScript({ readOnly: this.options.readOnly === true }));
    }
    if (this.options.handoffOverlay) {
      await context.exposeBinding(HANDOFF_STATE_BINDING, (source) => source.frame === source.page.mainFrame() ? this.handoff.state() : { waiting: false, text: "" });
      await context.exposeBinding(HANDOFF_DONE_BINDING, (source, nonce) => {
        if (source.frame === source.page.mainFrame()) this.handoff.done(nonce);
      });
      await context.addInitScript(handoffOverlayScript(this.handoff.nonce));
    }
    context.on("request", (request) => void this.recordFor(request));
    context.on("page", (page2) => {
      if (this.pageNumber(page2) === 0) return;
      this.claimPopups();
    });
    context.on("requestfailed", (request) => {
      const record = this.recordFor(request);
      if (!record) return;
      if (record.outcome === "passed") record.outcome = "failed";
      const errorText = request.failure()?.errorText;
      if (errorText) record.failure = errorText;
    });
    context.on("response", (response) => this.track(this.recordResponse(response)));
  }
  async startContainer() {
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
        this.extraRequests.push(this.redactForHandoff(request, request.t, QUIET_MS));
        this.responses.push(response);
      }
    });
    this.removeSignalHandlers = onTerminate(async () => {
      abort.abort();
      await this.browser.close().catch(() => void 0);
      const started = await starting.catch(() => void 0);
      if (started) this.session ??= started;
      await this.stopSession();
    });
    try {
      this.session = await starting;
    } catch (error) {
      this.removeSignalHandlers();
      this.removeSignalHandlers = void 0;
      if (!(error instanceof ServerContainerError)) throw error;
      this.containerFailure = { errorClass: error.errorClass, message: error.message };
      return;
    }
    if (this.session.standIn) this.run.testServerContainer = true;
  }
  /** Stops the container, the proxy and the CA once. Safe to call from `close` and from a signal. */
  stopSession() {
    this.removeSignalHandlers?.();
    this.removeSignalHandlers = void 0;
    this.sessionStopped ??= (async () => {
      await this.session?.stop();
    })();
    return this.sessionStopped;
  }
  storeReport(parsed, body, t) {
    if (this.closed) return;
    if (parsed.ok && parsed.source.startsWith(this.selfTestPrefix)) return;
    if (parsed.ok) {
      this.collectorReports.push({
        type: "collectorReport",
        id: newId("collectorReport"),
        runId: this.runId,
        t,
        source: parsed.source,
        payload: parsed.payload
      });
    } else {
      this.collectorReports.push({
        type: "invalidReport",
        id: newId("collectorReport"),
        runId: this.runId,
        t,
        error: parsed.error,
        body: body.slice(0, MAX_POST_DATA)
      });
    }
  }
  track(promise) {
    this.pending.add(promise);
    void promise.finally(() => this.pending.delete(promise));
  }
  recordTagReport(frame, payload) {
    if (this.closed) return;
    this.lastTagReportAt = Date.now();
    const parsed = parseTagReport(payload, "web", { runId: this.runId, t: nodeNow(), stepId: this.currentStepId, frame: this.frameRef(frame) });
    if (!parsed.ok) {
      this.collectorReports.push(parsed.invalid);
      return;
    }
    this.tagReports.push(parsed.report);
    if (parsed.version !== null) this.run.containerVersions[parsed.report.container] = parsed.version;
  }
  /** A server report is stored as the proxy parsed it. It is not a container call and does not move the web report wait. */
  recordServerReport(parsed) {
    if (this.closed) return;
    if (!parsed.ok) {
      this.collectorReports.push(parsed.invalid);
      return;
    }
    this.tagReports.push(parsed.report);
    if (parsed.version !== null) this.run.containerVersions[parsed.report.container] = parsed.version;
  }
  frameRef(frame) {
    return { main: frame === frame.page().mainFrame(), n: this.frameNumber(frame) };
  }
  requestFrameRef(frame) {
    return { ...this.frameRef(frame), page: this.pageNumber(frame.page()) };
  }
  frameNumber(frame) {
    let number = this.frameNumbers.get(frame);
    if (number === void 0) {
      number = this.frameCount++;
      this.frameNumbers.set(frame, number);
    }
    return number;
  }
  /** A frame document is the frame plus how many navigation requests the frame has started. Held in memory only. */
  frameDocumentId(frame) {
    return `${this.frameNumber(frame)}.${this.frameNavigations.get(frame)?.starts.length ?? 0}`;
  }
  /** The document of a push: the one its token is bound to. A token Node has not bound is decided by the push time when the frame's next navigation was already counted. */
  pushDocumentId(frame, token, pageTime) {
    if (typeof token !== "string") return this.frameDocumentId(frame);
    const bound = this.tokenDocuments.get(token);
    if (bound !== void 0) return bound;
    const starts = this.frameNavigations.get(frame)?.starts ?? [];
    const id = typeof pageTime === "number" ? `${this.frameNumber(frame)}.${starts.filter((start) => start <= pageTimeToEpoch(pageTime, this.clockOffset)).length}` : this.frameDocumentId(frame);
    this.tokenDocuments.set(token, id);
    return id;
  }
  countNavigation(request) {
    if (this.navigationSeen.has(request) || !request.isNavigationRequest()) return;
    this.navigationSeen.add(request);
    try {
      const frame = request.frame();
      const entry = this.frameNavigations.get(frame) ?? { starts: [] };
      entry.starts.push(nodeNow());
      this.frameNavigations.set(frame, entry);
    } catch {
    }
  }
  requestFrameId(request) {
    try {
      return this.frameDocumentId(request.frame());
    } catch {
      return null;
    }
  }
  /** Created on first sight, from either the request event or the route handler, whichever comes first. */
  recordFor(request) {
    const existing = this.requests.get(request);
    if (existing) return existing;
    this.countNavigation(request);
    const url = request.url();
    if (!/^https?:/.test(url) || url.startsWith(COLLECTOR_ORIGIN) || url.startsWith(SELFTEST_ORIGIN)) return void 0;
    const body = request.postData();
    let frame;
    try {
      frame = this.requestFrameRef(request.frame());
    } catch {
    }
    let record = {
      type: "request",
      id: newId("request"),
      runId: this.runId,
      stepId: this.currentStepId,
      t: nodeNow(),
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
      frameUrl: frameUrlOf(request),
      ...frame ? { frame } : {},
      initiator: initiatorOf(request),
      headers: redactHeaders(request.headers()),
      postData: body === null ? null : body.slice(0, MAX_POST_DATA),
      outcome: "passed"
    };
    const loaderName2 = loaderLayerName(record);
    if (loaderName2 !== void 0) this.loaderLayers.push({ id: record.id, name: loaderName2 });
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
  trackFrameless(request, record) {
    const previous = request.redirectedFrom();
    const earlier = previous ? this.requests.get(previous) : void 0;
    const entry = earlier && this.framelessEntryOf.get(earlier.id) || { records: [], request };
    if (!this.framelessEntryOf.has(record.id) && entry.records.length === 0) this.framelessNavigations.push(entry);
    entry.records.push(record);
    this.framelessEntryOf.set(record.id, entry);
    if (entry.frame) record.frame = entry.frame;
    else this.claimPopups();
  }
  /** Asks Playwright for each open entry's frame again. It answers once the popup's page event has fired, so a blank popup that sent no request cannot be paired with another popup's request. */
  claimPopups() {
    for (const entry of this.framelessNavigations) {
      if (entry.frame) continue;
      let frame;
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
  redactForHandoff(record, at = Date.now(), graceMs = 0) {
    if (!this.duringHandoff(at, graceMs)) return record;
    if (isCollectionEndpoint(record, this.trackers) || isKnownVendorCollection(record) || decodeRequest(record, void 0, this.trackers).length > 0) return record;
    return {
      ...record,
      url: redactQuery(record.url),
      frameUrl: record.frameUrl === null ? null : redactQuery(record.frameUrl),
      headers: redactRefererQuery(record.headers),
      postData: record.postData === null ? null : REDACTED_VALUE,
      redacted: "handoff"
    };
  }
  duringHandoff(at, graceMs) {
    return this.handoffWindows.some((w) => at >= w.from && (w.to === null || at <= w.to + graceMs));
  }
  /** Requests sent while a handoff is active, including unload sends queued then and replayed later, are stored without their typed values. */
  setHandoff(active) {
    if (active) this.handoffWindows.push({ from: Date.now(), to: null });
    else {
      const open3 = this.handoffWindows.find((w) => w.to === null && !w.hold);
      if (open3) open3.to = Date.now();
    }
  }
  /** Opens a redaction window that setHandoff(false) never closes. It lasts until the run ends. */
  holdRedaction() {
    this.handoffWindows.push({ from: Date.now(), to: null, hold: true });
  }
  recordUnloadSend(payload, frameId) {
    if (this.closed || this.unloadKeys.has(payload.key)) return;
    this.unloadKeys.add(payload.key);
    let record = {
      type: "request",
      id: newId("request"),
      runId: this.runId,
      stepId: this.currentStepId,
      t: nodeNow(),
      method: payload.method,
      url: payload.url,
      resourceType: payload.resourceType,
      frameUrl: payload.frameUrl,
      initiator: "unload",
      headers: redactHeaders(payload.headers ?? {}),
      postData: payload.postData === null ? null : payload.postData.slice(0, MAX_POST_DATA),
      outcome: "stubbed"
    };
    record = this.redactForHandoff(record, payload.queuedAt);
    this.requestFrameIds.set(record.id, frameId);
    this.routed.add(record.id);
    this.extraRequests.push(record);
    this.responses.push({ type: "response", id: newId("response"), requestId: record.id, status: 204, setCookieNames: [] });
  }
  async readNetLog() {
    if (!this.netLogPath) return void 0;
    try {
      return parseNetLog(await readFile(this.netLogPath, "utf8"));
    } catch {
      return void 0;
    } finally {
      this.removeNetLogDir?.();
    }
  }
  async recordResponse(response) {
    if (this.selfRecorded.has(response.request())) return;
    const record = this.recordFor(response.request());
    if (!record) return;
    this.navigationWindows.respond(response.request(), nodeNow());
    if (this.stubRecorded.has(record.id)) return;
    let setCookieNames = [];
    try {
      if (response.status() !== 201 && (response.status() < 300 || response.status() >= 400) && await response.headerValue("location") !== null) this.redirectHeaderWithoutRedirect.add(record.id);
      setCookieNames = (await response.headerValues("set-cookie")).flatMap(setCookieNameOf);
    } catch {
    }
    this.responses.push({
      type: "response",
      id: newId("response"),
      requestId: record.id,
      status: response.status(),
      setCookieNames
    });
  }
  async handleRoute(route) {
    const record = this.recordFor(route.request());
    if (record) this.routed.add(record.id);
    if (this.options.readOnly && isWriteMethod(route.request().method())) {
      await this.routeReadOnlyWrite(route, record);
      return;
    }
    if (record && await this.routeGtm(route, record)) return;
    if (record && this.session && isServerContainerRequest(record, this.options.serverHosts ?? [])) {
      await this.routeToContainer(route, record, this.session.origin);
      return;
    }
    if (record && this.options.networkMode !== "live" && this.isStubbedCollection(record)) {
      await this.fulfillStub(route, record);
      return;
    }
    if (record && this.options.networkMode !== "live") {
      await this.routeWithRedirectCheck(route, record);
      return;
    }
    if (record) this.handedToChromium.add(record.id);
    await route.continue();
  }
  async fulfillStub(route, record) {
    record.outcome = "stubbed";
    const stub = stubResponse(record);
    this.stubRecorded.add(record.id);
    this.recordResponseFor(record, stub.status, setCookieNamesOf(stub.headers));
    await route.fulfill({ status: stub.status, headers: stub.headers, body: stub.body });
  }
  /**
   * A write of a read-only run has four ends: the stub's answer for a tracker collection request, a local 204 for platform
   * telemetry, the send of `routeWithRedirectCheck` for a `readOnlyAllow` match, and an abort. None is `route.continue()`.
   */
  async routeReadOnlyWrite(route, record) {
    const request = route.request();
    if (record && this.isStubbedCollection(record)) {
      await this.fulfillStub(route, record);
      return;
    }
    if (record && platformHostFor(record, platformHosts.filter((h) => h.purpose === "telemetry"))) {
      record.outcome = "stubbed";
      this.recordResponseFor(record, 204, []);
      await route.fulfill({ status: 204 });
      return;
    }
    let pathname = "";
    try {
      pathname = new URL(request.url()).pathname;
    } catch {
    }
    if (record && pathname === "/.well-known/shopify/monorail/unstable/produce_batch" && this.isSameOriginUrl(request.url())) {
      record.outcome = "stubbed";
      this.recordResponseFor(record, 204, []);
      await route.fulfill({ status: 204 });
      return;
    }
    const listed = this.readOnlyAllowed?.(pathname) === true && this.isSameOriginUrl(request.url());
    let why = "";
    if (listed) {
      const reason = await this.allowRefusal(request);
      if (reason === void 0 && record) {
        await this.routeWithRedirectCheck(route, record);
        return;
      }
      why = ` (readOnlyAllow lets through ${reason ?? "only a recorded request"})`;
    }
    this.blockWrite(request.method(), request.url(), "request", record?.id, why, request.isNavigationRequest() && isTopLevelFrameRequest(request));
    if (record) {
      this.hideBlocked(record);
      record.outcome = "failed";
      record.failure = READ_ONLY_FAILURE;
    }
    await route.abort(READ_ONLY_ABORT);
  }
  /**
   * Why a request that matches `readOnlyAllow` may not be sent, or undefined when it may: it must be a fetch or XHR of the top
   * frame whose initiator origin is the site's. The browser's own Origin header names that origin, so an inherited `about:blank`
   * document of another origin or a sandboxed document (origin `null`) is refused, whatever its URL says.
   */
  async allowRefusal(request) {
    if (!["fetch", "xhr"].includes(request.resourceType()) || !this.isFetchableRequest(request)) return "only a fetch or XHR of the top frame, not a navigation or a child frame";
    const headers = await request.allHeaders();
    let site;
    try {
      site = new URL(this.options.site).origin;
    } catch {
      return "only a request whose initiator origin is the site origin";
    }
    return initiatedBySite(headers, site) ? void 0 : "only a request whose initiator origin is the site origin";
  }
  /** What a saved record of a blocked write keeps: the method, the scheme, the masked host and path. Never a query, a body or a header. */
  hideBlocked(record) {
    const { host, path } = maskedLocation(record.url);
    let scheme = "https:";
    try {
      scheme = new URL(record.url).protocol;
    } catch {
    }
    record.url = `${scheme}//${host}${path}`;
    record.postData = null;
    record.headers = {};
  }
  blockWrite(method, url, via, recordId, why = "", navigation = false) {
    const text2 = blockedText(method, url) + why;
    const key = `${via} ${text2}`;
    const entry = this.readOnlyBlocks.get(key) ?? { text: text2, via, count: 0, ids: /* @__PURE__ */ new Set() };
    entry.count += 1;
    if (recordId !== void 0) entry.ids.add(recordId);
    this.readOnlyBlocks.set(key, entry);
    const message = `read-only mode blocked ${via === "redirect" ? "a redirect to " : ""}${text2}`;
    this.readOnlyBlock ??= `read-only mode blocked ${blockedText(method, url)}`;
    if (navigation) this.readOnlyFailure ??= message;
  }
  takeReadOnlyFailure() {
    const failure = this.readOnlyFailure;
    this.readOnlyFailure = void 0;
    return failure;
  }
  takeReadOnlyBlock() {
    const block = this.readOnlyBlock;
    this.readOnlyBlock = void 0;
    return block;
  }
  readOnlyFlags() {
    return [...this.readOnlyBlocks.values()].map((b) => ({
      type: "flag",
      id: newId("flag"),
      runId: this.runId,
      kind: "readOnlyBlocked",
      recordIds: [...b.ids],
      detail: `Read-only mode blocked ${b.count} ${b.via === "redirect" ? "redirect(s) to" : "request(s):"} ${b.text}. Nothing was sent.`
    }));
  }
  /** Answers a non-load request to a `serverHosts` host with the local container's response. It never reaches the remote host. */
  async routeToContainer(route, record, origin) {
    const original = route.request();
    const { host: _host, ...browserHeaders } = await original.allHeaders();
    void _host;
    const headers = { ...browserHeaders, [MARKER_HEADER]: MARKER_VALUE };
    record.outcome = "stubbed";
    this.stubRecorded.add(record.id);
    let client;
    try {
      client = await playwrightRequest.newContext();
      const sentAt = nodeNow();
      const { pathAndQuery, unwrapped } = containerPathFor(original.url(), original.method(), original.postData(), this.options.serverHosts);
      if (unwrapped) this.loaderUnwrapped += 1;
      const response = await client.fetch(`${origin}${pathAndQuery}`, {
        method: original.method(),
        headers,
        data: original.postDataBuffer() ?? void 0,
        maxRedirects: 0
      });
      this.containerFlights.set(record.id, { sentAt, answeredAt: nodeNow() });
      this.recordApiResponse(record, response);
      await route.fulfill({ response });
    } catch (error) {
      record.outcome = "failed";
      record.failure = abortCode(error);
      await route.abort(abortCode(error));
    } finally {
      await client?.dispose().catch(() => void 0);
    }
  }
  isStubbedCollection(record) {
    return isStubbedCollection(record, {
      networkMode: this.options.networkMode,
      serverHosts: this.options.serverHosts,
      trackers: this.trackers
    });
  }
  /** Answers a gtm.js request, directly or through a loader, with the preview build, or from the test origin. Returns false when the request is not one of those. */
  async routeGtm(route, record) {
    const { gtmOverride, testGtmOrigin } = this;
    const liveUrl = route.request().url();
    let match = gtmOverride === void 0 ? void 0 : matchGtmRequest(liveUrl, record, gtmOverride);
    if (!match && gtmOverride && isCrossOriginLoaderCandidate(liveUrl, record.resourceType, this.options.site)) this.crossOriginScripts.add(liveUrl);
    if (!match && gtmOverride && !gtmOverride.loader && this.isUnseenLoaderCandidate(liveUrl, record)) {
      const sniff = await this.sniffLoader(route, liveUrl, gtmOverride.container);
      if (!sniff) return false;
      if (!sniff.matched) {
        await route.fulfill({ response: sniff.response });
        return true;
      }
      match = {
        applied: { way: "loader", loader: "stape", url: record.url, loses: "everything the loader does beyond fetching the container" },
        pageParams: new URL(liveUrl).searchParams
      };
    }
    const applied = match?.applied;
    if (!applied && !(testGtmOrigin && isGtmJsUrl(liveUrl))) return false;
    const target = applied ? previewFetchUrl(gtmOverride, testGtmOrigin, match.pageParams) : testOriginUrl(liveUrl, testGtmOrigin);
    let response;
    try {
      response = await route.fetch({ url: target });
    } catch (error) {
      if (applied) this.run.gtmOverride.applied.push({ ...applied, status: 0 });
      this.fetchErrors.push(error instanceof Error ? error.message : String(error));
      await route.abort("failed");
      return true;
    }
    if (applied) this.run.gtmOverride.applied.push({ ...applied, status: response.status() });
    await route.fulfill({ response });
    return true;
  }
  isUnseenLoaderCandidate(liveUrl, record) {
    if (this.loaderCandidates.get(liveUrl) === false) return false;
    if (!isSniffableLoader(liveUrl, record.resourceType, this.options.site, this.options.firstPartyHosts)) return false;
    return !isCollectionEndpoint(record, this.trackers) && !isKnownVendorCollection(record);
  }
  /** Fetches a script that may be a Stape loader and checks whether it is the container. Returns undefined when the fetch fails. A redirect is handed back unchanged, so Chromium follows it and the recorder sees every hop without a second request. */
  async sniffLoader(route, liveUrl, container) {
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
      return void 0;
    }
  }
  recordServerContainer(requests, hits, counts, flags2) {
    const options = this.options.serverContainer;
    if (!options) return;
    const fromContainer = new Set(requests.filter((r) => r.captured === "serverContainer").map((r) => r.id));
    const failure = this.containerFailure;
    const diagnostics = counts && Object.keys(counts.diagnostics).length > 0 ? counts.diagnostics : void 0;
    this.run.serverContainer = {
      image: this.session?.image ?? options.image,
      startedAt: this.session?.startedAt ?? nodeNow(),
      requests: fromContainer.size,
      passThrough: counts?.passThrough ?? { serverjs: 0, config: 0, destination: 0 },
      ...counts ? { passThroughAnswers: counts.passThroughAnswers } : {},
      refused: counts?.refused ?? 0,
      // Read after the session stopped, because a late call is counted until the container stops.
      unrecorded: this.session?.unrecorded() ?? { late: 0, incomplete: 0 },
      unlinked: hits.filter((h) => fromContainer.has(h.requestId) && h.via === void 0).length,
      ...failure ? { error: failure.errorClass } : {},
      ...diagnostics ? { diagnostics } : {},
      ...this.loaderUnwrapped > 0 ? { loaderUnwrapped: { loader: "stape", requests: this.loaderUnwrapped, loses: STAPE_LOADER_LOSES } } : {}
    };
    if (failure) {
      flags2.push({ type: "flag", id: newId("flag"), runId: this.runId, kind: "serverContainerFailed", recordIds: [], detail: `The server container did not run: ${failure.errorClass}.` });
    }
  }
  gtmFailure() {
    const applied = this.run.gtmOverride?.applied;
    if (!applied || !this.gtmOverride) return void 0;
    const hint = applied.length === 0 ? loaderHint([...this.loaderCandidates.keys()], [...this.crossOriginScripts]) : "";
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
  async routeWithRedirectCheck(route, first) {
    const original = route.request();
    if (!this.isFetchableRequest(original)) {
      if (this.options.readOnly && isWriteMethod(first.method)) {
        this.blockWrite(first.method, first.url, "request", first.id);
        this.hideBlocked(first);
        first.outcome = "failed";
        first.failure = READ_ONLY_FAILURE;
        await route.abort(READ_ONLY_ABORT);
        return;
      }
      this.handedToChromium.add(first.id);
      await route.continue();
      return;
    }
    let method = first.method;
    let postData = original.postDataBuffer();
    let headers = original.headers();
    let url = first.url;
    let response;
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
      let next = null;
      try {
        next = new URL(location, url);
      } catch {
      }
      if (!next || !/^https?:$/.test(next.protocol)) break;
      if (this.options.readOnly && redirectKeepsWrite(status, method)) {
        this.blockWrite(method, next.href, "redirect", first.id);
        await route.abort(READ_ONLY_ABORT);
        return;
      }
      const toGet = [301, 302].includes(status) ? method === "POST" : status === 303 && method !== "HEAD";
      if (toGet) {
        if (method !== "GET") headers = withoutMethodChangeHeaders(headers);
        method = "GET";
        postData = null;
      }
      const hop = this.hopRecord(first, next.href, method, headers, postData);
      if (this.isStubbedCollection(hop)) {
        hop.outcome = "stubbed";
        this.routed.add(hop.id);
        this.extraRequests.push(hop);
        const stub = stubResponse(first);
        this.recordResponseFor(hop, stub.status, setCookieNamesOf(stub.headers));
        await route.fulfill({ status: stub.status, headers: stub.headers, body: stub.body });
        return;
      }
      if (hops === MAX_FOLLOWED_HOPS || !this.isSameOriginUrl(next.href)) break;
      this.extraRequests.push(hop);
      this.routed.add(hop.id);
      current = hop;
      try {
        response = postData === null ? await this.context.request.fetch(next.href, { method, headers, maxRedirects: 0, timeout: 0 }) : await route.fetch({ url: next.href, method, headers, postData, maxRedirects: 0, timeout: 0 });
      } catch (error) {
        await route.abort(abortCode(error));
        return;
      }
      url = next.href;
      this.recordApiResponse(current, response);
    }
    const isRedirect = this.isRedirectStatus(response.status());
    await route.fulfill(method !== first.method && isRedirect ? { response, status: 303 } : { response });
  }
  /** Read-only runs treat only the statuses Chromium follows as redirects, so a 300 or 304 is never followed or turned into a 303. */
  isRedirectStatus(status) {
    return this.options.readOnly ? [301, 302, 303, 307, 308].includes(status) : status >= 300 && status < 400;
  }
  isSameOriginUrl(url) {
    try {
      return new URL(url).origin === new URL(this.options.site).origin;
    } catch {
      return false;
    }
  }
  isFetchableRequest(request) {
    if (request.isNavigationRequest() || !isTopLevelFrameRequest(request)) return false;
    const frame = frameUrlOf(request);
    if (frame === null || !this.isSameOriginUrl(request.url())) return false;
    return frame === "about:blank" || this.isSameOriginUrl(frame);
  }
  hopRecord(first, url, method, headers, postData) {
    const body = postData === null ? null : postData.toString("utf8").slice(0, MAX_POST_DATA);
    const record = this.redactForHandoff({
      ...first,
      id: newId("request"),
      t: nodeNow(),
      method,
      url,
      initiator: "redirect",
      headers: redactHeaders(headers),
      postData: body,
      outcome: "passed"
    });
    const frameId = this.requestFrameIds.get(first.id);
    if (frameId !== void 0) this.requestFrameIds.set(record.id, frameId);
    return record;
  }
  recordResponseFor(record, status, setCookieNames) {
    this.responses.push({ type: "response", id: newId("response"), requestId: record.id, status, setCookieNames });
  }
  recordApiResponse(record, response) {
    const setCookieNames = response.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie").flatMap((h) => setCookieNameOf(h.value));
    this.recordResponseFor(record, response.status(), setCookieNames);
  }
  get site() {
    return this.options.site;
  }
  setIdentity(identity) {
    this.run.identity = { ...identity };
    this.run.identitySeed = identity.seed;
  }
  get graceWindowMs() {
    return this.run.graceWindowMs ?? DEFAULT_GRACE_MS;
  }
  /**
   * The hits of the browser's requests that started at or after `since`, decoded now. Server container calls are not here: they are decoded at close.
   * Each hit comes with its request's URL, for host matching.
   */
  browserHitsSince(since) {
    return [...this.requests.values(), ...this.extraRequests].filter((r) => r.t >= since && r.captured === void 0).flatMap((r) => decodeRequest(r, void 0, this.trackers).map((hit) => ({ hit, url: r.url })));
  }
  /** Requests, hits and dataLayer events recorded from now on carry this step's id, until the next step begins. */
  beginStep(label, index) {
    const step = { type: "step", id: newId("step"), runId: this.runId, index, label, startedAt: nodeNow(), endedAt: null };
    this.steps.push(step);
    this.currentStepId = step.id;
    return step;
  }
  /** What the recorder has seen so far while the step ran. */
  stepActivity(step) {
    const requests = [...this.requests.values(), ...this.extraRequests].filter((r) => r.stepId === step.id);
    const ids = new Set(requests.map((r) => r.id));
    return {
      requests,
      responses: this.responses.filter((r) => ids.has(r.requestId)),
      dataLayerEvents: this.dataLayerEvents.filter((e) => e.stepId === step.id)
    };
  }
  endStep(step, error) {
    step.endedAt = nodeNow();
    if (error !== void 0) step.error = error;
  }
  /** Keeps a banner action for the run's epochs. Only actions that were carried out count. Banner times are page-clock readings. */
  recordBanner(result) {
    if (result.result !== "ok" || result.action === "none") return;
    this.bannerEvents.push({
      t: pageTimeToEpoch(result.t, this.clockOffset),
      tEnd: pageTimeToEpoch(result.tEnd, this.clockOffset),
      action: result.action
    });
  }
  buildConsentEpochs() {
    const mainFrameEvents = this.dataLayerEvents.filter((e) => e.frame?.main);
    const drafts = buildEpochs(this.bannerEvents, consentModeChanges(mainFrameEvents, Math.min(...this.bannerEvents.map((b) => b.t))), { startT: this.run.startedAt });
    return drafts.map((epoch) => ({
      type: "consentEpoch",
      id: newId("consentEpoch"),
      runId: this.runId,
      ...epoch
    }));
  }
  async checkpoint(label, step) {
    const host = new URL(this.options.site).hostname;
    const pool = this.options.canaries?.length ? canaryPool(this.options.canaries, this.run.identity) : void 0;
    const cookies = (await this.context.cookies()).map((c) => {
      const domain = c.domain.replace(/^\./, "");
      const canary = pool?.match(c.value);
      return {
        name: c.name,
        domain: c.domain,
        expires: c.expires > 0 ? c.expires * 1e3 : null,
        firstParty: isFirstParty(domain, host, this.options.firstPartyHosts ?? []),
        ...canary === void 0 ? {} : { canary }
      };
    });
    const checkpoint = {
      type: "checkpoint",
      id: newId("checkpoint"),
      runId: this.runId,
      stepId: step?.id ?? this.currentStepId,
      label,
      t: nodeNow(),
      consentState: null,
      cookies
    };
    this.checkpoints.push(checkpoint);
    return checkpoint;
  }
  async visit(url) {
    const page2 = await this.context.newPage();
    await page2.goto(url, { waitUntil: "load" });
    return page2;
  }
  /**
   * Makes the hook apply `rule` to matching pushes from now to the end of the run. Only the newest init script stays registered. It holds the rules of all steps so far, so
   * the open frames and the documents that load later hold the same rules in the same order. Sets `Run.mutatedPushes`, which then counts
   * the pushes the rules changed. Stub mode answers the vendor collection requests it knows from the recorder; it does not make a run safe from every request (§5.3).
   */
  async addPushMutation(rule) {
    if (this.options.networkMode !== "stub") throw new Error(`mutatePushes needs network mode "stub", not "${this.options.networkMode}"`);
    if (this.mutationKey === void 0) throw new Error("mutatePushes was not asked for when the run started");
    this.mutationRules.push(rule);
    const script = setMutationsScript(this.mutationKey, this.mutationRules);
    const previous = this.mutationScript;
    this.mutationScript = await this.context.addInitScript(script);
    await previous?.dispose().catch(() => {
    });
    this.run.mutatedPushes ??= 0;
    for (const page2 of this.context.pages()) {
      for (const frame of page2.frames()) {
        if (frame.url().startsWith("chrome-error:")) continue;
        let installed;
        try {
          installed = await frame.evaluate(script);
        } catch (error) {
          if (page2.isClosed() || frame.isDetached() || /context was destroyed|frame was detached|target closed|has been closed/i.test(String(error))) continue;
          throw new Error("mutatePushes could not be installed in an open frame");
        }
        if (installed !== "installed") throw new Error("mutatePushes could not be installed in an open frame: the dataLayer hook is not there");
      }
    }
  }
  async wait(ms) {
    await new Promise((resolve5) => setTimeout(resolve5, ms));
  }
  async flushUnloadQueues() {
    const script = `window.${UNLOAD_FLUSH}?.()`;
    let timer;
    const deadline = new Promise((resolve5) => {
      timer = setTimeout(resolve5, TALLY_DEADLINE_MS);
    });
    const flushing = Promise.all(this.context.pages().map((page2) => page2.evaluate(script).catch(() => void 0)));
    await Promise.race([flushing, deadline]);
    clearTimeout(timer);
    await this.wait(50);
  }
  /** Asks each open frame how many items its hooked arrays hold, so a gap against the records can be flagged. */
  async collectTallies() {
    const names = hookedLayerNames(this.options.dataLayerNames);
    const tallies = [];
    let frames = [];
    try {
      frames = this.context.pages().flatMap((page2) => page2.frames().map((frame, i) => ({ frame, top: i === 0 })));
    } catch {
      return tallies;
    }
    const script = `window.${DATALAYER_TALLY}?.()`;
    const asking = frames.map(async ({ frame, top }) => {
      try {
        const tally = validateTally(this.frameNumber(frame), await frame.evaluate(script), names);
        if (tally) tallies.push(top ? tally : { ...tally, untrapped: [] });
      } catch {
      }
    });
    let timer;
    const deadline = new Promise((resolve5) => {
      timer = setTimeout(resolve5, TALLY_DEADLINE_MS);
    });
    await Promise.race([Promise.all(asking), deadline]);
    clearTimeout(timer);
    return [...tallies];
  }
  async tallyDataLayers() {
    const tallies = await this.collectTallies();
    this.untrappedLayerNames = [...new Set(tallies.flatMap((t) => t.untrapped))];
    const start = Date.now();
    while (postedAhead(tallies, this.payloadCounts) && Date.now() - start < TALLY_POSTED_WAIT_MS) await this.wait(20);
    return buildTallyFlags(this.runId, tallies, this.payloadCounts);
  }
  dataLayerReassignedFlags(requests) {
    const loaders = requests.filter((r) => isGoogleHostLoaderUrl(r.url)).map((r) => ({ t: r.t, doc: this.requestFrameIds.get(r.id) }));
    return buildDataLayerReassignedFlags({ runId: this.runId, reassigns: this.dataLayerReassigns, loaders });
  }
  noteContainerExit() {
    if (this.session?.containerExited() && !this.containerFailure) {
      this.containerFailure = { errorClass: "exited", message: "The server container ended during the run." };
    }
  }
  /** GTM calls back up to its event timeout after an event, so a report can arrive well after the last step. */
  async waitForLateTagReports() {
    if (this.tagReports.every((report) => report.side === "server")) return;
    await waitForQuiet(() => this.lastTagReportAt, { quietMs: TAG_REPORT_QUIET_MS, maxMs: TAG_REPORT_MAX_WAIT_MS });
  }
  /** Closes the browser, decodes the requests and writes `<outDir>/<runId>.jsonl`. */
  async close() {
    const closeStartedAt = nodeNow();
    this.noteContainerExit();
    await this.waitForLateTagReports();
    if (this.options.networkMode !== "live") await this.flushUnloadQueues();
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
    let hits = requests.flatMap((r) => decodeRequest(r, void 0, this.trackers));
    const consentEpochs = this.buildConsentEpochs();
    if (this.session) hits = linkServerHits({ hits, requests, serverHosts: this.options.serverHosts ?? [], identity: this.run.identity, inFlight: this.containerFlights, epochStarts: consentEpochs.map((e) => e.startT) });
    const flags2 = buildFlags({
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
      redirectHeaderWithoutRedirect: this.redirectHeaderWithoutRedirect
    });
    if (this.options.canaries?.length) {
      flags2.push(...buildCanaryFlags({ runId: this.runId, siteUrl: this.options.site, firstPartyHosts: this.options.firstPartyHosts, serverHosts: this.options.serverHosts, requests, hits, checkpoints: this.checkpoints, canaries: this.options.canaries, identity: this.run.identity }));
    }
    if (!this.netLogPath) {
      const embedded = this.dataLayerEvents.filter((e) => !e.frame?.main);
      flags2.push(...buildUnloadGapFlags({ runId: this.runId, networkMode: this.options.networkMode, events: embedded, hits, navigations: this.navigations, runEnd: closeStartedAt, eventFrames: this.eventFrames, requestFrames: new Map(requests.map((r) => [r.id, { id: this.requestFrameIds.get(r.id) ?? null, url: r.frameUrl }])), ignore: this.options.unloadGapIgnore }));
    } else if (!netLog) {
      flags2.push({ type: "flag", id: newId("flag"), runId: this.runId, kind: "netLogUnreadable", recordIds: [], detail: "The net log could not be read, so requests sent while a frame unloads may be missing." });
    }
    flags2.push(...this.dataLayerReassignedFlags(requests));
    const notHooked = buildDataLayerNotHookedFlag({ runId: this.runId, loaders: this.loaderLayers, hooked: this.options.dataLayerNames ?? [], untrapped: this.untrappedLayerNames });
    if (notHooked) flags2.push(notHooked);
    flags2.push(...tallyFlags);
    flags2.push(...this.readOnlyFlags());
    this.recordServerContainer(requests, hits, containerCounts, flags2);
    let records = {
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
      flags: flags2,
      collectorReports: this.collectorReports.filter((r) => r.type === "collectorReport"),
      invalidReports: this.collectorReports.filter((r) => r.type === "invalidReport")
    };
    const gtmOverrideFailure = this.gtmFailure();
    const scrubber = this.gtmOverride ? new Scrubber(this.gtmOverride.gtmAuth) : void 0;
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
        ...records.flags
      ]) {
        await writer.append(record);
      }
    } finally {
      await writer.close();
    }
    const failure = gtmOverrideFailure && scrubber ? scrubber.text(gtmOverrideFailure) : gtmOverrideFailure;
    return { path: writer.path, records, ...failure ? { gtmOverrideFailure: failure } : {} };
  }
};
function launchRecorder(options) {
  return Recorder.launch(options);
}
function abortCode(error) {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("ERR_CONNECTION_REFUSED") || message.includes("ECONNREFUSED")) return "connectionrefused";
  if (message.includes("ERR_NAME_NOT_RESOLVED") || message.includes("ENOTFOUND")) return "namenotresolved";
  if (message.includes("ETIMEDOUT") || message.includes("ERR_TIMED_OUT")) return "timedout";
  if (message.includes("ECONNRESET") || message.includes("ERR_CONNECTION_RESET")) return "connectionreset";
  return "failed";
}
var BODY_HEADERS = /* @__PURE__ */ new Set(["content-type", "content-length", "content-encoding", "content-language", "content-location", "origin"]);
function withoutMethodChangeHeaders(headers) {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !BODY_HEADERS.has(name.toLowerCase())));
}

// packages/recorder/src/steps.ts
import { createInterface } from "node:readline/promises";

// packages/recorder/src/conditions.ts
var POLL_MS = 100;
function urlMatches(matcher, href) {
  if ("matches" in matcher) return new RegExp(matcher.matches).test(href);
  try {
    const url = new URL(href);
    return globToRegExp(matcher.glob).test(`${url.pathname}${url.search}`);
  } catch {
    return false;
  }
}
async function locatorShown(page2, locator) {
  const shown2 = (selector) => page2.locator(selector).first().isVisible();
  if (typeof locator === "string") return shown2(locator);
  if ("any" in locator) {
    for (const selector of locator.any) if (await shown2(selector)) return true;
    return false;
  }
  const options = locator.name === void 0 ? {} : { name: locator.name, ...locator.exact === void 0 ? {} : { exact: locator.exact } };
  return page2.getByRole(locator.role, options).first().isVisible();
}
async function conditionHolds(context, condition) {
  for (const page2 of context.pages()) {
    try {
      if ("url" in condition ? urlMatches(condition.url, page2.url()) : await locatorShown(page2, condition.locator)) return true;
    } catch {
    }
  }
  return false;
}
async function watchCondition(context, condition, signal) {
  while (!signal.aborted) {
    if (await conditionHolds(context, condition)) return;
    await new Promise((resolve5) => setTimeout(resolve5, POLL_MS));
  }
  await new Promise(() => {
  });
}
function describeCondition(condition) {
  if ("url" in condition) return "glob" in condition.url ? condition.url.glob : `matches ${condition.url.matches}`;
  const l = condition.locator;
  if (typeof l === "string") return l;
  if ("any" in l) return `any of ${l.any.join(", ")}`;
  return l.name === void 0 ? l.role : `${l.role} "${l.name}"`;
}
function formatDuration(ms) {
  if (ms >= 6e4 && ms % 6e4 === 0) return `${ms / 6e4}m`;
  if (ms >= 1e3 && ms % 1e3 === 0) return `${ms / 1e3}s`;
  return `${ms}ms`;
}

// packages/recorder/src/locators.ts
var ROLE_FAMILIES = ["button", "radio", "checkbox", "link", "tab", "option"];
var MAX_LISTED9 = 10;
var MAX_NAME2 = 60;
var POLL_MS2 = 100;
async function resolveLocator(page2, locator, timeout) {
  if (typeof locator === "string") return { locator: page2.locator(locator).first() };
  if (!("any" in locator)) {
    const options = locator.name === void 0 ? {} : { name: locator.name, ...locator.exact === void 0 ? {} : { exact: locator.exact } };
    return { locator: page2.getByRole(locator.role, options).first() };
  }
  const deadline = Date.now() + timeout;
  for (; ; ) {
    for (const [index, selector] of locator.any.entries()) {
      if (await page2.locator(selector).count() > 0) return { locator: page2.locator(selector).first(), index };
    }
    if (Date.now() >= deadline) {
      const error = new Error(`no selector of the list matched within ${timeout} ms.`);
      error.name = "TimeoutError";
      throw error;
    }
    await new Promise((resolve5) => setTimeout(resolve5, POLL_MS2));
  }
}
var EMAIL_LIKE = /@/;
var DIGIT_RUN = /\d(?:[\s().+-]?\d){5,}/;
var HEX_TOKEN2 = /[0-9a-fA-F]{32,}/;
var DIGEST_TOKEN2 = /(?=\S*[A-Z])(?=\S*[a-z])(?=\S*\d)[A-Za-z0-9_+/-]{22,}={0,2}/;
function visibleName(name) {
  if (EMAIL_LIKE.test(name) || DIGIT_RUN.test(name) || HEX_TOKEN2.test(name) || DIGEST_TOKEN2.test(name)) return "(hidden)";
  return name.length > MAX_NAME2 ? `${name.slice(0, MAX_NAME2)}...` : name;
}
var SNAPSHOT_KEY = /^\s*- (?:'((?:[^']|'')*)'|(.*))/;
var CONTROL_KEY = new RegExp(`^(${ROLE_FAMILIES.join("|")}) "((?:[^"\\\\]|\\\\.)*)"`);
function parseControls(snapshot) {
  const found = [];
  for (const line of snapshot.split("\n")) {
    const k = SNAPSHOT_KEY.exec(line);
    if (!k) continue;
    const m = CONTROL_KEY.exec(k[1] === void 0 ? k[2] : k[1].replaceAll("''", "'"));
    if (!m) continue;
    try {
      found.push({ role: m[1], name: JSON.parse(`"${m[2]}"`) });
    } catch {
      continue;
    }
  }
  return found;
}
function controlsFromSnapshot(snapshot, buttonsFirst = false) {
  const controls = parseControls(snapshot);
  const ordered = buttonsFirst ? [...controls.filter((c) => c.role === "button"), ...controls.filter((c) => c.role !== "button")] : controls;
  return ordered.slice(0, MAX_LISTED9).map((c) => `${c.role} "${visibleName(c.name)}"`);
}
var words = (text2) => text2.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function sharedWords(a, b) {
  const bag = new Set(words(b));
  return [...new Set(words(a))].filter((w) => bag.has(w)).length;
}
function sharedPrefix(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}
function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
function rankByName(controls, wanted) {
  const target = wanted.toLowerCase();
  return controls.map((control, index) => {
    const name = control.name.toLowerCase();
    return { control, index, words: sharedWords(name, target), prefix: sharedPrefix(name, target), distance: editDistance(name, target) };
  }).sort((x, y) => y.words - x.words || y.prefix - x.prefix || x.distance - y.distance || x.index - y.index).map((r) => r.control);
}
async function timeoutMessage(page2, firstLine, requested, buttonsFirst = false) {
  try {
    const snapshot = await page2.locator("body").ariaSnapshot({ timeout: 5e3 });
    const general = controlsFromSnapshot(snapshot, buttonsFirst);
    const generalLine = general.length === 0 ? firstLine : `${firstLine} Controls on the page: ${general.join(", ")}.`;
    if (!requested || !ROLE_FAMILIES.includes(requested.role)) return generalLine;
    const ofRole = parseControls(snapshot).filter((c) => c.role === requested.role);
    if (ofRole.length === 0) return `${firstLine} No ${requested.role} controls on the page.${general.length === 0 ? "" : ` Controls on the page: ${general.join(", ")}.`}`;
    const ranked = requested.name === void 0 ? ofRole : rankByName(ofRole, requested.name);
    return `${firstLine} Closest ${requested.role} controls: ${ranked.slice(0, MAX_LISTED9).map((c) => `"${visibleName(c.name)}"`).join(", ")}.`;
  } catch {
    return firstLine;
  }
}
var BLOCK_REASONS = ["required, not ticked", "invalid", "aria-invalid"];
var INPUT_TYPES = ["checkbox", "color", "date", "datetime-local", "email", "file", "month", "number", "password", "radio", "range", "search", "tel", "text", "time", "url", "week"];
var WIDGET_ROLES = ["checkbox", "combobox", "listbox", "radio", "radiogroup", "searchbox", "slider", "spinbutton", "switch", "textbox"];
var KINDS = [...INPUT_TYPES, ...WIDGET_ROLES, "select", "textarea"];
function readBlockingControls({ max, form: remembered }) {
  const form = remembered?.isConnected && remembered.ownerDocument === document ? remembered : null;
  const found = [];
  const nameOf2 = (el) => el.getAttribute("aria-label")?.trim() || el.getAttribute("name") || el.id;
  for (const el of document.querySelectorAll('input, select, textarea, [aria-invalid="true"]')) {
    if (el instanceof HTMLInputElement && (el.type === "hidden" || el.type === "submit" || el.type === "button" || el.type === "reset" || el.type === "image")) continue;
    const input = el;
    if (form && el.form !== form) continue;
    const checkbox = el instanceof HTMLInputElement && el.type === "checkbox";
    let reason;
    if (checkbox && !input.checked && input.willValidate && (input.required || el.getAttribute("aria-required") === "true")) reason = "required, not ticked";
    else if ("validity" in el && input.willValidate && input.validity.valid === false) reason = "invalid";
    else if (el.getAttribute("aria-invalid") === "true") reason = "aria-invalid";
    if (!reason) continue;
    const kind = el instanceof HTMLInputElement ? el.type : el.getAttribute("role") ?? el.tagName.toLowerCase();
    found.push({ kind, name: nameOf2(el), reason });
    if (found.length >= max) break;
  }
  return found;
}
var DIAGNOSTIC_DEADLINE_MS = 3e3;
function withDeadline2(work, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("diagnostic timed out")), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}
async function blockingControls(context, form = null) {
  const listed = [];
  const live = form ? await withDeadline2(form.evaluate((f) => f.isConnected), DIAGNOSTIC_DEADLINE_MS).catch(() => false) : false;
  const scope = live ? form : null;
  for (const page2 of context.pages()) {
    try {
      const controls = await withDeadline2(page2.evaluate(readBlockingControls, { max: MAX_LISTED9, form: scope }), DIAGNOSTIC_DEADLINE_MS);
      for (const c of controls) {
        if (!BLOCK_REASONS.includes(c.reason)) continue;
        const kind = KINDS.includes(c.kind) ? c.kind : "control";
        const name = visibleName(String(c.name));
        listed.push(`${kind}${name ? ` "${name}"` : ""} (${c.reason})`);
      }
    } catch {
    }
    if (listed.length >= MAX_LISTED9) break;
  }
  return listed.slice(0, MAX_LISTED9);
}

// packages/recorder/src/payment.ts
var SHOPIFY_CARD_HOST = "checkout.pci.shopifyinc.com";
var documentPath = (name) => new RegExp(`/${name}-(ltr|rtl)\\.html$`);
var shopifyFields = [
  { kind: "number", frame: 'iframe[title*="Card number" i]', input: 'input[autocomplete="cc-number"], input[name="number"]', path: documentPath("number") },
  { kind: "expiry", frame: 'iframe[title*="Expiration" i]', input: 'input[autocomplete="cc-exp"], input[name="expiry"]', path: documentPath("expiry") },
  { kind: "cvc", frame: 'iframe[title*="Security code" i]', input: 'input[autocomplete="cc-csc"], input[name="verification_value"]', path: documentPath("verification_value") },
  { kind: "name", frame: 'iframe[title*="Name on card" i]', input: 'input[autocomplete="cc-name"], input[name="name"]', path: documentPath("name") }
];
var fixturePath = (legacy, shopify) => new RegExp(`^/card-frame(-${legacy}|-extra-input)?$|/${shopify}-(ltr|rtl)\\.html$`);
var RUNTIME = {
  "shopify-bogus": { marker: "text=Bogus Gateway", cardHost: SHOPIFY_CARD_HOST, fields: shopifyFields },
  "shopify-test": { marker: "text=/test mode/i", cardHost: SHOPIFY_CARD_HOST, fields: shopifyFields },
  fixture: {
    marker: "#pw-test-mode",
    cardHost: "127.0.0.1",
    fields: [
      { kind: "number", frame: "#card-frame, #card-frame-number", input: 'input[autocomplete="cc-number"], input[name="number"]', path: fixturePath("number", "number") },
      { kind: "expiry", frame: "#card-frame, #card-frame-exp", input: 'input[autocomplete="cc-exp"], input[name="expiry"]', path: fixturePath("exp", "expiry") },
      { kind: "cvc", frame: "#card-frame, #card-frame-csc", input: 'input[autocomplete="cc-csc"], input[name="verification_value"]', path: fixturePath("csc", "verification_value") }
    ]
  }
};
var MARKER_TIMEOUT_MS = 5e3;
function normalizeHost(host) {
  return host.trim().toLowerCase().replace(/^\[|\]$/g, "");
}
function providerBlockedOnSite(providerId, siteHost) {
  const provider = findPaymentProvider(providerId);
  if (!provider) return `unknown payment provider ${providerId}`;
  if (provider.loopbackOnly && !isLoopbackHost(normalizeHost(siteHost))) {
    return `the ${provider.id} test payment provider is only for loopback sites`;
  }
  return void 0;
}
function hostOf4(url) {
  try {
    return normalizeHost(new URL(url).hostname);
  } catch {
    return "";
  }
}
function pathOf2(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}
var FILL_TRY_MS = 500;
var UNREADABLE_FRAME = "the card frame could not be read";
var DEADLINE_GRACE_MS = 500;
var Unresponsive = class extends Error {
};
function withinDeadline(work, deadline) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Unresponsive()), Math.max(1, deadline + DEADLINE_GRACE_MS - Date.now()));
  });
  work.catch(() => void 0);
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
async function cardFrameServed(page2, field, cardHost, deadline) {
  let reason = "not found";
  for (; ; ) {
    try {
      let hidden = false;
      let elsewhere = false;
      let otherPath;
      for (const element of await withinDeadline(page2.locator(field.frame).elementHandles(), deadline)) {
        const frame = await withinDeadline(element.contentFrame(), deadline);
        if (!frame) continue;
        if (hostOf4(frame.url()) !== cardHost) {
          elsewhere = true;
        } else if (!field.path.test(pathOf2(frame.url()))) {
          otherPath = pathOf2(frame.url());
        } else if (await withinDeadline(element.isVisible(), deadline)) {
          return { element, frame };
        } else {
          hidden = true;
        }
      }
      reason = hidden ? "not visible" : otherPath !== void 0 ? `served from another path: ${otherPath}` : elsewhere ? "served from another host" : "not found";
    } catch (error) {
      if (error instanceof Unresponsive) throw error;
      return reason;
    }
    if (Date.now() >= deadline) return reason;
    await new Promise((resolve5) => setTimeout(resolve5, 100));
  }
}
async function markerInCardContainer(frames, marker, deadline) {
  try {
    const container = await withinDeadline(
      frames[0].evaluateHandle((first, all) => {
        let node = first.parentElement;
        while (node && !all.every((f) => node.contains(f))) node = node.parentElement;
        return node;
      }, frames),
      deadline
    );
    const element = container.asElement();
    if (!element) return false;
    await element.waitForSelector(marker, { state: "visible", timeout: Math.max(1, deadline + DEADLINE_GRACE_MS - Date.now()) });
    return true;
  } catch (error) {
    if (error instanceof Unresponsive) throw error;
    return false;
  }
}
function valueOf3(kind, provider, card, identity) {
  if (kind === "number") return card;
  if (kind === "expiry") return provider.expiry;
  if (kind === "cvc") return provider.cvc;
  return `${identity.firstName} ${identity.lastName}`;
}
async function runPayment(page2, recorder, value, identity, testPayment, record, timeout, siteHost) {
  const provider = findPaymentProvider(value.provider);
  const runtime = RUNTIME[value.provider];
  const card = provider ? canonicalCard(provider, value.card) : void 0;
  if (!provider || !runtime || card === void 0) throw new Error("payment step is not a documented test payment");
  if (!testPayment) throw new Error("test payments are not allowed in this run");
  const blocked = providerBlockedOnSite(provider.id, siteHost);
  if (blocked) throw new Error(blocked);
  const allowed = normalizeHost(testPayment.host);
  if (hostOf4(page2.url()) !== allowed || normalizeHost(siteHost) !== allowed) {
    throw new Error("test mode not detected (the page is not on the allowed test payment host)");
  }
  const declared = testPayment.declaredProviders?.includes(provider.id) === true;
  const wait = Math.min(timeout, MARKER_TIMEOUT_MS);
  const stepDeadline = Date.now() + timeout;
  const deadline = Date.now() + wait;
  const found = [];
  for (const field of runtime.fields) {
    const result = await cardFrameServed(page2, field, runtime.cardHost, deadline).catch((error) => {
      throw error instanceof Unresponsive ? new Error(`card field ${field.kind} could not be filled: ${UNREADABLE_FRAME}`) : error;
    });
    if (typeof result === "string") throw new Error(`card frame not found (${field.kind}): ${result}`);
    found.push(result);
  }
  if (!declared) {
    const marked = await markerInCardContainer(found.map((f) => f.element), runtime.marker, deadline).catch((error) => {
      throw error instanceof Unresponsive ? new Error(`test mode could not be checked: ${UNREADABLE_FRAME}`) : error;
    });
    if (!marked) throw new Error("test mode not detected");
  }
  recorder.holdRedaction();
  const typed = typedValues(provider, card, identity);
  for (const [index, field] of runtime.fields.entries()) {
    try {
      await fillVerified(found[index].element, field, runtime.cardHost, valueOf3(field.kind, provider, card, identity), stepDeadline, typed);
    } catch (error) {
      throw new Error(`card field ${field.kind} could not be filled: ${reasonOf(error, typed)}`);
    }
    if (index === 0) record.payment = { provider: provider.id, mode: "test", testMode: declared ? "declared" : "marker" };
  }
}
var GONE_FRAME = "the card frame is gone or not served from the card host";
async function frameStillServed(element, cardHost, field) {
  const frame = await element.contentFrame();
  if (!frame || hostOf4(frame.url()) !== cardHost || !field.path.test(pathOf2(frame.url()))) {
    throw new OwnReason(GONE_FRAME);
  }
  return frame;
}
async function fillVerified(element, field, cardHost, value, deadline, typed) {
  const tryMs = () => Math.max(1, Math.min(FILL_TRY_MS, deadline - Date.now()));
  const readable = (work) => withinDeadline(work, deadline).catch((error) => {
    throw error instanceof Unresponsive ? new OwnReason(UNREADABLE_FRAME) : error;
  });
  for (; ; ) {
    const frame = await readable(frameStillServed(element, cardHost, field));
    const checkedUrl = frame.url();
    const inputs = frame.locator(field.input).filter({ visible: true });
    const count2 = await readable(inputs.count());
    if (count2 === 1) {
      let handle;
      try {
        handle = await inputs.elementHandle({ timeout: tryMs() });
        if ((await readable(frameStillServed(element, cardHost, field))).url() !== checkedUrl) throw new OwnReason(GONE_FRAME);
        await handle.fill(value, { timeout: tryMs() });
        return;
      } catch (error) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        if (error instanceof OwnReason) throw error;
        if (timedOut && Date.now() < deadline) continue;
        try {
          const moved = (await withinDeadline(frameStillServed(element, cardHost, field), deadline)).url() !== checkedUrl;
          const attached = handle ? await withinDeadline(handle.evaluate((e) => e.isConnected), deadline).catch((e) => {
            if (e instanceof Unresponsive) throw e;
            return false;
          }) : true;
          if (moved || !attached) throw new OwnReason(GONE_FRAME);
        } catch (check) {
          if (check instanceof Unresponsive) throw error;
          throw check;
        }
        throw error;
      }
    }
    if (Date.now() >= deadline) {
      const unreadable2 = new OwnReason(`${count2} visible inputs match in ${pathOf2(checkedUrl)}: inputs not readable`);
      const settle = async () => {
        const current = await frameStillServed(element, cardHost, field).catch(() => void 0);
        if (!current || current.url() !== checkedUrl) throw new OwnReason(GONE_FRAME);
        const reason = await countReason(current, pathOf2(checkedUrl), count2, typed);
        if ((await frameStillServed(element, cardHost, field)).url() !== checkedUrl) throw new OwnReason(GONE_FRAME);
        throw new OwnReason(reason);
      };
      throw await withinDeadline(settle(), deadline).catch((error) => error instanceof Unresponsive ? unreadable2 : error);
    }
    await new Promise((resolve5) => setTimeout(resolve5, 100));
  }
}
async function countReason(frame, path, count2, typed) {
  const attribute = (v) => scrub((v ?? "").replace(/\s+/g, " "), typed).slice(0, 40);
  let inputs = " none visible";
  try {
    const seen = await frame.locator("input").filter({ visible: true }).evaluateAll((all) => all.map((e) => ({ name: e.getAttribute("name"), autocomplete: e.getAttribute("autocomplete"), type: e.getAttribute("type") })));
    if (seen.length > 0) inputs = seen.map((i) => ` [name=${attribute(i.name)} autocomplete=${attribute(i.autocomplete)} type=${attribute(i.type)}]`).join("");
  } catch {
    inputs = " inputs not readable";
  }
  return `${count2} visible inputs match in ${path}:${inputs}`;
}
function typedValues(provider, card, identity) {
  const values = [card, provider.expiry, provider.cvc, identity.firstName, identity.lastName, `${identity.firstName} ${identity.lastName}`];
  return values.filter((v) => v.length > 0).sort((a, b) => b.length - a.length);
}
var OwnReason = class extends Error {
};
function reasonOf(error, typed) {
  if (error instanceof OwnReason) return error.message;
  return scrub((error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "", typed) || "unknown error";
}
function scrub(text2, typed) {
  const pattern = (value) => {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(value.length < 4 ? `(?<!\\d)${escaped}(?!\\d)` : escaped, "g");
  };
  return typed.reduce((out, value) => out.replace(pattern(value), "[value]"), text2).trim();
}

// packages/recorder/src/steps.ts
var bannerConsentHandler = async (answer, { recorder, page: page2, timeoutMs }) => {
  const result = await recorder.consent.answer(page2, answer === "withdraw" ? "reject" : answer, timeoutMs ?? 1e4);
  if (result.result === "banner not shown") {
    throw new Error(answer === "withdraw" ? "banner not shown (withdraw needs the banner reopened first)" : "banner not shown");
  }
  if (result.result === "failed") throw new Error(result.note ? `consent ${answer} failed: ${result.note}` : `consent ${answer} failed`);
  recorder.recordBanner(result);
};
var CART_WRITE_PATH = /\/cart\/(?:add|change|update)(?:\.js)?(?:\/|$)|\/cart\/?$/i;
var CART_ADD_PATH = /\/cart\/add(?:\.js)?(?:\/|$)/i;
var CART_AJAX = /(?:^|[?&])wc-ajax=add_to_cart(?:&|$)/;
var CART_MUTATION = /cart(?:Create|LinesAdd)/;
var CART_EVENT = /^(?:add_to_cart|addToCart)$/i;
function isCartRequest(r) {
  const url = new URL(r.url);
  return CART_AJAX.test(url.search) || (r.method === "GET" ? CART_ADD_PATH.test(url.pathname) : CART_WRITE_PATH.test(url.pathname) || CART_MUTATION.test(r.postData ?? ""));
}
function cartRequestTest(pattern) {
  const custom = pattern === void 0 ? void 0 : new RegExp(pattern);
  return (r) => isCartRequest(r) || custom?.test(r.url) === true;
}
function createCartCheck(pattern) {
  const isCart = cartRequestTest(pattern);
  return ({ requests, responses, dataLayerEvents }) => {
    const accepted = (r) => {
      const statuses = responses.filter((x) => x.requestId === r.id).map((x) => x.status);
      return statuses.some((status) => status >= 200 && status < 400);
    };
    return dataLayerEvents.some((e) => e.event !== null && CART_EVENT.test(e.event)) || requests.some((r) => isCart(r) && accepted(r));
  };
}
var defaultCartCheck = createCartCheck();
var HitWaitTimeout = class extends Error {
};
var StepError = class extends Error {
  constructor(label, message, hitWaitTimeout = false) {
    super(`step "${label}": ${message}`);
    this.label = label;
    this.hitWaitTimeout = hitWaitTimeout;
    this.name = "StepError";
  }
  label;
  hitWaitTimeout;
  /** Set by `recordScenario`: the run written up to the failure. */
  run;
};
var GtmOverrideFailure = class extends Error {
  constructor(message, run) {
    super(message);
    this.run = run;
    this.name = "GtmOverrideFailure";
  }
  run;
};
var ServerContainerFailure = class extends Error {
  constructor(message, run) {
    super(message);
    this.run = run;
    this.name = "ServerContainerFailure";
  }
  run;
};
var DEFAULT_OPTIONAL_TIMEOUT_MS = 2e3;
var HANDOFF_REMINDER = "Use test accounts and test cards only. Never enter real personal or payment details.";
function hasHandoff(scenario) {
  return scenario.steps.some((s) => s.kind === "handoff");
}
function hasMutation(scenario) {
  return scenario.steps.some((s) => s.kind === "mutatePushes");
}
function hasPayment(scenario) {
  return scenario.steps.some((s) => s.kind === "payment");
}
function fillValue(value, identity) {
  return IDENTITY_FIELDS.includes(value) ? identity[value] : value;
}
function resolveSitePath(path, site, vars) {
  const base2 = new URL(site);
  const filled = fillVars(path, vars);
  const url = new URL(filled, base2);
  if (url.origin !== base2.origin) throw new Error(`"${path}" leaves the site ${base2.origin}`);
  return url.href;
}
var stderrPrint = (text2) => {
  process.stderr.write(`${text2}
`);
};
async function stdinResolver(_message, signal, streams = { input: process.stdin, output: process.stderr }) {
  const rl = createInterface(streams);
  try {
    await rl.question("Press Enter when done. ", { signal });
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    rl.close();
  }
}
async function activePage(recorder) {
  const pages = recorder.context.pages();
  return pages[pages.length - 1] ?? recorder.context.newPage();
}
async function inspectField(page2, selector, timeout) {
  const field = page2.locator(selector).first();
  const inspected = await field.evaluate(
    (el) => {
      const describe = (e) => ({
        autocomplete: e.getAttribute("autocomplete"),
        name: e.getAttribute("name"),
        id: e.getAttribute("id"),
        type: e.getAttribute("type")
      });
      const isControl = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
      const labelled = el instanceof HTMLLabelElement ? el : isControl || el.isContentEditable ? null : el.closest("label");
      const control = labelled?.control ?? null;
      return {
        tag: (control ?? el).tagName.toLowerCase(),
        host: el.ownerDocument.location.hostname,
        fields: control ? [describe(el), describe(control)] : [describe(el)]
      };
    },
    void 0,
    { timeout }
  );
  const sensitive = inspected.fields.some(isSensitiveField);
  if (sensitive && !isGuardExemptHost(inspected.host)) {
    throw new Error(`${selector} is a card or password field. ${HANDOFF_REQUIRED}`);
  }
  return { field, tag: inspected.tag, sensitive };
}
async function isPresent(page2, selector, timeout) {
  try {
    await page2.locator(selector).first().waitFor({ state: "visible", timeout });
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") return false;
    throw error;
  }
}
async function fillField(page2, selector, value, timeout) {
  const { field, tag, sensitive } = await inspectField(page2, selector, timeout);
  if (tag === "select") await field.selectOption(value, { timeout });
  else await field.fill(value, { timeout });
  return sensitive;
}
async function selectOption(page2, selector, wanted, timeout) {
  const { field, tag, sensitive } = await inspectField(page2, selector, timeout);
  if (tag !== "select") throw new Error(`${selector} is not a select`);
  const options = await field.evaluate(
    (el) => {
      const select = el instanceof HTMLSelectElement ? el : el.closest("label")?.control;
      if (!(select instanceof HTMLSelectElement)) return null;
      return [...select.options].map((o) => ({ value: o.value, label: o.label.trim() }));
    },
    void 0,
    { timeout }
  );
  if (!options) throw new Error(`${selector} is not a select`);
  const byValue = options.findIndex((o) => o.value === wanted);
  const chosen = byValue >= 0 ? byValue : options.findIndex((o) => o.label === wanted.trim());
  if (chosen < 0) throw new Error(`${selector} has no option with value or label "${wanted}"`);
  await field.selectOption({ index: chosen }, { timeout });
  const now = await field.evaluate((el) => {
    const select = el instanceof HTMLSelectElement ? el : el.closest("label").control;
    return { index: select.selectedIndex, label: select.selectedOptions[0]?.label.trim() ?? "" };
  }, void 0, { timeout });
  if (now.index !== chosen) throw new Error(`value not applied (still: ${now.label})`);
  return { sensitive, ...options[chosen] };
}
async function withControlList(page2, recorder, locator, action, buttonsFirst = false) {
  try {
    return await action();
  } catch (error) {
    const handoff = recorder.handoff?.state().waiting === true;
    if (error instanceof Error && error.name === "TimeoutError" && !handoff) {
      throw new Error(await timeoutMessage(page2, error.message.split("\n")[0], typeof locator === "object" && "role" in locator ? locator : void 0, buttonsFirst));
    }
    throw error;
  }
}
function remaining(deadline) {
  return Math.max(1, deadline - Date.now());
}
async function locate(page2, recorder, locator, record, timeout) {
  return withControlList(page2, recorder, locator, async () => {
    const resolved = await resolveLocator(page2, locator, timeout);
    if (resolved.index !== void 0) record.locator = resolved.index;
    return resolved.locator;
  });
}
function hostedFrames(page2) {
  return page2.frames().filter((frame) => !isGuardExemptHost(new URL(frame.url() || "about:blank", "http://invalid.invalid").hostname));
}
async function rememberFieldValues(frame) {
  await frame.evaluate(() => {
    const initial = /* @__PURE__ */ new WeakMap();
    for (const e of document.querySelectorAll("input, textarea")) initial.set(e, e.value);
    window.__tagreeveInitial = initial;
  }).catch(() => void 0);
}
async function changedSensitiveFields(frame) {
  const fields2 = await frame.evaluate(() => {
    const initial = window.__tagreeveInitial;
    delete window.__tagreeveInitial;
    return [...document.querySelectorAll("input, textarea")].map((e, index) => ({
      autocomplete: e.getAttribute("autocomplete"),
      name: e.getAttribute("name"),
      id: e.getAttribute("id"),
      type: e.getAttribute("type"),
      index,
      value: e.value,
      initial: initial ? initial.get(e) ?? "" : e.defaultValue
    }));
  }).catch(() => []);
  return fields2.filter((field) => isSensitiveField(field) && field.value !== "" && field.value !== field.initial);
}
async function evaluateGuarded(page2, script) {
  const hosted = hostedFrames(page2);
  const trapped = [];
  for (const frame of hosted) {
    if (await frame.evaluate(SENSITIVE_WRITE_TRAP).then(() => true, () => false)) trapped.push(frame);
    await rememberFieldValues(frame);
  }
  let scriptError;
  try {
    await page2.evaluate(script);
  } catch (error) {
    scriptError = error;
  }
  let blocked = false;
  for (const frame of trapped) {
    const hit = await frame.evaluate(() => {
      const trap = window.__tagreeveTrap;
      trap.release();
      return trap.state.blocked;
    }).catch(() => false);
    blocked ||= hit;
  }
  const changed = [];
  for (const frame of hostedFrames(page2)) {
    for (const { index } of await changedSensitiveFields(frame)) changed.push({ frame, index });
  }
  for (const { frame, index } of changed) {
    await frame.evaluate((i) => document.querySelectorAll("input, textarea")[i].value = "", index).catch(() => void 0);
  }
  if (blocked || changed.length > 0) throw new Error(`the script set a card or password field. ${HANDOFF_REQUIRED}`);
  if (scriptError) throw scriptError;
}
var clickedForms = /* @__PURE__ */ new WeakMap();
var REMEMBER_FORM_MS = 1e3;
async function rememberClickedForm(recorder, target) {
  clickedForms.get(recorder)?.dispose().catch(() => void 0);
  clickedForms.delete(recorder);
  let timer;
  let expired = false;
  try {
    const work = target.evaluateHandle(
      (el) => {
        const control = el.closest("button, input[type=submit], input[type=image]");
        const submits = control instanceof HTMLButtonElement && control.type === "submit" || control instanceof HTMLInputElement && (control.type === "submit" || control.type === "image");
        return submits ? control.form : null;
      },
      void 0,
      { timeout: REMEMBER_FORM_MS }
    );
    work.then(
      (late) => {
        if (expired) late.dispose().catch(() => void 0);
      },
      () => void 0
    );
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("form lookup timed out")), REMEMBER_FORM_MS + 500);
    });
    const handle = await Promise.race([work, limit]);
    if (handle.asElement() !== null) clickedForms.set(recorder, handle);
    else await handle.dispose();
  } catch {
    expired = true;
  } finally {
    clearTimeout(timer);
  }
}
function hitWaitMatches(wait, hit, url) {
  if (!wait.vendor.includes(hit.vendor)) return false;
  if (wait.event && (hit.event === null || !wait.event.includes(hit.event))) return false;
  if (!wait.host) return true;
  try {
    const { host, hostname: hostname2 } = new URL(url);
    return [host, hostname2, hostname2.replace(/^\[|\]$/g, "")].some((form) => wait.host.includes(form));
  } catch {
    return false;
  }
}
function describeHitWait(wait) {
  return [wait.vendor, wait.event, wait.host].filter((l) => l !== void 0).map((l) => l.join("|")).join(" ");
}
async function waitForHit(recorder, wait, since, timeout) {
  const deadline = Date.now() + timeout;
  for (; ; ) {
    const match = recorder.browserHitsSince(since).find(({ hit, url }) => hitWaitMatches(wait, hit, url));
    if (match) {
      const until = match.hit.t + recorder.graceWindowMs + 1;
      let remaining2 = until - nodeNow();
      while (remaining2 > 0) {
        await recorder.wait(remaining2);
        remaining2 = until - nodeNow();
      }
      return;
    }
    if (Date.now() >= deadline) throw new HitWaitTimeout(`no hit ${describeHitWait(wait)} within ${formatDuration(timeout)}`);
    await recorder.wait(100);
  }
}
async function waitForUrl(recorder, url, timeout) {
  const condition = { url };
  const deadline = Date.now() + timeout;
  while (!await conditionHolds(recorder.context, condition)) {
    if (Date.now() >= deadline) {
      const message = `page did not reach ${describeCondition(condition)} within ${formatDuration(timeout)}`;
      const blocking = await blockingControls(recorder.context, clickedForms.get(recorder) ?? null);
      throw new Error(blocking.length === 0 ? message : `${message}. Blocking controls: ${blocking.join(", ")}.`);
    }
    await recorder.wait(100);
  }
}
function cartAnswerNote(activity, isCart) {
  const cart = new Set(activity.requests.filter((r) => r.outcome !== "failed" && isCart(r)).map((r) => r.id));
  const answers = activity.responses.filter((x) => cart.has(x.requestId) && x.status >= 400);
  const last = answers.at(-1);
  if (last === void 0) return "";
  const request = activity.requests.find((r) => r.id === last.requestId);
  if (request === void 0) return "";
  const path = new URL(request.url).pathname.split("/").map((segment) => isValueSegment(segment) ? OTHER_NAME : segment).join("/");
  return `: the store answered ${last.status}${last.status === 429 ? " (rate limited)" : ""} to ${path}`;
}
async function waitForCart(recorder, record, scenario, options) {
  const check = options.cartCheck ?? createCartCheck(scenario.options.cartRequest);
  const deadline = Date.now() + (options.cartTimeoutMs ?? 5e3);
  while (!check(recorder.stepActivity(record))) {
    if (Date.now() >= deadline) {
      const note = options.cartCheck ? "" : cartAnswerNote(recorder.stepActivity(record), cartRequestTest(scenario.options.cartRequest));
      throw new Error(`click did not add to cart${note}`);
    }
    await recorder.wait(100);
  }
}
async function runStep(step, recorder, scenario, identity, options, record, since) {
  const timeout = options.actionTimeoutMs ?? 3e4;
  const page2 = await activePage(recorder);
  switch (step.kind) {
    case "visit":
      await page2.goto(resolveSitePath(step.value, recorder.site, scenario.vars), { waitUntil: "load", timeout });
      return;
    case "click": {
      const deadline = Date.now() + timeout;
      const target = await locate(page2, recorder, step.value, record, timeout);
      await rememberClickedForm(recorder, target);
      await withControlList(page2, recorder, step.value, () => target.click({ timeout: remaining(deadline) }));
      return;
    }
    case "addToCart":
      await withControlList(page2, recorder, step.value, () => page2.locator(step.value).first().click({ timeout }), true);
      await waitForCart(recorder, record, scenario, options);
      return;
    case "fill":
      for (const [selector, value] of Object.entries(step.value)) {
        if (step.optional?.includes(selector) && !await isPresent(page2, selector, scenario.options.optionalTimeout ?? DEFAULT_OPTIONAL_TIMEOUT_MS)) {
          record.skippedFields = [...record.skippedFields ?? [], selector];
          continue;
        }
        const typed = fillValue(value, identity);
        const sensitive = await fillField(page2, selector, typed, timeout);
        if (sensitive || SECRET_FIELD.test(selector) || typed !== value) continue;
        identity.extra = [.../* @__PURE__ */ new Set([...identity.extra ?? [], typed])];
        recorder.setIdentity(identity);
      }
      return;
    case "select":
      for (const [selector, wanted] of Object.entries(step.value)) {
        const chosen = await selectOption(page2, selector, wanted, timeout);
        if (chosen.sensitive || SECRET_FIELD.test(selector)) continue;
        identity.extra = [...new Set([...identity.extra ?? [], chosen.value, chosen.label].filter((v) => v !== ""))];
        recorder.setIdentity(identity);
      }
      return;
    case "wait":
      if (typeof step.value === "number") await recorder.wait(step.value);
      else if ("hit" in step.value) await waitForHit(recorder, step.value.hit, since, step.value.timeout ?? timeout);
      else if ("url" in step.value) await waitForUrl(recorder, step.value.url, step.value.timeout ?? timeout);
      else {
        const deadline = Date.now() + timeout;
        const target = await locate(page2, recorder, step.value.selector, record, timeout);
        await withControlList(page2, recorder, step.value.selector, () => target.waitFor({ state: "attached", timeout: remaining(deadline) }));
      }
      return;
    case "evaluate":
      await evaluateGuarded(page2, step.value);
      return;
    case "mutatePushes":
      await recorder.addPushMutation(compilePushMutation(step.value));
      return;
    case "checkpoint":
      await recorder.checkpoint(step.value, record);
      return;
    case "consent":
      await (options.consent ?? bannerConsentHandler)(step.value, { recorder, page: page2, timeoutMs: scenario.options.consentTimeout });
      return;
    case "payment":
      await runPayment(page2, recorder, step.value, identity, options.testPayment, record, timeout, new URL(recorder.site).hostname);
      return;
    case "handoff": {
      const print = options.print ?? stderrPrint;
      print(`
Handoff: ${step.value}
${HANDOFF_REMINDER}
Recording continues until you are done.`);
      recorder.setHandoff(true);
      const watching = new AbortController();
      let end;
      try {
        end = await waitForHandoff({
          text: step.value,
          gate: recorder.handoff,
          resolver: options.handoffResolver ?? stdinResolver,
          print,
          wake: () => wakeOverlay(recorder),
          ...step.until ? { until: watchCondition(recorder.context, step.until, watching.signal), settleMs: step.settle ?? 5e3 } : {},
          ...step.timeout === void 0 ? {} : { timeoutMs: step.timeout }
        });
      } finally {
        watching.abort();
        recorder.setHandoff(false);
      }
      record.handoffEnd = end;
      if (end === "timeout") {
        const limit = formatDuration(step.timeout);
        throw new Error(step.until ? `handoff did not reach ${describeCondition(step.until)} within ${limit}` : `handoff timed out after ${limit}`);
      }
      if (end === "until" && step.until) print(`Handoff ended: reached ${describeCondition(step.until)}`);
      return;
    }
  }
}
async function wakeOverlay(recorder) {
  await Promise.all(
    recorder.context.pages().map(async (p) => {
      try {
        await p.evaluate((name) => window.dispatchEvent(new Event(name)), HANDOFF_WAKE_EVENT);
      } catch {
      }
    })
  );
}
function scenarioIdentity(scenario, seed) {
  const declared = scenario.identity.country;
  const country = declared && /^[a-z]{2}$/i.test(declared) ? declared.toUpperCase() : declared;
  return { ...createIdentity(seed, { country }), ...scenario.identity, ...country && { country } };
}
async function playScenario(recorder, scenario, options = {}) {
  const identity = scenarioIdentity(scenario, options.seed ?? scenario.options.seed ?? Math.floor(Math.random() * 2 ** 31));
  recorder.setIdentity(identity);
  if (!hasCountryFormat(identity.country)) {
    options.warn?.(`identity.country ${identity.country} has no local format; name, address, zip and phone are US-shaped`);
  }
  const steps = [{ kind: "visit", value: scenario.start, label: "start", line: 0 }, ...scenario.steps];
  let previousStart = 0;
  for (const [index, step] of steps.entries()) {
    const record = recorder.beginStep(step.label, index);
    const since = previousStart;
    previousStart = record.startedAt;
    try {
      await runStep(step, recorder, scenario, identity, options, record, since);
      if (step.kind !== "checkpoint") await recorder.checkpoint(step.label, record);
    } catch (error) {
      const navigation = recorder.takeReadOnlyFailure();
      const blocked2 = recorder.takeReadOnlyBlock?.();
      const own = error instanceof Error ? error.message.split("\n")[0] : String(error);
      const message = navigation ?? `${own}${blocked2 ? ` (${blocked2} in this step)` : ""}`;
      recorder.endStep(record, message);
      throw new StepError(step.label, message, navigation === void 0 && error instanceof HitWaitTimeout);
    }
    const blocked = recorder.takeReadOnlyFailure();
    recorder.takeReadOnlyBlock?.();
    if (blocked !== void 0) {
      recorder.endStep(record, blocked);
      throw new StepError(step.label, blocked);
    }
    recorder.endStep(record);
  }
  return identity;
}
function warnNoMutation(result, warn) {
  if (result?.records?.run?.mutatedPushes === 0) warn?.("mutatePushes changed no push, so the pushes in this run are the page's own.");
}
async function recordScenario(options) {
  const { parsed, launch = launchRecorder, ...rest } = options;
  const recorder = await launch({ ...rest, headed: rest.headed || hasHandoff(parsed), handoffOverlay: hasHandoff(parsed), ...hasMutation(parsed) ? { mutatePushes: true } : {} });
  if (recorder.containerFailure) {
    const { message } = recorder.containerFailure;
    throw new ServerContainerFailure(message, await recorder.close());
  }
  try {
    await playScenario(recorder, parsed, rest);
  } catch (error) {
    const result2 = await recorder.close().catch(() => void 0);
    warnNoMutation(result2, rest.warn);
    if (error instanceof StepError) {
      if (result2) error.run = result2;
      if (rest.gtmOverride) {
        const scrubber = new Scrubber(rest.gtmOverride.gtmAuth);
        error.message = scrubber.text(error.message);
        if (error.stack) error.stack = scrubber.text(error.stack);
      }
    }
    throw error;
  }
  const result = await recorder.close();
  warnNoMutation(result, rest.warn);
  if (result.gtmOverrideFailure) throw new GtmOverrideFailure(result.gtmOverrideFailure, result);
  const lost = recorder.containerFailure;
  if (lost) throw new ServerContainerFailure(lost.message, result);
  return result;
}

// packages/recorder/src/gtm-templates/tpl.ts
import { readFileSync as readFileSync4 } from "node:fs";
var PACKAGE_TEMPLATE_FILE = "tagreeve-tag-reporter.tpl";
var PACKAGE_SERVER_TEMPLATE_FILE = "tagreeve-server-tag-reporter.tpl";
function readFirstPlace(packaged, source, missing) {
  const places = [new URL(`./templates/${packaged}`, import.meta.url), new URL(`./${source}`, import.meta.url)];
  for (const place of places) {
    try {
      return readFileSync4(place, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  throw new Error(missing);
}
function readWebTagReporterTemplate() {
  return readFirstPlace(PACKAGE_TEMPLATE_FILE, "web-tag-reporter.tpl", "The web tag reporter template is missing from this install.");
}
function readServerTagReporterTemplate() {
  return readFirstPlace(
    PACKAGE_SERVER_TEMPLATE_FILE,
    "server-tag-reporter.tpl",
    "The server tag reporter template is missing from this install."
  );
}

// packages/cli/src/args.ts
import { parseArgs } from "node:util";

// packages/cli/src/out-dir.ts
import { readdir as readdir2 } from "node:fs/promises";
import { join as join6 } from "node:path";

// packages/cli/src/defaults.ts
import { readdir, stat } from "node:fs/promises";
var DEFAULT_CONFIG = "tagreeve/config.yml";
var DEFAULT_RUNS = "tagreeve/runs";
var DEFAULT_SCENARIOS = "tagreeve/scenarios";
var DEFAULT_TRACKER_LIST = "tagreeve/trackers.json";
var DEFAULT_AUTOCONSENT_DIR = "tagreeve/autoconsent";
var DEFAULT_STORES = "tagreeve/stores.json";
var DEFAULT_BASELINES = "tagreeve/baselines";
var SETTING_TEXT = {
  config: "project config",
  scenarios: "scenario folder",
  trackerList: "tracker list",
  autoconsentRules: "autoconsent rules",
  stores: "stores",
  baseline: "baseline"
};
function isAbsent(error) {
  const code = error.code;
  return code === "ENOENT" || code === "ENOTDIR";
}
function unreadable(path, error) {
  const code = error.code;
  return new Error(`Cannot read ${path}${typeof code === "string" ? ` (${code})` : ""}. Fix its permissions or remove it.`);
}
async function isKind(path, kind) {
  try {
    const info = await stat(path);
    return kind === "file" ? info.isFile() : info.isDirectory();
  } catch (error) {
    if (isAbsent(error)) return false;
    throw unreadable(path, error);
  }
}
async function defaultScenarioDir(used) {
  if (!await isKind(DEFAULT_SCENARIOS, "directory")) return void 0;
  used.push({ setting: "scenarios", path: DEFAULT_SCENARIOS });
  return DEFAULT_SCENARIOS;
}
async function resolveTrackerList(flag2, used) {
  if (flag2 !== void 0) return flag2;
  if (!await isKind(DEFAULT_TRACKER_LIST, "file")) return void 0;
  used.push({ setting: "trackerList", path: DEFAULT_TRACKER_LIST });
  return DEFAULT_TRACKER_LIST;
}
async function resolveAutoconsentRules(flags2, used) {
  if (flags2?.length) return flags2;
  let names;
  try {
    names = (await readdir(DEFAULT_AUTOCONSENT_DIR)).filter((name) => name.endsWith(".json")).sort();
  } catch (error) {
    if (isAbsent(error)) return [];
    throw unreadable(DEFAULT_AUTOCONSENT_DIR, error);
  }
  const paths = [];
  for (const name of names) {
    const path = `${DEFAULT_AUTOCONSENT_DIR}/${name}`;
    if (await isKind(path, "file")) paths.push(path);
  }
  for (const path of paths) used.push({ setting: "autoconsentRules", path });
  return paths;
}
async function defaultStores(used) {
  if (!await isKind(DEFAULT_STORES, "file")) return void 0;
  used.push({ setting: "stores", path: DEFAULT_STORES });
  return DEFAULT_STORES;
}
function formatDefaultsLine(defaults) {
  if (!defaults?.length) return void 0;
  const ordered = [...defaults.filter((d) => d.setting === "config"), ...defaults.filter((d) => d.setting !== "config")];
  return `Defaults: ${ordered.map((d) => `${d.path} (${SETTING_TEXT[d.setting]})`).join(", ")}`;
}

// packages/cli/src/out-dir.ts
function resolveOutDir({ out, now, label, base: base2 = DEFAULT_RUNS }) {
  if (out !== void 0) return out;
  const pad = (n) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return join6(base2, label === void 0 ? date : `${date}-${label}`);
}
var LABEL_PATTERN = /^[a-z0-9-]{1,40}$/;
function oldRunsNoticeText(folder) {
  return `Note: records now go to ${folder}/. ./runs/ holds older records; pass --out runs to keep using it.
`;
}
async function oldRunsNotice(cwd, folder) {
  let names;
  try {
    names = await readdir2(join6(cwd, "runs"));
  } catch {
    return void 0;
  }
  return names.some((n) => /^run_.*\.jsonl$/.test(n) || n.startsWith("suite_")) ? oldRunsNoticeText(folder) : void 0;
}
async function resolveRunFolder(input, cwd = process.cwd()) {
  const folder = resolveOutDir(input);
  const isDefault = input.out === void 0 && input.base === void 0;
  const notice = isDefault ? await oldRunsNotice(cwd, folder) : void 0;
  return { folder, isDefault, ...notice && { notice } };
}

// packages/cli/src/args.ts
var UsageError = class extends Error {
  command;
  constructor(message, command) {
    super(message);
    this.name = "UsageError";
    this.command = command;
  }
};
var COMMANDS = ["run", "suite", "diff", "baseline", "report", "init", "template", "install-browser", "server-container"];
function usageHint(command) {
  return `Run tagreeve ${command ? `${command} ` : ""}--help for the options.`;
}
var PUBLISHED_VARIANT = "published";
var VARIANT_NAME = /^[a-z0-9][a-z0-9_-]*$/;
var USAGE = `Usage:
  tagreeve run <scenario.yml> [--site <url>] [options]
  tagreeve diff <a.jsonl | suite-dir> <b.jsonl | suite-dir> [--by-page] [--across-frames] [--event-map <file>] [--all-flags] [--json]
  tagreeve baseline save <run.jsonl> [<baseline.json>] [--with <run.jsonl>]... [--by-page]
  tagreeve report <run.jsonl | suite-dir> --html <out.html>
  tagreeve suite [<dir>] [--site <url> | --stores <stores.json>] [--variant published] [--variant name=override.json] [options]
  tagreeve init [--json]
  tagreeve template web|server [--json]
  tagreeve server-container build
  tagreeve install-browser
  tagreeve --version

Run "tagreeve run --help" for the options of run.

server-container build: builds the image for the server container feature on arm64 (Apple silicon) from Google's image. It needs Docker, pulls large images and never pushes. On amd64 it prints the image to use.

Options for suite:
  --site <url>               The site to test. Without --site and --stores, site in tagreeve/config.yml is used, or else tagreeve/stores.json
  --stores <file>            A stores.json file: run every scenario against each store (instead of --site). Default: tagreeve/stores.json
  --variant <name[=file]>    A GTM build to test (repeatable). "published" is the live container; name=file serves an override file. Default: published
  --consent <list>           Run every scenario once for each consent state in the comma-separated list of accept, reject, none, withdraw. Not with --baseline or a second --variant
  --with-handoff             Also run scenarios with handoff steps, last, headed
  --with-test-payment        Also run scenarios with a payment step. Needs --allow-test-payment
  --pause <duration>         Wait this long before each cell that runs, except the first: <n>ms, <n>s or <n>m, up to 10m. For a store that rate-limits its cart
  --allow-test-payment <host> The host that may run test payments. It must equal the --site host and be in the test-payment-hosts.json allowlist
  --read-only                Stub mode only. Blocks writes (a method other than GET, HEAD or OPTIONS) by method only; a GET that changes state and service-worker traffic are not judged. Writes are handled so: tracker collection gets the stub's answer, platform telemetry a local 204, and a fetch or XHR of the top frame to a path in options.readOnlyAllow is sent. Every other write is blocked, a cart write too. A store with readOnly: true is read-only without it. Not with --network server or live, --allow-test-payment, a payment step or a handoff step
  --config <file>            The project config, instead of tagreeve/config.yml
  --baseline [<folder>]      Compare each cell with its baseline file in the folder (default: tagreeve/baselines) and fail on drift. Bare, put it last: a word after it is the folder
  --network, --out, --label, --seed, --viewport, --var, --tracker-list, --autoconsent-rules, --server-container, --server-container-config, --json work as in run

Options for run:
  --site <url>               The site to test. Without it, site in tagreeve/config.yml is used
  --config <file>            The project config, instead of tagreeve/config.yml
  --network stub|server|live stub (default) answers tracking requests locally; server also passes through the hosts in options.serverHosts; live sends them
  --out <dir>                Directory for the JSONL record (default: tagreeve/runs/<date>)
  --label <name>             Name this run: 1 to 40 lowercase letters, digits or hyphens. Stored on the record and added to the default folder name
  --seed <n>                 Seed for the fake identity
  --headed                   Show the browser window
  --viewport <W>x<H>         Browser viewport in CSS pixels, such as 390x844. Overrides options.viewport. The user agent stays desktop
  --region <name>            Run as a visitor from a region preset of the project config's regions: sets the browser's locale and time zone, never the IP address. A bare --baseline then reads tagreeve/baselines/region/<name>/<scenario>.json
  --allow-test-payment <host> Let a payment step type a provider's documented test card. The host must equal the --site host and be in the test-payment-hosts.json allowlist
  --read-only                Stub mode only. Blocks writes (a method other than GET, HEAD or OPTIONS) by method only; a GET that changes state and service-worker traffic are not judged. Writes are handled so: tracker collection gets the stub's answer, platform telemetry a local 204, and a fetch or XHR of the top frame to a path in options.readOnlyAllow is sent. Every other write is blocked, a cart write too. Not with --network server or live, --allow-test-payment, a payment step or a handoff step
  --net-log                  Capture collection requests no browser hook reports (unload sends, early sandboxed srcdoc sends) from Chromium's net log (needs --network live)
  --autoconsent-rules <file> Extra autoconsent rules (repeatable). Default: tagreeve/autoconsent/*.json
  --gtm-override <file>      Serve a GTM workspace build (JSON with container, gtmAuth, gtmPreview, optional loader.replace or loader.match)
  --tracker-list <file>      Extra tracker hosts to stub and decode (JSON array of entries). Default: tagreeve/trackers.json
  --server-container         Run your own server container in Docker and record the calls it makes to vendors. Needs --network server and options.serverHosts. See docs/cli.md
  --server-container-config <file> The container config (mode 0600). Or set TAGREEVE_SERVER_CONTAINER_CONFIG
  --baseline [<file>]        Compare the hits with a baseline file and fail on drift. Bare, put it last: tagreeve/baselines/<scenario>.json, or tagreeve/baselines/region/<name>/<scenario>.json with --region
  --var <k=v>                Scenario variable (repeatable)
  --identity-out <file>      After the run, write the fake identity and a fixed list of the hits' IDs to this file (mode 0600). Keep it out of the repository. Tagreeve prints none of its values; the report shows only the run's own host and start. Scenario entries print as written
  --json                     Print a JSON summary on stdout
`;
var RUN_USAGE = `Usage: tagreeve run <scenario.yml> [--site <url>] [options]

Plays the scenario in Chromium, records every request, checks the expectations
and writes one JSONL record.

Options:
  --site <url>               The site to test. Without it, site in tagreeve/config.yml is used
  --config <file>            The project config, instead of tagreeve/config.yml
  --network stub|server|live stub (default) answers tracking requests locally; server also passes through the hosts in options.serverHosts; live sends them
  --out <dir>                Directory for the JSONL record (default: tagreeve/runs/<date>)
  --label <name>             Name this run: 1 to 40 lowercase letters, digits or hyphens. Stored on the record and added to the default folder name
  --seed <n>                 Seed for the fake identity
  --headed                   Show the browser window
  --viewport <W>x<H>         Browser viewport in CSS pixels, such as 390x844. Overrides options.viewport. The user agent stays desktop
  --region <name>            Run as a visitor from a region preset of the project config's regions: sets the browser's locale and time zone, never the IP address. A bare --baseline then reads tagreeve/baselines/region/<name>/<scenario>.json
  --allow-test-payment <host> Let a payment step type a provider's documented test card. The host must equal the --site host and be in the test-payment-hosts.json allowlist
  --read-only                Stub mode only. Blocks writes (a method other than GET, HEAD or OPTIONS) by method only; a GET that changes state and service-worker traffic are not judged. Writes are handled so: tracker collection gets the stub's answer, platform telemetry a local 204, and a fetch or XHR of the top frame to a path in options.readOnlyAllow is sent. Every other write is blocked, a cart write too. Not with --network server or live, --allow-test-payment, a payment step or a handoff step
  --net-log                  Capture collection requests no browser hook reports (unload sends, early sandboxed srcdoc sends) from Chromium's net log (needs --network live)
  --autoconsent-rules <file> Extra autoconsent rules (repeatable). Default: tagreeve/autoconsent/*.json
  --gtm-override <file>      Serve a GTM workspace build (JSON with container, gtmAuth, gtmPreview, optional loader.replace or loader.match)
  --tracker-list <file>      Extra tracker hosts to stub and decode (JSON array of entries). Default: tagreeve/trackers.json
  --server-container         Run your own server container in Docker and record the calls it makes to vendors. Needs --network server and options.serverHosts. See docs/cli.md
  --server-container-config <file> The container config (mode 0600). Or set TAGREEVE_SERVER_CONTAINER_CONFIG
  --baseline [<file>]        Compare the hits with a baseline file made by "tagreeve baseline save" and fail on drift. Bare, put it last: tagreeve/baselines/<scenario>.json, or tagreeve/baselines/region/<name>/<scenario>.json with --region
  --var <k=v>                Scenario variable (repeatable)
  --identity-out <file>      After the run, write the fake identity and a fixed list of the hits' IDs to this file (mode 0600). Keep it out of the repository. Tagreeve prints none of its values; the report shows only the run's own host and start. Scenario entries print as written
  --json                     Print a JSON summary on stdout
  -h, --help                 Show this help

Exit codes: 0 pass, 1 failed expectations, 2 usage or run error.

Scenario format: https://github.com/alfhen/tagreeve/blob/main/docs/design.md#11-expectations
`;
var SUITE_USAGE = `Usage: tagreeve suite [<dir>] [--site <url> | --stores <stores.json>] [options]

Runs every scenario in <dir> (default: tagreeve/scenarios) and writes one record per run plus a suite.json.

Options:
${USAGE.slice(USAGE.indexOf("  --site <url>               The site to test. Without"), USAGE.indexOf("\nOptions for run:")).trimEnd()}
  -h, --help                 Show this help
`;
var DIFF_USAGE = `Usage: tagreeve diff <a.jsonl | suite-dir> <b.jsonl | suite-dir> [options]

Compares the hits and the dataLayer push shapes of two run records, or two suite folders cell by cell. It exits 0 whether or not they differ.

Options:
  --by-page                  Add the page path to each key
  --across-frames            Treat a push as the same event whichever frame sent it
  --event-map <file>         Rename events and key paths of the first run to those of the second (JSON)
  --all-flags                Also show flag count changes for hosts allowed by allowUnknownDestination and for platform hosts (hidden by default)
  --json                     Print the full diff result as JSON
  -h, --help                 Show this help
`;
var BASELINE_USAGE = `Usage: tagreeve baseline save <run.jsonl> [<baseline.json>] [options]

Saves the hit tuples of a run as a baseline file. Without <baseline.json> the file is tagreeve/baselines/<scenario>[.<store>][.<variant>].json. A record made with --region goes to region/<name>/<file>. Pass it to "tagreeve run --baseline"; "tagreeve suite --baseline" reads plain files only.

Options:
  --by-page                  Add the page path to each key
  --with <run.jsonl>         Add a record of the same scenario, store, region, variant and consent cell. Repeatable. A key missing from any record is saved with optional: true
  -h, --help                 Show this help
`;
var REPORT_USAGE = `Usage: tagreeve report <run.jsonl | suite-dir> --html <out.html>

Writes an HTML report for a run record or a suite directory.

Options:
  --html <file>              The report file to write (required)
  -h, --help                 Show this help
`;
var INIT_USAGE = `Usage: tagreeve init [--json]

Makes tagreeve/scenarios/ and tagreeve/baselines/ in the current directory, writes a starter tagreeve/config.yml, and adds /tagreeve/runs/ to ./.gitignore unless the work tree already ignores it. It writes no scenario, never overwrites a file and says what it did or skipped.

Options:
  --json                     Print {"items": [{"path", "action"}]} on stdout; action is created, skipped or added
  -h, --help                 Show this help
`;
var TEMPLATE_USAGE = `Usage: tagreeve template web [--json]
       tagreeve template server [--json]

Prints the GTM template of the web tag reporter, or of the server tag reporter. Import it in a GTM workspace (server: a server container workspace) as a custom tag template. It needs no network and never calls the GTM API.

Options:
  --json                     Print one JSON object with the template text and the setup steps for an agent
  -h, --help                 Show this help
`;
var INSTALL_BROWSER_USAGE = `Usage: tagreeve install-browser

Installs the Chromium that Tagreeve drives. It takes no options.

Options:
  -h, --help                 Show this help
`;
var SERVER_CONTAINER_USAGE = `Usage: tagreeve server-container build

Builds the image for the server container feature on arm64 (Apple silicon) from Google's image. It needs Docker, pulls large images and never pushes. On amd64 it prints the image to use.

Options:
  -h, --help                 Show this help
`;
var HELP_TEXT = {
  run: RUN_USAGE,
  suite: SUITE_USAGE,
  diff: DIFF_USAGE,
  baseline: BASELINE_USAGE,
  report: REPORT_USAGE,
  init: INIT_USAGE,
  template: TEMPLATE_USAGE,
  "install-browser": INSTALL_BROWSER_USAGE,
  "server-container": SERVER_CONTAINER_USAGE
};
function helpText(topic) {
  return topic ? HELP_TEXT[topic] : USAGE;
}
var NET_LOG_NEEDS_LIVE = "--net-log needs --network live. In stub mode it would let the requests a frame sends while it unloads leave the machine.";
function parseConsent(text2) {
  const states = [];
  for (const entry of text2.split(",")) {
    if (!isConsentState(entry)) throw new UsageError(`--consent takes a comma-separated list of ${CONSENT_STATES.join(", ")}, got "${entry}"`, "suite");
    if (states.includes(entry)) throw new UsageError(`--consent lists "${entry}" twice`, "suite");
    states.push(entry);
  }
  return states;
}
var MAX_PAUSE_MS = 6e5;
function parsePause(text2) {
  const ms = /^\d+(?:\.\d+)?(?:ms|s|m)$/.test(text2) ? parseDuration(text2) : void 0;
  if (ms === void 0 || ms > MAX_PAUSE_MS) throw new UsageError(`--pause takes <n>ms, <n>s or <n>m, from 0s to 10m, got "${text2}"`, "suite");
  return { ms, text: text2 };
}
function parseVariants(entries) {
  const variants2 = [];
  for (const entry of entries.length ? entries : [PUBLISHED_VARIANT]) {
    const eq = entry.indexOf("=");
    const name = eq < 0 ? entry : entry.slice(0, eq);
    const file = eq < 0 ? void 0 : entry.slice(eq + 1);
    if (!VARIANT_NAME.test(name)) throw new UsageError(`--variant name must match ${VARIANT_NAME.source}, got "${name}"`);
    if (name === PUBLISHED_VARIANT && file !== void 0) throw new UsageError(`--variant "${PUBLISHED_VARIANT}" is reserved for no override and takes no file`);
    if (name !== PUBLISHED_VARIANT && !file) throw new UsageError(`--variant ${name} needs an override file: ${name}=<file>`);
    if (variants2.some((v) => v.name === name)) throw new UsageError(`--variant "${name}" is given twice`);
    variants2.push(file === void 0 ? { name } : { name, file });
  }
  return variants2;
}
var OPTIONS = {
  site: { type: "string" },
  stores: { type: "string" },
  config: { type: "string" },
  network: { type: "string" },
  out: { type: "string" },
  label: { type: "string" },
  seed: { type: "string" },
  headed: { type: "boolean" },
  viewport: { type: "string" },
  region: { type: "string" },
  "net-log": { type: "boolean" },
  "identity-out": { type: "string" },
  "autoconsent-rules": { type: "string", multiple: true },
  "gtm-override": { type: "string" },
  "tracker-list": { type: "string" },
  "server-container": { type: "boolean" },
  "server-container-config": { type: "string" },
  baseline: { type: "string" },
  consent: { type: "string" },
  variant: { type: "string", multiple: true },
  "with-handoff": { type: "boolean" },
  "with-test-payment": { type: "boolean" },
  "allow-test-payment": { type: "string" },
  "read-only": { type: "boolean" },
  pause: { type: "string" },
  var: { type: "string", multiple: true },
  json: { type: "boolean" },
  html: { type: "string" },
  "by-page": { type: "boolean" },
  with: { type: "string", multiple: true },
  "all-flags": { type: "boolean" },
  "across-frames": { type: "boolean" },
  "event-map": { type: "string" },
  version: { type: "boolean" },
  help: { type: "boolean", short: "h" }
};
function commandOf2(argv) {
  const { tokens } = parseArgs({ args: argv, allowPositionals: true, strict: false, options: OPTIONS, tokens: true });
  const isCommand = (word) => COMMANDS.includes(word);
  let skip = false;
  let skipped;
  for (const token of tokens) {
    if (token.kind === "option") {
      skip = !(token.name in OPTIONS) && token.value === void 0;
    } else if (token.kind === "positional") {
      if (!skip) return isCommand(token.value) ? token.value : skipped;
      if (skipped === void 0 && isCommand(token.value)) skipped = token.value;
      skip = false;
    }
  }
  return skipped;
}
function parseCli(argv) {
  try {
    return parseCommand(argv);
  } catch (error) {
    if (error instanceof UsageError && error.command === void 0) {
      const command = commandOf2(argv);
      if (command !== void 0) error.command = command;
    }
    throw error;
  }
}
var BARE_BASELINE = "\0bare";
function markBareBaseline(argv) {
  const end = argv.indexOf("--");
  return argv.map((token, i) => token === "--baseline" && (end < 0 || i < end) && (i === argv.length - 1 || argv[i + 1].startsWith("-")) ? `--baseline=${BARE_BASELINE}` : token);
}
function joinNegativePause(argv) {
  const end = argv.indexOf("--");
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    const next = argv[i + 1];
    if (token === "--pause" && (end < 0 || i < end) && next !== void 0 && /^-\d/.test(next)) {
      out.push(`--pause=${next}`);
      i++;
    } else out.push(token);
  }
  return out;
}
function parseCommand(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: joinNegativePause(markBareBaseline(argv)),
      allowPositionals: true,
      options: OPTIONS
    });
  } catch (error) {
    const unknown = error instanceof Error && /^Unknown option '(-[^']*)'/.exec(error.message);
    if (unknown) throw new UsageError(`Unknown option ${unknown[1]}.`);
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  const baseline = { bare: values.baseline === BARE_BASELINE, value: values.baseline === BARE_BASELINE ? void 0 : values.baseline };
  if (values.version) return { command: "version" };
  const [command, ...rest] = positionals;
  if (values.help && command !== void 0 && COMMANDS.includes(command)) {
    return { command: "help", topic: command };
  }
  if (command === void 0 && !values.help && Object.keys(values).length) throw new UsageError("Give a command before the options.");
  if (values.help || command === void 0) return { command: "help" };
  if (values["across-frames"] && command !== "diff") throw new UsageError("--across-frames is only for diff.");
  if (values["event-map"] !== void 0 && command !== "diff") throw new UsageError("--event-map is only for diff.");
  if (values.with !== void 0 && command !== "baseline") throw new UsageError("--with is only for baseline save.");
  if (values.region !== void 0 && command !== "run") throw new UsageError("--region is only for run.");
  if (values["identity-out"] !== void 0 && command !== "run") throw new UsageError("--identity-out is only for run.");
  if (command === "init") {
    if (rest.length) throw new UsageError("init takes no arguments");
    const other = Object.keys(values).find((key) => key !== "json");
    if (other) throw new UsageError(`init does not take --${other}.`);
    return { command: "init", json: values.json ?? false };
  }
  if (command === "template") {
    if (rest.length === 0) throw new UsageError("template needs a name: web or server");
    const name = rest[0];
    if (name !== "web" && name !== "server") throw new UsageError("Unknown template name. The names are web and server.");
    if (rest.length !== 1) throw new UsageError(`template ${name} takes no further arguments.`);
    const other = Object.keys(values).find((key) => key !== "json");
    if (other) throw new UsageError(`template does not take --${other}.`);
    return { command: "template", name, json: values.json ?? false };
  }
  if (command === "install-browser") {
    if (rest.length) throw new UsageError("install-browser takes no arguments");
    return { command: "install-browser" };
  }
  if (command === "server-container") {
    if (rest[0] !== "build") throw new UsageError("server-container needs a subcommand: build");
    if (rest.length !== 1) throw new UsageError("server-container build takes no arguments");
    return { command: "server-container", action: "build" };
  }
  if (command === "diff") {
    if (rest.length !== 2) throw new UsageError("diff takes two JSONL files or two suite folders");
    return { command: "diff", a: rest[0], b: rest[1], byPage: values["by-page"] ?? false, acrossFrames: values["across-frames"] ?? false, ...values["event-map"] !== void 0 && { eventMap: values["event-map"] }, allFlags: values["all-flags"] ?? false, json: values.json ?? false };
  }
  if (command === "baseline") {
    if (rest[0] !== "save") throw new UsageError("baseline needs a subcommand: save");
    if (rest.length !== 2 && rest.length !== 3) throw new UsageError("baseline save takes a JSONL file and an optional baseline file");
    return { command: "baseline", input: rest[1], ...rest[2] !== void 0 && { output: rest[2] }, byPage: values["by-page"] ?? false, ...values.with !== void 0 && { with: values.with } };
  }
  if (command === "report") {
    if (rest.length !== 1) throw new UsageError("report takes one JSONL file or one suite directory");
    if (!values.html) throw new UsageError("report needs --html <file>");
    return { command: "report", input: rest[0], html: values.html };
  }
  if (command !== "run" && command !== "suite") throw new UsageError(`Unknown command "${command}"`);
  if (command === "run" ? rest.length !== 1 : rest.length > 1) throw new UsageError(command === "run" ? "run takes one scenario file" : "suite takes at most one scenario directory");
  if (command === "suite") {
    if (values.site !== void 0 && values.stores !== void 0) throw new UsageError("--site and --stores cannot be used together");
  }
  if (values.site !== void 0) {
    try {
      const url = new URL(values.site);
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
    } catch {
      throw new UsageError(`--site must be an http or https URL, got "${values.site}"`);
    }
  }
  const network = values.network;
  if (network !== void 0 && network !== "stub" && network !== "server" && network !== "live") {
    throw new UsageError(`--network must be stub, server or live, got "${network}"`);
  }
  let seed;
  if (values.seed !== void 0) {
    seed = Number(values.seed);
    if (!Number.isInteger(seed) || seed < 0) throw new UsageError(`--seed must be a non-negative integer, got "${values.seed}"`);
  }
  let viewport;
  if (values.viewport !== void 0) {
    viewport = parseViewportText(values.viewport);
    if (!viewport) throw new UsageError(`--viewport must be ${VIEWPORT_HINT}, got "${values.viewport}"`);
  }
  if (values.label !== void 0 && !LABEL_PATTERN.test(values.label)) {
    throw new UsageError(`--label must be 1 to 40 lowercase letters, digits or hyphens, got "${values.label}"`);
  }
  if (values["server-container-config"] !== void 0 && !values["server-container"]) {
    throw new UsageError("--server-container-config needs --server-container");
  }
  if (values.region !== void 0 && !REGION_NAME.test(values.region)) {
    throw new UsageError(`--region must be a region name: ${REGION_NAME_HINT}.`);
  }
  const vars = {};
  for (const entry of values.var ?? []) {
    const eq = entry.indexOf("=");
    if (eq < 1) throw new UsageError(`--var must look like name=value, got "${entry}"`);
    vars[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  if (command === "suite") {
    for (const flag2 of ["gtm-override", "headed", "net-log"]) {
      if (values[flag2] !== void 0) throw new UsageError(`--${flag2} is not an option of suite`);
    }
    const variants2 = parseVariants(values.variant ?? []);
    const pause = values.pause === void 0 ? void 0 : parsePause(values.pause);
    const consent = values.consent === void 0 ? void 0 : parseConsent(values.consent);
    if (consent) {
      if (baseline.value !== void 0 || baseline.bare) throw new UsageError("--consent cannot be used with --baseline. A baseline file belongs to one scenario, store and variant.", "suite");
      if (variants2.length > 1) throw new UsageError("--consent cannot be used with more than one --variant.", "suite");
    }
    return {
      command: "suite",
      ...rest[0] !== void 0 && { dir: rest[0] },
      ...values.site !== void 0 && { site: values.site },
      ...values.stores !== void 0 && { stores: values.stores },
      ...values.config !== void 0 && { config: values.config },
      variants: variants2,
      ...consent && { consent },
      network,
      out: values.out,
      ...values.label !== void 0 && { label: values.label },
      seed,
      withHandoff: values["with-handoff"] ?? false,
      withTestPayment: values["with-test-payment"] ?? false,
      ...values["allow-test-payment"] !== void 0 && { allowTestPayment: values["allow-test-payment"] },
      ...values["read-only"] && { readOnly: true },
      ...pause && { pause },
      ...viewport && { viewport },
      autoconsentRules: values["autoconsent-rules"] ?? [],
      trackerList: values["tracker-list"],
      ...baseline.value !== void 0 && { baseline: baseline.value },
      ...baseline.bare && { baselineDefault: true },
      ...values["server-container"] && { serverContainer: true },
      ...values["server-container-config"] !== void 0 && { serverContainerConfig: values["server-container-config"] },
      vars,
      json: values.json ?? false
    };
  }
  for (const flag2 of ["variant", "with-handoff", "with-test-payment", "stores", "consent", "pause"]) {
    if (values[flag2] !== void 0) throw new UsageError(`--${flag2} is not an option of run`);
  }
  return {
    command: "run",
    scenario: rest[0],
    ...values.site !== void 0 && { site: values.site },
    ...values.config !== void 0 && { config: values.config },
    network,
    out: values.out,
    ...values.label !== void 0 && { label: values.label },
    seed,
    headed: values.headed ?? false,
    ...viewport && { viewport },
    ...values.region !== void 0 && { region: values.region },
    ...values["allow-test-payment"] !== void 0 && { allowTestPayment: values["allow-test-payment"] },
    ...values["read-only"] && { readOnly: true },
    netLog: values["net-log"] ?? false,
    ...values["identity-out"] !== void 0 && { identityOut: values["identity-out"] },
    autoconsentRules: values["autoconsent-rules"] ?? [],
    gtmOverride: values["gtm-override"],
    trackerList: values["tracker-list"],
    baseline: baseline.value,
    ...baseline.bare && { baselineDefault: true },
    ...values["server-container"] && { serverContainer: true },
    ...values["server-container-config"] !== void 0 && { serverContainerConfig: values["server-container-config"] },
    vars,
    json: values.json ?? false
  };
}

// packages/cli/src/baseline.ts
import { mkdir as mkdir3, readFile as readFile9, writeFile as writeFile4 } from "node:fs/promises";
import { dirname as dirname5, join as join13, relative, resolve as resolve3, isAbsolute as isAbsolute3 } from "node:path";

// packages/cli/src/diff.ts
import { readFile as readFile8, stat as stat7 } from "node:fs/promises";

// packages/cli/src/suite-diff.ts
import { realpath, stat as stat6 } from "node:fs/promises";
import { basename as basename4, join as join12, sep as sep2 } from "node:path";

// packages/cli/src/report/suite.ts
import { readdir as readdir4, readFile as readFile7 } from "node:fs/promises";
import { basename as basename3, join as join11 } from "node:path";

// packages/cli/src/suite.ts
import { mkdir as mkdir2, readdir as readdir3, readFile as readFile6, writeFile as writeFile3 } from "node:fs/promises";
import { basename as basename2, extname, join as join10 } from "node:path";

// packages/cli/src/git-ignore.ts
import { execFile as execFile2 } from "node:child_process";
import { stat as stat2 } from "node:fs/promises";
import { dirname as dirname2, join as join7, resolve } from "node:path";
var GIT_TIMEOUT_MS = 5e3;
var PROBE_FILE = "run_probe.jsonl";
async function nearestExistingDir(path) {
  let dir = resolve(path);
  for (; ; ) {
    try {
      if ((await stat2(dir)).isDirectory()) return dir;
    } catch {
    }
    const parent = dirname2(dir);
    if (parent === dir) return dir;
    dir = parent;
  }
}
function checkIgnoreExit(cwd, path) {
  return new Promise((resolveCode) => {
    execFile2("git", ["-c", "core.fsmonitor=false", "-C", cwd, "check-ignore", "-q", path], { timeout: GIT_TIMEOUT_MS }, (error) => {
      if (!error) return resolveCode(0);
      const code = error.code;
      resolveCode(typeof code === "number" ? code : void 0);
    });
  });
}
async function gitIgnoreStatus(path, options = {}) {
  const absolute = resolve(path);
  const existing = await nearestExistingDir(absolute);
  const target = options.probe === "folder" ? `${absolute}/` : join7(absolute, PROBE_FILE);
  const code = await checkIgnoreExit(existing, target);
  return code === 0 ? "ignored" : code === 1 ? "unignored" : "unknown";
}
async function isUnignoredInWorkTree(path) {
  return await gitIgnoreStatus(path) === "unignored";
}
async function warnIfNotIgnored(folder, stderr) {
  if (await isUnignoredInWorkTree(folder)) {
    stderr(`Warning: ${folder} is not in .gitignore. Records hold full request bodies; do not commit them. Run tagreeve init or add the folder to .gitignore.
`);
  }
}

// packages/cli/src/stores.ts
import { constants } from "node:fs";
import { access, readFile as readFile2, stat as stat3 } from "node:fs/promises";
import { dirname as dirname3, resolve as resolve2 } from "node:path";
var STORE_NAME = /^[a-z0-9][a-z0-9_-]*$/;
var MAX_STORES = 50;
var STORE_KEYS = ["name", "site", "vars", "country", "autoconsentRules", "readOnly"];
var StoresError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "StoresError";
  }
};
var isMap4 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
async function readStores(path) {
  let text2;
  try {
    text2 = await readFile2(path, "utf8");
  } catch (error) {
    throw new StoresError(`Cannot read ${path}: ${error.code ?? "unknown error"}`);
  }
  let json;
  try {
    json = JSON.parse(text2);
  } catch {
    throw new StoresError(`${path} is not valid JSON.`);
  }
  if (!isMap4(json)) throw new StoresError(`${path} must be a JSON object with storesSchemaVersion and stores.`);
  if (json.storesSchemaVersion !== 1) throw new StoresError(`${path}: storesSchemaVersion must be 1.`);
  const list7 = json.stores;
  if (!Array.isArray(list7) || list7.length < 1 || list7.length > MAX_STORES) {
    throw new StoresError(`${path}: stores must be a list of 1 to ${MAX_STORES} stores.`);
  }
  const names = /* @__PURE__ */ new Set();
  const stores = list7.map((entry, index) => {
    const fail = (reason) => {
      throw new StoresError(`${path}: store ${index} ${reason}.`);
    };
    if (!isMap4(entry)) return fail("must be an object");
    for (const key of Object.keys(entry)) if (!STORE_KEYS.includes(key)) fail("has an unknown field");
    const { name, site, vars, country, autoconsentRules, readOnly } = entry;
    if (typeof name !== "string" || !STORE_NAME.test(name)) return fail(`needs a name that matches ${STORE_NAME.source}`);
    if (names.has(name)) return fail("has a name that another store has");
    names.add(name);
    if (typeof site !== "string") return fail("needs a site");
    try {
      const protocol = new URL(site).protocol;
      if (protocol !== "http:" && protocol !== "https:") throw new Error();
    } catch {
      return fail("needs a site that is an http or https URL");
    }
    const storeVars = {};
    if (vars !== void 0) {
      if (!isMap4(vars)) return fail("has vars that are not an object");
      for (const [key, value] of Object.entries(vars)) {
        if (typeof value !== "string") return fail("has a var that is not a string");
        storeVars[key] = value;
      }
    }
    if (country !== void 0 && (typeof country !== "string" || !country.trim())) return fail("has a country that is not a non-empty string");
    if (autoconsentRules !== void 0 && (typeof autoconsentRules !== "string" || !autoconsentRules)) return fail("has autoconsentRules that are not a path");
    if (readOnly !== void 0 && readOnly !== true) return fail("has a readOnly that is not true. Leave it out to run the store as usual");
    return {
      name,
      site,
      vars: storeVars,
      ...country !== void 0 && { country },
      ...autoconsentRules !== void 0 && { autoconsentRules: resolve2(dirname3(path), autoconsentRules) },
      ...readOnly === true && { readOnly: true }
    };
  });
  for (const [index, store] of stores.entries()) {
    if (store.autoconsentRules === void 0) continue;
    const rules = store.autoconsentRules;
    const readable = await stat3(rules).then(
      async (s) => s.isFile() && await access(rules, constants.R_OK).then(() => true, () => false),
      () => false
    );
    if (!readable) throw new StoresError(`${path}: store ${index} has autoconsentRules that are not a readable file.`);
  }
  return stores;
}

// packages/cli/src/test-payment-hosts.ts
import { readFile as readFile3, stat as stat4 } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute as isAbsolute2, join as join8 } from "node:path";
var FILE_NAME = "test-payment-hosts.json";
function testPaymentHostsPath(env = process.env, home = homedir()) {
  const xdg = env.XDG_CONFIG_HOME;
  const base2 = xdg && isAbsolute2(xdg) ? xdg : join8(home, ".config");
  return join8(base2, "tagreeve", FILE_NAME);
}
function acceptsDeclaration(host, testMode, loopbackHosted = loopbackIsHostedForTests()) {
  const loopback = isLoopbackHost(normalizeHost(host));
  if (testMode === "fixture") return loopback && loopbackHosted;
  return !loopback;
}
function entryError(path, index, reason) {
  return new Error(`${path}: entry ${index} ${reason}.`);
}
function parseEntry2(path, entry, index, loopbackHosted) {
  if (typeof entry === "string") return { host: normalizeHost(entry) };
  const keys = entry && typeof entry === "object" && !Array.isArray(entry) ? Object.keys(entry) : [];
  const { host, testMode } = entry ?? {};
  if (typeof host !== "string" || typeof testMode !== "string" || keys.length !== 2) {
    throw entryError(path, index, 'must be a host name or an object with only "host" and "testMode"');
  }
  const normalized = normalizeHost(host);
  if (!findPaymentProvider(testMode)) throw entryError(path, index, "names a testMode that is not a payment provider");
  if (!acceptsDeclaration(normalized, testMode, loopbackHosted)) {
    throw entryError(path, index, "declares a loopback host or the fixture provider, which only tests may do");
  }
  return { host: normalized, testMode };
}
async function readTestPaymentHosts(path, loopbackHosted = loopbackIsHostedForTests()) {
  let mode;
  try {
    mode = (await stat4(path)).mode;
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`${path} does not exist. Create it with a JSON array of the hosts that may run test payments.`);
    throw new Error(`Cannot read ${path}.`);
  }
  if (process.platform !== "win32" && (mode & 18) !== 0) {
    throw new Error(`${path} must not be writable by group or others. Run: chmod go-w ${path}.`);
  }
  let json;
  try {
    json = JSON.parse(await readFile3(path, "utf8"));
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
  if (!Array.isArray(json)) throw new Error(`${path} must be a JSON array of host names or { "host", "testMode" } objects.`);
  return json.map((entry, index) => parseEntry2(path, entry, index, loopbackHosted));
}
async function checkTestPaymentGates(parsed, site, allow, env = process.env) {
  const payments = parsed.steps.filter((s) => s.kind === "payment");
  if (payments.length === 0) return { ok: true };
  const siteHost = normalizeHost(new URL(site).hostname);
  for (const step of payments) {
    const blocked = step.kind === "payment" ? providerBlockedOnSite(step.value.provider, siteHost) : void 0;
    if (blocked) return { ok: false, error: `${blocked}.` };
  }
  if (allow === void 0) {
    return { ok: false, error: `The scenario has a payment step. Test payments need --allow-test-payment ${siteHost}.` };
  }
  if (normalizeHost(allow) !== siteHost) {
    return { ok: false, error: `--allow-test-payment must name the --site host (${siteHost}).` };
  }
  let entries;
  try {
    entries = await readTestPaymentHosts(testPaymentHostsPath(env));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  const own = entries.filter((e) => e.host === siteHost);
  if (own.length === 0) {
    return { ok: false, error: `${siteHost} is not in ${testPaymentHostsPath(env)}.` };
  }
  const declaredProviders = own.flatMap((e) => e.testMode ? [e.testMode] : []);
  return { ok: true, testPayment: { host: siteHost, ...declaredProviders.length && { declaredProviders } } };
}

// packages/cli/src/run.ts
import { appendFile, readFile as readFile5, rename as rename2, writeFile as writeFile2 } from "node:fs/promises";
import { basename, join as join9 } from "node:path";

// packages/cli/src/identity-out.ts
import { randomBytes as randomBytes6 } from "node:crypto";
import { lstat, open as open2, rename, stat as stat5, unlink } from "node:fs/promises";
import { dirname as dirname4, sep } from "node:path";
function buildIdentityOut(records) {
  const { run } = records;
  const requests = new Map(records.requests.map((r) => [r.id, r]));
  const byRequest = /* @__PURE__ */ new Map();
  for (const hit of records.hits) {
    const group = byRequest.get(hit.requestId);
    if (group) group.push(hit);
    else byRequest.set(hit.requestId, [hit]);
  }
  const hits = [];
  for (const [requestId, group] of byRequest) {
    const request = requests.get(requestId);
    if (!request) continue;
    exportIdsOf(request, group).forEach((ids, i) => {
      if (Object.keys(ids).length > 0) hits.push({ vendor: group[i].vendor, event: group[i].event, t: group[i].t, ids });
    });
  }
  let endedAt = run.startedAt;
  for (const step of records.steps) endedAt = Math.max(endedAt, step.endedAt ?? 0);
  for (const request of records.requests) endedAt = Math.max(endedAt, request.t);
  for (const hit of records.hits) endedAt = Math.max(endedAt, hit.t);
  return {
    host: new URL(run.site).hostname,
    runId: run.id,
    window: { startedAt: run.startedAt, endedAt },
    identity: run.identity ? { email: run.identity.email, emailSha256: hashEmail(run.identity.email).hex, phone: run.identity.phone, phoneSha256: hashPhone(run.identity.phone).hex, phoneDigitsSha256: hashPhoneDigits(run.identity.phone).hex } : null,
    hits
  };
}
var tempPath = (path) => `${dirname4(path)}${dirname4(path).endsWith(sep) ? "" : sep}.identity-out-${randomBytes6(6).toString("hex")}.tmp`;
async function checkIdentityOutPath(path) {
  if (path === "") return "--identity-out needs a file path.";
  if (/[\\/]$/.test(path)) return `--identity-out ${path} ends with a separator. Give a file path.`;
  try {
    const found = await lstat(path);
    if (found.isDirectory()) return `--identity-out ${path} is a folder. Give a file path.`;
    if (!found.isFile()) return `--identity-out ${path} is not a regular file. A link or a device is not replaced.`;
  } catch (error) {
    if (!["ENOENT", "ENOTDIR"].includes(error.code ?? "")) return `--identity-out ${path} cannot be read: ${error.code ?? "unknown error"}.`;
  }
  try {
    if (!(await stat5(dirname4(path))).isDirectory()) return `--identity-out ${path}: ${dirname4(path)} is not a folder.`;
  } catch (error) {
    const code = error.code ?? "unknown error";
    return ["ENOENT", "ENOTDIR"].includes(code) ? `--identity-out ${path}: the folder ${dirname4(path)} does not exist.` : `--identity-out ${path}: the folder ${dirname4(path)} cannot be read: ${code}.`;
  }
  const probe2 = tempPath(path);
  let created;
  try {
    created = await open2(probe2, "wx", 384);
  } catch (error) {
    return `--identity-out ${path}: the folder ${dirname4(path)} cannot take a new file: ${error.code ?? "unknown error"}.`;
  }
  let closeCode;
  try {
    await created.close();
  } catch (error) {
    closeCode = error.code ?? "unknown error";
  }
  try {
    await unlink(probe2);
  } catch (error) {
    return `--identity-out ${path}: the folder ${dirname4(path)} took a test file but it could not be removed: ${error.code ?? "unknown error"}.`;
  }
  if (closeCode) return `--identity-out ${path}: the folder ${dirname4(path)} cannot take a new file: closing the test file failed: ${closeCode}.`;
  return void 0;
}
async function writeIdentityOut(path, data) {
  const temp = tempPath(path);
  const file = await open2(temp, "wx", 384);
  try {
    try {
      await file.chmod(384);
      await file.writeFile(`${JSON.stringify(data, null, 2)}
`);
    } finally {
      await file.close();
    }
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => void 0);
    throw error;
  }
}

// packages/cli/src/project-config.ts
import { readFile as readFile4 } from "node:fs/promises";
var ProjectConfigLoadError = class extends Error {
};
async function loadProjectConfig(flag2) {
  const path = flag2 ?? DEFAULT_CONFIG;
  let text2;
  try {
    text2 = await readFile4(path, "utf8");
  } catch (error) {
    const code = error instanceof Error ? error.code : void 0;
    if (flag2 === void 0 && code === "ENOENT") return void 0;
    throw new ProjectConfigLoadError(`Cannot read ${path}: ${code ?? "unknown error"}`);
  }
  try {
    const config = parseProjectConfig(text2, path);
    return { path, config, ...flag2 === void 0 && { defaultUsed: { setting: "config", path: DEFAULT_CONFIG } } };
  } catch (error) {
    if (!(error instanceof ProjectConfigError)) throw error;
    throw new ProjectConfigLoadError(`${path} is not a valid project config:
${error.issues.map((i) => `  ${i}`).join("\n")}`);
  }
}
function siteMissingMessage(config) {
  return config ? `--site is required. Give --site or set site in ${config.path}.` : "--site is required";
}
var ALLOW_TEST_PAYMENT_NEEDS_SITE = "--allow-test-payment needs --site on the command line. A site from the project config never supplies the host a test payment runs on.";

// packages/cli/src/report/model.ts
var NOTE_TEXT = {
  stubNoCookies: "stub mode: stubbed endpoints set no cookies, so this pass says nothing about server cookies",
  cannotEvaluateBody: "cannot evaluate: body not fully recorded",
  fieldsNotRecorded: "cannot evaluate: field names not recorded",
  cookieNotStored: "the server set this cookie, but no later checkpoint shows the browser holding it",
  nestedNameOnly: "a plain name matches a top-level field only; use **.name to match at any depth",
  serverSendProbableLink: "a server container hit is placed by a probable link to a browser hit, which cannot fail a run",
  serverSendUnlinked: "cannot evaluate: a server container hit has no link to a browser hit, so no consent state applies",
  serverContainerRejected: "cannot evaluate: the server container rejected most browser requests",
  serverContainerSilent: "cannot evaluate: the server container sent no vendor call",
  serverContainerForward: "cannot evaluate: a Google load of the server container failed",
  noTagReports: `cannot evaluate: no tag report from this container. For web tags, install the reporter and run with --gtm-override: ${TAG_REPORTER_HINT}`,
  noServerTagReports: `cannot evaluate: no server tag report from this container. Install the server reporter (${SERVER_TAG_REPORTER_HINT}) and run with --server-container, with a container config from the workspace preview environment, not the published version.`,
  tagNameUnknown: "cannot evaluate: the tag has no name in its report or in expectedTags",
  exception: "an exception in force took these findings out of the check; they are listed here as a warning"
};
var CANNOT_EVALUATE_NOTES = ["cannotEvaluateBody", "fieldsNotRecorded", "serverSendUnlinked", "serverContainerRejected", "serverContainerSilent", "serverContainerForward", "noTagReports", "noServerTagReports", "tagNameUnknown"];
var WORST_FIRST = ["leak", "unchecked", "mixed", "early", "full", "ping"];
var CONSENT_FIELDS = ["analytics", "ads", "adUserData", "adPersonalization"];
var MAX_EVIDENCE = 5;
var MAX_VALUE = 80;
var SHOWN_VALUE_KEYS = /* @__PURE__ */ new Set(["vendor", "event", "in", "before", "after", "from", "host", "count", "outcome", "transport", "sentBy", "cookie"]);
var MIXED_HIT = "some signals denied";
function flatten2(entry) {
  const flat = {};
  for (const [key, value] of Object.entries(entry)) {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      for (const [sub, inner] of Object.entries(value)) flat[`${key}.${sub}`] = inner;
    } else flat[key] = value;
  }
  return flat;
}
function consentScoped(entry) {
  const flat = flatten2(entry);
  const where2 = flat.in;
  if (typeof where2 === "string" && /^epoch\(\s*(?:label=)?(?:denied|withdrawn)\s*\)$|^epoch\(\s*\w+=denied\s*\)$/.test(where2)) return true;
  if (flat.before === "consent") return true;
  return Object.entries(flat).some(([key, value]) => key.startsWith("consent.") && value === "denied");
}
function parseEntry3(result) {
  const m = /^(must|mustNot): ([\s\S]*)$/.exec(result.expectation);
  if (!m) return void 0;
  try {
    const entry = JSON.parse(m[2]);
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return void 0;
    return { kind: m[1], entry };
  } catch {
    return void 0;
  }
}
function scalar(value) {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : void 0;
}
function shown(value) {
  const one = scalar(value);
  if (one !== void 0) return one.slice(0, MAX_VALUE);
  if (Array.isArray(value) && value.every((v) => scalar(v) !== void 0)) return value.map(scalar).join("|").slice(0, MAX_VALUE);
  return void 0;
}
function valueFreeForm(kind, entry) {
  const parts = Object.entries(flatten2(entry)).map(([key, value]) => {
    const keepsValue = SHOWN_VALUE_KEYS.has(key) || key.startsWith("body.") || key.startsWith("consent.") && ["granted", "denied", "unknown"].includes(String(value));
    const text2 = keepsValue ? shown(value) : void 0;
    return text2 === void 0 ? key : `${key}: ${text2}`;
  });
  return parts.length ? `${kind}: ${parts.join(", ")}` : kind;
}
function expectationView(result) {
  const severity = result.severity === "warn" ? "warn" : "fail";
  const parsed = parseEntry3(result);
  let kind = "rule";
  let text2 = "rule";
  if (parsed) {
    kind = parsed.kind;
    text2 = valueFreeForm(parsed.kind, parsed.entry);
  } else if (/^builtin: [A-Za-z]+$/.test(result.expectation)) {
    kind = "builtin";
    text2 = result.expectation;
  }
  const cannot = !result.pass && result.note !== void 0 && CANNOT_EVALUATE_NOTES.includes(result.note);
  const status = cannot ? "CANNOT EVALUATE" : result.pass ? "PASS" : severity === "warn" ? "WARN" : "FAIL";
  return {
    status,
    kind,
    text: text2,
    ...!result.pass && { severity },
    note: result.note === "noServerTagReports" && result.message?.startsWith(SERVER_CONTAINER_IDLE_MESSAGE) ? result.message : result.note ? NOTE_TEXT[result.note] : void 0,
    ...hasNotJudgedNote(result) && { message: result.message },
    evidence: result.evidence.slice(0, MAX_EVIDENCE),
    evidenceCount: result.evidence.length
  };
}
var RULE_LEAK = "named by a failed consent-scoped rule";
var IDENTIFIER_LEAK = "identifiers sent while denied";
var IDENTIFIER_EARLY = "identifiers sent before an answer";
function namedLeaks(results) {
  const named = /* @__PURE__ */ new Map();
  for (const result of results) {
    if (result.pass || result.note !== void 0 && CANNOT_EVALUATE_NOTES.includes(result.note)) continue;
    let label;
    if (result.expectation === "builtin: deniedIdentifiers") label = IDENTIFIER_LEAK;
    else if (result.expectation === "builtin: earlyIdentifiers") label = IDENTIFIER_EARLY;
    else {
      const parsed = parseEntry3(result);
      if (parsed?.kind !== "mustNot" || !consentScoped(parsed.entry)) continue;
      label = RULE_LEAK;
    }
    for (const id of result.evidence) {
      const have = named.get(id);
      if (have !== IDENTIFIER_LEAK && !(have === IDENTIFIER_EARLY && label === RULE_LEAK)) named.set(id, label);
    }
  }
  return named;
}
var NO_LINK = "no link to a browser hit";
function judge2(hit, state, undecided, named, unlinked = false) {
  if (unlinked) {
    return hit.idFields === void 0 || hit.idFields.length > 0 ? { mark: "unchecked", label: `${NO_LINK}, consent state unknown` } : { mark: "full", label: NO_LINK };
  }
  const known = CONSENT_FIELDS.map((f) => state[f]).filter((v) => v !== "unknown");
  const denied = known.includes("denied");
  const granted = known.includes("granted");
  const idFields = hit.idFields;
  const flagged = (idFields ?? []).some((name) => identifierSignal(identifierClass(name, hit.vendor), state).value === "denied");
  if (flagged) return { mark: "leak", label: IDENTIFIER_LEAK };
  const why = named.get(hit.id);
  if (why) return { mark: "leak", label: why };
  if (denied && (hit.fieldsComplete === false || idFields === void 0)) return { mark: "unchecked", label: "body not fully recorded" };
  if (denied && granted) return { mark: "mixed", label: MIXED_HIT };
  if (denied) {
    return idFields.length > 0 ? { mark: "unchecked", label: "identifier names, consent signal unknown" } : { mark: "ping", label: "hit sent while denied, no identifiers recorded" };
  }
  if (granted) return { mark: "full", label: "" };
  if (undecided) return { mark: "early", label: "before an answer" };
  return { mark: "full", label: "consent state unknown" };
}
function segmentOf(verdicts2) {
  if (verdicts2.length === 0) return { mark: "nothing", label: "", hits: 0 };
  const hits = verdicts2.length;
  const has = (m) => verdicts2.some((v) => v.mark === m);
  const mark = WORST_FIRST.find(has);
  if ((mark === "full" || mark === "early") && has("full") && has("ping")) return { mark: "mixed", label: "granted and denied hits", hits };
  const own = verdicts2.filter((v) => v.mark === mark);
  let label = own.every((v) => v.label === own[0].label) ? own[0].label : "";
  if (!label && own.every((v) => v.label === IDENTIFIER_LEAK || v.label === IDENTIFIER_EARLY)) label = IDENTIFIER_LEAK;
  if (mark === "mixed") label = MIXED_HIT;
  return { mark, label, hits };
}
function hostOf5(url) {
  try {
    return new URL(url).host || void 0;
  } catch {
    return void 0;
  }
}
function flagViews(records) {
  const hostByRecord = /* @__PURE__ */ new Map();
  for (const r of records.requests) {
    const host = hostOf5(r.url);
    if (host) hostByRecord.set(r.id, host);
  }
  for (const h of records.hits) {
    const host = hostByRecord.get(h.requestId);
    if (host) hostByRecord.set(h.id, host);
  }
  const byKind = /* @__PURE__ */ new Map();
  for (const flag2 of records.flags) {
    const entry = byKind.get(flag2.kind) ?? { count: 0, hosts: /* @__PURE__ */ new Map(), details: [] };
    entry.count++;
    entry.details.push(flag2.detail);
    for (const id of flag2.recordIds) {
      const host = hostByRecord.get(id);
      if (host) entry.hosts.set(host, (entry.hosts.get(host) ?? 0) + 1);
    }
    byKind.set(flag2.kind, entry);
  }
  return [...byKind].map(([kind, { count: count2, hosts, details }]) => {
    const names = [...hosts.keys()].sort();
    return {
      kind,
      count: count2,
      hosts: names,
      ...kind === "platformHost" && { hostCounts: names.map((host) => ({ host, count: hosts.get(host) })) },
      ...kind === "undecodedPayload" && { details }
    };
  }).sort((a, b) => a.kind.localeCompare(b.kind));
}
var SKIP_REASONS = ["compressed or binary body", "body cut at 64 KiB", "net-log request with no body"];
function searchView(search) {
  const num = (re) => {
    const m = re.exec(search.detail)?.[1];
    return m === void 0 ? void 0 : Number(m);
  };
  return {
    forms: /\bas (plain text.+?)\. Searched:/.exec(search.detail)?.[1],
    requests: num(/Searched (\d+) requests?/),
    skipped: search.recordIds.length,
    reasons: SKIP_REASONS.map((reason) => ({ reason, count: num(new RegExp(`${reason} (\\d+)`)) ?? 0 })).filter((r) => r.count > 0)
  };
}
function routeSource(route) {
  const from = route.source.source === "identity" ? `identity ${route.source.name}` : `url param ${route.source.name}`;
  const via = route.hops.flatMap((h) => h.kind === "cookie" ? [`cookie ${h.name}`] : []);
  return [from, ...via].join(" via ");
}
function routeLine2(sources, route, requests) {
  const where2 = route.kind === "pageUrl" ? "page URL only" : route.kind;
  return `${sources.join(", ")}, field ${route.sink.field}, ${route.sink.transform} (${where2}), ${requests} request${requests === 1 ? "" : "s"}`;
}
function routesView(records, epochs, graceMs) {
  const search = records.flags.find((f) => f.kind === "canarySearch");
  if (!search) return void 0;
  const groups = /* @__PURE__ */ new Map();
  for (const flag2 of records.flags) {
    const route = flag2.route;
    if (flag2.kind !== "identifierRoute" || !route) continue;
    const request = records.requests.find((r) => r.id === route.sink.requestId);
    const epoch = request ? epochForHit(epochs, request.t, graceMs)?.label ?? "undecided" : "unknown";
    const judged = identifierRoute([search, flag2, ...epochs, ...records.requests, ...records.hits], graceMs);
    const stored = records.results.find((r) => r.expectation === "builtin: identifierRoute");
    const failing = judged !== void 0 && !judged.pass && (!stored || !stored.pass && stored.evidence.includes(route.sink.requestId));
    const verdict = !failing ? "PASS" : judged.severity === "warn" || stored?.severity === "warn" ? "WARN" : "FAIL";
    const key = JSON.stringify([route.sink.host, route.sink.field, route.sink.transform, route.kind, epoch, verdict]);
    let group = groups.get(key);
    if (!group) groups.set(key, group = { route, epoch, verdict, sources: [], requestIds: /* @__PURE__ */ new Set(), flags: 0 });
    const source = routeSource(route);
    if (!group.sources.includes(source)) group.sources.push(source);
    group.requestIds.add(route.sink.requestId);
    group.flags += 1;
  }
  const rows = [...groups.values()].map((g) => ({
    line: routeLine2(g.sources, g.route, g.requestIds.size),
    host: g.route.sink.host,
    epoch: g.epoch,
    verdict: g.verdict,
    flags: g.flags,
    requests: g.requestIds.size
  }));
  return { rows, search: searchView(search) };
}
function regionNameProblem(records, path) {
  const region = records.run.region;
  if (region === void 0 || REGION_NAME.test(region.name)) return void 0;
  return `${path} is from a region whose name is not a region name (${REGION_NAME_HINT}).`;
}
function buildReportModel(records) {
  const { run } = records;
  const graceMs = run.graceWindowMs ?? DEFAULT_GRACE_MS;
  const epochs = [...records.consentEpochs].sort((a, b) => a.startT - b.startT);
  const named = namedLeaks(records.results);
  const index = judgeIndex(records.hits, records.requests);
  const placed = records.hits.map((hit) => {
    const server = isServerHit(hit, index);
    const at = judgedAt(hit, index);
    const unlinked = at === void 0;
    const epoch = unlinked ? void 0 : epochForHit(epochs, at, graceMs);
    const state = effectiveConsentAt(hit, epochs, graceMs, index);
    const column = unlinked ? epochs.length : epoch ? epochs.indexOf(epoch) : -1;
    const probable = server && hit.via?.confidence === "probable";
    return { hit, state, column, server, unlinked, probable, verdict: judge2(hit, state, !unlinked && (!epoch || epoch.label === "undecided"), named, unlinked) };
  });
  const synthetic = epochs.length === 0 || placed.some((p) => p.column < 0);
  const offset = synthetic ? 1 : 0;
  const hasUnlinked = placed.some((p) => p.unlinked);
  const columns = [
    ...synthetic ? [{ label: "undecided", index: 0 }] : [],
    ...epochs.map((e, i) => ({ label: e.label, index: i + offset })),
    ...hasUnlinked ? [{ label: "unlinked", index: epochs.length + offset }] : []
  ];
  const vendors = [...new Set(records.hits.map((h) => h.vendor))].sort();
  const rows = vendors.flatMap(
    (vendor) => [false, true].flatMap((server) => {
      const own = placed.filter((p) => p.hit.vendor === vendor && p.server === server);
      if (own.length === 0) return [];
      return [
        {
          vendor,
          ...server && { server: true },
          hits: own.length,
          segments: columns.map((col) => {
            const here = own.filter((p) => p.column + offset === col.index);
            const segment = segmentOf(here.map((p) => p.verdict));
            const probable = here.filter((p) => p.probable).length;
            return probable > 0 ? { ...segment, probable } : segment;
          })
        }
      ];
    })
  );
  const serverHits = placed.filter((p) => p.server);
  const serverContainer = serverHits.length ? {
    hits: serverHits.length,
    exact: serverHits.filter((p) => !p.unlinked && !p.probable).length,
    probable: serverHits.filter((p) => p.probable && !p.unlinked).length,
    unlinked: serverHits.filter((p) => p.unlinked).length
  } : void 0;
  const version = run.recordSchemaVersion ?? 0;
  let fields2;
  if (version >= 2) {
    fields2 = vendors.map((vendor) => {
      const names = /* @__PURE__ */ new Set();
      for (const p of placed) {
        if (p.hit.vendor !== vendor || !CONSENT_FIELDS.some((f) => p.state[f] === "denied")) continue;
        for (const name of p.hit.fields ?? []) names.add(guardFieldName(name));
      }
      return { vendor, names: [...names].sort() };
    }).filter((v) => v.names.length > 0);
  }
  const routes2 = routesView(records, epochs, graceMs);
  return {
    header: {
      scenario: run.scenario,
      variant: run.variant,
      ...run.label !== void 0 && { label: run.label },
      runId: run.id,
      startedAt: new Date(run.startedAt).toISOString(),
      networkMode: run.networkMode,
      ...run.viewport && { viewport: `${run.viewport.width}x${run.viewport.height}` },
      ...run.region && { region: `${run.region.name} (${run.region.locale}, ${run.region.timezone})` },
      host: hostOf5(run.site) ?? "",
      pingwrightVersion: run.pingwrightVersion,
      schemaVersion: version
    },
    columns,
    rows,
    expectations: records.results.map(expectationView),
    flags: flagViews(records),
    fields: fields2,
    skippedFields: (records.steps ?? []).flatMap((s) => (s.skippedFields ?? []).map((selector) => ({ step: s.label, selector }))),
    ...serverContainer && { serverContainer },
    ...routes2 && { routes: routes2 }
  };
}

// packages/cli/src/summary.ts
var EVIDENCE_CAP = 5;
var PATH_EXAMPLES = 3;
var SANDBOX_PATH_EXAMPLES = 1;
var PURPOSE_ORDER = ["telemetry", "checkout", "payments", "cdn"];
var GROUPED_KINDS = /* @__PURE__ */ new Set(["unknownDestination", "firstPartySubdomain"]);
function maskCanaries(text2, canaries = []) {
  if (canaries.length === 0) return text2;
  const forms = [...canaryPool(canaries, null).forms].sort((a, b) => b[0].length - a[0].length);
  let out = text2;
  for (const [form, name] of forms) out = out.split(form).join(`(url param ${name})`);
  return out;
}
function countHits(hits, canaries = []) {
  const out = {};
  for (const hit of hits) {
    const events = out[hit.vendor] ??= {};
    const name = maskCanaries(hit.event ?? "(no event)", canaries);
    events[name] = (events[name] ?? 0) + 1;
  }
  return out;
}
function stateName(state) {
  const known = Object.values(state).filter((v) => v !== "unknown");
  if (known.length === 0) return "unknown";
  return known.every((v) => v === known[0]) ? known[0] : "mixed";
}
function testPaymentOf(records) {
  const payment = (records.steps ?? []).find((s) => s.payment)?.payment;
  return payment && { provider: payment.provider, host: new URL(records.run.site).hostname, testMode: payment.testMode ?? "marker" };
}
function notExactCounts(hits) {
  const out = {
    eventId: { none: 0, noMatch: 0, several: 0 },
    clientId: { noClientId: 0, noSameKeyHit: 0, severalSameKeyHits: 0, answeredBefore: 0, concurrentRequest: 0 }
  };
  for (const { linkMiss } of hits) {
    if (!linkMiss) continue;
    out.eventId[linkMiss.eventId] += 1;
    out.clientId[linkMiss.clientId] += 1;
  }
  return out;
}
function serverContainerOf(records) {
  const container = records.run.serverContainer;
  if (!container) return void 0;
  const index = judgeIndex(records.hits, records.requests);
  const sent = records.hits.filter((h) => isServerHit(h, index));
  const linked = sent.filter((h) => viaHitOf(h, index));
  const { serverjs, config, destination } = container.passThrough;
  return {
    calls: sent.length,
    exact: linked.filter((h) => h.via?.confidence === "exact").length,
    probable: linked.filter((h) => h.via?.confidence === "probable").length,
    unlinked: sent.length - linked.length,
    forwarded: serverjs + config + destination,
    notExact: notExactCounts(sent),
    ...container.error && { error: container.error },
    ...container.loaderUnwrapped && { loaderUnwrapped: container.loaderUnwrapped.requests },
    ...container.unrecorded && { unrecorded: { ...container.unrecorded } }
  };
}
function buildSummary(records, results, path, exceptions = []) {
  const testPayment = testPaymentOf(records);
  const serverContainer = serverContainerOf(records);
  const dataLayer = pushShapes({ steps: records.steps, dataLayerEvents: records.dataLayerEvents ?? [] });
  for (const step of dataLayer.steps) for (const shape of step.events) shape.event = maskCanaries(shape.event, records.run.canaries);
  const tags = summarizeTags(records.tagReports ?? [], expectedTagsOf(records.run));
  return {
    runId: records.run.id,
    ...records.run.label !== void 0 && { label: records.run.label },
    path,
    ...exceptions.length > 0 && { exceptions: [...exceptions] },
    pass: results.every((r) => r.pass),
    ok: results.every(passesGate),
    hits: countHits(records.hits, records.run.canaries),
    ...dataLayer.pushes > 0 && { dataLayer },
    ...tags && { tags },
    epochs: records.consentEpochs.map((e) => ({ label: e.label, state: stateName(e.state), startT: e.startT, endT: e.endT })),
    flags: records.flags.map((f) => ({ kind: f.kind, detail: redactFlagDetail(f.detail, f.kind) })),
    ...records.run.canaries && { canaries: [...records.run.canaries.map((c) => c.name), "email", "phone"] },
    ...testPayment && { testPayment },
    ...records.run.testServerContainer && { testServerContainer: true },
    ...serverContainer && { serverContainer },
    ...records.run.readOnly && { readOnly: {
      blocked: records.flags.filter((f) => f.kind === "readOnlyBlocked").reduce((n, f) => n + parseReadOnlyBlockedFlag(f).count, 0),
      answeredInPage: (records.requests ?? []).filter((r) => r.initiator === "unload" && r.outcome === "stubbed" && !["GET", "HEAD", "OPTIONS"].includes(r.method.toUpperCase())).length
    } },
    skippedFields: (records.steps ?? []).flatMap((s) => (s.skippedFields ?? []).map((selector) => ({ step: s.label, selector }))),
    results: results.map((r) => ({ expectation: r.expectation, pass: r.pass, message: r.message, ...r.note && { note: r.note }, evidence: r.evidence, severity: r.severity ?? "fail" }))
  };
}
function applyBaseline(summary, baseline) {
  summary.baseline = baseline;
  if (baseline.drift) {
    summary.pass = false;
    summary.ok = false;
  }
}
function passesGate(r) {
  return r.pass || r.severity === "warn";
}
function exitCodeFor(results) {
  return results.every(passesGate) ? 0 : 1;
}
var ROUTE_LINES = 5;
function formatFlags(flags2) {
  const lines = [];
  const groups = /* @__PURE__ */ new Map();
  let realData = 0;
  let realDataPush = 0;
  let routes2 = 0;
  for (const f of flags2) {
    if (f.kind === "identifierRoute") {
      routes2 += 1;
      if (routes2 <= ROUTE_LINES) lines.push(`  identifierRoute: ${f.detail}`);
      continue;
    }
    if (f.kind === "possibleRealData") {
      realData += 1;
      continue;
    }
    if (f.kind === "possibleRealDataPush") {
      realDataPush += 1;
      continue;
    }
    if (f.kind === "platformHost" && platformOf(f)) continue;
    const target = groupTarget(f);
    if (!target) {
      lines.push(`  ${f.kind}: ${f.detail}`);
      continue;
    }
    const { label, url } = target;
    const key = `${f.kind} ${label}`;
    const group = groups.get(key) ?? { kind: f.kind, host: label, count: 0, paths: /* @__PURE__ */ new Set() };
    group.count += 1;
    group.paths.add(url.pathname);
    groups.set(key, group);
  }
  for (const { kind, host, count: count2, paths } of groups.values()) {
    const shown2 = [...paths].slice(0, kind === "sandboxPageUrl" ? SANDBOX_PATH_EXAMPLES : PATH_EXAMPLES);
    const more = paths.size - shown2.length;
    lines.push(`  ${kind}: ${host} x${count2} (${shown2.join(", ")}${more > 0 ? ` and ${more} more` : ""})`);
  }
  if (routes2 > ROUTE_LINES) lines.push(`  ${routes2 - ROUTE_LINES} more routes in the record`);
  if (realData > 0) lines.push(`  possibleRealData: x${realData}`);
  if (realDataPush > 0) lines.push(`  possibleRealDataPush: x${realDataPush}`);
  lines.push(...platformHostLines(flags2));
  return lines;
}
var URL_TOKEN = /[a-z][a-z0-9+.-]*:\/\/\S+/gi;
var URL_PARTS = /^(?:(?:([a-z][a-z0-9+.-]*:)?\/\/)([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#.*)?$/is;
var RECEIVED_PAGE = /^(\S+ received )(.+)( as the page)$/s;
var PROSE_KINDS = /* @__PURE__ */ new Set(["possibleRealData", "possibleRealDataPush", "unloadGap", "netLogUnreadable", "serverContainerFailed", "dataLayerReassigned", "dataLayerNotHooked", "dataLayerIncomplete", "identifierRoute", "canarySearch", "vendorHostBlocked", "undecodedPayload"]);
var URL_AT_END = /^(.*?(?:\b[A-Z]+ |: ))((?:[a-z][a-z0-9+.-]*:)?\/\/.*|\/.*)$/s;
function queryName(pair) {
  const eq = pair.indexOf("=");
  return eq < 0 ? OTHER_NAME : guardFieldName(pair.slice(0, eq));
}
function redactUrl(raw) {
  const [, scheme = "", authority, path = "", query] = URL_PARTS.exec(raw);
  const origin = authority === void 0 ? "" : `${scheme}//${authority.slice(authority.lastIndexOf("@") + 1).replace(/\s/g, "")}`;
  const names = new Set((query ?? "").split("&").filter(Boolean).map(queryName));
  return `${origin}${maskValuePath(path.replace(/\s/g, "%20"), OTHER_NAME)}${names.size > 0 ? `?${[...names].join("&")}` : ""}`;
}
function redactFlagDetail(detail, kind) {
  const page2 = RECEIVED_PAGE.exec(detail);
  if (page2) return `${page2[1]}${redactUrl(page2[2])}${page2[3]}`;
  const tail = PROSE_KINDS.has(kind) ? null : URL_AT_END.exec(detail);
  if (tail) return `${tail[1]}${redactUrl(tail[2])}`;
  return detail.replace(URL_TOKEN, redactUrl);
}
function groupTarget(flag2) {
  if (GROUPED_KINDS.has(flag2.kind)) {
    const url = parseUrl2(/\s(\S+)$/.exec(flag2.detail)?.[1]);
    return url && { label: url.host, url };
  }
  if (flag2.kind === "sandboxPageUrl") {
    const match = /^(\S+) received (\S+) as the page$/.exec(flag2.detail);
    const url = parseUrl2(match?.[2]);
    return match && url ? { label: match[1], url } : void 0;
  }
  return void 0;
}
function parseUrl2(text2) {
  try {
    return text2 ? new URL(text2) : void 0;
  } catch {
    return void 0;
  }
}
function formatDuration2(ms) {
  const rounded = Math.round(ms);
  return rounded < 1e3 ? `${rounded} ms` : `${(ms / 1e3).toFixed(1)} s`;
}
var SERVER_CONTAINER_LIMITS = "  Not shown: Stape-only features, tags that need the hosting layer, unpublished workspaces, calls no decoder matched (flagged unknown)";
function rejectedSuffix(summary) {
  const result = summary.results.find((r) => r.expectation === "builtin: serverContainerRejected");
  const counts = result && !result.pass ? rejectedCounts(result.message) : null;
  return counts ? `; ${counts.rejected} of ${counts.counted} requests rejected` : "";
}
function serverContainerLines(summary) {
  const { serverContainer: c, testServerContainer } = summary;
  const head = testServerContainer ? "stand-in container (test seam)" : c?.error ? `failed (${c.error})` : "image ok";
  if (!c) return testServerContainer ? [`Server container: ${head}${rejectedSuffix(summary)}`] : [];
  const error = testServerContainer && c.error ? `, failed (${c.error})` : "";
  const calls = `${c.calls} vendor call${c.calls === 1 ? "" : "s"}, ${c.exact} linked exactly, ${c.probable} probable, ${c.unlinked} unlinked`;
  const loader = c.loaderUnwrapped ? `; ${c.loaderUnwrapped} Stape loader request${c.loaderUnwrapped === 1 ? "" : "s"} sent as their real path` : "";
  const late = c.unrecorded?.late ? `; ${c.unrecorded.late} call${c.unrecorded.late === 1 ? "" : "s"} after the recording stopped, not recorded` : "";
  const cut = c.unrecorded?.incomplete ? `; ${c.unrecorded.incomplete} call${c.unrecorded.incomplete === 1 ? "" : "s"} cut off before ${c.unrecorded.incomplete === 1 ? "it" : "they"} ${c.unrecorded.incomplete === 1 ? "was" : "were"} read` : "";
  return [`Server container: ${head}${error}; ${calls}; ${c.forwarded} request${c.forwarded === 1 ? "" : "s"} forwarded to Google${c.error ? "" : rejectedSuffix(summary)}${loader}${late}${cut}`, SERVER_CONTAINER_LIMITS];
}
var DATALAYER_EVENTS_SHOWN = 3;
function dataLayerLabelRank({ event, kind }) {
  const label = kind === "gtag" ? labelKind(event) : "event";
  if (label === "consent") return 1;
  if (label === "gtag") return 2;
  return event.startsWith("gtm.") ? 3 : 0;
}
function dataLayerLine({ pushes, steps }) {
  const ranks = /* @__PURE__ */ new Map();
  for (const shape of steps.flatMap((s) => s.events)) {
    if (shape.event !== NO_EVENT) ranks.set(shape.event, Math.min(ranks.get(shape.event) ?? Infinity, dataLayerLabelRank(shape)));
  }
  const events = [...ranks.keys()].sort((a, b) => ranks.get(a) - ranks.get(b) || (a < b ? -1 : a > b ? 1 : 0));
  const shown2 = events.slice(0, DATALAYER_EVENTS_SHOWN).join(", ");
  const list7 = events.length > 0 ? ` (${shown2}${events.length > DATALAYER_EVENTS_SHOWN ? ", \u2026" : ""})` : "";
  return `dataLayer: ${pushes} push${pushes === 1 ? "" : "es"}, ${events.length} event${events.length === 1 ? "" : "s"}${list7}; shapes in --json`;
}
var TAGS_SHOWN = 5;
function tagList(items) {
  return listWithMore(items, TAGS_SHOWN);
}
function tagsLine(key, entry) {
  if (!("fired" in entry)) return `Tags: no reports from ${key}. Install the reporter: ${entry.hint}`;
  const failed = entry.fired.filter((t) => Object.keys(t.statuses).some((s) => s !== "success"));
  const parts = [`${entry.fired.length} fired`];
  if (failed.length > 0) {
    const shown2 = failed.map((t) => `${tagLabel(t.id, t.name)}: ${Object.keys(t.statuses).filter((s) => s !== "success").join("/")}`);
    parts.push(`${failed.length} failed (${tagList(shown2)})`);
  }
  if (entry.notFired?.length) parts.push(`${entry.notFired.length} expected did not fire (${tagList(entry.notFired.map((t) => tagLabel(t.id, t.name)))})`);
  return `Tags ${key}: ${parts.join(", ")}`;
}
function formatSummary(summary) {
  const lines = [];
  if (summary.label !== void 0) lines.push(`Label: ${summary.label}`);
  if (summary.identityOut !== void 0) lines.push(`Identity file: ${summary.identityOut}`);
  const defaultsLine = formatDefaultsLine(summary.defaults);
  if (defaultsLine) lines.push(defaultsLine);
  if (summary.testPayment) {
    const { provider, host, testMode } = summary.testPayment;
    lines.push(`TEST PAYMENT: ${provider} on ${host} (test mode ${testMode === "declared" ? "declared" : "on page"})`);
  }
  if (summary.canaries) lines.push(`Canaries: ${summary.canaries.filter((n) => n !== "email" && n !== "phone").join(", ")} on the start URL; identity email and phone`);
  lines.push(...serverContainerLines(summary));
  if (summary.readOnly) {
    const { blocked, answeredInPage } = summary.readOnly;
    lines.push(`Read-only: ${blocked} write${blocked === 1 ? "" : "s"} blocked, ${answeredInPage} answered in the page.`);
  }
  lines.push("Hits");
  const vendors = Object.entries(summary.hits);
  if (vendors.length === 0) lines.push("  none");
  for (const [vendor, events] of vendors) {
    lines.push(`  ${vendor}: ${Object.entries(events).map(([e, n]) => `${e} x${n}`).join(", ")}`);
  }
  if (summary.dataLayer) lines.push(dataLayerLine(summary.dataLayer));
  for (const [container, entry] of Object.entries(summary.tags ?? {})) lines.push(tagsLine(container, entry));
  lines.push("Consent epochs");
  for (const e of summary.epochs) {
    const label = e.label === "withdrawn" && e.state ? `withdrawn, ${e.state}` : e.label;
    lines.push(`  ${label} (${e.endT === null ? "to end" : formatDuration2(e.endT - e.startT)})`);
  }
  lines.push("Flags");
  if (summary.flags.length === 0) lines.push("  none");
  lines.push(...formatFlags(summary.flags));
  if (summary.skippedFields?.length) {
    lines.push("Skipped fields");
    for (const step of new Set(summary.skippedFields.map((f) => f.step))) {
      lines.push(`  ${step}`);
      for (const f of summary.skippedFields) if (f.step === step) lines.push(`    SKIPPED FIELD ${f.selector} (not present)`);
    }
  }
  lines.push("Expectations");
  for (const r of summary.results) {
    lines.push(`  ${r.pass ? "PASS" : r.severity === "warn" ? "WARN" : "FAIL"} ${r.expectation}`);
    if (r.note && !(r.note === "noServerTagReports" && r.message?.startsWith(SERVER_CONTAINER_IDLE_MESSAGE))) lines.push(`       note: ${NOTE_TEXT[r.note]}`);
    const shown2 = r.pass ? hasNotJudgedNote(r) ? r.message : void 0 : r.message;
    if (shown2) lines.push(`       ${shown2}`);
    if (r.evidence.length) {
      const shown3 = r.evidence.slice(0, EVIDENCE_CAP);
      const more = r.evidence.length - shown3.length;
      lines.push(`       evidence: ${shown3.join(", ")}${more > 0 ? ` and ${more} more` : ""}`);
    }
  }
  if (summary.baseline) {
    const b = summary.baseline;
    lines.push(`Baseline: ${b.drift ? "drift" : "no drift"} (${b.added} added, ${b.removed} removed${countChangeText(b.countChanges)})`);
    for (const w of foldRunPathWarnings(b.warnings)) lines.push(`  Warning: ${w}`);
    for (const c of markBlockedRemovals(b.changes, blockedVendorsOf(summary.flags))) lines.push(`  ${c}`);
  }
  const failed = summary.results.filter((r) => !passesGate(r)).length;
  const warned = summary.results.filter((r) => !r.pass && passesGate(r)).length + (summary.baseline ? foldRunPathWarnings(summary.baseline.warnings).length : 0);
  const warnings = warned > 0 ? ` with ${warned} warning${warned === 1 ? "" : "s"}` : "";
  if (failed === 0 && summary.baseline?.drift) lines.push(`Result: fail (baseline drift)${warnings}`);
  else lines.push(failed === 0 ? `Result: pass${warnings}` : `Result: fail (${failed} of ${summary.results.length})${warnings}`);
  lines.push(`Record: ${summary.path}`);
  return lines.join("\n");
}
function platformOf(flag2) {
  const url = parseUrl2(/\s(\S+)$/.exec(flag2.detail)?.[1]);
  const entry = url && platformHostFor({ url: url.href });
  return url && entry ? { url, entry } : void 0;
}
function platformHostLines(flags2) {
  const byPlatform = /* @__PURE__ */ new Map();
  for (const f of flags2) {
    if (f.kind !== "platformHost") continue;
    const found = platformOf(f);
    if (!found) continue;
    const { url, entry } = found;
    const group = byPlatform.get(entry.platform) ?? { requests: 0, hosts: /* @__PURE__ */ new Set(), purposes: /* @__PURE__ */ new Map() };
    group.requests += 1;
    group.hosts.add(url.host);
    group.purposes.set(entry.purpose, (group.purposes.get(entry.purpose) ?? 0) + 1);
    byPlatform.set(entry.platform, group);
  }
  return [...byPlatform].map(([platform, { requests, hosts, purposes }]) => {
    const parts = PURPOSE_ORDER.filter((p) => purposes.has(p)).map((p) => `${p} ${purposes.get(p)}`);
    return `  platformHost: ${platform}, ${requests} ${requests === 1 ? "request" : "requests"} to ${hosts.size} ${hosts.size === 1 ? "host" : "hosts"} (${parts.join(", ")})`;
  });
}

// packages/cli/src/read-only.ts
var READ_ONLY_WITH_TEST_PAYMENT = "--read-only cannot be used with --allow-test-payment: a test payment submits a card form, which is a write.";
function readOnlyScenarioRefusal(scenario) {
  if (hasPayment(scenario)) return "a read-only run cannot play a payment step: it submits a card form, which is a write. Run without --read-only.";
  if (hasHandoff(scenario)) return "a read-only run cannot play a handoff step: a person acts in the page and the guard cannot judge what they submit. Run without --read-only.";
  return void 0;
}
var readOnlyNetworkRefusal = (mode) => `--read-only needs network mode "stub", not "${mode}": server and live runs send requests to hosts that the guard does not judge.`;
var READ_ONLY_COVERAGE = "Read-only run: HTTP requests with a method other than GET, HEAD or OPTIONS that a page sends are judged. Not judged: GET requests that change state on the store, traffic of a service worker, WebSocket and WebRTC messages, reports the browser sends on its own, and a page that works around the hooks.";

// packages/cli/src/run.ts
var MISSING_BROWSER = /Executable doesn't exist|playwright install/i;
function allRecords(records) {
  const { run, truncatedAtLine, ...rest } = records;
  void truncatedAtLine;
  return [run, ...Object.values(rest).flat()];
}
async function readGtmOverride(path, label = path) {
  let text2;
  try {
    text2 = await readFile5(path, "utf8");
  } catch (error) {
    throw new GtmOverrideError(`Cannot read ${label}: ${error instanceof Error ? error.code : "unknown error"}`);
  }
  let json;
  try {
    json = JSON.parse(text2);
  } catch {
    throw new GtmOverrideError(`${label} is not valid JSON`);
  }
  return parseGtmOverride(json);
}
async function readTrackerList(path) {
  let text2;
  try {
    text2 = await readFile5(path, "utf8");
  } catch (error) {
    throw new Error(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let json;
  try {
    json = JSON.parse(text2);
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
  try {
    return parseTrackerList(json);
  } catch (error) {
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
function idleContainerWarning(records, serverHosts) {
  const { run } = records;
  if (!run.serverContainer || run.serverContainer.error) return void 0;
  if (serverHostRequestCount(records.requests, serverHosts) > 0) return void 0;
  const many = serverHosts.length > 1;
  const reject = run.consentCell === "reject" ? ` ${REJECT_CELL_SENTENCE}` : "";
  return `No request reached the server container. No request to serverHosts (${serverHosts.join(", ")}) was routed to it. Check that the site still sends to ${many ? "those hosts" : "that host"}.${reject}`;
}
function siteHostServerEntry(serverHosts, siteUrl) {
  let siteHost;
  try {
    siteHost = bareHost(new URL(siteUrl).hostname);
  } catch {
    return void 0;
  }
  return serverHosts.find((entry) => {
    const parsed = parseServerHostEntry(entry);
    return parsed !== void 0 && parsed.prefix === void 0 && hostMatches(siteHost, [bareHost(parsed.host)]);
  });
}
function refuseSiteHostEntry(args, serverHosts, siteUrl, io) {
  if (!args.serverContainer) return false;
  const entry = siteHostServerEntry(serverHosts, siteUrl);
  if (entry === void 0) return false;
  io.stderr(
    `options.serverHosts lists the site host ${entry} without a path. --server-container would send every request to the site, the cart included, to the local container. Name the path the container is served under, such as ${entry}/path.
`
  );
  return true;
}
function resolveNetwork(args, parsed, io, configPath) {
  const where2 = configPath === void 0 ? "in the scenario" : `in the scenario or in ${configPath}`;
  const networkMode = args.network ?? parsed.options.network ?? "stub";
  if (networkMode !== "stub" && parsed.steps.some((s) => s.kind === "mutatePushes")) {
    io.stderr(`A mutatePushes step needs network mode "stub", not "${networkMode}": the step is for the recorded run of a test, where known vendor hits are answered by the recorder.
`);
    return void 0;
  }
  if (args.readOnly && networkMode !== "stub") {
    io.stderr(`${readOnlyNetworkRefusal(networkMode)}
`);
    return void 0;
  }
  const serverHosts = parsed.options.serverHosts ?? [];
  if (args.serverContainer && networkMode !== "server") {
    io.stderr(`--server-container needs --network server and options.serverHosts ${where2}: the hits to those hosts are what the container receives.
`);
    return void 0;
  }
  if (networkMode === "server") {
    if (serverHosts.length === 0) {
      io.stderr(`Network mode "server" needs options.serverHosts ${where2}: the hosts whose requests pass through, such as sgtm.example.com.
`);
      return void 0;
    }
  }
  if (args.netLog && networkMode !== "live") {
    io.stderr(`${NET_LOG_NEEDS_LIVE}
`);
    return void 0;
  }
  return networkMode;
}
function warnNetwork(args, parsed, io) {
  const networkMode = args.network ?? parsed.options.network ?? "stub";
  if (networkMode === "server") {
    const hosted = (parsed.options.serverHosts ?? []).filter((host) => !isLoopbackPattern(serverHostOf(host)));
    if (hosted.length) {
      io.stderr(
        args.serverContainer ? `Warning: server mode. Of the requests to ${hosted.join(", ")}, library loads and script, stylesheet, font and document loads reach the network. The other requests go to the local container.
` : `Warning: server mode. Requests to ${hosted.join(", ")} reach the network.
`
      );
    }
  }
  if (networkMode === "live") io.stderr("Warning: live mode. Hits reach real vendor accounts.\n");
}
async function prepareServerContainer(args, serverHosts, io, env = process.env) {
  if (!args.serverContainer) return null;
  const configSource = args.serverContainerConfig !== void 0 ? { kind: "file", path: args.serverContainerConfig } : { kind: "env" };
  try {
    const standIn = resolveStandInCommand(env, serverHosts);
    resolveUpstreamOrigin(env, serverHosts);
    if (standIn === void 0) {
      if (configSource.kind === "env" && !env[CONFIG_ENV]) {
        io.stderr(`--server-container needs the container config: give --server-container-config <file> or set ${CONFIG_ENV}.
`);
        return void 0;
      }
      loadContainerConfig(configSource, env);
    }
    const image = defaultServerContainerImage(readVersion(), env);
    if (standIn === void 0) await checkServerContainerHost({ image, env });
    return { configSource, image };
  } catch (error) {
    if (error instanceof ServerContainerError || error instanceof ServerContainerUsageError) {
      io.stderr(`${error.message}
`);
      return void 0;
    }
    throw error;
  }
}
function warnTestLoopbackHosted(io) {
  if (loopbackIsHostedForTests()) {
    io.stderr(`Warning: ${TEST_LOOPBACK_IS_HOSTED_ENV} is set. The fill, select and evaluate guards treat loopback hosts as hosted. This is for tests only.
`);
  }
}
function warnTestGtmOrigin(io) {
  const origin = parseTestGtmOrigin(process.env[TEST_GTM_ORIGIN_ENV]);
  if (origin) io.stderr(`Warning: ${TEST_GTM_ORIGIN_ENV} is set. gtm.js is fetched from ${origin}. This is for tests only.
`);
}
function storeCellSite(site) {
  return new URL(site).origin;
}
async function labelRecord(path, spec) {
  const { label, store, consentCell, variant, out, site, canaries } = spec;
  if (label === void 0 && store === void 0 && !variant && !canaries) return path;
  const text2 = await readFile5(path, "utf8");
  const newline = text2.indexOf("\n");
  const run = {
    ...JSON.parse(text2.slice(0, newline)),
    ...label !== void 0 && { label },
    ...store !== void 0 && { store, site: storeCellSite(site) },
    ...consentCell !== void 0 && { consentCell },
    ...canaries && { canaries },
    ...variant && { variant: variant.name }
  };
  await writeFile2(path, `${jsonText(run)}${text2.slice(newline)}`);
  if (!variant) return path;
  const target = join9(out, `${[variant.fileStem, consentCell, variant.name].filter(Boolean).join(".")}.jsonl`);
  await rename2(path, target);
  return target;
}
function markerNotDetected(message) {
  return /test mode not detected(?! \()/.test(message);
}
function declarationHint(spec, label) {
  if (!spec.testPayment) return void 0;
  const payments = spec.parsed.steps.flatMap((s) => s.kind === "payment" ? [s] : []);
  const failed = label === void 0 ? void 0 : payments.find((s) => s.label === label);
  const providers = failed ? [failed.value.provider] : [...new Set(payments.map((s) => s.value.provider))];
  const host = spec.testPayment.host;
  const hints = providers.filter((provider) => acceptsDeclaration(host, provider)).map((provider) => `{ "host": "${host}", "testMode": "${provider}" }`);
  if (hints.length === 0) return void 0;
  return `Declare it in ${testPaymentHostsPath()} with ${hints.join(" or ")} if this store is in test mode.`;
}
function queryNames(start) {
  const query = start.split("#")[0].split("?").slice(1).join("?");
  return query.split("&").map((pair) => {
    const raw = pair.split("=")[0].replace(/[\t\n\r]/g, "");
    try {
      return decodeURIComponent(raw.replace(/\+/g, " "));
    } catch {
      return raw;
    }
  });
}
function withCanaries(start, canaries) {
  const hash = start.indexOf("#");
  const base2 = hash < 0 ? start : start.slice(0, hash);
  const tail = hash < 0 ? "" : start.slice(hash);
  const added = canaries.map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("&");
  return `${base2}${base2.includes("?") ? /[?&]$/.test(base2) ? "" : "&" : "?"}${added}${tail}`;
}
var nameCanaries = maskCanaries;
async function scrubStepErrors(path, canaries) {
  const lines = (await readFile5(path, "utf8")).split("\n");
  const kept = lines.map((line, i) => i > 0 && line.startsWith('{"type":"step"') ? nameCanaries(line, canaries) : line);
  await writeFile2(path, kept.join("\n"));
}
function undeclaredInValues(text2, vars) {
  const found = [];
  const seen = /* @__PURE__ */ new Set();
  const walk2 = (value) => {
    for (const [, name] of value.matchAll(/\{(\w+)\}/g)) {
      if (!Object.hasOwn(vars, name) || seen.has(name)) continue;
      seen.add(name);
      const own = vars[name];
      for (const [, inner] of own.matchAll(/\{(\w+)\}/g)) {
        if (!Object.hasOwn(vars, inner) && !found.some(([v, n]) => v === name && n === inner)) found.push([name, inner]);
      }
      walk2(own);
    }
  };
  walk2(text2);
  return found;
}
async function executeRun(spec, rawIo, beforeRecord) {
  const { gtmOverride, variant } = spec;
  let parsed = spec.parsed;
  let canaries;
  let seed = spec.seed;
  let io = rawIo;
  const scrubber = gtmOverride ? new Scrubber(gtmOverride.gtmAuth) : void 0;
  if (scrubber) {
    io = { stdout: (t) => rawIo.stdout(scrubber.text(t)), stderr: (t) => rawIo.stderr(scrubber.text(t)) };
  }
  const failed = (error, code = 2) => {
    if (canaries) error = nameCanaries(error, canaries);
    io.stderr(error);
    return { code, error: scrubber ? scrubber.text(error) : error };
  };
  if (spec.readOnly) {
    const refusal = spec.testPayment ? READ_ONLY_WITH_TEST_PAYMENT : readOnlyScenarioRefusal(parsed);
    if (refusal) return failed(`${refusal}
`);
  }
  let filledStart = parsed.start;
  const places = [["start", parsed.start], ...parsed.steps.flatMap((s, i) => s.kind === "visit" ? [[`steps[${i}]`, s.value]] : [])];
  const undeclared = [];
  for (const [place, text2] of places) {
    try {
      const filled = fillVars(text2, parsed.vars);
      if (place === "start") filledStart = filled;
      for (const [variable, name] of undeclaredInValues(text2, parsed.vars)) undeclared.push(`${place}: variable ${variable} uses {${name}} but vars has no "${name}".
`);
    } catch (error) {
      if (!(error instanceof VarCycleError)) throw error;
      return failed(`${place}: ${error.message}. Break the cycle.
`);
    }
  }
  if (undeclared.length) return failed(undeclared.join(""));
  if (parsed.options.canaries) {
    const held = queryNames(filledStart);
    const taken = CANARY_NAMES.find((name) => held.includes(name));
    if (taken) return failed(`options.canaries: the start URL already holds the ${taken} parameter. Remove it from start, or turn canaries off.
`);
    seed ??= parsed.options.seed ?? Math.floor(Math.random() * 2 ** 31);
    canaries = canaryValues(seed, spec.consentCell);
    parsed = { ...parsed, start: withCanaries(filledStart, canaries) };
  }
  let records;
  let path;
  beforeRecord?.();
  try {
    const result = await recordScenario({
      networkMode: spec.network,
      serverHosts: parsed.options.serverHosts,
      outDir: spec.out,
      site: spec.site,
      scenario: spec.scenarioName,
      parsed,
      firstPartyHosts: parsed.options.firstPartyHosts,
      platformHosts: parsed.options.platformHosts,
      unloadGapIgnore: parsed.options.unloadGapIgnore,
      dataLayerNames: parsed.options.dataLayerNames,
      graceWindowMs: parsed.options.graceWindow ?? DEFAULT_GRACE_MS,
      seed,
      ...canaries && { canaries },
      headed: spec.headed,
      viewport: spec.viewport ?? parsed.options.viewport,
      ...spec.region && { region: spec.region },
      netLog: spec.netLog,
      autoconsent: spec.autoconsentRules.length ? { ruleFiles: spec.autoconsentRules } : void 0,
      gtmOverride,
      warn: (text2) => io.stderr(`Warning: ${text2}
`),
      trackerList: spec.trackers,
      ...spec.testPayment && { testPayment: spec.testPayment },
      ...spec.readOnly && { readOnly: true, ...parsed.options.readOnlyAllow && { readOnlyAllow: parsed.options.readOnlyAllow } },
      ...spec.serverContainer && { serverContainer: spec.serverContainer },
      userAgentOverride: process.env.TAGREEVE_TEST_USER_AGENT || void 0
    });
    records = result.records;
    path = result.path;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (MISSING_BROWSER.test(message)) return failed("Chromium is not installed. Run `tagreeve install-browser`.\n");
    const prefix = error instanceof GtmOverrideFailure ? "GTM override: " : error instanceof ServerContainerFailure ? "Server container: " : "";
    let text2 = `Run failed: ${prefix}${message}
`;
    const declareHint = spec.testPayment && markerNotDetected(message) && declarationHint(spec, error instanceof StepError ? error.label : void 0);
    if (declareHint) text2 += `${declareHint}
`;
    const written = (error instanceof StepError || error instanceof GtmOverrideFailure || error instanceof ServerContainerFailure) && error.run ? error.run.path : void 0;
    if (written) {
      const kept = await labelRecord(written, { ...spec, canaries });
      if (canaries) await scrubStepErrors(kept, canaries);
      text2 += `Record: ${kept}
`;
      return { ...failed(text2, error instanceof StepError && error.hitWaitTimeout ? 1 : 2), path: kept };
    }
    return failed(text2, error instanceof StepError && error.hitWaitTimeout ? 1 : 2);
  }
  path = await labelRecord(path, { ...spec, canaries });
  if (spec.label !== void 0) records.run.label = spec.label;
  if (spec.store !== void 0) {
    records.run.store = spec.store;
    records.run.site = storeCellSite(spec.site);
  }
  if (spec.consentCell !== void 0) records.run.consentCell = spec.consentCell;
  if (canaries) records.run.canaries = canaries;
  if (variant) records.run.variant = variant.name;
  const exceptions = [];
  let results = evaluate(allRecords(records), parsed, { exceptionReport: exceptions });
  for (const e of exceptions) if (e.expired) io.stderr(`Warning: the ${e.check} exception for ${e.host}${e.path ?? ""} (${e.source}) expired on ${e.until} and is not applied.
`);
  if (scrubber) results = scrubber.deep(results);
  await appendFile(path, results.map((r) => jsonLine(r)).join(""));
  const serverContainerWarning = idleContainerWarning(records, parsed.options.serverHosts ?? []);
  return { code: exitCodeFor(results), path, summary: buildSummary(records, results, path, exceptions), ...serverContainerWarning && { serverContainerWarning } };
}
async function loadConfigOrReport(flag2, io) {
  try {
    return { ok: true, loaded: await loadProjectConfig(flag2) };
  } catch (error) {
    if (!(error instanceof ProjectConfigLoadError)) throw error;
    io.stderr(`${error.message}
`);
    return { ok: false };
  }
}
async function runCommand(args, io) {
  if (args.readOnly && args.allowTestPayment !== void 0) {
    io.stderr(`${READ_ONLY_WITH_TEST_PAYMENT}
`);
    return 2;
  }
  if (args.allowTestPayment !== void 0 && args.site === void 0) {
    io.stderr(`${ALLOW_TEST_PAYMENT_NEEDS_SITE}
`);
    return 2;
  }
  if (args.identityOut !== void 0) {
    const problem = await checkIdentityOutPath(args.identityOut);
    if (problem) {
      io.stderr(`${problem}
`);
      return 2;
    }
  }
  const config = await loadConfigOrReport(args.config, io);
  if (!config.ok) return 2;
  const loaded = config.loaded;
  const site = args.site ?? loaded?.config.site;
  if (site === void 0) throw new UsageError(siteMissingMessage(loaded), "run");
  let text2;
  try {
    text2 = await readFile5(args.scenario, "utf8");
  } catch (error) {
    io.stderr(`Cannot read ${args.scenario}: ${error instanceof Error ? error.message : String(error)}
`);
    return 2;
  }
  const defaults = [];
  const trackerListPath = await resolveTrackerList(args.trackerList, defaults);
  const autoconsentRules = await resolveAutoconsentRules(args.autoconsentRules, defaults);
  let trackers = [];
  if (trackerListPath !== void 0) {
    try {
      trackers = await readTrackerList(trackerListPath);
    } catch (error) {
      io.stderr(`${error instanceof Error ? error.message : String(error)}
`);
      return 2;
    }
  }
  let parsed;
  try {
    parsed = parseScenario(text2, trackers.map((t) => t.vendor));
  } catch (error) {
    if (!(error instanceof ScenarioError)) throw error;
    io.stderr(`${args.scenario} is not a valid scenario:
${error.issues.map((i) => `  ${i}`).join("\n")}
`);
    return 2;
  }
  if (loaded) parsed.options = mergeOptions(loaded.config.options, parsed.options);
  for (const warning of parsed.warnings) io.stderr(`Warning: ${warning}
`);
  const undeclared = Object.keys(args.vars).filter((name) => !Object.hasOwn(parsed.vars, name));
  if (undeclared.length) {
    io.stderr(`--var ${undeclared.join(", ")} not declared in the scenario's vars. --var only overrides declared variables.
`);
    return 2;
  }
  parsed.vars = { ...parsed.vars, ...args.vars };
  const refusal = args.readOnly ? readOnlyScenarioRefusal(parsed) : void 0;
  if (refusal) {
    io.stderr(`${args.scenario}: ${refusal}
`);
    return 2;
  }
  const network = resolveNetwork(args, parsed, io, loaded?.path);
  if (!network) return 2;
  if (refuseSiteHostEntry(args, parsed.options.serverHosts ?? [], site, io)) return 2;
  const serverContainer = await prepareServerContainer(args, parsed.options.serverHosts ?? [], io);
  if (serverContainer === void 0) return 2;
  const gates = await checkTestPaymentGates(parsed, site, args.allowTestPayment);
  if (!gates.ok) {
    io.stderr(`${gates.error}
`);
    return 2;
  }
  const resolved = resolveRegion(args.region, loaded?.config.regions);
  if (!resolved.ok) {
    io.stderr(`${resolved.message}
`);
    return 2;
  }
  const region = resolved.region;
  let baseline;
  let baselinePath = args.baseline;
  if (args.baselineDefault) {
    baselinePath = `${DEFAULT_BASELINES}/${regionalBaselineName(baselineFileName(basename(args.scenario)), region?.name)}`;
    defaults.push({ setting: "baseline", path: baselinePath });
  }
  if (baselinePath !== void 0) {
    try {
      baseline = await readBaseline(baselinePath);
      const refusal2 = checkBaselineRegion(baseline, region?.name, baselinePath);
      if (refusal2) {
        io.stderr(`${refusal2}
`);
        return 2;
      }
    } catch (error) {
      if (!(error instanceof BaselineError)) throw error;
      io.stderr(`${error.message}
`);
      return 2;
    }
  }
  let gtmOverride;
  try {
    parseTestGtmOrigin(process.env[TEST_GTM_ORIGIN_ENV]);
    if (args.gtmOverride !== void 0) gtmOverride = await readGtmOverride(args.gtmOverride);
  } catch (error) {
    if (!(error instanceof GtmOverrideError)) throw error;
    io.stderr(`${error.message}
`);
    return 2;
  }
  warnTestGtmOrigin(io);
  warnTestLoopbackHosted(io);
  const { folder: out, notice } = await resolveRunFolder({ out: args.out, now: /* @__PURE__ */ new Date(), label: args.label, base: loaded?.config.out });
  if (notice) io.stderr(notice);
  await warnIfNotIgnored(out, io.stderr);
  const outcome = await executeRun(
    {
      parsed,
      scenarioName: basename(args.scenario),
      network,
      site,
      out,
      ...args.label !== void 0 && { label: args.label },
      seed: args.seed,
      headed: args.headed,
      viewport: args.viewport,
      ...region && { region },
      netLog: args.netLog,
      autoconsentRules,
      trackers,
      gtmOverride,
      ...gates.testPayment && { testPayment: gates.testPayment },
      ...args.readOnly && { readOnly: true },
      ...serverContainer && { serverContainer }
    },
    io,
    () => {
      warnNetwork(args, parsed, io);
      if (args.readOnly) io.stderr(`${READ_ONLY_COVERAGE}
`);
    }
  );
  if (outcome.serverContainerWarning) io.stderr(`Warning: ${outcome.serverContainerWarning}
`);
  let identityFailure;
  let finishedRecord;
  if (args.identityOut !== void 0 && outcome.path) {
    try {
      finishedRecord = readRun(outcome.path);
      await writeIdentityOut(args.identityOut, buildIdentityOut(await finishedRecord));
      if (outcome.summary) outcome.summary.identityOut = args.identityOut;
    } catch (error) {
      identityFailure = `Cannot write the identity file ${args.identityOut}: ${error.code ?? "unknown error"}.
`;
      if (!outcome.summary || args.json) {
        io.stderr(identityFailure);
        return 2;
      }
    }
  }
  if (!outcome.summary) return outcome.code;
  const listed = [...loaded?.defaultUsed ? [loaded.defaultUsed] : [], ...defaults];
  if (listed.length) outcome.summary.defaults = listed;
  let code = outcome.code === 1 ? 1 : 0;
  if (baseline && outcome.path) {
    const compared = await (finishedRecord ?? readRun(outcome.path)).then((r) => compareBaseline(baseline, r), (error) => {
      if (!identityFailure) throw error;
      return void 0;
    });
    if (compared) applyBaseline(outcome.summary, compared);
    if (outcome.summary.baseline?.drift) code = 1;
  }
  const output = args.json ? `${JSON.stringify(outcome.summary, null, 2)}
` : `${formatSummary(outcome.summary)}
`;
  io.stdout(gtmOverride ? new Scrubber(gtmOverride.gtmAuth).text(output) : output);
  if (identityFailure) {
    io.stderr(identityFailure);
    return 2;
  }
  return code;
}

// packages/cli/src/suite.ts
var MAX_CHANGE_LINES = 20;
var sleep = (ms) => new Promise((resolve5) => setTimeout(resolve5, ms));
var SCENARIO_EXTENSIONS = /* @__PURE__ */ new Set([".yml", ".yaml"]);
function suiteExitCode(cells) {
  return cells.some((c) => c.exitCode === 2) ? 2 : cells.some((c) => c.exitCode === 1) ? 1 : 0;
}
function statusOf(outcome) {
  const summary = outcome.summary;
  if (!summary) return "error";
  return !summary.ok ? "fail" : summary.pass ? "pass" : "warn";
}
function failedOf(outcome, status) {
  if (status !== "fail" && status !== "warn") return void 0;
  const severity = status === "fail" ? "fail" : "warn";
  const checks = /* @__PURE__ */ new Set();
  let rules = 0;
  for (const r of outcome.summary.results) {
    if (r.pass || r.severity !== severity) continue;
    const name = /^builtin: ([A-Za-z]+)$/.exec(r.expectation)?.[1];
    if (name) checks.add(name);
    else rules++;
  }
  return { rules, checks: [...checks] };
}
function cellText(cell) {
  if (cell.status === "error") return `ERROR (exit ${cell.exitCode})`;
  const label = cell.status.toUpperCase();
  const { rules = 0, checks = [] } = cell.failed ?? {};
  const drift = cell.baseline?.drift === true;
  const parts = [rules > 0 && `${rules} rule${rules === 1 ? "" : "s"}`, ...checks, drift && "baseline drift"].filter(Boolean);
  if (drift && parts.length === 1) return `${label} (baseline drift)`;
  return parts.length ? `${label}: ${parts.join(", ")}` : label;
}
function diffText(d) {
  if (!d) return "";
  const parts = [
    d.added && `+${d.added} added`,
    d.removed && `-${d.removed} removed`,
    d.changed && `${d.changed} changed`,
    d.flagsChanged && `${d.flagsChanged} flag change${d.flagsChanged === 1 ? "" : "s"}`
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "no change";
}
function cellName(cell) {
  return [cell.scenario, cell.labels.store, cell.labels.consent, cell.variant].filter(Boolean).join(" ");
}
var hitsText = (n) => n === 0 ? "0" : `${n} hit${n === 1 ? "" : "s"}`;
function vendorLines(matrix) {
  const lines = [];
  for (const entry of matrix) {
    if (matrix.length > 1) lines.push("", `${entry.scenario}${entry.store === void 0 ? "" : ` on ${entry.store}`}`);
    else lines.push("");
    for (const v of entry.vendors) {
      const parts = CONSENT_STATES.filter((state) => v.states[state]).map((state) => {
        const extra = state === "accept" ? 0 : v.notInAccept[state]?.fields.length ?? 0;
        const text2 = `${state} ${hitsText(v.states[state].hits)}`;
        return extra > 0 ? `${text2}, ${extra} field${extra === 1 ? "" : "s"} not in accept` : text2;
      });
      lines.push(`${v.vendor}: ${parts.join("; ")}`);
    }
  }
  return lines;
}
async function consentMatrixOf(cells, paths) {
  const entries = [];
  const keys = /* @__PURE__ */ new Map();
  for (const c of cells) {
    if (paths.has(c)) keys.set(JSON.stringify([c.scenario, c.labels.store]), { scenario: c.scenario, ...c.labels.store !== void 0 && { store: c.labels.store } });
  }
  for (const { scenario, store } of keys.values()) {
    const records = {};
    for (const c of cells) {
      const path = paths.get(c);
      if (path === void 0 || c.scenario !== scenario || c.labels.store !== store) continue;
      const state = c.labels.consent;
      (records[state] ??= []).push(await readRun(path));
    }
    entries.push({ scenario, ...store !== void 0 && { store }, ...stateTable(records) });
  }
  return entries;
}
function formatSuiteTable(manifest, dir, notCompared = /* @__PURE__ */ new Set(), blocked = /* @__PURE__ */ new Map()) {
  const [first, ...others] = manifest.variants;
  const scenarios = [...new Set(manifest.cells.map((c) => c.scenario))];
  const stores = manifest.stores.map((s) => s.name);
  const columns = manifest.consent ?? manifest.variants;
  const header = ["scenario", ...stores.length ? ["store"] : [], ...columns, ...manifest.consent ? [] : others.map((v) => `diff (${first} -> ${v})`)];
  const rows = scenarios.flatMap(
    (scenario) => (stores.length ? stores : [void 0]).map((store) => [
      scenario,
      ...store === void 0 ? [] : [store],
      ...columns.map(
        (column) => cellText(manifest.cells.find((c) => c.scenario === scenario && c.labels.store === store && (manifest.consent ? c.labels.consent === column : c.variant === column)))
      ),
      ...manifest.consent ? [] : others.map((v) => diffText(manifest.diffs.find((d) => d.scenario === scenario && d.store === store && d.to === v)))
    ])
  );
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cols) => cols.map((c, i) => i === cols.length - 1 ? c : c.padEnd(widths[i] + 3)).join("").trimEnd();
  const out = [line(header), ...rows.map(line)];
  out.push(...vendorLines(manifest.consentMatrix ?? []));
  const defaultsLine = formatDefaultsLine(manifest.defaults);
  if (defaultsLine) out.push("", defaultsLine);
  const records = manifest.cells.filter((c) => c.record);
  if (records.length) out.push("", "Records", ...records.map((c) => `  ${cellName(c)}: ${join10(dir, c.record)}`));
  const drifted = manifest.cells.filter((c) => c.baseline?.drift);
  if (drifted.length) {
    out.push("", "Baseline drift");
    for (const c of drifted) {
      const b = c.baseline;
      out.push(`  ${cellName(c)}: ${b.file}: ${b.added} added, ${b.removed} removed${countChangeText(b.countChanges)}`);
      const changes = b.changes ?? [];
      out.push(...markBlockedRemovals(changes.slice(0, MAX_CHANGE_LINES), blocked.get(c) ?? /* @__PURE__ */ new Set()).map((l) => `    ${l}`));
      if (changes.length > MAX_CHANGE_LINES) out.push(`    and ${changes.length - MAX_CHANGE_LINES} more`);
    }
  }
  const unfinished = manifest.cells.filter((c) => c.exitCode === 2);
  if (unfinished.length) {
    out.push("", "Errors", ...unfinished.map((c) => `  ${cellName(c)}: run did not finish (exit 2), ${c.record ? `details in ${join10(dir, c.record)}` : "details in the stderr above"}${notCompared.has(c) ? ", baseline not compared" : ""}`));
  }
  out.push("", `Manifest: ${join10(dir, "suite.json")}`);
  return `${out.join("\n")}
`;
}
async function scan3(dir, trackers, configOptions, io) {
  let names;
  try {
    const entries = await readdir3(dir, { withFileTypes: true });
    names = entries.filter((e) => e.isFile() && SCENARIO_EXTENSIONS.has(extname(e.name))).map((e) => e.name).sort();
  } catch (error) {
    io.stderr(`Cannot read ${dir}: ${error instanceof Error ? error.code : "unknown error"}
`);
    return void 0;
  }
  if (!names.length) {
    io.stderr(`${dir} has no .yml or .yaml scenario files
`);
    return void 0;
  }
  const loaded = [];
  const problems = [];
  const seen = /* @__PURE__ */ new Set();
  for (const file of names) {
    const name = basename2(file, extname(file));
    if (seen.has(name)) problems.push(`${file}: another file has the scenario name "${name}"`);
    seen.add(name);
    try {
      const parsed = parseScenario(await readFile6(join10(dir, file), "utf8"), trackers.map((t) => t.vendor));
      parsed.options = mergeOptions(configOptions, parsed.options);
      for (const warning of parsed.warnings) io.stderr(`Warning: ${file}: ${warning}
`);
      loaded.push({ name, parsed, handoff: hasHandoff(parsed), payment: hasPayment(parsed) });
    } catch (error) {
      if (!(error instanceof ScenarioError)) throw error;
      problems.push(`${file} is not a valid scenario:
${error.issues.map((i) => `    ${i}`).join("\n")}`);
    }
  }
  if (problems.length) {
    io.stderr(`${problems.map((p) => `  ${p}`).join("\n")}
`);
    return void 0;
  }
  return loaded;
}
async function readOverrides(args, io) {
  const overrides = /* @__PURE__ */ new Map();
  try {
    parseTestGtmOrigin(process.env[TEST_GTM_ORIGIN_ENV]);
    for (const variant of args.variants) {
      if (variant.file !== void 0) overrides.set(variant.name, await readGtmOverride(variant.file, `the override file of variant "${variant.name}"`));
    }
  } catch (error) {
    if (!(error instanceof GtmOverrideError)) throw error;
    io.stderr(`${error.message}
`);
    return void 0;
  }
  return overrides;
}
async function diffPairs(cells, variants2, stores, dir) {
  const diffs = [];
  const [first, ...others] = variants2;
  if (!others.length) return diffs;
  const recordOf = (scenario, store, variant) => cells.find((c) => c.scenario === scenario && c.labels.store === store && c.variant === variant)?.record;
  for (const scenario of [...new Set(cells.map((c) => c.scenario))]) {
    for (const store of stores.length ? stores : [void 0]) {
      const from = recordOf(scenario, store, first);
      if (!from) continue;
      const a = await readRun(join10(dir, from));
      for (const to of others) {
        const record = recordOf(scenario, store, to);
        if (!record) continue;
        const result = diffRuns(a, await readRun(join10(dir, record)));
        diffs.push({
          scenario,
          ...store !== void 0 && { store },
          from: first,
          to,
          added: result.added.length,
          removed: result.removed.length,
          changed: result.changed.length,
          flagsChanged: result.flags.filter((f) => !f.allowed).length
        });
      }
    }
  }
  return diffs;
}
function undeclaredVars(scenarios, vars) {
  return Object.keys(vars).filter((name) => !scenarios.some((s) => Object.hasOwn(s.parsed.vars, name)));
}
function scenarioFor(s, store, argVars, io) {
  const overrides = { ...store?.vars, ...argVars };
  const declared = Object.fromEntries(Object.entries(overrides).filter(([name]) => Object.hasOwn(s.parsed.vars, name)));
  const identity = { ...s.parsed.identity };
  if (store?.country !== void 0) {
    if (identity.country !== void 0 && identity.country !== store.country) {
      io.stderr(`Warning: ${s.name}: identity.country differs from the country of store "${store.name}". The store's country is used.
`);
    }
    identity.country = store.country;
  }
  return { ...s.parsed, vars: { ...s.parsed.vars, ...declared }, identity };
}
function checkConsentMatrix(scenarios, states) {
  for (const s of scenarios) {
    const own = ownConsentState(s.parsed);
    if (own === void 0) throw new UsageError(`${s.name}: --consent needs a consent step in every scenario. Its answer is the one the cells replace.`, "suite");
    if (own === "withdraw") throw new UsageError(`${s.name}: the first consent step is withdraw. --consent needs a first consent step of accept, reject or none.`, "suite");
    if (states.includes("withdraw") && s.parsed.options.withdrawWith === void 0) {
      throw new UsageError(`${s.name}: --consent with withdraw needs options.withdrawWith, the selector that opens the site's cookie settings.`, "suite");
    }
  }
}
async function loadStores(path, io) {
  if (path === void 0) return [];
  try {
    return await readStores(path);
  } catch (error) {
    if (!(error instanceof StoresError)) throw error;
    io.stderr(`${error.message}
`);
    return void 0;
  }
}
async function suiteCommand(args, io, deps = { run: executeRun }) {
  if (args.allowTestPayment !== void 0 && args.site === void 0 && args.stores === void 0) {
    throw new UsageError("--allow-test-payment needs --site or --stores on the command line. A default file never supplies the host a test payment runs on.", "suite");
  }
  const config = await loadConfigOrReport(args.config, io);
  if (!config.ok) return 2;
  const loaded = config.loaded;
  const defaults = [];
  const scenarioDir = args.dir ?? await defaultScenarioDir(defaults);
  if (scenarioDir === void 0) {
    const hint = args.baseline !== void 0 ? ` "${args.baseline}" was read as the baseline folder: put a bare --baseline last, or give <dir> before --baseline.` : "";
    throw new UsageError(`suite needs a scenario folder: give <dir> or create tagreeve/scenarios.${hint}`, "suite");
  }
  const trackerListPath = await resolveTrackerList(args.trackerList, defaults);
  const autoconsentRules = await resolveAutoconsentRules(args.autoconsentRules, defaults);
  let trackers = [];
  if (trackerListPath !== void 0) {
    try {
      trackers = await readTrackerList(trackerListPath);
    } catch (error) {
      io.stderr(`${error instanceof Error ? error.message : String(error)}
`);
      return 2;
    }
  }
  const configSite = args.site === void 0 && args.stores === void 0 ? loaded?.config.site : void 0;
  const site = args.site ?? configSite;
  let storesPath;
  if (site === void 0) {
    storesPath = args.stores ?? await defaultStores(defaults);
  } else if (configSite !== void 0 && await defaultStores([]) !== void 0) {
    throw new UsageError(`${loaded.path} sets site and ${DEFAULT_STORES} exists. Give --site or --stores to say which one to use.`, "suite");
  }
  if (site === void 0 && storesPath === void 0) {
    throw new UsageError("suite needs a site: give --site or --stores, or create tagreeve/stores.json.", "suite");
  }
  const stores = await loadStores(storesPath, io);
  if (!stores) return 2;
  const scenarios = await scan3(scenarioDir, trackers, loaded?.config.options ?? {}, io);
  if (!scenarios) return 2;
  if (args.consent) checkConsentMatrix(scenarios, args.consent);
  const undeclared = undeclaredVars(scenarios, args.vars);
  if (undeclared.length) {
    io.stderr(`--var ${undeclared.join(", ")} not declared in the vars of any scenario. --var only overrides declared variables.
`);
    return 2;
  }
  for (const store of stores) {
    const missing = undeclaredVars(scenarios, store.vars);
    if (missing.length) {
      io.stderr(`Store "${store.name}": var ${missing.join(", ")} not declared in the vars of any scenario. Store vars only override declared variables.
`);
      return 2;
    }
  }
  const isReadOnly = (store) => args.readOnly === true || store?.readOnly === true;
  const anyReadOnly = stores.length ? stores.some((store) => isReadOnly(store)) : isReadOnly(void 0);
  const networks = /* @__PURE__ */ new Map();
  for (const s of scenarios) {
    const network = resolveNetwork({ network: args.network, netLog: false, serverContainer: args.serverContainer, readOnly: anyReadOnly }, s.parsed, io, loaded?.path);
    if (!network) return 2;
    networks.set(s.name, network);
  }
  const serverHosts = [...new Set(scenarios.flatMap((s) => s.parsed.options.serverHosts ?? []))];
  const targets = stores.length ? stores.map((store) => ({ store, site: store.site })) : [{ store: void 0, site }];
  if (anyReadOnly) {
    if (args.allowTestPayment !== void 0) throw new UsageError(READ_ONLY_WITH_TEST_PAYMENT, "suite");
    for (const s of scenarios) {
      const refusal = readOnlyScenarioRefusal(s.parsed);
      if (refusal) throw new UsageError(`${s.name}: ${refusal}`, "suite");
    }
  }
  for (const s of scenarios) {
    for (const target of targets) {
      if (refuseSiteHostEntry(args, s.parsed.options.serverHosts ?? [], target.site, io)) return 2;
    }
  }
  const serverContainer = await prepareServerContainer(args, serverHosts, io);
  if (serverContainer === void 0) return 2;
  const overrides = await readOverrides(args, io);
  if (!overrides) return 2;
  warnTestGtmOrigin(io);
  warnTestLoopbackHosted(io);
  const allowedHost = args.allowTestPayment === void 0 ? void 0 : normalizeHost(args.allowTestPayment);
  const paymentKey = (scenario, store) => JSON.stringify([scenario, store?.name]);
  const testPayments = /* @__PURE__ */ new Map();
  if (args.withTestPayment && args.allowTestPayment !== void 0) {
    if (stores.length && scenarios.some((x) => x.payment) && !targets.some((t) => normalizeHost(new URL(t.site).hostname) === allowedHost)) {
      throw new UsageError(`--allow-test-payment ${allowedHost}: no store in the stores file has that host.`, "suite");
    }
    for (const s of scenarios.filter((x) => x.payment)) {
      for (const { store, site: site2 } of targets) {
        if (store && normalizeHost(new URL(site2).hostname) !== allowedHost) continue;
        const gates = await checkTestPaymentGates(s.parsed, site2, args.allowTestPayment);
        if (!gates.ok) {
          throw new UsageError(`${s.name}${store ? ` on ${store.name}` : ""}: ${gates.error}`, "suite");
        }
        if (gates.testPayment) testPayments.set(paymentKey(s.name, store), gates.testPayment);
      }
    }
  }
  const baselineDir = args.baseline ?? (args.baselineDefault ? DEFAULT_BASELINES : void 0);
  if (args.baselineDefault) defaults.push({ setting: "baseline", path: DEFAULT_BASELINES });
  const baselines = /* @__PURE__ */ new Map();
  const baselineFor = (scenario, store, variant) => baselineFileName(scenario, store?.name, variant);
  if (baselineDir !== void 0) {
    const missing = [];
    const invalid = [];
    const unreadable2 = [];
    const regional = [];
    const owners = /* @__PURE__ */ new Map();
    for (const s of scenarios) {
      for (const { store } of targets) {
        if (s.handoff && !args.withHandoff || s.payment && !testPayments.has(paymentKey(s.name, store))) continue;
        for (const variant of args.variants.map((v) => v.name)) {
          const file = baselineFor(s.name, store, variant);
          const owner = `${s.name}${store ? ` on ${store.name}` : ""} (${variant})`;
          const first = owners.get(file);
          if (first !== void 0) {
            if (first !== owner) throw new UsageError(`${first} and ${owner} both use the baseline file ${file}. Rename a scenario so the file names differ.`, "suite");
            continue;
          }
          owners.set(file, owner);
          try {
            const read = await readBaseline(join10(baselineDir, file));
            if (read.region !== void 0) {
              regional.push(`${join10(baselineDir, file)} is a baseline for region ${read.region}. suite runs without a region and takes no regional baseline.`);
              continue;
            }
            baselines.set(file, read);
          } catch (error) {
            if (!(error instanceof BaselineError)) throw error;
            if (error.code === "missing") missing.push(join10(baselineDir, file));
            else if (error.code === "unreadable") unreadable2.push(error.message);
            else invalid.push(error.message);
          }
        }
      }
    }
    if (missing.length || invalid.length || unreadable2.length || regional.length) {
      const lines = [...missing.length ? ["Baseline files missing:", ...missing.map((m) => `  ${m}`)] : [], ...invalid, ...unreadable2, ...regional];
      const hints = [
        ...missing.length ? ['Save missing files with "tagreeve baseline save <record>".'] : [],
        ...invalid.length ? ['Fix an invalid file, or save it again with "tagreeve baseline save <record>".'] : [],
        ...unreadable2.length ? ["Make the unreadable files readable."] : [],
        ...regional.length ? ["Give suite a folder of plain baselines."] : [],
        "Or run the suite without --baseline."
      ];
      io.stderr(`${lines.join("\n")}
${hints.join(" ")}
`);
      return 2;
    }
  }
  const id = `suite_${ulid()}`;
  const { folder: outFolder, notice } = await resolveRunFolder({ out: args.out, now: /* @__PURE__ */ new Date(), label: args.label, base: loaded?.config.out });
  if (notice) io.stderr(notice);
  await warnIfNotIgnored(outFolder, io.stderr);
  const dir = join10(outFolder, id);
  await mkdir2(dir, { recursive: true });
  const startedAt = Date.now();
  const variants2 = args.variants.map((v) => v.name);
  const cells = [];
  const recordPaths = /* @__PURE__ */ new Map();
  const notCompared = /* @__PURE__ */ new Set();
  const blockedVendors = /* @__PURE__ */ new Map();
  const states = args.consent ?? [void 0];
  const combos = states.flatMap((state) => variants2.map((variant) => ({ state, variant })));
  let ranCells = 0;
  const warned = /* @__PURE__ */ new Set();
  let readOnlyNoted = false;
  const ordered = [...scenarios.filter((s) => !s.handoff), ...scenarios.filter((s) => s.handoff)];
  for (const s of ordered) {
    const seed = args.seed ?? s.parsed.options.seed ?? Math.floor(Math.random() * 2 ** 31);
    for (const { store, site: site2 } of targets) {
      const key = paymentKey(s.name, store);
      const scenarioOfStore = scenarioFor(s, store, args.vars, io);
      for (const { state, variant } of combos) {
        const parsed = state ? withConsent(scenarioOfStore, state) : scenarioOfStore;
        const skippedRules = state && state !== ownConsentState(scenarioOfStore) ? ruleCount(scenarioOfStore) : 0;
        const cell = { scenario: s.name, variant, labels: { ...store && { store: store.name }, ...state && { consent: state } } };
        if (s.handoff && !args.withHandoff) {
          cells.push({ ...cell, status: "skipped", exitCode: 0 });
          continue;
        }
        if (s.payment && !testPayments.has(key)) {
          cells.push({ ...cell, status: "skipped", exitCode: 0 });
          continue;
        }
        if (args.pause && ranCells > 0) {
          io.stderr(`Pausing ${args.pause.text} before ${cellName(cell)}.
`);
          await (deps.sleep ?? sleep)(args.pause.ms);
        }
        ranCells++;
        io.stderr(`Running ${s.name}${store ? ` on ${store.name}` : ""}${state ? ` with consent ${state}` : ""} (${variant})
`);
        const outcome = await deps.run(
          {
            parsed,
            scenarioName: s.name,
            network: networks.get(s.name),
            site: site2,
            out: dir,
            ...args.label !== void 0 && { label: args.label },
            ...store && { store: store.name },
            ...state && { consentCell: state },
            seed,
            headed: false,
            viewport: args.viewport,
            netLog: false,
            autoconsentRules: [...autoconsentRules, ...store?.autoconsentRules ? [store.autoconsentRules] : []],
            trackers,
            gtmOverride: overrides.get(variant),
            ...serverContainer && { serverContainer },
            ...testPayments.has(key) && { testPayment: testPayments.get(key) },
            ...isReadOnly(store) && { readOnly: true },
            variant: { name: variant, fileStem: store ? `${s.name}.${store.name}` : s.name }
          },
          io,
          () => {
            if (isReadOnly(store) && !readOnlyNoted) {
              readOnlyNoted = true;
              io.stderr(`${READ_ONLY_COVERAGE}
`);
            }
            if (warned.has(s.name)) return;
            warned.add(s.name);
            warnNetwork({ network: args.network, serverContainer: args.serverContainer }, s.parsed, io);
          }
        );
        for (const f of outcome.summary?.flags ?? []) {
          if (f.kind === "vendorHostBlocked" || f.kind === "undecodedPayload") io.stderr(`Warning: ${cellName(cell)}: ${f.detail}
`);
        }
        if (outcome.serverContainerWarning) io.stderr(`Warning: ${cellName(cell)}: ${outcome.serverContainerWarning}
`);
        let status = statusOf(outcome);
        let failed = failedOf(outcome, status);
        let exitCode = outcome.code;
        let compared;
        const expected = baselines.get(baselineFor(s.name, store, variant));
        if (expected && status !== "error" && outcome.path) {
          const result = compareBaseline(expected, await readRun(outcome.path));
          for (const warning of foldPathWarnings(result.warnings)) io.stderr(`Warning: ${cellName(cell)}: ${warning}
`);
          compared = { file: baselineFor(s.name, store, variant), drift: result.drift, added: result.added, removed: result.removed, countChanges: result.countChanges, changes: result.changes, ...result.optionalMissing && { optionalMissing: result.optionalMissing }, ...result.serverContainer && { serverContainer: result.serverContainer } };
          if (result.drift) {
            if (status === "warn") failed = void 0;
            status = "fail";
            if (exitCode === 0) exitCode = 1;
          }
        }
        const done = { ...cell, status, exitCode, ...skippedRules > 0 && { rulesSkipped: skippedRules }, ...failed && { failed }, ...outcome.path && { record: basename2(outcome.path) }, ...compared && { baseline: compared } };
        if (expected && status === "error") notCompared.add(done);
        const vendors = blockedVendorsOf(outcome.summary?.flags ?? []);
        if (vendors.size > 0) blockedVendors.set(done, vendors);
        if (outcome.path) recordPaths.set(done, outcome.path);
        cells.push(done);
      }
    }
  }
  const storeNames = stores.map((st) => st.name);
  const position = (c) => ((scenarios.findIndex((s) => s.name === c.scenario) * Math.max(storeNames.length, 1) + Math.max(storeNames.indexOf(c.labels.store ?? ""), 0)) * states.length + Math.max(states.indexOf(c.labels.consent), 0)) * variants2.length + variants2.indexOf(c.variant);
  cells.sort((a, b) => position(a) - position(b));
  const listed = [...loaded?.defaultUsed ? [loaded.defaultUsed] : [], ...defaults];
  const manifest = {
    suiteSchemaVersion: 3,
    id,
    ...args.label !== void 0 && { label: args.label },
    startedAt,
    site: new URL(targets[0].site).origin,
    stores: stores.map((st) => ({ name: st.name, site: new URL(st.site).origin })),
    variants: variants2,
    ...args.consent && { consent: args.consent },
    cells,
    ...args.consent && { consentMatrix: await consentMatrixOf(cells, recordPaths) },
    diffs: await diffPairs(cells, variants2, storeNames, dir),
    exitCode: suiteExitCode(cells),
    ...listed.length > 0 && { defaults: listed }
  };
  await writeFile3(join10(dir, "suite.json"), `${JSON.stringify(manifest, null, 2)}
`);
  io.stdout(args.json ? `${JSON.stringify(manifest, null, 2)}
` : formatSuiteTable(manifest, dir, notCompared, blockedVendors));
  return manifest.exitCode;
}

// packages/cli/src/report/names.ts
function vendorLabel(key) {
  const name = vendorName(key);
  return name === key ? key : `${name} (${key})`;
}
var byVendorName = (a, b) => vendorName(a).localeCompare(vendorName(b)) || a.localeCompare(b);
function rowLabel(row) {
  return row.server ? `${vendorLabel(row.vendor)}, sent by the server container` : vendorLabel(row.vendor);
}

// packages/cli/src/report/verdict.ts
function emptyFindings() {
  return { hits: /* @__PURE__ */ new Map(), identifiers: /* @__PURE__ */ new Map(), failed: 0, warned: 0, failedChecks: /* @__PURE__ */ new Map(), warnedChecks: /* @__PURE__ */ new Map(), unchecked: 0, unlinkedServerHits: 0, probableServerHits: 0 };
}
function addFindings(into, model) {
  into.unlinkedServerHits += model.serverContainer?.unlinked ?? 0;
  into.probableServerHits += model.serverContainer?.probable ?? 0;
  const namedHere = /* @__PURE__ */ new Set();
  for (const row of model.rows) {
    row.segments.forEach((segment, i) => {
      if (segment.mark !== "leak") return;
      const target = segment.label === IDENTIFIER_LEAK || segment.label === IDENTIFIER_EARLY ? into.identifiers : into.hits;
      if (segment.label === IDENTIFIER_LEAK) namedHere.add("deniedIdentifiers");
      if (segment.label === IDENTIFIER_EARLY) namedHere.add("earlyIdentifiers");
      const label = model.columns[i].label;
      const vendors = target.get(label) ?? /* @__PURE__ */ new Set();
      vendors.add(row.vendor);
      target.set(label, vendors);
    });
  }
  const failedHere = /* @__PURE__ */ new Set();
  const warnedHere = /* @__PURE__ */ new Set();
  for (const e of model.expectations) {
    if (e.status === "CANNOT EVALUATE") into.unchecked++;
    else if (e.status === "FAIL" || e.status === "WARN") {
      const failing = e.status === "FAIL";
      if (e.kind === "builtin") {
        const name = e.text.replace(/^builtin: /, "");
        if (!namedHere.has(name)) (failing ? failedHere : warnedHere).add(name);
      } else if (failing) into.failed++;
      else into.warned++;
    }
  }
  for (const name of failedHere) into.failedChecks.set(name, (into.failedChecks.get(name) ?? 0) + 1);
  for (const name of warnedHere) into.warnedChecks.set(name, (into.warnedChecks.get(name) ?? 0) + 1);
}
function list6(names) {
  const all = [...names].sort(byVendorName).map(vendorName);
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}
var plural3 = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function checkParts(checks, verb, inRuns) {
  return [...checks].sort(([a], [b]) => a.localeCompare(b)).map(([name, runs]) => `built-in check ${name} ${verb}${inRuns ? ` in ${plural3(runs, "run")}` : ""}`);
}
function findingsSentence(f, inRuns = false) {
  const parts = [];
  for (const [label, vendors] of [...f.hits].sort(([a], [b]) => a.localeCompare(b))) parts.push(`${list6(vendors)} ${vendors.size === 1 ? "sends" : "send"} hits in the ${label} state`);
  for (const [label, vendors] of [...f.identifiers].sort(([a], [b]) => a.localeCompare(b))) parts.push(`identifiers go out to ${list6(vendors)} in the ${label} state`);
  if (parts.length === 0 && f.unchecked === 0) parts.push("no leaks");
  if (f.failed > 0) parts.push(`${plural3(f.failed, "rule")} failed`);
  parts.push(...checkParts(f.failedChecks, "failed", inRuns));
  if (f.unchecked > 0) parts.push(`${plural3(f.unchecked, "expectation")} could not be checked`);
  if (f.warned > 0) parts.push(`${plural3(f.warned, "rule")} warned`);
  parts.push(...checkParts(f.warnedChecks, "warned", inRuns));
  if (f.unlinkedServerHits > 0) parts.push(`${plural3(f.unlinkedServerHits, "server container hit")} could not be linked to a browser hit`);
  if (f.probableServerHits > 0) parts.push(`${plural3(f.probableServerHits, "server container hit")} placed by a probable link`);
  return parts.join("; ");
}
function runVerdict(model) {
  const findings = emptyFindings();
  addFindings(findings, model);
  return `Verdict: ${findingsSentence(findings)}.`;
}

// packages/cli/src/report/render.ts
var CSP = "default-src 'none'; style-src 'unsafe-inline'";
var ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function escapeHtml(text2) {
  return text2.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}
var MARK_NAME = {
  full: "full",
  ping: "ping",
  nothing: "nothing",
  leak: "leak",
  unchecked: "unchecked",
  mixed: "mixed",
  early: "early"
};
var LEGEND = {
  full: "hits sent with every known signal granted, or with no consent signal known after an answer",
  early: "hit sent before the person answered, with no consent default set",
  ping: "hit sent while denied, no identifiers recorded",
  nothing: "no hit",
  leak: "identifier names sent while their signal was denied or before any answer, or named by a failed consent-scoped mustNot",
  unchecked: "denied, but the body was not fully recorded, or identifier names whose consent signal is unknown, so the hit cannot be called clean",
  mixed: "some signals denied, or granted and denied hits in one segment"
};
var GLYPHS = {
  full: '<circle cx="7" cy="7" r="5.5" fill="currentColor"/>',
  ping: '<circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="2"/>',
  nothing: '<line x1="2" y1="7" x2="12" y2="7" stroke="currentColor" stroke-width="2"/>',
  leak: '<polygon points="7,1 13,13 1,13" fill="currentColor"/>',
  unchecked: '<polygon points="7,1 13,7 7,13 1,7" fill="none" stroke="currentColor" stroke-width="2"/>',
  early: '<polygon points="1,1 13,1 7,13" fill="none" stroke="currentColor" stroke-width="2"/>',
  mixed: '<path d="M7 1.5a5.5 5.5 0 0 0 0 11z" fill="currentColor"/><circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/>'
};
function glyph(mark) {
  return `<svg class="glyph" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">${GLYPHS[mark]}</svg>`;
}
function segmentCell(segment) {
  const label = segment.label ? `<span class="why">${escapeHtml(segment.label)}</span>` : "";
  const count2 = segment.hits ? `<span class="count">${segment.hits} hit${segment.hits === 1 ? "" : "s"}${segment.probable ? `, ${segment.probable} by probable link` : ""}</span>` : "";
  return `<td class="m-${segment.mark}">${glyph(segment.mark)}<span class="name">${MARK_NAME[segment.mark]}</span>${count2}${label}</td>`;
}
var SERVER_CAVEAT = "Server container rows show what the local container sent on. Stape-only features, tags that need the hosting layer, unpublished workspaces and calls that no decoder matched are not shown. Hits with no link to a browser hit are in the unlinked column.";
function timeline(model) {
  if (model.rows.length === 0) return '<p class="empty">No vendor hits were recorded.</p>';
  const head = model.columns.map((c) => `<th scope="col">${escapeHtml(c.label)}</th>`).join("");
  const body = [...model.rows].sort((a, b) => byVendorName(a.vendor, b.vendor) || Number(a.server ?? false) - Number(b.server ?? false)).map((row) => `<tr><th scope="row">${escapeHtml(rowLabel(row))}</th>${row.segments.map(segmentCell).join("")}</tr>`).join("");
  const legend = Object.keys(LEGEND).map((m) => `<li class="m-${m}">${glyph(m)}<strong>${m}</strong> ${escapeHtml(LEGEND[m])}</li>`).join("");
  const server = model.serverContainer ? `<p class="empty">${escapeHtml(SERVER_CAVEAT)}</p>` : "";
  return `<div class="scroll"><table class="timeline"><thead><tr><th scope="col">Vendor</th>${head}</tr></thead><tbody>${body}</tbody></table></div><ul class="legend">${legend}</ul>${server}`;
}
function expectation(e) {
  const status = e.status.toLowerCase().replace(" ", "-");
  const evidence = e.evidenceCount ? `<span class="evidence">evidence: ${e.evidence.map(escapeHtml).join(", ")}${e.evidenceCount > e.evidence.length ? ` and ${e.evidenceCount - e.evidence.length} more` : ""} (${e.evidenceCount})</span>` : "";
  const note = e.note ? `<span class="note">${escapeHtml(e.note)}</span>` : "";
  const message = e.message ? `<span class="note">${escapeHtml(e.message)}</span>` : "";
  const severity = e.severity ? `<span class="severity">on failure: ${escapeHtml(e.severity)}</span>` : "";
  return `<li class="s-${status}"><span class="status">${escapeHtml(e.status)}</span><code>${escapeHtml(e.text)}</code>${severity}${note}${message}${evidence}</li>`;
}
function expectations(model) {
  if (model.expectations.length === 0) return '<p class="empty">The scenario has no expectations.</p>';
  return `<ul class="results">${model.expectations.map(expectation).join("")}</ul>`;
}
function flagHosts(f) {
  if (f.details) {
    const items2 = f.details.map((d) => `<li>${escapeHtml(redactFlagDetail(d, "undecodedPayload"))}</li>`).join("");
    return `<details><summary>${f.details.length} ${f.details.length === 1 ? "flag" : "flags"}</summary><ul>${items2}</ul></details>`;
  }
  if (!f.hostCounts) return f.hosts.map(escapeHtml).join(", ");
  const items = f.hostCounts.map((h) => `<li>${escapeHtml(h.host)}: ${h.count}</li>`).join("");
  return `<details><summary>${f.hostCounts.length} ${f.hostCounts.length === 1 ? "host" : "hosts"}</summary><ul>${items}</ul></details>`;
}
function flags(model) {
  if (model.flags.length === 0) return '<p class="empty">No flags.</p>';
  const rows = model.flags.map((f) => `<tr><td>${escapeHtml(f.kind)}</td><td>${f.count}</td><td>${flagHosts(f)}</td></tr>`).join("");
  return `<div class="scroll"><table><thead><tr><th scope="col">Kind</th><th scope="col">Count</th><th scope="col">Hosts</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
function fields(model) {
  if (!model.fields) return `<p class="empty">not recorded (record schema version ${model.header.schemaVersion})</p>`;
  if (model.fields.length === 0) return '<p class="empty">No hit was sent while a signal was denied.</p>';
  const items = [...model.fields].sort((a, b) => byVendorName(a.vendor, b.vendor)).map((v) => `<li><strong>${escapeHtml(vendorLabel(v.vendor))}</strong> ${v.names.map((n) => `<code>${escapeHtml(n)}</code>`).join(" ")}</li>`).join("");
  return `<ul class="fields">${items}</ul>`;
}
function skippedFields(model, level) {
  if (model.skippedFields.length === 0) return "";
  const items = model.skippedFields.map((f) => `<li>${escapeHtml(f.step)}: SKIPPED FIELD <code>${escapeHtml(f.selector)}</code> (not present)</li>`).join("");
  return `
<${level}>Skipped fields</${level}>
<ul class="fields">${items}</ul>`;
}
var VERDICT_CLASS = { PASS: "full", WARN: "ping", FAIL: "leak" };
function routes(model) {
  if (!model.routes) return "";
  const { rows, search } = model.routes;
  const table = rows.length === 0 ? '<p class="empty">No planted value was found in a request to a non-first-party host.</p>' : `<div class="scroll"><table><thead><tr><th scope="col">Route</th><th scope="col">Sink host</th><th scope="col">Epoch at sink</th><th scope="col">Verdict</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${escapeHtml(r.line)}</td><td>${escapeHtml(r.host)}</td><td>${escapeHtml(r.epoch)}</td><td class="m-${VERDICT_CLASS[r.verdict]}"><strong>${r.verdict}</strong></td></tr>`).join("")}</tbody></table></div>`;
  const plural4 = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const reasons = search.reasons.length ? ` (${search.reasons.map((r) => `${r.count} ${r.reason}`).join(", ")})` : "";
  const items = [
    ...search.forms ? [`Forms searched: ${search.forms}.`] : [],
    "Parts searched: URL, body and decoded fields.",
    "Parts not searched: request headers, including Referer and Cookie.",
    ...search.requests !== void 0 ? [`Requests searched: ${plural4(search.requests, "request")} to non-first-party hosts.`] : [],
    `Skipped: ${plural4(search.skipped, "request")}${reasons}.`
  ];
  return `${table}
<p><strong>Searched and skipped</strong></p>
<ul class="fields">${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>`;
}
var STYLE = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1f24;--muted:#57606a;--line:#d0d7de;--card:#f6f8fa;--full:#1a7f37;--ping:#9a6700;--nothing:#6e7781;--leak:#cf222e;--unchecked:#8250df;--mixed:#bc4c00;--early:#0969da}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#8d96a0;--line:#30363d;--card:#161b22;--full:#3fb950;--ping:#d29922;--nothing:#8b949e;--leak:#ff7b72;--unchecked:#d2a8ff;--mixed:#ffa657;--early:#58a6ff}}
*{box-sizing:border-box}
body{margin:0;padding:24px 16px;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
main{max-width:960px;margin:0 auto}
h1{font-size:1.5rem;margin:0 0 4px}
h2{font-size:1.15rem;margin:32px 0 8px;border-bottom:1px solid var(--line);padding-bottom:4px}
dl.header{display:grid;grid-template-columns:max-content 1fr;gap:2px 16px;margin:12px 0;color:var(--muted)}
dl.header dd{margin:0;color:var(--fg);overflow-wrap:anywhere}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
thead th{background:var(--card)}
td .name{font-weight:600;margin-left:6px}
td .count,td .why{display:block;color:var(--muted);font-size:.85rem}
.glyph{vertical-align:-2px}
.m-full{color:var(--full)}.m-ping{color:var(--ping)}.m-nothing{color:var(--nothing)}.m-leak{color:var(--leak)}.m-unchecked{color:var(--unchecked)}.m-mixed{color:var(--mixed)}.m-early{color:var(--early)}
.legend{list-style:none;padding:0;margin:12px 0;display:grid;gap:4px;font-size:.9rem}
.legend strong{margin:0 4px}
.legend li{color:var(--fg)}
.legend .glyph{color:inherit}
.results,.fields{list-style:none;padding:0;margin:0;display:grid;gap:8px}
.results li,.fields li{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:8px 10px;overflow-wrap:anywhere}
.results .status{font-weight:700;margin-right:8px}
.s-pass .status{color:var(--full)}.s-warn .status{color:var(--ping)}.s-fail .status{color:var(--leak)}.s-cannot-evaluate .status{color:var(--unchecked)}
.results .note,.results .evidence,.results .severity{display:block;color:var(--muted);font-size:.85rem}
code{font:13px ui-monospace,monospace}
.verdict{font-size:1.05rem;font-weight:600;margin:12px 0}
.verdicts{padding-left:20px}
.empty{color:var(--muted)}
.caveat{color:var(--muted);font-size:.85rem;margin-top:32px}
.warn-box{color:var(--ping);border:1px solid var(--line);border-radius:6px;padding:8px 10px;background:var(--card);margin:8px 0}
h3{font-size:1rem;margin:20px 0 6px}
h4{font-size:.95rem;margin:16px 0 6px;color:var(--muted)}
`;
function definitionList(pairs) {
  return `<dl class="header">${pairs.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join("")}</dl>`;
}
function runHeader(h) {
  const header = [
    ["Run", h.runId],
    ["Started", h.startedAt],
    ["Network mode", h.networkMode],
    ["Site host", h.host],
    ["Tagreeve", h.pingwrightVersion],
    ["Record schema", String(h.schemaVersion)]
  ];
  if (h.viewport) header.splice(3, 0, ["Viewport", h.viewport]);
  if (h.region) header.splice(h.viewport ? 4 : 3, 0, ["Region", h.region]);
  if (h.label) header.splice(1, 0, ["Label", h.label]);
  if (h.variant) header.splice(1, 0, ["Variant", h.variant]);
  return header;
}
function runSections(model, level) {
  return `<${level}>Timeline per vendor</${level}>
${timeline(model)}
<${level}>Expectations</${level}>
${expectations(model)}
<${level}>Flags</${level}>
${flags(model)}${model.routes ? `
<${level}>Identifier routes</${level}>
${routes(model)}` : ""}
<${level}>Fields seen while a signal was denied</${level}>
${fields(model)}${skippedFields(model, level)}`;
}
function page(body, title) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
<p class="caveat">Names and counts only. A mark describes what Tagreeve recorded. It is not a statement of legal compliance.</p>
</main>
</body>
</html>
`;
}
var dayOf = (iso) => iso.slice(0, 10);
function runTitle(h) {
  return `Tagreeve run: ${h.scenario}${h.host ? ` on ${h.host}` : ""}, ${dayOf(h.startedAt)}`;
}
function renderReport(model) {
  const title = runTitle(model.header);
  return page(`<h1>${escapeHtml(title)}</h1>
${definitionList(runHeader(model.header))}
<p class="verdict">${escapeHtml(runVerdict(model))}</p>
${runSections(model, "h2")}`, title);
}

// packages/cli/src/report/suite.ts
var recordKey = (scenario, variant, store, consent) => JSON.stringify(consent !== void 0 ? [scenario, variant, store ?? null, consent] : store === void 0 ? [scenario, variant] : [scenario, variant, store]);
function hostOf6(url) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
function diffView(scenario, store, from, to, a, b) {
  const result = diffRuns(a, b);
  const rows = /* @__PURE__ */ new Map();
  const rowOf = (key) => {
    const id = JSON.stringify([key.epoch, key.vendor, key.event]);
    let row = rows.get(id);
    if (!row) rows.set(id, row = { epoch: key.epoch, vendor: key.vendor, event: key.event || "(no event)", added: 0, removed: 0, changed: 0, countMismatches: 0 });
    return row;
  };
  for (const h of result.added) rowOf(h.key).added++;
  for (const h of result.removed) rowOf(h.key).removed++;
  for (const c of result.changed) rowOf(c.key).changed++;
  for (const m of result.countMismatches) rowOf(m.key).countMismatches++;
  return {
    scenario,
    ...store !== void 0 && { store },
    from,
    to,
    warnings: result.warnings,
    rows: [...rows.values()].sort((x, y) => x.epoch.localeCompare(y.epoch) || x.vendor.localeCompare(y.vendor) || x.event.localeCompare(y.event)),
    flags: result.flags.filter((f) => !f.allowed).map((f) => ({ kind: f.kind, host: f.host, a: f.a, b: f.b }))
  };
}
var isConsentSuite = (manifest) => manifest.consent !== void 0 || manifest.cells.some((c) => c.labels?.consent !== void 0);
function buildSuiteModel(manifest, records) {
  const consentSuite = isConsentSuite(manifest);
  const states = consentSuite ? [.../* @__PURE__ */ new Set([...manifest.consent ?? [], ...manifest.cells.flatMap((c) => c.labels?.consent === void 0 ? [] : [c.labels.consent])])] : [void 0];
  const warnings = [];
  const names = [...new Set(manifest.cells.map((c) => c.scenario))];
  const storeNames = manifest.stores.map((s) => s.name);
  const storeAxis = storeNames.length ? storeNames : [void 0];
  const scenarios = names.map((name) => ({
    name,
    cells: storeAxis.flatMap(
      (store) => manifest.variants.flatMap(
        (variant) => states.flatMap((consent) => {
          const cell = manifest.cells.find((c) => c.scenario === name && c.labels?.store === store && c.variant === variant && c.labels?.consent === consent);
          if (!cell) return [];
          const label = `${name}${store === void 0 ? "" : ` on ${store}`} (${variant}${consent === void 0 ? "" : `, consent ${consent}`})`;
          let loaded = records.get(recordKey(name, variant, store, consent));
          if (!loaded && cell.status !== "skipped") warnings.push(`${label}: no record, so the run is not in this report`);
          if (loaded && consent !== void 0 && loaded.run.consentCell !== consent) {
            warnings.push(`${label}: the record ${loaded.run.consentCell === void 0 ? "names no consent state" : `is for consent state ${loaded.run.consentCell}`}, so it is not shown for this cell`);
            loaded = void 0;
          }
          if (loaded?.truncatedAtLine) warnings.push(`${label}: record is truncated at line ${loaded.truncatedAtLine}, so later records are missing from this report`);
          return [
            {
              ...store !== void 0 && { store },
              ...consent !== void 0 && { consent },
              variant,
              status: cell.status,
              exitCode: cell.exitCode,
              ...cell.failed && { failed: cell.failed },
              ...cell.rulesSkipped !== void 0 && { rulesSkipped: cell.rulesSkipped },
              ...cell.baseline && { baseline: cell.baseline },
              model: loaded && buildReportModel(loaded)
            }
          ];
        })
      )
    )
  }));
  const [first, ...others] = manifest.variants;
  const diffs = [];
  for (const name of consentSuite ? [] : names) {
    for (const store of storeAxis) {
      const a = records.get(recordKey(name, first, store));
      for (const to of others) {
        const b = records.get(recordKey(name, to, store));
        if (a && b) diffs.push(diffView(name, store, first, to, a, b));
      }
    }
  }
  return {
    header: {
      id: manifest.id,
      ...manifest.label !== void 0 && { label: manifest.label },
      startedAt: new Date(manifest.startedAt).toISOString(),
      host: hostOf6(manifest.site),
      stores: storeNames,
      variants: manifest.variants,
      exitCode: manifest.exitCode
    },
    warnings,
    scenarios,
    diffs,
    ...consentSuite && { consent: { states, matrix: manifest.consentMatrix ?? [] } }
  };
}
function isFailedField(value) {
  if (value === void 0) return true;
  if (typeof value !== "object" || value === null) return false;
  const f = value;
  return typeof f.rules === "number" && Number.isFinite(f.rules) && f.rules >= 0 && Array.isArray(f.checks) && f.checks.every((x) => typeof x === "string");
}
function isStoreList(value) {
  return Array.isArray(value) && value.every((s) => {
    const store = s;
    return typeof store === "object" && store !== null && typeof store.name === "string" && typeof store.site === "string";
  });
}
function isLabels(value) {
  return value === void 0 || typeof value === "object" && value !== null && Object.values(value).every((v) => typeof v === "string");
}
function isBaselineField(value) {
  if (value === void 0) return true;
  const b = value;
  return typeof b === "object" && b !== null && typeof b.file === "string" && typeof b.drift === "boolean" && [b.added, b.removed, b.countChanges].every((n) => typeof n === "number") && (b.changes === void 0 || Array.isArray(b.changes) && b.changes.every((l) => typeof l === "string"));
}
function isMatrixEntry(value) {
  const e = value;
  return typeof e === "object" && e !== null && typeof e.scenario === "string" && (e.store === void 0 || typeof e.store === "string") && Array.isArray(e.vendors);
}
function isManifest(value) {
  if (typeof value !== "object" || value === null) return false;
  const m = value;
  return (m.suiteSchemaVersion === 1 || m.suiteSchemaVersion === 2 || m.suiteSchemaVersion === 3) && typeof m.id === "string" && (m.label === void 0 || typeof m.label === "string") && typeof m.startedAt === "number" && Number.isFinite(m.startedAt) && typeof m.site === "string" && typeof m.exitCode === "number" && (m.suiteSchemaVersion === 1 || isStoreList(m.stores)) && Array.isArray(m.variants) && m.variants.every((v) => typeof v === "string") && (m.consentMatrix === void 0 || Array.isArray(m.consentMatrix) && m.consentMatrix.every(isMatrixEntry)) && Array.isArray(m.cells) && m.cells.every((c) => {
    const cell = c;
    return typeof cell === "object" && cell !== null && typeof cell.scenario === "string" && typeof cell.variant === "string" && typeof cell.status === "string" && typeof cell.exitCode === "number" && isFailedField(cell.failed) && isLabels(cell.labels) && isBaselineField(cell.baseline) && (cell.rulesSkipped === void 0 || Number.isInteger(cell.rulesSkipped) && cell.rulesSkipped >= 0);
  });
}
async function hasManifest(dir) {
  return readFile7(join11(dir, "suite.json")).then(
    () => true,
    () => false
  );
}
async function resolveSuiteDir(dir, note) {
  if (await hasManifest(dir)) return dir;
  const entries = await readdir4(dir, { withFileTypes: true }).catch(() => []);
  const found = [];
  for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : 1)) {
    if (entry.isDirectory() && entry.name.startsWith("suite_") && await hasManifest(join11(dir, entry.name))) found.push(entry.name);
  }
  if (found.length === 0) return dir;
  if (found.length > 1) throw new Error(`${dir} holds ${found.length} suites: ${found.join(", ")}. Pass one of them.`);
  const child = join11(dir, found[0]);
  note(`Using suite ${child}
`);
  return child;
}
async function loadManifest(dir) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile7(join11(dir, "suite.json"), "utf8"));
  } catch {
    throw new Error(`${dir} has no readable suite.json. report reads one .jsonl run record or a suite directory.`);
  }
  if (!isManifest(manifest)) throw new Error(`${join11(dir, "suite.json")} is not a suite manifest`);
  manifest.stores ??= [];
  for (const cell of manifest.cells) cell.labels ??= {};
  return manifest;
}
async function loadSuite(dir) {
  const manifest = await loadManifest(dir);
  const records = /* @__PURE__ */ new Map();
  for (const cell of manifest.cells) {
    const name = cell.record;
    if (typeof name !== "string" || name !== basename3(name)) continue;
    records.set(recordKey(cell.scenario, cell.variant, cell.labels.store, cell.labels.consent), await readRun(join11(dir, name)).then((read) => regionNameProblem(read, name) ? void 0 : read, () => void 0));
  }
  return { manifest, records };
}
function diffTable(d) {
  const heading = `<h3>${escapeHtml(d.scenario)}${d.store === void 0 ? "" : ` on ${escapeHtml(d.store)}`}: ${escapeHtml(d.from)} to ${escapeHtml(d.to)}</h3>`;
  const warnings = d.warnings.map((w) => `<p class="warn-box">${escapeHtml(w)}</p>`).join("");
  if (d.rows.length === 0 && d.flags.length === 0) return `${heading}${warnings}<p class="empty">No differences.</p>`;
  const flags2 = d.flags.length ? `<ul class="fields">${d.flags.map((f) => `<li>flag ${escapeHtml(flagChangeLabel(f))}</li>`).join("")}</ul>` : "";
  const body = d.rows.map((r) => `<tr><td>${escapeHtml(r.epoch)}</td><td>${escapeHtml(r.vendor)}</td><td>${escapeHtml(r.event)}</td><td>${r.added}</td><td>${r.removed}</td><td>${r.changed}</td><td>${r.countMismatches}</td></tr>`).join("");
  const table = d.rows.length ? `<div class="scroll"><table class="diff"><thead><tr><th scope="col">Epoch</th><th scope="col">Vendor</th><th scope="col">Event</th><th scope="col">Added</th><th scope="col">Removed</th><th scope="col">Changed</th><th scope="col">Count differs</th></tr></thead><tbody>${body}</tbody></table></div>` : "";
  return `${heading}${warnings}${table}${flags2}`;
}
function verdicts(model) {
  const items = (model.header.stores.length ? model.header.stores : [void 0]).flatMap(
    (store) => model.header.variants.map((variant) => {
      const findings = emptyFindings();
      let unfinished = 0;
      let noRecord = 0;
      for (const s of model.scenarios) {
        const cell = s.cells.find((c) => c.store === store && c.variant === variant);
        if (cell?.status === "error") unfinished++;
        else if (cell?.model) addFindings(findings, cell.model);
        else if (cell?.status === "fail" || cell?.status === "warn") noRecord++;
      }
      const sentence = findingsSentence(findings, true);
      const base2 = noRecord && sentence === "no leaks" ? "leaks not known" : sentence;
      const tail = (unfinished ? `; ${unfinished} run${unfinished === 1 ? "" : "s"} did not finish` : "") + (noRecord ? `; ${noRecord} run${noRecord === 1 ? " has" : "s have"} no record` : "");
      return `<li><strong>${escapeHtml(store === void 0 ? variant : `${store}, ${variant}`)}:</strong> ${escapeHtml(base2 + tail)}</li>`;
    })
  );
  return `<ul class="verdicts">${items.join("")}</ul>`;
}
function overview(model) {
  const stores = model.header.stores;
  const head = model.header.variants.map((v) => `<th scope="col">${escapeHtml(v)}</th>`).join("");
  const rows = model.scenarios.flatMap(
    (s) => (stores.length ? stores : [void 0]).map((store) => {
      const cells = model.header.variants.map((v) => {
        const cell = s.cells.find((c) => c.store === store && c.variant === v);
        return `<td>${cell ? escapeHtml(cellText({ status: cell.status, exitCode: cell.exitCode, failed: cell.failed, baseline: cell.baseline })) : ""}</td>`;
      });
      return `<tr><th scope="row">${escapeHtml(s.name)}</th>${store === void 0 ? "" : `<td>${escapeHtml(store)}</td>`}${cells.join("")}</tr>`;
    })
  ).join("");
  return `<div class="scroll"><table><thead><tr><th scope="col">Scenario</th>${stores.length ? '<th scope="col">Store</th>' : ""}${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
function suiteTitle(h) {
  const where2 = h.stores.length ? ` on ${h.stores.join(", ")}` : h.host ? ` on ${h.host}` : "";
  return `Tagreeve suite: ${h.variants.join(" vs ")}${where2}, ${h.startedAt.slice(0, 10)}`;
}
var AUDIT_INTRO = "This report shows what was sent and flags likely problems. People decide what is allowed. A pass means no planted value was found in the searched forms. The searched parts are the URL, the body and decoded fields. Request headers, including Referer and Cookie, were not searched.";
var VERDICT_CLASS2 = { PASS: "full", WARN: "ping", FAIL: "leak" };
function cellVerdict(status) {
  return status === "error" ? "ERROR (did not finish)" : status.toUpperCase();
}
function auditColumn(c) {
  const verdict = cellVerdict(c.status);
  const head = `<h4>${escapeHtml(c.consent ?? "")}</h4><p class="verdict m-${VERDICT_CLASS2[verdict] ?? "nothing"}"><strong>${escapeHtml(verdict)}</strong></p>`;
  const skipped = c.rulesSkipped === void 0 ? "" : `<p class="empty">${c.rulesSkipped} ${c.rulesSkipped === 1 ? "rule" : "rules"} skipped: the scenario's own rules run in their own state.</p>`;
  const model = c.model;
  if (!model) return `${head}${skipped}<p class="empty">${c.status === "skipped" ? "Skipped." : "No record to show."}</p>`;
  const setup = model.expectations.find((e) => e.text === "builtin: consentModeSetup");
  const problems = model.expectations.filter((e) => e.status !== "PASS" && e !== setup);
  const list7 = problems.length ? `<ul class="results">${problems.map((e) => `<li class="s-${e.status.toLowerCase().replace(" ", "-")}"><span class="status">${escapeHtml(e.status)}</span><code>${escapeHtml(e.text)}</code>${e.note ? `<span class="note">${escapeHtml(e.note)}</span>` : ""}</li>`).join("")}</ul>` : '<p class="empty">No rule or built-in check needs attention.</p>';
  const setupLine = setup ? `<p>consentModeSetup: <strong>${escapeHtml(setup.status)}</strong>${setup.note ? ` <span class="empty">${escapeHtml(setup.note)}</span>` : ""}</p>` : '<p class="empty">consentModeSetup: no result in this record</p>';
  const routes2 = model.routes;
  const routeList = !routes2 ? '<p class="empty">The run had no canaries, so no identifier route was searched.</p>' : routes2.rows.length === 0 ? '<p class="empty">No planted value was found in a request to a non-first-party host.</p>' : `<ul class="results">${routes2.rows.map((r) => `<li class="s-${r.verdict.toLowerCase()}"><span class="status">${r.verdict}</span><code>${escapeHtml(r.host)}</code>${escapeHtml(r.line)}<span class="note">epoch at sink: ${escapeHtml(r.epoch)}</span></li>`).join("")}</ul>`;
  const search = routes2?.search;
  const reasons = search?.reasons.length ? ` (${search.reasons.map((r) => `${r.count} ${r.reason}`).join(", ")})` : "";
  const searched = [
    ...search?.forms ? [`Forms searched: ${search.forms}.`] : [],
    "Parts searched: URL, body and decoded fields.",
    "Parts not searched: request headers, including Referer and Cookie.",
    ...search ? [...search.requests === void 0 ? [] : [`Requests searched: ${search.requests}.`], `Requests skipped: ${search.skipped}${reasons}.`] : ["No canaries in this run, so no request was searched."]
  ];
  return `${head}${skipped}<h5>Rules and built-in checks</h5>${list7}${setupLine}<h5>Identifier routes</h5>${routeList}<h5>Searched and skipped</h5><ul class="fields">${searched.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>`;
}
function matrixTable(entry, states) {
  const head = states.map((s) => `<th scope="col">${escapeHtml(s)}</th>`).join("");
  const rows = entry.vendors.map((v) => {
    const counts = states.map((s) => {
      const hits = v.states[s]?.hits;
      return `<td>${typeof hits === "number" ? hits : "-"}</td>`;
    });
    return `<tr><th scope="row">${escapeHtml(v.vendor)}</th>${counts.join("")}</tr>`;
  }).join("");
  return `<div class="scroll"><table class="matrix"><thead><tr><th scope="col">Vendor (hits)</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
function consentAudit(model) {
  const { states, matrix } = model.consent;
  const groups = model.scenarios.flatMap((s) => [...new Set(s.cells.map((c) => c.store))].map((store) => ({ name: s.name, store, cells: s.cells.filter((c) => c.store === store) }))).map((g) => {
    const where2 = g.store === void 0 ? g.name : `${g.name} on ${g.store}`;
    const entry = matrix.find((e) => e.scenario === g.name && e.store === g.store);
    const table = entry ? matrixTable(entry, states) : "";
    const variants2 = [...new Set(g.cells.map((c) => c.variant))].map((variant) => {
      const columns = g.cells.filter((c) => c.variant === variant);
      const grid = `<div style="display:grid;grid-template-columns:repeat(${columns.length},minmax(220px,1fr));gap:12px;overflow-x:auto">${columns.map((c) => `<section class="audit-col" data-state="${escapeHtml(c.consent ?? "")}">${auditColumn(c)}</section>`).join("")}</div>`;
      return `${g.cells.some((c) => c.variant !== variant) ? `<h4>${escapeHtml(variant)}</h4>` : ""}${grid}`;
    });
    return `<h3>${escapeHtml(where2)}</h3>${table}${variants2.join("")}`;
  });
  return `<section class="consent-audit"><h2>Consent audit</h2><p class="verdict">${escapeHtml(AUDIT_INTRO)}</p>${groups.join("")}</section>`;
}
function consentRuns(model) {
  return model.scenarios.map((s) => {
    const cells = s.cells.map((c) => {
      const where2 = `${s.name}${c.store === void 0 ? "" : ` on ${c.store}`}, ${c.variant}, consent ${c.consent ?? ""}`;
      const title = `<h3>${escapeHtml(where2)}: ${escapeHtml(cellVerdict(c.status))}</h3>`;
      if (!c.model) return `${title}<p class="empty">${c.status === "skipped" ? "Skipped." : "No record to show."}</p>`;
      return `${title}${definitionList(runHeader(c.model.header))}${runSections(c.model, "h4")}`;
    }).join("");
    return `<section><h2>Runs: ${escapeHtml(s.name)}</h2>${cells}</section>`;
  }).join("");
}
function renderSuiteReport(model) {
  const h = model.header;
  const title = suiteTitle(h);
  const warnings = model.warnings.map((w) => `<p class="warn-box">Warning: ${escapeHtml(w)}</p>`).join("");
  if (model.consent) {
    return page(`<h1>${escapeHtml(title)}</h1>
${definitionList([
      ["Suite", h.id],
      ...h.label === void 0 ? [] : [["Label", h.label]],
      ["Started", h.startedAt],
      ["Site host", h.host],
      ...h.stores.length ? [["Stores", h.stores.join(", ")]] : [],
      ["Variants", h.variants.join(", ")],
      ["Consent states", model.consent.states.join(", ")],
      ["Exit code", String(Number(h.exitCode))]
    ])}
${warnings}
${consentAudit(model)}
${consentRuns(model)}`, title);
  }
  const scenarios = model.scenarios.map((s) => {
    const cells = s.cells.map((c) => {
      const where2 = c.store === void 0 ? `${s.name} (${c.variant})` : `${s.name} on ${c.store}, ${c.variant}`;
      const title2 = `<h3>${escapeHtml(where2)}: ${escapeHtml(c.status.toUpperCase())}</h3>${c.baseline?.drift ? `<p class="warn-box">Baseline drift from ${escapeHtml(c.baseline.file)}: ${c.baseline.added} added, ${c.baseline.removed} removed${countChangeText(c.baseline.countChanges)}.</p>${c.baseline.changes?.length ? `<ul>${c.baseline.changes.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>` : ""}` : ""}`;
      if (!c.model) return `${title2}<p class="empty">${c.status === "skipped" ? "Skipped." : "No record to show."}</p>`;
      return `${title2}${definitionList(runHeader(c.model.header))}${runSections(c.model, "h4")}`;
    }).join("");
    return `<section><h2>${escapeHtml(s.name)}</h2>${cells}</section>`;
  }).join("");
  const diffs = model.diffs.length ? model.diffs.map(diffTable).join("") : '<p class="empty">No variant pair has two records to compare.</p>';
  return page(`<h1>${escapeHtml(title)}</h1>
${definitionList([
    ["Suite", h.id],
    ...h.label === void 0 ? [] : [["Label", h.label]],
    ["Started", h.startedAt],
    ["Site host", h.host],
    ...h.stores.length ? [["Stores", h.stores.join(", ")]] : [],
    ["Variants", h.variants.join(", ")],
    ["Exit code", String(Number(h.exitCode))]
  ])}
${warnings}
<h2>Verdict</h2>
${verdicts(model)}
<h2>Results</h2>
${overview(model)}
${scenarios}
<h2>Diff per variant pair</h2>
${diffs}`, title);
}

// packages/cli/src/suite-diff.ts
var sortedLabels = (labels) => Object.fromEntries(Object.entries(labels).sort(([x], [y]) => x < y ? -1 : 1));
var cellId = (cell) => JSON.stringify([cell.scenario, cell.variant, Object.entries(sortedLabels(cell.labels))]);
var keyOf = (cell) => ({ scenario: cell.scenario, variant: cell.variant, labels: sortedLabels(cell.labels) });
function outcomes(records) {
  const out = /* @__PURE__ */ new Map();
  for (const r of records.results) {
    const list7 = out.get(r.expectation) ?? [];
    list7.push(r.pass ? "pass" : r.severity === "warn" ? "warn" : "fail");
    out.set(r.expectation, list7);
  }
  return out;
}
function resultChanges(a, b) {
  const left = outcomes(a);
  const right = outcomes(b);
  return [.../* @__PURE__ */ new Set([...left.keys(), ...right.keys()])].sort().flatMap((expectation2) => {
    const [x, y] = [left.get(expectation2) ?? [], right.get(expectation2) ?? []];
    return Array.from({ length: Math.max(x.length, y.length) }, (_, i) => ({ expectation: expectation2, a: x[i] ?? "absent", b: y[i] ?? "absent" })).filter((c) => c.a !== c.b);
  });
}
function diffDiffers(result, allFlags) {
  const flags2 = allFlags ? result.flags : result.flags.filter((f) => !f.allowed);
  return result.added.length > 0 || result.removed.length > 0 || result.changed.length > 0 || result.countMismatches.length > 0 || flags2.length > 0 || result.dataLayer !== void 0 && (describePushDiff(result.dataLayer).length > 0 || result.dataLayer.kindChanged.length > 0);
}
function cellChanged(cell, allFlags) {
  return cell.status.a !== cell.status.b || cell.results.length > 0 || cell.diff !== null && diffDiffers(cell.diff, allFlags);
}
function diffSuites(a, b, options, names = { a: a.dir, b: b.dir }) {
  const inB = new Map(b.manifest.cells.map((c) => [cellId(c), c]));
  for (const [suite, ids] of [[a, /* @__PURE__ */ new Set()], [b, /* @__PURE__ */ new Set()]]) {
    for (const c of suite.manifest.cells) {
      const id = cellId(c);
      if (ids.has(id)) throw new Error(`${join12(suite.dir, "suite.json")} lists the cell ${cellHeading(c)} twice`);
      ids.add(id);
    }
  }
  const seen = /* @__PURE__ */ new Set();
  const cells = [];
  const onlyA = [];
  for (const left of a.manifest.cells) {
    const id = cellId(left);
    const right = inB.get(id);
    if (!right) {
      onlyA.push(keyOf(left));
      continue;
    }
    seen.add(id);
    const recA = a.records.get(left);
    const recB = b.records.get(right);
    let diff = null;
    if (recA && recB) {
      diff = diffRuns(recA, recB, { byPage: options.byPage, acrossFrames: options.acrossFrames, eventMap: options.eventMap });
      for (const [suite, cell, run] of [[a, left, recA], [b, right, recB]]) {
        if (run.truncatedAtLine) diff.warnings.push(`${join12(suite.dir, cell.record ?? "")}: truncated at line ${run.truncatedAtLine}; later records are missing from the diff`);
      }
    }
    cells.push({ ...keyOf(left), status: { a: left.status, b: right.status }, results: recA && recB ? resultChanges(recA, recB) : [], diff });
  }
  const onlyB = b.manifest.cells.filter((c) => !seen.has(cellId(c))).map(keyOf);
  return { a: names.a, b: names.b, cells, onlyA, onlyB };
}
var cellHeading = (cell) => {
  const labels = Object.entries(cell.labels).map(([k, v]) => `${k} ${v}`);
  return `${cell.scenario} (${[cell.variant, ...labels].join(", ")})`;
};
var bodyOf = (cell, result, allFlags) => {
  if (cell.diff === null) return [];
  const [, ...body] = formatDiff(cell.diff, result.a, result.b, { allFlags }).trimEnd().split("\n");
  return body;
};
function formatSuiteDiff(result, allFlags) {
  const out = [`Diff ${result.a} -> ${result.b}`];
  let changed = 0;
  const notes = [];
  for (const cell of result.cells) {
    const body = bodyOf(cell, result, allFlags);
    if (!cellChanged(cell, allFlags)) {
      const extra = body.filter((line) => line !== "" && line !== "No differences.");
      if (extra.length > 0) notes.push(`  ${cellHeading(cell)}`, ...extra.map((line) => `    ${line}`));
      continue;
    }
    changed++;
    out.push("", cellHeading(cell));
    out.push(cell.status.a === cell.status.b ? `  status: ${cell.status.a}` : `  status: ${cell.status.a} -> ${cell.status.b}`);
    if (cell.diff === null) out.push("  no record on one side, so only the status is compared");
    for (const r of cell.results) out.push(`  ${r.expectation}: ${r.a} -> ${r.b}`);
    for (const line of body) out.push(line === "" ? "" : `  ${line}`);
  }
  for (const [label, cells] of [["Only in a", result.onlyA], ["Only in b", result.onlyB]]) {
    if (cells.length === 0) continue;
    out.push("", `${label}:`);
    for (const cell of cells) out.push(`  ${cellHeading(cell)}`);
  }
  if (notes.length > 0) out.push("", "Notes on cells that did not change:", ...notes);
  const unchanged = result.cells.length - changed;
  out.push("", `${changed} cell${changed === 1 ? "" : "s"} changed, ${unchanged} not changed, ${result.onlyA.length + result.onlyB.length} on one side only`);
  return `${out.join("\n")}
`;
}
async function loadSuiteForDiff(path, io) {
  const dir = await resolveSuiteDir(path, io.stderr);
  const manifest = await loadManifest(dir);
  const root = await realpath(dir);
  const records = /* @__PURE__ */ new Map();
  for (const cell of manifest.cells) {
    if (cell.record === void 0) {
      records.set(cell, void 0);
      continue;
    }
    const outside = () => new Error(`${join12(dir, "suite.json")} names a record outside its folder: ${JSON.stringify(cell.record)}`);
    if (typeof cell.record !== "string" || cell.record === "" || cell.record === "." || cell.record !== basename4(cell.record) || cell.record === "..") throw outside();
    const file = join12(dir, cell.record);
    const real = await realpath(file).catch(() => void 0);
    if (real === void 0) throw new Error(`Cannot read the record ${file}`);
    if (!real.startsWith(`${root}${sep2}`)) throw outside();
    if (!(await stat6(real)).isFile()) throw new Error(`The record ${file} is not a file`);
    const run = await readRun(real).catch((error) => {
      throw new Error(`Cannot read the record ${file}: ${error instanceof Error ? error.message : String(error)}`);
    });
    const consent = cell.labels.consent;
    if (consent === void 0 && run.run.consentCell !== void 0) {
      throw new Error(`The record ${file} is for consent state ${run.run.consentCell}, but its cell has no consent label`);
    }
    if (consent !== void 0 && run.run.consentCell !== consent) {
      throw new Error(`The record ${file} ${run.run.consentCell === void 0 ? "names no consent state" : `is for consent state ${run.run.consentCell}`}, but its cell is consent ${consent}`);
    }
    records.set(cell, run);
  }
  return { manifest, records, dir };
}
async function suiteDiffCommand(args, eventMap, io) {
  const a = await loadSuiteForDiff(args.a, io);
  const b = await loadSuiteForDiff(args.b, io);
  const result = diffSuites(a, b, { ...args, eventMap: await eventMap() }, { a: args.a, b: args.b });
  io.stdout(args.json ? `${JSON.stringify(result, null, 2)}
` : formatSuiteDiff(result, args.allFlags));
  return 0;
}

// packages/cli/src/diff.ts
function where(key, step, rawPage) {
  const page2 = key.page ? shownPage(key.page) : "";
  const raw = rawPage && page2 && shownPage(rawPage) !== page2 ? `, recorded as ${shownPage(rawPage)}` : "";
  const parts = [step && `step "${step}"`, page2 && `page ${page2}${raw}`].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}
function recordedPages(c) {
  if (!c.key.page || c.a.page === null && c.b.page === null) return "";
  const page2 = shownPage(c.key.page);
  const differs = [c.a.page, c.b.page].some((p) => p !== null && shownPage(p) !== page2);
  const show = (p) => p === null ? "(none)" : shownPage(p);
  return differs ? `, recorded as ${show(c.a.page)} -> ${show(c.b.page)}` : "";
}
function add(tree, key, line) {
  const event = key.event || "(no event)";
  const vendors = tree.get(key.epoch) ?? /* @__PURE__ */ new Map();
  const events = vendors.get(key.vendor) ?? /* @__PURE__ */ new Map();
  const lines = events.get(event) ?? [];
  lines.push(line);
  events.set(event, lines);
  vendors.set(key.vendor, events);
  tree.set(key.epoch, vendors);
}
function flagChangeLabel(f) {
  return `${f.host ? `${f.kind} ${f.host}` : f.kind}: ${f.a} -> ${f.b}`;
}
function frameMoveText(event, from, to, epoch) {
  return `moved event ${event} from frame ${from} to ${to} [epoch ${epoch}]`;
}
var FRAME_MOVE = /^dataLayer moved event .+ from frame (\S+) to (\S+) \[epoch [^\]]+\]$/;
function parseFrameMove(line) {
  const m = FRAME_MOVE.exec(line);
  return m ? { from: m[1], to: m[2] } : void 0;
}
function describePushDiff(d) {
  const named = (r) => r.renamedFrom === void 0 ? r.event : `${r.event} (renamed from ${r.renamedFrom})`;
  const at = (r) => `[epoch ${r.epoch}, frame ${r.frame}${r.kind === void 0 ? "" : `, kind ${r.kind}`}]`;
  return [
    ...d.eventsRemoved.map((r) => `removed event ${r.event} ${at(r)}`),
    ...d.eventsAdded.map((r) => `new event ${r.event} ${at(r)}`),
    ...d.pathsRemoved.map((p) => `missing path ${p.path} (${p.types.join("|")}) in ${named(p)} ${at(p)}`),
    ...d.pathsAdded.map((p) => `new path ${p.path} (${p.types.join("|")}) in ${named(p)} ${at(p)}`),
    ...d.pathsMoved.map((p) => `moved path ${p.path} (${p.types.join("|")}) in ${named(p)} from epoch ${p.from} to ${p.to} [frame ${p.frame}]`),
    ...d.classChanges.map((p) => `class change ${p.path}: ${p.a.join("|")} -> ${p.b.join("|")} in ${named(p)} ${at(p)}`),
    ...d.typeChanges.map((p) => `type change ${p.path}: ${p.a.join("|")} -> ${p.b.join("|")} in ${named(p)} ${at(p)}`),
    ...d.moved.map(
      (m) => m.kind === "frame" ? frameMoveText(named(m), m.from, m.to, m.epoch) : `moved event ${named(m)} from epoch ${m.from} to ${m.to} [frame ${m.frame}]`
    )
  ];
}
var FRAME_LINE = /^dataLayer (removed|new) event (.+) \[epoch ([^,\]]+), frame ([^,\]]+)(?:, kind ([^\]]+))?\]$/;
function foldFrameMoves(warnings) {
  const parsed = warnings.map((w) => {
    const m = FRAME_LINE.exec(w);
    return m ? { side: m[1], event: m[2], epoch: m[3], frame: m[4], key: JSON.stringify([m[2], m[3], m[5] ?? null]) } : void 0;
  });
  const groups = /* @__PURE__ */ new Map();
  parsed.forEach((p, i) => {
    if (!p) return;
    const g = groups.get(p.key) ?? { removed: [], added: [] };
    (p.side === "removed" ? g.removed : g.added).push(i);
    groups.set(p.key, g);
  });
  const replace = /* @__PURE__ */ new Map();
  const drop = /* @__PURE__ */ new Set();
  for (const { removed, added } of groups.values()) {
    if (removed.length !== 1 || added.length !== 1) continue;
    const r = parsed[removed[0]];
    const a = parsed[added[0]];
    if (r.frame === a.frame) continue;
    replace.set(removed[0], `dataLayer ${frameMoveText(r.event, r.frame, a.frame, r.epoch)}`);
    drop.add(added[0]);
  }
  if (replace.size === 0) return warnings;
  return warnings.flatMap((w, i) => drop.has(i) ? [] : [replace.get(i) ?? w]);
}
var PATH_WARNINGS = [
  ["dataLayer missing path ", "missing"],
  ["dataLayer new path ", "new"],
  ["dataLayer moved path ", "moved"],
  ["dataLayer type change ", "type change"],
  ["dataLayer class change ", "class change"]
];
function foldPathWarnings(warnings) {
  const counts = PATH_WARNINGS.map(() => 0);
  const frames = /* @__PURE__ */ new Map();
  const rest = foldFrameMoves(warnings).filter((w) => {
    const move = parseFrameMove(w);
    if (move) {
      const pair = `${move.from} to ${move.to}`;
      frames.set(pair, (frames.get(pair) ?? 0) + 1);
      return false;
    }
    const i = PATH_WARNINGS.findIndex(([prefix]) => w.startsWith(prefix));
    if (i >= 0) counts[i]++;
    return i < 0;
  });
  const parts = PATH_WARNINGS.flatMap(([, label], i) => counts[i] > 0 ? [`${counts[i]} ${label}${(label === "type change" || label === "class change") && counts[i] !== 1 ? "s" : ""}`] : []);
  if (frames.size > 0) rest.push(`dataLayer events moved frame: ${[...frames].map(([pair, n]) => `${n} from ${pair}`).join(", ")}. Run with --json for the events.`);
  return parts.length > 0 ? [...rest, `dataLayer paths changed: ${parts.join(", ")}. Run with --json for the paths.`] : rest;
}
function foldRunPathWarnings(warnings) {
  let added = 0;
  let moved = 0;
  const rest = foldFrameMoves(warnings).filter((w) => {
    if (w.startsWith("dataLayer new path ")) added++;
    else if (w.startsWith("dataLayer moved path ")) moved++;
    else return true;
    return false;
  });
  const parts = [...added > 0 ? [`${added} new`] : [], ...moved > 0 ? [`${moved} moved`] : []];
  return parts.length > 0 ? [...rest, `dataLayer new or moved paths: ${parts.join(", ")}. Run with --json for the paths.`] : rest;
}
var BLOCKED_MARK = " (vendor host blocked)";
function blockedVendorsOf(flags2) {
  const vendors = /* @__PURE__ */ new Set();
  for (const f of flags2) {
    if (f.kind !== "vendorHostBlocked") continue;
    const m = /^\S+ \(([^)]+)\): /.exec(f.detail);
    for (const v of m?.[1]?.split(", ") ?? []) if (v) vendors.add(v);
  }
  return vendors;
}
function markBlockedRemovals(changes, vendors) {
  return changes.map((line) => {
    if (vendors.size === 0 || !line.startsWith("removed ")) return line;
    const vendor = line.slice("removed ".length).split(" ", 1)[0];
    return vendor !== "tuple" && vendors.has(vendor) ? `${line}${BLOCKED_MARK}` : line;
  });
}
function countChangeText(n) {
  return n === 0 ? "" : `; ${n} count change${n === 1 ? "" : "s"}, not drift`;
}
function formatDiff(result, a, b, options = {}) {
  const tree = /* @__PURE__ */ new Map();
  for (const h of result.added) add(tree, h.key, `added${where(h.key, h.step, h.page)}: ${h.hitId}`);
  for (const h of result.removed) add(tree, h.key, `removed${where(h.key, h.step, h.page)}: ${h.hitId}`);
  for (const c of result.changed) {
    const changes = [...c.consent, ...c.ids].map((v) => `${v.field} ${v.a} -> ${v.b}`).join(", ");
    const moved = c.a.step === c.b.step ? "" : `, step "${c.a.step}" -> "${c.b.step}"`;
    const step = c.a.step === c.b.step ? c.a.step : "";
    add(tree, c.key, `changed${where(c.key, step)}${moved}${recordedPages(c)}: ${changes} (${c.a.hitId} -> ${c.b.hitId})`);
  }
  for (const m of result.countMismatches) add(tree, m.key, `count ${m.a} -> ${m.b}${where(m.key, "")} (pairing by order)`);
  const shownFlags = options.allFlags ? result.flags : result.flags.filter((f) => !f.allowed);
  const hiddenFlags = result.flags.length - shownFlags.length;
  const pushLines = result.dataLayer ? describePushDiff(result.dataLayer) : [];
  const out = [`Diff ${a} -> ${b}`];
  for (const warning of result.warnings) out.push(`Warning: ${warning}`);
  if (tree.size === 0 && shownFlags.length === 0 && pushLines.length === 0) out.push("No differences.");
  for (const [epoch, vendors] of [...tree].sort(([x], [y]) => x.localeCompare(y))) {
    out.push("", `Epoch ${epoch}`);
    for (const [vendor, events] of [...vendors].sort(([x], [y]) => x.localeCompare(y))) {
      out.push(`  ${vendor}`);
      for (const [event, lines] of [...events].sort(([x], [y]) => x.localeCompare(y))) {
        out.push(`    ${event}`);
        for (const line of lines) out.push(`      ${line}`);
      }
    }
  }
  if (pushLines.length) {
    out.push("", "dataLayer");
    for (const line of pushLines) out.push(`  ${line}`);
  }
  if (shownFlags.length) {
    out.push("", "Flags");
    for (const f of shownFlags) out.push(`  ${flagChangeLabel(f)}`);
  }
  if (hiddenFlags) out.push("", `${hiddenFlags} flag count change${hiddenFlags === 1 ? "" : "s"} for hosts allowed by allowUnknownDestination or platform hosts not shown (use --all-flags)`);
  return `${out.join("\n")}
`;
}
async function load(path) {
  try {
    return await readRun(path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.includes(path) ? message : `Cannot read ${path}: ${message}`);
  }
}
async function readMap(path) {
  try {
    return await readFile8(path, "utf8");
  } catch {
    throw new Error(`Cannot read the event map ${path}.`);
  }
}
async function diffCommand(args, io) {
  const folders = await Promise.all([args.a, args.b].map(async (path) => (await stat7(path).catch(() => void 0))?.isDirectory() ?? false));
  if (folders[0] !== folders[1]) throw new UsageError("diff takes two JSONL files or two suite folders, not one of each", "diff");
  const mapFile = args.eventMap;
  const readEventMap = async () => mapFile === void 0 ? void 0 : parseEventMap(await readMap(mapFile), mapFile);
  if (folders[0]) return suiteDiffCommand(args, readEventMap, io);
  const [a, b] = await Promise.all([load(args.a), load(args.b)]);
  const eventMap = await readEventMap();
  const result = diffRuns(a, b, { byPage: args.byPage, acrossFrames: args.acrossFrames, eventMap });
  for (const [path, run] of [[args.a, a], [args.b, b]]) {
    if (run.truncatedAtLine) result.warnings.push(`${path}: truncated at line ${run.truncatedAtLine}; later records are missing from the diff`);
  }
  io.stdout(args.json ? `${JSON.stringify(result, null, 2)}
` : formatDiff(result, args.a, args.b, { allFlags: args.allFlags }));
  return 0;
}

// packages/cli/src/baseline.ts
var BASELINE_SCHEMA_VERSION = 1;
var BaselineError = class extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
  code;
};
function hostOf7(site) {
  try {
    return new URL(site).hostname;
  } catch {
    return "";
  }
}
var shapeKeyId = (k) => JSON.stringify([k.epoch, k.vendor, k.event, k.page ?? null]);
var groupKeyId = (k) => JSON.stringify([k.vendor, k.event, k.page ?? null]);
var tupleSetId = (k) => JSON.stringify(k.tuples.map((t) => JSON.stringify([Object.entries(t.consent).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0), t.ids])).sort());
function safePage(page2) {
  const path = page2.split(/[?#]/, 1)[0];
  return maskValuePath(path, "*");
}
function safeKeyLabel(key) {
  return keyLabel(key.page === void 0 ? key : { ...key, page: safePage(key.page) });
}
var ShapeMerge = class {
  records = 1;
  keys = /* @__PURE__ */ new Map();
  constructor(first) {
    for (const key of first) this.keys.set(shapeKeyId(key.key), { key, seen: 1 });
  }
  /** Adds a record's shape. `warnings` gets one line for each key whose tuples differ from those held. */
  add(shape, warnings) {
    this.records += 1;
    for (const k of shape) {
      const held = this.keys.get(shapeKeyId(k.key));
      if (held === void 0) {
        this.keys.set(shapeKeyId(k.key), { key: k, seen: 1 });
        continue;
      }
      held.seen += 1;
      if (tupleSetId(held.key) !== tupleSetId(k)) {
        const note = `Warning: the records differ in the consent tuples of ${safeKeyLabel(k.key)}. The baseline holds those of the first record that has the key. When the hit races a consent step, waiting for the matching browser hit before that step keeps the tuple stable.`;
        if (!warnings.includes(note)) warnings.push(note);
      }
    }
  }
  result() {
    return [...this.keys.values()].map(({ key, seen }) => seen < this.records ? { ...key, optional: true } : key).sort((x, y) => JSON.stringify(x.key) < JSON.stringify(y.key) ? -1 : 1);
  }
};
function buildBaseline(records, byPage, merge, destination) {
  const keys = merge === void 0 ? hitShape(records, { byPage }) : merge.result();
  return {
    baselineSchemaVersion: BASELINE_SCHEMA_VERSION,
    scenario: records.run.scenario,
    site: hostOf7(records.run.site),
    ...records.run.region && { region: records.run.region.name },
    byPage,
    keys,
    dataLayer: pushGroups(records),
    ...destination !== void 0 && { serverContainer: { destination } }
  };
}
function destinationLoadsOf(run) {
  const container = run.serverContainer;
  return container && container.error === void 0 ? container.passThrough.destination : void 0;
}
function agreedDestination(counts) {
  if (counts.every((c) => c === void 0)) return {};
  const ran = counts.filter((c) => c !== void 0);
  const distinct = [...new Set(ran)].sort((x, y) => x - y);
  if (ran.length === counts.length && distinct.length === 1) return { destination: distinct[0] };
  if (distinct.length > 1) return { warning: `The records differ in the server container's destination loads (${distinct.join(", ")}); the baseline keeps none.` };
  return { warning: "Not every record ran a server container; the baseline keeps no destination count." };
}
var isRecord2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
function validKey(k) {
  if (!isRecord2(k) || !isRecord2(k.key) || !Array.isArray(k.tuples)) return false;
  const { epoch, vendor, event, page: page2 } = k.key;
  if (typeof epoch !== "string" || typeof vendor !== "string" || typeof event !== "string") return false;
  if (page2 !== void 0 && typeof page2 !== "string") return false;
  if (k.optional !== void 0 && k.optional !== true) return false;
  return k.tuples.every(
    (t) => isRecord2(t) && isRecord2(t.consent) && Object.values(t.consent).every((v) => typeof v === "string") && isStringArray(t.ids) && Number.isInteger(t.count) && t.count >= 1
  );
}
function validPushGroup(g) {
  return isRecord2(g) && typeof g.epoch === "string" && typeof g.event === "string" && (g.kind === void 0 || g.kind === "gtag" || g.kind === "object") && typeof g.frame === "string" && PUSH_FRAME_KINDS.includes(g.frame) && Array.isArray(g.paths) && g.paths.every((p) => isRecord2(p) && typeof p.path === "string" && isStringArray(p.types) && (p.classes === void 0 || isStringArray(p.classes) && p.classes.every((c) => VALUE_CLASSES.includes(c))));
}
function uniformKinds(groups) {
  return groups.every((g) => g.kind === void 0 === (groups[0].kind === void 0));
}
function parseBaseline(text2, label) {
  let json;
  try {
    json = JSON.parse(text2);
  } catch {
    throw new BaselineError(`${label} is not valid JSON`, "invalid");
  }
  if (!isRecord2(json) || json.baselineSchemaVersion === void 0) throw new BaselineError(`${label} is not a baseline file`, "invalid");
  if (json.baselineSchemaVersion !== BASELINE_SCHEMA_VERSION) {
    const found = typeof json.baselineSchemaVersion === "number" ? json.baselineSchemaVersion : "?";
    throw new BaselineError(`${label} has baselineSchemaVersion ${found}, and this Tagreeve reads ${BASELINE_SCHEMA_VERSION}`, "invalid");
  }
  if (typeof json.scenario !== "string" || typeof json.site !== "string" || typeof json.byPage !== "boolean" || !Array.isArray(json.keys) || !json.keys.every(validKey)) {
    throw new BaselineError(`${label} is not a valid baseline file`, "invalid");
  }
  if (json.region !== void 0 && !(typeof json.region === "string" && REGION_NAME.test(json.region))) {
    throw new BaselineError(`${label} is not a valid baseline file`, "invalid");
  }
  if (json.dataLayer !== void 0 && !(Array.isArray(json.dataLayer) && json.dataLayer.every(validPushGroup) && uniformKinds(json.dataLayer))) {
    throw new BaselineError(`${label} has an invalid dataLayer section`, "invalid");
  }
  const container = json.serverContainer;
  if (container !== void 0 && !(isRecord2(container) && Number.isInteger(container.destination) && container.destination >= 0)) {
    throw new BaselineError(`${label} has an invalid serverContainer section`, "invalid");
  }
  return json;
}
var errnoCode = (error) => error.code ?? "unknown error";
async function readBaseline(path) {
  let text2;
  try {
    text2 = await readFile9(path, "utf8");
  } catch (error) {
    const code = errnoCode(error);
    throw new BaselineError(`Cannot read ${path}: ${code}`, code === "ENOENT" ? "missing" : "unreadable");
  }
  return parseBaseline(text2, path);
}
function keyLabel(key) {
  const page2 = key.page === void 0 ? "" : `, page ${key.page || "(none)"}`;
  return `${key.vendor} ${key.event || "(no event)"} [epoch ${key.epoch}${page2}]`;
}
function tupleLabel(t) {
  const consent = Object.entries(t.consent).map(([k, v]) => `${k}=${v || "-"}`).join(" ");
  return `${consent}; ids: ${t.ids.length ? t.ids.join(", ") : "none"}`;
}
function describeDiff(diff) {
  const lines = [];
  for (const c of diff.added) lines.push(c.wholeKey ? `added ${keyLabel(c.key)}: ${tupleLabel(c)}` : `added tuple ${keyLabel(c.key)}: ${tupleLabel(c)}`);
  for (const c of diff.removed) lines.push(c.wholeKey ? `removed ${keyLabel(c.key)}: ${tupleLabel(c)}` : `removed tuple ${keyLabel(c.key)}: ${tupleLabel(c)}`);
  for (const c of diff.countChanges) lines.push(`count ${keyLabel(c.key)}: ${tupleLabel(c)}: ${c.a} -> ${c.b} (not drift)`);
  return lines;
}
function describeMove(m) {
  const page2 = m.page === void 0 ? "" : ` on page ${m.page || "(none)"}`;
  const hits = m.count > 1 ? ` (${m.count} hits)` : "";
  const early = m.to === "undecided" ? " The hit now fires before the consent answer." : "";
  return `moved ${m.vendor} ${m.event || "(no event)"} from ${m.from} to ${m.to}${page2}${hits}. This is not drift.${early}`;
}
var scenarioName = (name) => name.replace(/\.ya?ml$/, "");
function baselineFileName(scenario, store, variant) {
  return [scenarioName(scenario), store, variant === PUBLISHED_VARIANT ? void 0 : variant].filter(Boolean).join(".") + ".json";
}
var REGION_FOLDER = "region";
function regionalBaselineName(plain, region) {
  return region === void 0 ? plain : join13(REGION_FOLDER, region, plain);
}
var regionLabel = (region) => region === void 0 ? "no region" : `region ${region}`;
function checkBaselineRegion(baseline, runRegion, path) {
  if (baseline.region === runRegion) return void 0;
  return `${path} is a baseline for ${regionLabel(baseline.region)}, and this run is for ${regionLabel(runRegion)}. Use the baseline of the run's region, or run with the same --region.`;
}
function defaultBaselineName(run) {
  if (run.variant !== void 0 && (run.recordSchemaVersion ?? 0) < 4) {
    throw new BaselineError("This record is from a suite and was made before record schema version 4, so it does not name its store. Give the baseline path.", "usage");
  }
  const unsafe = (part) => /[/\\\0]/.test(part) || part.includes("..") || part.startsWith(".");
  const name = scenarioName(run.scenario);
  const bad2 = !name || unsafe(name) ? "scenario" : unsafe(run.store ?? "") || run.store !== void 0 && !STORE_NAME.test(run.store) ? "store" : unsafe(run.variant ?? "") || run.variant !== void 0 && !VARIANT_NAME.test(run.variant) ? "variant" : run.region !== void 0 && (unsafe(run.region.name) || !REGION_NAME.test(run.region.name)) ? "region" : run.consentCell !== void 0 && !isConsentState(run.consentCell) ? "consent state" : void 0;
  if (bad2) throw new BaselineError(`The ${bad2} in this record cannot name a baseline file. Give the baseline path.`, "usage");
  const plain = baselineFileName(run.scenario, run.store, run.variant);
  return regionalBaselineName(run.consentCell === void 0 ? plain : join13("consent", run.consentCell, plain), run.region?.name);
}
function insideBaselines(path) {
  const rel = relative(resolve3(DEFAULT_BASELINES), resolve3(path));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute3(rel);
}
function safePages(diff) {
  const safe = (c) => c.key.page === void 0 ? c : { ...c, key: { ...c.key, page: safePage(c.key.page) } };
  return { ...diff, added: diff.added.map(safe), removed: diff.removed.map(safe), countChanges: diff.countChanges.map(safe), gcdLetters: diff.gcdLetters.map(safe) };
}
function diffWithOptional(keys, unseen, current, epochOrder2) {
  if (!keys.some((k) => k.optional === true)) return diffShapes(keys, current, { epochOrder: epochOrder2 });
  const loose2 = new Set(keys.filter((k) => k.optional === true).map((k) => groupKeyId(k.key)));
  const kept = keys.filter((k) => !unseen.includes(k));
  const strict = diffShapes(kept.filter((k) => !loose2.has(groupKeyId(k.key))), current.filter((k) => !loose2.has(groupKeyId(k.key))), { epochOrder: epochOrder2 });
  const rest = safePages(diffShapes(kept.filter((k) => loose2.has(groupKeyId(k.key))), current.filter((k) => loose2.has(groupKeyId(k.key)))));
  return {
    added: [...strict.added, ...rest.added],
    removed: [...strict.removed, ...rest.removed],
    countChanges: [...strict.countChanges, ...rest.countChanges],
    gcdLetters: [...strict.gcdLetters, ...rest.gcdLetters],
    moved: [...strict.moved, ...rest.moved],
    drift: strict.drift || rest.drift
  };
}
function compareBaseline(baseline, records) {
  const warnings = [];
  if (scenarioName(baseline.scenario) !== scenarioName(records.run.scenario)) {
    warnings.push(`The baseline is from scenario ${baseline.scenario}, and this run is ${records.run.scenario}.`);
  }
  const host = hostOf7(records.run.site);
  if (baseline.site !== host) warnings.push(`The baseline is from site ${baseline.site || "(none)"}, and this run is ${host || "(none)"}.`);
  const epochOrder2 = [...records.consentEpochs].sort((x, y) => x.startT - y.startT).map((e) => e.label);
  const current = hitShape(records, { byPage: baseline.byPage });
  const seen = new Set(current.map((k) => shapeKeyId(k.key)));
  const unseen = baseline.keys.filter((k) => k.optional === true && !seen.has(shapeKeyId(k.key)));
  const diff = diffWithOptional(baseline.keys, unseen, current, epochOrder2);
  warnings.push(...unseen.map((k) => `optional key not seen: ${safeKeyLabel(k.key)}. This is not drift.`));
  warnings.push(...diff.moved.map(describeMove));
  warnings.push(...diff.gcdLetters.map((g) => `gcd letters changed for ${keyLabel(g.key)}: ${g.a} -> ${g.b} (same consent state). This is not drift.`));
  if (baseline.dataLayer === void 0) {
    warnings.push("dataLayer pushes not compared: the baseline has no push shapes (saved before 0.6.0-rc.2). Save it again to compare them.");
  } else {
    const currentPushes = pushGroups(records);
    const missingClasses = baseline.dataLayer.some((g) => g.paths.some((p) => p.types.includes("string") && p.classes === void 0));
    const pushes = diffPushes(baseline.dataLayer, currentPushes, { epochOrder: epochOrder2 });
    if (missingClasses) warnings.push("dataLayer value classes not compared: the baseline was saved before 0.14.0. Save it again to compare them.");
    warnings.push(...describePushDiff(pushes).map((line) => `dataLayer ${line}`));
    warnings.push(...pushes.kindChanged.map((k) => `dataLayer ${kindChangeWarning(k)}`));
    if (kindsMerged(baseline.dataLayer, currentPushes)) {
      warnings.push("dataLayer push kinds not compared: the baseline was saved by 0.6.0-rc.2. Save it again to compare them.");
    }
  }
  const destination = baseline.serverContainer?.destination;
  const ran = destinationLoadsOf(records.run);
  const fewer = destination !== void 0 && ran !== void 0 && ran < destination;
  if (fewer) warnings.push(`The server container asked Google for ${ran} destination${ran === 1 ? "" : "s"}; the baseline's records asked for ${destination}.`);
  return {
    drift: diff.drift,
    added: diff.added.length,
    removed: diff.removed.length,
    countChanges: diff.countChanges.length,
    warnings,
    changes: describeDiff(diff),
    ...fewer && { serverContainer: { destination: { run: ran, baseline: destination } } },
    ...baseline.keys.some((k) => k.optional === true) && {
      optionalMissing: unseen.map((k) => ({ vendor: k.key.vendor, event: k.key.event, epoch: k.key.epoch, ...k.key.page !== void 0 && { page: safePage(k.key.page) } }))
    }
  };
}
async function readRecord(path) {
  try {
    return await readRun(path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.includes(path) ? message : `Cannot read ${path}: ${message}`);
  }
}
function cellOf(run) {
  return [scenarioName(run.scenario), run.store ?? `site:${hostOf7(run.site)}`, run.variant ?? "", run.consentCell ?? "", run.region?.name ?? ""];
}
async function baselineCommand(args, io) {
  const paths = [args.input, ...args.with ?? []];
  const blocked = [];
  let records;
  let cell = [];
  let merge;
  const saveWarnings = [];
  const destinations = [];
  for (const [i, path] of paths.entries()) {
    const read = await readRecord(path);
    if (read.run.region !== void 0 && !REGION_NAME.test(read.run.region.name)) {
      throw new BaselineError(`${path} is from a region whose name is not a region name (${REGION_NAME_HINT}). A baseline cannot hold it.`, "usage");
    }
    if (read.run.mutatedPushes !== void 0) {
      throw new BaselineError(`${path} is from a run with a mutatePushes step, which can change what the page pushes, also when it changed no push. A baseline saved from it could hold changed pushes. Save the baseline from a run without the step.`, "usage");
    }
    destinations.push(destinationLoadsOf(read.run));
    if (i === 0) {
      records = read;
      cell = cellOf(read.run);
    } else {
      merge ??= new ShapeMerge(hitShape(records, { byPage: args.byPage }));
      const here = cellOf(read.run);
      if (here.slice(0, 4).every((part, n) => part === cell[n]) && here[4] !== cell[4]) {
        throw new BaselineError(`${path} is from ${regionLabel(read.run.region?.name)}, and ${args.input} is from ${regionLabel(records.run.region?.name)}. Save one baseline from records of one region.`, "usage");
      }
      if (here.some((part, n) => part !== cell[n])) {
        throw new BaselineError(`${path} is not from the same scenario, store, variant and consent cell as ${args.input}. Save one baseline from records of one cell.`, "usage");
      }
      merge.add(hitShape(read, { byPage: args.byPage }), saveWarnings);
    }
    if (read.truncatedAtLine) io.stderr(`Warning: ${path} is truncated at line ${read.truncatedAtLine}. The baseline lacks the later records.
`);
    blocked.push(...read.flags.filter((f) => f.kind === "vendorHostBlocked").map((f) => f.detail));
  }
  for (const detail of blocked) io.stderr(`Warning: ${detail}
`);
  if (blocked.length > 0) io.stderr("The baseline saves those hits as missing. Run again where the hosts are reachable before you save it.\n");
  const agreed = agreedDestination(destinations);
  if (agreed.warning) saveWarnings.push(agreed.warning);
  const baseline = buildBaseline(records, args.byPage, merge, agreed.destination);
  for (const w of saveWarnings) io.stderr(`${w}
`);
  let output = args.output;
  if (output === void 0) {
    try {
      output = join13(DEFAULT_BASELINES, defaultBaselineName(records.run));
    } catch (error) {
      if (error instanceof BaselineError) throw new BaselineError(`${args.input}: ${error.message}`, error.code);
      throw error;
    }
    if (!insideBaselines(output)) throw new BaselineError(`${args.input}: the baseline path leaves tagreeve/baselines. Give the baseline path.`, "usage");
  }
  const shown2 = args.output ?? output;
  try {
    await mkdir3(dirname5(output), { recursive: true });
  } catch (error) {
    throw new BaselineError(`Cannot make the folder for ${shown2}: ${errnoCode(error)}`, "usage");
  }
  try {
    await writeFile4(output, `${JSON.stringify(baseline, null, 2)}
`);
  } catch (error) {
    throw new BaselineError(`Cannot write ${shown2}: ${errnoCode(error)}`, "usage");
  }
  const hits = baseline.keys.reduce((n, k) => n + k.tuples.reduce((m, t) => m + t.count, 0), 0);
  const optional = baseline.keys.filter((k) => k.optional).length;
  io.stdout(`Baseline ${output}: ${baseline.keys.length} keys, ${hits} hits${optional > 0 ? `, ${optional} optional` : ""}
`);
  return 0;
}

// packages/cli/src/init.ts
import { appendFile as appendFile2, lstat as lstat2, mkdir as mkdir4, readFile as readFile10, stat as stat8, writeFile as writeFile5 } from "node:fs/promises";
import { dirname as dirname6, join as join14 } from "node:path";
var IGNORE_LINE = `/${DEFAULT_RUNS}/`;
var FOLDERS = [DEFAULT_SCENARIOS, DEFAULT_BASELINES];
var STARTER_CONFIG = `configSchemaVersion: 1
# Allowed keys: site, out, options, regions. See docs/cli.md, "Project config".
# site:
# out:
# options:
# regions:
`;
var NotAFolder = class extends Error {
  constructor() {
    super("not a folder");
  }
};
var NotAFile = class extends Error {
  constructor() {
    super("not a file");
  }
};
async function ensureIgnoreLine(cwd) {
  const file = join14(cwd, ".gitignore");
  let current;
  try {
    current = await readFile10(file, "utf8");
  } catch {
    current = void 0;
  }
  if (current?.split(/\r?\n/).some((line) => line.trim() === IGNORE_LINE)) return { path: ".gitignore", action: "skipped", text: `Skipped .gitignore: it already has ${IGNORE_LINE}` };
  if (await gitIgnoreStatus(join14(cwd, DEFAULT_RUNS), { probe: "folder" }) === "ignored") return { path: ".gitignore", action: "skipped", text: `Skipped .gitignore: git already ignores ${DEFAULT_RUNS}/` };
  const prefix = current === void 0 || current === "" || current.endsWith("\n") ? "" : "\n";
  await appendFile2(file, `${prefix}${IGNORE_LINE}
`);
  return current === void 0 ? { path: ".gitignore", action: "created", text: `Created .gitignore with ${IGNORE_LINE}` } : { path: ".gitignore", action: "added", text: `Added ${IGNORE_LINE} to .gitignore` };
}
async function ensureFolder(cwd, folder) {
  const found = await stat8(join14(cwd, folder)).catch(() => void 0);
  if (found && !found.isDirectory()) throw new NotAFolder();
  if (found) return { path: `${folder}/`, action: "skipped", text: `Skipped ${folder}/: it exists` };
  await mkdir4(join14(cwd, folder), { recursive: true });
  return { path: `${folder}/`, action: "created", text: `Created ${folder}/` };
}
async function ensureConfig(cwd) {
  const found = await stat8(join14(cwd, DEFAULT_CONFIG)).catch(() => void 0);
  if (found && !found.isFile()) throw new NotAFile();
  if (found) return { path: DEFAULT_CONFIG, action: "skipped", text: `Skipped ${DEFAULT_CONFIG}: it exists` };
  await mkdir4(dirname6(join14(cwd, DEFAULT_CONFIG)), { recursive: true });
  await writeFile5(join14(cwd, DEFAULT_CONFIG), STARTER_CONFIG, { flag: "wx" });
  return { path: DEFAULT_CONFIG, action: "created", text: `Created ${DEFAULT_CONFIG}` };
}
async function probe(path) {
  try {
    return await stat8(path);
  } catch {
    return await lstat2(path).then(() => true, () => false) ? "unresolvable" : "absent";
  }
}
async function checkTargets(cwd) {
  for (const folder of FOLDERS) {
    const found = await probe(join14(cwd, folder));
    if (found === "unresolvable" || found !== "absent" && !found.isDirectory()) return [`${folder}/`, new NotAFolder()];
  }
  const config = await probe(join14(cwd, DEFAULT_CONFIG));
  if (config === "unresolvable" || config !== "absent" && !config.isFile()) return [DEFAULT_CONFIG, new NotAFile()];
  const ignore = await probe(join14(cwd, ".gitignore"));
  if (ignore === "unresolvable" || ignore !== "absent" && !ignore.isFile()) return [".gitignore", Object.assign(new Error("in the way"), { code: "EISDIR" })];
  return void 0;
}
function failureText(path, error) {
  const code = error?.code;
  if (error instanceof NotAFolder) return `${path.replace(/\/$/, "")} is not a folder
`;
  if (error instanceof NotAFile) return `${path} is not a file
`;
  const reason = code === "EACCES" || code === "EPERM" ? "permission denied" : code === "EEXIST" ? "it exists" : code === "ENOTDIR" || code === "EISDIR" ? "a file or folder is in the way" : "the write failed";
  return `Could not write ${path}: ${reason}
`;
}
async function initCommand(io, json = false, cwd = process.cwd()) {
  const steps = [
    ...FOLDERS.map((folder) => [`${folder}/`, () => ensureFolder(cwd, folder)]),
    [DEFAULT_CONFIG, () => ensureConfig(cwd)],
    [".gitignore", () => ensureIgnoreLine(cwd)]
  ];
  const items = [];
  const blocked = await checkTargets(cwd);
  if (blocked) {
    if (json) io.stdout(`${JSON.stringify({ items })}
`);
    io.stderr(failureText(blocked[0], blocked[1]));
    return 2;
  }
  for (const [path, step] of steps) {
    try {
      const item = await step();
      items.push(item);
      if (!json) io.stdout(`${item.text}
`);
    } catch (error) {
      if (json) io.stdout(`${JSON.stringify({ items: items.map(({ path: path2, action }) => ({ path: path2, action })) })}
`);
      io.stderr(failureText(path, error));
      return 2;
    }
  }
  if (json) io.stdout(`${JSON.stringify({ items: items.map(({ path, action }) => ({ path, action })) })}
`);
  return 0;
}

// packages/cli/src/template.ts
var WEB_STEPS = [
  'In a GTM workspace, import the text in "template" as a custom tag template.',
  'Add one tag of that type with the trigger in "setup.trigger" (a custom event trigger on the event name ".*" with regex matching on) and the consent setting in "setup.consent".',
  'Turn on "Include tag name" with the key "name" in the Additional Tag Metadata of each tag you want named, or list the names in expectedTags.',
  "Never publish the version.",
  "The --gtm-override file holds gtmAuth, a secret. Do not print it, and do not keep it in your transcript.",
  "Run Tagreeve with --gtm-override.",
  "Check that tags[<container>].reports in the --json output is greater than 0. An entry with reports 0 and a hint means the install failed."
];
function webTemplateJson() {
  return {
    templateVersion: 1,
    name: "web",
    fileName: PACKAGE_TEMPLATE_FILE,
    template: readWebTagReporterTemplate(),
    setup: {
      trigger: { type: "customEvent", eventName: ".*", regex: true },
      consent: "noAdditionalConsentRequired",
      tagMetadata: { includeTagName: true, key: "name" },
      publish: false
    },
    steps: WEB_STEPS
  };
}
var SERVER_STEPS = [
  'In a GTM server container workspace, import the text in "template" as a custom tag template.',
  'Add one tag of that type with the trigger in "setup.trigger" (All events).',
  'In the Additional Tag Metadata of that tag, add the key and value in "setup.tagMetadata" (tagreeveReporter = 1). Only this reporter tag gets it, no other tag. The report then leaves out its own entry. Without it the reporter counts itself.',
  "Never publish the version.",
  "The server container config is a secret. Do not print it, and do not keep it in your transcript.",
  'Run Tagreeve with --server-container and --server-container-config set to a config built from the workspace preview environment, as "Test an unpublished workspace" in docs/guide/server-container.md says. The live config serves the published version, which does not have the tag.',
  "Check that tags[<container>/server].reports in the --json output is greater than 0. No such entry means the install failed."
];
function serverTemplateJson() {
  return {
    templateVersion: 1,
    name: "server",
    fileName: PACKAGE_SERVER_TEMPLATE_FILE,
    template: readServerTagReporterTemplate(),
    setup: {
      trigger: { type: "allEvents" },
      tagMetadata: { key: "tagreeveReporter", value: "1" },
      publish: false
    },
    steps: SERVER_STEPS
  };
}
function templateCommand(io, name, json) {
  const server = name === "server";
  const text2 = server ? readServerTagReporterTemplate() : readWebTagReporterTemplate();
  io.stdout(json ? `${JSON.stringify(server ? serverTemplateJson() : webTemplateJson(), null, 2)}
` : text2);
  return 0;
}

// packages/cli/src/install-browser.ts
import { spawn as spawn2 } from "node:child_process";
import { createRequire as createRequire2 } from "node:module";
import { dirname as dirname7, join as join15 } from "node:path";
function installBrowser() {
  const cli = join15(dirname7(createRequire2(import.meta.url).resolve("playwright/package.json")), "cli.js");
  return new Promise((resolve5, reject) => {
    const child = spawn2(process.execPath, [cli, "install", "chromium"], { stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code) => resolve5(code ?? 1));
  });
}

// packages/cli/src/report/index.ts
import { mkdir as mkdir5, stat as stat9, writeFile as writeFile6 } from "node:fs/promises";
import { dirname as dirname8, join as join16, resolve as resolve4 } from "node:path";
async function load2(path) {
  try {
    const records = await readRun(path);
    const problem = regionNameProblem(records, path);
    if (problem) throw new Error(problem);
    return records;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.includes(path) ? message : `Cannot read ${path}: ${message}`);
  }
}
async function isSameFile(a, b) {
  if (resolve4(a) === resolve4(b)) return true;
  const [sa, sb] = await Promise.all([stat9(a).catch(() => void 0), stat9(b).catch(() => void 0)]);
  return sa !== void 0 && sb !== void 0 && sa.dev === sb.dev && sa.ino === sb.ino;
}
async function refuseOverwrite(html, inputs) {
  for (const input of inputs) if (await isSameFile(input, html)) throw new Error(`--html must not be ${input}`);
}
async function write(args, html, io) {
  await mkdir5(dirname8(args.html), { recursive: true });
  await writeFile6(args.html, html);
  io.stdout(`Wrote ${args.html}
`);
  return 0;
}
async function reportCommand(args, io) {
  if ((await stat9(args.input).catch(() => void 0))?.isDirectory()) {
    const suiteDir = await resolveSuiteDir(args.input, io.stderr);
    const { manifest, records: records2 } = await loadSuite(suiteDir);
    const recordFiles = manifest.cells.flatMap((c) => typeof c.record === "string" ? [join16(suiteDir, c.record)] : []);
    await refuseOverwrite(args.html, [join16(suiteDir, "suite.json"), ...recordFiles]);
    return write(args, renderSuiteReport(buildSuiteModel(manifest, records2)), io);
  }
  await refuseOverwrite(args.html, [args.input]);
  const records = await load2(args.input);
  if (records.truncatedAtLine) io.stderr(`Warning: ${args.input} is truncated at line ${records.truncatedAtLine}; later records are missing from the report
`);
  return write(args, renderReport(buildReportModel(records)), io);
}

// packages/cli/src/main.ts
var processIo = {
  stdout: (text2) => void process.stdout.write(text2),
  stderr: (text2) => void process.stderr.write(text2)
};
async function buildCommand(io) {
  const result = await buildImage({ version: readVersion() });
  switch (result.status) {
    case "not-needed":
      io.stdout(`No build is needed on this machine. Pull Google's image and use it as it is:
  ${result.image}
`);
      return 0;
    case "built":
      io.stdout(`Built ${result.tag}
Image ID: ${result.imageId}
`);
      return 0;
    case "dockerMissing":
      io.stderr(`${result.message}
`);
      return 2;
    case "failed":
      io.stderr(`The image build failed.
${result.message}
`);
      return 2;
  }
}
async function main(argv, io = processIo) {
  try {
    const command = parseCli(argv);
    switch (command.command) {
      case "version":
        io.stdout(`${readVersion()}
`);
        return 0;
      case "help":
        io.stdout(helpText(command.topic));
        return 0;
      case "init":
        return await initCommand(io, command.json);
      case "template":
        return templateCommand(io, command.name, command.json);
      case "install-browser":
        return await installBrowser() === 0 ? 0 : 2;
      case "baseline":
        return await baselineCommand(command, io);
      case "diff":
        return await diffCommand(command, io);
      case "report":
        return await reportCommand(command, io);
      case "suite":
        return await suiteCommand(command, io);
      case "server-container":
        return await buildCommand(io);
      case "run":
        return await runCommand(command, io);
    }
  } catch (error) {
    if (error instanceof UsageError) io.stderr(`${error.message}
${usageHint(error.command)}
`);
    else io.stderr(`${error instanceof Error ? error.message : String(error)}
`);
    return 2;
  }
}

// packages/cli/src/bin.ts
process.exitCode = await main(process.argv.slice(2));
