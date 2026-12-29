import '../../../test-support/mocks/conversationExecution';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

const nativeScene = registerOverviewNativeSceneFixture();

test.each([
  ['ordinary return', false],
  ['with lock events', false],
  ['with lock events', true],
] as const)(
  'a held writer does not break admission for a cold, exact saved possibility: %s (without a receipt: %s)',
  async (mode, withoutReceipt) => {
    const f = await healthContextFixture();
    const previous = AppState.currentState;
    const listeners = new Set<(phase: AppStateStatus) => void>();
    const appState = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        listeners.add(listener);
        return {
          remove: () => {
            listeners.delete(listener);
          },
        };
      });
    function phase(value: AppStateStatus) {
      AppState.currentState = value;
      for (const listener of [...listeners]) listener(value);
    }
    let unmount: (() => Promise<void>) | undefined;
    let dispose: (() => void) | undefined;
    let releaseWrite: (() => void) | undefined;
    let writer: Promise<void> | undefined;
    try {
      phase('active');
      const protection = installProtection();
      const { newStore, Screen, database, openDatabase } = await openFixture(f);
      const { send, generate } = stockSender(f, withoutReceipt);
      const store = newStore();
      dispose = store.dispose;
      await store.attachExisting('selected', 0, now);
      const live = await render(<Screen store={store} send={send} />);
      unmount = live.unmount;
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      expect(await screen.findByText(answer.observations)).toBeTruthy();
      await live.unmount();
      store.dispose();

      const cold = newStore();
      dispose = cold.dispose;
      await cold.attachExisting('selected', 0, now);
      ({ unmount } = await render(<Screen store={cold} send={send} />));
      expect(await screen.findByText(answer.observations)).toBeTruthy();
      expect(generate).toHaveBeenCalledTimes(1);
      await act(async () => {
        nativeScene().status('pending');
        phase('background');
        protection.phase();
      });
      expect(screen.getByText(answer.observations)).toBeVisible();
      expect(
        screen.getByTestId('generated-report-source-citation-0'),
      ).toBeVisible();
      expect(screen.queryByRole('button', { name: '다시 확인' })).toBeNull();

      const held = new Promise<void>(resolve => {
        releaseWrite = resolve;
      });
      let entered!: () => void;
      const started = new Promise<void>(resolve => {
        entered = resolve;
      });
      await act(async () => {
        writer = database.transaction(async tx => {
          await tx.execute(
            'UPDATE conversation_artifact_sessions SET hidden=hidden WHERE id=?',
            ['selected'],
          );
          entered();
          await held;
        });
        await started;
      });
      openDatabase.mockClear();
      await act(async () => {
        phase('active');
        nativeScene().status('ready');
      });
      expect(openDatabase).not.toHaveBeenCalled();
      // An in-flight unrelated write neither hides nor re-reads the report.
      expect(screen.getByText(answer.observations)).toBeVisible();
      expect(screen.queryByRole('button', { name: '다시 확인' })).toBeNull();
      if (mode === 'with lock events') {
        await act(async () => {
          protection.protect(false);
          protection.protect(true);
        });
      }
      await act(async () => {
        releaseWrite?.();
        await writer;
      });
      expect(await screen.findByText(answer.observations)).toBeVisible();
      expect(
        screen.getByTestId('generated-report-source-citation-0'),
      ).toBeVisible();
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      releaseWrite?.();
      await writer;
      await unmount?.();
      dispose?.();
      appState.mockRestore();
      AppState.currentState = previous;
      f.close();
    }
  },
);
