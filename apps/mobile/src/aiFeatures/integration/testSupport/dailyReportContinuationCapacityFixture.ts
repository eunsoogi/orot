import { fitsAnalysisContext } from '@orot/agent-runtime';
import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import * as apple from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { createDailyReportService } from '../dailyReportService';
import * as contextBudget from '../dailyReportContextBudget';
import { prepareDailyAppleOwnerFixture } from './dailyAppleOwnerFixture';
import { appDataReads as reads } from '../../../conversationTools/appDataReads';
import { dailyFixtureLinkId } from './dailyLinkedRows';
import { reportRequest } from './dailyReportFailureStageFixtures';

export const atMost = 8192;
/** The smallest window the app's own estimate accepts for the words of a
 * request. The shared tool list only adds to it, so it stays out of the count. */
export function minimum({ tools: _tools, ...offer }: LanguageModelRequest) {
  let low = 1;
  let high = atMost;
  if (!fitsAnalysisContext(offer, high, high))
    throw new Error('Expected synthetic bounded input.');
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (fitsAnalysisContext(offer, mid, mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

const final: LanguageModelResponse = {
  text: '{"indexes":[0]}',
  toolCalls: [],
  finishReason: 'complete',
};

export async function run(
  window: number,
  readCount: number,
  nativeAdmitted = false,
  error?: { index: number; code: string },
  retireAfterFirst = false,
  /** A model of the test's own instead of the scripted reads. */
  reply?: (request: LanguageModelRequest) => LanguageModelResponse,
) {
  const db = openSqliteTestDatabase(':memory:');
  const { database } = db;
  try {
    const witnesses = await prepareDailyAppleOwnerFixture(database);
    const bridge = apple.appleFoundationModelsNativeBridge;
    const epoch = jest
      .spyOn(apple, 'dailyAppleProtection')
      .mockReturnValue('1');
    const cancel = jest.spyOn(bridge, 'cancel').mockImplementation(() => {});
    const availability = jest
      .spyOn(bridge, 'getAvailability')
      .mockResolvedValue({
        status: 'available',
        ...(nativeAdmitted
          ? { nativeContextAdmission: true, contextWindowTokens: window }
          : {}),
      });
    const admit = jest.spyOn(contextBudget, 'assertDailyAnalysisContext');
    const remote = jest
      .spyOn(apple.applePrivateCloudComputeNativeBridge, 'generate')
      .mockImplementation(async () => {
        throw new Error('A local continuation must not switch routes.');
      });
    const calls: LanguageModelRequest[] = [];
    const authorize = jest.fn(async () => 'renewal_required' as const);
    const sequence = [reads.health, reads.personal].slice(0, readCount);
    const generate = jest
      .spyOn(bridge, 'generate')
      .mockImplementation(async request => {
        const index = calls.length;
        expect(takeDailyAppleRequest(request)).toEqual({
          dailyOwner: 'budget-reproof-daily',
          dailyProtection: '1',
        });
        calls.push(request);
        if (index === 0 && retireAfterFirst) epoch.mockReturnValue('2');
        if (index === error?.index)
          throw Object.assign(new Error('synthetic private'), {
            code: error.code,
          });
        if (reply) return reply(request);
        const name = sequence[index];
        if (!name) return final;
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: dailyFixtureLinkId(index),
              name,
              arguments:
                name === reads.health
                  ? { topics: ['measurements'] }
                  : { query: 'appointment' },
            },
          ],
        };
      });
    const option = createAppleSelectionOption(
      'available',
      window,
      nativeAdmitted,
    );
    const { provider, modelId } = option;
    try {
      const report = await createDailyReportService({
        database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'budget-reproof-daily',
        openNativeDailyDocumentOwner: dailyDocumentOwner(() => true),
        resolveSelected: async () => ({
          status: 'ready',
          option,
          provider,
          modelId,
          selection: { providerId: provider.id, modelId },
          remoteProcessing: false,
          recipient: 'on-device',
          onDeviceSelectionWitness: {
            isCurrent: () => true,
            subscribe: () => () => {},
          },
        }),
        consent: { authorize },
      })(reportRequest());
      expect(await witnesses.readSources()).toEqual(witnesses.originalSources);
      expect(authorize).not.toHaveBeenCalled();
      expect(remote).not.toHaveBeenCalled();
      expect(JSON.stringify(calls)).not.toContain(witnesses.supplement);
      const heads = (
        await database.execute('SELECT identity_key FROM daily_report_heads')
      ).rows.length;
      return {
        report,
        heads,
        calls,
        offers: admit.mock.calls.map(([offer]) => offer),
        wires: generate.mock.calls.map(([request, , capacity]) =>
          serializeAppleRequest(request, capacity),
        ),
      };
    } finally {
      generate.mockRestore();
      remote.mockRestore();
      admit.mockRestore();
      availability.mockRestore();
      cancel.mockRestore();
      epoch.mockRestore();
      witnesses.projections.mockRestore();
    }
  } finally {
    db.close();
  }
}
