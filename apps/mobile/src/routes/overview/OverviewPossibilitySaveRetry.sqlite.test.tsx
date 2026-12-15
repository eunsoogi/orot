import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { t } from '../../i18n';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { webReference } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

test.each([
  ['strict', true, false],
  ['strict', true, true],
  ['strict', false, false],
  ['display-only', true, false],
  ['display-only', false, false],
  ['legacy', false, false],
] as const)(
  'the mounted widget respects the exact %s receipt (protected history: %s, stale source: %s) after a save retry without regenerating',
  async (kind, protectedHistory, staleSource) => {
    const fixture = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    const { newStore, Screen, storage } = await openFixture(fixture);
    const append = jest.spyOn(storage, 'append');
    const physical = fixture.database;
    const transaction = physical.transaction.bind(physical);
    let failed = false;
    const fault = jest.spyOn(physical, 'transaction').mockImplementation(work =>
      transaction(tx =>
        work({
          ...tx,
          execute: (query, params) => {
            if (
              !failed &&
              /INSERT INTO conversation_artifacts\b/u.test(query)
            ) {
              failed = true;
              throw new Error('Synthetic retryable write failure');
            }
            return tx.execute(query, params);
          },
        }),
      ),
    );
    const { send, generate } = stockSender(
      fixture,
      kind === 'legacy',
      kind === 'display-only' ? [webReference] : [],
    );
    const store = newStore(protectedHistory);
    let ownerCurrent = true;
    const ownership = {
      isCurrent: () => ownerCurrent,
      subscribe: () => () => {},
    };
    const retryLabel = t('ragConversation.conversation.retrySave');
    let unmount: (() => Promise<void>) | undefined;
    try {
      const id = await store.attachExisting('selected', 0, now);
      if (id === undefined) throw new Error('Missing synthetic session');
      const view = await render(
        <Screen store={store} send={send} ownership={ownership} />,
      );
      ({ unmount } = view);
      const empty =
        '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';
      await screen.findByText(empty);
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(() => {
        const row = store
          .getSnapshot()
          .sessions.find(session => session.id === id);
        expect(row?.busy).toBe(false);
        expect(row?.unsavedCount).toBe(1);
      });
      expect(screen.getByText(empty)).toBeVisible();
      expect((await storage.list('selected')).items).toEqual([]);
      const assistant = () =>
        store
          .getSnapshot()
          .sessions.find(session => session.id === id)
          ?.messages.filter(
            message => message.role === 'assistant' && message.toolMessageId,
          ) ?? [];
      const [before] = assistant();
      if (!before) throw new Error('Missing failed-save assistant bubble');
      expect(assistant()).toHaveLength(1);
      expect(before.retainedTurnId).toBeUndefined();
      expect(before.committedPossibilityCreatedAt).toBeUndefined();
      expect(before.committedOverviewPossibilityCreatedAt).toBeUndefined();

      // This is the stock save-again action, not a second inference or a DB seed.
      if (kind === 'legacy') {
        expect(screen.queryByRole('button', { name: retryLabel })).toBeNull();
        await act(() => store.retrySave(id));
      } else {
        expect(screen.queryByTestId('overview-create-possibility')).toBeNull();
        const retry = () =>
          fireEvent.press(screen.getByRole('button', { name: retryLabel }));
        if (staleSource) {
          await fixture.repository.put('health_observation', {
            ...healthObservation(
              'synthetic-after-retry-read',
              'heart_rate',
              '2026-10-03T12:00:00Z',
            ),
            ingestedAt: '2026-10-04T00:00:00Z',
          });
        }
        if (kind === 'strict' && protectedHistory && !staleSource) {
          ownerCurrent = false;
          await retry();
          expect(append).toHaveBeenCalledTimes(1);
          expect(generate).toHaveBeenCalledTimes(1);
          await view.rerender(
            <Screen
              store={store}
              send={send}
              ownership={{ ...ownership, isCurrent: () => true }}
            />,
          );
        }
        await act(async () => {
          await retry();
        });
      }
      await waitFor(() => {
        const row = store
          .getSnapshot()
          .sessions.find(session => session.id === id);
        expect(row?.unsavedCount).toBe(0);
      });
      const {
        items: [saved],
      } = await storage.list('selected');
      if (staleSource) {
        expect(saved).toBeUndefined();
        expect(screen.queryByText(answer.observations)).toBeNull();
        expect(generate).toHaveBeenCalledTimes(1);
        expect(append).toHaveBeenCalledTimes(2);
        return;
      }
      const exact = saved && (await storage.read(saved.id));
      expect(Boolean(exact?.possibilityOriginal)).toBe(kind === 'strict');
      expect(Boolean(exact?.possibilityOverviewOriginal)).toBe(
        kind === 'display-only',
      );
      const [after] = assistant();
      expect(assistant()).toHaveLength(1);
      expect(after).toMatchObject({
        id: before.id,
        toolMessageId: before.toolMessageId,
        content: before.content,
        retainedTurnId: saved?.id,
      });
      expect(after?.committedPossibilityCreatedAt).toBe(
        kind === 'strict' ? now : undefined,
      );
      expect(after?.committedOverviewPossibilityCreatedAt).toBe(
        kind === 'display-only' ? now : undefined,
      );
      expect(generate).toHaveBeenCalledTimes(1);
      expect(append).toHaveBeenCalledTimes(2);
      expect(append.mock.calls[0]?.[0].id).toBe(saved?.id);
      expect(append.mock.calls[1]?.[0].id).toBe(saved?.id);
      expect(failed).toBe(true);
      if (kind === 'legacy') {
        expect(await screen.findByText(empty)).toBeVisible();
        expect(screen.queryByText(answer.observations)).toBeNull();
        return;
      }
      expect(await screen.findByText(answer.observations)).toBeVisible();
      expect(
        screen.getByTestId('generated-report-source-citation-0'),
      ).toBeVisible();
    } finally {
      await unmount?.();
      append.mockRestore();
      fault.mockRestore();
      store.dispose();
      AppState.currentState = previous;
      fixture.close();
    }
  },
);
