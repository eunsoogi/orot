import type { ProviderSelectionOption } from '../../providers/selection/types';
import { symptomSummaryTaskForProvider } from '../../diseaseHypotheses/partitionedSymptomSummaryTask';
import { closedOverviewResult } from '../../diseaseHypotheses/summaryOverviewWritingPrompt';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { withSummaryHealthPromptWitness } from './summaryHealthPromptWitness';
import {
  analysisContextWindow,
  ANALYSIS_CONTEXT_TOKENS,
  type TaskResponderInput,
  type TaskResponderContract,
} from '@orot/agent-runtime';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { isObject } from '../../ragConversation/taskHistory';
import {
  compactLocalSummaryTask,
  type PublicSummaryRoute,
} from './compactLocalSummaryTask';
import { stableJson } from './evidenceUtils';
import { appDataReads } from '../../conversationTools/appDataReads';
import {
  compactGeneratedPublicMessages,
  factorGeneratedPublicSections,
  hasGeneratedPublicSectionSources,
} from './publicSummaryGeneratedSections';

// This is only the bounded generation prompt. It cannot alter the selected
// tools, source-kind separation, consent, citation checks or stored evidence.
const compactPublicSummaryPrompt = [
  'Korean factual summary, 1–8 concrete sections. Separate personal observations, public context and earlier AI outputs. Use exact evidence IDs in citations only. No diagnosis, causal/risk inference, treatment or invented facts. Report material limits and urgent findings. Failed/missing is not zero; empty is about the supplied records.',
  'Read local-health-context summary across relevant medications, measurements, steps, activity, sleep and symptoms. Use the requested zone/range; otherwise all imported history. If unavailable use personal records health_overview. Keep dates, zones and units, step counts, separate sensors and actual sleep durations. Do not treat a raw sleep interval or day union as a whole night.',
  'Registration, current confirmed use, prescription and dose events differ. Do not infer intake or absence from an omitted record. For relevant imported documents cite title, confirmed exam date or unknown, exact lines, units and values, never import time as exam date.',
  'Use supplied public sources for general context, or a permitted literature tool for generic concepts only, never private identifiers or record text. A public-web-search explanation is AI-generated context with linked sources, not a publication. Europe PMC is publication evidence; retrieval date is not publication date. Translate public titles and summaries to Korean; do not copy English titles or abstracts. Report material retrieval or consent limits without invention.',
  'Use only verified coverage notes; no empty symptom section, record/source audits or speculative caveats. Keep contraryEvidence empty. Use Korean uncertaintyNotes only for material uncertainty: no placeholders, at most 500 characters across all notes. Put decision-critical unavailable facts in missingData; otherwise omit or use empty arrays.',
].join(' ');

/** Guidance for plain bounded public sections lives in the task prompt; the
 * JSON Schema still carries every field, exact ID enum and source separation. */
function concisePublicSectionSchema(schema: JsonObject): JsonObject {
  const rest = { ...schema };
  delete rest.description;
  const children = (value: unknown): value is JsonObject => isObject(value);
  return {
    ...rest,
    ...(children(schema.properties)
      ? {
          properties: Object.fromEntries(
            Object.entries(schema.properties).map(([name, child]) => [
              name,
              children(child) ? concisePublicSectionSchema(child) : child,
            ]),
          ) as JsonValue,
        }
      : {}),
    ...(children(schema.items)
      ? { items: concisePublicSectionSchema(schema.items) }
      : {}),
    ...(Array.isArray(schema.anyOf)
      ? {
          anyOf: schema.anyOf.map(child =>
            children(child) ? concisePublicSectionSchema(child) : child,
          ),
        }
      : {}),
  };
}

function supportsBoundedPublicSummary(route?: PublicSummaryRoute): boolean {
  if (
    route?.budget.contextProfile !== 'analysis_8k' ||
    !route.remoteProcessing ||
    !route.authorizedPublicContext
  )
    return false;
  return (
    analysisContextWindow(
      route.providerWindowTokens ?? ANALYSIS_CONTEXT_TOKENS,
      route.budget.contextWindowTokens ?? ANALYSIS_CONTEXT_TOKENS,
    ) === ANALYSIS_CONTEXT_TOKENS
  );
}

const generatedPublicPortableResult =
  'JSON only {type:"result",value:{sections},citations}. 1–8 sections. Fields: title (1–120 chars), summary (1–1200), supportingEvidence [one exact matching ID], contraryEvidence []. Optional uncertaintyNotes: ≤3 nonempty Korean strings, ≤500 chars combined, no placeholders; missingData: Korean strings, 1–160 chars each. No coverageNotes or extra fields. citations=unique union of used IDs.';

// Use the same result contract without repeating the full guidance schema, only
// after the complete normal wire and both tool receipts fail shared admission.
/** A web-search explanation is a model-generated secondary source, not a paper. */
export function publicSummaryTask(
  base: TaskResponderContract<DiseaseHypothesisAnalysis>,
  route?: PublicSummaryRoute,
): TaskResponderContract<DiseaseHypothesisAnalysis> {
  const local = compactLocalSummaryTask(base, route);
  if (local) return local;
  const bounded = supportsBoundedPublicSummary(route);
  const sectionSchema = (input: TaskResponderInput, jsonPrompt?: true) => {
    const schema =
      base.createResultSchema?.(input, jsonPrompt) ?? base.resultSchema;
    const properties = schema.properties;
    return isObject(properties) &&
      properties.sections &&
      Object.keys(properties).every(
        key => key === 'sections' || key === 'coverageNotes',
      )
      ? concisePublicSectionSchema(schema)
      : schema;
  };
  const generatedPlan = (
    input: TaskResponderInput,
    current?: { readonly schema: JsonObject; readonly jsonPrompt?: true },
  ) => {
    if (!hasGeneratedPublicSectionSources(input)) return;
    // createMessages has no format argument. Both dispatch formats must use
    // the exact same original schema before either can use this shorter guidance.
    const native =
      current && !current.jsonPrompt ? current.schema : sectionSchema(input);
    const portable = current?.jsonPrompt
      ? current.schema
      : sectionSchema(input, true);
    if (stableJson(native) !== stableJson(portable)) return;
    const schema = factorGeneratedPublicSections(native, input);
    if (schema !== native) return { schema };
  };
  return {
    ...base,
    systemPrompt: bounded
      ? compactPublicSummaryPrompt
      : base.systemPrompt
          .replace(
            'After searching personal records, use the public medical literature tool for related general concepts.',
            'Use the supplied relevant public sources for general medical context.',
          )
          .replace(
            'Cite only retrieved publications for medical context.',
            'Cite the supplied public source for medical context.',
          ) +
        ' A public-web-search item is a model-generated explanation based on linked web pages, not an original publication. Describe it as an AI-generated public-web explanation. Europe PMC items are publication records; do not call web explanations papers or imply a web retrieval date is a publication date.',
    ...(bounded
      ? {
          overflowPortableResultInstructions(input: TaskResponderInput) {
            return generatedPlan(input)
              ? generatedPublicPortableResult
              : undefined;
          },
          nativeToolDescriptions: {
            ...base.nativeToolDescriptions,
            [appDataReads.personal]:
              'Read relevant local records. Use view=health_overview for broad summaries or query for named details and imported documents. Ranked results are a subset, not evidence of absence.',
          },
          createResultSchema(input: TaskResponderInput, jsonPrompt?: true) {
            const schema = sectionSchema(input, jsonPrompt);
            return (
              generatedPlan(input, { schema, jsonPrompt })?.schema ?? schema
            );
          },
        }
      : {}),
    createMessages(input) {
      const messages = base.createMessages(input);
      if (bounded)
        return generatedPlan(input)
          ? compactGeneratedPublicMessages(messages, input)
          : messages;
      // The closed personal-only writer cannot cite a public source. Its
      // existing projected facts and concise output protocol are sufficient.
      if (
        base.closedPortableResultInstructions?.(input) === closedOverviewResult
      )
        return messages;
      return [
        ...messages,
        {
          role: 'system',
          content:
            'Treat public-web-search evidence as an AI-generated explanation with linked sources, never as an original paper. Europe PMC evidence represents publications. If the public source is not relevant, state that limitation without inventing facts.',
        },
      ];
    },
  };
}

/** Mark only the final applied public summary task for serializers that accept the witness. */
export function publicSummaryTaskForProvider(
  option: ProviderSelectionOption,
  registry: LocalEvidenceReferenceRegistry,
  route?: PublicSummaryRoute,
) {
  return withSummaryHealthPromptWitness(
    publicSummaryTask(symptomSummaryTaskForProvider(option), route),
    option,
    registry,
  );
}
