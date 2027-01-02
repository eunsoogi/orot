import type { ReactNode, RefObject } from 'react';
import {
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type HostInstance,
} from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { AppPill } from '../../layout/AppPill';
import { appSpacing } from '../../layout/appSpacing';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import { appTypography } from '../../layout/appTypography';
import {
  CheckboxIndicator,
  type CheckboxValue,
} from '../../layout/CheckboxIndicator';
import { settingsInsetListSurface } from '../../routes/settingsListColors';
import { SettingsListRowFrame } from '../../routes/SettingsListRowFrame';

/** Large text puts what stands at the end of a row under its start. */
export const useStackedConsentRows = () =>
  useWindowDimensions().fontScale > 1.3;

/** The settings group of consent rows, with the one line that belongs to it. */
export function ConsentGroup({
  caption,
  children,
  testID,
}: {
  readonly caption?: { readonly text: string; readonly testID: string };
  readonly children: ReactNode;
  readonly testID?: string;
}) {
  return (
    <View style={styles.group}>
      <View style={settingsInsetListSurface} testID={testID}>
        {children}
      </View>
      {caption ? (
        <Text style={styles.caption} testID={caption.testID}>
          {caption.text}
        </Text>
      ) : null}
    </View>
  );
}

interface ConsentCheckboxProps {
  readonly checked: CheckboxValue;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
  readonly testID: string;
}

function ConsentCheckbox({
  accessibilityLabel,
  checked,
  children,
  disabled = false,
  inline = true,
  onToggle,
  testID,
}: ConsentCheckboxProps & {
  readonly accessibilityLabel: string;
  readonly inline?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onToggle}
      style={[styles.checkbox, inline && styles.inline]}
      testID={testID}
    >
      <CheckboxIndicator checked={checked} compact disabled={disabled} />
      {children}
    </Pressable>
  );
}

/** One tick for every row of the sheet. */
export function ConsentAllRow(props: ConsentCheckboxProps) {
  const title = t('inferenceDisclosure.all');
  return (
    <SettingsListRowFrame last>
      <ConsentCheckbox {...props} accessibilityLabel={title}>
        <Text style={styles.allTitle}>{title}</Text>
      </ConsentCheckbox>
    </SettingsListRowFrame>
  );
}

/**
 * The one row of a consent, on the sheet of a save and in the settings. Its full text
 * opens from a control of its own, so reading never changes the tick.
 */
export function ConsentItemRow({
  detailRef,
  last,
  onOpen,
  testID,
  title,
  ...checkbox
}: ConsentCheckboxProps & {
  readonly detailRef?: RefObject<HostInstance | null>;
  readonly last: boolean;
  readonly onOpen: () => void;
  readonly title: string;
}) {
  const stacked = useStackedConsentRows();
  const required = t('inferenceDisclosure.required');
  return (
    <SettingsListRowFrame last={last} style={stacked && styles.stacked}>
      <ConsentCheckbox
        {...checkbox}
        accessibilityLabel={`${required}, ${title}`}
        inline={!stacked}
        testID={`${testID}-checkbox`}
      >
        <AppPill label={required} tone="filled" />
        <Text style={styles.title}>{title}</Text>
      </ConsentCheckbox>
      <Pressable
        accessibilityLabel={t('inferenceDisclosure.viewAllLabel', {
          item: title,
        })}
        accessibilityRole="button"
        onPress={onOpen}
        ref={detailRef}
        style={styles.detail}
        testID={`${testID}-detail`}
      >
        <Text style={styles.detailText}>
          {t('inferenceDisclosure.viewAll')}
        </Text>
        <AppSymbol color={appColors.secondary} name="chevron.right" size={12} />
      </Pressable>
    </SettingsListRowFrame>
  );
}

const styles = StyleSheet.create({
  group: { gap: appSpacing.sm },
  caption: {
    ...appTypography.footnote,
    color: appColors.secondary,
    paddingHorizontal: appSpacing.lg,
  },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  // The touch target of a control; the shared row frame owns the row itself.
  checkbox: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  inline: { flex: 1 },
  title: { ...appTypography.callout, flex: 1 },
  allTitle: { ...appTypography.bodyStrong, flex: 1 },
  detail: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: appSpacing.xs,
  },
  detailText: { ...appTypography.footnote, color: appColors.secondary },
});
