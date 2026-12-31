import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import {
  atomicReportService,
  edited,
  outside,
} from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { cloudConsent } from '../testSupport/dailySummaryParityFixture';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import { dailyReportFailureMessage } from '../dailyReportFailurePresentation';
import { dailyReportReads } from '../dailyReportReads';
import { t } from '../../../i18n';

type Records = ReturnType<typeof createRecordRepository>;
type Consent = ExecutionConsentPort['authorize'];

/** One summary by a cloud model whose data changes before its consent. */
async function summary(
  change: (records: Records, database: SqlDatabase) => Promise<unknown>,
  consent: Consent = async () => 'authorized',
) {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await prepareReportDatabase(database);
    const records = createRecordRepository(database);
    await records.put('health_observation', outside('unread'));
    const model = reportProvider();
    const sent = jest.spyOn(model, 'generate');
    const authorize = jest.fn(async request => {
      await change(records, database);
      return consent(request);
    });
    const outcome = await atomicReportService(
      ...([database, model, 'run', true, authorize as never] as const),
    )(reportRequest());
    expect(authorize).toHaveBeenCalled();
    return { outcome, sent: sent.mock.calls.length };
  } finally {
    close();
  }
}
const remove = (records: Records) =>
  records.delete('health_observation', reportObservation.id);

test('a summary is not sent when a record that it read is deleted before the consent', async () => {
  expect(await summary(remove)).toEqual({
    outcome: { status: 'failed', code: 'read_record_deleted' },
    sent: 0,
  });
  const text = t('ragConversation.failureReadRecordDeleted');
  expect(dailyReportFailureMessage('read_record_deleted', false)).toBe(text);
  expect(dailyReportConversationFailure('read_record_deleted')).toEqual({
    status: 'failure',
    kind: 'read_record_deleted',
  });
});

test.each<[string, Parameters<typeof summary>[0]]>([
  ['an edit', records => records.put('health_observation', edited)],
  [
    'the deletion of a record that it did not read',
    records => records.delete('health_observation', 'unread'),
  ],
])('a summary is sent after %s', async (_name, change) => {
  expect(await summary(change)).toMatchObject({
    outcome: { status: 'completed' },
    sent: 1,
  });
});

test('a summary that Settings approve never stops and goes on after a deletion', async () => {
  const settings: Consent = request =>
    cloudConsent(
      ...([request.providerId, request.modelId, request.recipient] as const),
      false,
    ).authorize(request);
  expect(await summary(remove, settings)).toMatchObject({
    outcome: { status: 'completed' },
    sent: 1,
  });
});

test('the records of a request are those behind its facts', () => {
  const lineage = [
    {
      source: 'steps',
      recordId: 'a',
      kind: 'health_observation',
      localId: 'x',
    },
    {
      source: 'steps',
      recordId: 'b',
      kind: 'health_observation',
      localId: 'y',
    },
  ] as const;
  const photo = `photo-reply:${'a'.repeat(32)}`;
  expect(
    dailyReportReads(lineage, [
      { source: 'steps', recordId: 'a' },
      { source: 'meal', recordId: 'lunch' },
      { source: 'conversation_image', recordId: `${photo}#2` },
      { source: 'system_calendar', recordId: 'event' },
    ]).records,
  ).toEqual([
    ['health_observation', 'x'],
    ['meal_record', 'lunch'],
    ['visit_conversation_photo', photo],
  ]);
});
