import { t } from '../../i18n';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { AppButton as Button } from '../../layout/AppButton';
import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';
import { providerSettingsStyles as styles } from '../../layout/providerSettingsPresentation';
import { ApiKeyAccountHeader } from '../apiKey/ApiKeyAccountHeader';
import type { ApiKeyCardProvider } from '../apiKey/apiKeyCardProvider';
import { OpenAIProviderMark } from './OpenAIProviderMark';

/** Compact mode of the shared API-key account header for the model tabs. The model
 * list is the subject there, so the key form and disclosures stay in Settings, which
 * the expanded header links to; model selection shows consent and cost itself. */
export function ApiCatalogAccount({
  provider,
  icon,
  connected,
  busy,
  refresh,
  refreshLabel,
  testIDPrefix,
  titleBadge,
  onOpenAccounts,
}: {
  readonly provider: Pick<ApiKeyCardProvider, 'displayName'>;
  /** The OpenAI voice and calendar tabs keep the main-branch logo until #3359 decides
   * it; the registry API-key panels in the language and calendar tabs pass the key icon. */
  readonly icon?: ReactNode;
  readonly connected: boolean;
  readonly busy: boolean;
  /** Absent when the screen cannot reload this catalog; the button is then disabled. */
  readonly refresh?: () => void;
  readonly refreshLabel: string;
  readonly testIDPrefix: string;
  readonly titleBadge?: string;
  readonly onOpenAccounts?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const blocked = busy || !connected || !refresh;
  return (
    <View style={styles.catalogContent}>
      <ApiKeyAccountHeader
        provider={provider}
        icon={icon ?? <OpenAIProviderMark />}
        status={t(
          connected ? 'apiKeyCard.connected' : 'apiKeyCard.disconnected',
        )}
        testID={`${testIDPrefix}-account`}
        badge={titleBadge}
        details={{
          expanded,
          onToggle: () => setExpanded(value => !value),
          testID: `${testIDPrefix}-account-details`,
        }}
        trailing={
          <View
            pointerEvents="box-none"
            style={styles.catalogActionLane}
            testID={`${testIDPrefix}-account-action-lane`}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={refreshLabel}
              accessibilityState={{ busy, disabled: blocked }}
              style={styles.action}
              testID={`${testIDPrefix}-model-refresh`}
              disabled={blocked}
              onPress={() => {
                refresh?.();
              }}
            >
              <AppSymbol
                name="arrow.triangle.2.circlepath"
                size={18}
                color={appColors.primary}
              />
            </Pressable>
          </View>
        }
      />
      {expanded ? (
        <Button
          title={t('apiKeyCard.manage')}
          variant="text"
          onPress={onOpenAccounts}
          disabled={!onOpenAccounts}
          testID={`${testIDPrefix}-open-accounts`}
        />
      ) : null}
    </View>
  );
}
