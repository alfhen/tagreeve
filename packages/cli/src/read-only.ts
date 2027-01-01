import type { Scenario } from '@tagreeve/expect';
import { hasHandoff, hasPayment } from '@tagreeve/recorder';

export const READ_ONLY_WITH_TEST_PAYMENT = '--read-only cannot be used with --allow-test-payment: a test payment submits a card form, which is a write.';

/** Why a read-only run cannot play this scenario, or undefined. A payment step and a handoff step both send writes the guard cannot judge. */
export function readOnlyScenarioRefusal(scenario: Scenario): string | undefined {
  if (hasPayment(scenario)) return 'a read-only run cannot play a payment step: it submits a card form, which is a write. Run without --read-only.';
  if (hasHandoff(scenario)) return 'a read-only run cannot play a handoff step: a person acts in the page and the guard cannot judge what they submit. Run without --read-only.';
  return undefined;
}

/** `--read-only` judges only the writes Tagreeve stubs or aborts itself, which is stub mode. */
export const readOnlyNetworkRefusal = (mode: string): string =>
  `--read-only needs network mode "stub", not "${mode}": server and live runs send requests to hosts that the guard does not judge.`;

/** What a read-only run judges and what it does not. Printed before the browser starts. */
export const READ_ONLY_COVERAGE =
  'Read-only run: HTTP requests with a method other than GET, HEAD or OPTIONS that a page sends are judged. Not judged: GET requests that change state on the store, traffic of a service worker, WebSocket and WebRTC messages, reports the browser sends on its own, and a page that works around the hooks.';
