import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
const mockPosition = {
  preserve: jest.fn(),
  restore: jest.fn(),
  capture: jest.fn(() => (current: () => boolean) => {
    if (current()) mockPosition.restore();
  }),
};
const mockProtected = {
  bridgeAvailable: true,
  protectedDataAvailable: jest.fn(async () => true),
  subscribe: jest.fn(),
};
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => mockProtected,
}));
jest.mock('../../navigation/NavigationRouteScrollView', () => ({
  useNavigationRouteScrollPosition: () => mockPosition,
}));
const memory = {
  id: 'synthetic',
  text: 'Synthetic row',
  kind: 'preference' as const,
  createdAt: 1000,
  provenance: { sourceIds: [], reviewState: 'user_confirmed' as const },
};
test('preserves before push and restores the same retained list on Back', async () => {
  AppState.currentState = 'active';
  jest.mocked(AppState.addEventListener).mockReturnValue({ remove: jest.fn() });
  let complete!: (rows: (typeof memory)[]) => void;
  const load = jest
    .fn()
    .mockResolvedValueOnce([memory])
    .mockImplementationOnce(
      () =>
        new Promise(done => {
          complete = done;
        }),
    );
  const open = jest.fn(() =>
    expect(mockPosition.capture).toHaveBeenCalledWith(true),
  );
  const view = await render(
    <SavedMemoryBrowser load={load} onOpenMemory={open} />,
  );
  await fireEvent.press(screen.getByText(memory.text));
  expect(open).toHaveBeenCalledWith(memory.id);
  await view.rerender(
    <SavedMemoryBrowser load={load} onOpenMemory={open} active={false} />,
  );
  mockPosition.restore.mockClear();
  await view.rerender(
    <SavedMemoryBrowser load={load} onOpenMemory={open} active />,
  );
  // Back shows the same retained list at once; it does not reread it.
  expect(screen.getByText(memory.text)).toBeTruthy();
  expect(mockPosition.restore).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
  expect(complete).toBeUndefined();
});
