import { createConsentAuthority } from '../../agent/execution/consentAuthority';
import { loadStartupOrLivePossibility } from '../../routes/overview/loadStartupOrLivePossibility';
import { ensureConversationArtifactSchema } from '../conversationArtifactSchemaAdmission';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createDailyMemorySettingsReader } from '../dailyReportMemorySettingsReader';
import { readReportClosedToModels } from '../reportClosedToModels';
import { openLocalConversationArchiveDatabase } from '../secureConversationArchiveDatabase';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import {
  departingCanonicalDatabase,
  type DepartingCanonicalDatabase,
} from '../testSupport/departingCanonicalDatabase';

// An `import *` is a copy; the spy below must reach the module the product reads.
const ReactNative: typeof import('react-native') =
  jest.requireActual('react-native');
const lockListeners = () =>
  ReactNative.DeviceEventEmitter.listenerCount('ConversationExecutionChanged');

let app: DepartingCanonicalDatabase;
let lease: { id: string; version: number };
beforeAll(async () => {
  app = await departingCanonicalDatabase();
  lease = await createConversationArtifactStorage(
    app.database,
  ).continuousSession(
    { providerId: 'synthetic', modelId: 'synthetic' },
    'synthetic-session',
    '2026-12-01T00:00:00.000Z',
    new AbortController().signal,
  );
});
afterAll(() => app.close());

const generation = 'a'.repeat(64);
const readDailyMemory = () =>
  createDailyMemorySettingsReader(
    app.database,
    () => ensureConversationArtifactSchema(app.database),
    () =>
      createConsentAuthority(
        {
          read: async () => ({ status: 'active', version: 1, generation }),
          write: async () => {},
        },
        () => 'b'.repeat(64),
      ),
    { epoch: 0, blocked: false },
    new WeakMap(),
  )(
    () => true,
    undefined,
    async () => true,
  );

/** Each opening starts from its own storage object, so none of them can answer
 * from a preparation that succeeded before the person left. */
const openings: Record<string, () => Promise<unknown>> = {
  'save of selected Visit Questions': () =>
    ensureConversationArtifactSchema(app.database),
  'Conversation answers': () =>
    createConversationArtifactStorage(
      app.database,
      app.storage.isCurrentLocalAgentMemoryDatabase,
    ).currentGeneration(),
  'whether a saved report is closed to models': () =>
    readReportClosedToModels(app.database, 'generated_summary', 'synthetic'),
  'Conversation archive': openLocalConversationArchiveDatabase,
  'saved summaries': () => createSymptomSummaryStorage(app.database).list(),
  'Disease Possibility card': async () => {
    const publish = jest.fn();
    const retire = jest.fn();
    await loadStartupOrLivePossibility({
      database: app.database,
      prepareDatabase: ensureConversationArtifactSchema,
      activeLease: lease,
      signal: new AbortController().signal,
      current: () => true,
      isCurrentDatabase: app.storage.isCurrentLocalAgentMemoryDatabase,
      // The card proves with this that it still owns the connection.
      overviewContinuity: { owns: () => true },
      stamp: undefined,
      waiting: () => {},
      retire,
      publish,
    });
    expect(retire).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledTimes(1);
  },
};
const names = Object.keys(openings);

test.each(names)('%s opens before the app is left', async name => {
  expect(app.startupCurrent()).toBe(true);
  await openings[name]!();
});

test('Daily Memory setting reads its ordinary value before the app is left', async () => {
  await app.database.execute(
    'INSERT INTO daily_report_automatic_memory VALUES (1, 1, 1, ?)',
    [generation],
  );
  await expect(readDailyMemory()).resolves.toEqual({ enabled: true });
});

describe('after the app was left and reopened', () => {
  beforeAll(() => {
    app.leave();
    app.comeBack();
    // The number of the opened connection never becomes valid again.
    expect(app.startupCurrent()).toBe(false);
  });
  afterEach(() => {
    app.unlock();
    app.comeBack();
  });

  test.each(names)('%s opens', async name => {
    await openings[name]!();
    expect(app.openedOnce()).toBe(true);
  });

  test('a preparation uses the app phase followed since the startup', async () => {
    // First used now, AppState would still answer with the phase of the launch.
    const late = jest.spyOn(ReactNative, 'AppState', 'get').mockReturnValue({
      currentState: 'background',
    } as typeof ReactNative.AppState);
    try {
      await ensureConversationArtifactSchema(app.database);
    } finally {
      late.mockRestore();
    }
  });

  test('a preparation stops listening for a lock when it ends or is refused', async () => {
    const before = lockListeners();
    await ensureConversationArtifactSchema(app.database);
    expect(lockListeners()).toBe(before);
    app.leave();
    await expect(
      ensureConversationArtifactSchema(app.database),
    ).rejects.toThrow('retention owner retired');
    expect(lockListeners()).toBe(before);
  });

  test('Daily Memory setting can be changed, not only viewed', async () => {
    await expect(readDailyMemory()).resolves.toEqual({ enabled: true });
  });

  test.each(names)(
    '%s reads and writes nothing while locked or away, and opens after that',
    async name => {
      app.lock();
      const before = app.statements.length;
      await expect(openings[name]!()).rejects.toThrow(
        'retention owner retired',
      );
      app.unlock();
      app.leave();
      await expect(openings[name]!()).rejects.toThrow(
        'retention owner retired',
      );
      app.comeBack();
      expect(app.statements).toHaveLength(before);
      await openings[name]!();
    },
  );

  test('Daily Memory setting stays unavailable while locked', async () => {
    app.lock();
    const before = app.statements.length;
    await expect(readDailyMemory()).rejects.toThrow();
    expect(app.statements).toHaveLength(before);
    app.unlock();
    await expect(readDailyMemory()).resolves.toEqual({ enabled: true });
  });

  test('a schema that has to be installed again is installed, unless a lock comes first', async () => {
    const triggers = async () =>
      (
        await app.database.execute(
          "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
        )
      ).rows.map(row => row.name);
    const complete = await triggers();
    const removed = 'journal_conversation_requests_removed';
    expect(complete).toContain(removed);
    // A missing trigger makes the next preparation install the schema again.
    await app.database.execute(`DROP TRIGGER ${removed}`);
    app.onStatement(sql => {
      if (!/^\s*CREATE\s/iu.test(sql) || !sql.includes(removed)) return;
      app.onStatement(undefined);
      app.lock();
    });
    await expect(
      ensureConversationArtifactSchema(app.database),
    ).rejects.toThrow('retention owner retired');
    app.unlock();
    expect(await triggers()).not.toContain(removed);
    await ensureConversationArtifactSchema(app.database);
    expect(await triggers()).toEqual(complete);
  });
});
