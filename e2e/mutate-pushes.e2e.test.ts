import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, run, runCli } from './cli-helpers.ts';

const purchase = (records: NonNullable<Awaited<ReturnType<typeof run>>['records']>) => records.dataLayerEvents.find((e) => e.event === 'purchase')!;

test('M150-1 a mutatePushes step changes the push before the page consumer reads it, and the record shows the change', async () => {
  const unchanged = await run('mutate-pushes-unchanged');
  expect(unchanged.code, 'the consumer must read the gid value when nothing is changed').toBe(2);
  expect(unchanged.stderr).toContain('the consumer read another item ID');

  const mutated = await run('mutate-pushes');
  expect(mutated.code, mutated.stderr).toBe(0);
  const items = ((purchase(mutated.records!).args[0] as { ecommerce: { items: { item_id: string }[] } }).ecommerce.items);
  expect(items[0]!.item_id).toBe('40000000001');
  expect(mutated.records!.run.mutatedPushes).toBe(1);
  expect(unchanged.records?.run.mutatedPushes).toBeUndefined();
}, 120_000);

test('M150-1 a baseline from an unchanged run warns of the class change in the mutated run', async () => {
  const plain = await run('datalayer-classes-a');
  expect(plain.code).toBe(0);
  const path = (JSON.parse(plain.stdout) as { path: string }).path;
  const baseline = join(outDir, 'mutate-baseline.json');
  expect((await runCli(['baseline', 'save', path, baseline])).code).toBe(0);
  const mutated = await run('mutate-pushes', ['--baseline', baseline]);
  const json = JSON.parse(mutated.stdout) as { baseline: { warnings: string[] } };
  expect(json.baseline.warnings.some((w) => w.startsWith('dataLayer class change ') && w.includes('gid variant -> numeric'))).toBe(true);
}, 120_000);

test('M150-2 rename, drop and set change the matching push', async () => {
  const r = await run('mutate-pushes-drop');
  expect(r.code, r.stderr).toBe(0);
  expect(purchase(r.records!).args[0]).toMatchObject({ event: 'purchase', shop: { items: [{ item_id: 7 }] } });
  expect(JSON.stringify(purchase(r.records!).args)).not.toContain('currency');
  expect(r.records!.run.mutatedPushes).toBe(1);
}, 120_000);

test('M150-2 a mutation that matches nothing leaves the count at 0 and warns', async () => {
  const r = await run('mutate-pushes-nomatch');
  expect(r.code, r.stderr).toBe(0);
  expect(r.records!.run.mutatedPushes).toBe(0);
  expect(r.stderr).toContain('mutatePushes changed no push');
}, 120_000);

test('M150-3 the step is refused outside stub mode and a mutated record is refused as a baseline', async () => {
  for (const network of ['live', 'server']) {
    const r = await run('mutate-pushes', ['--network', network]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('needs network mode "stub"');
  }
  const mutated = await run('mutate-pushes');
  const path = (JSON.parse(mutated.stdout) as { path: string }).path;
  const save = await runCli(['baseline', 'save', path, join(outDir, 'never.json')]);
  expect(save.code).toBe(2);
  expect(save.stderr).toContain('mutatePushes');
}, 120_000);
