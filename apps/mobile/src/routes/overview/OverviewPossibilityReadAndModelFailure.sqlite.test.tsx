import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const create = 'overview-create-possibility';
const reload = 'overview-possibility-reload';
const recover = 'overview-possibility-create-recover';
const readError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const artifactRows =
  'SELECT id, result_json FROM conversation_artifacts ORDER BY id';

/** #3150 (QA A2): the stock At a Glance widget and hook over synthetic
 * SQLite. A saved-report read fails, then a new request fails to prepare its
 * model. Neither failure clears the other: re-reading the saved report and
 * retrying the request recover independently. */
test.each(['database', 'model'] as const)(
  'a failed saved read and a failed request recover independently: %s first',
  async first => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection(true);
    const f = await healthContextFixture();
    const api = await openFixture(f);
    const { send, generate } = stockSender(f);
    const { Screen, storage, database, openDatabase } = api;
    const seed = api.newStore();
    const options = api.sessionOptions();
    let modelFails = false;
    const selection = jest.fn(async () => {
      if (modelFails) throw new Error('synthetic model preparation failure');
      return options.continuousSession();
    });
    const store = createConversationSessions({
      ...options,
      continuousSession: selection,
    });
    const append = jest.spyOn(storage, 'append');
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      // A saved report from an earlier request.
      await seed.attachExisting('selected', 0, now);
      view = await render(<Screen store={seed} send={send} />);
      await fireEvent.press(screen.getByTestId(create));
      await screen.findByText(answer.observations);
      await view.unmount();
      view = undefined;
      seed.dispose();
      const saved = (await database.execute(artifactRows)).rows;
      const id = await store.attachExisting('selected', 0, now);
      const row = () => store.getSnapshot().sessions.find(s => s.id === id);

      // The saved read fails; then a new request fails to prepare its model.
      openDatabase.mockRejectedValue(new Error('synthetic saved read failure'));
      view = await render(<Screen store={store} send={send} />);
      await screen.findByText(readError);
      modelFails = true;
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(() => expect(row()?.modelSelectionFailed).toBe(true));
      // The saved read's failure and its reload survive the failed request.
      expect(screen.getByText(readError)).toBeVisible();
      expect(screen.getByTestId(reload)).toBeVisible();
      expect(screen.getByTestId(recover)).toBeVisible();

      const before = {
        reads: openDatabase.mock.calls.length,
        selections: selection.mock.calls.length,
        model: generate.mock.calls.length,
        sends: send.mock.calls.length,
        writes: append.mock.calls.length,
      };
      if (first === 'database') {
        // Only the database recovers: one saved read shows the saved body,
        // with no model selection, model call or write.
        openDatabase.mockResolvedValue(database);
        await fireEvent.press(screen.getByTestId(reload));
        expect(await screen.findByText(answer.observations)).toBeVisible();
        expect(openDatabase).toHaveBeenCalledTimes(before.reads + 1);
        expect(selection).toHaveBeenCalledTimes(before.selections);
        expect(generate).toHaveBeenCalledTimes(before.model);
        expect(send).toHaveBeenCalledTimes(before.sends);
        expect(append).toHaveBeenCalledTimes(before.writes);
        expect((await database.execute(artifactRows)).rows).toEqual(saved);
        // The request still states its own failure and recovery.
        expect(row()?.modelSelectionFailed).toBe(true);
        expect(screen.getByTestId(recover)).toBeVisible();
      } else {
        // Only the model recovers: the request path works while the saved
        // read still fails and keeps its own reload.
        modelFails = false;
        await fireEvent.press(screen.getByTestId(recover));
        await waitFor(() => expect(row()?.modelSelectionFailed).toBe(false));
        // A newly admitted model re-reads the saved report, which still fails.
        await waitFor(() => expect(screen.getByText(readError)).toBeVisible());
        expect(screen.getByText(readError)).toBeVisible();
        expect(screen.getByTestId(reload)).toBeVisible();
        await waitFor(() =>
          expect(screen.getByTestId(create)).not.toBeDisabled(),
        );
        await fireEvent.press(screen.getByTestId(create));
        await waitFor(() =>
          expect(generate).toHaveBeenCalledTimes(before.model + 1),
        );
        expect(screen.getByTestId(reload)).toBeVisible();
      }
    } finally {
      await view?.unmount();
      store.dispose();
      seed.dispose();
      f.close();
      AppState.currentState = previous;
    }
  },
);
