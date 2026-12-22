import type { NativeContextTokenCounter } from '@orot/model-runtime';
import type { createAppleTurnNativeModule } from './appleTurnNativeModule';
import type { HostGeneration } from './appleTurnTransport';

/** Mirrors the first request in AppleKeptConversation. */
const keptBasePrompt = (base: string) => base + '\nReply with OK only.';

/** After timing ends, recount the app's original requests through its actual
 * module. Compare by piece kind with the values the SDK received. The app
 * may cache or batch pieces during packing, so keep those calls separate. */
export async function checkAppleTurnCounts(
  native: ReturnType<typeof createAppleTurnNativeModule>,
  counter: NativeContextTokenCounter,
  generations: readonly HostGeneration[],
  /** What the app itself counted during the turn, when that was read earlier. */
  packing = native.counting(),
) {
  const { calls } = native.counting();
  /** What each kept session read first, by session id. */
  const bases = new Map<string, string>();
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
    const actual = generation.nativeTokens;
    const { kept, keptAside, prompt } = source.wire;
    if (kept || keptAside) {
      // A kept session receives only new input. Building it, or using it after
      // another model use, adds one request that reads the response format. No
      // request repeats the schema.
      if (kept) bases.set(kept.session, kept.base);
      const base = bases.get(kept?.session ?? keptAside!);
      const sent = [prompt, ...(base ? [keptBasePrompt(base)] : [])];
      const counts = await counter.countPieces(
        sent.map(text => ({ kind: 'prompt', text })),
      );
      if (actual.schema !== 0 || !counts.some(n => n === actual.prompt))
        throw new Error(
          `Generation ${generation.index} read input outside its kept session.`,
        );
      continue;
    }
    const pieces = counter.requestPieces(source.request);
    const counts = await counter.countPieces(pieces);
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
  if (native.counting().calls - calls !== generations.length)
    throw new Error('A token count bypassed the native module.');
  return { packing, verifiedGenerations: generations.length };
}

export type AppleTurnCountCheck = Awaited<
  ReturnType<typeof checkAppleTurnCounts>
>;
