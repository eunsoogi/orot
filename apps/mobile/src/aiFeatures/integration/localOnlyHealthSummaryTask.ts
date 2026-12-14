import { observedRecordAnswerPolicy } from '../../agent/execution/observedRecordAnswerPolicy';
import { t } from '../../i18n';
import { isObject } from '../../ragConversation/taskHistory';
import {
  compactOwnedSummaryFacts,
  deferBoundSymptomDescriptions,
} from './healthSummarySymptomSelectorPrompt';
import type {
  EvidenceSearchTool,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { canProveSummarySymptomCoverage } from '../../diseaseHypotheses/summaryCoverageNotes';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { ownsCanonicalHealthPromptEvidence } from './healthContextEvidence';
import { withSummaryHealthPromptWitness } from './summaryHealthPromptWitness';
import { healthSummaryTaskForProvider } from '../../diseaseHypotheses/partitionedSymptomSummaryTask';
import type { SummaryDiagnosticFeature } from '../../diseaseHypotheses/summaryEmptySectionDiagnostic';

// The workflow already provides JSON values; narrow the readonly array union.
const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  isObject(value);

// The private Summary service offers only its two local tools, regardless of
// the selected adapter. Keep policy here once; standalone/public summaries
// retain their separate instructions and contracts.
const privateSummaryPrompt = [
  observedRecordAnswerPolicy,
  'Supplied facts only, in Korean. No diagnosis, risk/causal inference, treatment/dose advice, or invented values.',
  'Use local-health-context for all applicable requested topics: symptoms, medication, activity, steps, measurements, sleep. Use one zoned period; omit bounds for all imported history unless requested. Use local-medical-documents for relevant imports in that period. Stop at sufficient coverage.',
  'At most eight topic/document sections with observed values, units and scopes. Keep times in display or named source zone. Counts, amounts and steps differ. Never merge sensor sums or show raw sleep codes. Separate daily coverage from whole-night totals.',
  'Separate doses, confirmed use, registration and prescriptions. Keep dated stops/skips. Do not infer missed doses/nonuse or invent symptoms; appointments are not observations.',
  'Document title and confirmed exam date, not import date; say if unknown. Keep retrieval/consent failure distinct from checked-empty.',
  'Use offered supported non-symptom coverage notes only; no empty symptom section. Follow selectors; cite exact IDs, never in prose. Only material uncertainty.',
].join(' ');

/**
 * The conversation Health Summary reads local records only: it keeps the
 * shared selectors and validators but replaces the public-search and
 * relative-period instructions of the shared summary prompt.
 */
export function localOnlyHealthSummaryTask(
  providerId: string,
  registry?: LocalEvidenceReferenceRegistry,
  diagnosticFeature?: SummaryDiagnosticFeature,
  context?: {
    readonly contextWindowTokens?: number;
    readonly nativeContextAdmission?: true;
  },
) {
  const limit = context?.contextWindowTokens;
  const useScopedPhases =
    context?.nativeContextAdmission !== true &&
    typeof limit === 'number' &&
    Number.isSafeInteger(limit) &&
    limit > 0 &&
    limit <= 4096;
  const original = healthSummaryTaskForProvider(providerId, diagnosticFeature);
  return withSummaryHealthPromptWitness(
    {
      ...original,
      createMessages(input: TaskResponderInput) {
        const messages = original.createMessages(input);
        const schema = original.createResultSchema(input);
        const prepared =
          input.request === t('conversationIntent.healthSummary')
            ? deferBoundSymptomDescriptions(messages, input, schema)
            : messages;
        return useScopedPhases &&
          registry &&
          input.research?.canRequestEvidence === false
          ? compactOwnedSummaryFacts(prepared, input, schema, item =>
              ownsCanonicalHealthPromptEvidence(registry, item),
            )
          : prepared;
      },
      createResultSchema(input: TaskResponderInput) {
        const schema = original.createResultSchema(input);
        if (canProveSummarySymptomCoverage(input.evidence.items)) return schema;
        // The service only offers notes its evidence validator can prove,
        // regardless of which transport encodes the response schema.
        const properties = { ...(schema.properties as JsonObject) };
        delete properties.coverageNotes;
        return { ...schema, properties };
      },
      systemPrompt: privateSummaryPrompt,
      requiredToolEvidenceKinds: ['personal_record' as const],
      allowBoundedExternalEvidence: false,
      ...(useScopedPhases
        ? {
            requiredEvidenceLookupMessages({ request }) {
              return [
                {
                  role: 'system',
                  // The document reader requires the exact period established by the first health read.
                  content:
                    'Call local-health-context first to establish the summary period and read the requested local health topics. Use a zoned period only when requested; otherwise omit bounds. Do not write an answer or search external sources.',
                },
                { role: 'user', content: request },
              ];
            },
            scopedFinalizationMessages(input: TaskResponderInput) {
              const properties = original.createResultSchema(input)
                .properties as JsonObject | undefined;
              if (
                !registry ||
                !properties?.recordSummaries ||
                properties.sections ||
                !input.evidence.items.length ||
                input.evidence.items.some(
                  item => !ownsCanonicalHealthPromptEvidence(registry, item),
                ) ||
                input.evidence.conflicts.length ||
                input.evidence.coverage.some(
                  coverage =>
                    coverage.unavailable ||
                    coverage.truncated ||
                    coverage.gaps.length,
                )
              )
                return undefined;
              return [
                {
                  role: 'user' as const,
                  content: JSON.stringify({
                    request: input.request,
                    completedSources: input.evidence.items.map(item => ({
                      id: item.evidenceId,
                      topic: JSON.parse(
                        item.content.slice('health_context: '.length),
                      ).topic,
                    })),
                    decision:
                      'Search any further requested topic or relevant document before selecting source-bound values. A source not listed here has not been read.',
                  }),
                },
              ];
            },
            scopedFinalPartition(input: TaskResponderInput) {
              const properties = original.createResultSchema(input)
                .properties as JsonObject | undefined;
              const summaries = properties?.recordSummaries;
              if (
                !registry ||
                !isJsonObject(summaries) ||
                !isJsonObject(summaries.properties) ||
                properties?.sections ||
                properties?.documentSummaries ||
                input.evidence.conflicts.length ||
                input.evidence.coverage.some(
                  item =>
                    item.unavailable || item.truncated || item.gaps.length,
                ) ||
                !input.evidence.items.every(item =>
                  ownsCanonicalHealthPromptEvidence(registry, item),
                )
              )
                return undefined;
              // The typed schema omits checked-empty health topics. Retain
              // them on the full run for freshness, consent and final validation.
              const required = summaries.properties;
              const ids = input.evidence.items
                .map(item => item.evidenceId)
                .filter(id => Object.hasOwn(required, id));
              if (!ids.length || ids.length !== Object.keys(required).length)
                return undefined;
              const coverageOnly = input.evidence.items.filter(
                item => !Object.hasOwn(required, item.evidenceId),
              );
              if (
                coverageOnly.some(
                  item =>
                    !input.evidence.coverage.some(
                      row =>
                        row.sourceKind === item.sourceKind &&
                        row.searchedSourceIds.includes(item.sourceId),
                    ),
                )
              )
                return undefined;
              return {
                ids,
                coverageOnlyIds: coverageOnly.map(item => item.evidenceId),
                mergeValues(values: readonly JsonValue[]) {
                  const entries = values.flatMap((value, index) => {
                    if (!isJsonObject(value))
                      throw new Error('Invalid scoped Summary value.');
                    const allowed = ids[index];
                    const recordSummaries = value.recordSummaries;
                    if (
                      !allowed ||
                      !isJsonObject(recordSummaries) ||
                      Object.keys(recordSummaries).length !== 1 ||
                      !Object.hasOwn(recordSummaries, allowed) ||
                      value.coverageNotes !== undefined
                    )
                      throw new Error(
                        'Invalid scoped Summary record selection.',
                      );
                    return [[allowed, recordSummaries[allowed]]] as const;
                  });
                  return { recordSummaries: Object.fromEntries(entries) };
                },
              };
            },
            scopedFinalSystemPrompt(input: TaskResponderInput) {
              if (
                input.research?.canRequestEvidence !== false ||
                !registry ||
                !input.evidence.items.every(item =>
                  ownsCanonicalHealthPromptEvidence(registry, item),
                )
              )
                return undefined;
              const properties = original.createResultSchema(input)
                .properties as JsonObject | undefined;
              return properties?.recordSummaries && !properties.sections
                ? 'Select schema values, cite exact IDs. No claims or advice.'
                : undefined;
            },
          }
        : {}),
    },
    providerId,
    registry,
  );
}

/** Keep the existing local tool capabilities and parameter schemas. Only the
 * on-device private Summary uses this shorter SDK-facing description. */
export function toolsForProvider(
  selected: { readonly provider: { readonly id: string } },
  health: EvidenceSearchTool,
  documents: EvidenceSearchTool,
): readonly EvidenceSearchTool[] {
  if (selected.provider.id !== APPLE_PROVIDER_ID) return [health, documents];
  return [
    {
      ...health,
      description:
        'Read stored health topics (no HealthKit refresh). Explicit ISO intervals are half-open in an IANA zone. Report workout overlap. Dose history is medications-only; follow hasMore.',
    },
    {
      ...documents,
      description:
        'After local-health-context sets the period, search imported documents by topic, test or title.',
    },
  ];
}
