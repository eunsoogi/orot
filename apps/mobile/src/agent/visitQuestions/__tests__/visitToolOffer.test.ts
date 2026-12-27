import { streamFromComplete } from '../../../aiFeatures/integration/testSupport/streamFromComplete';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createVisitHealthContext } from '../healthContext';
import { passiveVisitGeneratedTools } from '../testSupport/passiveVisitGeneratedFixture';
import {
  makeProvider,
  preparedContext,
  selectedOption,
} from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

test('AC1: never offers any visit-question- tool ID and matches shared builder output', async () => {
  const prepared = {
    ...preparedContext(),
    healthContextTool: createVisitHealthContext(
      jest.fn(async () => {
        throw new Error('Unexpected read');
      }),
      new Map(),
    ).tool,
  };
  const generatedTools = passiveVisitGeneratedTools();
  const expectedIds = [
    appDataReads.health,
    appDataReads.personal,
    appDataReads.memory,
    appDataReads.documents,
    appDataReads.generated,
    appDataReads.conversation,
    appDataReads.research,
    appDataReads.personalSource,
    appDataReads.memorySource,
  ];
  const contains = [
    'health-context-source',
    'summary-catalog',
    'conversation-catalog',
    'research-catalog',
    'artifact-catalog',
  ] as const;
  for (const onDevice of [true, false]) {
    const visitOffer = offerConversationTools({
      feature: 'visit-questions',
      model: { onDevice, toolCalling: true },
      searchConsent: [],
      contains,
    });
    const convOffer = offerConversationTools({
      feature: 'conversation',
      model: { onDevice, toolCalling: true },
      searchConsent: [],
      contains,
    });
    expect(visitOffer.offered).toEqual(convOffer.offered);
    expect(visitOffer.offered).toEqual(expectedIds);
    for (const id of [
      conversationToolIds.web,
      conversationToolIds.literature,
    ]) {
      expect(visitOffer.offers(id)).toBe(false);
      expect(visitOffer.excluded).toContainEqual(
        expect.objectContaining({ id, precondition: 'search-consent' }),
      );
    }
  }
  const clarify =
    '{"type":"result","value":{"status":"needs_clarification","message":"어떤 내용을 준비할까요?"},"citations":[]}';
  const appleBridge = new FakeNativeBridge();
  streamFromComplete(appleBridge);
  const appleRequests: LanguageModelRequest[] = [];
  appleBridge.generate = jest.fn(async request => {
    appleRequests.push(request);
    return { text: clarify, toolCalls: [], finishReason: 'complete' as const };
  });
  const apple = selectedOption(
    new AppleFoundationModelsProvider(appleBridge),
    'on-device',
  );
  await runVisitQuestionWorkflow({
    prepared,
    generatedTools,
    selection: apple.selection,
    providerOptions: [apple.option],
  });
  const appleNames = serializeAppleRequest(appleRequests[0]!).nativeTools.map(
    tool => tool.name,
  );
  expect(appleNames).toEqual(expectedIds);
  expect(appleNames.some(id => id.startsWith('visit-question-'))).toBe(false);
  const remote = makeProvider([clarify]);
  const remoteSel = selectedOption(remote.provider, 'selected-context-remote');
  await runVisitQuestionWorkflow({
    prepared,
    generatedTools,
    selection: remoteSel.selection,
    providerOptions: [remoteSel.option],
    recipient: 'synthetic-recipient',
    confirmConsent: async () => true,
  });
  const remoteNames = remote.requests[0]!.tools!.map(tool => tool.name);
  expect(remoteNames).toEqual(expectedIds);
  expect(remoteNames.some(id => id.startsWith('visit-question-'))).toBe(false);
});
