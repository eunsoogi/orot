import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, Text } from 'react-native';
import type { ManualHistoryScreenRecord } from '../../manualHistory/types';
import { openLocalManualHistoryRepository } from '../../manualHistory/localRepository';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { unifySavedMemories } from '../unifiedSavedMemories';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../manualHistory/localRepository', () => ({
  openLocalManualHistoryRepository: jest.fn(),
}));

const original: ManualHistoryScreenRecord = {
  id: 'synthetic-note',
  kind: 'note',
  title: 'Synthetic draft original',
  details: 'Original details',
  effectiveDate: { status: 'unknown' },
  recordedAt: '2026-01-01T00:00:00Z',
  provenance: { origin: 'user_reported' },
  reviewState: { status: 'unreviewed' },
};

test('canceling route departure preserves the editor until the draft is discarded', async () => {
  AppState.currentState = 'active';
  const appState = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const repository = {
    list: jest.fn(),
    create: jest.fn(),
    history: jest.fn().mockResolvedValue([original]),
    correct: jest.fn(),
    delete: jest.fn(),
  };
  jest.mocked(openLocalManualHistoryRepository).mockResolvedValue(repository);
  const load = jest.fn().mockResolvedValue(unifySavedMemories([], [original]));
  const controller = createNavigationController<'home' | 'saved-memory-detail'>(
    'home',
  );
  controller.push('saved-memory-detail');
  const input = 'manual-history-title-input';
  try {
    await render(
      <NavigationRouteAdapter controller={controller}>
        {({ route, ownership }) =>
          route.name === 'saved-memory-detail' ? (
            <SavedMemoryDetail
              active={controller.getSnapshot().currentRoute.key === route.key}
              load={load}
              memoryId={'manual-history:' + original.id}
              ownership={ownership}
            />
          ) : (
            <Text>Memory list</Text>
          )
        }
      </NavigationRouteAdapter>,
    );
    await fireEvent.press(await screen.findByTestId('manual-history-correct'));
    await fireEvent.changeText(screen.getByTestId(input), 'Z');
    expect(screen.getByDisplayValue('Z')).toBeTruthy();

    let pending!: Promise<boolean>;
    await act(async () => {
      pending = controller.requestBack();
    });
    expect(alert).toHaveBeenLastCalledWith(
      '저장하지 않은 내용이 있어요',
      expect.any(String),
      expect.any(Array),
      expect.any(Object),
    );
    const cancel = alert.mock.lastCall?.[2]?.find(
      button => button.text === '계속 편집',
    );
    expect(cancel?.onPress).toBeDefined();
    await act(async () => {
      cancel?.onPress?.();
      expect(await pending).toBe(false);
    });
    expect(screen.getByDisplayValue('Z')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending = controller.requestBack();
    });
    const discard = alert.mock.lastCall?.[2]?.find(
      button => button.text === '내용 버리고 나가기',
    );
    expect(alert).toHaveBeenCalledTimes(2);
    expect(discard?.onPress).toBeDefined();
    await act(async () => {
      discard?.onPress?.();
      expect(await pending).toBe(true);
    });
    expect(controller.getSnapshot().currentRoute.name).toBe('home');
    expect(screen.queryByTestId(input)).toBeNull();

    await act(async () => {
      controller.push('saved-memory-detail');
    });
    expect(await screen.findByText(original.title)).toBeTruthy();
    await fireEvent.press(await screen.findByTestId('manual-history-correct'));
    expect(screen.getByTestId(input)).toHaveDisplayValue(original.title);
    expect(repository.correct).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
    appState.mockRestore();
  }
});
