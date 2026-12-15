import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { createNavigationController } from '../../navigation/navigationController';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { gate } from '../../storage/testSupport/nativeTransactionOwnershipFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

test.each(['before-commit', 'after-commit'] as const)(
  'real route retirement fences a held same-turn save %s without losing a durable commit',
  async boundary => {
    const fixture = await healthContextFixture();
    const priorAppState = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    const { newStore, Screen, storage } = await openFixture(fixture);
    const { send, generate } = stockSender(fixture);
    const store = newStore(true);
    const nav = createNavigationController<'overview' | 'other'>('overview');
    const origin = nav.getSnapshot().currentRoute;
    const owner = {
      isCurrent: () => nav.getSnapshot().currentRoute === origin,
      subscribe: nav.subscribe,
    };
    const entered = gate();
    const release = gate();
    const physical = fixture.database;
    const transaction = physical.transaction.bind(physical);
    const fault = jest.spyOn(physical, 'transaction');
    if (boundary === 'before-commit') {
      fault.mockImplementation(work =>
        transaction(tx =>
          work({
            ...tx,
            async execute(query, params) {
              if (/INSERT INTO conversation_artifacts\b/u.test(query)) {
                entered.release();
                await release.wait;
              }
              return tx.execute(query, params);
            },
          }),
        ),
      );
    }
    const persist = storage.append.bind(storage);
    const append = jest
      .spyOn(storage, 'append')
      .mockRejectedValueOnce(new Error('Synthetic first save failure'));
    if (boundary === 'after-commit') {
      append.mockImplementationOnce(async (artifact, signal, version) => {
        await persist(artifact, signal, version);
        entered.release();
        await release.wait;
      });
    }
    let unmount: (() => Promise<void>) | undefined;
    try {
      const id = await store.attachExisting('selected', 0, now);
      if (id === undefined) throw new Error('Missing synthetic session.');
      const row = () =>
        store.getSnapshot().sessions.find(item => item.id === id);
      ({ unmount } = await render(
        <Screen store={store} send={send} ownership={owner} />,
      ));
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(() => {
        expect(row()?.busy).toBe(false);
        expect(row()?.unsavedCount).toBe(1);
      });
      await fireEvent.press(
        screen.getByRole('button', {
          name: t('ragConversation.conversation.retrySave'),
        }),
      );
      await entered.wait;
      const original = append.mock.calls[0]?.[0].id;
      expect(append.mock.calls[1]?.[0].id).toBe(original);
      await act(async () => {
        nav.push('other');
      });
      const aborted = append.mock.calls[1]?.[1]?.aborted;
      await act(async () => {
        release.release();
      });
      await waitFor(() => expect(row()?.retryingSave).toBe(false));
      const { items } = await storage.list('selected');
      expect({ aborted, ids: items.map(item => item.id) }).toEqual({
        aborted: true,
        ids: boundary === 'after-commit' ? [original] : [],
      });
      expect(
        row()?.messages.some(
          message =>
            message.role === 'assistant' &&
            message.committedPossibilityCreatedAt !== undefined,
        ),
      ).toBe(false);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(append).toHaveBeenCalledTimes(2);
    } finally {
      release.release();
      await unmount?.();
      append.mockRestore();
      fault.mockRestore();
      store.dispose();
      AppState.currentState = priorAppState;
      fixture.close();
    }
  },
);
