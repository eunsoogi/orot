import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

export type EvidenceRefusal = ReturnType<typeof createEvidenceRefusal>;

/** Explains a refused evidence check. The check itself answers false for a
 * changed record and for a failed read, and both stop the run. */
export function createEvidenceRefusal(
  registry: Pick<LocalEvidenceReferenceRegistry, 'failedReads'>,
  sourcesChanged: () => Promise<boolean>,
) {
  const before = registry.failedReads;
  let threw = false;
  return {
    watch<T>(
      options: MultiAgentWorkflowOptions<T>,
    ): MultiAgentWorkflowOptions<T> {
      return {
        ...options,
        async revalidateEvidence(references, signal) {
          try {
            return await options.revalidateEvidence(references, signal);
          } catch (error) {
            threw = true;
            throw error;
          }
        },
      };
    },
    /** Undefined when neither storage nor a read explains the refusal. */
    async cause(): Promise<'changed' | 'unreadable' | undefined> {
      if (await sourcesChanged()) return 'changed';
      return threw || registry.failedReads > before ? 'unreadable' : undefined;
    },
  };
}
