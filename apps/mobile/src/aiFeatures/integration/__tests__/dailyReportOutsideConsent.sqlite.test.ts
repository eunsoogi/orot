import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  endlessInputs,
  endlessToolCaller,
  expectOneFinalStep,
} from '../../../conversationTools/testSupport/endlessToolCalls';
import { run as onDeviceReport } from '../testSupport/dailyReportContinuationCapacityFixture';
import { createDailyReportService } from '../dailyReportService';
import {
  DAILY_ON_DEVICE_BASE_READ_CONSENT,
  DAILY_REMOTE_READ_CONSENT,
} from '../dailyReportToolOffer';
import {
  dailyOfferedReads,
  dailyOfferedTools,
} from '../testSupport/dailyOfferedReads';
import {
  prepareReportDatabase,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

const covered: readonly string[] = DAILY_REMOTE_READ_CONSENT;
const uncovered = dailyOfferedReads.filter(name => !covered.includes(name));

/** Runs a remote report whose model first calls each given read, or is a
 * model of the test's own. */
async function report(
  calls: readonly string[],
  reply?: (request: LanguageModelRequest) => LanguageModelResponse,
) {
  const requests: LanguageModelRequest[] = [];
  const statements: string[] = [];
  let outcome: unknown;
  await withReopenableDatabase(async ({ database }) => {
    await prepareReportDatabase(database);
    const provider = new InMemoryFakeLanguageModelProvider({
      capabilities: { streaming: false, toolCalling: true },
    });
    const execute = database.execute.bind(database);
    jest.spyOn(database, 'execute').mockImplementation((query, parameters) => {
      if (requests.length && requests.length <= calls.length)
        statements.push(query);
      return execute(query, parameters);
    });
    jest.spyOn(provider, 'generate').mockImplementation(async request => {
      requests.push(request);
      if (reply) return providerSuccess(reply(request));
      const name = calls[requests.length - 1];
      return {
        ok: true,
        value: name
          ? {
              text: '',
              finishReason: 'tool_calls',
              toolCalls: [
                {
                  id: `call-${requests.length}`,
                  name,
                  arguments: { query: 'synthetic private words' },
                },
              ],
            }
          : {
              text: '{"indexes":[0]}',
              finishReason: 'complete',
              toolCalls: [],
            },
      };
    });
    outcome = await createDailyReportService({
      database,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'synthetic-outside-consent',
      resolveSelected: async () => selectedReportProvider(provider, true),
      consent: { authorize: async () => 'authorized' },
    })(reportRequest());
  });
  return { outcome, requests, statements };
}

afterEach(() => jest.restoreAllMocks());

test('the remote consent leaves reviewed memory, documents and saved results out', () => {
  expect(uncovered).toEqual([
    appDataReads.memory,
    appDataReads.documents,
    appDataReads.generated,
    appDataReads.conversation,
    appDataReads.research,
    appDataReads.personalSource,
    appDataReads.memorySource,
  ]);
});

test('reads outside the remote consent return one declared result, read nothing and the report completes', async () => {
  const { outcome, requests, statements } = await report(uncovered);
  expect(outcome).toMatchObject({ status: 'completed' });
  expect(requests).toHaveLength(uncovered.length + 1);
  // No query ran between the first call and the last declared result.
  expect(statements).toEqual([]);
  const last = requests.at(-1)!;
  expect(last.messages.filter(({ role }) => role === 'tool')).toEqual(
    uncovered.map((_name, index) => ({
      role: 'tool',
      toolCallId: `call-${index + 1}`,
      result: {
        status: 'outside_consent',
        ...(index === 0 && { usableTools: covered }),
      },
    })),
  );
  // Nothing parsed the arguments, so they do not travel back.
  expect(JSON.stringify(last.messages)).not.toContain('private words');
  for (const request of requests)
    expect(request.tools?.map(tool => tool.name)).toEqual(dailyOfferedTools);
});

describe.each(endlessInputs)(
  'a model that repeats a refused tool: %s',
  (input, calls) => {
    test('a remote report completes in one final step without tools', async () => {
      const model = endlessToolCaller(input, () => '{"indexes":[0]}');
      const { outcome } = await report([], model.reply);
      expect(outcome).toMatchObject({ status: 'completed' });
      expectOneFinalStep(model, calls, covered);
    });

    test('an on-device report completes in one final step without tools', async () => {
      const model = endlessToolCaller(input, () => '{"indexes":[0]}');
      const { report: outcome } = await onDeviceReport(
        8192,
        0,
        true,
        undefined,
        false,
        model.reply,
      );
      expect(outcome).toMatchObject({ status: 'completed' });
      expectOneFinalStep(model, calls, DAILY_ON_DEVICE_BASE_READ_CONSENT);
    });
  },
);
