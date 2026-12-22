import type { EvidenceBatch } from '@orot/agent-runtime';
import {
  bindScopedConversationTask,
  scopeConversationTask,
} from './scopedConversationTask';
import { freshGuidedLookup } from './guidedLookupTask';
import type { RagConversationRunOptions } from './service';

/** Run the stock guided task selection and owner binder before scoping its versioned prompt and reader guidance. */
export function freshScopedConversationTask(
  options: RagConversationRunOptions,
  evidence: EvidenceBatch,
) {
  const base = freshGuidedLookup(options);
  const scoped = scopeConversationTask(base, options, evidence);
  return options.resolveLocalEvidenceIdentity
    ? bindScopedConversationTask(scoped, options.resolveLocalEvidenceIdentity)
    : scoped;
}
