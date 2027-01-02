import { t } from '../../i18n';
import { ProviderAccountHelp } from '../ProviderAccountHelp';
import type { ApiKeyCardProvider } from './apiKeyCardProvider';

/** Keep the official key-page action below the shared connection controls. */
export function ApiKeyCardNotes({
  provider,
  testID,
}: {
  readonly provider: ApiKeyCardProvider;
  readonly testID: string;
}) {
  return (
    <ProviderAccountHelp
      provider={provider.displayName}
      lines={[]}
      link={{
        url: provider.keyPageUrl,
        label: t('apiKeyCard.keyPage'),
        testID: `${testID}-key-page`,
      }}
    />
  );
}
