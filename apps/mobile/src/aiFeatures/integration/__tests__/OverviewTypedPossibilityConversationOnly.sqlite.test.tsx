import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import { submitOverviewPrompt as submit } from '../testSupport/submitOverviewPrompt';

import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { conversationBubbleCopyText } from '../../../ragConversation/conversationBubbleCopyText';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { useOverviewOwnedTemplates } from '../../../routes/overview/OverviewOwnedArtifacts';
import {
  markedDialogueQuestion,
  reportShapedDialogue,
  typedPossibilitySevenWindowTransport,
} from '../testSupport/typedPossibilitySevenWindowTransport';
import {
  expectOrdinaryHistory,
  mountPossibilityReportFeature,
} from '../testSupport/possibilityFollowUpRoutingFixture';
import {
  routesRegeneration,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';

// The widget's saved-report reader opens the archive through this owner.
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();

const regenerate =
  '질병 가능성 보고서 다시 만들어 줘. 최근 심박 기록을 중심으로 봐 줘';

/** The At a Glance root renders only its own Disease Possibility widget. */
function GlanceTemplates() {
  return <>{useOverviewOwnedTemplates().possibility}</>;
}

import { createRecordRepository } from '@orot/storage';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { selectPossibilityCandidates } from '../../../generatedReports/selectPossibilityCandidates';
import { decodeConversationArtifact } from '../../../storage/conversationArtifactCodec';
import { storePossibilityOriginal } from '../../../conversationTools/possibilityOriginalReceipt';

test.each(['grounded', 'conversation', 'report-shaped-conversation'] as const)(
  'typed Disease retains only a verified report in the dedicated view (%s)',
  async shape => {
    const shaped = shape === 'report-shaped-conversation';
    const providerFixtureReply = shaped ? reportShapedDialogue() : undefined;
    const model = typedPossibilitySevenWindowTransport(
      shape === 'grounded' ? shape : 'conversation',
      providerFixtureReply,
    );
    stockConversationTemplateTransport(
      'apple',
      (q, g) =>
        q === regenerate && routesRegeneration(g)
          ? 'possibilities'
          : 'ordinary',
      model.workflow,
    );
    const cases: unknown[] = [];
    const runner: typeof runRagConversationTurn = async (o, i) => {
      const result = await runRagConversationTurn(o, i);
      cases.push({
        typed: o.typedPossibilityReport ?? false,
        explicit: o.explicitPossibilityChoice ?? false,
        native: o.workflow.execution.remoteProcessing === false,
        result: result.status,
        detail: result.status === 'failure' ? result.kind : undefined,
        completion: result.status === 'answer' ? result.completion : undefined,
        citations:
          result.status === 'answer' ? result.citations.length : undefined,
        seal:
          result.status === 'answer'
            ? !!storePossibilityOriginal(result, o.question)
            : false,
      });
      return result;
    };
    const feature = await mountPossibilityReportFeature(runner, {
      protectedMemoryOwner: true,
      mount: { home: () => <GlanceTemplates />, dedicatedReportAnalysis: true },
    });
    const openAnalysis = () =>
      fireEvent.press(
        screen.getByTestId('overview-open-analysis-possibilities'),
      );
    const closeAnalysis = () =>
      fireEvent.press(screen.getByTestId('overview-analysis-back'));
    const widget = () =>
      within(screen.getByTestId('overview-possibility-artifact'));
    try {
      await feature.mount();
      await openAnalysis();
      await waitFor(() =>
        expect(screen.getByTestId('overview-create-possibility')).toBeEnabled(),
      );
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(async () =>
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          1,
        ),
      );
      expect(await widget().findByText(answer.observations)).toBeVisible();
      const repo = createRecordRepository(feature.database());
      for (let i = 3; i <= 8; i++) {
        const at = '2026-10-0' + i + 'T10:00:00Z';
        await repo.put('health_observation', {
          ...reportObservation,
          id: 'synthetic-window-' + i,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
        });
      }
      await closeAnalysis();
      model.start();
      await submit(regenerate);
      await waitFor(() => expect(cases).toHaveLength(2), { timeout: 12000 });
      await waitFor(
        async () =>
          expect(
            await feature.storage().listCompletionIdentities(),
          ).toHaveLength(2),
        { timeout: 10000 },
      );
      expect(cases[1]).toMatchObject({
        typed: true,
        explicit: false,
        native: true,
        result: 'answer',
        seal: shape === 'grounded',
        citations: shape === 'grounded' ? 1 : 0,
      });
      const stored = await Promise.all(
        (await feature.storage().listCompletionIdentities()).map(c =>
          feature.storage().read(c.messageId),
        ),
      );
      const newest = stored.find(row => row?.question === regenerate);
      expect(newest).toBeDefined();
      const replyOnly = shape !== 'grounded';
      expect(newest?.possibilityConversationOnly).toBe(
        replyOnly ? true : undefined,
      );
      if (replyOnly) {
        expect(
          await screen.findByText(
            '질병 가능성 보고서는 만들어지지 않았어요. 답변은 대화에 남겼어요.',
          ),
        ).toBeVisible();
        expect(newest?.answer).toContain('어떤 기록부터 확인할까요?');
      }
      expect(!!newest?.possibilityOriginal).toBe(shape === 'grounded');
      expect(newest?.citations?.length).toBe(shape === 'grounded' ? 1 : 0);
      expect(newest?.possibilityOverviewOriginal).toBeUndefined();

      expect(model.counts()).toEqual({ sent: 7, offered: 8, known: 7 });
      const checkTranscript = async () => {
        await feature.showHistory(true);
        await expectOrdinaryHistory(markedDialogueQuestion);
        await feature.showHistory(false);
      };
      if (shaped) {
        expect(
          conversationBubbleCopyText({
            id: 1,
            role: 'assistant',
            content: newest!.answer,
            possibilityConversationOnly: true,
          }),
        ).toBe(newest!.answer);
        expect(newest!.answer).toContain(providerFixtureReply);
        await checkTranscript();
      }
      await openAnalysis();
      if (shape === 'grounded')
        expect(
          await widget().findByText('Synthetic seven-window observation.'),
        ).toBeVisible();
      else expect(await widget().findByText(answer.observations)).toBeVisible();
      await feature.reopen();
      await openAnalysis();
      if (shape === 'grounded')
        expect(
          await widget().findByText('Synthetic seven-window observation.'),
        ).toBeVisible();
      else expect(await widget().findByText(answer.observations)).toBeVisible();

      if (shaped) {
        await closeAnalysis();
        await checkTranscript();
      }
      expect(cases).toHaveLength(2);
      const db = feature.database();
      const candidates = () =>
        selectPossibilityCandidates(db, undefined, 'overview', 16);
      expect((await candidates()).some(row => row.id === newest?.id)).toBe(
        !replyOnly,
      );
      if (replyOnly) {
        const reply = await feature.storage().read(newest!.id);
        expect(reply?.answer).toContain('어떤 기록부터 확인할까요?');
        expect(reply?.possibilityConversationOnly).toBe(true);
      }
      const invalidMarkers = replyOnly
        ? ['false', 'null', '"unknown"']
        : ['false', 'null', '"unknown"', 'true'];
      for (const invalidMarker of invalidMarkers) {
        const {
          rows: [persisted],
        } = await db.execute(
          'SELECT result_json FROM conversation_artifacts WHERE id=?',
          [newest!.id],
        );
        const tampered = {
          ...JSON.parse(String(persisted?.result_json)),
          possibilityConversationOnly: JSON.parse(invalidMarker),
        };
        expect(decodeConversationArtifact(JSON.stringify(tampered))).toBeNull();
        // Simulate invalid persisted shape only in the owned synthetic archive.
        await db.execute(
          'UPDATE conversation_artifacts SET result_json=? WHERE id=?',
          [JSON.stringify(tampered), newest!.id],
        );
        expect((await candidates()).some(row => row.id === newest?.id)).toBe(
          false,
        );
      }
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
