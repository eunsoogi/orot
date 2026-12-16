import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { GlassIconButton } from '../layout/GlassIconButton';
import { PageHeading } from '../layout/PageHeading';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';

/** "식단" with "내보내기" left of "+" when the Duo rail does not carry them (DESIGN_SPEC 5.1). */
export function DietHomeHeader({
  busy,
  showsAdd,
  onAdd,
  showsExport,
  selectionActions,
  canExport,
  onExport,
  focusKey,
}: {
  readonly busy: boolean;
  readonly showsAdd: boolean;
  readonly onAdd: () => void;
  readonly showsExport: boolean;
  readonly selectionActions?: readonly NavigationRouteAction[];
  readonly canExport: boolean;
  readonly onExport: () => void;
  /** Moves VoiceOver to "식단" when the undo bar leaves (#3388). */
  readonly focusKey?: string | null;
}) {
  return (
    <View style={styles.header} testID="diet-home-title-row">
      <PageHeading
        accessibilityFocusKey={focusKey}
        style={styles.title}
        testID="diet-title"
      >
        {t('diet.title')}
      </PageHeading>
      <View style={styles.actions}>
        {selectionActions?.map(action => (
          <GlassIconButton
            key={action.id}
            accessibilityHint={action.accessibilityHint}
            accessibilityLabel={action.accessibilityLabel ?? action.label}
            accessibilityRole="button"
            accessibilityState={{
              disabled: action.disabled,
              busy: action.busy,
            }}
            disabled={action.disabled}
            onPress={action.onPress}
            style={styles.button}
            symbolName={action.systemImageName ?? 'xmark'}
            testID={action.testID}
          />
        ))}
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
  // Identical title width and 44-point minimum in normal and export modes.
  // The shared title starts at the page inset like Records and Settings.
  // The minimum belongs to the touch targets, not the title line.
  header: {
    minHeight: 44,
    justifyContent: 'flex-start',
    paddingEnd: 132 + 3 * appSpacing.sm,
  },
  title: { flexShrink: 1 },
  actions: {
    position: 'absolute',
    end: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  button: { borderRadius: appRadii.full, height: 44, width: 44 },
});
