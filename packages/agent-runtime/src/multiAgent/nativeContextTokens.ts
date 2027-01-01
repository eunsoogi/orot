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
  fitsRoutedAnalysisContext,
  nativeAnalysisWindow,
} from './analysisContextBudget';
import type { MultiAgentExecutionIdentity } from './contracts';
import { nativeReportContext } from './nativeReportContext';
import { utf8ByteLength } from './protocol';

/** Matches the fixed framing room the native send-time check adds. */
export const NATIVE_ENVELOPE_RESERVE = 256;
// Keys hold piece text; bound memory, not correctness (a miss only recounts).
const CACHE_LIMIT = 256;

function pieceKey(piece: ContextTokenPiece) {
  return (
    piece.kind + '\u0000' + ('text' in piece ? piece.text : (JSON.stringify(piece.value) ?? ''))
  );
}

/** Most tokens the on-device tokenizer uses for ordinary conversation text.
 * Measured on the host: one per digit, 0.6 per character of Korean prose, less
 * than one per other ASCII character. The shared estimate charges Hangul three.
 * Letters outside ASCII and Hangul syllables keep their UTF-8 byte cost. */
function proseTokenCeiling(text: string) {
  const other = text.replace(/[ -~가-힣]/g, '');
  return text.length - other.length + utf8ByteLength(other);
}

/** Counts each distinct piece once per provider, across turns. Pieces are
 * keyed by content, so unchanged instructions, tools and schema are read from
 * the cache and only new pieces reach the bridge, in one call per request.
 * A request sums the values it read or received itself, so a later eviction
 * can never drop a piece it needs, and concurrent requests share one count of
 * the same piece while it is in flight. */
export class NativeContextTokenMeter {
  private readonly counts = new Map<string, number>();
  private readonly pending = new Map<string, Promise<number>>();

  constructor(private readonly counter: NativeContextTokenCounter) {}

  /** Native counts in the order given; never an estimate. */
  count(pieces: readonly ContextTokenPiece[]): Promise<number[]> {
    const keys = pieces.map(pieceKey);
    const missing = new Map<string, ContextTokenPiece>();
    keys.forEach((key, index) => {
      if (!this.counts.has(key) && !this.pending.has(key)) missing.set(key, pieces[index]!);
    });
    if (missing.size) {
      const batch = this.counter.countPieces([...missing.values()]).then((counted) => {
        if (
          counted.length !== missing.size ||
          !counted.every((count) => Number.isSafeInteger(count) && count >= 0)
        )
          throw new Error('The native token count was invalid.');
        return counted;
      });
      [...missing.keys()].forEach((key, index) => {
        const value = batch.then((counted) => this.remember(key, counted[index]!));
        this.pending.set(key, value);
        // Settled counts leave the in-flight table; failures are not cached.
        value.then(
          () => this.pending.delete(key),
          () => this.pending.delete(key),
        );
      });
    }
    // Cached values are read now, before any other count can evict them.
    return Promise.all(keys.map((key) => this.read(key) ?? this.pending.get(key)!));
  }

  /** No fewer tokens than these pieces take, without asking the model: known counts,
   * plus a ceiling for new prompt text. Undefined when another piece has no count. */
  ceiling(pieces: readonly ContextTokenPiece[]): number | undefined {
    let total = 0;
    for (const piece of pieces) {
      const known = this.read(pieceKey(piece));
      if (known === undefined && piece.kind !== 'prompt') return undefined;
      total += known ?? proseTokenCeiling(piece.kind === 'prompt' ? piece.text : '');
    }
    return total;
  }

  requestCeiling(request: LanguageModelRequest): number | undefined {
    return this.ceiling(this.counter.requestPieces(request));
  }

  /** The same sum of prompt, instructions, tools and schema as the send-time check. */
  async requestTokens(request: LanguageModelRequest): Promise<number> {
    const counts = await this.count(this.counter.requestPieces(request));
    return counts.reduce((total, count) => total + count, 0);
  }

  /** Least recently used eviction: pieces every request reuses stay cached. */
  private read(key: string): number | undefined {
    const count = this.counts.get(key);
    if (count === undefined) return undefined;
    this.counts.delete(key);
    this.counts.set(key, count);
    return count;
  }

  private remember(key: string, count: number) {
    if (!this.counts.has(key) && this.counts.size >= CACHE_LIMIT) {
      const oldest = this.counts.keys().next();
      if (!oldest.done) this.counts.delete(oldest.value);
    }
    this.counts.set(key, count);
    return count;
  }
}

const meters = new WeakMap<NativeContextTokenCounter, NativeContextTokenMeter>();

/** The provider's shared meter, whatever the route. Callers decide whether
 * the route's send-time check is native; only then is the count used. */
export function nativeTokenMeter(
  provider: LanguageModelProvider,
): NativeContextTokenMeter | undefined {
  const counter = nativeContextTokenCounter(provider);
  if (!counter) return undefined;
  let meter = meters.get(counter);
  if (!meter) meters.set(counter, (meter = new NativeContextTokenMeter(counter)));
  return meter;
}

/** The provider's shared meter, only where the SDK also certifies admission. */
export function nativeContextMeter(
  provider: LanguageModelProvider,
  execution: MultiAgentExecutionIdentity,
): { readonly meter: NativeContextTokenMeter; readonly window: number } | undefined {
  const window = nativeAnalysisWindow(execution, provider.capabilities.contextWindowTokens);
  const meter = window === undefined ? undefined : nativeTokenMeter(provider);
  if (!meter || window === undefined) return undefined;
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

/** The native decision for this exact request, or undefined when this route
 * has no native count (no counter, not the local native route, or a failed
 * count). Callers then keep their former behavior. */
export async function nativeAnalysisFit(
  provider: LanguageModelProvider,
  execution: MultiAgentExecutionIdentity,
  request: LanguageModelRequest,
): Promise<boolean | undefined> {
  const report = nativeReportContext(provider, execution);
  if (report) {
    if (report.route !== 'on-device' || report.measuredWindow === undefined) return;
    const meter = nativeTokenMeter(provider);
    if (!meter) return;
    try {
      // Only actual SDK counts and the selected measured window inform fit.
      // Do not discard the last 1,280 tokens for a fictional output reservation.
      return (await meter.requestTokens(request)) < report.measuredWindow;
    } catch {
      return;
    }
  }
  const native = nativeContextMeter(provider, execution);
  if (!native) return undefined;
  try {
    return fitsNativeContext(await native.meter.requestTokens(request), request, native.window);
  } catch {
    return undefined;
  }
}

/** Include, trim and stage decisions on the local native route use native
 * counts, falling back to the local estimate if counting is unavailable.
 * Remote continuations use the same routed limits as their final admission
 * unless the adapter retains the compact continuation policy. */
export async function fitsSelectedAnalysisContext(
  provider: LanguageModelProvider,
  execution: MultiAgentExecutionIdentity,
  request: LanguageModelRequest,
  selectedWindowTokens: number | undefined,
): Promise<boolean> {
  const measured = await nativeAnalysisFit(provider, execution, request);
  // PCC does not expose the selected session window here. Neither a local
  // counter nor the compact prompt contract describes PCC capacity.
  if (nativeReportContext(provider, execution)) return measured ?? true;
  return (
    measured ??
    (execution.remoteProcessing && provider.capabilities.analysisContinuationContext !== 'compact'
      ? fitsRoutedAnalysisContext(
          request,
          true,
          provider.capabilities.contextWindowTokens,
          selectedWindowTokens,
        )
      : fitsAnalysisContext(
          request,
          provider.capabilities.contextWindowTokens,
          selectedWindowTokens,
        ))
  );
}
