import { SymptomEntrySchema } from '@orot/domain';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';

/** One explicitly scoped synthetic symptom for snapshot and selected-wire tests. */
export const dailySymptomReadFixture = SymptomEntrySchema.parse({
  id: 'synthetic-daily-symptom',
  description: 'Synthetic symptom, not a patient record.',
  effectiveAt: '2035-01-01T04:00:00Z',
  recordedAt: '2035-01-01T04:15:00Z',
  ingestedAt: '2035-01-01T04:15:00Z',
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
  status: 'active',
  severity: 3,
});

/** Observe the existing provider boundary, not the tool helper that policy calls. */
export function expectDailySymptomWire(
  offers: readonly LanguageModelRequest[],
  read: 'omitted' | 'retained' | 'redacted',
) {
  const [first, after] = offers.map(offer => serializeAppleRequest(offer));
  expect(first?.toolNames ?? []).toEqual(
    read === 'omitted' ? [] : [appDataReads.personal],
  );
  expect(first?.prompt).toContain(dailySymptomReadFixture.description);
  for (const offer of offers)
    expect(JSON.stringify(offer)).not.toContain(dailySymptomReadFixture.id);
  if (read === 'redacted')
    expect(after?.nativeToolResults[0]?.result).toMatchObject({
      items: [
        {
          kind: 'symptom_entry',
          text: expect.stringContaining('[local identifier withheld]'),
        },
      ],
    });
}
