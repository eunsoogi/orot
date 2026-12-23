import type { BridgeRequestRecord } from './appleTurnNativeModule';
import type { HostGeneration } from './appleTurnTransport';

const missing = (
  reason:
    'ambiguous_generation' | 'failed_first_answer' | 'native_tool_mismatch',
) => ({ status: 'unmeasured', reason }) as const;

/** Correlate the whole settled native answer chain, without counting later
 * generations. The first generation alone owns the instruction measurement. */
export function verifyHealthAnswerGenerations(
  input: {
    readonly bridge: readonly BridgeRequestRecord[];
    readonly generations: readonly HostGeneration[];
  },
  answers: readonly BridgeRequestRecord[],
) {
  if (
    input.generations.some(
      g => !input.bridge.some(r => r.requestId === g.bridgeRequestId),
    )
  )
    return missing('ambiguous_generation');
  let first: HostGeneration | undefined;
  let previousIndex = -1;
  for (const request of answers) {
    const matches = input.generations.filter(
      g => g.bridgeRequestId === request.requestId,
    );
    const generation = matches[0];
    if (
      input.bridge.filter(r => r.requestId === request.requestId).length !==
        1 ||
      !generation ||
      matches.length !== 1 ||
      !Number.isSafeInteger(generation.index) ||
      generation.index <= previousIndex
    )
      return missing('ambiguous_generation');
    // The native SDK host records this private successful early exit after
    // returning a checked tool result. It is not a terminal answer failure.
    const delivered =
      request.outcome === 'tool_calls' &&
      generation.failure === 'ResultDelivered' &&
      generation.failureCategory === 'result_delivered';
    if (
      (!delivered && (generation.failure || generation.failureCategory)) ||
      generation.endedAt === undefined
    )
      return missing('failed_first_answer');
    if (
      generation.toolCount !== request.tools.length ||
      generation.hasSchema !== request.hasSchema
    )
      return missing('native_tool_mismatch');
    first ??= generation;
    previousIndex = generation.index;
  }
  return first
    ? ({ status: 'selected', generation: first } as const)
    : missing('ambiguous_generation');
}
