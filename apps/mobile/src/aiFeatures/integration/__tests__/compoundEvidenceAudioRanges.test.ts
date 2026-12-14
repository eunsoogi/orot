import type { EvidenceReference } from '@orot/agent-runtime';
import { compoundEvidenceReferences } from '../compoundEvidenceReferences';

const audio = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-source',
  sourceRevision: 'source-revision',
  evidenceId: 'synthetic-evidence',
  evidenceRevision: 'segment-revision',
  effectiveTime: null,
  reviewState: 'unreviewed',
  locator: { kind: 'audio_time_range', startMs: 0, endMs: 10 },
} as const satisfies EvidenceReference;
const compound = (
  locator: EvidenceReference['locator'],
): EvidenceReference => ({
  ...audio,
  locator: {
    kind: 'health_overview',
    references: [{ ...audio, locator }],
  },
});

test('a grouped audio member keeps its original identity and locator', () => {
  expect(compoundEvidenceReferences(compound(audio.locator))).toEqual([audio]);
});

const unsupportedLocators: readonly EvidenceReference['locator'][] = [
  { kind: 'audio_time_range', startMs: 0, endMs: 0 },
  { kind: 'audio_time_range', startMs: 12, endMs: 4 },
  { kind: 'audio_time_range', startMs: -1, endMs: 4 },
  { kind: 'audio_time_range', startMs: 1.5, endMs: 4 },
  { kind: 'audio_time_range', startMs: 0, endMs: '4' },
  { kind: 'audio_time_range', startMs: 0 },
  { kind: 'audio_time_range', startMs: 0, endMs: 4, unexpected: true },
  { kind: 'document_range', startOffset: 0, endOffset: 4, pageNumber: 1 },
];

test.each(unsupportedLocators)(
  'rejects unsupported group locator %p',
  locator => {
    expect(compoundEvidenceReferences(compound(locator))).toBeUndefined();
  },
);
