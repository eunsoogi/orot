import type { EvidenceBatch } from '@orot/agent-runtime';
import {
  bindScopedConversationTask,
  scopeConversationTask,
} from './scopedConversationTask';
import { freshGuidedLookup } from './guidedLookupTask';
import type { RagConversationRunOptions } from './service';
import { withOrdinaryEvidenceIntent } from './ordinaryEvidenceIntentTask';

/** Run the stock guided task selection and owner binder before scoping its versioned prompt and reader guidance. */
export function freshScopedConversationTask(
  options: RagConversationRunOptions,
  evidence: EvidenceBatch,
) {
  const base = freshGuidedLookup(options);
  const scoped = scopeConversationTask(base, options, evidence);
  const bound = options.resolveLocalEvidenceIdentity
    ? bindScopedConversationTask(scoped, options.resolveLocalEvidenceIdentity)
    : scoped;
  const ordinary =
    (options.entryIntent ?? 'conversation') === 'conversation' &&
    !options.selectedSource &&
    !options.photoEvidence?.length &&
    !options.workflow.photoInput;
  const freshAuthoredOrdinary =
    ordinary &&
    options.authoredCurrentRequest === true &&
    !options.selectedFileEvidence?.length &&
    !options.targetVisitEvidence &&
    !options.dailyReportEvidence?.length &&
    !options.typedPossibilityReport &&
    !options.explicitPossibilityChoice &&
    !options.fixedOverviewPossibility &&
    !options.suppressA2UIPresentation;
  const directFirst =
    freshAuthoredOrdinary &&
    (options.ordinaryEvidenceIntent === 'social' ||
      options.ordinaryEvidenceIntent === 'general-knowledge');
  return ordinary
    ? withOrdinaryEvidenceIntent(
        bound,
        options.ordinaryEvidenceIntent,
        freshAuthoredOrdinary && options.entryIntent === undefined
          ? true
          : undefined,
        directFirst ? true : undefined,
        directFirst ? true : undefined,
        freshAuthoredOrdinary &&
          (options.ordinaryEvidenceIntent === 'record-aggregate' ||
            options.ordinaryEvidenceIntent === 'record-detail')
          ? true
          : undefined,
      )
    : bound;
}
