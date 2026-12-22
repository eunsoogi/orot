import { overviewConsultedHealthDescription } from './overviewConsultedHealthRead';
import { usesOverviewConsultedResult } from './routedPossibilityExperimentOwners';
import {
  compactRoutedHealthEvidence,
  shareCanonicalHealthRows,
} from './compactRoutedHealthEvidence';
import {
  compactDocumentSourcesAreData,
  compactRoutedDocumentEvidence,
} from './compactRoutedDocumentEvidence';
import type {
  EvidenceItem,
  MultiAgentBudget,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import { isObject } from './taskHistory';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import {
  deduplicateOwnedHealthScout,
  omitEmptyPossibilityPromptFields,
} from './deduplicateOwnedHealthScout';
import { routedPossibilityTerminalContract } from './consultedPossibilityContract';
import {
  routedPossibilityMatchesRequest,
  routedPossibilityPromptInput,
} from './consultedPossibilityWire';
import {
  compactRoutedPossibilityPrompt,
  narrowFinalResult,
  narrowDocumentPolicy,
  compactRoutedPossibilityToolDescriptions,
  compactNativeCatalogDescriptions,
} from './routedPossibilityPromptText';
import {
  routedPossibilityResponseSchema,
  withOwnedPossibilityPortableReferences,
} from './routedPossibilityReferenceFormat';
import {
  routedPossibilityAnalysisBaseVersion,
  routedPossibilityAnalysisVersion,
  routedExternalReportOutputVersion,
  routedPossibilityPlanner,
  routedPortableResearchVersion,
  routedClosedNativePackingVersion,
  usesCompactScoutOverview,
  routedScoutFlags,
  usesOwnedSupportingEvidence,
  usesClosedPossibilityScout,
  routedStagedNarrowVersion,
  usesStagedRoutedPossibility,
  type RoutedPossibilityTaskVersion,
} from './routedPossibilityVersions';
export {
  freshRoutedPossibilityVersion,
  routedPossibilityAnalysisBaseVersion,
  routedPossibilityAnalysisVersion,
  routedPossibilityTaskVersion,
  routedPortableResearchVersion,
  routedStagedNativeVersion,
  routedStagedNarrowVersion,
  usesStagedRoutedPossibility,
} from './routedPossibilityVersions';
export function withRoutedPossibilityAnalysisTask<T>(
  task: TaskResponderContract<T>,
  input: Pick<TaskResponderInput, 'context'>,
  budget: MultiAgentBudget,
  version: RoutedPossibilityTaskVersion = routedPossibilityAnalysisVersion,
  ownsHealth?: (item: EvidenceItem) => boolean,
  ownsDocument?: (item: EvidenceItem) => boolean,
  ownsMedicationSensor?: (item: EvidenceItem) => boolean,
  resolveHealth?: LocalEvidenceIdentityResolver,
) {
  if (
    !routedPossibilityAnalysisBaseVersion({
      taskVersion: version,
      analysisClinicalVersion: task.taskVersion,
    }) ||
    budget.contextProfile !== 'analysis_8k' ||
    !routedPossibilityMatchesRequest(version, input)
  )
    return task;
  const staged = usesStagedRoutedPossibility(version);
  const planner = routedPossibilityPlanner(version);
  const narrow = planner === routedStagedNarrowVersion;
  const witnesses = [ownsHealth, ownsDocument, ownsMedicationSensor];
  const ownsNarrowFacts = (items: readonly EvidenceItem[]) =>
    items.length > 0 &&
    items.every(item => witnesses.some(witness => witness?.(item)));
  const usesPacking =
    version === routedClosedNativePackingVersion ||
    usesClosedPossibilityScout(version);
  const packedNative = (request: TaskResponderInput) =>
    usesPacking &&
    budget.nativeContextAdmission === true &&
    budget.contextWindowTokens === 8192 &&
    request.evidence.items.length > 0 &&
    request.evidence.items.every(item => ownsHealth?.(item));
  const packedNativeFinal = (request: TaskResponderInput) =>
    request.research?.canRequestEvidence === false && packedNative(request);
  return {
    ...task,
    taskVersion: version,
    correctUntilUnchanged: true as const,
    nativeEvidenceProgress: 'until_unchanged' as const,
    ...(version === routedExternalReportOutputVersion && {
      providerDefaultReportOutput: true as const,
    }),
    ...routedPossibilityResponseSchema(task, version, packedNativeFinal),
    ...(planner !== routedPossibilityAnalysisVersion
      ? { portableResearchPlanner: true as const }
      : {}),
    ...(staged && { stagedNativeAnalysis: true as const }),
    ...routedPossibilityTerminalContract(
      version,
      task,
      ownsHealth,
      ownsDocument,
      ownsMedicationSensor,
      resolveHealth,
    ),
    ...routedScoutFlags(version, ownsHealth, resolveHealth, {
      task: { ...task, systemPrompt: compactRoutedPossibilityPrompt },
      packedNativeFinal,
    }),
    ...(planner === routedPortableResearchVersion
      ? { stageNativeRevisionOnBudgetOverflow: true as const }
      : {}),
    ...((narrow && witnesses.some(Boolean)) || usesPacking
      ? {
          closedPortableResultInstructions(request: TaskResponderInput) {
            const items = request.evidence.items;
            if (narrow ? !ownsNarrowFacts(items) : !packedNativeFinal(request))
              return;
            return (
              withOwnedPossibilityPortableReferences(
                usesOwnedSupportingEvidence(version),
                narrowFinalResult,
              ) +
              (ownsDocument && items.some(ownsDocument)
                ? narrowDocumentPolicy
                : '')
            );
          },
        }
      : {}),
    analysisClinicalVersion: task.taskVersion,
    systemPrompt: compactRoutedPossibilityPrompt,
    nativeToolDescriptions: staged
      ? usesOverviewConsultedResult(version)
        ? {
            ...compactNativeCatalogDescriptions,
            ...overviewConsultedHealthDescription,
          }
        : compactNativeCatalogDescriptions
      : compactRoutedPossibilityToolDescriptions,
    createMessages(request: TaskResponderInput, phase?: 'native_scout') {
      const narrowClosed =
        (narrow &&
          request.research?.canRequestEvidence === false &&
          ownsNarrowFacts(request.evidence.items)) ||
        packedNativeFinal(request);
      let packedDocuments = false;
      const projection = routedPossibilityPromptInput(version, request);
      const messages = task.createMessages(projection).map(message => {
        if (
          message.role !== 'user' ||
          typeof message.content !== 'string' ||
          !message.content.startsWith('{')
        )
          return message;
        const payload: unknown = JSON.parse(message.content);
        if (
          !isObject(payload) ||
          !payload.answerTemplate ||
          !payload.reportRelevance
        )
          return message;
        const retained = { ...payload };
        if (phase === 'native_scout' && usesCompactScoutOverview(version))
          retained.evidence = deduplicateOwnedHealthScout(
            retained.evidence,
            request.evidence.items,
            ownsHealth,
            resolveHealth,
          );
        delete retained.answerRequirements;
        delete retained.temporalRequirements;
        delete retained.reportRelevance;
        if (narrowClosed) delete retained.answerTemplate;
        if (narrow && ownsDocument) {
          const excerpts = compactRoutedDocumentEvidence(
            retained.evidence,
            request.evidence.items,
            ownsDocument,
          );
          if (excerpts) {
            packedDocuments = true;
            delete retained.evidence;
            retained.medicalDocumentExcerpts = excerpts;
            retained.medicalDocumentLayout =
              'Shared fields apply to every excerpt; columns name values in order.';
          }
        }
        if (staged && ownsHealth && Array.isArray(retained.evidence)) {
          const evidence = compactRoutedHealthEvidence(
            retained.evidence,
            request.evidence.items,
            ownsHealth,
            narrow,
            packedNative(request),
          );
          if (evidence !== retained.evidence) {
            retained.evidence = evidence;
            retained.dayTableLayout =
              'Shared fields apply to every row; columns name values in order.' +
              (packedNative(request)
                ? ' sameColumns copies the named column verbatim.'
                : '');
            if (narrow) {
              const shared = shareCanonicalHealthRows(evidence);
              if (shared) {
                retained.evidence = shared.evidence;
                retained.healthContextShared = shared.shared;
                retained.dayTableLayout +=
                  ' healthContextShared applies to each cited health_context.';
              }
            }
          }
        }
        omitEmptyPossibilityPromptFields(retained);
        return {
          ...message,
          content: JSON.stringify({
            ...retained,
            reportRelevance:
              'Symptoms, trends, clinical findings and actual intake only; no schedules, registrations or archives. Use actual dose time. Without observations ask onset.',
            ...(!narrowClosed
              ? {
                  answerTemplate:
                    'Report: observations, explanations, evidence, unknowns, nextSteps without headings. Clarification/refusal/prior output: string.',
                }
              : {}),
          }),
        };
      });
      return packedDocuments
        ? [compactDocumentSourcesAreData, ...messages]
        : messages;
    },
  };
}
