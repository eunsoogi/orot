import type { EvidenceSourceReadResult } from '../../aiFeatures/integration/evidenceRegistry';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import type { PatternComposerOrigin } from '../../ragConversation/healthPatternComposerTurn';
import type { RagConversationFailureKind } from '../../ragConversation/outcome';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ProviderErrorCode } from '@orot/model-runtime';
import type { HealthPatternPlan } from '../../healthEvidence/healthContext/healthPatternCatalog';

export type HealthPatternPreparationPhase =
  'preparing' | 'unavailable' | 'ready';
export const defaultHealthPatternWeeks = 4;
export type HealthPatternWindowWeeks = 2 | 4 | 8;

export type PreparedHealthPatternQuestion = Readonly<{
  plan: HealthPatternPlan;
  question: string;
  /** Supported topic without a current certificate for answer generation. */
  insufficientData?: true;
}>;

export type ComparableHealthPattern = Readonly<{
  status: 'ready' | 'no-meaningful-difference';
  question: string;
  period: string;
  statement: string;
  comparison: string;
  /** The observed scalar is already shown in the statement, not a second group. */
  comparisonRepeatsStatement?: true;
  rule: string;
  references: readonly EvidenceReference[];
  /** The existing conversation store's exact committed answer prose, never evidence authority. */
  retainedAnswer?: string;
}>;

export type HealthPatternScreenOutcome =
  | ComparableHealthPattern
  | Readonly<{
      status: 'non-comparable' | 'denied' | 'cancelled';
    }>
  | Readonly<{
      status: 'failed';
      /** Absent only when no analysis reported a cause. */
      kind?: RagConversationFailureKind;
    }>
  | Readonly<{
      status: 'model-unavailable';
      providerErrorCode?: ProviderErrorCode;
    }>;

/** The canonical analysis owner, not this presentation, prepares and validates plans and outcomes. */
export interface HealthPatternScreenOwner {
  /** Immutable cached snapshot. Notify subscribers when its identity changes. */
  readonly windows: readonly Readonly<{
    weeks: HealthPatternWindowWeeks;
    questions: readonly PreparedHealthPatternQuestion[];
  }>[];
  readonly ownsData: () => boolean;
  readonly canAct: () => boolean;
  readonly subscribe: (callback: () => void) => () => void;
  readonly launchSelected: (
    selected: PreparedHealthPatternQuestion,
    scope: {
      readonly weeks: HealthPatternWindowWeeks;
      readonly signal: AbortSignal;
      readonly isCurrent: () => boolean;
      readonly composerOrigin?: PatternComposerOrigin;
    },
  ) => Promise<HealthPatternScreenOutcome>;
  readonly initialOutcome?: ComparableHealthPattern;
  readonly openSource: (
    result: ComparableHealthPattern,
    reference: EvidenceReference,
  ) => void;
}

/** Active local route borrows one already-open protected canonical owner. */
export interface HealthPatternRouteCapability {
  readonly acquire: (scope: {
    readonly isCurrent: () => boolean;
    readonly signal: AbortSignal;
    readonly retire: () => void;
    readonly store: ConversationSessions;
  }) => Promise<HealthPatternReadOwner | undefined>;
}

export interface HealthPatternReadOwner {
  /** Already admitted presentation, distinct from authority to execute a request. */
  readonly ownsPresentation?: () => boolean;
  readonly subscribeAuthorization?: (listener: () => void) => () => void;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly dispose: () => void;
  readonly confirm: () => Promise<boolean>;
  readonly launch: (
    question: PreparedHealthPatternQuestion,
    window: HealthContextWindow,
    scope: {
      readonly weeks: HealthPatternWindowWeeks;
      readonly isCurrent: () => boolean;
      readonly signal: AbortSignal;
      readonly composerOrigin?: PatternComposerOrigin;
    },
  ) => Promise<HealthPatternScreenOutcome>;
  readonly readSource: (
    result: ComparableHealthPattern,
    reference: EvidenceReference,
    isCurrent: () => boolean,
    signal: AbortSignal,
  ) => Promise<EvidenceSourceReadResult>;
}

/** Pending and failed reads never present as a verified empty period. */
export function healthPatternPreparationPhase(
  hasOwner: boolean,
  acquisition: 'pending' | 'settled',
  hasSummaryReader: boolean,
  summary: 'ready' | 'unavailable' | undefined,
): HealthPatternPreparationPhase {
  if (!hasOwner) return acquisition === 'pending' ? 'preparing' : 'unavailable';
  return hasSummaryReader ? (summary ?? 'preparing') : 'unavailable';
}
