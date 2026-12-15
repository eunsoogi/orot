import { Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

const icons = {
  photos: 'photo',
  files: 'doc',
  recordings: 'waveform',
  materials: 'doc.text',
  health: 'heart',
} as const;

export function AttachmentMenuRow({
  source,
  title,
  reason,
  onPress,
}: {
  source: keyof typeof icons;
  title: string;
  reason?: string;
  onPress?: () => void;
}) {
  const disabled = !onPress || Boolean(reason);
  const color = disabled ? appColors.secondary : appColors.text;
  return (
    <Pressable
      testID={'attachment-choice-' + source}
      accessible
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={reason ? title + ', ' + reason : title}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View
        style={styles.badge}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <AppSymbol name={icons[source]} color={color} size={18} />
      </View>
      <View style={styles.copy}>
        <AppText style={[appTypography.body, { color }]}>{title}</AppText>
        {reason && (
          <AppText style={[appTypography.footnote, styles.reason]}>
            {reason}
          </AppText>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 48,
    paddingVertical: appSpacing.micro,
    flexDirection: 'row',
    gap: appSpacing.md,
    alignItems: 'center',
  },
  pressed: {
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.md,
  },
  badge: {
    width: 36,
    height: 36,
    borderRadius: appRadii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.border,
  },
  copy: { flexShrink: 1 },
  reason: { color: appColors.secondary },
});
