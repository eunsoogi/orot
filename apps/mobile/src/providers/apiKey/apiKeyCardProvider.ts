import { t } from '../../i18n';
import type { ApiKeyProviderDescriptor } from './apiKeyProviderTypes';

/** Display-only description of the shared API-key connection controls. */
export interface ApiKeyCardProvider {
  readonly id: string;
  /** Section title. The card body never repeats it; screen readers get it from labels. */
  readonly displayName: string;
  /** Public HTTPS page opened outside the app; no credential or content is attached. */
  readonly keyPageUrl: string;
  /** False when a key is stored after a format check only, so the card says
   * "saving" instead of claiming the vendor verified the key. */
  readonly verifies: boolean;
}

/** Registry vendors verify keys against their model catalog before storing them.
 * Values are referenced from the routing descriptor on every call, never copied. */
export function apiKeyCardProvider(
  descriptor: ApiKeyProviderDescriptor,
): ApiKeyCardProvider {
  return {
    id: descriptor.id,
    displayName: descriptor.displayName,
    keyPageUrl: descriptor.keyPageUrl,
    verifies: true,
  };
}

/** One status word for every provider. Pending work names what actually happens:
 * a vendor check for verifying providers, a local save for the others. */
export function apiKeyCardStatus(
  state: {
    readonly connected: boolean;
    readonly pending: boolean;
    readonly readFailed: boolean;
  },
  provider: Pick<ApiKeyCardProvider, 'verifies'>,
): string {
  if (state.readFailed) return t('apiKeyCard.readFailed');
  if (state.pending)
    return t(provider.verifies ? 'apiKeyCard.checking' : 'apiKeyCard.saving');
  return t(
    state.connected ? 'apiKeyCard.connected' : 'apiKeyCard.disconnected',
  );
}
