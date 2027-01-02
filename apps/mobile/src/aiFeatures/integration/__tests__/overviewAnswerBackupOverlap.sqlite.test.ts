import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { open } from '../../../storage/officialDatabaseClient';
import { createICloudBackupController } from '../../../backup/iCloudBackupController';
import { runICloudBackup } from '../../../backup/iCloudBackupRun';
import { gate } from '../../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import { screenReadsSuspended } from '../../../storage/committedScreenRead';
import { exclusiveDatabaseSection } from '../../../storage/exclusiveDatabaseSection';
import { createNativeProtectedDataWitness } from '../../../storage/nativeProtectedData';
import * as secureDatabase from '../../../storage/secureDatabase';
import { createSecureOverviewReader } from '../../../storage/secureOverviewReader';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import { viewAnswerLock } from '../testSupport/viewAnswerLock';
import { recordViews } from '../testSupport/viewAnswerRecords';

jest.setTimeout(30_000);
afterEach(() => jest.restoreAllMocks());

const daily = recordViews.find(({ view }) => view === 'overview_steps')!;
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
const alias = 'orot_icloud_backup_snapshot';

async function setupOverlap(pauseAt: 'key-lookup' | 'recheck-confirm') {
  const conversation = await viewConversation('on-device');
  const { database, glance } = conversation;
  const section = exclusiveDatabaseSection(
    agentMemoryDatabaseFacade(database),
  )!;
  const paused = gate();
  const releasePause = gate();
  const exportEntered = gate();
  const releaseExport = gate();
  let [keyCalls, checkCalls, insideOpens] = [0, 0, 0];
  let [inExport, attached] = [false, false];
  const realOpen = jest.mocked(open).getMockImplementation()!;
  jest.mocked(open).mockImplementation(options => {
    if (inExport) insideOpens++;
    return realOpen(options);
  });
  Object.assign(
    secureDatabase.readIsolatedOverview,
    createSecureOverviewReader(
      async () => {},
      () => database as never,
      async () => {
        if (pauseAt === 'key-lookup' && ++keyCalls === 2) {
          paused.release();
          await releasePause.reached;
        }
        return 'synthetic-key';
      },
      'synthetic.sqlite',
    ),
  );
  const protection = viewAnswerLock(conversation);
  const app = await conversation.launch();
  const witness = createNativeProtectedDataWitness()!;
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    ...witness,
    async confirmAvailable() {
      if (pauseAt === 'recheck-confirm' && ++checkCalls === 2) {
        paused.release();
        await releasePause.reached;
      }
      return witness.confirmAvailable();
    },
  });
  const snapshot = {
    execute: async (sql: string) => ({
      rows: sql.includes('quick_check')
        ? [{ quick_check: 'ok' }]
        : sql.includes('user_version')
          ? [{ user_version: 1 }]
          : [],
    }),
  };
  const runBackup = (options: Parameters<typeof runICloudBackup>[0]) =>
    runICloudBackup(options, {
      native: {
        prepareBackup: async () => ({
          status: 'ready',
          name: 'synthetic',
          directory: '/synthetic',
          key: 'a'.repeat(64),
          token: 'synthetic',
        }),
        discardBackup: async () => {},
        runBackup: async () => ({
          status: 'committed',
          uploadedFiles: 0,
          reusedFiles: 0,
          skippedFiles: 0,
          maxFileBytes: 0,
          cleanup: 'done',
        }),
      } as never,
      database: async () => async work =>
        section(async db =>
          work({
            async execute(sql) {
              if (sql.startsWith('ATTACH')) {
                await db.execute(`ATTACH DATABASE ':memory:' AS ${alias}`);
                attached = true;
                return { rows: [] };
              }
              if (sql.includes('sqlcipher_export')) {
                await db.execute(`CREATE TABLE ${alias}.ok AS SELECT 1 AS v`);
                inExport = true;
                exportEntered.release();
                await releaseExport.reached;
                inExport = false;
                return { rows: [] };
              }
              if (sql.startsWith('DETACH')) {
                await db.execute(sql);
                attached = false;
                return { rows: [] };
              }
              return sql === 'PRAGMA main.user_version'
                ? { rows: [{ user_version: 1 }] }
                : db.execute(sql);
            },
          }),
        ),
      openSnapshot: () => snapshot as never,
    });
  return {
    conversation,
    glance,
    protection,
    app,
    paused,
    releasePause,
    exportEntered,
    releaseExport,
    runBackup,
    insideOpens: () => insideOpens,
    attached: () => attached,
    async close(tasks: readonly (Promise<unknown> | undefined)[]) {
      releasePause.release();
      releaseExport.release();
      await Promise.allSettled(tasks);
      app.store.dispose();
      await conversation.close();
    },
  };
}

test.each(['leave', 'foreground'] as const)(
  'automatic backup on %s opens no At a Glance connection during export',
  async triggerKind => {
    const h = await setupOverlap('key-lookup');
    let backupRun: ReturnType<typeof runICloudBackup> | undefined;
    let trigger: Promise<void> | undefined;
    const answer = h.app.askView(daily);
    try {
      await h.paused.reached;
      expect(h.glance).toEqual({ opened: 1, closed: 0, reads: 1 });
      const controller = createICloudBackupController({
        native: {
          readStatus: async () => null,
          writeStatus: async () => {},
          pendingChanges: async () => true,
          conditions: async () => ({
            network: 'wifi',
            unlocked: true,
            constrained: false,
            lowPower: false,
          }),
          scheduleBackgroundTask: async () => {},
          beginBackgroundWindow: async () => true,
          endBackgroundWindow: async () => {},
        } as never,
        availability: async () => 'available',
        accountState: async () => 'available',
        now: Date.now,
        notice: () => ({ title: '', body: '' }),
        run: options => {
          expect(options.userInitiated).toBe(false);
          return (backupRun = h.runBackup(options));
        },
      });
      await controller.start();
      const shownBefore = JSON.stringify(h.app.shown());
      h.conversation.device.leave();
      if (triggerKind === 'foreground') h.conversation.device.comeBack();
      trigger =
        triggerKind === 'leave' ? controller.leave() : controller.foreground();
      await h.exportEntered.reached;
      expect(h.attached()).toBe(true);
      expect(screenReadsSuspended()).toBe(true);
      expect(h.glance).toEqual({ opened: 1, closed: 1, reads: 1 });
      expect(JSON.stringify(h.app.shown())).toBe(shownBefore);
      // Releasing the second key lookup while export runs opens no handle.
      h.releasePause.release();
      for (let i = 0; i < 5; i++) await settle();
      expect(h.insideOpens()).toBe(0);
      expect(h.glance).toEqual({ opened: 1, closed: 1, reads: 1 });
      if (triggerKind === 'leave') h.conversation.device.comeBack();
      h.releaseExport.release();
      const [result, outcome] = await Promise.all([
        answer,
        backupRun!,
        trigger,
      ]);
      await settle();
      expect(h.attached()).toBe(false);
      expect(outcome.status).toBe('committed');
      expect(result.read).toBe(true);
      expect(h.insideOpens()).toBe(0);
      expect(h.glance).toEqual({ opened: 2, closed: 2, reads: 15 });
      expect(h.protection.losses.size).toBe(0);
    } finally {
      await h.close([answer, backupRun, trigger]);
    }
  },
);

test.each(['key-lookup', 'recheck-confirm'] as const)(
  'cancelling an answer during backup export (%s) opens no connection',
  async pauseAt => {
    const h = await setupOverlap(pauseAt);
    let backupRun: ReturnType<typeof runICloudBackup> | undefined;
    const answer = h.app.askView(daily);
    try {
      await h.paused.reached;
      backupRun = h.runBackup({
        userInitiated: true,
        allowsCellularAccess: false,
      });
      await h.exportEntered.reached;
      h.app.store.cancel(h.app.store.getSnapshot().activeId);
      h.releasePause.release();
      for (let i = 0; i < 5; i++) await settle();
      expect(h.insideOpens()).toBe(0);
      h.releaseExport.release();
      const [, outcome] = await Promise.all([answer, backupRun]);
      await settle();
      expect(outcome.status).toBe('committed');
      expect(h.insideOpens()).toBe(0);
      expect(h.glance).toEqual({ opened: 1, closed: 1, reads: 1 });
      expect(h.protection.losses.size).toBe(0);
    } finally {
      await h.close([answer, backupRun]);
    }
  },
);
