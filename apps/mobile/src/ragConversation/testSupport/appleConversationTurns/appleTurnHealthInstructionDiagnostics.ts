import type { BridgeRequestRecord } from './appleTurnNativeModule';
import type { HostGeneration } from './appleTurnTransport';
import type { findFirstHealthAnswerGeneration } from './appleTurnHealthInstructions';

/** Closed diagnostic metadata only. Failed/unverified rounds stay unmeasured;
 * the actual SDK's observed count is not an accepted benchmark witness. */
export function healthInstructionDiagnostics(
  input: {
    readonly bridge: readonly BridgeRequestRecord[];
    readonly generations: readonly HostGeneration[];
  },
  selected: ReturnType<typeof findFirstHealthAnswerGeneration>,
  countAttempted: boolean,
  verified: HostGeneration | undefined,
) {
  const requestOrdinals = (id: string | undefined) =>
    input.bridge.flatMap((request, index) =>
      id !== undefined && request.requestId === id ? [index + 1] : [],
    );
  const sessions = [...new Set(input.generations.map(g => g.sessionId))];
  const requests = input.bridge.map((request, index) => ({
    ordinal: index + 1,
    stage: request.stage,
    method: request.method,
    hasSchema: request.hasSchema,
    outcome: request.outcome ?? 'pending',
    tools: request.tools,
    calledTools: request.calledTools ?? [],
  }));
  const generations = input.generations.map(generation => ({
    index: generation.index,
    requestOrdinals: requestOrdinals(generation.bridgeRequestId),
    sessionOrdinal: generation.sessionId
      ? sessions.indexOf(generation.sessionId) + 1
      : null,
    route: generation.route,
    toolCount: generation.toolCount,
    hasSchema: generation.hasSchema,
    settled: generation.endedAt !== undefined,
    failureCategory: generation.failureCategory ?? null,
    sdkInstructions: generation.nativeTokens.instructions ?? null,
  }));
  // The existing selector proves the complete, ordered one-to-one answer
  // chain. Only that proof permits a named terminal generation; an ambiguous
  // sample retains all observations without choosing a replacement request.
  const terminalRequest =
    selected.status === 'selected' ? input.bridge.at(-1) : undefined;
  const terminal = terminalRequest
    ? input.generations.find(
        g => g.bridgeRequestId === terminalRequest.requestId,
      )
    : undefined;
  const selection =
    selected.status === 'selected' && terminal && terminalRequest
      ? {
          status: 'selected' as const,
          firstRequestOrdinal: requestOrdinals(selected.request.requestId)[0],
          firstGenerationIndex: selected.generation.index,
          terminalRequestOrdinal: requestOrdinals(terminalRequest.requestId)[0],
          terminalGenerationIndex: terminal.index,
        }
      : selected.status === 'unmeasured'
        ? selected
        : { status: 'unmeasured' as const, reason: 'ambiguous_generation' };
  return {
    selection,
    nativeCountVerification:
      countAttempted &&
      selected.status === 'selected' &&
      verified === selected.generation
        ? 'verified_first_generation'
        : countAttempted
          ? 'unverified'
          : 'not_attempted',
    requests,
    generations,
  } as const;
}
