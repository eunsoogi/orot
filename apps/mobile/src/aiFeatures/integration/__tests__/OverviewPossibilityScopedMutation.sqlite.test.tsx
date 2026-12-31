import {
  diseaseScopeMutationModes,
  outsideDiseaseScope,
  mutateDiseaseScope,
} from '../testSupport/possibilityScopedMutation';
import { t } from '../../../i18n';
import { prepareUnrelatedReportWrites } from '../testSupport/unrelatedReportWrites';
import { installConversationExecution } from '../../../../test-support/installConversationExecution';
import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { useOverviewOwnedTemplates } from '../../../routes/overview/OverviewOwnedArtifacts';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  appleFoundationModelsNativeBridge,
  applePrivateCloudComputeNativeBridge,
} from '../../../providers/apple/nativeBridge';
import {
  requestEvidence,
  syntheticPossibilityReportWorkflow,
} from '../testSupport/possibilityReportWorkflow';
import { mountPossibilityReportFeature } from '../testSupport/possibilityFollowUpRoutingFixture';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';

// Existing dedicated Overview fixed-widget integration uses this actual route timeout.
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();
function GlanceTemplates() {
  return <>{useOverviewOwnedTemplates().possibility}</>;
}
test.each(
  (['apple', 'pcc'] as const).flatMap(adapter =>
    diseaseScopeMutationModes.map(mode => [adapter, mode] as const),
  ),
)(
  'retained stock fixed Overview Disease report after actual journaled model read: %s / %s',
  async (adapter, mode) => {
    jest.clearAllMocks();
    const restoreNative = installConversationExecution();
    const model = syntheticPossibilityReportWorkflow();
    const transport = stockConversationTemplateTransport(
      adapter,
      () => 'possibilities',
      model.workflow,
    );
    let journalPresent = false;
    let result: string | undefined;
    const runner: typeof runRagConversationTurn = async (
      options,
      invocation,
    ) => {
      expect(options.entryIntent).toBe('possibilities');
      expect(options.historySizing).toBeUndefined();
      // The real continuation initializes its lazy persisted journal in the graph.
      expect(options.continuation).toBeDefined();
      const outcome = await runRagConversationTurn(options, invocation);
      result =
        outcome.status === 'failure'
          ? 'failure:' + outcome.kind
          : outcome.status;
      return outcome;
    };
    const feature = await mountPossibilityReportFeature(runner, {
      protectedMemoryOwner: true,
      mount: {
        home: () => <GlanceTemplates />,
        scopedMutation: true,
        dedicatedReportAnalysis: true,
      },
    });
    let mutations = 0;
    let callsAtMutation = 0;
    let writes: Awaited<ReturnType<typeof prepareUnrelatedReportWrites>>;
    const bridge =
      adapter === 'apple'
        ? appleFoundationModelsNativeBridge
        : applePrivateCloudComputeNativeBridge;
    const mutate = async (messages: Parameters<typeof requestEvidence>[0]) => {
      if (
        mutations ||
        !requestEvidence(messages, { embedded: true, allowMultiple: true })
      )
        return;
      const db = feature.database();
      expect(
        (
          await db.execute(
            'SELECT COUNT(*) AS n FROM conversation_prompt_checkpoints',
          )
        ).rows[0]?.n,
      ).toBe(0);
      const journal = await db.execute(
        "SELECT COUNT(*) AS count FROM conversation_operation_journal WHERE status = 'pending'",
      );
      journalPresent = Number(journal.rows[0]?.count) > 0;
      expect(journalPresent).toBe(true);
      callsAtMutation = transport.calls();
      await mutateDiseaseScope(db, mode, writes);
      mutations++;
    };
    const generate = jest.mocked(bridge.generate).getMockImplementation()!;
    jest.mocked(bridge.generate).mockImplementation(async (...args) => {
      await mutate(args[0].messages);
      return generate(...args);
    });
    const stream = jest.mocked(bridge.stream).getMockImplementation()!;
    jest.mocked(bridge.stream).mockImplementation(async function* (...args) {
      await mutate(args[0].messages);
      yield* stream(...args);
    });
    try {
      await feature.mount();
      writes = await prepareUnrelatedReportWrites(feature.database());
      expect(screen.queryByTestId('overview-possibility-artifact')).toBeNull();
      await fireEvent.press(
        screen.getByTestId('overview-open-analysis-possibilities'),
      );
      await screen.findByText('아직 만든 분석이 없어요.');
      await createRecordRepository(feature.database()).put(
        'health_observation',
        outsideDiseaseScope,
      );
      await waitFor(() =>
        expect(screen.getByTestId('overview-create-possibility')).toBeEnabled(),
      );
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(() => expect(result).toBeDefined(), { timeout: 20000 });
      expect({ mutations, journalPresent }).toEqual({
        mutations: 1,
        journalPresent: true,
      });
      if (
        mode.startsWith('inside') ||
        mode === 'aba' ||
        mode === 'unknown-schema'
      ) {
        // A provider may have generated text before final save refuses the changed
        // source. Observe actual terminal owner and no retained/presented report.
        await waitFor(() => {
          const sessions = feature
            .conversationSessions()
            .getSnapshot().sessions;
          expect(sessions).not.toHaveLength(0);
          expect(
            sessions.every(
              session =>
                !session.busy &&
                !session.preparingSend &&
                !session.retryingSave,
            ),
          ).toBe(true);
        });
        expect(transport.calls()).toBe(callsAtMutation);
        if (mode !== 'unknown-schema') {
          expect(result).toBe('failure:stale_evidence');
          expect(
            feature
              .conversationSessions()
              .getSnapshot()
              .sessions.map(session => session.error),
          ).toContain(t('ragConversation.failureStaleEvidence'));
        }
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          0,
        );
        expect(
          within(
            screen.getByTestId('overview-possibility-artifact'),
          ).queryByText(answer.observations),
        ).toBeNull();
        return;
      }
      expect(result).toBe('answer');
      await waitFor(async () =>
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          mode === 'other-turn' ? 2 : 1,
        ),
      );
      const completion = (
        await feature.storage().listCompletionIdentities()
      ).find(identity => identity.sessionId !== 'unrelated-conversation');
      expect(completion).toBeDefined();
      const saved = await feature.storage().read(completion!.messageId);
      expect(saved?.sources.map(source => source.reference.sourceKind)).toEqual(
        ['personal_record'],
      );
      expect(saved?.answer).toContain(answer.observations);
      expect(
        await within(
          screen.getByTestId('overview-possibility-artifact'),
        ).findByText(answer.observations),
      ).toBeVisible();
      await feature.reopen();
      await fireEvent.press(
        screen.getByTestId('overview-open-analysis-possibilities'),
      );
      expect(
        await within(
          screen.getByTestId('overview-possibility-artifact'),
        ).findByText(answer.observations),
      ).toBeVisible();
      expect(mutations).toBe(1);
      expect(model.finals()).toBe(1);
    } finally {
      await feature.close();
      restoreNative();
      jest.restoreAllMocks();
    }
  },
);
