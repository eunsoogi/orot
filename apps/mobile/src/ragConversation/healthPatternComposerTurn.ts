import type { RagConversationObserver } from './conversationObserver';
import type { RagConversationOutcome } from './outcome';

/** Exact in-flight ordinary composer observer; never stored on an archive or route. */
export type PatternComposerOrigin = Readonly<{
  request: string;
  observer: RagConversationObserver;
}>;
/** One explicit composer turn's immutable list of already admitted suggestions. */
export interface HealthPatternComposerTurn {
  readonly isCurrent: () => boolean;
  readonly weeks: 2 | 4 | 8;
  readonly planIds: readonly string[];
  readonly select: (
    planId: string,
    signal: AbortSignal,
    isCurrent: () => boolean,
    origin: PatternComposerOrigin,
  ) => Promise<RagConversationOutcome>;
}
