import type { EvidenceBatch } from '@orot/agent-runtime';
import {
  bindScopedAppleConversationTask,
  scopeAppleConversationTask,
} from './appleScopedConversationTask';
import { freshGuidedLookup } from './guidedLookupTask';
import type { RagConversationRunOptions } from './service';

/** Run the stock guided task selection and owner binder before scoping only its prompt. */
export function freshScopedAppleTask(
  options: RagConversationRunOptions,
  evidence: EvidenceBatch,
) {
  const base = freshGuidedLookup(options);
  const scoped = scopeAppleConversationTask(base, options, evidence);
  return options.resolveLocalEvidenceIdentity
    ? bindScopedAppleConversationTask(
        scoped,
        options.resolveLocalEvidenceIdentity,
      )
    : scoped;
}
