import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import { createScopedSummaryMergeWitness } from '../scopedSummaryDocumentCoverageWitness';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';

const owned = (evidenceId: string): EvidenceItem => ({
  ...reference,
  sourceId: evidenceId,
  evidenceId,
  content: 'synthetic checked measurement',
});
const first = owned('e1');
const second = owned('e2');
const full: TaskResponderInput = {
  request: '합성 요청',
  research: {
    canRequestEvidence: false,
    allowedScope: { sourceKinds: ['personal_record'] },
    candidateTools: [],
    remainingResearchCycles: 0,
    remainingModelCalls: null,
    remainingToolCalls: null,
  },
  evidence: {
    items: [first, second],
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: ['e1', 'e2'],
        gaps: [],
        truncated: false,
        resultLimit: 2,
        returnedCount: 2,
      },
    ],
    conflicts: [],
  },
};
const grouped: TaskResponderInput = {
  ...full,
  resultPartition: { sourceKind: 'personal_record', index: 0, total: 2 },
  evidence: { ...full.evidence, items: [first] },
};

test('only the exact canonical source in an admitted merge plan is a private writer', () => {
  const witness = createScopedSummaryMergeWitness();
  const owns = (item: EvidenceItem) => item === first || item === second;
  expect(witness.owns(grouped, owns)).toBe(false);
  witness.remember(full, { ids: ['e1', 'e2'] });
  expect(witness.owns(grouped, owns)).toBe(true);
  expect(witness.owns(full, owns)).toBe(false);
  expect(witness.owns(grouped, () => false)).toBe(false);
  expect(witness.owns({ ...grouped, request: '다른 요청' }, owns)).toBe(false);
  expect(
    witness.owns(
      {
        ...grouped,
        resultPartition: { ...grouped.resultPartition!, index: 1 },
      },
      owns,
    ),
  ).toBe(false);
  expect(
    witness.owns(
      {
        ...grouped,
        evidence: {
          ...grouped.evidence,
          coverage: [...grouped.evidence.coverage],
        },
      },
      owns,
    ),
  ).toBe(false);
  expect(
    witness.owns(
      {
        ...grouped,
        evidence: { ...grouped.evidence, items: [{ ...first }] },
      },
      () => true,
    ),
  ).toBe(false);
  witness.remember(full, { ids: ['e1'] });
  expect(witness.owns(grouped, owns)).toBe(false);
});
