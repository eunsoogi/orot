import { createDailyReportIdentity } from '@orot/domain';
import {
  InMemoryFakeLanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import * as civilTime from '../../../i18n/civilTime';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { calendarCitationData } from '../../../storage/testSupport/savedCalendarCitations';
import { createDailyReportSourceResolver } from '../dailyReportSources';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
  reportService,
} from '../testSupport/dailyReportFailureStageFixtures';
import { toolReply } from '../testSupport/dailyReportSharedReadFixture';

type Resolver = Parameters<typeof createDailyReportSourceResolver>[0];

const reportZone = 'Asia/Seoul';
const identity = createDailyReportIdentity('2035-01-01', reportZone);
/** The first and last minute of the report day in Seoul. */
const midnight = '2034-12-31T15:00:00.000Z';
const lastMinute = '2035-01-01T14:59:00.000Z';
/** Seconds outside that day, though inside it for a device in another zone. */
const dayBefore = '2034-12-31T14:59:59.000Z';
const period = '2035년 1월 1일 00:00 ~ 2035년 1월 1일 23:59';
const members = [reportObservation.id, midnight, lastMinute].sort();

let deviceZone: jest.SpyInstance;
beforeEach(() => {
  deviceZone = jest.spyOn(civilTime, 'deviceTimeZone');
});
afterEach(() => jest.restoreAllMocks());

/** Save one day of heart rates in Seoul. The device is in `during` once the
 * model has the facts, so a read of the same facts happens in that zone. */
async function save(database: SqlDatabase, before: string, during: string) {
  deviceZone.mockReturnValue(before);
  await prepareReportDatabase(database);
  const records = createRecordRepository(database);
  for (const at of [dayBefore, midnight, lastMinute])
    await records.put('health_observation', {
      ...reportObservation,
      id: at,
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
    });
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: { streaming: false, toolCalling: true },
  });
  const wires: LanguageModelRequest[] = [];
  jest.spyOn(provider, 'generate').mockImplementation(async wire => {
    wires.push(wire);
    deviceZone.mockReturnValue(during);
    return wires.length === 1
      ? toolReply('same-day', appDataReads.health, { topics: ['measurements'] })
      : {
          ok: true,
          value: {
            text: JSON.stringify({ type: 'result', value: { indexes: [0] } }),
            toolCalls: [],
            finishReason: 'complete',
          },
        };
  });
  const result = await reportService(database, provider, {
    now: () => '2035-01-01T14:59:59.999Z',
  })({ ...reportRequest(), timeZone: reportZone });
  if (result.status !== 'completed') throw new Error(JSON.stringify(result));
  return { report: result.report, wires };
}

/** Open the links of the saved report with a new reader, as after a restart. */
async function reopen(database: SqlDatabase, zone: string) {
  deviceZone.mockReturnValue(zone);
  const reports = createDailyReportStorage(database);
  const saved = await reports.lookup(identity);
  if (saved.status !== 'saved') throw new Error(saved.status);
  const registry = new LocalEvidenceReferenceRegistry();
  const opened = await createDailyReportSourceResolver({
    data: async () => calendarCitationData(database),
    registry,
    // The resolver only looks the saved report up.
    report: { lookup: reports.lookup } as unknown as Resolver['report'],
  })(
    identity,
    saved.runId,
    saved.revision,
    new AbortController().signal,
    'presentation',
  );
  if (opened.status !== 'current' || !opened.presentation)
    throw new Error(opened.status);
  const recordOf = (index: number) =>
    (
      registry.resolve(opened.sources[index]!)?.locator as {
        recordId?: string;
      }
    ).recordId;
  return {
    report: saved.report,
    groups: opened.presentation.statistics.map(group =>
      group.map(recordOf).sort(),
    ),
    otherSources: opened.presentation.otherSources,
  };
}

test('a summary saved in Seoul keeps its statistics and their records in every zone', async () => {
  await withReopenableDatabase(async connection => {
    const { report } = await save(connection.database, reportZone, reportZone);
    expect(report.observations.map(({ text }) => text).join('\n')).toContain(
      period,
    );
    for (const zone of [
      reportZone,
      'UTC',
      'America/New_York',
      'Pacific/Kiritimati',
      reportZone,
    ]) {
      connection.reopen();
      expect({ zone, ...(await reopen(connection.database, zone)) }).toEqual({
        zone,
        report,
        groups: [members],
        otherSources: [],
      });
    }
  });
});

test('a device in another zone writes, rereads and groups the facts in the zone of the report', async () => {
  await withReopenableDatabase(async connection => {
    const { report, wires } = await save(
      connection.database,
      'America/New_York',
      'Pacific/Kiritimati',
    );
    expect(JSON.stringify(wires[0]!.messages)).toContain(period);
    // The read finds the fact the model already has. Other words would come
    // back as a second evidence item.
    const reread = wires[1]!.messages.find(({ role }) => role === 'tool');
    expect(reread).toMatchObject({ result: { evidenceIds: ['e1'] } });
    expect(report.observations.map(({ text }) => text).join('\n')).toContain(
      period,
    );
    connection.reopen();
    expect((await reopen(connection.database, 'UTC')).groups).toEqual([
      members,
    ]);
  });
});
