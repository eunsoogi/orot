import { invokeProductionRequest } from '@orot/agent-runtime';
import type { LookupAnswerWatchdog } from '@orot/model-runtime';
import {
  AppleFoundationModelsProvider,
  type AppleNativeStreamPacket,
} from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { apiKey, chatGPT, request, type Route } from './lookupAnswerRoutes';

/** Native snapshots through a queue the test controls. */
export function apple(route: 'on-device' | 'private-cloud-compute'): Route {
  const native = new FakeNativeBridge();
  const queues: { push(packet: AppleNativeStreamPacket): void }[] = [];
  native.stream = () => {
    const pending: AppleNativeStreamPacket[] = [];
    let wake: (() => void) | undefined;
    queues.push({
      push(packet) {
        pending.push(packet);
        wake?.();
      },
    });
    return (async function* () {
      while (true) {
        const packet = pending.shift();
        if (packet) {
          yield packet;
          if (packet.type !== 'snapshot') return;
          continue;
        }
        await new Promise<void>(resolve => {
          wake = resolve;
        });
      }
    })();
  };
  let text = '';
  const finish = (answer: string) => ({
    type: 'completed' as const,
    response: {
      text: answer,
      toolCalls: [],
      finishReason: 'complete' as const,
    },
  });
  return {
    provider: new AppleFoundationModelsProvider(native, route),
    kinds: ['text'],
    started: () => queues.length,
    cancelled: () => native.cancelled.length,
    progress() {
      text += '.';
      queues.at(-1)!.push({ type: 'snapshot', text });
    },
    // The SDK can repeat an unchanged snapshot. That is not new output.
    keepAlive: () => queues.at(-1)!.push({ type: 'snapshot', text }),
    complete: answer => queues.at(-1)!.push(finish(answer)),
    late: () => queues[0]!.push(finish('late')),
  };
}

export const remote = { firstProgressMs: 120_000, progressGapMs: 30_000 };
export const routes: readonly [string, () => Route, LookupAnswerWatchdog][] = [
  ['ChatGPT', chatGPT, remote],
  ['Claude', () => apiKey('anthropic-api'), remote],
  ['Gemini', () => apiKey('gemini-api'), remote],
  [
    'Apple Intelligence',
    () => apple('on-device'),
    { firstProgressMs: 150_000, progressGapMs: 20_000 },
  ],
  ['Private Cloud Compute', () => apple('private-cloud-compute'), remote],
];

export function invoke(
  route: Route,
  signal = new AbortController().signal,
  watch = true,
) {
  const outcome: { value?: string; code?: string; error?: unknown } = {};
  const done = invokeProductionRequest(
    route.provider,
    request,
    signal,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    watch ? 'lookup_answer' : undefined,
  ).then(
    response => {
      outcome.value = response.text;
    },
    (error: { code?: string }) => {
      outcome.code = error?.code;
      outcome.error = error;
    },
  );
  return { outcome, done };
}
