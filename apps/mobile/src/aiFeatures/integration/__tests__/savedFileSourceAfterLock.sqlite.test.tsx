import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { gate } from '../../../../test-support/deferred';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { bindLocalProtectedDataGeneration } from '../../../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { departingApp } from '../../../ragConversation/testSupport/departingApp';
import {
  fileClaim,
  fileSecrets,
  launchFileConversation,
  storedRows,
} from '../testSupport/savedFileConversationFixture';
import { mountFileConversation } from '../testSupport/savedFileScreenFixture';
import { fileTurnText } from '../testSupport/selectedFileTurnFixture';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';

jest.mock('../../../ragConversation/ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

const installExecution = mockNativeModulePerTest('ConversationExecutionModule');
afterEach(() => jest.restoreAllMocks());

/** Uses the app's own check instead of the always-open one of the fixture. */
const useRealProtection = () =>
  jest.mocked(bindLocalProtectedDataGeneration).mockRestore();

/** An answered file question on screen, on a device that the test locks. */
async function onLockableDevice(
  model: (typeof fileTurnModels)[number],
  database: SqlDatabase,
) {
  let device!: ReturnType<typeof departingApp>;
  let arrival: Promise<void> | undefined;
  const readGeneration = jest.fn(async () => {
    const sample = await device.encounterProtectedDataGeneration();
    await arrival;
    return sample;
  });
  const app = await mountFileConversation(model, database, (_app, move) => {
    device = departingApp(move);
    jest.mocked(conversationExecutionNative).mockReturnValue(device.execution);
    installExecution({ encounterProtectedDataGeneration: readGeneration });
    useRealProtection();
  });
  const tree = () => JSON.stringify(screen.toJSON(), null, 1);
  return {
    app,
    readGeneration,
    tree,
    act: (change: (target: typeof device) => void) =>
      act(async () => change(device)),
    lock: () =>
      act(async () => {
        device.leave('inactive');
        device.leave();
        device.lock();
      }),
    unlock: () => act(async () => device.comeBack()),
    /** Every later answer about the lock state waits for the release. */
    holdReads() {
      const { release, wait } = gate();
      arrival = wait;
      return () =>
        act(async () => {
          arrival = undefined;
          release();
        });
    },
    async press() {
      await fireEvent.press(
        screen.getByTestId('conversation-local-file-source'),
      );
      await app.settle();
    },
    close: () =>
      fireEvent(
        screen.getByTestId('conversation-personal-source-sheet'),
        'requestClose',
      ),
  };
}

const expectLoadError = () => {
  expect(screen.queryByTestId('ai-feature-source-unavailable')).toBeTruthy();
  expect(screen.queryByText(fileTurnText)).toBeNull();
};

test.each(fileTurnModels)(
  'the file source opens on the same text after every lock and nothing else changes: %s',
  model =>
    withMigratedDatabase(async ({ database }) => {
      const f = await onLockableDevice(model, database);
      try {
        await expect(f.app.openSource()).resolves.toEqual([fileTurnText]);
        const { id, messages } = f.app.session();
        // The new answer has finished fading in.
        await waitFor(() =>
          expect(screen.queryByTestId('ai-response-fragment')).toBeNull(),
        );
        const conversation = f.tree();
        expect(conversation).toContain(fileClaim);

        // Leaving the app without a lock.
        await f.act(device => device.leave());
        expect(f.tree()).toBe(conversation);
        await f.unlock();
        await expect(f.app.openSource()).resolves.toEqual([fileTurnText]);

        for (let locks = 0; locks < 2; locks++) {
          await f.lock();
          expect(f.tree()).toBe(conversation);
          const reads = f.readGeneration.mock.calls.length;
          await f.unlock();
          await f.app.settle();
          expect(f.tree()).toBe(conversation);
          // The unlock itself reads nothing.
          expect(f.readGeneration).toHaveBeenCalledTimes(reads);
          await expect(f.app.openSource()).resolves.toEqual([fileTurnText]);
          await expect(f.app.openSource()).resolves.toEqual([fileTurnText]);
        }

        // A source that is open when the device locks.
        await f.press();
        const opened = f.tree();
        expect(opened).toContain(fileTurnText);
        await f.lock();
        expect(f.tree()).toBe(opened);
        await f.unlock();
        await f.app.settle();
        expect(f.tree()).toBe(opened);

        expect(f.app.session()).toMatchObject({ id, messages });
        const rows = await storedRows(database);
        expect(rows).toContain(fileClaim);
        for (const secret of fileSecrets('txt'))
          expect(rows).not.toContain(secret);
      } finally {
        await f.app.close();
      }
    }),
);

test.each(fileTurnModels)(
  'a press before the unlock shows the load error and a press after it opens the text: %s',
  model =>
    withMigratedDatabase(async ({ database }) => {
      const f = await onLockableDevice(model, database);
      try {
        await f.lock();
        // The app is in front before the device reports the unlock.
        await f.act(device => device.open());
        await f.press();
        expectLoadError();
        const reads = f.readGeneration.mock.calls.length;
        await f.act(device => device.unlock());
        await f.app.settle();
        expectLoadError();
        expect(f.readGeneration).toHaveBeenCalledTimes(reads);
        await f.close();
        await expect(f.app.openSource()).resolves.toEqual([fileTurnText]);
      } finally {
        await f.app.close();
      }
    }),
);

test.each(fileTurnModels)(
  'a read that the lock cuts off stays a load error until the next press: %s',
  model =>
    withMigratedDatabase(async ({ database }) => {
      const f = await onLockableDevice(model, database);
      try {
        const release = f.holdReads();
        await f.press();
        expect(screen.queryByTestId('ai-feature-source-loading')).toBeTruthy();
        await f.lock();
        expectLoadError();
        await f.unlock();
        // The answer from before the lock arrives late and opens nothing.
        const reads = f.readGeneration.mock.calls.length;
        await release();
        await f.app.settle();
        expectLoadError();
        expect(f.readGeneration).toHaveBeenCalledTimes(reads);
        await f.close();
        await expect(f.app.openSource()).resolves.toEqual([fileTurnText]);
      } finally {
        await f.app.close();
      }
    }),
);

test.each(fileTurnModels)(
  'a lock while the question is answered still ends that turn unsaved: %s',
  model =>
    withMigratedDatabase(async ({ database }) => {
      const device = departingApp();
      installExecution({
        encounterProtectedDataGeneration:
          device.encounterProtectedDataGeneration,
      });
      // Only the identity changes, as when the app misses the lock event.
      const app = await launchFileConversation(model, database, {
        onRequest: () => {
          device.lock();
          device.unlock();
        },
      });
      useRealProtection();
      await expect(app.ask('txt')).resolves.not.toMatchObject({
        status: 'answer',
      });
      expect(app.requests).toHaveLength(1);
      expect(await storedRows(database)).not.toContain(fileClaim);
      app.store.dispose();
    }),
);
