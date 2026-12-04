import { createManualHistoryRepository } from '@orot/storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, Share } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { SqlCipherRagEmbeddingStorage } from '../../storage/ragEmbeddingStorage';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { unifySavedMemories } from '../unifiedSavedMemories';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
}));
jest.mock('../../storage/ragEmbeddingStorage', () => ({
  SqlCipherRagEmbeddingStorage: {
    forCallerTransaction: jest
      .fn()
      .mockResolvedValue({ deleteEvidence: jest.fn() }),
  },
}));

test.each([
  'cancel',
  'delete',
  'superseded',
  'locked-delete',
  'foreground ABA',
  'accessibility',
  'accessibility already locked',
  'accessibility cancel',
] as const)(
  'native Memory callback retains protected confirmation: %s',
  async action => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const f = await healthContextFixture();
    const appListeners = new Set<
      Parameters<typeof AppState.addEventListener>[1]
    >();
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        appListeners.add(listener);
        return {
          remove: () => {
            appListeners.delete(listener);
          },
        };
      });
    jest.clearAllMocks();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const share = jest.spyOn(Share, 'share');
    const listeners = new Set<
      Parameters<
        NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
      >[0]
    >();
    let protectedDataAvailable = true;
    jest.mocked(conversationExecutionNative).mockReturnValue({
      currentPhase: () => 'active',
      bridgeAvailable: true,
      end() {},
      begin: async () => false,
      isActive: async () => false,
      protectedDataAvailable: async () => protectedDataAvailable,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    });
    try {
      const repository = createManualHistoryRepository(f.database);
      jest
        .mocked(openLocalStorage)
        .mockResolvedValue({ manualHistory: repository } as Awaited<
          ReturnType<typeof openLocalStorage>
        >);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
      const original = await repository.create({
        kind: 'note',
        title: 'Synthetic memory',
        details: 'An exact synthetic note.\nSecond line.',
        effectiveDate: { status: 'unknown' },
      });
      const load = async () => unifySavedMemories([], await repository.list());
      const route = { isCurrent: () => true, subscribe: () => () => {} };
      await render(
        <SavedMemoryBrowser
          load={load}
          ownership={route}
          onOpenMemory={jest.fn()}
        />,
      );
      const id = 'manual-history:' + original.id;
      await screen.findByTestId('saved-memory-entry-' + id);
      expect(screen.getByTestId('saved-memory-swipe-' + id)).toBeVisible();
      const viewport = screen.getByTestId('saved-memory-swipe-' + id);
      expect(viewport.props.materialActions).toHaveLength(1);
      expect(viewport.props.materialActions[0].label).toBe('기억 삭제');
      expect(viewport.props.materialActions[0].caption).toBe('삭제');
      expect(share).not.toHaveBeenCalled();
      expect(alert).not.toHaveBeenCalled();
      expect(await repository.list()).toEqual([original]);
      await fireEvent(viewport, 'materialSwipeReveal', {
        nativeEvent: { revealed: true },
      });
      await fireEvent(viewport, 'materialSwipeReveal', {
        nativeEvent: { revealed: false },
      });
      expect(alert).not.toHaveBeenCalled();
      if (action.startsWith('accessibility')) {
        // A custom action on the row reaches confirmation with the lane closed.
        const row = screen.getByTestId('saved-memory-entry-' + id);
        expect(row.props.accessibilityActions).toEqual([
          { name: 'delete', label: '기억 삭제' },
        ]);
        await fireEvent(row, 'accessibilityAction', {
          nativeEvent: { actionName: 'unrelated' },
        });
        expect(alert).not.toHaveBeenCalled();
        protectedDataAvailable = action !== 'accessibility already locked';
        await fireEvent(row, 'accessibilityAction', {
          nativeEvent: { actionName: 'delete' },
        });
        if (!protectedDataAvailable) {
          expect(alert).not.toHaveBeenCalled();
          expect(await repository.list()).toEqual([original]);
          return;
        }
        expect(
          screen.getByTestId('saved-memory-entry-' + id).props
            .accessibilityActions,
        ).toBeUndefined();
      } else {
        await fireEvent(viewport, 'materialSwipeAction', {
          nativeEvent: { index: 0, actionID: 'saved-memory-delete-' + id },
        });
      }
      expect(alert).toHaveBeenCalledTimes(1);
      expect(await repository.list()).toEqual([original]);
      const buttons = alert.mock.calls.at(-1)?.[2];
      if (action === 'cancel' || action === 'accessibility cancel') {
        await act(() =>
          buttons?.find(button => button.style === 'cancel')?.onPress?.(),
        );
        expect(await repository.list()).toEqual([original]);
        expect(
          screen.getByTestId('saved-memory-entry-' + id).props
            .accessibilityActions,
        ).toEqual([{ name: 'delete', label: '기억 삭제' }]);
        return;
      }
      if (action === 'locked-delete' || action === 'foreground ABA') {
        if (action === 'locked-delete') {
          await act(() => {
            listeners.forEach(listener =>
              listener({ kind: 'protectedData', available: false }),
            );
          });
        } else {
          for (const phase of ['background', 'active'] as const)
            await act(async () => {
              AppState.currentState = phase;
              for (const listener of [...appListeners]) listener(phase);
            });
          expect(
            await screen.findByTestId('saved-memory-entry-' + id),
          ).toBeVisible();
        }
        await act(async () => {
          await buttons
            ?.find(button => button.style === 'destructive')
            ?.onPress?.();
        });
        if (action === 'foreground ABA') {
          // An ordinary app switch keeps the user's pending confirmation;
          // the explicit destructive press still deletes the same row.
          expect(await repository.list()).toEqual([]);
          return;
        }
        expect(await repository.list()).toEqual([original]);
        expect(
          SqlCipherRagEmbeddingStorage.forCallerTransaction,
        ).not.toHaveBeenCalled();
        return;
      }
      const corrected =
        action === 'superseded'
          ? await repository.correct(original.id, {
              kind: 'note',
              title: 'Synthetic correction',
              details: 'Replacement must survive a stale action.',
              effectiveDate: { status: 'unknown' },
            })
          : undefined;
      const confirm = buttons?.find(
        button => button.style === 'destructive',
      )?.onPress;
      await act(async () => {
        const first = confirm?.();
        confirm?.();
        await first;
      });
      expect(await repository.list()).toEqual(corrected ? [corrected] : []);
      if (corrected) {
        expect(screen.getByRole('alert')).toBeVisible();
        expect(
          SqlCipherRagEmbeddingStorage.forCallerTransaction,
        ).not.toHaveBeenCalled();
      } else {
        expect(screen.queryByTestId('saved-memory-entry-' + id)).toBeNull();
        expect(
          SqlCipherRagEmbeddingStorage.forCallerTransaction,
        ).toHaveBeenCalledTimes(1);
      }
    } finally {
      AppState.currentState = previous;
      jest.restoreAllMocks();
      jest.clearAllMocks();
      f.close();
    }
  },
);
