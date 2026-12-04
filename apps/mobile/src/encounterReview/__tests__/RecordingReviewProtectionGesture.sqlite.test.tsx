import { t } from '../../i18n';
import { startStockSavedRecordingAnalysis } from '../__fixtures__/startStockSavedRecordingAnalysis';
import { reviewCopy } from '../strings';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { RecordingReviewRoute } from '../../routes/RecordingReviewRoute';
import { harness, fixture } from '../__fixtures__/longReviewHarness';
import { encounterReviewService } from '../service';
// Native playback/transcript/export have their own integration suites; render the actual route and review controller here.
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../navigation/NavigationRouteScrollView', () => ({
  NavigationRouteScrollView: ({ children }: { children: ReactNode }) =>
    children,
}));
jest.mock('react-native-safe-area-context', () => {
  const ReactRuntime = require('react') as typeof import('react');
  return {
    SafeAreaInsetsContext: ReactRuntime.createContext({
      top: 0,
      left: 0,
      right: 0,
      bottom: 34,
    }),
    useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 34 }),
    SafeAreaProvider: ({ children }: { children?: ReactNode }) =>
      ReactRuntime.createElement(ReactRuntime.Fragment, null, children),
    SafeAreaView: ({ children }: { children?: ReactNode }) =>
      ReactRuntime.createElement(ReactRuntime.Fragment, null, children),
  };
});
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../recording/RecordingSelectionContext', () => ({
  useRecordingSelection: () => ({
    selection: {
      summary: {
        source: {
          id: (
            require('../__fixtures__/longReviewHarness') as typeof import('../__fixtures__/longReviewHarness')
          ).recordingId,
        },
        durationMs: 3000,
      },
      autoPlay: false,
    },
  }),
}));
jest.mock('../../recording/useAutomaticRecordingTranscription', () => ({
  useAutomaticRecordingTranscription: () => ({}),
}));
jest.mock('../../recording/recordingService', () => ({ recordingService: {} }));
jest.mock('../../transcription/transcriptEvidenceService', () => ({
  transcriptEvidenceService: {},
}));
jest.mock('../../recording/RecordingPlaybackControls', () => () => null);
jest.mock('../../recording/RecordingExportPanel', () => () => null);
jest.mock('../../transcription/TranscriptEvidencePanel', () => () => null);
jest.mock('../../agent/execution/useInferenceConsent', () => ({
  useInferenceConsent: () => ({
    consent: { authorize: jest.fn(async () => 'authorized') },
    disclosureSheet: null,
  }),
}));

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each(['current', 'retired'] as const)(
  'stock saved recording admits the first Save gesture only for its current Apple protection receipt: %s',
  async protection => {
    const f = await harness(9, 'local');
    const decide = jest.spyOn(encounterReviewService, 'decide');
    const view = await render(<RecordingReviewRoute />);
    try {
      await startStockSavedRecordingAnalysis();
      const candidateId = 'encounter-text-candidate-0';
      const approved = 'Synthetic revised follow-up plan';
      await fireEvent.changeText(
        await screen.findByTestId(candidateId),
        approved,
      );
      expect(screen.getByTestId(candidateId)).toHaveProp('value', approved);
      const save = screen.getByTestId('encounter-save');
      expect(save).toBeEnabled();
      expect(await fixture.rows()).toEqual([]);

      // Change only the native generation. The displayed candidate is still
      // present because no JavaScript retirement event has been delivered.
      if (protection === 'retired')
        f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
      expect(screen.getByTestId(candidateId)).toHaveProp('value', approved);
      await fireEvent.press(save);

      const expected =
        protection === 'retired'
          ? t('encounterReview.approvalExpired')
          : reviewCopy.saved;
      expect(await screen.findByText(expected)).toBeVisible();
      if (protection === 'retired')
        expect(screen.getByTestId(candidateId)).toHaveProp('value', approved);
      else expect(screen.queryByTestId(candidateId)).toBeNull();
      expect(screen.queryByTestId('encounter-save')).toBeNull();
      if (protection === 'retired') {
        expect(decide).not.toHaveBeenCalled();
        expect(screen.queryByText(reviewCopy.saved)).toBeNull();
        expect(await fixture.rows()).toEqual([]);
      } else {
        expect(decide).toHaveBeenCalledTimes(1);
        expect(await fixture.rows()).toMatchObject([
          { value: { kind: 'text', text: approved } },
        ]);
      }
      expect(f.calls()).toBe(2);
    } finally {
      await view.unmount();
      f.controller.dispose();
    }
  },
);

test('delivered Apple protection loss withdraws Save even after availability returns', async () => {
  const f = await harness(9, 'local');
  const decide = jest.spyOn(encounterReviewService, 'decide');
  const view = await render(<RecordingReviewRoute />);
  try {
    await startStockSavedRecordingAnalysis();
    const candidateId = 'encounter-text-candidate-0';
    expect(await screen.findByTestId(candidateId)).toBeVisible();
    expect(screen.getByTestId('encounter-save')).toBeEnabled();
    expect(f.listeners.size).toBeGreaterThan(0);

    // Deliver the loss before a gesture, as UIKit can do before Save is hittable again.
    await act(async () => {
      f.setProtectionGeneration(null);
      for (const listener of f.listeners)
        listener({ kind: 'protectedData', available: false });
    });
    expect(
      await screen.findByText(t('encounterReview.approvalExpired')),
    ).toBeVisible();
    expect(screen.getByTestId(candidateId)).toBeVisible();
    expect(screen.queryByTestId('encounter-save')).toBeNull();

    // Restoring native availability must not restore the retired review receipt.
    await act(async () => {
      f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
      for (const listener of f.listeners)
        listener({ kind: 'protectedData', available: true });
    });
    expect(
      screen.getByText(t('encounterReview.approvalExpired')),
    ).toBeVisible();
    expect(screen.getByTestId(candidateId)).toBeVisible();
    expect(screen.queryByTestId('encounter-save')).toBeNull();
    expect(decide).not.toHaveBeenCalled();
    expect(await fixture.rows()).toEqual([]);
    expect(f.calls()).toBe(2);
  } finally {
    await view.unmount();
    f.controller.dispose();
  }
});
