/** What a run sets on the browser context to look like a visitor from somewhere else. */
export interface RegionSpec {
  locale: string;
  timezone: string;
}

/** A region as a run uses it: the preset's name and what it sets. */
export interface Region extends RegionSpec {
  name: string;
}

/** The name of a preset. It becomes a baseline folder name, so it is lowercase and holds no dot or slash. */
export const REGION_NAME = /^[a-z][a-z0-9-]{0,23}$/;

export const REGION_NAME_HINT = 'lowercase letters, digits and hyphens, 1 to 24 characters, starting with a letter';

const MAX_LOCALE = 35;

/** The canonical form of a locale such as `de-DE`, or undefined. */
export function canonicalLocale(value: unknown): string | undefined {
  if (typeof value !== 'string' || value === '' || value.length > MAX_LOCALE || !/^[A-Za-z0-9-]+$/.test(value)) return undefined;
  try {
    const [canonical] = Intl.getCanonicalLocales(value);
    return canonical;
  } catch {
    return undefined;
  }
}

/** An IANA zone such as `Europe/Berlin`, in its canonical spelling, or undefined. A numeric offset is not a zone Chromium accepts. */
export function canonicalTimezone(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(value) || value.length > 64) return undefined;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The `{ locale, timezone }` mapping of a preset or of `options.region`. A problem goes to `fail`; the message never holds a value. */
export function parseRegionSpec(raw: unknown, fail: (message: string, key?: string) => void): RegionSpec | undefined {
  if (!isMap(raw)) {
    fail('must be a mapping with locale and timezone');
    return undefined;
  }
  let ok = true;
  for (const key of Object.keys(raw)) {
    if (key === 'locale' || key === 'timezone') continue;
    ok = false;
    fail('unknown key, expected locale and timezone', key);
  }
  const locale = canonicalLocale(raw.locale);
  const timezone = canonicalTimezone(raw.timezone);
  if (locale === undefined) {
    ok = false;
    fail('must be a locale such as de-DE', 'locale');
  }
  if (timezone === undefined) {
    ok = false;
    fail('must be an IANA time zone such as Europe/Berlin', 'timezone');
  }
  return ok ? { locale: locale!, timezone: timezone! } : undefined;
}

export type RegionResolution = { ok: true; region?: Region } | { ok: false; message: string };

/** A message names the preset the caller asked for and the preset names that exist, never a value of a preset. */
export function resolveRegion(choice: string | undefined, presets: Readonly<Record<string, RegionSpec>> | undefined): RegionResolution {
  if (choice === undefined) return { ok: true };
  if (!REGION_NAME.test(choice)) return { ok: false, message: `"${choice.slice(0, 40)}" is not a region name: use ${REGION_NAME_HINT}.` };
  const preset = presets && Object.hasOwn(presets, choice) ? presets[choice] : undefined;
  if (preset === undefined) {
    const names = Object.keys(presets ?? {});
    return { ok: false, message: `Unknown region "${choice}". ${names.length ? `The project config defines ${names.join(', ')}.` : 'The project config has no regions key.'}` };
  }
  return { ok: true, region: { name: choice, locale: preset.locale, timezone: preset.timezone } };
}
