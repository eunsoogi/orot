import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../../../test-support/mocks/conversationExecution';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { resolveSettingsConsentTarget } from '../../agent/execution/settingsConsentOwner';
import {
  isSettingsOnlyExecutionConsent,
  useInferenceConsent,
} from '../../agent/execution/useInferenceConsent';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import {
  fixture,
  harness,
  recordingId,
} from '../testSupport/longReviewHarness';
import { installSelectedPlanPageBridge } from '../testSupport/selectedPlanPageBridge';
import { EncounterReviewController } from '../controller';
import { EncounterReviewPanel } from '../EncounterReviewPanel';
import { createEncounterReviewService } from '../service';
import { reviewCopy } from '../strings';

jest.mock('../../agent/execution/useInferenceConsent', () => ({
  isSettingsOnlyExecutionConsent: jest.fn(),
  useInferenceConsent: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));

jest.mock('../../agent/execution/settingsConsentOwner', () => ({
  resolveSettingsConsentTarget: jest.fn(),
}));

beforeEach(() => {
  jest.mocked(isSettingsOnlyExecutionConsent).mockReturnValue(true);
  // Starts that need no page authority leave a queued answer unused.
  jest.mocked(resolveSettingsConsentTarget).mockReset();
  // A signed-out account or a removed key leaves no credential either.
  jest.mocked(settingsConsentCredential).mockReset().mockResolvedValue(null);
});

const modelText =
  '선택한 AI를 지금 사용할 수 없어 후보를 찾지 않았어요. 모델 설정에서 AI 상태를 확인해 주세요.';

/** Everything a review could leave behind, read from the real database. */
async function savedData() {
  const database = fixture.database();
  const { rows: tables } = await database.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  );
  const counts: Record<string, unknown> = {};
  for (const { name } of tables as { name: string }[])
    counts[name] = (
      await database.execute(`SELECT count(*) AS n FROM "${name}"`)
    ).rows[0];
  return {
    counts,
    recordings: await fixture.repository().list('source_record'),
    transcript: await fixture
      .repository()
      .transcripts.listForRecording(recordingId),
    observations: await fixture.rows(),
  };
}

const lanes = ['local', 'pcc', 'plan', 'api-0'] as const;
describe.each(lanes)('selected model %s', lane => {
  test.each([8, 9])(
    'a start with an unusable model names the model and can be pressed again (%i segments)',
    async count => {
      const review = await harness(count, lane);
      const resolve = jest.mocked(resolveSelectedAiProvider);
      const ready = await resolve();
      const authorize = jest.fn(async () => 'authorized' as const);
      jest.mocked(useInferenceConsent).mockReturnValue({
        consent: {
          authorize,
          isAuthorizationCurrent: () => true,
          subscribeAuthorizationInvalidation: () => () => {},
        },
        disclosureSheet: null,
      });
      const restoreBridge =
        lane === 'plan'
          ? installSelectedPlanPageBridge(review.prepare)
          : undefined;
      const save = jest.spyOn(providerSelectionStore, 'save');
      const clear = jest.spyOn(providerSelectionStore, 'clear');
      resolve.mockResolvedValue({ status: 'unavailable' });
      const ui = await render(
        <EncounterReviewPanel
          sourceId={recordingId}
          disabled={false}
          onInteractionChange={() => undefined}
        />,
      );
      try {
        await screen.findByText(reviewCopy.idle);
        const before = await savedData();
        await fireEvent.press(screen.getByTestId('encounter-start'));

        const status = await screen.findByText(modelText);
        expect(status).toHaveProp('testID', 'encounter-status');
        expect(status).toHaveProp('accessibilityLiveRegion', 'polite');
        expect(screen.queryByText(reviewCopy.unavailable)).toBeNull();
        expect(screen.getByTestId('encounter-start')).not.toBeDisabled();
        expect(screen.getByText(reviewCopy.restart)).toBeTruthy();
        expect(screen.getByTestId('encounter-restore')).not.toBeDisabled();
        expect(screen.queryByTestId('encounter-save')).toBeNull();

        expect(review.calls()).toBe(0);
        expect(review.prepare).not.toHaveBeenCalled();
        expect(review.ordinaryGenerate).not.toHaveBeenCalled();
        expect(authorize).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
        expect(clear).not.toHaveBeenCalled();
        expect(await savedData()).toEqual(before);

        // The same mounted panel asks again; nothing remembers the failure.
        resolve.mockClear();
        await fireEvent.press(screen.getByTestId('encounter-start'));
        await screen.findByText(modelText);
        expect(resolve).toHaveBeenCalledTimes(1);

        // The fixture has no ordinary transport for a short Plan review.
        if (lane === 'plan' && count === 8) return;
        // The account works again, so its credential and permission are back.
        jest.mocked(settingsConsentCredential).mockResolvedValueOnce({
          epoch: 'synthetic-credential',
          isCurrent: () => true,
          subscribe: () => () => {},
        });
        jest.mocked(resolveSettingsConsentTarget).mockResolvedValueOnce({
          slot: 'conversation',
          domain: 'model',
          identity: {
            ...review.choice,
            recipient: 'synthetic-recipient',
            authorityGeneration: 'synthetic-generation',
            credentialEpoch: 'synthetic-credential',
          },
          isCurrent: () => true,
          subscribeInvalidation: () => () => {},
        });
        resolve.mockResolvedValue(ready);
        await fireEvent.press(screen.getByTestId('encounter-start'));
        expect(await screen.findByTestId('encounter-save')).toBeTruthy();
        expect(screen.queryByText(modelText)).toBeNull();
      } finally {
        await ui.unmount();
        restoreBridge?.();
        review.controller.dispose();
      }
    },
  );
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

describe.each(['local', 'api-0'] as const)('other causes with %s', lane => {
  test.each([8, 9])(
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

  test.each([8, 9])(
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
  expect(await attempt.run()).toBe('unavailable');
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

test('app switching neither clears nor replaces the text', async () => {
  const review = await harness(8);
  jest.mocked(useInferenceConsent).mockReturnValue({
    consent: { authorize: async () => 'authorized' as const },
    disclosureSheet: null,
  });
  const resolve = jest.mocked(resolveSelectedAiProvider);
  resolve.mockResolvedValue({ status: 'unavailable' });
  const listen = jest.spyOn(AppState, 'addEventListener');
  const ui = await render(
    <EncounterReviewPanel
      sourceId={recordingId}
      disabled={false}
      onInteractionChange={() => undefined}
    />,
  );
  try {
    await screen.findByText(reviewCopy.idle);
    await fireEvent.press(screen.getByTestId('encounter-start'));
    await screen.findByText(modelText);
    resolve.mockClear();
    // The panel observes no app state in this state, so none can change it.
    for (const phase of ['inactive', 'background', 'active'] as const)
      for (const [event, listener] of listen.mock.calls)
        if (event === 'change') listener(phase);
    for (const available of [false, true])
      review.listeners.forEach(listener =>
        listener({ kind: 'protectedData', available }),
      );
    expect(screen.getByTestId('encounter-status')).toHaveTextContent(modelText);
    expect(screen.getByTestId('encounter-restore')).toBeTruthy();
    expect(resolve).not.toHaveBeenCalled();
  } finally {
    await ui.unmount();
    review.controller.dispose();
  }
});
