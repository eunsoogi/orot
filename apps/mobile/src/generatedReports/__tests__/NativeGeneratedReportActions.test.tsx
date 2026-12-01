import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import type { GeneratedReportRow } from '../types';

test('native catalog action retains confirmation and rejects a retired owner', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const row: GeneratedReportRow = {
    id: 'synthetic',
    key: 'conversation:synthetic',
    kind: 'possibilities',
    origin: 'conversation',
    unavailable: false,
    createdAt: '2035-01-01T00:00:00Z',
  };
  const commit = jest.fn(async () => true);
  const prepare = jest.fn(async () => commit);
  const open = async () => ({
    list: async () => [row],
    read: async () => null,
    prepareCatalogRemoval: prepare,
  });
  const current = jest.fn(() => true);
  const owner = { isCurrent: current, subscribe: () => () => {} };
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await render(
      <GeneratedReportBrowser
        destination
        ownership={owner}
        open={open}
        onOpenDestination={jest.fn()}
      />,
    );
    const surface = await screen.findByTestId(
      `generated-report-swipe-${row.key}`,
    );
    expect(surface.props.materialActions[0].label).toBe('이 목록에서 삭제');
    await fireEvent(surface, 'materialSwipeReveal', {
      nativeEvent: { revealed: true },
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    await fireEvent(surface, 'materialSwipeAction', {
      nativeEvent: { index: 0, actionID: `generated-report-remove-${row.key}` },
    });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
    current.mockReturnValue(false);
    await act(async () => {
      alert.mock.calls[0]?.[2]
        ?.find(button => button.style === 'destructive')
        ?.onPress?.();
      await Promise.resolve();
    });
    expect(commit).not.toHaveBeenCalled();
  } finally {
    AppState.currentState = previous;
    jest.restoreAllMocks();
  }
});
