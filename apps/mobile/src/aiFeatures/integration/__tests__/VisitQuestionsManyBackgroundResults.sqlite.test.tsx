import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/safeArea';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { watchAppSwitches } from '../../../routes/overview/testSupport/overviewAppSwitches';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import { OverviewVisitArtifactBoundary } from '../../../routes/overview/OverviewOwnedArtifacts';
import { VISIT_QUESTION_TEXTS } from '../../../storage/testSupport/visitBackgroundEvidenceFixture';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import {
  createMountedVisitBackgroundSetup,
  UPCOMING_TEST_VISIT,
} from '../testSupport/mountedVisitBackgroundScene';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';
import { sha256 } from '../testSupport/storedVisitTurn';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

jest.mock('../../../memory/openSavedGeneratedReportReferences');
jest.mock('../visitQuestionsRouteOperations', () =>
  require('../../../../test-support/visitQuestionOperationsMock').visitQuestionOperationsMock(
    { withSave: true },
  ),
);
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture({
  protectedDataAvailable: async () => true,
});

const setFingerprint = mockNativeModulePerTest('OrotConsentFingerprint');
const promptText = '다음 진료 질문을 준비해 주세요';

test.each([
  ['overview', 25],
  ['overview', 50],
  ['conversation', 25],
  ['conversation', 50],
] as const)(
  '%s card shows, saves 1-3 citation questions without edit, and preserves across AppState switches after %i prior AI results',
  async (surface, count) => {
    jest.clearAllMocks();
    setFingerprint({ sha256: async (text: string) => sha256(text) });
    const expectShownThroughout = watchAppSwitches();
    const emitPhase = installExecutionPhases();
    stockConversationTemplateTransport('apple', () => 'visit-questions');
    const scene = createMountedVisitBackgroundSetup(count);
    const feature = await createMountedShortcutRoundTrip(
      scene.setup,
      surface === 'overview'
        ? {
            home: () => (
              <OverviewVisitArtifactBoundary
                appointment={UPCOMING_TEST_VISIT}
                appointmentState="ready"
                loadSaved={scene.getLoadSaved()}
                render={widget => <>{widget}</>}
              />
            ),
          }
        : {},
    );
    scene.installGenerateMock();

    try {
      await feature.mount();
      if (surface === 'overview') {
        const create = 'overview-artifact-visit-questions-create';
        await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
        await fireEvent.press(screen.getByTestId(create));
      } else {
        await fireEvent.changeText(
          screen.getByTestId('rag-conversation-input'),
          promptText,
        );
        await fireEvent(
          screen.getByTestId('rag-conversation-send'),
          'composerPress',
        );
      }

      expect(
        await screen.findByTestId(
          'inline-visit-review',
          {},
          { timeout: 10_000 },
        ),
      ).toBeVisible();
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        count + 1,
      );
      const texts = VISIT_QUESTION_TEXTS.slice(0, 3);
      for (const text of texts) expect(screen.getByText(text)).toBeVisible();
      expect(screen.queryByText('결과를 준비하지 못했어요.')).toBeNull();
      expect(
        screen.queryByText('원본을 확인할 수 없어 답변을 저장하지 못했어요.'),
      ).toBeNull();

      for (const idx of [0, 1, 2]) {
        const box = screen.getByTestId(`inline-visit-select-${idx}`);
        expect(box).toBeEnabled();
        if (box.props.accessibilityState?.checked !== true)
          await fireEvent.press(box);
      }
      await waitFor(() =>
        expect(screen.getByTestId('inline-visit-save')).toBeEnabled(),
      );
      await fireEvent.press(screen.getByTestId('inline-visit-save'));
      await waitFor(() =>
        expect(defaultVisitQuestionRouteOperations.save).toHaveBeenCalledTimes(
          1,
        ),
      );
      const repo = createRecordRepository(feature.database());
      await waitFor(async () => {
        const rows = await repo.list('visit_question');
        expect(rows.map(row => row.questionText).sort()).toEqual(
          [...texts].sort(),
        );
      });
      for (const idx of [0, 1, 2]) {
        expect(
          await screen.findByTestId(
            `inline-visit-saved-mark-${idx}`,
            {},
            { timeout: 10_000 },
          ),
        ).toBeVisible();
      }

      if (surface === 'conversation') {
        await waitFor(() =>
          expect(screen.queryByTestId('ai-response-fragment')).toBeNull(),
        );
      }

      // Leaving, locking, and returning do not clear or replace shown questions.
      await expectShownThroughout(texts, emitPhase);

      // Reopening from persisted SQLite keeps the Visit Questions visible with no error banner.
      await feature.reopen();
      for (const text of texts)
        expect(
          await screen.findByText(text, {}, { timeout: 10_000 }),
        ).toBeVisible();
      expect(screen.queryByText('결과를 준비하지 못했어요.')).toBeNull();
      expect(
        screen.queryByText('원본을 확인할 수 없어 답변을 저장하지 못했어요.'),
      ).toBeNull();
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
