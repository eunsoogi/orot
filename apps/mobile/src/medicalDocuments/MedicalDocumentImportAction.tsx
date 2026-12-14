import { Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import {
  RecordsEntryActionContent,
  recordsEntryActionStyles,
} from '../layout/RecordsEntryActionContent';

interface MedicalDocumentImportActionProps {
  readonly opening: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly showDivider?: boolean;
  readonly compact?: boolean;
  readonly source?: 'files' | 'photos';
}

/** Keeps document import in the Records body instead of duplicating it in navigation actions. */
export function MedicalDocumentImportAction({
  opening,
  disabled,
  onPress,
  showDivider = false,
  compact = false,
  source = 'files',
}: MedicalDocumentImportActionProps) {
  // Keep the source-specific name stable when the picker status description changes.
  const label = t(
    source === 'photos'
      ? 'medicalDocument.import.photos'
      : 'medicalDocument.import.title',
  );
  const summary = t(
    opening
      ? source === 'photos'
        ? 'medicalDocument.import.photosOpening'
        : 'medicalDocument.import.opening'
      : source === 'photos'
        ? 'medicalDocument.import.photosSummary'
        : 'medicalDocument.import.summary',
  );
  const symbol = source === 'photos' ? 'photo' : 'doc.text';
  const content = compact ? (
    <>
      <AppSymbol name={symbol} color={appColors.primaryText} />
      <View style={recordsEntryActionStyles.copy}>
        <Text style={styles.compactTitle}>
          {t(
            source === 'photos'
              ? 'records.importPhotos'
              : 'records.importFiles',
          )}
        </Text>
        {opening ? (
          <Text style={recordsEntryActionStyles.summary}>{summary}</Text>
        ) : null}
      </View>
    </>
  ) : (
    <RecordsEntryActionContent
      symbol={symbol}
      title={label}
      summary={summary}
    />
  );
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityHint={compact ? summary : undefined}
      accessibilityState={{ busy: opening, disabled }}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[
        compact ? styles.compact : recordsEntryActionStyles.row,
        showDivider && recordsEntryActionStyles.divider,
        disabled && styles.disabled,
      ]}
      testID={
        source === 'photos'
          ? 'records-import-medical-photo'
          : 'records-import-medical-document'
      }
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  compact: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: 'row',
    gap: appSpacing.tight,
    alignItems: 'center',
  },
  compactTitle: {
    flexShrink: 1,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  disabled: { opacity: 0.55 },
});
