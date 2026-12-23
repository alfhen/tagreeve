import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, run, runCli } from './cli-helpers.ts';

const purchase = (records: NonNullable<Awaited<ReturnType<typeof run>>['records']>) => records.dataLayerEvents.find((e) => e.event === 'purchase')!;

const consumerRead = (records: NonNullable<Awaited<ReturnType<typeof run>>['records']>) =>
  (records.dataLayerEvents.find((e) => e.event === 'consumer_read')!.args[0] as { read: string }).read;
const purchases = (records: NonNullable<Awaited<ReturnType<typeof run>>['records']>) => records.dataLayerEvents.filter((e) => e.event === 'purchase');
const itemId = (event: { args: unknown[] }) => (event.args[0] as { ecommerce: { items: { item_id: string }[] } }).ecommerce.items[0]!.item_id;

test('M150-1 a mutatePushes step changes the push before the page consumer reads it, and the record shows the change', async () => {
  const unchanged = await run('mutate-pushes-unchanged');
  expect(unchanged.code, unchanged.stderr).toBe(0);
  expect(consumerRead(unchanged.records!), 'without the step the consumer reads the page value').toBe('gid://shopify/ProductVariant/40000000001');
  expect(unchanged.records!.run.mutatedPushes).toBeUndefined();

  const mutated = await run('mutate-pushes');
  expect(mutated.code, mutated.stderr).toBe(0);
  expect(consumerRead(mutated.records!)).toBe('40000000001');
  expect(itemId(purchases(mutated.records!)[0]!)).toBe('40000000001');
  expect(mutated.records!.run.mutatedPushes).toBe(1);
}, 120_000);

test('M150-1 a step after the page loaded changes a push sent through a push function the consumer kept from before the step', async () => {
  const r = await run('mutate-pushes-open');
  expect(r.code, r.stderr).toBe(0);
  const [atLoad, later] = purchases(r.records!);
  expect(itemId(atLoad!), 'the push before the step is the page\'s own').toBe('gid://shopify/ProductVariant/40000000001');
  expect(itemId(later!)).toBe('40000000001');
  expect(consumerRead(r.records!)).toBe('40000000001');
  expect(r.records!.run.mutatedPushes).toBe(1);
}, 120_000);

test('M150-1 a page loaded after two steps gets the rules of both, from the one script that stays registered', async () => {
  const r = await run('mutate-pushes-two');
  expect(r.code, r.stderr).toBe(0);
  expect(purchases(r.records!)[0]!.args[0]).toMatchObject({ ecommerce: { currency: 'EUR', items: [{ item_id: '40000000001' }] } });
  expect(r.records!.run.mutatedPushes).toBe(1);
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
  expect(purchase(r.records!).args[0]).not.toHaveProperty('ecommerce');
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
