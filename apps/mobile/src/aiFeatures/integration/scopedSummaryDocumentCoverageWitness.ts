import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import { sourceBoundDocument } from '../../diseaseHypotheses/sourceBoundDocumentSections';
import { stableEvidenceReference } from './stableEvidenceReference';
import { hasScopedSummaryCoverage } from './scopedSummaryPartition';

type Coverage = TaskResponderInput['evidence']['coverage'];

/** Scope-local proof for the runtime's exact shared coverage array. A singleton
 * cannot infer ownership of a sibling document merely from its coverage row. */
export function createScopedSummaryDocumentCoverageWitness() {
  const proved = new WeakMap<
    Coverage,
    { coverage: string; health: ReadonlyMap<string, string> }
  >();
  return {
    remember(
      input: TaskResponderInput,
      writes: readonly string[],
      owns: (item: EvidenceItem) => boolean,
      ownsDocument?: (item: EvidenceItem) => boolean,
    ) {
      const { coverage, items, conflicts } = input.evidence;
      proved.delete(coverage);
      if (
        !ownsDocument ||
        conflicts.length ||
        !coverage.some(row => row.truncated) ||
        !hasScopedSummaryCoverage(input, ownsDocument)
      )
        return;
      const health = new Map<string, string>();
      for (const item of items) {
        if (
          item.sourceKind === 'personal_record' &&
          writes.includes(item.evidenceId) &&
          owns(item) &&
          !sourceBoundDocument(item) &&
          !coverage.some(
            row =>
              row.truncated && row.searchedSourceIds.includes(item.sourceId),
          )
        )
          health.set(stableEvidenceReference(item), item.content);
      }
      if (health.size)
        proved.set(coverage, { coverage: JSON.stringify(coverage), health });
    },
    allows(input: TaskResponderInput): boolean {
      const { coverage, items, conflicts } = input.evidence;
      const proof = proved.get(coverage);
      const [item] = items;
      return Boolean(
        proof &&
        item &&
        items.length === 1 &&
        !conflicts.length &&
        input.research?.canRequestEvidence === false &&
        input.resultPartition?.sourceKind === 'personal_record' &&
        JSON.stringify(coverage) === proof.coverage &&
        proof.health.get(stableEvidenceReference(item)) === item.content,
      );
    },
  };
}
