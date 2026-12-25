import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { HealthObservationSchema } from '@orot/domain';
import { heartRateTransport } from '../testSupport/heartRateTransport';
import { actualSendRetentionFixture } from '../testSupport/actualSendRetentionFixture';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { confirmDialog } from '../../../ui/confirmDialog';

jest.mock('../../../ui/confirmDialog', () => ({
  confirmDialog: jest.fn(async () => true),
}));
const mockProtectedData = jest.fn(async () => true);
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockProtectedData,
  ),
);

const window = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-03T00:00:00Z',
  timeZone: 'UTC',
  heartRate: 'walking_heart_rate_average',
};
const at = '2026-10-02T00:00:00Z';
const metric = HealthObservationSchema.parse({
  id: 'healthkit:walkingHeartRateAverage:private-fixture',
  effectiveAt: at,
  recordedAt: at,
  ingestedAt: at,
  provenance: {
    origin: 'imported',
    sourceRecordIds: ['private-fixture'],
    source: { system: 'healthkit' },
  },
  reviewState: { status: 'unreviewed' },
  observationKind: 'measurement',
  concept: window.heartRate,
  value: { kind: 'quantity', amount: 137, unit: 'count/min' },
});

test.each(['authorized', 'consent-absent', 'consent-revoked'] as const)(
  'text graph reads a heart-rate category through local-health-context without a prompt (%s)',
  async mode => {
    const { f, data } = await actualSendRetentionFixture('one');
    const protectedData = createLocalEvidenceData(
      guardedNativeDatabase(f.database),
    );
    data.readHealthContext = jest.fn(protectedData.readHealthContext!);
    try {
      await f.repository.put('health_observation', metric);
      const fake = publicEvidenceFixture();
      // Personal-record consent covers every model payload. Absent consent
      // stops the first request; revoked consent stops the tool result.
      fake.authorize.mockImplementation(async request =>
        mode === 'consent-absent' ||
        (mode === 'consent-revoked' &&
          JSON.stringify(request).includes('meanBpm'))
          ? 'renewal_required'
          : 'authorized',
      );
      const { send, generate, external } = heartRateTransport(
        data,
        fake,
        window,
      );
      await send(
        '10월 1일에서 2일까지 걷기 평균 심박수를 알려 주세요.',
        [],
        new AbortController().signal,
        { inputOrigin: 'composer', suppressContextualOpening: true },
      );
      expect(confirmDialog).not.toHaveBeenCalled();
      const typedReads = (
        data.readHealthContext as jest.Mock
      ).mock.calls.filter(([scope]) => scope.typedHeartRateCategory);
      // Later reads of the same scope are source revalidation, not new reads.
      if (mode === 'consent-absent') expect(typedReads).toHaveLength(0);
      else expect(typedReads.length).toBeGreaterThan(0);
      const calls = generate.mock.calls.map(([call]) => JSON.stringify(call));
      const scoped = calls.filter(call => call.includes('meanBpm'));
      expect(scoped.length).toBe(mode === 'authorized' ? 1 : 0);
      if (mode === 'consent-absent') expect(generate).not.toHaveBeenCalled();
      expect(scoped.join()).not.toContain('private-fixture');
      if (mode === 'authorized') expect(scoped[0]).toContain('137');
      expect(external).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('text graph runs a health read with a computed count', async () => {
  const { f, data } = await actualSendRetentionFixture('one');
  const protectedData = createLocalEvidenceData(
    guardedNativeDatabase(f.database),
  );
  data.readHealthContext = jest.fn(protectedData.readHealthContext!);
  try {
    await f.repository.put('health_observation', metric);
    const fake = publicEvidenceFixture();
    fake.authorize.mockResolvedValue('authorized');
    const { send, generate } = heartRateTransport(
      data,
      fake,
      window,
      'count:walking_heart_rate_average,count/min,gt,100',
    );
    await send(
      '10월 1일에서 2일까지 걷기 평균 심박수가 100을 넘은 날을 세어 주세요.',
      [],
      new AbortController().signal,
      { inputOrigin: 'composer', suppressContextualOpening: true },
    );
    expect(data.readHealthContext).toHaveBeenCalled();
    const sent = generate.mock.calls.map(([call]) => JSON.stringify(call));
    expect(sent.filter(call => call.includes('meanBpm'))).toHaveLength(1);
  } finally {
    f.close();
  }
});
