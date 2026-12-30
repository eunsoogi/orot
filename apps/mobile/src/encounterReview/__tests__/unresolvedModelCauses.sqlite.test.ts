import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../../../test-support/mocks/conversationExecution';
import { rowsOf } from '../../../test-support/rowsOf';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { harness, recordingId } from '../testSupport/longReviewHarness';
import { EncounterReviewController } from '../controller';
import { createEncounterReviewService } from '../service';

jest.mock('../../agent/execution/useInferenceConsent', () => ({
  isSettingsOnlyExecutionConsent: () => true,
}));
jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));

beforeEach(() => {
  jest.mocked(settingsConsentCredential).mockReset().mockResolvedValue(null);
});

async function start(count: number, lane: 'local' | 'api-0') {
  const review = await harness(count, lane);
  const controller = new EncounterReviewController(
    recordingId,
    createEncounterReviewService(),
    jest.fn(),
  );
  return {
    review,
    controller,
    async run() {
      await controller.start({
        authorize: async () => 'authorized' as const,
      });
      const { status } = controller.state;
      controller.dispose();
      review.controller.dispose();
      expect(review.calls()).toBe(0);
      return status;
    },
  };
}

const lanes = ['local', 'api-0'] as const;
describe.each(lanes)('other causes with %s', lane => {
  test.each(rowsOf(lanes, lane, [8, 9]))(
    'a selection replaced while it is resolved keeps the general status (%i segments)',
    async count => {
      const attempt = await start(count, lane);
      let current = true;
      jest
        .mocked(providerSelectionStore.liveWitness)
        .mockReturnValue(() => current);
      jest.mocked(resolveSelectedAiProvider).mockImplementation(async () => {
        current = false;
        return { status: 'unavailable' };
      });
      expect(await attempt.run()).toBe('unavailable');
    },
  );

  test.each(rowsOf(lanes, lane, [9, 8]))(
    'no selected model keeps its own status (%i segments)',
    async count => {
      const attempt = await start(count, lane);
      jest.mocked(providerSelectionStore.load).mockResolvedValue(null);
      jest
        .mocked(resolveSelectedAiProvider)
        .mockResolvedValue({ status: 'selection-required' });
      expect(await attempt.run()).toBe('selection-required');
    },
  );
});

test('a usable remote model without its credential is not reported as unusable', async () => {
  const attempt = await start(9, 'api-0');
  expect(await attempt.run()).toBe('consent-denied');
});

test('an unreadable credential of an unusable model is reported as the model', async () => {
  const credential = await start(9, 'api-0');
  jest
    .mocked(settingsConsentCredential)
    .mockRejectedValueOnce(new Error('Synthetic Keychain failure.'));
  jest
    .mocked(resolveSelectedAiProvider)
    .mockResolvedValue({ status: 'unavailable' });
  expect(await credential.run()).toBe('model-unavailable');
});

test('an unreadable saved choice is reported as the model for a long recording', async () => {
  const attempt = await start(9, 'local');
  jest
    .mocked(providerSelectionStore.load)
    .mockRejectedValue(new Error('Synthetic Keychain failure.'));
  expect(await attempt.run()).toBe('model-unavailable');
});
