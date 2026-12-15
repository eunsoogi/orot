import '../testSupport/activeMemorySettings';
import { AppState, type AppStateStatus } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { SettingsAutomaticMemorySection } from '../SettingsAutomaticMemorySection';
import { readOrdinaryConversationMemorySettings } from '../../storage/ordinaryConversationMemoryDeviceOwner';

const mockEnable = jest.fn(async () => true);
let mockMutation: () => void;
let mockLoss: () => void;
let mockUnlock: () => void;
jest.mock('../../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: () => ({
    subscribeToLoss(loss: () => void, unlock: () => void) {
      mockLoss = loss;
      mockUnlock = unlock;
      return () => {};
    },
  }),
}));
jest.mock('../../storage/ordinaryConversationMemoryDeviceOwner', () => {
  const port = {
    subscribe(listener: () => void) {
      mockMutation = listener;
      return () => {};
    },
    openOwner: jest.fn(async () => ({ enable: mockEnable })),
    readSettings: jest.fn(async () => 'off'),
  };
  return {
    subscribeOrdinaryMemorySettings: port.subscribe,
    openOrdinaryConversationMemoryOwner: port.openOwner,
    readOrdinaryConversationMemorySettings: port.readSettings,
    authoredRoutineMemoryDeviceOwner: port,
    authoredNoteMemoryDeviceOwner: port,
    visitQuestionsLinkMemoryDeviceOwner: port,
  };
});

test.each([
  ['settings-automatic-memory-toggle', false, false, undefined],
  ['settings-routine-memory-toggle', true, false, undefined],
  ['settings-authored-note-memory-toggle', false, true, undefined],
  [
    'settings-visit-questions-link-memory-toggle',
    false,
    false,
    'visit-questions-link',
  ],
] as const)(
  '%s retains the settled value but retires old callbacks',
  async (memoryToggle, routine, general, scope) => {
    const read = jest
      .mocked(readOrdinaryConversationMemorySettings)
      .mockClear();
    const enable = mockEnable.mockClear();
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
    let notify: (phase: AppStateStatus) => void = () => {};
    const phaseListener = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, handler) => {
        notify = phase => handler(phase);
        return { remove: jest.fn() };
      });
    const view = await render(
      <SettingsAutomaticMemorySection
        ownership={ownership}
        routine={routine}
        general={general}
        scope={scope}
      />,
    );
    try {
      await waitFor(() =>
        expect(screen.getByTestId(memoryToggle)).toHaveProp('value', false),
      );
      const settled = screen.getByTestId(memoryToggle);
      const stale = settled.props.onChange;
      expect(read).toHaveBeenCalledTimes(1);
      await act(() => focus(false));
      await act(() => stale({ nativeEvent: { value: true } }));
      await act(() => focus(true));
      await act(() => stale({ nativeEvent: { value: true } }));
      expect(screen.getByTestId(memoryToggle)).toBe(settled);
      expect(settled).toHaveProp('value', false);
      expect(settled).toBeEnabled();
      expect(read).toHaveBeenCalledTimes(1);
      expect(enable).not.toHaveBeenCalled();
      const beforeBackground = settled.props.onChange;
      for (const phase of ['inactive', 'background', 'active'] as const) {
        await act(() => {
          AppState.currentState = phase;
          notify(phase);
        });
        await act(() => beforeBackground({ nativeEvent: { value: true } }));
        expect(screen.getByTestId(memoryToggle)).toBe(settled);
        expect(settled).toBeEnabled();
        expect(read).toHaveBeenCalledTimes(1);
        expect(enable).not.toHaveBeenCalled();
      }
      read.mockResolvedValueOnce('on');
      await fireEvent(settled, 'valueChange', true);
      expect(enable).toHaveBeenCalledTimes(1);
      expect(settled).toHaveProp('value', true);
      expect(read).toHaveBeenCalledTimes(2);

      await act(() => focus(false));
      await act(() => mockMutation());
      expect(read).toHaveBeenCalledTimes(2);
      await act(() => focus(true));
      expect(read).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId(memoryToggle)).toHaveProp('value', false);
      const toggle = screen.getByTestId(memoryToggle);
      const oldToggle = toggle.props.onChange;
      await act(() => mockLoss());
      expect(screen.getByTestId(memoryToggle)).toBe(toggle);
      expect(toggle).toBeEnabled();
      await fireEvent(toggle, 'valueChange', true);
      expect(enable).toHaveBeenCalledTimes(1);
      await act(() => focus(false));
      await act(() => focus(true));
      expect(read).toHaveBeenCalledTimes(3);
      await act(() => mockUnlock());
      await act(() => oldToggle({ nativeEvent: { value: true } }));
      expect(enable).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId(memoryToggle)).toBe(toggle);
      expect(read).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId(memoryToggle)).toBeEnabled();
    } finally {
      phaseListener.mockRestore();
      await view.unmount();
    }
  },
);
