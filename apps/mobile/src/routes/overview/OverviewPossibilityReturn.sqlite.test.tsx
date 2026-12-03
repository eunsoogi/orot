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

jest.mock('../../ragConversation/conversationExecutionNative');
const nativeScene = registerOverviewNativeSceneFixture();

test.each(['ordinary return', 'protection lost'] as const)(
  'a held writer does not break admission for a cold, exact saved possibility: %s',
  async mode => {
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
      const { send, generate } = stockSender(f);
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
      expect(screen.queryByText(answer.observations)).toBeNull();
      expect(
        screen.queryByTestId('generated-report-source-citation-0'),
      ).toBeNull();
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
      expect(openDatabase).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(answer.observations)).toBeNull();
      expect(screen.queryByRole('button', { name: '다시 확인' })).toBeNull();
      if (mode === 'protection lost') {
        // The pending foreground wait is not protection authority. Even lock
        // followed by unlock cannot revive this exact cancelled reader.
        await act(async () => {
          protection.protect(false);
          protection.protect(true);
        });
      }
      await act(async () => {
        releaseWrite?.();
        await writer;
      });
      if (mode === 'ordinary return')
        expect(await screen.findByText(answer.observations)).toBeTruthy();
      else {
        expect(screen.queryByText(answer.observations)).toBeNull();
        expect(
          screen.queryByTestId('generated-report-source-citation-0'),
        ).toBeNull();
        expect(
          screen.getByText('저장한 질병 가능성 보고서를 불러오지 못했어요.'),
        ).toBeVisible();
        expect(screen.queryByRole('button', { name: '다시 확인' })).toBeNull();
      }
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
