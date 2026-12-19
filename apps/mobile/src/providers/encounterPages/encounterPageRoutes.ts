import type { LanguageModelRequest } from '@orot/model-runtime';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { AppleTranscriptReceipt } from '../../encounterReview/appleTranscriptRevisionLease';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';
import { apiKeyProviderDescriptor } from '../apiKey/apiKeyProviderRegistry';
import { bindAppleEncounterPage } from '../apple/encounterPageBinding';

/** Binds one local page request to its transcript receipt inside the adapter.
 * The permit never enters the prompt. */
export type LocalEncounterPageHandoff = (
  request: LanguageModelRequest,
  receipt: AppleTranscriptReceipt,
  index: number,
) => void;

/** The local page handoff of the selected adapter, when it has one. Only that
 * adapter can consume the receipt at its own native boundary. */
export function localEncounterPageHandoff(
  providerId: string,
): LocalEncounterPageHandoff | undefined {
  return providerId === APPLE_PROVIDER_ID ? bindAppleEncounterPage : undefined;
}

/** Remote selections that send each page as one bounded request to the exact
 * selected model, each with its own consent check, without a native page owner. */
export function sendsEncounterPagesThroughSelectedModel(providerId: string) {
  return (
    providerId === APPLE_PCC_PROVIDER_ID ||
    providerId === OPENAI_RESPONSES_PROVIDER_ID ||
    Boolean(apiKeyProviderDescriptor(providerId))
  );
}
