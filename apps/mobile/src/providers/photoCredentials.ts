/** Only a catalog API key has an epoch attached to the meal photo permission.
 * Leave the permission and its persisted identity in the feature. */
export function usesPhotoCredentialEpoch(providerId: string) {
  const { apiKeyProviderDescriptor } =
    require('./apiKey/apiKeyProviderRegistry') as typeof import('./apiKey/apiKeyProviderRegistry');
  return Boolean(apiKeyProviderDescriptor(providerId));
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
    ...apiKeyProviders.flatMap(descriptor => {
      const mutation = apiKeyCredentialMutation(descriptor.id);
      return mutation ? [mutation.subscribe(listener)] : [];
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
