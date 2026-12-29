import type { SqlDatabase } from '@orot/storage';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { createGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';

/** The app in front with the device unlocked, and an alert that a test can
 * answer. A test that uses this imports `test-support/mocks/conversationExecution`
 * first. */
export function unlockRecords() {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => false,
    end: () => {},
    isActive: async () => false,
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  return {
    alert,
    restore: () => {
      alert.mockRestore();
      AppState.currentState = phase;
    },
  };
}

/** Records over a saved database, with the device unlocked. `confirm` takes the
 * key of a row, starts its delete action and accepts it. */
export async function withRecordsScreen(
  saved: SqlDatabase,
  run: (
    ui: Awaited<ReturnType<typeof render>>,
    confirm: (key: string) => Promise<void>,
  ) => Promise<void>,
) {
  const database = guardedNativeDatabase(saved);
  const { alert, restore } = unlockRecords();
  const reader = createGeneratedReportReader(
    database,
    undefined,
    owner => owner === database,
  );
  const ui = await render(
    <GeneratedReportBrowser
      destination
      ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
      open={async () => reader}
    />,
  );
  try {
    await run(ui, async key => {
      const row = await ui.findByTestId(`generated-report-${key}`);
      await fireEvent(row, 'accessibilityAction', {
        nativeEvent: { actionName: 'remove-catalog-material' },
      });
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      expect(alert.mock.calls[0]?.slice(0, 2)).toEqual([
        copy.catalogRemove,
        copy.catalogRemoveConfirmation,
      ]);
      await act(async () => {
        alert.mock.calls[0]?.[2]
          ?.find(button => button.style === 'destructive')
          ?.onPress?.();
      });
    });
  } finally {
    await ui.unmount();
    restore();
  }
}
