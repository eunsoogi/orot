import { materialConceptWord, materialFieldWord } from '../materialWords';
import { encodeDailyGraphResult } from '../testSupport/encodeDailyGraphResult';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { providerSuccess } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
  reportService,
} from '../testSupport/dailyReportFailureStageFixtures';

const valueKey = `"${materialFieldWord('value')}":`;

/** A prompt-only provider selects from the admitted user payload, not a worked example. */
function readSyntheticWireFacts(messages: LanguageModelRequest['messages']) {
  const message = messages.find(item => item.role === 'user');
  if (message?.role !== 'user' || typeof message.content !== 'string')
    throw new Error('Missing synthetic Daily evidence payload.');
  return (
    JSON.parse(message.content) as {
      facts: { index: number; text: string; role: 'evidence' | 'guidance' }[];
    }
  ).facts;
}

test.each(['admitted', 'out-of-scope', 'source-changed'] as const)(
  'the Daily prompt-only wire resolves live indexes through the stock parser (%s)',
  async mode => {
    const db = openSqliteTestDatabase(':memory:');
    try {
      await prepareReportDatabase(db.database);
      const records = createRecordRepository(db.database);
      await records.put('health_observation', {
        ...reportObservation,
        id: 'synthetic-daily-outside',
        effectiveAt: '2034-12-31T01:00:00Z',
        recordedAt: '2034-12-31T01:00:00Z',
        ingestedAt: '2034-12-31T01:00:00Z',
        value: { kind: 'quantity', amount: 123, unit: 'count/min' },
      });
      const provider = reportProvider();
      const generate = jest
        .spyOn(provider, 'generate')
        .mockImplementation(async ({ messages }) => {
          const facts = readSyntheticWireFacts(messages);
          const observation = facts.find(
            fact =>
              fact.role === 'evidence' &&
              fact.text.includes(
                `"${materialFieldWord('concept')}":"${materialConceptWord('heart_rate')}"`,
              ) &&
              fact.text.includes(`${valueKey}72`),
          );
          if (!observation)
            throw new Error('Daily did not offer the current observation.');
          expect(facts.some(fact => fact.text.includes(`${valueKey}123`))).toBe(
            false,
          );
          if (mode === 'source-changed')
            await records.put('health_observation', {
              ...reportObservation,
              value: { kind: 'quantity', amount: 73, unit: 'count/min' },
            });
          const index =
            mode === 'out-of-scope'
              ? Math.max(...facts.map(fact => fact.index)) + 1
              : observation.index;
          return providerSuccess({
            text: encodeDailyGraphResult({ indexes: [index], analysis: [] }),
            toolCalls: [],
            finishReason: 'complete',
          });
        });
      const result = await reportService(
        db.database,
        provider,
      )(reportRequest());
      expect(generate).toHaveBeenCalledTimes(1);
      const { rows } = await db.database.execute(
        'SELECT identity_key FROM daily_report_heads',
      );
      if (mode !== 'admitted') {
        expect(result).toMatchObject({
          status: 'failed',
          code:
            mode === 'out-of-scope'
              ? 'malformed_output'
              : 'source_unconfirmed_after_dispatch',
        });
        expect(rows).toHaveLength(0);
        return;
      }
      expect(result.status).toBe('completed');
      if (result.status !== 'completed') throw new Error(result.status);
      expect(
        result.report.observations.flatMap(item => item.sourceReferences),
      ).toContainEqual({
        source: 'health_observation',
        recordId: reportObservation.id,
      });
      expect(rows).toHaveLength(1);
    } finally {
      db.close();
    }
  },
);
