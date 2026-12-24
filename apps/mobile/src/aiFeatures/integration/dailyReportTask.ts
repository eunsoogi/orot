import type {
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import {
  parseReportModelResponse,
  type ReportModelContext,
  type ReportModelFact,
} from './dailyReportModelAnalysis';
import {
  dailyReportModelInput,
  dailyReportResponseFormat,
} from './dailyReportModelRequest';
import { dailyReportModelPrompt } from './dailyReportModelPrompt';

type DailySelection = NonNullable<ReturnType<typeof parseReportModelResponse>>;

type IndexedFact = {
  readonly fact: ReportModelFact;
  readonly evidenceIds: readonly string[];
};

/** Select app-owned fact ordinals. The report's existing checked citation
 * registry binds these ordinals to sources without asking the model to echo IDs. */
export function createDailyReportTask(input: {
  readonly reportContext: ReportModelContext;
  readonly facts: (input?: TaskResponderInput) => readonly IndexedFact[];
  readonly allowAnalysis: () => boolean;
  readonly ownsAutomaticNativeCallback?: boolean;
}): TaskResponderContract<DailySelection> {
  const parse = (raw: unknown, evidence?: TaskResponderInput) => {
    const facts = input.facts(evidence);
    const value = parseReportModelResponse(
      raw,
      facts.map(({ fact }) => fact),
      input.allowAnalysis(),
    );
    if (!value) return value;
    // The existing presentation supplies its first observation when only
    // reviewed guidance is selected. Bind the actual delivered fact here.
    if (!value.indexes.some(index => facts[index]?.evidenceIds.length)) {
      const first = facts.findIndex(
        entry => entry.evidenceIds.length > 0 && entry.fact.role !== 'guidance',
      );
      if (first >= 0) return { ...value, indexes: [first, ...value.indexes] };
    }
    return value;
  };
  const idsOf = (selection: DailySelection, evidence?: TaskResponderInput) => {
    const facts = input.facts(evidence);
    return [
      ...new Set(
        [
          ...selection.indexes,
          ...selection.analysis.flatMap(item => item.evidenceIndexes),
        ].flatMap(index => facts[index]?.evidenceIds ?? []),
      ),
    ];
  };
  return {
    taskType: 'daily_health_report',
    taskVersion: '1',
    systemPrompt: dailyReportModelPrompt(input.allowAnalysis(), true),
    resultSchema: dailyReportResponseFormat.schema,
    nativeToolResultMode: 'evidence_references',
    nativeEvidenceProgress: 'until_unchanged',
    ...(input.ownsAutomaticNativeCallback
      ? { initialNativeToolMode: 'auto' as const }
      : {}),
    allowPartialEvidence: true,
    providerDefaultReportOutput: true,
    createMessages: evidence => {
      const facts = input.facts(evidence);
      return [
        {
          role: 'user',
          content: dailyReportModelInput(
            input.reportContext,
            facts.map(({ fact }) => fact),
            facts.map(({ evidenceIds }) => evidenceIds),
          ),
        },
      ];
    },
    embeddedResultCitationIds(raw, evidence) {
      const selection = parse(raw, evidence);
      return selection ? idsOf(selection, evidence) : undefined;
    },
    validateResult(raw, evidence) {
      const value = parse(raw, evidence);
      return value
        ? { status: 'valid', value }
        : {
            status: 'invalid',
            reason: 'Daily report selection did not match the offered facts.',
          };
    },
    citationsCoverResult(value, citations, evidence) {
      const expected = new Set(idsOf(value, evidence));
      return (
        citations.length === expected.size &&
        new Set(citations.map(item => item.evidenceId)).size ===
          expected.size &&
        citations.every(item => expected.has(item.evidenceId))
      );
    },
  };
}
