import { AppText as Text } from '../../layout/AppText';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppButton as Button } from '../../layout/AppButton';
import { appColors } from '../../layout/appColors';
import { t } from '../../i18n';
import { providerSelectionText } from './text';
import type { ChatGPTAccountSetup } from './types';
import SettingsAccountsPanels from './SettingsAccountsPanels';
import { appSpacing } from '../../layout/appSpacing';
import { appRadii } from '../../layout/appRadii';

interface ChatGPTAccountSetupCardProps {
  readonly setup: ChatGPTAccountSetup;
}

export default function ChatGPTAccountSetupCard({
  setup,
}: ChatGPTAccountSetupCardProps) {
  if (setup.presentation === 'settings-accounts') {
    return <SettingsAccountsPanels setup={setup} />;
  }

  const selectedAccountIndex = setup.accounts.findIndex(
    account => account.issuedClientID === setup.selectedAccountID,
  );
  const selectedAccount = setup.accounts[selectedAccountIndex];
  const selectedAccountCanLoadModels =
    selectedAccount !== undefined &&
    !selectedAccount.requiresSignIn &&
    selectedAccount.hasDirectPlanAccess;
  const isProviderSettings = setup.presentation === 'settings-provider';

  return (
    <View style={styles.container} testID="chatgpt-account-setup">
      <Text style={styles.heading}>{providerSelectionText.remoteHeading}</Text>
      <Text>{providerSelectionText.remotePrivacy}</Text>
      {setup.statusMessage ? (
        <Text
          accessibilityRole={setup.statusIsError ? 'alert' : undefined}
          style={setup.statusIsError ? styles.error : undefined}
          testID="chatgpt-account-status"
        >
          {setup.statusMessage}
        </Text>
      ) : null}
      {setup.accounts.map((account, index) => {
        const selected = account.issuedClientID === setup.selectedAccountID;
        const status = account.requiresSignIn
          ? providerSelectionText.chatGPTAccountSignedOut
          : account.hasDirectPlanAccess
            ? providerSelectionText.chatGPTAccountSignedIn
            : providerSelectionText.chatGPTAccountMissingScope;
        return (
          <Pressable
            key={account.issuedClientID}
            accessibilityRole="radio"
            accessibilityState={{ disabled: setup.busy, selected }}
            disabled={setup.busy}
            onPress={() => setup.onAccountSelected(account.issuedClientID)}
            style={[styles.account, selected && styles.selectedAccount]}
            testID={`chatgpt-account-${index}`}
          >
            <Text style={styles.accountTitle}>
              {providerSelectionText.chatGPTAccountName(index + 1)}
            </Text>
            <Text>{status}</Text>
          </Pressable>
        );
      })}
      {selectedAccount &&
      !selectedAccount.requiresSignIn &&
      !isProviderSettings ? (
        // The numbered label keeps the sign-out target clear when several accounts are saved.
        <Button
          disabled={setup.busy}
          onPress={() => setup.onSignOut(selectedAccount.issuedClientID)}
          testID="chatgpt-account-sign-out"
          title={
            setup.signingOut
              ? providerSelectionText.chatGPTSigningOut(
                  selectedAccountIndex + 1,
                )
              : providerSelectionText.chatGPTSignOutAccount(
                  selectedAccountIndex + 1,
                )
          }
        />
      ) : null}
      {setup.signingIn ? (
        <Button
          onPress={setup.onCancelSignIn}
          testID="chatgpt-cancel-sign-in"
          title={providerSelectionText.chatGPTCancelLogin}
        />
      ) : isProviderSettings ? (
        <>
          {/* Catalog reads are allowed here; authentication changes stay on the account screen. */}
          {selectedAccountCanLoadModels ? (
            <Button
              disabled={setup.busy || setup.actionDisabled}
              onPress={setup.onAction}
              testID="settings-provider-load-models"
              title={providerSelectionText.chatGPTLoadModels}
            />
          ) : null}
          <Button
            disabled={setup.busy || !setup.onOpenAccounts}
            onPress={() => setup.onOpenAccounts?.()}
            testID="settings-provider-manage-accounts"
            title={t('settings.accounts')}
          />
        </>
      ) : (
        <Button
          disabled={setup.busy || setup.actionDisabled}
          onPress={setup.onAction}
          testID="chatgpt-account-action"
          title={setup.actionTitle}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: appSpacing.compact,
    padding: appSpacing.lg,
    borderRadius: appRadii.md,
    backgroundColor: appColors.surface,
  },
  heading: { color: appColors.text, fontWeight: '600' },
  error: { color: appColors.danger },
  account: {
    gap: appSpacing.xs,
    padding: appSpacing.md,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
  },
  selectedAccount: { borderColor: appColors.primary, borderWidth: 2 },
  accountTitle: { color: appColors.text, fontWeight: '600' },
});
