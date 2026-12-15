import { View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';

/**
 * The app-written list of Conversation photos a possibility result used. The
 * model cannot cite these photos, so the app itself names each one by its
 * attachment label, which is not an exam date, with how many were used.
 */
export function ConversationPhotosUsed({
  lines,
  labelStyle,
}: {
  readonly lines?: readonly string[];
  readonly labelStyle?: object;
}) {
  if (!lines?.length) return null;
  return (
    <View testID="disease-conversation-photos-used">
      <Text accessibilityRole="header" style={labelStyle}>
        {t('evidenceSource.usedConversationPhotosHeading')}
      </Text>
      {lines.map((line, index) => (
        <Text key={line} testID={`disease-conversation-photo-${index}`}>
          • {line}
        </Text>
      ))}
      <Text>{t('evidenceSource.usedConversationPhotosNote')}</Text>
    </View>
  );
}
