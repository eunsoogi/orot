import type { NativeContextTokenCounter } from '@orot/model-runtime';
import type { createAppleTurnNativeModule } from './appleTurnNativeModule';
import type { HostGeneration } from './appleTurnTransport';

/** After timing ends, recount the app's original requests through its actual
 * module. Compare by piece kind with the values the SDK received. The app
 * may cache or batch pieces during packing, so keep those calls separate. */
export async function checkAppleTurnCounts(
  native: ReturnType<typeof createAppleTurnNativeModule>,
  counter: NativeContextTokenCounter,
  generations: readonly HostGeneration[],
) {
  const packing = native.counting();
  for (const generation of generations) {
    const { usage } = generation;
    if (
      !generation.sessionId ||
      generation.endedAt === undefined ||
      !usage ||
      !Object.values(usage).every(n => Number.isSafeInteger(n) && n >= 0) ||
      usage.cached > usage.input ||
      usage.reasoning > usage.output
    )
      throw new Error(`Invalid SDK usage for generation ${generation.index}.`);
    const source = generation.bridgeRequestId
      ? native.source(generation.bridgeRequestId)
      : undefined;
    if (!source) throw new Error('Missing source for an SDK generation.');
    const pieces = counter.requestPieces(source);
    const counts = await counter.countPieces(pieces);
    const actual = generation.nativeTokens;
    if (
      counts.length !== pieces.length ||
      generation.hasSchema !== pieces.some(piece => piece.kind === 'schema')
    )
      throw new Error('The app and SDK received different token count pieces.');
    pieces.forEach(({ kind }, index) => {
      const count = counts[index];
      if (
        count === undefined ||
        !Number.isSafeInteger(count) ||
        count < 0 ||
        count !== actual[kind]
      )
        throw new Error(
          `Generation ${generation.index} ${kind} tokens: app ${count}, SDK ${actual[kind]}.`,
        );
    });
  }
  if (native.counting().calls - packing.calls !== generations.length)
    throw new Error('A token count bypassed the native module.');
  return { packing, verifiedGenerations: generations.length };
}

export type AppleTurnCountCheck = Awaited<
  ReturnType<typeof checkAppleTurnCounts>
>;
