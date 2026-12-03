import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step {
  run?: string;
  uses?: string;
}

interface Job {
  container?: string | { image?: string };
  steps?: Step[];
}

const workflow = parse(readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')) as { jobs: Record<string, Job> };
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies: { playwright: string } };
const job = workflow.jobs['e2e-shard'];
const steps = job?.steps ?? [];

describe('ci.yml e2e-shard job', () => {
  it('runs in the Playwright image that matches the playwright dependency', () => {
    const image = typeof job?.container === 'string' ? job.container : job?.container?.image;
    expect(image).toBe(`mcr.microsoft.com/playwright:v${pkg.dependencies.playwright}-noble`);
  });

  it('installs no browser or system packages', () => {
    const text = steps.map((s) => `${s.run ?? ''} ${s.uses ?? ''}`).join('\n');
    expect(text).not.toMatch(/playwright install|install-deps|apt-get|apt install/);
  });

  it('runs the shard command', () => {
    expect(steps.some((s) => s.run?.trim() === 'pnpm e2e --shard=${{ matrix.shard }}/4')).toBe(true);
  });
});
