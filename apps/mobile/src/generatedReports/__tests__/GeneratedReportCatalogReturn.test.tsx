import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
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

test('keeps the report rows during reproof and drops them when the database changes', async () => {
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
  expect(original).toBeDisabled();
  expect(open).toHaveBeenCalledTimes(1);
  protection.mockResolvedValueOnce(true);
  await move('background');
  await move('active');
  await waitFor(() => expect(original).toBeEnabled());
  await move('background');
  currentDatabase = false;
  await act(() => move('active'));
  expect(screen.queryByTestId(rowID)).toBeNull();
  await waitFor(() => expect(successor.list).toHaveBeenCalledTimes(1));
});

test('restarts a first catalog read interrupted by a focus change', async () => {
  AppState.currentState = 'active';
  let resolvePrevious!: (rows: readonly GeneratedReportRow[]) => void;
  const oldPage = new Promise<readonly GeneratedReportRow[]>(resolve => {
    resolvePrevious = resolve;
  });
  const later = { ...row, key: 'summary:successor' };
  const list = jest
    .fn()
    .mockReturnValueOnce(oldPage)
    .mockResolvedValue([later]);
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
  expect(
    await screen.findByTestId('generated-report-summary:successor'),
  ).toBeVisible();
  await act(() => resolvePrevious([row]));
  expect(screen.queryByTestId('generated-report-summary:synthetic')).toBeNull();
  expect(list).toHaveBeenCalledTimes(2);
});
