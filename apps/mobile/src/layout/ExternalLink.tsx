import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol } from './AppSymbol';
import { AppText as Text } from './AppText';
import { appColors } from './appColors';
import { appSpacing } from './appSpacing';

/** Hands one public HTTPS page to the system browser. Only the given URL crosses the
 * OS boundary; no credential or app content is attached, and nothing else is opened. */
export function ExternalLink({
  url,
  label,
  hint,
  testID,
}: {
  readonly url: string;
  readonly label: string;
  readonly hint: string;
  readonly testID?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const locked = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const open = async () => {
    // Repeated taps while the OS hands off would open duplicate browser pages.
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (!url.startsWith('https://')) throw new Error('insecure');
      await Linking.openURL(url);
    } catch {
      // Do not surface native error payloads, which may contain private context.
      if (mounted.current) setFailed(true);
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <View style={styles.container}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityState={{ disabled: busy, busy }}
        disabled={busy}
        onPress={() => {
          open();
        }}
        style={styles.link}
        testID={testID}
      >
        <View style={styles.caption}>
          <Text style={styles.label}>{label}</Text>
          <AppSymbol name="arrow.up.right" color={appColors.primaryText} />
        </View>
      </Pressable>
      {failed ? (
        <Text accessibilityRole="alert">{t('apiKeyCard.linkFailed')}</Text>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  container: { gap: appSpacing.sm },
  link: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: appSpacing.compact,
  },
  // Keep the glyph decorative and leave the localized link name on the touch target.
  caption: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.xs,
  },
  label: {
    color: appColors.primaryText,
    flexShrink: 1,
    textDecorationLine: 'underline',
  },
});
