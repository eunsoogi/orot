import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import type { ManualHistoryScreenRecord } from '../../manualHistory/types';
import { openLocalManualHistoryRepository } from '../../manualHistory/localRepository';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import {
  type AgentSavedMemory,
  unifySavedMemories,
} from '../unifiedSavedMemories';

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
const retained: ManualHistoryScreenRecord = {
  ...original,
  id: 'synthetic-retained',
  title: 'Synthetic retained original',
  effectiveDate: { status: 'known', date: '2025-12-31' },
};
const preference: AgentSavedMemory = {
  id: 'synthetic-preference',
  kind: 'preference',
  text: 'Synthetic independent preference',
  createdAt: Date.parse('2026-01-02T00:00:00Z'),
  provenance: { sourceIds: [], reviewState: 'user_confirmed' },
};
const projection: AgentSavedMemory = {
  id: 'synthetic-retained-projection',
  kind: 'task_context',
  text: 'Synthetic retained original projection',
  createdAt: Date.parse(retained.recordedAt),
  memoryKey: 'manual-history-memory:' + retained.id,
  provenance: {
    sourceIds: [retained.id],
    sourceReferences: [{ kind: 'manual_history', id: retained.id }],
    reviewState: 'user_stated',
  },
};

function readFixtureRows() {
  // Rebuild each protected read from both stored agent rows and both originals.
  return Promise.resolve(
    unifySavedMemories([projection, preference], [original, retained]),
  );
}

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
  const loadDetail = jest.fn(readFixtureRows);
  const loadBrowser = jest.fn(readFixtureRows);
  const controller = createNavigationController<'home' | 'saved-memory-detail'>(
    'home',
  );
  const originalId = 'manual-history:' + original.id;
  const originalRow = 'saved-memory-entry-' + originalId;
  const retainedRow = 'saved-memory-entry-manual-history:' + retained.id;
  const preferenceRow = 'saved-memory-entry-' + preference.id;
  const projectionRow = 'saved-memory-entry-' + projection.id;
  const input = 'manual-history-title-input';
  try {
    await render(
      <NavigationRouteAdapter controller={controller}>
        {({ route, ownership }) =>
          route.name === 'saved-memory-detail' ? (
            <SavedMemoryDetail
              active={controller.getSnapshot().currentRoute.key === route.key}
              load={loadDetail}
              memoryId={originalId}
              ownership={ownership}
            />
          ) : (
            <SavedMemoryBrowser
              active={controller.getSnapshot().currentRoute.key === route.key}
              load={loadBrowser}
              ownership={ownership}
              onOpenMemory={id => {
                if (id === originalId) controller.push('saved-memory-detail');
              }}
            />
          )
        }
      </NavigationRouteAdapter>,
    );
    expect(await screen.findByTestId(preferenceRow)).toBeTruthy();
    expect(screen.getByTestId(retainedRow)).toBeTruthy();
    expect(screen.queryByTestId(projectionRow)).toBeNull();
    await fireEvent.press(screen.getByTestId(originalRow));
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
    expect(loadDetail).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId(preferenceRow)).toBeNull();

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
    expect(await screen.findByTestId(preferenceRow)).toBeTruthy();
    expect(screen.getByTestId(retainedRow)).toBeTruthy();
    expect(screen.queryByTestId(projectionRow)).toBeNull();
    expect(loadBrowser).toHaveBeenCalledTimes(2);

    await fireEvent.press(screen.getByTestId(originalRow));
    expect(await screen.findByText(original.title)).toBeTruthy();
    await fireEvent.press(await screen.findByTestId('manual-history-correct'));
    expect(screen.getByTestId(input)).toHaveDisplayValue(original.title);
    expect(repository.correct).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
    appState.mockRestore();
  }
});
