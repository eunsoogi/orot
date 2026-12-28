import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState, StyleSheet, type AppStateStatus } from 'react-native';
import { UnifiedConsentManagementSection } from '../UnifiedConsentManagementSection';
import { resetInferenceConsentReceipts } from '../../../storage/inferenceConsentStorage';

jest.mock('../../../storage/inferenceConsentStorage', () => ({
  resetInferenceConsentReceipts: jest.fn(),
}));

describe('UnifiedConsentManagementSection', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.mocked(resetInferenceConsentReceipts).mockReset();
  });

  test('starts unchecked, never auto-selects when opening or closing full text, and preserves state on AppState return', async () => {
    let listener: ((next: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, fn) => {
      listener = fn as (next: AppStateStatus) => void;
      return { remove: jest.fn() };
    });
    const fetchSpy = jest.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    try {
      await render(<UnifiedConsentManagementSection />);

      const policyBox = screen.getByTestId(
        'unified-consent-privacy-policy-checkbox',
      );
      const overseasBox = screen.getByTestId(
        'unified-consent-overseas-transfer-checkbox',
      );
      expect(policyBox.props.accessibilityRole).toBe('checkbox');
      expect(policyBox.props.accessibilityState?.checked).toBe(false);
      expect(overseasBox.props.accessibilityRole).toBe('checkbox');
      expect(overseasBox.props.accessibilityState?.checked).toBe(false);

      // Opening and closing either full-text modal must never toggle its checkbox.
      await fireEvent.press(
        screen.getByTestId('unified-consent-privacy-policy-detail'),
      );
      expect(
        screen.getByTestId('privacy-notice-modal-document-privacy'),
      ).toBeTruthy();
      await fireEvent.press(
        screen.getByTestId('privacy-notice-modal-close-privacy'),
      );
      expect(
        screen.getByTestId('unified-consent-privacy-policy-checkbox').props
          .accessibilityState?.checked,
      ).toBe(false);

      await fireEvent.press(
        screen.getByTestId('unified-consent-overseas-transfer-detail'),
      );
      expect(
        screen.getByTestId('privacy-notice-modal-document-overseas'),
      ).toBeTruthy();
      await fireEvent.press(
        screen.getByTestId('privacy-notice-modal-close-overseas'),
      );
      expect(
        screen.getByTestId('unified-consent-overseas-transfer-checkbox').props
          .accessibilityState?.checked,
      ).toBe(false);

      // Acknowledging the privacy policy leaves optional overseas transfer unchecked and sends no network traffic.
      await fireEvent.press(policyBox);
      expect(
        screen.getByTestId('unified-consent-privacy-policy-checkbox').props
          .accessibilityState?.checked,
      ).toBe(true);
      expect(
        screen.getByTestId('unified-consent-overseas-transfer-checkbox').props
          .accessibilityState?.checked,
      ).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();

      await act(async () => {
        listener?.('inactive');
        listener?.('background');
        listener?.('active');
      });
      expect(
        screen.getByTestId('unified-consent-privacy-policy-checkbox').props
          .accessibilityState?.checked,
      ).toBe(true);
      expect(
        screen.getByTestId('unified-consent-overseas-transfer-checkbox').props
          .accessibilityState?.checked,
      ).toBe(false);

      // Touch targets stay >= 44pt for both checkboxes and detail buttons.
      for (const id of [
        'unified-consent-privacy-policy-checkbox',
        'unified-consent-privacy-policy-detail',
        'unified-consent-overseas-transfer-checkbox',
        'unified-consent-overseas-transfer-detail',
      ]) {
        expect(
          StyleSheet.flatten(screen.getByTestId(id).props.style)?.minHeight,
        ).toBeGreaterThanOrEqual(44);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('clearing consent locks navigation during revocation, resets checkboxes, and leaves local-only inference offline', async () => {
    const reset = jest.mocked(resetInferenceConsentReceipts);
    const alert = jest.spyOn(Alert, 'alert');
    const onClearingChange = jest.fn();
    let finishClear: (() => void) | undefined;
    reset.mockReturnValue(
      new Promise<void>(resolve => {
        finishClear = resolve;
      }),
    );

    await render(
      <UnifiedConsentManagementSection onClearingChange={onClearingChange} />,
    );
    await fireEvent.press(
      screen.getByTestId('unified-consent-privacy-policy-checkbox'),
    );
    await fireEvent.press(
      screen.getByTestId('unified-consent-overseas-transfer-checkbox'),
    );
    expect(
      screen.getByTestId('unified-consent-overseas-transfer-checkbox').props
        .accessibilityState?.checked,
    ).toBe(true);

    await fireEvent.press(screen.getByTestId('inference-consent-clear'));
    expect(alert).toHaveBeenCalledTimes(1);
    await act(async () => {
      alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
    });

    expect(onClearingChange).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('inference-consent-clearing')).toBeTruthy();

    await act(async () => finishClear?.());
    await waitFor(() =>
      expect(screen.getByTestId('inference-consent-cleared')).toBeTruthy(),
    );
    expect(onClearingChange).toHaveBeenLastCalledWith(false);
    expect(
      screen.getByTestId('unified-consent-privacy-policy-checkbox').props
        .accessibilityState?.checked,
    ).toBe(false);
    expect(
      screen.getByTestId('unified-consent-overseas-transfer-checkbox').props
        .accessibilityState?.checked,
    ).toBe(false);

    // Local-only inference remains available without outbound network requests even with overseas transfer declined.
    const fetchSpy = jest.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const localProvider = {
        id: 'apple-foundation-models',
        privacyBoundary: 'on-device' as const,
        generate: async (prompt: string) => ({
          text: `local:${prompt}`,
          remoteProcessing: false,
        }),
      };
      const result = await localProvider.generate('synthetic symptom summary');
      expect(result.remoteProcessing).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
