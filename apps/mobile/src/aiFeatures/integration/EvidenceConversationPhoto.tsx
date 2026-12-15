import { useEffect, useState, type ReactNode } from 'react';
import { Image, StyleSheet } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import type { EvidenceSourceDocument } from './evidenceSourceDocument';

/** A source route displays the original only while the admitted archive owns it. */
export function EvidenceConversationPhoto({
  document,
  children,
}: {
  document: EvidenceSourceDocument;
  children: ReactNode;
}) {
  const photo =
    document.sourceKind === 'conversation_evidence'
      ? document.photo
      : undefined;
  const [loaded, setLoaded] = useState<{
    owner: typeof photo;
    image?: string;
  }>();
  useEffect(() => {
    if (!photo) return;
    const controller = new AbortController();
    const retire = () => {
      controller.abort();
      setLoaded({ owner: photo });
    };
    const unsubscribe = photo.subscribe(retire);
    const phase = subscribeToAppStateChanges(() => {
      if (!photo.current()) retire();
    });
    if (photo.current()) {
      photo
        .read(controller.signal)
        .then(image => {
          if (image && photo.current() && !controller.signal.aborted)
            setLoaded({ owner: photo, image });
        })
        .catch(() => {});
    } else retire();
    return () => {
      controller.abort();
      unsubscribe();
      phase.remove();
    };
  }, [photo]);
  if (photo && (!photo.current() || (loaded?.owner === photo && !loaded.image)))
    return (
      <AppText accessibilityRole="alert">
        {t('aiFeatures.source.missing')}
      </AppText>
    );
  const image = photo && loaded?.owner === photo ? loaded.image : undefined;
  return (
    <>
      {image && document.sourceKind === 'conversation_evidence' ? (
        <Image
          accessible
          accessibilityRole="image"
          accessibilityLabel={document.source.label}
          source={{ uri: 'data:image/jpeg;base64,' + image }}
          resizeMode="contain"
          style={styles.photo}
          testID="ai-feature-source-conversation-photo"
        />
      ) : null}
      {children}
    </>
  );
}

const styles = StyleSheet.create({
  photo: { width: '100%', aspectRatio: 4 / 3 },
});
