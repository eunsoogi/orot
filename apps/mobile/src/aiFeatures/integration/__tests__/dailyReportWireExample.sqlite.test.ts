import { providerSuccess } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
  reportService,
} from '../testSupport/dailyReportFailureStageFixtures';

test('the Daily wire example passes the stock parser and persists once', async () => {
  const db = openSqliteTestDatabase(':memory:');
  try {
    await prepareReportDatabase(db.database);
    const provider = reportProvider();
    const generate = jest
      .spyOn(provider, 'generate')
      .mockImplementation(async ({ messages }) => {
        const instructions = messages.find(
          message => message.role === 'system',
        );
        const example =
          instructions?.role === 'system' &&
          typeof instructions.content === 'string'
            ? instructions.content.match(
                /^(?:Return JSON |Format example \(not a selection instruction\): )(\{.*\})\./m,
              )?.[1]
            : undefined;
        if (!example) throw new Error('Missing Daily JSON example');
        return providerSuccess({
          text: example,
          toolCalls: [],
          finishReason: 'complete',
        });
      });
    const result = await reportService(db.database, provider)(reportRequest());
    if (result.status === 'failed') {
      throw new Error(`Daily wire result: ${result.code}`);
    }
    expect(result.status).toBe('completed');
    expect(generate).toHaveBeenCalledTimes(1);
    const { rows } = await db.database.execute(
      'SELECT identity_key FROM daily_report_heads',
    );
    expect(rows).toHaveLength(1);
  } finally {
    db.close();
  }
});
