import { StyleSheet, View } from 'react-native';
import { AvatarSymbol } from '../assistantAppearance/AppearanceEditor';
import { useAssistantAppearance } from '../assistantAppearance/AssistantAppearanceProvider';
import type { AssistantAppearance } from '../assistantAppearance/appearance';
import { defaultAssistantName } from '../assistantAppearance/appearance';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Call identity comes from saved preferences, never the mockup's sample name. */
export function VoiceCallIdentity({ compact = false }: { compact?: boolean }) {
  const appearance = useAssistantAppearance();
  if (!appearance?.ready) return null;
  return <SavedVoiceCallIdentity value={appearance.value} compact={compact} />;
}

/** Pure presentation also enables explicitly synthetic, audio-free native UI fixtures. */
export function SavedVoiceCallIdentity({
  value,
  compact = false,
}: {
  value: AssistantAppearance;
  compact?: boolean;
}) {
  const displayName = value.name ?? defaultAssistantName;
  return (
    <View
      // Preserve the avatar and name under the same native identity for geometry capture.
      collapsable={false}
      style={[styles.identity, compact && styles.compactIdentity]}
      testID="voice-call-identity"
    >
      <View style={[styles.disc, compact && styles.compactDisc]}>
        <View style={compact ? styles.compactAvatar : styles.avatar}>
          <AvatarSymbol avatar={value.avatar} />
        </View>
      </View>
      {compact ? (
        <AppText
          // The exact name node anchors geometry and touch even when UIKit repeats its label.
          testID="voice-call-assistant-name"
          accessibilityRole="header"
          // Two lines keep a 200% compact name inside the fixed call shell.
          accessibilityLabel={displayName}
          maxFontSizeMultiplier={2}
          numberOfLines={2}
          ellipsizeMode="tail"
          style={[styles.name, styles.compactName]}
        >
          {displayName}
        </AppText>
      ) : (
        <AppText
          testID="voice-call-assistant-name"
          accessibilityRole="header"
          // eslint-disable-next-line orot-design/no-dynamic-type-clamping -- 34pt display name; 1.5x (51pt) already exceeds body text at 200% and keeps it inside a 320pt call screen.
          maxFontSizeMultiplier={1.5}
          style={styles.name}
        >
          {displayName}
        </AppText>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  identity: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: appSpacing.xxl,
    maxWidth: '100%',
  },
  compactIdentity: { gap: appSpacing.sm },
  compactDisc: { width: 64, height: 64, borderRadius: appRadii.full },
  compactAvatar: { transform: [{ scale: 1.25 }] },
  compactName: { fontSize: appFontSizes.title2 },
  disc: {
    width: 112,
    height: 112,
    borderRadius: appRadii.full,
    backgroundColor: appColors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: { transform: [{ scale: 2 }] },
  name: {
    flexShrink: 1,
    maxWidth: '100%',
    fontSize: appFontSizes.pageTitle,
    fontWeight: '700',
    textAlign: 'center',
    color: appColors.text,
  },
});
