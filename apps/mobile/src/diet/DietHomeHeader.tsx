import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { GlassIconButton } from '../layout/GlassIconButton';
import { PageHeading } from '../layout/PageHeading';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';

/** "식단" with "내보내기" left of "+" when the Duo rail does not carry them (DESIGN_SPEC 5.1). */
export function DietHomeHeader({
  busy,
  showsAdd,
  onAdd,
  showsExport,
  canExport,
  onExport,
  focusKey,
}: {
  readonly busy: boolean;
  readonly showsAdd: boolean;
  readonly onAdd: () => void;
  readonly showsExport: boolean;
  readonly canExport: boolean;
  readonly onExport: () => void;
  /** Moves VoiceOver to "식단" when the undo bar leaves (#3388). */
  readonly focusKey?: string | null;
}) {
  return (
    <View style={styles.header}>
      <PageHeading
        accessibilityFocusKey={focusKey}
        style={styles.title}
        testID="diet-title"
      >
        {t('diet.title')}
      </PageHeading>
      <View style={styles.actions}>
        {showsExport ? (
          <GlassIconButton
            accessibilityHint={t('diet.export.selectHint')}
            accessibilityLabel={t('diet.export.selectLabel')}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canExport }}
            disabled={!canExport}
            onPress={onExport}
            style={styles.button}
            symbolName="square.and.arrow.up"
            testID="diet-export-select"
          />
        ) : null}
        {showsAdd ? (
          <GlassIconButton
            accessibilityLabel={t('diet.addPhotoLabel')}
            accessibilityRole="button"
            accessibilityState={{ busy }}
            disabled={busy}
            onPress={onAdd}
            // The native control has no intrinsic size; Yoga would collapse it to 0×0.
            style={styles.button}
            symbolName="plus"
            testID="diet-add"
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
    justifyContent: 'space-between',
  },
  title: { flexShrink: 1 },
  actions: { flexDirection: 'row', gap: appSpacing.sm },
  button: { borderRadius: appRadii.full, height: 44, width: 44 },
});
