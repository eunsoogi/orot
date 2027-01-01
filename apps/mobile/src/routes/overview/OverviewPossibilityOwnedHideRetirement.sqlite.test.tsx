import '../../../test-support/mocks/conversationExecution';
import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

registerOverviewNativeSceneFixture();

test.each(['pending', 'committed'] as const)(
  'a late History owner retirement after real %s readmission publishes no retry or stamp',
  async kind => {
    const fixture = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    const { Screen, database, sessionOptions, storage } =
      await openFixture(fixture);
    const owner = new AbortController();
    const options = sessionOptions();
    const readmit = options.retention.readmitExactPossibilityRollback.bind(
      options.retention,
    );
    const reproof = jest
      .spyOn(options.retention, 'readmitExactPossibilityRollback')
      .mockImplementation(async (...args) => {
        const ready = await readmit(...args);
        if (!ready)
          throw new Error('Exact protected readmission was not exercised.');
        owner.abort();
        return ready;
      });
    // Inject below the protected gateway so it still observes fate and rollback.
    const physical = fixture.database;
    const transaction = physical.transaction.bind(physical);
    let deleteFailures = 0;
    const fault = jest.spyOn(physical, 'transaction').mockImplementation(work =>
      transaction(tx =>
        work({
          ...tx,
          execute: (query, params) => {
            if (
              query ===
                'DELETE FROM conversation_artifact_sessions WHERE id = ? AND version = ? AND generation = ? AND hidden = ?' &&
              params?.[0] === 'selected'
            ) {
              deleteFailures++;
              throw new Error('Synthetic durable final deletion failure.');
            }
            return tx.execute(query, params);
          },
        }),
      ),
    );
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    let ready = false;
    const save = storage.append.bind(storage);
    const append = jest
      .spyOn(storage, 'append')
      .mockImplementationOnce(async (value, signal, version) => {
        if (kind === 'committed') await save(value, signal, version);
        ready = true;
        signal?.addEventListener('abort', release, { once: true });
        if (signal?.aborted) release();
        await held;
        if (kind === 'pending') await save(value, signal, version);
      });
    const { send, generate } = stockSender(fixture);
    const store = createConversationSessions(options);
    const liveOverview = { isCurrent: () => true, subscribe: () => () => {} };
    let unmount: (() => Promise<void>) | undefined;
    try {
      const id = await store.attachExisting('selected', 0, now);
      if (id === undefined) throw new Error('Missing synthetic session.');
      ({ unmount } = await render(
        <Screen store={store} send={send} ownership={liveOverview} />,
      ));
      await fireEvent.press(
        await screen.findByTestId('overview-create-possibility'),
      );
      await waitFor(() => expect(ready).toBe(true));
      await act(async () => {
        await store.remove(id, {
          id,
          signal: owner.signal,
          isCurrent: () => !owner.signal.aborted,
        });
      });
      expect(deleteFailures).toBe(1);
      expect(owner.signal.aborted).toBe(true);
      expect(reproof).toHaveBeenCalledTimes(1);
      const row = store
        .getSnapshot()
        .sessions.find(session => session.id === id);
      expect(row?.quarantined).toBe(true);
      expect(row?.possibilityRollbackStamp).toBeUndefined();
      expect(row?.messages).toEqual([]);
      expect(
        screen.queryByRole('button', {
          name: t('ragConversation.conversation.retrySave'),
        }),
      ).toBeNull();
      const exact = await database.execute(
        "SELECT status, question FROM conversation_requests WHERE session_id = ? AND status IN ('cancelled', 'completed')",
        ['selected'],
      );
      expect(exact.rows).toHaveLength(1);
      expect(exact.rows[0]?.status).toBe(
        kind === 'committed' ? 'completed' : 'cancelled',
      );
      if (kind === 'pending') expect(exact.rows[0]?.question).toBe('');
      expect((await storage.list('selected')).items).toHaveLength(
        kind === 'committed' ? 1 : 0,
      );
      expect(generate).toHaveBeenCalledTimes(1);
      expect(append).toHaveBeenCalledTimes(1);
    } finally {
      release();
      await unmount?.();
      append.mockRestore();
      fault.mockRestore();
      reproof.mockRestore();
      store.dispose();
      AppState.currentState = previous;
      fixture.close();
    }
  },
);
