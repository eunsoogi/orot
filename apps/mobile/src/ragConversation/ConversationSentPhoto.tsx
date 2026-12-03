import { createContext, useContext, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { ConversationPhotoViewer } from './ConversationPhotoViewer';
import { styles as screen } from './ConversationScreen.styles';

export const CompactConversationPhotoPreview = createContext(false);

/** Pixels have already been bound to this row by the mounted route. */
export function ConversationSentPhoto({
  uri,
}: {
  readonly uri: string | readonly string[];
}) {
  const compact = useContext(CompactConversationPhotoPreview);
  const previews = (typeof uri === 'string' ? [uri] : uri).map(
    (photo, index) => (
      <SentThumbnail key={index} uri={photo} compact={compact} />
    ),
  );
  // The pending composer companion keeps a full group in one row on a narrow screen.
  return compact ? (
    <View style={styles.compactGroup}>{previews}</View>
  ) : (
    <>{previews}</>
  );
}

function SentThumbnail({
  uri,
  compact,
}: {
  readonly uri: string;
  readonly compact: boolean;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('ragConversation.photo.openFullScreen')}
        onPress={() => setOpened(true)}
        style={compact ? undefined : screen.userMessagePosition}
        testID="conversation-sent-photo-open"
      >
        <Image
          accessibilityRole="image"
          accessibilityLabel={t('ragConversation.photo.preview')}
          source={{ uri }}
          style={compact ? styles.compactThumbnail : styles.thumbnail}
          resizeMode="cover"
          testID="conversation-sent-photo-image"
        />
      </Pressable>
      {opened ? (
        <ConversationPhotoViewer
          photoURI={uri}
          onClose={() => setOpened(false)}
        />
      ) : null}
    </>
  );
}
const styles = StyleSheet.create({
  compactGroup: { flexDirection: 'row', gap: 6, alignSelf: 'flex-end' },
  compactThumbnail: { width: 64, height: 52, borderRadius: 12 },
  thumbnail: { width: 180, maxWidth: '100%', height: 140, borderRadius: 12 },
});
