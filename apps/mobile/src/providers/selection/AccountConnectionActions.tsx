import { t } from '../../i18n';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import { providerSettingsStyles } from '../../layout/providerSettingsPresentation';
import { appColors } from '../../layout/appColors';
import { providerSelectionText as copy } from './text';
import type { ChatGPTAccountSetup } from './types';
import { presentConfirmation } from '../../ui/confirmDialog';

/** Confirmation captures its target but rechecks live state before credential removal. */
export function AccountConnectionActions({
  setup,
}: {
  readonly setup: ChatGPTAccountSetup;
}) {
  const current = useRef(setup);
  current.current = setup;
  const mounted = useRef(true);
  const confirming = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const index = setup.accounts.findIndex(
    account => account.issuedClientID === setup.selectedAccountID,
  );
  const account = setup.accounts[index];
  const canSignOut = account && !account.requiresSignIn;
  const ready = canSignOut && account.hasDirectPlanAccess;
  const confirm = () => {
    if (!account || setup.busy || confirming.current) return;
    confirming.current = true;
    const id = account.issuedClientID;
    let resolved = false;
    const finish = (approved: boolean) => {
      if (resolved) return;
      resolved = true;
      confirming.current = false;
      const latest = current.current;
      if (
        approved &&
        mounted.current &&
        !latest.busy &&
        latest.selectedAccountID === id &&
        latest.accounts.some(
          item => item.issuedClientID === id && !item.requiresSignIn,
        )
      ) {
        latest.onSignOut(id);
      }
    };
    presentConfirmation(
      copy.chatGPTSignOutAccount(index + 1),
      t('modelSettings.logoutConfirmation'),
      [
        {
          text: t('modelSettings.cancel'),
          style: 'cancel',
          onPress: () => finish(false),
        },
        {
          text: t('modelSettings.logout'),
          style: 'destructive',
          onPress: () => finish(true),
        },
      ],
      { cancelable: true, onDismiss: () => finish(false) },
    );
  };
  return (
    <View style={styles.actions} testID="settings-accounts-actions">
      {canSignOut && !setup.signingIn ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            setup.signingOut
              ? copy.chatGPTSigningOut(index + 1)
              : copy.chatGPTSignOutAccount(index + 1)
          }
          accessibilityState={{ disabled: setup.busy, busy: setup.signingOut }}
          disabled={setup.busy}
          onPress={confirm}
          testID="chatgpt-account-sign-out"
          style={providerSettingsStyles.action}
        >
          <AppSymbol
            name="rectangle.portrait.and.arrow.right"
            size={18}
            color={appColors.primary}
          />
        </Pressable>
      ) : null}
      {setup.signingIn ||
      (!ready && !(setup.accounts.length > 0 && !account)) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            setup.signingIn ? copy.chatGPTCancelLogin : setup.actionTitle
          }
          accessibilityState={{
            disabled: !setup.signingIn && (setup.busy || setup.actionDisabled),
            busy: setup.signingIn,
          }}
          disabled={!setup.signingIn && (setup.busy || setup.actionDisabled)}
          onPress={setup.signingIn ? setup.onCancelSignIn : setup.onAction}
          testID={
            setup.signingIn
              ? 'chatgpt-cancel-sign-in'
              : 'chatgpt-account-action'
          }
          style={providerSettingsStyles.action}
        >
          <AppSymbol
            name={setup.signingIn ? 'xmark' : 'person.crop.circle.badge.plus'}
            size={18}
            color={appColors.primary}
          />
        </Pressable>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  actions: { width: 44, justifyContent: 'center', alignItems: 'center' },
});
