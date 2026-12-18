import evidence from './generated/openAiResponsesEvidence.json';
import { shutdownHasTakenEffect } from './openAiModelLifecycle';
import { OPENAI_RESPONSES_PROVIDER_ID } from './openAiResponsesIdentity';
import type { ProviderSelectionOption } from '../selection/types';

const official = new Map(evidence.models.map(model => [model.id, model]));
const witnesses = new WeakMap<ProviderSelectionOption, () => boolean>();

/** Capability facts supplement account discovery; never add an option just
 * because its identifier appears in public documentation. The shared
 * Conversation adapter advertises streaming, local tools and structured output. */
export function hasConversationResponsesEvidence(modelId: string) {
  const proof = official.get(modelId);
  return Boolean(
    proof?.textInput &&
    proof.textOutput &&
    proof.streaming &&
    proof.tools &&
    proof.structured &&
    !shutdownHasTakenEffect(proof.shutdown),
  );
}

/** Menu sends text and images through Responses SSE and accepts final free-form
 * text. It uses neither structured output nor tool calling. */
export function hasMenuResponsesEvidence(modelId: string) {
  const proof = official.get(modelId);
  return Boolean(
    proof?.textInput &&
    proof.imageInput &&
    proof.textOutput &&
    proof.streaming &&
    !shutdownHasTakenEffect(proof.shutdown),
  );
}

export function attestConversationResponsesOption(
  option: ProviderSelectionOption,
  accountCatalogCurrent: () => boolean,
) {
  witnesses.set(
    option,
    () =>
      accountCatalogCurrent() &&
      hasConversationResponsesEvidence(option.modelId),
  );
  return option;
}

/** Use the same catalog witness throughout the explicit selection review,
 * including the joint Calendar writer. A metadata proof is never consent. */
export function isConversationResponsesOptionCurrent(
  option: ProviderSelectionOption,
): boolean {
  return (
    option.provider.id !== OPENAI_RESPONSES_PROVIDER_ID ||
    witnesses.get(option)?.() === true
  );
}
