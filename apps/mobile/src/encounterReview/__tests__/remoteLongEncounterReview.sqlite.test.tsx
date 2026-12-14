import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import {
  fixture,
  harness,
  recordingId,
  assertPlanPages,
} from '../__fixtures__/longReviewHarness';
import { EncounterReviewPanel } from '../EncounterReviewPanel';
import { reviewCopy } from '../strings';
import { t } from '../../i18n';
import {
  isSettingsOnlyExecutionConsent,
  useInferenceConsent,
} from '../../agent/execution/useInferenceConsent';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { resolveSettingsConsentTarget } from '../../agent/execution/settingsConsentOwner';
import { installSelectedPlanPageBridge } from '../__fixtures__/selectedPlanPageBridge';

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

describe.each(['pcc', 'plan', 'claude', 'gemini'] as const)('%s', lane => {
  test.each([
    'save',
    'far',
    'revoked',
    'denied',
    'invalid',
    'late-owner',
    'stopped',
  ] as const)(
    'mounted long remote review preserves exact separate authorization and %s',
    async mode => {
      const fixtureRun = await harness(
        mode === 'far' ? 65 : 9,
        lane,
        mode === 'invalid' ? 'wrong-quote' : undefined,
      );
      const widths = mode === 'far' ? [8, 8, 8, 8, 8, 8, 8, 8, 1] : [8, 1];
      const shouldSave = mode === 'save' || mode === 'far';
      const { choice, prepare, calls, repository } = fixtureRun;
      const evidenceBefore = await repository.list('evidence_span');
      let active = true;
      const listeners = new Set<() => void>();
      const subscribe = (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      };
      const authorized = new WeakSet<OutboundProcessingRequest>();
      let grants = 0;
      let enterPageTwo!: () => void;
      let releasePageTwo!: () => void;
      const pageTwoEntered = new Promise<void>(done => {
        enterPageTwo = done;
      });
      const pageTwoReleased = new Promise<void>(done => {
        releasePageTwo = done;
      });
      const authorize = jest.fn(async (request: OutboundProcessingRequest) => {
        grants++;
        expect(request.providerId).toBe(choice.providerId);
        expect(request.modelId).toBe(choice.modelId);
        expect(request.allowedScope.sourceIds).toEqual([recordingId]);
        if (mode === 'denied' && grants === 2)
          return 'renewal_required' as const;
        if (mode === 'stopped' && grants === 2) {
          enterPageTwo();
          await pageTwoReleased;
        }
        authorized.add(request);
        return 'authorized' as const;
      });
      const consent = {
        authorize,
        isAuthorizationCurrent: (request: OutboundProcessingRequest) =>
          active && authorized.has(request),
        subscribeAuthorizationInvalidation: (
          _: OutboundProcessingRequest,
          listener: () => void,
        ) => subscribe(listener),
      };
      jest
        .mocked(isSettingsOnlyExecutionConsent)
        .mockImplementation(port => port === consent);
      jest
        .mocked(useInferenceConsent)
        .mockReturnValue({ consent, disclosureSheet: null });
      jest.mocked(settingsConsentCredential).mockResolvedValue({
        epoch: 'synthetic-credential',
        isCurrent: () => active,
        subscribe,
      });
      jest.mocked(resolveSettingsConsentTarget).mockResolvedValue({
        slot: 'conversation',
        domain: 'model',
        identity: {
          ...choice,
          recipient: 'synthetic-recipient',
          authorityGeneration: 'synthetic-generation',
          credentialEpoch: 'synthetic-credential',
        },
        isCurrent: () => active,
        subscribeInvalidation: subscribe,
      });
      let receiptWasTentative = false;
      if (mode === 'late-owner') {
        const database = fixture.database();
        const transaction = database.transaction.bind(database);
        jest.spyOn(database, 'transaction').mockImplementation(operation =>
          transaction(tx =>
            operation({
              commit: () => tx.commit(),
              rollback: () => tx.rollback(),
              async execute(query, parameters) {
                const result = await tx.execute(query, parameters);
                if (
                  /INSERT\s+INTO\s+healthkit_sync_checkpoints/iu.test(query) &&
                  parameters?.some(
                    value =>
                      typeof value === 'string' &&
                      value.startsWith('encounter-approval:'),
                  )
                ) {
                  receiptWasTentative = true;
                  // Invalidate after tentatively writing the receipt, not as
                  // early as the UI action or before the storage transaction.
                  active = false;
                }
                return result;
              },
            }),
          ),
        );
      }
      const restoreBridge =
        lane === 'plan' ? installSelectedPlanPageBridge(prepare) : undefined;
      const ui = await render(
        <EncounterReviewPanel
          sourceId={recordingId}
          disabled={false}
          onInteractionChange={() => undefined}
        />,
      );
      try {
        await fireEvent.press(screen.getByTestId('encounter-start'));
        if (mode === 'stopped') {
          // A completed first page can be counted while the second is still
          // awaiting its own exact authorization. Stop must retire that work.
          await pageTwoEntered;
          expect(calls()).toBe(1);
          expect(
            await screen.findByTestId('encounter-batch-progress'),
          ).toHaveTextContent(
            t('encounterReview.completedBatches', { count: 1 }),
          );
          expect(screen.queryByTestId('encounter-save')).toBeNull();
          await fireEvent.press(screen.getByTestId('encounter-cancel'));
          await act(() => releasePageTwo());
          await screen.findByText(reviewCopy.cancelled);
          expect(screen.queryByTestId('encounter-batch-progress')).toBeNull();
          expect(screen.queryByTestId('encounter-save')).toBeNull();
          expect(await fixture.rows()).toHaveLength(0);
          expect(calls()).toBe(1);
          expect(authorize).toHaveBeenCalledTimes(2);
          if (lane === 'plan') assertPlanPages(fixtureRun, [8]);
          return;
        }
        if (mode === 'denied')
          expect(
            await screen.findByText(reviewCopy['consent-denied']),
          ).toBeTruthy();
        else if (mode === 'invalid') {
          expect(
            await screen.findByText(reviewCopy['invalid-candidates']),
          ).toBeTruthy();
          expect(screen.queryByTestId('encounter-save')).toBeNull();
          expect(screen.queryByTestId('encounter-text-candidate-0')).toBeNull();
        } else expect(await screen.findByTestId('encounter-save')).toBeTruthy();
        expect(await fixture.rows()).toHaveLength(0);
        if (mode === 'revoked') {
          await act(() => {
            active = false;
            listeners.forEach(listener => listener());
          });
          expect(screen.queryByTestId('encounter-save')).toBeNull();
        } else if (shouldSave || mode === 'late-owner') {
          await fireEvent.press(screen.getByTestId('encounter-save'));
          expect(
            await screen.findByText(
              mode === 'late-owner' ? reviewCopy.unavailable : reviewCopy.saved,
            ),
          ).toBeTruthy();
          expect(screen.queryByTestId('encounter-save')).toBeNull();
        }
        expect(await fixture.rows()).toHaveLength(shouldSave ? 1 : 0);
        if (shouldSave) {
          // The saved plan links to the exact final transcript segment.
          const added = (await repository.list('evidence_span')).filter(
            span => !evidenceBefore.some(prior => prior.id === span.id),
          );
          expect(JSON.stringify(added)).toContain(fixtureRun.final.id);
        }
        if (mode === 'late-owner') {
          expect(receiptWasTentative).toBe(true);
          expect(await repository.list('evidence_span')).toEqual(
            evidenceBefore,
          );
          expect(
            (
              await fixture
                .database()
                .execute(
                  "SELECT checkpoint_key FROM healthkit_sync_checkpoints WHERE checkpoint_key LIKE 'encounter-approval:%'",
                )
            ).rows,
          ).toEqual([]);
        }
        if (lane === 'plan')
          assertPlanPages(fixtureRun, mode === 'denied' ? [8] : widths);
        else if (mode !== 'denied') {
          // Each bounded page goes to the selected model in order, and only
          // the last page carries the final segment.
          const pages = fixtureRun.ordinaryGenerate.mock.calls.map(
            ([request]) => JSON.stringify(request.messages),
          );
          expect(pages).toHaveLength(widths.length);
          pages.forEach((page, index) =>
            expect(page.includes(fixtureRun.final.id)).toBe(
              index === widths.length - 1,
            ),
          );
        }
        expect(calls()).toBe(mode === 'denied' ? 1 : widths.length);
        expect(authorize).toHaveBeenCalledTimes(widths.length);
      } finally {
        releasePageTwo();
        await ui.unmount();
        restoreBridge?.();
      }
    },
  );
});

// Eight current segments still fit one request. The same selected model gets
// the whole transcript, including its final segment, and Save stays explicit.
test.each(['pcc', 'claude', 'gemini'] as const)(
  'eight-segment %s review sends the final segment once and waits for Save',
  async lane => {
    const fixtureRun = await harness(8, lane);
    const { choice, calls, ordinaryGenerate, final } = fixtureRun;
    const authorize = jest.fn(async (request: OutboundProcessingRequest) => {
      expect(request.providerId).toBe(choice.providerId);
      expect(request.modelId).toBe(choice.modelId);
      expect(request.allowedScope.sourceIds).toEqual([recordingId]);
      return 'authorized' as const;
    });
    const consent = { authorize };
    jest.mocked(useInferenceConsent).mockReturnValue({
      consent,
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
      expect(calls()).toBe(1);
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
