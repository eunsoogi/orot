import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { PageHeading } from '../../layout/PageHeading';
import { appFontSizes } from '../../layout/appTypography';

/** The source page title. Records opens the page as a full screen and uses
 * the shared Settings page title; Conversation keeps its source heading.
 * The layout receipt starts the source read in both cases. */
export function EvidenceSourceHeading({
  page,
  onLayout,
  measurement = false,
}: {
  readonly page: boolean;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly measurement?: boolean;
}) {
  if (page)
    return (
      <View onLayout={onLayout}>
        <PageHeading
          testID={measurement ? undefined : 'ai-feature-source-heading'}
        >
          {t('sourceDisplay.inspect')}
        </PageHeading>
      </View>
    );
  return (
    <Text
      accessibilityRole="header"
      onLayout={onLayout}
      testID="ai-feature-source-heading"
      style={styles.heading}
    >
      {t('sourceDisplay.inspect')}
    </Text>
  );
}

const styles = StyleSheet.create({
  // Match the selected reference title without overriding system text scaling or its existing weight.
  heading: { fontSize: appFontSizes.pageTitle, fontWeight: '700' },
});
