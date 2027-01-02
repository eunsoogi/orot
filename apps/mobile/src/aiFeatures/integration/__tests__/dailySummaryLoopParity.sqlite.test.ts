import {
  InMemoryFakeLanguageModelProvider,
  type LanguageModelRequest,
  providerSuccess,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createDailyReportService } from '../dailyReportService';
import {
  prepareReportDatabase,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import { cloudConsent } from '../testSupport/dailySummaryParityFixture';
import { dailySymptomReadFixture } from '../testSupport/dailySymptomReadFixture';
import { encodeDailyGraphResult } from '../testSupport/encodeDailyGraphResult';

// More separate symptoms than either of the two former round limits, 8 and 12.
const symptoms = 15;
const first = Date.parse('2035-01-01T02:00:00Z');
const at = (slot: number) =>
  new Date(first + slot * 30 * 60_000).toISOString().replace('.000Z', 'Z');

const word = (slot: number) => `marker${String.fromCharCode(97 + slot)}`;

/** The model reads one new symptom at a time, then the last one again. */
async function longReport(remote: boolean, contextWindowTokens: number) {
  return withMigratedDatabase(async ({ database }) => {
    await prepareReportDatabase(database);
    const records = createRecordRepository(database);
    for (let slot = 0; slot < symptoms; slot += 1)
      await records.put('symptom_entry', {
        ...dailySymptomReadFixture,
        id: `synthetic-symptom-${slot}`,
        description: `Synthetic discomfort ${word(slot)}.`,
        effectiveAt: at(slot),
        recordedAt: at(slot),
        ingestedAt: at(slot),
      });
    const provider = new InMemoryFakeLanguageModelProvider({
      capabilities: {
        streaming: false,
        toolCalling: true,
        structuredOutput: true,
        contextWindowTokens,
      },
    });
    const ready = selectedReportProvider(provider, remote);
    const selected = {
      ...ready,
      option: { ...ready.option, contextWindowTokens },
    };
    const requests: LanguageModelRequest[] = [];
    jest.spyOn(provider, 'generate').mockImplementation(async request => {
      const read = requests.push(request) - 1;
      const slot = Math.min(read, symptoms - 1);
      return request.tools?.length && read < 100
        ? providerSuccess({
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: `read-${read}`,
                name: appDataReads.personal,
                arguments: { query: word(slot) },
              },
            ],
          })
        : providerSuccess({
            text: encodeDailyGraphResult({ indexes: [0] }),
            finishReason: 'complete',
            toolCalls: [],
          });
    });
    const outcome = await createDailyReportService({
      database,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'synthetic-long-run',
      resolveSelected: async () => selected,
      consent: remote
        ? cloudConsent(
            selected.provider.id,
            selected.modelId,
            selected.recipient,
            true,
          )
        : { authorize: async () => 'renewal_required' },
    })(reportRequest());
    return { outcome, requests };
  });
}

test('a long report makes the same reads and ends at the same point with every model', async () => {
  const local = await longReport(false, 200_000);
  const cloud = await longReport(true, 200_000);
  expect(local.outcome.status).toBe('completed');
  expect(cloud.outcome).toEqual(local.outcome);
  expect(cloud.requests.map(request => request.messages)).toEqual(
    local.requests.map(request => request.messages),
  );
  expect(cloud.requests.map(request => request.tools)).toEqual(
    local.requests.map(request => request.tools),
  );
  // Every new symptom is read. The first repeat settles unchanged but other
  // scopes stay available; repeating that exact scope reuses its receipt.
  expect(local.requests).toHaveLength(symptoms + 3);
  expect(local.requests[symptoms + 1]?.tools).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: appDataReads.personal }),
    ]),
  );
  const final = local.requests.at(-1);
  expect(final?.tools ?? []).toEqual([]);
  expect(final?.messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        role: 'tool',
        toolCallId: `read-${symptoms}`,
        result: {
          status: 'unchanged',
          reason: 'The checked evidence and coverage did not advance.',
        },
      }),
      expect.objectContaining({
        role: 'tool',
        toolCallId: `read-${symptoms + 1}`,
        result: {
          status: 'unchanged',
          reason: 'The checked evidence and coverage did not advance.',
          reused: true,
        },
      }),
    ]),
  );
});

test.each([8192, 12000, 14000])(
  'a full context window of %i tokens ends the report at the same point with every model',
  async window => {
    const local = await longReport(false, window);
    const cloud = await longReport(true, window);
    expect(cloud.outcome).toEqual(local.outcome);
    expect(cloud.requests.map(request => request.messages)).toEqual(
      local.requests.map(request => request.messages),
    );
    expect(local.requests.length).toBeLessThan(symptoms + 2);
  },
);
