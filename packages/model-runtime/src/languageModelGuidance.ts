import type { LanguageModelProvider } from './contracts';
import type { ProcessingDeclaration } from './processing';

/** Optional wire guidance. None of these change a feature's access to data or tools. */
export interface LanguageModelGuidance {
  /** This wire can keep instructions and authorized tools ahead of Conversation history. */
  readonly orderedConversationPrefix?: true;
  /** Keep declarations while explicitly forbidding calls when only the budget ran out. */
  readonly toolChoiceNone?: true;
  /** Some adapters also expose the original diagnostic read-status categories. */
  readonly reportsCacheReadStatus?: true;
  /** This adapter can carry integer minimum guidance on native tool inputs. */
  readonly nativeToolIntegerMinimum?: true;
  /** Tool serializer understands tagged Visit periods and query-field guidance. */
  readonly nativeVisitToolGuidance?: true;
  /** Exposes private JSON prefixes and cancels the active request on iterator return.
   * Order is requested, never assumed. A prompt can carry the schema instead of a wire field. */
  readonly orderedStructuredStream?: true;
  /** Prefer the shorter ordinary dialogue and optional layout guidance on fresh sends. */
  readonly compactConversationPrompt?: true;
  /** Serializer can compact app-proven health rows while retaining source identity. */
  readonly canonicalHealthPrompt?: true;
  /** Retain the conservative compact estimate when staging remote report continuations. */
  readonly analysisContinuationContext?: 'compact';
}

/** Adapter declarations that describe the wire and processing boundary only. */
export interface LanguageModelDeclarations extends LanguageModelGuidance, ProcessingDeclaration {
  /** This route can stop a silent reply after a completed local lookup. */
  readonly lookupAnswerWatchdog?: true;
}

/** A disabled or missing stream must keep its ordinary completion path.
 * `structuredOutputStreaming: false` only hides partial output from display;
 * an ordered stream can still feed the private early-stop decision. */
export function canStreamOrderedResult(provider?: LanguageModelProvider): boolean {
  const capabilities = provider?.capabilities;
  return Boolean(
    capabilities?.orderedStructuredStream &&
    capabilities.streaming &&
    capabilities.toolCalling &&
    typeof provider?.stream === 'function',
  );
}
