import { createDailyReportIdentity } from '@orot/domain';
import {
  createRecordRepository,
  insertMeal,
  type SqlDatabase,
} from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { createSettingsConsentAuthorization } from '../../../agent/execution/settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../../agent/execution/settingsConsentCatalog';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import { productionSettingsConsentReadServices } from '../../../agent/execution/SettingsConsentReadServices';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { bridgeFromReplies } from '../../../providers/apiKey/testSupport/streamFromReplies';
import {
  textReply,
  toolReply,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { createDailyReportService } from '../dailyReportService';
import { dailyFixtureLinkArgs, seedDailyLinkedRows } from './dailyLinkedRows';
import {
  reportObservation,
  reportRequest,
} from './dailyReportFailureStageFixtures';
import { encodeDailyGraphResult } from './encodeDailyGraphResult';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

export const summaryDay = createDailyReportIdentity('2035-01-01', 'UTC');
/** Present in a request only when its meal record went along. */
export const summaryMenu = '합성 된장찌개';
/** Present only when the material of the wider Daily Summary consent went along. */
export const addedMaterial = 'linkedAt';

/** One day with a health record, a memory linked to it, and a meal with a menu name. */
export async function seedSummaryDay(database: SqlDatabase) {
  // The report opens the app database itself to read the day's meals.
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(open => open === database);
  await createRecordRepository(database).put(
    'health_observation',
    reportObservation,
  );
  await seedDailyLinkedRows(database, reportObservation);
  const photos = [
    photo('synthetic-lunch', 0, hash('a'), {
      capturedAt: '2035-01-01T02:15:00.000Z',
    }),
  ];
  await insertMeal(
    database,
    {
      ...mealWith('synthetic-lunch', photos),
      menuItems: [food({ name: summaryMenu })],
    },
    photos,
  );
}

/** Stands behind the native stream of the saved Claude model: every summary request ends
 * here. The model first asks for the linked memory, then answers. Returns the bodies. */
export function recordSummaryRequests() {
  const bodies: string[] = [];
  bridgeFromReplies(async request => {
    const body = request.body ?? '';
    bodies.push(body);
    const json = body.includes('tool_result')
      ? textReply('anthropic-api', encodeDailyGraphResult({ indexes: [0] }))
      : toolReply('anthropic-api', {
          id: 'call-1',
          name: appDataReads.memory,
          arguments: dailyFixtureLinkArgs(appDataReads.memory),
        }).json;
    return { status: 200, json };
  });
  return bodies;
}

let run = 0;
/** The shipping Daily Summary with the saved model and the stored Settings consent. A
 * saved summary is made again. */
export async function makeSummary(database: SqlDatabase) {
  const consent = createSettingsConsentAuthorization({
    resolveOwner: productionSettingsConsentReadServices.resolveOwner,
    readGrant: productionSettingsConsentReadServices.readGrant,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
  });
  markSettingsOnlyExecutionConsent(consent);
  const saved = await createDailyReportStorage(database).lookup(summaryDay);
  return createDailyReportService({
    database,
    now: () => '2035-01-01T12:00:00Z',
    createRunId: () => `synthetic-run-${++run}`,
    consent,
  })({
    ...reportRequest(),
    ...(saved.status === 'saved' && {
      mode: { kind: 'revise' as const, expectedRunId: saved.runId },
    }),
  });
}
