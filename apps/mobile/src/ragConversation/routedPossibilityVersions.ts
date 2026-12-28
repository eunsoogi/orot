import { resolveStagedAnalysisCapabilities } from '@orot/model-runtime';
import { conversationIntentRequests } from '../aiFeatures/integration/conversationIntent';
import type { RagConversationRunOptions } from './service';
import {
  routedPossibilitySourceVersion,
  routedSourceBindingPlanners,
} from './routedPossibilitySourceVersion';
import { createClosedReportEvidenceNames } from './closedReportEvidenceNames';
import { ownedPossibilityFinalGuidance } from './ownedPossibilityFinalGuidance';
import type {
  EvidenceItem,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { createOwnedRepeatedHealthReadProof } from './ownedRepeatedHealthReadProof';
import {
  chooseExplicitPossibilityVersion,
  routedPortableAliasCorrectionVersion,
  routedExternalReportOutputVersion,
  routedStagedAliasCorrectionVersion,
  routedStagedConsultedVersion,
  overviewConsultedPossibilityPlanners,
} from './routedPossibilityExperimentOwners';
export {
  correctsRoutedPossibilityWithoutRejectedResponse,
  routedExternalReportOutputVersion,
  optInRoutedPossibilityAliasCorrection,
  optInStagedConsultedPossibility,
  routedStagedConsultedVersion,
} from './routedPossibilityExperimentOwners';
export const routedPossibilityAnalysisVersion = '79';
export const routedPortableResearchVersion = '80';
export const routedStagedNativeVersion = '82';
export const routedStagedNarrowVersion = '83';
export const routedClosedNativePackingVersion = '93';
export const routedClosedNativeScoutVersion = '94';
export const routedFixedOverviewPossibilityVersion = '95';
export const routedEvidenceAwareOverviewVersion = '96';
export const routedRelativeOverviewVersion = '97';
export const routedCompactScoutOverviewVersion = '98';
export const routedSettledRepeatOverviewVersion = '99';
export const routedPreparedOverviewVersion = '100';
export const routedStructuredOverviewVersion = '101';
export const routedStructuredCorrectionOverviewVersion = '102';
export const routedGuidedBodyOverviewVersion = '103';
export const routedSupportingEvidenceOverviewVersion = '104';
export const routedNamedEvidenceOverviewVersion = '105';
export const routedRecoveredCitationOverviewVersion = '108';
const usesNamedEvidence = (version: string) =>
  version === routedNamedEvidenceOverviewVersion ||
  version === routedRecoveredCitationOverviewVersion;
export const usesOwnedSupportingEvidence = (version: string) =>
  version === routedSupportingEvidenceOverviewVersion ||
  usesNamedEvidence(version);
export const usesCompactScoutOverview = (version: string) =>
  version === routedCompactScoutOverviewVersion ||
  version === routedSettledRepeatOverviewVersion ||
  version === routedPreparedOverviewVersion ||
  usesStructuredOverview(version);
const usesStructuredOverview = (version: string) =>
  version === routedStructuredOverviewVersion ||
  version === routedStructuredCorrectionOverviewVersion ||
  version === routedGuidedBodyOverviewVersion ||
  usesOwnedSupportingEvidence(version);
export const usesRelativeOverview = (version: string | undefined) =>
  version === routedRelativeOverviewVersion ||
  (version !== undefined && usesCompactScoutOverview(version));
export const usesEvidenceAwareOverview = (version: string | undefined) =>
  version === routedEvidenceAwareOverviewVersion ||
  usesRelativeOverview(version);
export const usesFixedOverviewRead = (version: string | undefined) =>
  version === routedFixedOverviewPossibilityVersion ||
  usesEvidenceAwareOverview(version);
export const usesClosedPossibilityScout = (version: string | undefined) =>
  version === routedClosedNativeScoutVersion || usesFixedOverviewRead(version);
export function routedScoutFlags<T>(
  version: string,
  ownsHealth: ((item: EvidenceItem) => boolean) | undefined,
  resolveHealth: LocalEvidenceIdentityResolver | undefined,
  owned?: {
    task: TaskResponderContract<T>;
    packedNativeFinal: (input: TaskResponderInput) => boolean;
  },
) {
  return {
    // Every routed report reads and corrects while that adds something new.
    nativeEvidenceProgress: 'until_unchanged' as const,
    correctUntilUnchanged: true as const,
    ...(owned &&
      ownedPossibilityFinalGuidance(
        owned.task,
        version === routedGuidedBodyOverviewVersion ||
          usesOwnedSupportingEvidence(version),
        owned.packedNativeFinal,
        usesOwnedSupportingEvidence(version),
      )),
    ...(usesNamedEvidence(version) &&
      owned &&
      resolveHealth && {
        createStagedFinalEvidenceProjection: (input: TaskResponderInput) =>
          owned.packedNativeFinal(input)
            ? createClosedReportEvidenceNames(
                input,
                resolveHealth,
                version === routedRecoveredCitationOverviewVersion,
              )
            : undefined,
      }),
    ...(usesClosedPossibilityScout(version) && {
      closedNativeAnalysisScout: true as const,
    }),
    ...(usesEvidenceAwareOverview(version) && {
      evidenceAwareNativeScout: true as const,
    }),
    ...(usesCompactScoutOverview(version) && {
      preferBoundedNativeFinalization: true as const,
    }),
    ...((version === routedSettledRepeatOverviewVersion ||
      version === routedPreparedOverviewVersion ||
      usesStructuredOverview(version)) &&
      ownsHealth &&
      resolveHealth && {
        proveStagedRepeatedRead: createOwnedRepeatedHealthReadProof(
          ownsHealth,
          resolveHealth,
        ),
      }),
    ...((version === routedPreparedOverviewVersion ||
      usesStructuredOverview(version)) && {
      prepareStagedInitialLocalRead: true as const,
    }),
    ...(usesStructuredOverview(version) && {
      preferStructuredStagedFinal:
        version !== routedStructuredOverviewVersion
          ? ('final_and_correction' as const)
          : (true as const),
    }),
    ...(usesRelativeOverview(version) && {
      retireStagedNativeCallback: true as const,
    }),
  };
}
type PlannerVersion = '79' | '80' | '82' | '83';
const planners = { '79': true, '80': true, '82': true, '83': true } as const;
const freshByPlanner = {
  // Fresh report prompts and proof are unchanged; only their bound-prose correction drops the rejected example.
  '80': routedPortableAliasCorrectionVersion,
  '82': routedStagedAliasCorrectionVersion,
  '83': '92',
} as const;
const plannerByFresh = {
  '90': '80',
  '91': '82',
  '92': '83',
  ...routedSourceBindingPlanners,
  [routedPortableAliasCorrectionVersion]: '80',
  [routedExternalReportOutputVersion]: '80',
  [routedStagedAliasCorrectionVersion]: '82',
  [routedStagedConsultedVersion]: '82',
  ...overviewConsultedPossibilityPlanners,
  [routedClosedNativePackingVersion]: '82',
  [routedClosedNativeScoutVersion]: '82',
  [routedFixedOverviewPossibilityVersion]: '82',
  [routedEvidenceAwareOverviewVersion]: '82',
  [routedRelativeOverviewVersion]: '82',
  [routedCompactScoutOverviewVersion]: '82',
  [routedSettledRepeatOverviewVersion]: '82',
  [routedPreparedOverviewVersion]: '82',
  [routedStructuredOverviewVersion]: '82',
  [routedStructuredCorrectionOverviewVersion]: '82',
  [routedGuidedBodyOverviewVersion]: '82',
  [routedSupportingEvidenceOverviewVersion]: '82',
  [routedNamedEvidenceOverviewVersion]: '82',
  [routedRecoveredCitationOverviewVersion]: '82',
} as const satisfies Readonly<Record<string, PlannerVersion>>;
export type RoutedPossibilityTaskVersion =
  PlannerVersion | keyof typeof plannerByFresh;
/** Earlier versions retain their exact schema and clinical checkpoint identity. */
export function routedPossibilityTaskVersion(
  version: string,
): RoutedPossibilityTaskVersion | undefined {
  return Object.hasOwn(planners, version) ||
    Object.hasOwn(plannerByFresh, version)
    ? (version as RoutedPossibilityTaskVersion)
    : undefined;
}

export function freshRoutedPossibilityVersion(
  version: '80' | '82' | '83' = routedPortableResearchVersion,
  options?: RagConversationRunOptions,
  bindReportSources = false,
) {
  const explicit = chooseExplicitPossibilityVersion(version, options);
  const live = <T extends RoutedPossibilityTaskVersion>(base: T) =>
    bindReportSources ? routedPossibilitySourceVersion(base) : base;
  if (explicit) return live(explicit);
  const fixed =
    options?.fixedOverviewPossibility === true &&
    options.entryIntent === 'possibilities' &&
    options.explicitPossibilityChoice === true &&
    !options.authoredCurrentRequest &&
    !options.typedPossibilityReport &&
    !options.photoEvidence?.length &&
    !options.conversationPhotoContext?.length &&
    !options.previousMessages.length &&
    !options.validatedPriorTurns?.length &&
    !options.priorDialogueSummary &&
    options.question === conversationIntentRequests.possibilities;
  if (version !== '82' || !fixed) return live(freshByPlanner[version]);
  const { workflow } = options;
  return resolveStagedAnalysisCapabilities(
    workflow.provider,
    workflow.execution.budget?.contextWindowTokens,
  ).retireToolCallback &&
    !workflow.initialSearch &&
    !options.publicEvidence
    ? routedRecoveredCitationOverviewVersion
    : live(freshByPlanner[version]);
}
export const hasDiscriminatedPossibilitySchema = (
  version: RoutedPossibilityTaskVersion,
) => Object.hasOwn(plannerByFresh, version);
export const routedPossibilityPlanner = (
  version: RoutedPossibilityTaskVersion,
): PlannerVersion =>
  hasDiscriminatedPossibilitySchema(version)
    ? plannerByFresh[version as keyof typeof plannerByFresh]
    : (version as PlannerVersion);
export function usesStagedRoutedPossibility(version: string): boolean {
  const typed = routedPossibilityTaskVersion(version);
  const planner = typed && routedPossibilityPlanner(typed);
  return (
    planner === routedStagedNativeVersion ||
    planner === routedStagedNarrowVersion
  );
}

const supportedClinicalVersions = new Set(['77', '78', '78-completion']);
export function routedPossibilityAnalysisBaseVersion(identity: {
  readonly taskVersion: string;
  readonly analysisClinicalVersion?: unknown;
}) {
  const value = identity.analysisClinicalVersion;
  return routedPossibilityTaskVersion(identity.taskVersion) &&
    typeof value === 'string' &&
    supportedClinicalVersions.has(value)
    ? value
    : undefined;
}
