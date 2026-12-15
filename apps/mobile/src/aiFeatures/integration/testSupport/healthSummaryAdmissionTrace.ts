import type { LanguageModelRequest } from '@orot/model-runtime';
import * as analysis from '../../../../../../packages/agent-runtime/src/multiAgent/analysisContextBudget';
import { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';

function wireKind(request: LanguageModelRequest) {
  const first = request.messages[0];
  if (
    first?.role === 'system' &&
    typeof first.content === 'string' &&
    first.content.startsWith(
      'Decide if the supplied evidence supports a bounded answer',
    )
  )
    return 'readiness';
  if (request.tools?.length)
    return request.toolChoice === 'required' ? 'required-read' : 'open-native';
  return 'closed-writer';
}

function minimumWith(
  fits: typeof analysis.fitsAnalysisContext,
  request: LanguageModelRequest,
) {
  const maximum = analysis.ANALYSIS_CONTEXT_TOKENS;
  if (!fits(request, maximum, maximum)) return '>8192';
  let low = 1;
  let high = maximum;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (fits(request, middle, middle)) high = middle;
    else low = middle + 1;
  }
  return String(low);
}

/** Only numeric capacity/enums reach the synthetic fixture logs. */
export function traceSummaryAdmissionRunner(
  events: string[],
  enabled: boolean,
): typeof runDiseaseHypothesisAnalysis {
  if (!enabled) return runDiseaseHypothesisAnalysis;
  return async (options, memory, invocation, resolve, task, feature) => {
    if (!task?.scopedFinalizationMessages)
      return runDiseaseHypothesisAnalysis(
        options,
        memory,
        invocation,
        resolve,
        task,
        feature,
      );
    const stockFits = analysis.fitsAnalysisContext;
    const check = jest.spyOn(analysis, 'fitsAnalysisContext');
    check.mockImplementation((request, budget, selected) => {
      const accepted = stockFits(request, budget, selected);
      // Temporarily use the stored pure estimator in the search; never
      // issue a provider request or persist any input/guidance.
      events.push(
        'analysis_admission:' +
          [
            wireKind(request),
            minimumWith(stockFits, request),
            budget ?? analysis.ANALYSIS_CONTEXT_TOKENS,
            selected ?? analysis.ANALYSIS_CONTEXT_TOKENS,
            accepted ? 'fits' : 'overflow',
            request.messages.some(
              message =>
                message.role === 'user' &&
                typeof message.content === 'string' &&
                (message.content.includes('"medicationDefaults"') ||
                  message.content.includes('"medicationFields"')),
            )
              ? 'med-packed'
              : 'ordinary',
          ].join(':'),
      );
      return accepted;
    });
    try {
      return await runDiseaseHypothesisAnalysis(
        options,
        memory,
        invocation,
        resolve,
        {
          ...task,
          createMessages(input) {
            const { items, conflicts, coverage } = input.evidence;
            if (!items.length) {
              events.push(
                'empty_wire:' +
                  [
                    input.research?.canRequestEvidence === false
                      ? 'closed'
                      : 'open',
                    conflicts.length,
                    coverage.length,
                    coverage.filter(row => row.returnedCount === 0).length,
                    coverage.filter(row => row.searchedSourceIds.length > 0)
                      .length,
                    coverage.filter(row => row.truncated || row.unavailable)
                      .length,
                    coverage.filter(row => row.gaps.length > 0).length,
                  ].join(':'),
              );
            }
            return task.createMessages(input);
          },
          scopedFinalizationMessages(input) {
            const out = task.scopedFinalizationMessages?.(input);
            events.push(
              out ? 'scoped_admission:owned' : 'scoped_admission:ineligible',
            );
            return out;
          },
          scopedFinalPartition(input) {
            const out = task.scopedFinalPartition?.(input);
            events.push(
              'partition_admission:' +
                (out
                  ? [out.ids.length, out.coverageOnlyIds?.length ?? 0].join(':')
                  : 'none'),
            );
            return out;
          },
        },
        feature,
      );
    } finally {
      check.mockRestore();
    }
  };
}
