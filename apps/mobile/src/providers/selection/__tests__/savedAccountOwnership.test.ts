import { nativeChatGPTSelectionServices as services } from '../chatGPTServices';
import { providerSelectionStore } from '../keychainSelectionStore';
import {
  savedChatGPTModelLabel,
  savedConversationModelLabel,
} from '../knownChatGPTModelLabel';
import { selectedChatGPTAccountId } from '../savedPlanAccount';
import { captureNativeConversationSelectionWitness } from '../conversationNativeSelectionWitness';
import { chatGPTCredentialMutation } from '../../chatGPTConsentIdentity';
import { warmAccountSelection } from '../warmAccountSelection';

const model = {
  providerId: 'chatgpt-plan:owner:synthetic',
  modelId: 'synthetic',
};
const summary = {
  issuedClientID: 'owner',
  hasDirectPlanAccess: true,
  requiresSignIn: false,
};

afterEach(() => jest.restoreAllMocks());

test('only a matching account and model can use the saved identity', () => {
  expect(selectedChatGPTAccountId(model)).toBe('owner');
  for (const providerId of [
    'chatgpt-plan:owner:other',
    'chatgpt-plan: owner:synthetic',
    'chatgpt-plan::synthetic',
    'other:owner:synthetic',
  ])
    expect(selectedChatGPTAccountId({ ...model, providerId })).toBeUndefined();
  expect(savedConversationModelLabel('gpt-6-sol')).toBeUndefined();
  expect(savedChatGPTModelLabel('gpt-6-sol')).toBe('GPT-6 Sol');
  expect(savedConversationModelLabel('gpt-6-luna')).toBe('GPT-6 Luna');
  expect(savedConversationModelLabel(model.providerId)).toBeUndefined();
});

test('a changed pair never probes the old account or a substitute catalog', async () => {
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue({
    ...model,
    modelId: 'other',
  });
  const read = jest.spyOn(services, 'loadAccountSummary');
  const catalog = jest.spyOn(services, 'listModels');
  await expect(
    warmAccountSelection(model, () => true, new AbortController().signal),
  ).resolves.toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  expect(catalog).not.toHaveBeenCalled();
});

test.each([
  undefined,
  { ...summary, issuedClientID: 'replacement' },
  { ...summary, requiresSignIn: true },
  { ...summary, hasDirectPlanAccess: false },
])(
  'a missing, switched or ineligible account cannot reuse a selection (%o)',
  async account => {
    jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(model);
    const read = jest
      .spyOn(services, 'loadAccountSummary')
      .mockResolvedValue(account);
    await expect(
      warmAccountSelection(model, () => true, new AbortController().signal),
    ).rejects.toThrow('unavailable');
    expect(read).toHaveBeenCalledWith('owner');
  },
);

test('credential rotation invalidates both pending and issued proofs for the same id', async () => {
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(model);
  const read = jest
    .spyOn(services, 'loadAccountSummary')
    .mockResolvedValue(summary);
  const witness = captureNativeConversationSelectionWitness()!(
    model.providerId,
  )!;
  const signal = new AbortController().signal;
  const proof = await warmAccountSelection(model, witness, signal);
  expect(proof?.current()).toBe(true);
  read.mockImplementationOnce(async () => {
    chatGPTCredentialMutation.begin()();
    return summary;
  });
  await expect(warmAccountSelection(model, witness, signal)).rejects.toThrow(
    'cancelled',
  );
  expect(proof?.current()).toBe(false);
  expect(() => proof!.assertCurrent()).toThrow('cancelled');
  expect(
    captureNativeConversationSelectionWitness()!(model.providerId)?.(),
  ).toBe(true);
});
