import type {
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { DiseaseHypothesisAnalysis } from './types';
import { providerDiagnostic } from '../providers/diagnostics';
import {
  resolveSummaryDiagnosticFeature,
  type SummaryDiagnosticFeature,
} from './summaryEmptySectionDiagnostic';
import {
  normalizeSourceBoundRecordSummary,
  sourceBoundRecordSchema,
  sourceBoundRecordTopics as recognizedTopics,
} from './sourceBoundRecordSections';
import { sourceBoundRecordDocuments } from './sourceBoundDocumentSections';
import { projectSourceBoundRecordSummaries } from './sourceBoundRecordProjection';
import { containsEvidenceReference } from './resultValidation';
import { sourceBoundPublicIds } from './sourceBoundPublicSections';

const SELECTION_INSTRUCTIONS =
  'For this final personal-record group, recordSummaries contains only the required source-relative selection objects, never prose. Select the most useful available statistic for every required quantity/sensor and topic using the schema enums. Mean, latest, range and comparison refer to different original source fields. The app binds original values, Korean labels, units, recorded-day coverage and source limitations. Do not copy or calculate amounts or infer any clinical conclusion. Keep all required fields and the exact top-level citations array. Optional coverageNotes keep their existing verified meaning.';

const SEPARATE_PUBLIC_INSTRUCTIONS =
  ' Public medical explanations are generated separately.';

const PUBLIC_INSTRUCTIONS =
  ' In this group public medical explanations are not generated separately: write them only in sections, each citing public sources only, never personal records or documents.';

const DOCUMENT_INSTRUCTIONS =
  ' documentSummaries selects include or omit for each imported medical document; the app shows its title, exam date and original lines, so never copy or rewrite document values. Cite every included document.';

/** Remove prose-section outputInstructions when the final schema only accepts selectors. */
function omitProseOutputInstructions(
  messages: ReturnType<
    TaskResponderContract<DiseaseHypothesisAnalysis>['createMessages']
  >,
) {
  return messages.map(message => {
    if (message.role !== 'user' || typeof message.content !== 'string')
      return message;
    try {
      const parsed = JSON.parse(message.content) as Record<string, unknown>;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !Object.hasOwn(parsed, 'outputInstructions') ||
        !Array.isArray(parsed.records)
      )
        return message;
      const rest = { ...parsed };
      delete rest.outputInstructions;
      return { ...message, content: JSON.stringify(rest) };
    } catch {
      return message;
    }
  });
}

/**
 * The one source handler for a personal-record summary group, shared by every
 * provider and model. When a final group holds only recognized app-computed
 * health topics and imported medical document excerpts (plus, for a provider
 * without result partitions, public sources), the model selects
 * statistics and documents through schema enums; the app binds original values,
 * titles, exam dates and one citation per section, then the wrapped task's
 * normal validator checks the bound result. Any other group (unknown formats,
 * public sources, research turns) is passed to the wrapped task unchanged.
 *
 * Provider differences stay in the wrapped adapter (for example the on-device
 * partitioned context); source binding and validation rules never branch on
 * the provider.
 */
export function withSourceBoundRecordSelections(
  base: TaskResponderContract<DiseaseHypothesisAnalysis>,
  adapter: {
    /** A partitioning adapter marks each final group with `resultPartition`;
     * its other inputs are research turns or the merged-result check, which
     * receive already-bound sections. Without partitions every input is final. */
    readonly partitionedFinalGroups?: true;
    readonly diagnosticFeature?: SummaryDiagnosticFeature;
    readonly localOnly?: boolean;
  } = {},
): TaskResponderContract<DiseaseHypothesisAnalysis> {
  const sourceBoundRecordTopics = (input: TaskResponderInput) =>
    adapter.partitionedFinalGroups && !input.resultPartition
      ? undefined
      : recognizedTopics(input);
  return {
    ...base,
    createMessages(input) {
      const messages = base.createMessages(input);
      if (!sourceBoundRecordTopics(input)) return messages;
      const hasPublic = sourceBoundPublicIds(input).length > 0;
      return [
        ...(hasPublic ? messages : omitProseOutputInstructions(messages)),
        {
          role: 'user',
          content: JSON.stringify({
            outputPlan: { format: 'source_bound_statistic_selections' },
            instructions:
              SELECTION_INSTRUCTIONS +
              (sourceBoundRecordDocuments(input).length
                ? DOCUMENT_INSTRUCTIONS
                : '') +
              (hasPublic
                ? PUBLIC_INSTRUCTIONS
                : adapter.localOnly ||
                    base.allowBoundedExternalEvidence === false
                  ? ''
                  : SEPARATE_PUBLIC_INSTRUCTIONS),
          }),
        },
      ];
    },
    createResultSchema(input, jsonPrompt) {
      const schema =
        base.createResultSchema?.(input, jsonPrompt) ?? base.resultSchema;
      return sourceBoundRecordTopics(input)
        ? (sourceBoundRecordSchema(input, schema) ?? schema)
        : schema;
    },
    validateResult(value, input) {
      if (!sourceBoundRecordTopics(input))
        return base.validateResult(value, input);
      const normalized = normalizeSourceBoundRecordSummary(value, input);
      if (normalized === undefined) {
        // Field rejection is distinct from fact validation; never log source keys or text.
        providerDiagnostic(
          resolveSummaryDiagnosticFeature(adapter.diagnosticFeature),
          'validation',
          'task_summary_fields',
        );
        return {
          status: 'invalid',
          reason:
            'Return every required record summary with its exact source key.',
        };
      }
      return base.validateResult(normalized, input);
    },
    // Every provider gets one envelope correction when its citation list omits a
    // source its own result uses; a repeated omission still fails closed.
    citationsCoverResult: (value, citations) =>
      value.hypotheses.every(section =>
        [...section.supportingEvidence, ...section.contraryEvidence].every(
          reference => containsEvidenceReference(citations, reference),
        ),
      ),
    projectStreamedText(raw, input) {
      return sourceBoundRecordTopics(input)
        ? projectSourceBoundRecordSummaries(raw, input, adapter.localOnly)
        : base.projectStreamedText?.(raw, input);
    },
  };
}
