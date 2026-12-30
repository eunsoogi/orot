import type { LiveResultAuthority } from '@orot/agent-runtime';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ProviderErrorCode } from '@orot/model-runtime';
import type { HealthPatternPlan } from '../../healthEvidence/healthContext/healthPatternCatalog';
import type { healthPatternDisplayFacts } from '../../healthEvidence/healthContext/healthPatternComparison';
import type { HealthPatternSeries } from '../../healthEvidence/healthContext/healthPatternPairing';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { executionOptions } from './featureServiceExecution';
import type { PatternPresentation } from './healthPatternAnswerTask';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { RagConversationFailureKind } from '../../ragConversation/outcome';
import { stableJson } from './evidenceUtils';

export type Ready = Parameters<typeof executionOptions>[0]['selected'];
export type PatternAiSelector = (
  signal?: AbortSignal,
  isCurrent?: () => boolean,
  kind?: 'report' | 'report-membership',
) => Promise<Ready>;
export type Question = Readonly<{ plan: HealthPatternPlan; question: string }>;
export type Window = Readonly<HealthContextWindow>;
export type Selection = Readonly<{
  signal: AbortSignal;
  isCurrent(): boolean;
  registerScopeCleanup?(cleanup: () => Promise<void>): boolean;
}>;
export type PatternLaunchInput = Selection & {
  /** Asked right before each request to the model, which it may refuse. */
  readonly beforeModelRequest?: RagConversationObserver['beforeModelRequest'];
  publish?(
    result: PatternResult,
    authority: LiveResultAuthority,
  ): Promise<
    'published' | 'consent_required' | 'stale_evidence' | 'unavailable'
  >;
};
type Scope = Readonly<{ window: Window }>;

/** Bound by the existing recommendation owner to its exact current window.
 * These handles contain no detailed rows. The projector must use its existing
 * authorized catalog/source, not accept plan fields or record IDs from a model. */
export interface HealthPatternQuestionOwner {
  readonly question: Question;
  readonly window: Window;
  readonly isCurrent: () => boolean;
  readonly readSelectedSeries: (
    plan: HealthPatternPlan,
    scope: Scope,
    input: Selection,
  ) => Promise<
    | {
        status: 'ready';
        reproveScope(signal: AbortSignal): Promise<boolean>;
        /** Completed source actions recheck the same data owner, not the retired launch. */
        reproveSourceOwner(signal: AbortSignal): Promise<boolean>;
        registry: LocalEvidenceReferenceRegistry;
        exposure: HealthPatternSeries;
        outcome: HealthPatternSeries;
      }
    | { status: 'denied' | 'failed' | 'non-comparable' }
  >;
}
export type SelectedHealthPatternOutcome =
  | {
      status: 'denied' | 'cancelled' | 'non-comparable';
    }
  | { status: 'failed'; kind: RagConversationFailureKind }
  | { status: 'model-unavailable'; providerErrorCode?: ProviderErrorCode }
  | {
      status: 'ready' | 'no-meaningful-difference';
      question: Question;
      window: Window;
      presentation: PatternPresentation;
      comparison: ReturnType<typeof healthPatternDisplayFacts>;
      references: readonly EvidenceReference[];
    };

/** Keep graph and visible evidence references free of underlying record text. */
export function referenceOnly(reference: EvidenceReference): EvidenceReference {
  const {
    sourceKind,
    sourceId,
    sourceRevision,
    evidenceId,
    evidenceRevision,
    locator,
    effectiveTime,
    unit,
    reviewState,
  } = reference;
  return Object.freeze({
    sourceKind,
    sourceId,
    sourceRevision,
    evidenceId,
    evidenceRevision,
    locator,
    effectiveTime,
    ...(unit === undefined ? {} : { unit }),
    reviewState,
  });
}

export function selectionIdentity(selected: Ready) {
  return stableJson([
    selected.selection,
    selected.provider.id,
    selected.modelId,
    selected.recipient,
    selected.remoteProcessing,
    selected.option.privacyBoundary,
  ]);
}

export type PatternResult = Extract<
  SelectedHealthPatternOutcome,
  { status: 'ready' | 'no-meaningful-difference' }
>;
