import type { ImageSourcePropType } from 'react-native';
import { t, type TranslationKey } from '../../i18n';
import type {
  ApiKeyProviderDescriptor,
  ApiKeyUnsupportedFeature,
} from './apiKeyProviderTypes';

/** Light and dark artwork for one provider logo. A provider without approved artwork
 * omits it and the card falls back to a neutral key symbol. */
export interface ProviderMarkSource {
  readonly light: ImageSourcePropType;
  readonly dark: ImageSourcePropType;
}

/** Display-only description of one API-key account card. It carries no storage or
 * routing behavior: the disclosure values are read from the same objects that
 * routing and consent read, so the card cannot describe a different recipient,
 * feature boundary or billing party than the one requests actually use. */
export interface ApiKeyCardProvider {
  readonly id: string;
  /** Section title. The card body never repeats it; screen readers get it from labels. */
  readonly displayName: string;
  /** Left empty for API key cards: they show the name and the key icon in every build. */
  readonly mark?: ProviderMarkSource;
  /** Public HTTPS page opened outside the app; no credential or content is attached. */
  readonly keyPageUrl: string;
  readonly recipient: string;
  /** An empty list hides the unsupported-feature line. */
  readonly unsupportedFeatures: readonly ApiKeyUnsupportedFeature[];
  readonly subscriptionProduct: string;
  readonly billingEntity: string;
  /** Vendor-term notices, one catalog key per line. */
  readonly notices: readonly TranslationKey[];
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
    recipient: descriptor.recipient,
    unsupportedFeatures: descriptor.unsupportedFeatures,
    subscriptionProduct: descriptor.subscriptionProduct,
    billingEntity: descriptor.billingEntity,
    notices: descriptor.connectionNotices,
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
