import type { LanguageModelRequest } from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import { onDeviceContextWindow } from '../../../providers/testSupport/selectedTextProvider';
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
  const reads: string[] = [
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
  const visitOffer = offerConversationTools({
    feature: 'visit-questions',
    model: { toolCalling: true },
    searchConsent: [],
  });
  const convOffer = offerConversationTools({
    feature: 'conversation',
    model: { toolCalling: true },
    searchConsent: [],
  });
  expect(visitOffer.offered).toEqual(convOffer.offered);
  // The reads a visit binds come first; every other tool answers its result.
  const expectedIds = [
    ...reads,
    ...visitOffer.offered.filter(id => !reads.includes(id)),
  ];
  expect(expectedIds).toContain(conversationToolIds.visitQuestions);
  for (const id of [conversationToolIds.web, conversationToolIds.literature]) {
    expect(visitOffer.offers(id)).toBe(false);
    expect(visitOffer.excluded).toContainEqual(
      expect.objectContaining({ id, precondition: 'search-consent' }),
    );
  }
  const clarify =
    '{"type":"result","value":{"status":"needs_clarification","message":"어떤 내용을 준비할까요?"},"citations":[]}';
  const appleBridge = new FakeNativeBridge();
  appleBridge.getAvailability = jest.fn(async () => ({
    status: 'available' as const,
    ...onDeviceContextWindow,
  }));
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
    providerOptions: [{ ...apple.option, ...onDeviceContextWindow }],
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
