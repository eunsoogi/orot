import { OPENAI_RESPONSES_PROVIDER_ID } from './openAiResponses/openAiResponsesIdentity';
import { CALENDAR_DECISIONS_PROVIDER_ID } from './calendarDecisions/calendarDecisionsIdentity';
import { apiCredentialMutation as decisionsCredentialMutation } from '../voiceSettings/voiceConsentIdentity';

/** API-key choice and photo authorization are tied to the exact active epoch. */
export function usesPhotoCredentialEpoch(providerId: string) {
  const { apiKeyProviderDescriptor } =
    require('./apiKey/apiKeyProviderRegistry') as typeof import('./apiKey/apiKeyProviderRegistry');
  if (providerId === OPENAI_RESPONSES_PROVIDER_ID) return true;
  return (
    providerId === CALENDAR_DECISIONS_PROVIDER_ID ||
    Boolean(apiKeyProviderDescriptor(providerId))
  );
}

function photoAccounts() {
  const { chatGPTCredentialMutation } =
    require('./chatGPTConsentIdentity') as typeof import('./chatGPTConsentIdentity');
  const { apiKeyProviders } =
    require('./apiKey/apiKeyProviderRegistry') as typeof import('./apiKey/apiKeyProviderRegistry');
  const { apiKeyCredentialMutation } =
    require('./apiKey/apiKeyCredentialMutation') as typeof import('./apiKey/apiKeyCredentialMutation');
  return {
    chatGPTCredentialMutation,
    apiKeyProviders,
    apiKeyCredentialMutation,
  };
}

/** Captures every remote photo-capable credential mutation witness so a key or
 * account change aborts in-flight meal photo recognition without naming vendors. */
export function capturePhotoModelCredentialFence(): () => boolean {
  const {
    chatGPTCredentialMutation,
    apiKeyProviders,
    apiKeyCredentialMutation,
  } = photoAccounts();
  const witnesses = [
    chatGPTCredentialMutation.capture(),
    decisionsCredentialMutation.capture(),
    ...apiKeyProviders.map(
      descriptor => apiKeyCredentialMutation(descriptor.id)?.capture() ?? null,
    ),
  ];
  return () => witnesses.every(witness => witness?.() === true);
}

/** Notifies callers whenever any remote photo-capable account or key changes. */
export function subscribePhotoModelCredentials(
  listener: () => void,
): () => void {
  const {
    chatGPTCredentialMutation,
    apiKeyProviders,
    apiKeyCredentialMutation,
  } = photoAccounts();
  const stops = [
    chatGPTCredentialMutation.subscribe(listener, listener),
    decisionsCredentialMutation.subscribe(listener),
    ...apiKeyProviders.flatMap(descriptor => {
      const mutation = apiKeyCredentialMutation(descriptor.id);
      return mutation ? [mutation.subscribe(listener)] : [];
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
