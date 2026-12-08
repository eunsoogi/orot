import { ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { ClassificationEdgeAction } from './ClassificationEdgeAction';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export type ClassificationResultField = {
  readonly label: string;
  readonly value: string;
};

/** Each field wraps in one surface. Only overflow scrolls, never another page. */
export function ClassificationResultDetail({
  fields,
  top,
  sideStart,
  bottom,
  back,
}: {
  readonly fields: readonly ClassificationResultField[];
  readonly top: number;
  readonly sideStart?: number;
  readonly bottom: number;
  readonly back: () => void;
}) {
  return (
    <View
      style={[
        styles.panel,
        sideStart === undefined
          ? styles.stacked
          : [styles.side, { left: sideStart }],
        { top, bottom },
      ]}
      testID="classification-result-reader"
    >
      <ClassificationEdgeAction
        direction="left"
        testID="classification-detail-back"
        label={t('medicalAppointments.backToResults')}
        onPress={back}
      />
      <ScrollView
        style={styles.viewport}
        contentContainerStyle={styles.fields}
        alwaysBounceVertical={false}
        testID="classification-detail-fields"
      >
        {fields.map(({ label, value }, index) => (
          <View key={label} style={styles.field}>
            <AppText
              style={styles.label}
              testID={`classification-detail-label-${index}`}
            >
              {label}
            </AppText>
            <AppText
              style={styles.value}
              testID={`classification-detail-value-${index}`}
            >
              {value}
            </AppText>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  stacked: { width: '100%', maxWidth: 520, alignSelf: 'center' },
  side: { right: 0 },
  viewport: { flex: 1, minWidth: 0, alignSelf: 'stretch' },
  fields: {
    gap: appSpacing.sm,
    paddingHorizontal: appSpacing.sm,
    paddingBottom: appSpacing.sm,
  },
  field: { gap: appSpacing.micro },
  label: {
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
    color: appColors.secondary,
  },
  value: {
    fontSize: appFontSizes.headline,
    lineHeight: appLineHeights.callout,
  },
});
