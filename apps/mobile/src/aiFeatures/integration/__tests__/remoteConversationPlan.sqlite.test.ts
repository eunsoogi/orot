import '../testSupport/remoteConversationKeychain';
import { KeychainProviderSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import {
  estimatedMessagesTokens,
  estimatedTextTokens,
  type OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { FakeBridge } from '../../../../../../packages/provider-openai/__tests__/providerTestSupport';
import * as credential from '../../../providers/chatGPTConsentIdentity';
import { chatGPTPlanNativeBridge as plan } from '../../../providers/openai';
import { nativeChatGPTSelectionServices } from '../../../providers/selection/chatGPTServices';
import {
  withPromptSessionConnections,
  signal,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { localData } from '../testSupport/featureServiceFixtures';
import { createAiFeatureServices } from '../featureServices';
import { summaryText } from '../testSupport/remoteConversationHttp';

import { syntheticPlanCatalog } from '../testSupport/syntheticPlanCatalog';

const account = {
  issuedClientID: 'synthetic-plan',
  hasDirectPlanAccess: true,
  requiresSignIn: false,
};
const modelId = 'synthetic-model-1m';
const providerId = 'chatgpt-plan:' + account.issuedClientID + ':' + modelId;
afterEach(() => jest.restoreAllMocks());

test.each([49999, 50000, 50001])(
  'ChatGPT Plan sends %i estimated history tokens using its own saved account only',
  async cost => {
    await withPromptSessionConnections(async (_first, { session, storage }) => {
      const compact = cost > 50000;
      const turns = (await storage.readEligiblePromptSession(
        session.id,
        session.version,
        signal,
      ))!;
      const question = 'Synthetic long first turn';
      const existing = turns.reduce(
        (sum, turn) =>
          sum +
          estimatedMessagesTokens([
            { role: 'user', content: turn.question },
            { role: 'assistant', content: turn.answer },
          ]),
        // The new turn's question and per-message cost; its answer adds text only.
        estimatedMessagesTokens([
          { role: 'user', content: question },
          { role: 'assistant', content: '' },
        ]),
      );
      const padding = cost - existing;
      const answer =
        '가'.repeat(Math.floor(padding / 3)) + '.'.repeat(padding % 3);
      expect(existing + estimatedTextTokens(answer)).toBe(cost);
      await storage.append({
        id: 'first',
        sessionId: session.id,
        createdAt: '2026-12-01T00:00:00.000Z',
        status: 'complete',
        providerId,
        modelId,
        question,
        answer,
        sources: [],
        citations: [],
      });
      const selectionStore = new KeychainProviderSelectionStore();
      await selectionStore.save({ providerId, modelId });
      const bridge = new FakeBridge(async (requestId, target) => {
        const text =
          compact && [1, 4].includes(target.started.length)
            ? summaryText
            : JSON.stringify({
                type: 'result',
                value: { answerKind: 'conversation', answer: '천만에요!' },
                citations: [],
              });
        target.emit({ requestId, type: 'text_delta', text });
        target.emit({ requestId, type: 'completed', text });
      });
      jest.spyOn(credential, 'readChatGPTConsentCredential').mockResolvedValue({
        epoch: 'synthetic-plan-epoch',
        isCurrent: () => true,
        subscribe: () => () => {},
      });
      jest
        .spyOn(plan, 'subscribe')
        .mockImplementation(listener => bridge.subscribe(listener));
      const sent = jest
        .spyOn(plan, 'startResponse')
        .mockImplementation((id, client, request) =>
          bridge.startResponse(id, client, request),
        );
      const search = jest
        .spyOn(plan, 'startPublicWebSearch')
        .mockRejectedValue(new Error('Not a search'));
      syntheticPlanCatalog(
        account.issuedClientID,
        () => [{ slug: modelId, displayName: 'Synthetic Plan' }],
        'synthetic-plan-epoch',
      );
      const listModels = jest.fn();
      const authorize = jest.fn(async (request: OutboundProcessingRequest) =>
        request.consentScope?.purpose === 'record_conversation'
          ? ('authorized' as const)
          : ('renewal_required' as const),
      );
      const services = createAiFeatureServices(
        { authorize },
        {
          selectedAi: {
            selectionStore,
            chatGPTServices: {
              ...nativeChatGPTSelectionServices,
              listAccounts: async () => [account],
              listModels,
            },
          },
          externalQueryConsent: { authorize: async () => 'denied' },
          externalEvidence: { search: async () => ({ status: 'empty' }) },
          loadLocalData: async () => ({
            ...localData([]).data,
            openConversationArtifactStorage: async () => storage,
          }),
        },
      );
      const send = () =>
        services.sendRagMessage('고마워요.', [], signal, {
          inputOrigin: 'composer',
          suppressContextualOpening: true,
          retentionSession: session,
        });
      expect(await send()).toMatchObject({ status: 'answer' });
      expect(sent).toHaveBeenCalledTimes(compact ? 2 : 1);
      if (compact) {
        const first = bridge.started[0]!.request;
        expect(first.tools).toBeUndefined();
        expect(JSON.stringify(first.messages)).toContain(question);
        expect(JSON.stringify(first.messages)).not.toContain(
          'selectionGeneration',
        );
        expect(JSON.stringify(first.messages)).not.toContain(
          'Synthetic question turn-17',
        );
        expect(await send()).toMatchObject({ status: 'answer' });
        expect(sent).toHaveBeenCalledTimes(3);
        // No turn is sent on the other account, but the previous summary
        // must still be retired by the time the original selection returns.
        await selectionStore.save({
          providerId: 'chatgpt-plan:another-account:' + modelId,
          modelId,
        });
        await selectionStore.save({ providerId, modelId });
        expect(await send()).toMatchObject({ status: 'answer' });
        expect(sent).toHaveBeenCalledTimes(5);
        expect(JSON.stringify(bridge.started[3]!.request.messages)).toContain(
          question,
        );
      }
      for (const [, client, request] of sent.mock.calls) {
        expect(client).toBe(account.issuedClientID);
        expect(request.model).toBe(modelId);
      }
      const task = bridge.started.at(-1)!.request;
      const wire = JSON.stringify(task.messages);
      expect(wire.includes(summaryText)).toBe(compact);
      expect(wire.includes(question)).toBe(!compact);
      for (const n of [17, 18, 19, 20])
        expect(wire).toContain('Synthetic answer turn-' + n);
      expect(listModels).not.toHaveBeenCalled();
      expect(search).not.toHaveBeenCalled();
      const calls = authorize.mock.calls.filter(
        ([req]) => req.consentScope?.purpose === 'record_conversation',
      );
      expect(calls).toHaveLength(sent.mock.calls.length);
      expect(
        calls.every(
          ([req]) => req.providerId === providerId && req.modelId === modelId,
        ),
      ).toBe(true);
    });
  },
);
