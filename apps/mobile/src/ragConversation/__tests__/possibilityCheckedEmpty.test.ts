import type { EvidenceCoverage } from '@orot/agent-runtime';
import { possibilityCheckedEmpty } from '../possibilityCheckedEmpty';
import { publicSearchFailureGaps } from '../../aiFeatures/integration/publicSearchFailure';
import { PUBLIC_WEB_SOURCE_ID } from '../../externalMedicalEvidence/publicWebSources';

const checked: EvidenceCoverage = {
  sourceKind: 'personal_record',
  searchedSourceIds: [],
  selectionMethod: 'ranked_retrieval',
  returnedCount: 0,
  resultLimit: 1,
  truncated: false,
  gaps: [],
};
const publicFailed: EvidenceCoverage = {
  sourceKind: 'external_medical',
  searchedSourceIds: [PUBLIC_WEB_SOURCE_ID],
  returnedCount: 0,
  resultLimit: 1,
  truncated: true,
  gaps: [publicSearchFailureGaps.offline],
};

test('requires a completed inventory-backed local search even if optional public search failed', () => {
  for (const scope of [
    [],
    [publicFailed],
    [{ ...checked, selectionMethod: undefined }],
  ])
    expect(possibilityCheckedEmpty(scope)).toBe(false);
  expect(possibilityCheckedEmpty([checked])).toBe(true);
  expect(possibilityCheckedEmpty([publicFailed, checked])).toBe(true);
});

test('failed, gapped, truncated, paged and nonempty coverage cannot clarify absence', () => {
  for (const disputed of [
    { ...checked, unavailable: true as const, gaps: ['local read failed'] },
    { ...checked, gaps: ['incomplete local search'] },
    { ...checked, truncated: true },
    { ...checked, nextCursor: 'remaining-page' },
    { ...checked, returnedCount: 1 },
    { ...publicFailed, gaps: ['unknown external failure'] },
  ]) {
    expect(possibilityCheckedEmpty([disputed])).toBe(false);
    expect(possibilityCheckedEmpty([checked, disputed])).toBe(false);
  }
});
