import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import {
  hasScopedSummaryCoverage,
  isScopedDocumentOmission,
} from '../scopedSummaryPartition';
import {
  compactOwnedSummaryFacts,
  scopedSummaryDocumentMessages,
} from '../healthSummarySymptomSelectorPrompt';
import { createScopedSummaryDocumentCoverageWitness } from '../scopedSummaryDocumentCoverageWitness';
import { compactSummaryMedicationPromptRows } from '../healthSummaryMedicationPresentation';

const document = {
  sourceKind: 'personal_record',
  sourceId: 's1',
  sourceRevision: 'sr1',
  evidenceId: 'e1',
  evidenceRevision: 'er1',
  locator: { kind: 'synthetic' },
  effectiveTime: '2026-11-01T08:00:00.000Z',
  reviewState: 'reviewed',
  content: `medical_document: ${JSON.stringify({
    title: 'synthetic-checkup.pdf',
    examDate: '2026-11-01',
    examDateStatus: 'user_confirmed',
    lines: ['공복혈당 92 mg/dL'],
  })}`,
} satisfies EvidenceItem;

const owner = (item: EvidenceItem) => item === document;
const input: TaskResponderInput = {
  request: '건강 기록 요약',
  evidence: {
    items: [document],
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: ['s1'],
        gaps: [],
        truncated: true,
        returnedCount: 1,
        resultLimit: 1,
      },
    ],
    conflicts: [],
  },
  research: {
    canRequestEvidence: false,
    allowedScope: { sourceKinds: ['personal_record'] },
    candidateTools: [],
    remainingToolCalls: null,
    remainingModelCalls: null,
    remainingResearchCycles: null,
  },
  resultPartition: { sourceKind: 'personal_record', index: 1, total: 2 },
};

test('bounded coverage admits only the exact owned document page and preserves the gap guard', () => {
  expect(hasScopedSummaryCoverage(input, owner)).toBe(true);
  expect(hasScopedSummaryCoverage(input, () => false)).toBe(false);
  for (const replacement of [
    { searchedSourceIds: ['another-source'] },
    { returnedCount: 2 },
    { unavailable: true as const },
    { gaps: ['unavailable source'] },
  ]) {
    expect(
      hasScopedSummaryCoverage(
        {
          ...input,
          evidence: {
            ...input.evidence,
            coverage: [{ ...input.evidence.coverage[0]!, ...replacement }],
          },
        },
        owner,
      ),
    ).toBe(false);
  }
  const messages = scopedSummaryDocumentMessages(
    input,
    { recordSummaries: {}, documentSummaries: {} },
    owner,
  );
  expect(JSON.stringify(messages)).toContain('공복혈당 92 mg/dL');
  expect(JSON.stringify(messages)).not.toContain('returnedCount');
  expect(input.evidence.coverage[0]?.truncated).toBe(true);
});

test('an exact omitted document is admissible only as a private multi-source subgroup', () => {
  const value = { recordSummaries: {}, documentSummaries: { e1: 'omit' } };
  expect(isScopedDocumentOmission(value, input, owner)).toBe(true);
  expect(isScopedDocumentOmission(value, input, () => false)).toBe(false);
  expect(
    isScopedDocumentOmission(
      value,
      {
        ...input,
        resultPartition: { ...input.resultPartition!, index: 0, total: 1 },
      },
      owner,
    ),
  ).toBe(false);
  expect(
    isScopedDocumentOmission(
      { ...value, documentSummaries: { wrong: 'omit' } },
      input,
      owner,
    ),
  ).toBe(false);
});

test('only an exact previously witnessed sibling document page qualifies a health writer', () => {
  const health: EvidenceItem = {
    ...document,
    sourceId: 's2',
    evidenceId: 'e2',
    sourceRevision: 'sr2',
    evidenceRevision: 'er2',
    content:
      'health_context: {"topic":"medications","period":{},"limitations":[],"medications":[{"name":"합성 복약","taken":2}]}',
  };
  const docPage = input.evidence.coverage[0]!;
  const coveredHealth = {
    ...docPage,
    searchedSourceIds: [health.sourceId],
    truncated: false,
  };
  const coverage = [docPage, coveredHealth];
  const mixed = {
    ...input,
    evidence: { ...input.evidence, items: [document, health], coverage },
  };
  const singleton = {
    ...mixed,
    evidence: { ...mixed.evidence, items: [health] },
  };
  const prove = createScopedSummaryDocumentCoverageWitness();
  const owns = (item: EvidenceItem) => item === document || item === health;
  const writes = [document.evidenceId, health.evidenceId];
  expect(prove.allows(singleton)).toBe(false);
  prove.remember(mixed, writes, owns, owner);
  expect(prove.allows(singleton)).toBe(true);
  const wire = [
    {
      role: 'user' as const,
      content: JSON.stringify({
        request: input.request,
        records: [health],
        coverage,
      }),
    },
    {
      role: 'user' as const,
      content: JSON.stringify({
        outputPlan: { format: 'source_bound_statistic_selections' },
      }),
    },
  ];
  const schema = { properties: { recordSummaries: {} } };
  const projected = (deferNames: boolean, witnessed: boolean) =>
    JSON.stringify(
      compactOwnedSummaryFacts(
        wire,
        singleton,
        schema,
        owns,
        deferNames,
        witnessed,
      ),
    );
  expect(projected(true, false)).toContain('합성 복약');
  expect(projected(true, prove.allows(singleton))).not.toContain('합성 복약');
  expect(projected(false, prove.allows(singleton))).toContain('합성 복약');
  expect(projected(true, prove.allows(singleton))).toContain('e2');
  expect(health.content).toContain('"taken":2');
  expect(
    prove.allows({
      ...singleton,
      evidence: { ...singleton.evidence, coverage: [...coverage] },
    }),
  ).toBe(false);
  expect(
    prove.allows({
      ...singleton,
      evidence: {
        ...singleton.evidence,
        items: [{ ...health, content: health.content + ' ' }],
      },
    }),
  ).toBe(false);
  for (const invalid of [
    { ...coveredHealth, truncated: true },
    { ...coveredHealth, unavailable: true as const },
    { ...coveredHealth, gaps: ['failed local read'] },
  ]) {
    const unproved = {
      ...mixed,
      evidence: { ...mixed.evidence, coverage: [docPage, invalid] },
    };
    prove.remember(unproved, writes, owns, owner);
    expect(
      prove.allows({
        ...unproved,
        evidence: { ...unproved.evidence, items: [health] },
      }),
    ).toBe(false);
  }
  prove.remember(mixed, writes, owns, () => false);
  expect(prove.allows(singleton)).toBe(false);
});

test('medication prompt columns preserve profiles, order and observed values', () => {
  const rows = [
    { name: '합성 등록약', taken: 0, skipped: 0, scheduleRegistered: false },
    { name: '합성 복약', taken: 2, skipped: 1, scheduleRegistered: true },
  ];
  const compact = compactSummaryMedicationPromptRows(rows);
  expect(compact.medicationFields).toEqual(Object.keys(rows[0]!));
  expect(compact.medications).toEqual(rows.map(row => Object.values(row)));
  expect(rows[1]?.name).toBe('합성 복약');
});
