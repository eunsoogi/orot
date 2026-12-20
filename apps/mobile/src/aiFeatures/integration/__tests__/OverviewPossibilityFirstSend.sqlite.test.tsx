import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import { prepareConversationCatalogRemoval } from '../../../generatedReports/conversationCatalogExclusions';
import { listGeneratedReports } from '../../../generatedReports/catalog';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { screen, waitFor, within } from '@testing-library/react-native';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { syntheticPossibilityReportWorkflow } from '../testSupport/possibilityReportWorkflow';
import { mountPossibilityReportFeature } from '../testSupport/possibilityFollowUpRoutingFixture';
import { submitOverviewPrompt } from '../testSupport/submitOverviewPrompt';
import {
  conversationTemplateAdapters,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';

registerOverviewNativeSceneFixture();

const prompt = '기록에 근거해서 어떤 질환 가능성이 있는지 보고서를 작성해 줘';

test.each(conversationTemplateAdapters)(
  '%s keeps the first durable structured report visible after reopening',
  async adapter => {
    jest.clearAllMocks();
    const model = syntheticPossibilityReportWorkflow();
    let toolRequestCount = 0;
    const trace: string[] = [];
    const transport = stockConversationTemplateTransport(
      adapter,
      () => 'possibilities',
      request => {
        if (request.tools?.some(tool => tool.name === 'local-health-context'))
          toolRequestCount++;
        return model.workflow(request);
      },
    );
    // Record only finite stage and outcome labels for this synthetic turn.
    const ragRunner: typeof runRagConversationTurn = async (
      options,
      invocation,
    ) => {
      trace.push(
        'runner',
        `window:${options.workflow.execution.budget.contextWindowTokens ?? 'unknown'}`,
      );
      const outcome = await runRagConversationTurn(
        {
          ...options,
          workflow: {
            ...options.workflow,
            onModelStage(stage, event) {
              trace.push(`${stage}:${event}`);
              options.workflow.onModelStage?.(stage, event);
            },
          },
        },
        invocation,
      );
      trace.push(
        outcome.status === 'failure'
          ? `failure:${outcome.kind}`
          : outcome.status,
      );
      return outcome;
    };
    const feature = await mountPossibilityReportFeature(ragRunner);
    try {
      await feature.mount();
      await screen.findByText(
        '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
      );
      await submitOverviewPrompt(prompt, { waitForEnabled: true });
      await waitFor(() => {
        expect({ trace, toolRequestCount, finals: model.finals() }).toEqual({
          trace: expect.arrayContaining(['runner', 'answer']),
          toolRequestCount: expect.any(Number),
          finals: 1,
        });
      });
      await waitFor(async () => {
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          1,
        );
      });
      expect(transport.proposals).toEqual([prompt]);
      expect(model.finals()).toBe(1);
      const storage = feature.storage();
      const completions = await storage.listCompletionIdentities();
      expect(completions).toHaveLength(1);
      const saved = await storage.read(completions[0]!.messageId);
      expect(saved).toMatchObject(transport.selection);
      expect(saved?.entryIntent).toBe('possibilities');
      expect(saved?.answer).toContain(answer.observations);
      expect(saved?.sources.map(s => s.reference.sourceKind)).toEqual([
        'personal_record',
      ]);
      expect(saved?.possibilityOriginal?.version).toBe(1);
      expect(
        await within(
          screen.getByTestId('overview-possibility-artifact'),
        ).findByText(answer.observations),
      ).toBeVisible();
      const id = completions[0]!.messageId;
      const prove = async () => {
        const db = feature.database();
        const checkpoints = await db.execute(
          'SELECT input_json, question FROM conversation_requests WHERE id=?',
          [id],
        );
        expect(checkpoints.rows).toHaveLength(1);
        const checkpoint = checkpoints.rows[0];
        expect(checkpoint.question).toBe(prompt);
        expect(checkpoint.input_json).toBeNull();
      };
      await prove();
      await feature.reopen();
      await prove();
      expect(
        await within(
          screen.getByTestId('overview-possibility-artifact'),
        ).findByText(answer.observations),
      ).toBeVisible();
      expect(transport.proposals).toEqual([prompt]);
      expect(model.finals()).toBe(1);
      const db = feature.database();
      const target = (await listGeneratedReports(db)).find(
        item => item.id === id,
      )!;
      const remove = await prepareConversationCatalogRemoval(db, target, {
        current: () => true,
        confirmProtected: async () => true,
      });
      expect(await remove?.()).toBe(true);
      expect(await feature.storage().read(id)).toBeNull();
      const owner = saved!.sessionId;
      expect(
        await feature.storage().readSessionPresentationMany(owner, 0, [id]),
      ).toEqual([
        {
          status: 'authored',
          sessionId: owner,
          id,
          question: prompt,
          createdAt: saved?.createdAt,
        },
      ]);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
