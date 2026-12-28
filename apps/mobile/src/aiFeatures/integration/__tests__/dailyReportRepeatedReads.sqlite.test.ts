import { providerSuccess, type JsonObject } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { dailyReportTaskToolsFixture } from '../testSupport/dailyReportTaskToolsFixture';

const instant = (time: number) => new Date(time).toISOString();
const day = (daysBefore: number) =>
  Date.UTC(2035, 0, 1) - daysBefore * 86_400_000;
const health = (from: number, to: number, topic: string): JsonObject => ({
  window: {
    fromInclusive: instant(from),
    toExclusive: instant(to),
    timeZone: 'UTC',
  },
  topics: [topic],
});

test.each<[string, string, (read: number) => JsonObject]>([
  [
    'the same day outside the report',
    appDataReads.health,
    () => health(day(2), day(1), 'measurements'),
  ],
  [
    'another day outside the report each time',
    appDataReads.health,
    read => health(day(read + 1), day(read), 'measurements'),
  ],
  [
    'a longer refused period each time',
    appDataReads.health,
    read => ({ days: read + 1, topics: ['measurements'] }),
  ],
  [
    'another empty minute of the day each time',
    appDataReads.health,
    read =>
      health(
        day(0) + read * 60_000,
        day(0) + read * 60_000 + 30_000,
        'medications',
      ),
  ],
  [
    'other words without a match each time',
    appDataReads.personal,
    read => ({ query: `unmatched ${read}` }),
  ],
])('Daily Summary stops reading after %s', async (_name, name, input) => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const f = await dailyReportTaskToolsFixture(connection.database);
    let calls = 0;
    // This model would ask 100 times. Only the shared progress rule ends it.
    jest.spyOn(f.provider, 'generate').mockImplementation(async request =>
      ++calls < 100 && request.tools?.length
        ? providerSuccess({
            text: '',
            toolCalls: [{ id: `read-${calls}`, name, arguments: input(calls) }],
            finishReason: 'tool_calls',
          })
        : providerSuccess({
            text: JSON.stringify({ type: 'result', value: { indexes: [0] } }),
            toolCalls: [],
            finishReason: 'complete',
          }),
    );
    expect((await f.run())?.status).toBe('result');
    expect(calls).toBe(3);
    // Every request to an outside model asks for consent, so none is repeated.
    expect(f.auth).toHaveBeenCalledTimes(3);
  } finally {
    connection.close();
  }
});
