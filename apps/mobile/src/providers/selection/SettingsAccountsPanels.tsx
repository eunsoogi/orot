import { AdaptiveColumns } from '../../layout/AdaptiveColumns';
import { AccountConnectionActions } from './AccountConnectionActions';
import { providerSettingsStyles } from '../../layout/providerSettingsPresentation';
import { ProviderKeyIcon } from '../apiKey/ProviderKeyIcon';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { Pressable, StyleSheet, View } from 'react-native';
import { providerSelectionText } from './text';
import type { ChatGPTAccountSetup } from './types';
import { t } from '../../i18n';
import { ProviderUsageSection } from '../ProviderUsageSection';
import { ProviderAccountHelp } from '../ProviderAccountHelp';
import { appSpacing } from '../../layout/appSpacing';

/** Each card contains sibling selection and auth targets, never nested pressables. */
export default function SettingsAccountsPanels({
  setup,
}: {
  readonly setup: ChatGPTAccountSetup;
}) {
  const connected = setup.accounts.some(
    account =>
      account.issuedClientID === setup.selectedAccountID &&
      !account.requiresSignIn &&
      account.hasDirectPlanAccess,
  );
  return (
    <View style={styles.container} testID="chatgpt-account-setup">
      <AdaptiveColumns
        primary={
          <View style={styles.pageSections}>
            <View style={styles.panel} testID="subscription-account-section">
              <View style={styles.content}>
                <View style={styles.panel} testID="settings-accounts-list">
                  {setup.statusMessage ? (
                    <Text
                      accessibilityRole={
                        setup.statusIsError ? 'alert' : undefined
                      }
                      style={setup.statusIsError ? styles.error : undefined}
                      testID="chatgpt-account-status"
                    >
                      {setup.statusMessage}
                    </Text>
                  ) : null}
                  {setup.accounts.map((account, index) => {
                    const selected =
                      account.issuedClientID === setup.selectedAccountID;
                    const status = account.requiresSignIn
                      ? providerSelectionText.chatGPTAccountSignedOut
                      : account.hasDirectPlanAccess
                        ? providerSelectionText.chatGPTAccountSignedIn
                        : providerSelectionText.chatGPTAccountMissingScope;

                    return (
                      <View
                        key={account.issuedClientID}
                        style={providerSettingsStyles.option}
                        testID={`chatgpt-account-card-${index}`}
                      >
                        <Pressable
                          accessibilityRole="radio"
                          accessibilityState={{
                            disabled: setup.busy,
                            selected,
                          }}
                          disabled={setup.busy}
                          onPress={() =>
                            setup.onAccountSelected(account.issuedClientID)
                          }
                          style={styles.account}
                          testID={`chatgpt-account-${index}`}
                        >
                          <View style={providerSettingsStyles.icon}>
                            <ProviderKeyIcon />
                          </View>
                          <View style={styles.accountCopy}>
                            <Text style={styles.accountTitle}>
                              {providerSelectionText.chatGPTAccountName(
                                index + 1,
                              )}
                            </Text>
                            <Text>{status}</Text>
                          </View>
                        </Pressable>
                        {selected ? (
                          <AccountConnectionActions setup={setup} />
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              </View>
              {setup.accounts.length === 0 ||
              (setup.signingIn &&
                !setup.accounts.some(
                  account => account.issuedClientID === setup.selectedAccountID,
                )) ? (
                <View
                  style={providerSettingsStyles.option}
                  testID="chatgpt-empty-account-card"
                >
                  <Text style={styles.accountCopy}>{setup.actionTitle}</Text>
                  <AccountConnectionActions setup={setup} />
                </View>
              ) : null}
            </View>
            {connected ? <ProviderUsageSection provider="chatgpt" /> : null}
            <ProviderAccountHelp
              provider="OpenAI"
              lines={[
                {
                  key: 'privacy',
                  text: providerSelectionText.remotePrivacy,
                  testID: 'chatgpt-account-privacy',
                },
              ]}
              link={{
                url: 'https://openai.com/policies/privacy-policy/',
                label: t('settings.privacyPolicy'),
                testID: 'chatgpt-account-privacy-policy',
              }}
            />
          </View>
        }
        testID="settings-accounts-panels"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: appSpacing.compact,
    padding: 0,
  },
  content: { flex: 1, minWidth: 0, gap: appSpacing.md },
  accountCopy: { flex: 1, minWidth: 0, gap: appSpacing.xs },
  panel: { gap: appSpacing.compact, minWidth: 0 },
  pageSections: { gap: appSpacing.md },
  error: { color: appColors.danger },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
    flex: 1,
    minWidth: 0,
    minHeight: 44,
  },
  accountTitle: { color: appColors.text, fontWeight: '600' },
});
