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

/** The finalization graph shares the original coverage array and evidence
 * objects only with groups from its one committed merge plan. A synthetic
 * single-topic schema request cannot assert that role by supplying an index. */
export function createScopedSummaryMergeWitness() {
  type Proof = {
    readonly ids: readonly string[];
    readonly request: string;
    readonly context: TaskResponderInput['context'];
    readonly coverage: string;
    readonly exactItems: ReadonlyMap<
      string,
      { item: EvidenceItem; identity: string; content: string }
    >;
  };
  const plans = new WeakMap<Coverage, Proof>();
  return {
    remember(
      input: TaskResponderInput,
      partition: {
        readonly ids: readonly string[];
        readonly coverageOnlyIds?: readonly string[];
      },
    ) {
      const { items, coverage } = input.evidence;
      plans.delete(coverage);
      if (partition.ids.length < 2 && !partition.coverageOnlyIds?.length)
        return;
      const exactItems = new Map(
        items
          .filter(item => partition.ids.includes(item.evidenceId))
          .map(item => [
            item.evidenceId,
            {
              item,
              identity: stableEvidenceReference(item),
              content: item.content,
            },
          ]),
      );
      if (exactItems.size !== partition.ids.length) return;
      plans.set(coverage, {
        ids: [...partition.ids],
        request: input.request,
        context: input.context,
        coverage: JSON.stringify(coverage),
        exactItems,
      });
    },
    owns(input: TaskResponderInput, owns: (item: EvidenceItem) => boolean) {
      const { items, coverage, conflicts } = input.evidence;
      const plan = plans.get(coverage);
      const [item] = items;
      const partition = input.resultPartition;
      if (
        !plan ||
        !item ||
        items.length !== 1 ||
        conflicts.length ||
        input.request !== plan.request ||
        input.context !== plan.context ||
        input.research?.canRequestEvidence !== false ||
        partition?.sourceKind !== 'personal_record' ||
        partition.total !== plan.ids.length ||
        plan.ids[partition.index] !== item.evidenceId ||
        JSON.stringify(coverage) !== plan.coverage
      )
        return false;
      const exact = plan.exactItems.get(item.evidenceId);
      return Boolean(
        exact &&
        exact.item === item &&
        exact.identity === stableEvidenceReference(item) &&
        exact.content === item.content &&
        owns(item),
      );
    },
  };
}
