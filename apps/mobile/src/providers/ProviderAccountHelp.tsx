import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { ExternalLink } from '../layout/ExternalLink';
import { appSpacing } from '../layout/appSpacing';
import { providerSettingsStyles } from '../layout/providerSettingsPresentation';

/** An external account's help stays below its controls, independent of connection state. */
export function ProviderAccountHelp({
  provider,
  lines,
  link,
}: {
  readonly provider: string;
  readonly lines: readonly {
    readonly key: string;
    readonly text: string;
    readonly testID: string;
  }[];
  readonly link: {
    readonly url: string;
    readonly label: string;
    readonly testID: string;
  };
}) {
  return (
    <View style={styles.help} testID="provider-account-help">
      {lines.map(line => (
        <AppText
          key={line.key}
          style={providerSettingsStyles.detail}
          testID={line.testID}
        >
          {line.text}
        </AppText>
      ))}
      <ExternalLink
        {...link}
        hint={t('apiKeyCard.keyPageHint', { provider })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  help: { gap: appSpacing.sm, paddingHorizontal: appSpacing.md },
});
