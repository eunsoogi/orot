import type { DailyReportIdentity } from '@orot/domain';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import * as photos from '../../../ragConversation/conversationStoredPhotoNativeModule';
import { syntheticDirectJPEG } from './directPhotoSendFixture';
import {
  seedLockedDailyReport,
  startDailyServices,
  type DailyReportSeed,
} from './lockedDailySources';
import { lockedPhone } from './lockedPhone';
import {
  syntheticFileModel,
  type FileTurnModel,
} from './selectedFileTurnModels';

export type DailyReportCites = Parameters<typeof seedLockedDailyReport>[1];

/** The saved report on a phone that the test locks. */
export const withLockedDailyReport = (
  cites: DailyReportCites,
  kind: FileTurnModel,
  run: (f: {
    phone: ReturnType<typeof lockedPhone>;
    identity: DailyReportIdentity;
    app: () => Promise<
      ReturnType<typeof startDailyServices>['services'] & {
        report: { runId: string; revision: number };
      }
    >;
    /** The running app, without the read that `app` starts with. */
    services: () => ReturnType<typeof startDailyServices>['services'];
    restart: () => void;
  }) => Promise<void>,
  seed?: DailyReportSeed,
) =>
  withReopenableDatabase(async ({ filename, disconnect }) => {
    disconnect();
    jest
      .spyOn(photos, 'optionalConversationStoredPhotoModule')
      .mockReturnValue({
        read: async () => [syntheticDirectJPEG],
        save: jest.fn(),
        reconcile: jest.fn(),
      });
    const identity = await seedLockedDailyReport(filename, cites, seed);
    const model = syntheticFileModel(kind, {});
    const phone = lockedPhone();
    let running = startDailyServices(filename, model);
    try {
      await run({
        phone,
        identity,
        async app() {
          const { services } = running;
          const saved = await services.dailyReport!.lookup(
            identity,
            new AbortController().signal,
            'saved-source',
          );
          if (saved.status !== 'saved') throw new Error('No saved report.');
          return { ...services, report: saved };
        },
        services: () => running.services,
        restart() {
          running.close();
          running = startDailyServices(filename, model);
        },
      });
      expect(model.requests).toHaveLength(0);
    } finally {
      running.close();
      phone.restore();
    }
  });
