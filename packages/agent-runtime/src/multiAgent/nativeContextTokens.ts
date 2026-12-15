import {
  nativeContextTokenCounter,
  type ContextTokenPiece,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type NativeContextTokenCounter,
} from '@orot/model-runtime';
import {
  ANALYSIS_RESPONSE_RESERVE,
  fitsAnalysisContext,
  nativeAnalysisWindow,
} from './analysisContextBudget';
import type { MultiAgentExecutionIdentity } from './contracts';

/** Matches the fixed framing room the native send-time check adds. */
export const NATIVE_ENVELOPE_RESERVE = 256;
// Keys hold piece text; bound memory, not correctness (a miss only recounts).
const CACHE_LIMIT = 256;

function pieceKey(piece: ContextTokenPiece) {
  return (
    piece.kind + '\u0000' + ('text' in piece ? piece.text : (JSON.stringify(piece.value) ?? ''))
  );
}

/** Counts each distinct piece once per provider, across turns. Pieces are
 * keyed by content, so unchanged instructions, tools and schema are read from
 * the cache and only new pieces reach the bridge, in one call per request. */
export class NativeContextTokenMeter {
  private readonly counts = new Map<string, number>();

  constructor(private readonly counter: NativeContextTokenCounter) {}

  async prepare(pieces: readonly ContextTokenPiece[]): Promise<void> {
    const missing = new Map<string, ContextTokenPiece>();
    for (const piece of pieces) {
      const key = pieceKey(piece);
      if (!this.counts.has(key)) missing.set(key, piece);
    }
    if (!missing.size) return;
    const batch = [...missing.values()];
    const counted = await this.counter.countPieces(batch);
    if (
      counted.length !== batch.length ||
      !counted.every((count) => Number.isSafeInteger(count) && count >= 0)
    )
      throw new Error('The native token count was invalid.');
    [...missing.keys()].forEach((key, index) => this.remember(key, counted[index]!));
  }

  /** A prepared piece's native count; never an estimate. */
  tokens(piece: ContextTokenPiece): number {
    const count = this.counts.get(pieceKey(piece));
    if (count === undefined) throw new Error('The piece was not counted natively.');
    return count;
  }

  /** The same sum of prompt, instructions, tools and schema as the send-time check. */
  sum(pieces: readonly ContextTokenPiece[]): number {
    return pieces.reduce((total, piece) => total + this.tokens(piece), 0);
  }

  async requestTokens(request: LanguageModelRequest): Promise<number> {
    const pieces = this.counter.requestPieces(request);
    await this.prepare(pieces);
    return this.sum(pieces);
  }

  private remember(key: string, count: number) {
    if (this.counts.size >= CACHE_LIMIT) {
      const oldest = this.counts.keys().next();
      if (!oldest.done) this.counts.delete(oldest.value);
    }
    this.counts.set(key, count);
  }
}

const meters = new WeakMap<NativeContextTokenCounter, NativeContextTokenMeter>();

/** The provider's shared meter, only where the SDK also certifies admission. */
export function nativeContextMeter(
  provider: LanguageModelProvider,
  execution: MultiAgentExecutionIdentity,
): { readonly meter: NativeContextTokenMeter; readonly window: number } | undefined {
  const window = nativeAnalysisWindow(execution, provider.capabilities.contextWindowTokens);
  const counter = window === undefined ? undefined : nativeContextTokenCounter(provider);
  if (!counter || window === undefined) return undefined;
  let meter = meters.get(counter);
  if (!meter) meters.set(counter, (meter = new NativeContextTokenMeter(counter)));
  return { meter, window };
}

/** The same sum and reserve as the native send-time check. A request without
 * an output limit reserves the shared default; the SDK check still refuses it. */
export function fitsNativeContext(tokens: number, request: LanguageModelRequest, window: number) {
  const output = request.maxOutputTokens ?? ANALYSIS_RESPONSE_RESERVE;
  return (
    Number.isSafeInteger(output) &&
    output > 0 &&
    output <= window &&
    tokens + output + NATIVE_ENVELOPE_RESERVE <= window
  );
}

/** Include, trim and stage decisions on the local native route use native
 * counts. Without a counter, or when counting fails, the shared estimate
 * decides exactly as before; the native send-time check stays the final gate. */
export async function fitsSelectedAnalysisContext(
  provider: LanguageModelProvider,
  execution: MultiAgentExecutionIdentity,
  request: LanguageModelRequest,
  selectedWindowTokens: number | undefined,
): Promise<boolean> {
  const native = nativeContextMeter(provider, execution);
  if (native) {
    let tokens: number | undefined;
    try {
      tokens = await native.meter.requestTokens(request);
    } catch {
      tokens = undefined;
    }
    if (tokens !== undefined) return fitsNativeContext(tokens, request, native.window);
  }
  return fitsAnalysisContext(
    request,
    provider.capabilities.contextWindowTokens,
    selectedWindowTokens,
  );
}
