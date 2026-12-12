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

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const syntheticPlain = '안녕하세요. 오늘도 좋은 하루 보내세요.';
const empty =
  '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';

test('a positive Analyze tap does not accept a plain answer as a report, and deliberate retry still saves a structured result', async () => {
  const model = syntheticPossibilityFollowUpModel();
  let replaceFinal = true;
  let returnedPlain = 0;
  const transport = stockConversationTemplateTransport(
    'apple',
    () => 'ordinary',
    request => {
      const result = model.workflow(request);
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
  const runner = jest.fn(runRagConversationTurn);
  const feature = await mountPossibilityFollowUpFeature(runner);
  const create = 'overview-create-possibility';
  const widget = () =>
    within(screen.getByTestId('overview-possibility-artifact'));
  const press = async () => {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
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
        getRagConversationFailureCopy('validation_failed'),
      ),
    ).toBeVisible();
    expect(screen.queryByText(syntheticPlain, { exact: false })).toBeNull();
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(0);

    replaceFinal = false;
    await press();
    expect(await widget().findByText(answer.observations)).toBeVisible();
    const [completion] = await feature.storage().listCompletionIdentities();
    expect(completion).toBeDefined();
    expect(await feature.storage().read(completion!.messageId)).toMatchObject({
      entryIntent: 'possibilities',
      possibilityOriginal: { version: 1 },
    });
    expect(model.finals()).toBe(2);
    replaceFinal = true;
    await press();
    await waitFor(() => expect(returnedPlain).toBe(2));
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(await widget().findByText(answer.observations)).toBeVisible();
    expect(await feature.storage().listCompletionIdentities()).toEqual([
      completion,
    ]);
    expect(screen.queryByText(syntheticPlain, { exact: false })).toBeNull();
    expect(model.finals()).toBe(3);
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});
