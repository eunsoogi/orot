import { Image, StyleSheet, useColorScheme } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';
import type { ProviderMarkSource } from '../apiKey/apiKeyCardProvider';

/** Unmodified official provider identification, with artwork proportions and clear
 * space preserved. Without approved artwork a neutral key symbol stands in, so no
 * provider is shown with an improvised logo. The name comes from the section header. */
export function ProviderMark({ mark }: { readonly mark?: ProviderMarkSource }) {
  const dark = useColorScheme() === 'dark';
  if (!mark) return <AppSymbol name="key.fill" color={appColors.primary} />;
  return (
    <Image
      accessible={false}
      resizeMode="contain"
      style={styles.mark}
      source={dark ? mark.dark : mark.light}
    />
  );
}
const styles = StyleSheet.create({ mark: { width: 44, height: 44 } });
