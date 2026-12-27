import { typedGeneratedSave as typedSave } from '../testSupport/typedGeneratedSave';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { captureDisplayTransitions } from '../../../../test-support/displayTransitions';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { generatedSaveDeclarations } from '../../../conversationTools/generatedSaveDeclarations';
import { t } from '../../../i18n';
import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import { departingApp } from '../../../ragConversation/testSupport/departingApp';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { mockDevice } from '../../../storage/testSupport/mockStoredSaveServices';

type Storage = ReturnType<typeof createConversationArtifactStorage>;
type Options = NonNullable<Parameters<typeof typedSave>[2]>;
const visit = 'remember-visit-questions';
const tools = generatedSaveDeclarations.map(({ name }) => name);
const models = [APPLE_PROVIDER_ID, 'chatgpt-plan:synthetic'];
const installNative = mockNativeModulePerTest('ConversationExecutionModule');

let app: ReturnType<typeof departingApp>;
let screen: ReturnType<typeof captureDisplayTransitions>;
beforeEach(() => {
  app = departingApp();
  screen = captureDisplayTransitions();
  mockDevice.execution = app.execution;
  installNative({
    encounterProtectedDataGeneration: app.encounterProtectedDataGeneration,
  });
});
afterEach(() => {
  mockDevice.execution = undefined;
  screen.restore();
});

const leave = () => {
  screen.move('inactive');
  screen.move('background');
  app.leave();
};
/** Lets everything that can still run without the person or iOS run. */
const settle = async () => {
  for (let turn = 0; turn < 60; turn += 1)
    await new Promise<void>(resolve => {
      setImmediate(resolve);
    });
};
const savedLinks = async () => {
  const storage = mockDevice.bookmarks as Storage;
  return [
    ...(await storage.listSavedConversationAnswers()),
    ...(await storage.listSavedGeneratedReportReferences()),
  ].length;
};
/** The device is locked and opened again while the save can only wait. */
async function lockAndReturn(result: ReturnType<typeof typedSave>) {
  // A save that ends before the app is left must fail the test, not hang it.
  await Promise.race([app.left, result]);
  await settle();
  expect(app.heldLeases()).toBe(0);
  app.lock();
  await settle();
  expect(await savedLinks()).toBe(0);
  screen.move('active');
  app.comeBack();
}

describe.each(models)('a save that waits on %s', providerId => {
  const expectSavedOnce = (r: Awaited<ReturnType<typeof typedSave>>) => {
    expect(r.saved).toEqual([r.id]);
    expect(r.outcome).toMatchObject({
      status: 'answer',
      committedAnswerMemory: true,
    });
    expect(r.generate).toHaveBeenCalledTimes(1);
    expect(app.heldLeases()).toBe(0);
  };

  test.each(tools)(
    'is written once after the app was left, locked, unlocked and opened: %s',
    async tool => {
      const pending = typedSave(tool, providerId, {
        app,
        whileModelAnswers: leave,
      });
      await lockAndReturn(pending);
      const result = await pending;
      expectSavedOnce(result);
      expect(result.confirm).toHaveBeenCalledTimes(tool === visit ? 0 : 1);
    },
  );

  test.each(tools.filter(tool => tool !== visit))(
    'keeps its open question through a lock and is written once: %s',
    async tool => {
      let decide = () => {};
      const pending = typedSave(tool, providerId, {
        app,
        meanwhile() {
          leave();
          return new Promise<void>(resolve => {
            decide = resolve;
          });
        },
      });
      await lockAndReturn(pending);
      await settle();
      expect(await savedLinks()).toBe(0);
      decide();
      const result = await pending;
      expectSavedOnce(result);
      expect(result.confirm).toHaveBeenCalledTimes(1);
    },
  );

  /** Runs `change` right before the writer of the link starts. */
  const beforeWrite = async (change: () => void, options: Options = {}) =>
    typedSave(visit, providerId, {
      ...options,
      whileModelAnswers() {
        const storage = mockDevice.bookmarks as Storage;
        mockDevice.bookmarks = {
          ...storage,
          bookmarkAutomaticVisitQuestions(
            input: Parameters<Storage['bookmarkAutomaticVisitQuestions']>[0],
          ) {
            change();
            return storage.bookmarkAutomaticVisitQuestions(input);
          },
        };
      },
    });
  const notSaved = {
    status: 'failure',
    kind: 'generated_report_unavailable',
  };

  test.each([
    ['is locked', () => app.lock()],
    [
      'was locked and unlocked in between',
      () => {
        app.lock();
        app.comeBack();
      },
    ],
    [
      'cannot say that it is unlocked',
      () => {
        app.execution.protectedDataAvailable = async () => null;
      },
    ],
    [
      'fails to answer',
      () => {
        app.execution.protectedDataAvailable = async () => {
          throw new Error('Synthetic native failure');
        };
      },
    ],
    [
      'has no protection identity',
      () =>
        installNative({ encounterProtectedDataGeneration: async () => null }),
    ],
  ])('writes no visit questions when the device %s', async (_name, change) => {
    const result = await beforeWrite(change);
    expect(result.saved).toEqual([]);
    expect(result.outcome).toMatchObject(notSaved);
  });

  test('writes no visit questions when others are shown at the write', async () => {
    let replaceShown = () => {};
    const result = await beforeWrite(() => replaceShown(), {
      meanwhile: (_original, view) => {
        replaceShown = () => view.show([]);
      },
    });
    expect(result.saved).toEqual([]);
    expect(result.outcome).toMatchObject(notSaved);
  });

  test('asks for consent only when the permission for the link is gone', async () => {
    const result = await typedSave(visit, providerId, {
      meanwhile: () => mockDevice.keychain.clear(),
    });
    expect(result.saved).toEqual([]);
    expect(result.outcome).toMatchObject({
      status: 'failure',
      kind: 'consent_required',
    });
  });
});

test('a refused save of visit questions shows the existing text of that save', () => {
  expect(getRagConversationFailureCopy('generated_report_unavailable')).toBe(
    t('savedMemory.generatedReportUnavailable'),
  );
});
