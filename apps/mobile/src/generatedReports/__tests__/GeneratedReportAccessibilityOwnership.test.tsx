import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import type { GeneratedReportRow } from '../types';

test('a replaced saved catalog gives accessibility actions to the current visible row only', async () => {
  const active = AppState.currentState;
  AppState.currentState = 'active';
  const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const original: GeneratedReportRow = {
    key: 'visit:appointment',
    id: 'appointment',
    origin: 'visit',
    kind: 'visit_questions',
    createdAt: '2035-01-01T00:00:00Z',
    unavailable: false,
    removalVersion: 'synthetic-original',
  };
  const replacement: GeneratedReportRow = {
    ...original,
    removalVersion: 'synthetic-replacement',
  };
  let firstOwnerCurrent = true;
  const first = {
    isCurrent: () => firstOwnerCurrent,
    subscribe: () => () => {},
  };
  const second = { isCurrent: () => true, subscribe: () => () => {} };
  const list = jest
    .fn(async () => [replacement])
    .mockResolvedValueOnce([original]);
  const commit = jest.fn(async () => true);
  const prepare = jest.fn(async (_row: GeneratedReportRow) => commit);
  const open = async () => ({
    list,
    read: async () => null,
    prepareCatalogRemoval: prepare,
  });
  const openDetail = jest.fn();
  const browser = (ownership: typeof first) => (
    <GeneratedReportBrowser
      destination
      ownership={ownership}
      open={open}
      onOpenDestination={openDetail}
    />
  );
  const action = { nativeEvent: { actionName: 'remove-catalog-material' } };
  const rowID = `generated-report-${original.key}`;

  try {
    const view = await render(browser(first));
    const earlier = await screen.findByTestId(rowID);
    // Keep the callback that native accessibility could deliver after the catalog is replaced.
    const earlierAction = earlier.props.onAccessibilityAction;
    expect(earlierAction).toEqual(expect.any(Function));

    firstOwnerCurrent = false;
    await view.rerender(browser(second));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    const current = await screen.findByTestId(rowID);
    expect(current.props.onAccessibilityAction).not.toBe(earlierAction);

    await act(async () => {
      earlierAction(action);
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(dialog).not.toHaveBeenCalled();
    expect(openDetail).not.toHaveBeenCalled();

    await fireEvent(current, 'accessibilityAction', action);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls[0]?.[0]).toEqual(replacement);
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
    await act(() =>
      dialog.mock.calls[0]?.[2]
        ?.find(button => button.style === 'cancel')
        ?.onPress?.(),
    );
    await fireEvent.press(current);
    expect(openDetail).toHaveBeenCalledTimes(1);
    expect(openDetail).toHaveBeenCalledWith(replacement);
  } finally {
    dialog.mockRestore();
    AppState.currentState = active;
  }
});
