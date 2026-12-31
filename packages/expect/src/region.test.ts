import { describe, expect, test } from 'vitest';
import { canonicalLocale, canonicalTimezone, parseRegionSpec, REGION_NAME, resolveRegion } from './region.ts';
import { parseProjectConfig, ProjectConfigError } from './project-config.ts';
import { parseScenario, ScenarioError } from './scenario.ts';

const head = 'configSchemaVersion: 1\n';
const base = 'start: /\nsteps:\n  - visit: /\n';

function configError(text: string): string {
  try {
    parseProjectConfig(text, 'tagreeve/config.yml');
  } catch (e) {
    expect(e).toBeInstanceOf(ProjectConfigError);
    return (e as Error).message;
  }
  throw new Error('expected a ProjectConfigError');
}

// G160-4
describe('locale and time zone checks', () => {
  test.each([
    ['de-DE', 'de-DE'],
    ['de-de', 'de-DE'],
    ['en', 'en'],
    ['zh-Hant-TW', 'zh-Hant-TW'],
  ])('locale %s is read as %s', (given, canonical) => {
    expect(canonicalLocale(given)).toBe(canonical);
  });

  test.each(['', 'de_DE', 'e', 'en-', 'de DE', 'x'.repeat(40), 5, undefined])('locale %j is refused', (given) => {
    expect(canonicalLocale(given)).toBeUndefined();
  });

  test.each([
    ['Europe/Berlin', 'Europe/Berlin'],
    ['America/New_York', 'America/New_York'],
    ['UTC', 'UTC'],
  ])('time zone %s is read as %s', (given, canonical) => {
    expect(canonicalTimezone(given)).toBe(canonical);
  });

  test.each(['', 'Mars/Base', '+01:00', 'Europe/', 'Berlin time', 5, undefined])('time zone %j is refused', (given) => {
    expect(canonicalTimezone(given)).toBeUndefined();
  });
});

// G160-4
describe('a region spec', () => {
  test('an unknown key, a bad locale and a bad zone each fail once, and no message holds a value', () => {
    const problems: [string | undefined, string][] = [];
    const spec = parseRegionSpec({ locale: 'secret_locale', timezone: 'Secret/Zone', extra: 'secret-value' }, (message, key) => problems.push([key, message]));
    expect(spec).toBeUndefined();
    expect(problems.map(([key]) => key).sort()).toEqual(['extra', 'locale', 'timezone']);
    expect(JSON.stringify(problems)).not.toMatch(/secret/i);
  });

  test('a proxy key is an unknown key, and its value is not echoed', () => {
    const problems: [string | undefined, string][] = [];
    parseRegionSpec({ locale: 'de-DE', timezone: 'Europe/Berlin', proxy: 'http://u:p@h:1' }, (message, key) => problems.push([key, message]));
    expect(problems).toEqual([['proxy', 'unknown key, expected locale and timezone']]);
  });
});

// G160-4
describe('a region name', () => {
  test.each(['eu', 'us-west', 'a1', 'a'.repeat(24)])('%s is a name', (name) => {
    expect(REGION_NAME.test(name)).toBe(true);
  });

  test.each(['EU', 'Eu', '1eu', '-eu', 'eu_west', 'eu.west', 'eu/west', '', 'a'.repeat(25)])('%j is not', (name) => {
    expect(REGION_NAME.test(name)).toBe(false);
  });
});

// G160-1 and G160-4
describe('resolving a region name', () => {
  const presets = { eu: { locale: 'de-DE', timezone: 'Europe/Berlin' } };

  test('a preset gives its name, locale and time zone', () => {
    expect(resolveRegion('eu', presets)).toEqual({ ok: true, region: { name: 'eu', locale: 'de-DE', timezone: 'Europe/Berlin' } });
  });

  test('no choice is no region', () => {
    expect(resolveRegion(undefined, presets)).toEqual({ ok: true });
  });

  test('an unknown name lists the presets that exist, and a project without presets says so', () => {
    expect(resolveRegion('apac', presets)).toEqual({ ok: false, message: '--region is not defined. The project config defines eu.' });
    expect(resolveRegion('apac', undefined)).toEqual({ ok: false, message: '--region is not defined. The project config has no regions key.' });
  });

  test('EU is not a region name', () => {
    expect(resolveRegion('EU', presets)).toEqual({ ok: false, message: '--region is not a region name: use lowercase letters, digits and hyphens, 1 to 24 characters, starting with a letter.' });
  });

  test('a name that is a property of Object is unknown, not found', () => {
    expect(resolveRegion('constructor', presets).ok).toBe(false);
  });
});

// G160-4
describe('regions in the project config', () => {
  test('presets are read with canonical locale and zone', () => {
    const config = parseProjectConfig(`${head}regions:\n  eu: { locale: de-de, timezone: Europe/Berlin }\n  us: { locale: en-US, timezone: America/New_York }\n`, 'c.yml');
    expect(config.regions).toEqual({ eu: { locale: 'de-DE', timezone: 'Europe/Berlin' }, us: { locale: 'en-US', timezone: 'America/New_York' } });
  });

  test('a config without regions has no regions key', () => {
    expect(parseProjectConfig(head, 'c.yml')).not.toHaveProperty('regions');
  });

  test('a bad locale and a bad time zone are each reported with their line and key', () => {
    const message = configError(`${head}regions:\n  eu: { locale: de_DE, timezone: Mars/Base }\n`);
    expect(message).toContain('line 3, regions.eu.locale: must be a locale such as de-DE');
    expect(message).toContain('line 3, regions.eu.timezone: must be an IANA time zone');
    expect(message).not.toContain('Mars');
  });

  test('a proxy key in a preset, in options or at the top level is unknown, and its value is not echoed', () => {
    const inPreset = configError(`${head}regions:\n  eu: { locale: de-DE, timezone: Europe/Berlin, proxy: "http://user:pass-1@host.test:1" }\n`);
    expect(inPreset).toContain('regions.eu.proxy: unknown key');
    const inOptions = configError(`${head}options:\n  proxy: "http://user:pass-2@host.test:1"\n`);
    expect(inOptions).toContain('options.proxy: unknown key');
    const top = configError(`${head}proxy: "http://user:pass-3@host.test:1"\n`);
    expect(top).toContain('proxy: unknown key');
    expect(inPreset + inOptions + top).not.toMatch(/pass-\d|host\.test/);
  });

  test('an uppercase name and a name with a dot are refused', () => {
    expect(configError(`${head}regions:\n  EU: { locale: de-DE, timezone: Europe/Berlin }\n`)).toContain('a region name must be');
    expect(configError(`${head}regions:\n  eu.west: { locale: de-DE, timezone: Europe/Berlin }\n`)).toContain('a region name must be');
  });

  test('regions must be a mapping', () => {
    expect(configError(`${head}regions: [eu]\n`)).toContain('regions: must be a mapping');
  });
});

// G160-4
describe('a region in a scenario', () => {
  test('options.region is an unknown option, and so is a proxy', () => {
    for (const key of ['region', 'proxy', 'regionProxy']) {
      let message = '';
      try {
        parseScenario(`${base}options: { ${key}: eu }\n`);
      } catch (e) {
        expect(e).toBeInstanceOf(ScenarioError);
        message = (e as ScenarioError).issues.join('\n');
      }
      expect(message).toContain(`options.${key}: unknown option`);
    }
  });
});
