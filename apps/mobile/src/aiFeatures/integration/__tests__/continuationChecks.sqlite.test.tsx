import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import * as mutation from '../prepareConversationMutation';
import { endedApp } from '../testSupport/endedApp';
import {
  askedBeforeFirstRequest,
  continueButton,
  noContinueButton,
  places,
  restartedScreen,
  viewQuestion,
  type EndedApp,
} from '../testSupport/endedAppScreen';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import { viewAnswer } from '../testSupport/viewAnswerReplies';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());
const ask = askedBeforeFirstRequest();
/** With an answer before it, the question also offers to keep that answer. */
const askAfterAnswer: typeof ask = async (f, app) => {
  await app.askText('What did the earlier view say?');
  return ask(f, app);
};
const shown = () => waitFor(() => expect(continueButton()).not.toBeNull());
const answered = () => screen.findByText(new RegExp(viewAnswer));

/** What stands in the way of the model that the question began with. */
const changes = {
  async 'another model'(f: EndedApp) {
    const selected = await f.dependencies().selectedAi();
    const modelId = 'another-model';
    f.now.selectedAi = async () => ({
      ...selected,
      modelId,
      selection: { ...selected.selection, modelId },
    });
  },
  async 'another provider'(f: EndedApp) {
    const selected = await f.dependencies().selectedAi();
    const id = 'another-provider';
    f.now.selectedAi = async () => ({
      ...selected,
      provider: { ...selected.provider, id },
      selection: { ...selected.selection, providerId: id },
    });
  },
  async 'another recipient'(f: EndedApp) {
    const selected = await f.dependencies().selectedAi();
    f.now.selectedAi = async () => ({ ...selected, recipient: 'Another' });
  },
  async 'signed out'(f: EndedApp) {
    f.now.selectedAi = async () => {
      throw new Error('Signed out.');
    };
  },
  async 'no approval in Settings'(f: EndedApp) {
    const consent = { authorize: async () => 'renewal_required' as const };
    markSettingsOnlyExecutionConsent(consent);
    f.now.consent = consent;
  },
};
test.each(
  pairRows(
    places.flatMap(place =>
      (Object.keys(changes) as (keyof typeof changes)[]).map(
        change => [change, place] as const,
      ),
    ),
    fileTurnModels,
  ).map(([row, kind]) => [...row, kind] as const),
)(
  'no button and nothing sent with %s, and the button is back after it, in the %s conversation: %s',
  async (change, place, kind) => {
    const f = await endedApp(kind);
    try {
      const { app, view, identity } = await restartedScreen(f, ask, place, () =>
        changes[change](f),
      );
      await noContinueButton(app, f);
      expect(app.requests).toEqual([]);
      expect(await f.usablePoints()).toEqual([identity.requestId]);
      delete f.now.selectedAi;
      delete f.now.consent;
      await act(async () => {
        f.device.leave();
        f.device.comeBack();
        await app.store.synchronizeModel();
      });
      await shown();
      expect(app.requests).toEqual([]);
      await fireEvent.press(continueButton()!);
      expect(await answered()).toBeTruthy();
      expect(app.requests).toHaveLength(1);
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);

test.each(places)(
  'a tap that the checks refuse leaves the point in place, in the %s conversation',
  async place => {
    const f = await endedApp('on-device');
    try {
      const { app, view, identity } = await restartedScreen(
        f,
        askAfterAnswer,
        place,
      );
      await shown();
      const prepare = mutation.prepareConversationMutation;
      // The saves come back without the hook that confirms them.
      const broken = jest
        .spyOn(mutation, 'prepareConversationMutation')
        .mockImplementation(async (...args) => {
          const built = await prepare(...args);
          return {
            ...built,
            execution: {
              ...built.execution,
              confirmTerminalLocalAction: undefined,
            },
          } as typeof built;
        });
      const offer = jest
        .spyOn(app.options.coldResume!, 'readyToContinue')
        .mockResolvedValue({ attempt: 0 });
      await fireEvent.press(continueButton()!);
      await waitFor(() => expect(broken).toHaveBeenCalled());
      await waitFor(() =>
        expect(app.store.getSnapshot().sessions.some(({ busy }) => busy)).toBe(
          false,
        ),
      );
      expect(app.requests).toEqual([]);
      expect(await f.usablePoints()).toEqual([identity.requestId]);
      offer.mockRestore();
      // Such a point has no button until its checks pass.
      expect(
        await app.options.coldResume!.readyToContinue(
          identity,
          new AbortController().signal,
        ),
      ).toBeUndefined();
      broken.mockRestore();
      await shown();
      await fireEvent.press(continueButton()!);
      // The earlier question has the same answer.
      await waitFor(() =>
        expect(screen.getAllByText(new RegExp(viewAnswer))).toHaveLength(2),
      );
      expect(app.requests).toHaveLength(1);
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);

test.each(
  places.flatMap(place =>
    (['composer', 'shortcut'] as const).map(origin => [place, origin] as const),
  ),
)(
  'a point saved before its origin was kept goes on when its tools name it, in the %s conversation: %s',
  async (place, origin) => {
    const f = await endedApp('on-device');
    try {
      const { app, view } = await restartedScreen(
        f,
        askedBeforeFirstRequest(viewQuestion, origin),
        place,
        async () => {
          await f.forgetOrigin();
        },
      );
      await shown();
      await fireEvent.press(continueButton()!);
      expect(await answered()).toBeTruthy();
      expect(app.requests).toHaveLength(1);
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);

test.each(places)(
  'an old point whose tools do not name its origin gets no button, in the %s conversation',
  async place => {
    const f = await endedApp('on-device');
    f.local.findSavedRecordings = undefined;
    try {
      const { app, view, identity } = await restartedScreen(
        f,
        askedBeforeFirstRequest(viewQuestion, 'shortcut'),
        place,
        async () => {
          await f.forgetOrigin();
        },
      );
      await noContinueButton(app, f);
      expect(app.requests).toEqual([]);
      expect(await f.usablePoints()).toEqual([identity.requestId]);
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);
