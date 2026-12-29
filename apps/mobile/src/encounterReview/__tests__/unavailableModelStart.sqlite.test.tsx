import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../../../test-support/mocks/conversationExecution';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { providerSuccess } from '@orot/model-runtime';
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
import { EncounterReviewPanel } from '../EncounterReviewPanel';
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

        // Provide a synthetic short-review transport for the ChatGPT plan lane
        // so one press after recovery reaches a completed search and saved record.
        const shortPlanGenerate =
          lane === 'plan' && count === 8
            ? jest.fn(async () =>
                providerSuccess({
                  text: JSON.stringify({
                    type: 'result',
                    value: {
                      candidates: [
                        {
                          kind: 'plan',
                          speaker: 'unknown',
                          text: review.final.text,
                          evidence: [
                            {
                              segmentId: review.final.id,
                              startOffset: 0,
                              endOffset: review.final.text.length,
                              quote: review.final.text,
                            },
                          ],
                        },
                      ],
                    },
                    citations: [review.final.id],
                  }),
                  toolCalls: [],
                  finishReason: 'complete' as const,
                }),
              )
            : undefined;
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
        resolve.mockResolvedValue(
          shortPlanGenerate && ready.status === 'ready'
            ? {
                ...ready,
                provider: { ...ready.provider, generate: shortPlanGenerate },
              }
            : ready,
        );
        await fireEvent.press(screen.getByTestId('encounter-start'));
        expect(await screen.findByTestId('encounter-save')).toBeTruthy();
        expect(screen.queryByText(modelText)).toBeNull();
        if (shortPlanGenerate) {
          expect(shortPlanGenerate).toHaveBeenCalledTimes(1);
          await fireEvent.press(screen.getByTestId('encounter-save'));
          expect(await screen.findByText(reviewCopy.saved)).toBeTruthy();
          expect(await fixture.rows()).toHaveLength(1);
        }
      } finally {
        await ui.unmount();
        restoreBridge?.();
        review.controller.dispose();
      }
    },
  );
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
