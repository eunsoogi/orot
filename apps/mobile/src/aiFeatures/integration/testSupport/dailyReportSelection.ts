import { encodeDailyGraphResult } from './encodeDailyGraphResult';
import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { SelectedAiResolution } from '../provider';

export function createDailyReportSelection() {
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: { streaming: false },
    response: {
      text: '{"type":"result","value":{"indexes":[0]}}',
      toolCalls: [],
      finishReason: 'complete',
    },
  });
  const selection: SelectedAiResolution = {
    status: 'ready',
    provider,
    modelId: 'synthetic',
    recipient: 'test recipient',
    remoteProcessing: false,
    selection: { providerId: provider.id, modelId: 'synthetic' },
    option: {
      provider,
      modelId: 'synthetic',
      displayName: 'synthetic',
      privacyBoundary: 'on-device',
      availability: { status: 'available' },
    },
  };
  return { selection, provider };
}

/** A document-only synthetic response selects the delivered excerpt via the
 * actual graph offer, and proves that its separate metadata is not selectable. */
export function selectSyntheticDocumentFact(
  request: LanguageModelRequest,
  title: string,
  findingText: string,
) {
  const message = request.messages.find(item => item.role === 'user');
  if (message?.role !== 'user' || typeof message.content !== 'string')
    throw new Error('Expected Daily fact payload.');
  const { facts } = JSON.parse(message.content) as {
    facts: {
      index: number;
      text: string;
      evidenceIds?: string[];
      selectableAsEvidence?: boolean;
    }[];
  };
  const finding = facts.find(
    fact => fact.text.includes(findingText) && fact.evidenceIds?.length,
  );
  const parent = facts.find(
    fact => fact.text.includes(title) && !fact.text.includes(findingText),
  );
  expect(parent?.selectableAsEvidence).toBe(false);
  expect(parent?.evidenceIds).toBeUndefined();
  if (!finding) throw new Error('Expected an actual admitted excerpt.');
  return providerSuccess({
    text: encodeDailyGraphResult({ indexes: [finding.index] }),
    toolCalls: [],
    finishReason: 'complete' as const,
  });
}
