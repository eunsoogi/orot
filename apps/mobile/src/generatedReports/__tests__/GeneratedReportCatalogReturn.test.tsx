import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import type { GeneratedReportReader, GeneratedReportRow } from '../types';

jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const row: GeneratedReportRow = {
  id: 'synthetic',
  key: 'summary:synthetic',
  origin: 'summary',
  kind: 'health_summary',
  createdAt: '2030-01-01T00:00:00.000Z',
  unavailable: false,
};
const phase = AppState.currentState;
afterEach(() => {
  AppState.currentState = phase;
  jest.restoreAllMocks();
});

test('keeps the same rows on return and drops them on a database change event', async () => {
  AppState.currentState = 'active';
  const move = installReportAppState();
  const protection = jest
    .fn<Promise<boolean | null>, []>()
    .mockResolvedValue(true);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: protection,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'inactive',
    subscribe: () => () => {},
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  let currentDatabase = true;
  const reader: GeneratedReportReader = {
    catalogOwnerCurrent: () => currentDatabase,
    list: jest.fn().mockResolvedValue([row]),
    read: jest.fn(),
  };
  const successor: GeneratedReportReader = {
    ...reader,
    catalogOwnerCurrent: () => !currentDatabase,
    list: jest.fn().mockResolvedValue([]),
  };
  const open = jest
    .fn()
    .mockResolvedValueOnce(reader)
    .mockResolvedValue(successor);
  await render(
    <GeneratedReportBrowser
      destination
      open={open}
      onOpenDestination={jest.fn()}
    />,
  );
  const rowID = 'generated-report-summary:synthetic';
  const original = await screen.findByTestId(rowID);
  protection.mockResolvedValueOnce(null);
  await move('background');
  await move('active');
  expect(screen.getByTestId(rowID)).toBe(original);
  expect(original).toBeEnabled();
  expect(open).toHaveBeenCalledTimes(1);
  protection.mockResolvedValueOnce(true);
  await move('background');
  await move('active');
  await waitFor(() => expect(original).toBeEnabled());
  await move('background');
  currentDatabase = false;
  await act(() => move('active'));
  expect(screen.getByTestId(rowID)).toBe(original);
  expect(protection).not.toHaveBeenCalled();
  await act(() => notifyLocalDataCleared());
  expect(screen.queryByTestId(rowID)).toBeNull();
  await waitFor(() => expect(successor.list).toHaveBeenCalledTimes(1));
});

test('keeps a first catalog read in progress through a focus change', async () => {
  AppState.currentState = 'active';
  let resolvePrevious!: (rows: readonly GeneratedReportRow[]) => void;
  const oldPage = new Promise<readonly GeneratedReportRow[]>(resolve => {
    resolvePrevious = resolve;
  });
  const list = jest.fn().mockReturnValue(oldPage);
  const open = async () => ({ list, read: jest.fn() });
  const select = jest.fn();
  const browser = (active: boolean) => (
    <GeneratedReportBrowser
      destination
      active={active}
      open={open}
      onOpenDestination={select}
    />
  );
  const view = await render(browser(true));
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  await view.rerender(browser(false));
  await view.rerender(browser(true));
  await act(() => resolvePrevious([row]));
  expect(
    await screen.findByTestId('generated-report-summary:synthetic'),
  ).toBeVisible();
  expect(list).toHaveBeenCalledTimes(1);
});

test('a declined detail push leaves the same mounted catalog row usable', async () => {
  const select = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  const list = jest.fn(async () => [row]);
  await render(
    <GeneratedReportBrowser
      destination
      open={async () => ({ list, read: jest.fn() })}
      onOpenDestination={select}
    />,
  );
  const item = await screen.findByTestId('generated-report-' + row.key);
  await fireEvent.press(item);
  await fireEvent.press(item);
  expect(select).toHaveBeenCalledTimes(2);
  expect(select).toHaveBeenLastCalledWith(row);
  expect(list).toHaveBeenCalledTimes(1);
});
