import { act, render, screen, waitFor } from '@testing-library/react-native';
import { SettingsAutomaticMemorySection } from '../SettingsAutomaticMemorySection';
import { readOrdinaryConversationMemorySettings } from '../../storage/ordinaryConversationMemoryDeviceOwner';

const mockEnable = jest.fn();
jest.mock('../../storage/ordinaryConversationMemoryDeviceOwner', () => ({
  openOrdinaryConversationMemoryOwner: jest.fn(async () => ({
    enable: mockEnable,
  })),
  readOrdinaryConversationMemorySettings: jest.fn(async () => 'off'),
}));
const memoryToggle = 'settings-automatic-memory-toggle';
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(ready => {
    resolve = ready;
  });
  return { promise, resolve };
}

test('keeps the same off switch mounted while Back readmission checks the device preference', async () => {
  const pending = deferred();
  const read = jest.mocked(readOrdinaryConversationMemorySettings);
  const enable = mockEnable;
  let active = true;
  const listeners = new Set<() => void>();
  const ownership = {
    isCurrent: () => active,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const focus = (value: boolean) => {
    active = value;
    listeners.forEach(listener => listener());
  };
  const view = await render(
    <SettingsAutomaticMemorySection ownership={ownership} />,
  );
  try {
    await waitFor(() =>
      expect(screen.getByTestId(memoryToggle)).toHaveProp('value', false),
    );
    const settled = screen.getByTestId(memoryToggle);
    read.mockImplementation(async () => {
      await pending.promise;
      return 'off' as const;
    });
    await act(() => focus(false));
    await act(() => focus(true));
    expect(screen.getByTestId(memoryToggle)).toBe(settled);
    expect(settled).toHaveProp('value', false);
    expect(settled).toBeDisabled();
    expect(enable).not.toHaveBeenCalled();
    await act(() => pending.resolve());
    await waitFor(() => expect(settled).toBeEnabled());
  } finally {
    pending.resolve();
    await view.unmount();
  }
});
