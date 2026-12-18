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
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';

import { discriminatePossibilityAnswer } from './discriminatedPossibilitySchema';
import { isPossibilityEvidenceIdentifierRejection } from './possibilityEvidenceIdentifierProse';
import {
  correctsRoutedPossibilityWithoutRejectedResponse,
  hasDiscriminatedPossibilitySchema,
  routedPossibilityAnalysisBaseVersion,
  routedPossibilityAnalysisVersion,
  routedPossibilityPlanner,
  routedPortableResearchVersion,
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

const compactRoutedPossibilityPrompt =
  'Korean. Cite exact support or contradictions. Distinguish observed/reported/possible. No diagnosis, odds or medication changes. History is context; retained AI uses prior_output. Ask rather than infer. Follow data tools; keep periods, units and event status. Unknown is not zero. No required document, photo or recording. Public queries never include private facts. Cite public findings separately; exact abstract spans, citations and localClaims, else qualitative. No inferred paper metadata or content. Optional web failure permits local answers; no repeats.';

const narrowFinalResult =
  'JSON only: {"type":"result","value":{"answerKind":"grounded","answer":{"observations":"...","explanations":"...","evidence":"...","unknowns":"...","nextSteps":"..."}},"citations":["used evidenceId strings"]}. Include all five nonempty Korean body sections, no headings. Clarification or safety refusal: answerKind="conversation", answer is a string, citations=[]. Earlier output: answerKind="prior_output", answer is a string, citations link to its artifacts.';

const narrowDocumentPolicy =
  ' For imported documents name title and confirmed exam date, otherwise say unconfirmed and keep separate from dated trends. Never substitute print, capture or import date. Copy supplied values and units exactly. Do not infer missing text, estimates or diagnoses.';

/** Fresh analysis rendering only. These replace prose, not schemas, tool identity or dispatch. */
const compactRoutedPossibilityToolDescriptions = Object.freeze({
  'local-health-context':
    'Read all imported health history by default. For a narrower period use positive local calendar days or explicit [fromInclusive,toExclusive) ISO instants with IANA zone; use requested calendar boundaries. Choose topics and summary, weekly or daily detail. Keep step sensors separate. Heart rate overlapping imported workouts marks timing only, not exercise, rest or cause. No HealthKit reads. For medication doseHistory use exact medicationName, page >=0 and pageSize 1–20; follow hasMore. Registration/schedule are not intake; absent events are unknown.',
  'local-medical-documents':
    'Read imported PDF/checkup, scan or photo excerpts for Disease Possibility once alongside health records, or on document requests. A broad query works: best excerpt per source first, up to 8, ranked by query then confirmed exam date. Use medical_document title, date and exact excerpt values/units; no estimates or diagnosis. Unknown exam date: name the title, say unconfirmed, separate from periods/trends/figures. Printed dates, import and capture time are not confirmed exam dates. Report coverage gaps that matter.',
} as const);

/** Native-only prose compaction; every declaration retains its exact schema and order. */
const compactNativeCatalogDescriptions = Object.freeze({
  'local-health-context':
    'Read all imported health by default; narrow with positive local days or ISO [start,end) in IANA zone. Choose topics/detail. Separate step sensors; workout pulse overlap is timing, not exercise/rest/cause. No new HealthKit. Dose history: exact optional medicationName, page >=0, pageSize 1–20; follow hasMore. Schedule/registration ≠ intake; missing events unknown.',
  'local-personal-records':
    'Search local doses/registrations, measurements, activity, sleep, symptoms, visits, transcripts, user notes. No transcript/photo required. Imported docs: query by topic/test/title; returns title, confirmed exam date or unknown, import time, excerpt. Use health_overview for bounded recent cross-topic facts; otherwise query record types. Partial ≠ absent.',
  'local-reviewed-memory': 'Find relevant current reviewed local memory.',
  'local-medical-documents':
    'Imported PDF/checkup, scan/photo: read once with health or when requested. Broad query: best excerpt per source, up to 8 ranked by query then confirmed exam date. Name title/date; unconfirmed dates stay separate from periods/figures/comparisons. Printed/import/capture dates ≠ confirmed exam date. Exact values/units; no estimates or diagnosis. Report material gaps.',
  'local-generated-artifacts':
    'Saved AI summaries, daily reports and possibilities: historical, not clinical facts. Page with continuation token.',
  'local-conversation-artifacts':
    'Saved AI conversations: historical, not clinical facts. Page with continuation token.',
  'local-research-artifacts':
    'Retained public research: publication metadata only; generated web explanations are not original passages or facts. Page with continuation token.',
  'artifact-personal-source':
    'Open disclosed saved evidenceId; original personal source is revalidated.',
  'artifact-reviewed-memory-source':
    'Open disclosed saved evidenceId; original reviewed memory is revalidated.',
} as const);

/** Apply only after the existing clinical relevance binder has attached the owner resolver. */
export function withRoutedPossibilityAnalysisTask<T>(
  task: TaskResponderContract<T>,
  input: Pick<TaskResponderInput, 'context'>,
  budget: MultiAgentBudget,
  version: RoutedPossibilityTaskVersion = routedPossibilityAnalysisVersion,
  ownsHealth?: (item: EvidenceItem) => boolean,
  ownsDocument?: (item: EvidenceItem) => boolean,
  ownsMedicationSensor?: (item: EvidenceItem) => boolean,
) {
  if (
    !routedPossibilityAnalysisBaseVersion({
      taskVersion: version,
      analysisClinicalVersion: task.taskVersion,
    }) ||
    budget.contextProfile !== 'analysis_8k' ||
    !requestsRoutedPossibilityReport(input)
  )
    return task;
  const staged = usesStagedRoutedPossibility(version);
  const planner = routedPossibilityPlanner(version);
  const narrow = planner === routedStagedNarrowVersion;
  const witnesses = [ownsHealth, ownsDocument, ownsMedicationSensor];
  const ownsNarrowFacts = (items: readonly EvidenceItem[]) =>
    items.length > 0 &&
    items.every(item => witnesses.some(witness => witness?.(item)));
  return {
    ...task,
    taskVersion: version,
    // Do not demonstrate a rejected citation spelling in the single evidence-bound correction.
    ...(correctsRoutedPossibilityWithoutRejectedResponse(version)
      ? {
          omitRejectedResponseForInvalidResult:
            isPossibilityEvidenceIdentifierRejection,
        }
      : {}),
    ...(hasDiscriminatedPossibilitySchema(version) && task.createResultSchema
      ? {
          createResultSchema: (
            ...args: Parameters<NonNullable<typeof task.createResultSchema>>
          ) => discriminatePossibilityAnswer(task.createResultSchema!(...args)),
        }
      : {}),
    ...(planner !== routedPossibilityAnalysisVersion
      ? { portableResearchPlanner: true as const }
      : {}),
    ...(staged ? { stagedNativeAnalysis: true as const } : {}),
    ...(planner === routedPortableResearchVersion
      ? { stageNativeRevisionOnBudgetOverflow: true as const }
      : {}),
    ...(narrow && witnesses.some(Boolean)
      ? {
          closedPortableResultInstructions(request: TaskResponderInput) {
            const items = request.evidence.items;
            // Externals and any unproved input keep the full guided contract.
            if (!ownsNarrowFacts(items)) return;
            return (
              narrowFinalResult +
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
      ? compactNativeCatalogDescriptions
      : compactRoutedPossibilityToolDescriptions,
    createMessages(request: TaskResponderInput) {
      const narrowClosed =
        narrow &&
        request.research?.canRequestEvidence === false &&
        ownsNarrowFacts(request.evidence.items);
      let packedDocuments = false;
      const messages = task.createMessages(request).map(message => {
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
        // Copy first; stripping these fields preserves the remaining JSON key order.
        const retained = { ...payload };
        delete retained.answerRequirements;
        delete retained.temporalRequirements;
        delete retained.reportRelevance;
        // The existing portable final contract already names all sections,
        // answer variants and heading policy. Keep it on any guided request.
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
          );
          if (evidence !== retained.evidence) {
            retained.evidence = evidence;
            retained.dayTableLayout =
              'Shared fields apply to every row; columns name values in order.';
            if (narrow) {
              // Only adapter-produced canonical objects can enter this helper.
              // Raw and unwitnessed source content remains a string.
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
        for (const key of [
          'previousConversation',
          'priorDialogue',
          'evidence',
          'coverage',
          'conflicts',
        ]) {
          const entries = retained[key];
          if (Array.isArray(entries) && !entries.length) delete retained[key];
        }
        if (retained.priorDialogueOmitted === false)
          delete retained.priorDialogueOmitted;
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
