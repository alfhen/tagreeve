import { compilePushMutation } from '@tagreeve/expect';
import { expect, test } from 'vitest';
import { Recorder } from './recorder.ts';

const rule = (key: string) => compilePushMutation({ drop: [key] });

function fake(frames: { url?: string; evaluate: (script: string) => Promise<unknown>; isDetached?: () => boolean }[], networkMode = 'stub') {
  const scripts: string[] = [];
  const live = new Set<string>();
  const self = {
    options: { networkMode },
    mutationKey: '__tagreeve_test',
    mutationRules: [] as unknown[],
    run: {} as { mutatedPushes?: number },
    context: {
      addInitScript: (script: string) => {
        scripts.push(script);
        live.add(script);
        return Promise.resolve({ dispose: () => (live.delete(script), Promise.resolve()) });
      },
      pages: () => [{ isClosed: () => false, frames: () => frames.map((f) => ({ url: () => f.url ?? 'http://localhost/', isDetached: f.isDetached ?? (() => false), evaluate: f.evaluate })) }],
    },
  };
  const add = (r: ReturnType<typeof rule>) => Recorder.prototype.addPushMutation.call(self as never, r);
  return { self, scripts, live, add };
}

test('each step registers one init script with every rule so far, retires the older one, and evaluates it in each open frame', async () => {
  const evaluated: string[] = [];
  const { self, scripts, live, add } = fake([{ evaluate: (s) => (evaluated.push(s), Promise.resolve('installed')) }, { evaluate: () => Promise.resolve('installed') }]);
  await add(rule('a'));
  await add(rule('b'));
  expect(scripts).toHaveLength(2);
  expect([...live]).toEqual([scripts[1]]);
  expect(scripts[1]!.match(/"drop":\[\[\{"key":"[ab]"/g)).toHaveLength(2);
  expect(evaluated).toEqual(scripts);
  expect(self.run.mutatedPushes).toBe(0);
});

test('a frame that cannot take the rules fails the step, and one that went away does not', async () => {
  await expect(fake([{ evaluate: () => Promise.reject(new Error('Protocol error')) }]).add(rule('a'))).rejects.toThrow('could not be installed in an open frame');
  await expect(fake([{ evaluate: () => Promise.resolve('held') }]).add(rule('a'))).rejects.toThrow('the dataLayer hook is not there');
  await expect(fake([{ evaluate: () => Promise.reject(new Error('Execution context was destroyed, most likely because of a navigation')) }]).add(rule('a'))).resolves.toBeUndefined();
  await expect(fake([{ evaluate: () => Promise.reject(new Error('x')), isDetached: () => true }]).add(rule('a'))).resolves.toBeUndefined();
});

test('outside stub mode nothing is installed', async () => {
  const { scripts, add } = fake([], 'live');
  await expect(add(rule('a'))).rejects.toThrow('needs network mode "stub"');
  expect(scripts).toEqual([]);
});
