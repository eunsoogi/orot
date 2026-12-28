import { View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import {
  attachedFileLabel,
  type ConversationAttachedFile,
} from './conversationAttachedFile';
import { styles } from './ConversationScreen.styles';

/** The file a question was about. It is a label only: the file is gone. */
export function ConversationAttachedFileName({
  file,
}: {
  readonly file: ConversationAttachedFile;
}) {
  const label = attachedFileLabel({
    name: file.name,
    isPdf: file.mediaType === 'application/pdf',
  });
  return (
    <View
      accessible
      accessibilityLabel={label}
      style={styles.attachedFile}
      testID="conversation-attached-file"
    >
      <AppSymbol name="doc.text" color={appColors.onPrimary} size={18} />
      <Text
        ellipsizeMode="middle"
        numberOfLines={1}
        style={styles.attachedFileName}
      >
        {label}
      </Text>
    </View>
  );
}
