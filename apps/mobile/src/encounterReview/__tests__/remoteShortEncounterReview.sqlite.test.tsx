import { fireEvent, render, screen } from '@testing-library/react-native';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import {
  fixture,
  harness,
  recordingId,
} from '../__fixtures__/longReviewHarness';
import { EncounterReviewPanel } from '../EncounterReviewPanel';
import { reviewCopy } from '../strings';
import { useInferenceConsent } from '../../agent/execution/useInferenceConsent';

jest.mock('../../agent/execution/useInferenceConsent', () => ({
  isSettingsOnlyExecutionConsent: jest.fn(),
  useInferenceConsent: jest.fn(),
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

// Eight current segments still fit one request. The same selected model gets
// the whole transcript, including its final segment, and Save stays explicit.
test.each(['pcc', 'anthropic', 'gemini'] as const)(
  'eight-segment %s review sends the final segment once and waits for Save',
  async lane => {
    const { choice, calls, ordinaryGenerate, final } = await harness(8, lane);
    const authorize = jest.fn(async (request: OutboundProcessingRequest) => {
      expect(request.providerId).toBe(choice.providerId);
      expect(request.modelId).toBe(choice.modelId);
      expect(request.allowedScope.sourceIds).toEqual([recordingId]);
      return 'authorized' as const;
    });
    jest.mocked(useInferenceConsent).mockReturnValue({
      consent: { authorize },
      disclosureSheet: null,
    });
    const ui = await render(
      <EncounterReviewPanel
        sourceId={recordingId}
        disabled={false}
        onInteractionChange={() => undefined}
      />,
    );
    try {
      await fireEvent.press(screen.getByTestId('encounter-start'));
      expect(await screen.findByTestId('encounter-save')).toBeTruthy();
      expect(screen.queryByText(reviewCopy['transcript-too-long'])).toBeNull();
      expect(await fixture.rows()).toHaveLength(0);
      expect(ordinaryGenerate).toHaveBeenCalledTimes(1);
      expect(
        JSON.stringify(ordinaryGenerate.mock.calls[0]![0].messages),
      ).toContain(final.id);
      await fireEvent.press(screen.getByTestId('encounter-save'));
      expect(await screen.findByText(reviewCopy.saved)).toBeTruthy();
      expect(await fixture.rows()).toHaveLength(1);
      expect(
        JSON.stringify(await fixture.repository().list('evidence_span')),
      ).toContain(final.id);
      expect(calls()).toBe(1);
    } finally {
      await ui.unmount();
    }
  },
);
