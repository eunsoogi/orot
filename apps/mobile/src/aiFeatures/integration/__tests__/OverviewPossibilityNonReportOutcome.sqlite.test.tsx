import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { JsonObject } from '@orot/model-runtime';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  mountPossibilityFollowUpFeature,
  syntheticPossibilityFollowUpModel,
} from '../testSupport/possibilityFollowUpRoutingFixture';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';

registerOverviewNativeSceneFixture();

const syntheticPlain = '안녕하세요. 오늘도 좋은 하루 보내세요.';
const empty =
  '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';

test('a positive Analyze tap does not accept a plain answer as a report, and deliberate retry still saves a structured result', async () => {
  const model = syntheticPossibilityFollowUpModel();
  let replaceFinal = true;
  let returnedPlain = 0;
  const wires: string[][] = [[], [], []];
  let tap = 0;
  const transport = stockConversationTemplateTransport(
    'apple',
    () => 'ordinary',
    request => {
      const result = model.workflow(request);
      const first = request.messages[0];
      const stage =
        first?.role === 'system' &&
        typeof first.content === 'string' &&
        first.content.startsWith('Pick one available read')
          ? 'scout'
          : result.structuredOutput
            ? 'final'
            : result.toolCalls.length
              ? 'read'
              : result.text === 'ALLOW'
                ? 'opening-review'
                : 'opening';
      const historicalBody = request.messages.some(
        message =>
          message.role !== 'tool' &&
          typeof message.content === 'string' &&
          message.content.includes(answer.observations),
      );
      wires[tap - 1]?.push(stage + (historicalBody ? ':prior-body' : ''));
      if (!replaceFinal || !result.structuredOutput) return result;
      returnedPlain++;
      const response: JsonObject = {
        type: 'result',
        value: { answerKind: 'conversation', answer: syntheticPlain },
        citations: [],
      };
      return {
        ...result,
        text: JSON.stringify(response),
        structuredOutput: response,
      };
    },
  );
  const attempts: string[][] = [];
  const runner = jest.fn(
    async (
      ...[options, invocation]: Parameters<typeof runRagConversationTurn>
    ) => {
      const stages: string[] = [];
      attempts.push(stages);
      stages.push(
        options.continuation ? 'fresh-continuation-enabled' : 'no-continuation',
      );
      stages.push(
        'verified-prior-count:' + (options.validatedPriorTurns?.length ?? 0),
      );
      const result = await runRagConversationTurn(
        {
          ...options,
          workflow: {
            ...options.workflow,
            onModelStage(stage, event) {
              stages.push(stage + ':' + event);
              return options.workflow.onModelStage?.(stage, event);
            },
          },
        },
        invocation,
      );
      stages.push(result.status === 'failure' ? result.kind : result.status);
      return result;
    },
  );
  const feature = await mountPossibilityFollowUpFeature(runner);
  const create = 'overview-create-possibility';
  const widget = () =>
    within(screen.getByTestId('overview-possibility-artifact'));
  const press = async () => {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    tap++;
    await fireEvent.press(screen.getByTestId(create));
  };
  try {
    await feature.mount();
    await screen.findByText(empty);
    await press();
    await waitFor(() => expect(returnedPlain).toBe(1));
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(runner.mock.calls[0]?.[0]).toMatchObject({
      entryIntent: 'possibilities',
      explicitPossibilityChoice: true,
    });
    expect(transport.proposals).toEqual([]);
    expect(await widget().findByText(empty)).toBeVisible();
    expect(
      await screen.findByText(
        '질병 가능성 보고서는 만들어지지 않았어요. 답변은 대화에 남겼어요.',
      ),
    ).toBeVisible();
    const [firstReply] = await feature.storage().listCompletionIdentities();
    expect(firstReply).toBeDefined();
    expect(await feature.storage().read(firstReply!.messageId)).toMatchObject({
      answer: expect.stringContaining(syntheticPlain),
      possibilityConversationOnly: true,
    });

    replaceFinal = false;
    await press();
    expect(await widget().findByText(answer.observations)).toBeVisible();
    const completions = await feature.storage().listCompletionIdentities();
    expect(completions).toHaveLength(2);
    const completion = completions[1];
    expect(completion).toBeDefined();
    expect(await feature.storage().read(completion!.messageId)).toMatchObject({
      entryIntent: 'possibilities',
      possibilityOriginal: { version: 1 },
    });
    expect(model.finals()).toBe(2);
    replaceFinal = true;
    await press();
    try {
      await waitFor(() => expect(returnedPlain).toBe(2));
    } catch {
      // Jest formats matching asymmetric arrays as Any<Array>, so attach the
      // content-free finite stage values explicitly only on this regression.
      const knownFailure = (
        [
          'budget_exceeded',
          'retrieval_failed',
          'validation_failed',
          'unavailable',
          'consent_required',
        ] as const
      ).find(
        kind =>
          screen.queryAllByText(getRagConversationFailureCopy(kind)).length > 0,
      );
      throw new Error(
        JSON.stringify({ returnedPlain, attempts, wires, knownFailure }),
      );
    }
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(attempts[2]).toContain('verified-prior-count:2');
    expect(wires[2]).toEqual(
      expect.arrayContaining(['scout', 'read', 'final']),
    );
    expect(wires[2]?.some(stage => stage.endsWith(':prior-body'))).toBe(false);
    expect(await widget().findByText(answer.observations)).toBeVisible();
    const afterThird = await feature.storage().listCompletionIdentities();
    expect(afterThird).toHaveLength(3);
    expect(
      await feature.storage().read(afterThird[2]!.messageId),
    ).toMatchObject({
      answer: expect.stringContaining(syntheticPlain),
      possibilityConversationOnly: true,
    });
    expect(model.finals()).toBe(3);
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});
