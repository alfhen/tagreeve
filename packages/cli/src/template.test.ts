import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { main } from './main.ts';

const bundle = vi.hoisted(() => ({ missing: false }));

vi.mock('@tagreeve/recorder', async (importOriginal) => {
  const original = await importOriginal<typeof import('@tagreeve/recorder')>();
  return {
    ...original,
    readWebTagReporterTemplate: () => {
      if (bundle.missing) throw new Error('The web tag reporter template is missing from this install.');
      return original.readWebTagReporterTemplate();
    },
    readServerTagReporterTemplate: () => {
      if (bundle.missing) throw new Error('The server tag reporter template is missing from this install.');
      return original.readServerTagReporterTemplate();
    },
  };
});

afterEach(() => {
  bundle.missing = false;
});

const file = readFileSync(new URL('../../recorder/src/gtm-templates/web-tag-reporter.tpl', import.meta.url), 'utf8');

async function run(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await main(argv, { stdout: (t) => (out += t), stderr: (t) => (err += t) });
  return { code, out, err };
}

test('template web prints the file byte for byte', async () => {
  const { code, out, err } = await run(['template', 'web']);
  expect(code).toBe(0);
  expect(out).toBe(file);
  expect(err).toBe('');
});

test('template web --json holds the template and the setup', async () => {
  const { code, out } = await run(['template', 'web', '--json']);
  expect(code).toBe(0);
  const json = JSON.parse(out) as Record<string, unknown> & { steps: string[] };
  expect(Object.keys(json).sort()).toEqual(['fileName', 'name', 'setup', 'steps', 'template', 'templateVersion']);
  expect(json.templateVersion).toBe(1);
  expect(json.name).toBe('web');
  expect(json.fileName).toBe('tagreeve-tag-reporter.tpl');
  expect(json.template).toBe(file);
  expect(json.setup).toEqual({
    trigger: { type: 'customEvent', eventName: '.*', regex: true },
    consent: 'noAdditionalConsentRequired',
    tagMetadata: { includeTagName: true, key: 'name' },
    publish: false,
  });
  expect(json.steps).toHaveLength(7);
  const fixedOrder = ['import the text', 'custom event trigger', 'Include tag name', 'Never publish', 'gtmAuth', 'Run Tagreeve', 'tags[<container>].reports'];
  fixedOrder.forEach((text, index) => expect(json.steps[index]).toContain(text));
  const last = json.steps.at(-1)!;
  expect(last).toContain('tags[<container>].reports');
  expect(last).toContain('greater than 0');
  expect(last).not.toMatch(/not empty/i);
  expect(json.steps.some((step) => /never publish/i.test(step))).toBe(true);
});

test.each([[['template']], [['template', 'FAKE-NAME']], [['template', 'server', 'extra']], [['template', 'server', '--site', 'https://x.example']], [['template', 'web', '--html', 'x']], [['template', 'web', 'extra']]])('%j exits 2', async (argv) => {
  const { code, out, err } = await run(argv);
  expect(code).toBe(2);
  expect(out).toBe('');
  expect(err).toContain('--help');
});

test('template web --json tells the agent that the override file is a secret', async () => {
  const { out } = await run(['template', 'web', '--json']);
  const json = JSON.parse(out) as { steps: string[] };
  expect(json.steps.some((step) => /gtmAuth/.test(step) && /secret/.test(step) && /transcript/.test(step))).toBe(true);
});

test('template web --json holds no GTM ID, auth value or record ID outside the template', async () => {
  const { out } = await run(['template', 'web', '--json']);
  const { template, ...rest } = JSON.parse(out) as Record<string, unknown>;
  const text = JSON.stringify(rest);
  expect(template).toBe(file);
  expect(text).not.toMatch(/GTM-/);
  expect(text).not.toMatch(/gtm_auth=|gtmAuth["']?\s*:/);
  expect(text).not.toMatch(/\b(run|rec|tag|hit|step)_[0-9a-z]+/);
  const ids = [...file.matchAll(/GTM-[A-Z0-9]+/g)];
  expect(ids.length).toBeGreaterThan(0);
  expect(ids.every((m) => m[0] === 'GTM-PWTEST1')).toBe(true);
});

test('template with an unknown name does not echo it', async () => {
  const { code, err } = await run(['template', 'FAKE-NAME']);
  expect(code).toBe(2);
  expect(err).toContain('The names are web and server');
  expect(err).not.toContain('FAKE-NAME');
});

test.each([[['template', 'web']], [['template', 'web', '--json']], [['template', 'server']], [['template', 'server', '--json']]])('%j with the bundled template missing exits 2 and prints no template', async (argv) => {
  bundle.missing = true;
  const { code, out, err } = await run(argv);
  expect(code).toBe(2);
  expect(out).toBe('');
  expect(err).toContain('missing from this install');
});

test('template server prints the file byte for byte', async () => {
  const { code, out, err } = await run(['template', 'server']);
  expect(code).toBe(0);
  expect(err).toBe('');
  expect(out).toBe(readFileSync(new URL('../../recorder/src/gtm-templates/server-tag-reporter.tpl', import.meta.url), 'utf8'));
});

test('template server --json holds the template and the setup', async () => {
  const { code, out } = await run(['template', 'server', '--json']);
  expect(code).toBe(0);
  const json = JSON.parse(out) as { template: string; steps: string[]; setup: object } & Record<string, unknown>;
  expect(Object.keys(json).sort()).toEqual(['fileName', 'name', 'setup', 'steps', 'template', 'templateVersion']);
  expect(json).toMatchObject({ templateVersion: 1, name: 'server', fileName: 'tagreeve-server-tag-reporter.tpl' });
  expect(json.setup).toEqual({ trigger: { type: 'allEvents' }, tagMetadata: { key: 'tagreeveReporter', value: '1' }, publish: false });
  const { template, ...rest } = json;
  expect(template).toContain('GTM-PWTEST1');
  expect(JSON.stringify(rest)).not.toMatch(/GTM-|gtmAuth|(run|rec|tag|hit|step)_[0-9a-z]+/);
  const steps = json.steps;
  expect(steps.some((s) => /import/i.test(s) && /server container/i.test(s))).toBe(true);
  expect(steps.some((s) => s.includes('All events'))).toBe(true);
  expect(steps.some((s) => /never publish/i.test(s))).toBe(true);
  const tagStep = steps.findIndex((s) => s.startsWith('Add one tag'));
  expect(steps[tagStep + 1]).toContain('tagreeveReporter');
  expect(steps[tagStep + 1]).toContain('Additional Tag Metadata');
  expect(steps[tagStep + 1]).toMatch(/only|other/i);
  expect(steps.some((s) => s.includes('--server-container'))).toBe(true);
  expect(steps.at(-1)).toContain('tags[<container>/server].reports');
  expect(steps.at(-1)).toContain('greater than 0');
  expect(steps.some((s) => /secret/.test(s) && /config/i.test(s))).toBe(true);
});
