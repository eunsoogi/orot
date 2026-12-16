import type { ProcessingDeclaration } from './processing';

/** Optional wire guidance. None of these change a feature's access to data or tools. */
export interface LanguageModelGuidance {
  /** This adapter can carry integer minimum guidance on native tool inputs. */
  readonly nativeToolIntegerMinimum?: true;
  /** Tool serializer understands tagged Visit periods and query-field guidance. */
  readonly nativeVisitToolGuidance?: true;
  /** Native guided snapshots expose ordered, closed discriminators before answer prose. */
  readonly orderedStructuredStream?: true;
  /** Serializer can compact app-proven health rows while retaining source identity. */
  readonly canonicalHealthPrompt?: true;
}

/** Adapter declarations that describe the wire and processing boundary only. */
export interface LanguageModelDeclarations extends LanguageModelGuidance, ProcessingDeclaration {
  /** This route can stop a silent reply after a completed local lookup. */
  readonly lookupAnswerWatchdog?: true;
}
