import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { Image, StyleSheet } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { t } from '../../i18n';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { pendingPresentationRead } from '../../storage/pendingPresentationRead';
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
    mayPaint?: () => boolean;
    didPaint?: () => void;
  }>();
  useLayoutEffect(() => {
    if (loaded?.owner === photo && loaded?.mayPaint?.()) loaded.didPaint?.();
  }, [loaded, photo]);
  useEffect(() => {
    if (!photo) return;
    const protection = createNativeProtectedDataWitness();
    let retired = false;
    let painted: AbortSignal | undefined;
    const current = () => !retired && photo.current();
    const stopRead = pendingPresentationRead(
      async signal => {
        if (painted || !protection) return;
        const pending = () =>
          !signal.aborted && current() && protection.isForeground();
        if (!pending()) return;
        const image = await photo.read(signal);
        if (
          !image ||
          !pending() ||
          !(await protection.confirmAvailable()) ||
          !pending()
        )
          return;
        // The JPEG can finish before its outer archive proof and React commit.
        // Keep the first-paint guard until layout, even after the file closes.
        await new Promise<void>(resolve => {
          const finish = () => {
            signal.removeEventListener('abort', finish);
            resolve();
          };
          signal.addEventListener('abort', finish);
          setLoaded({
            owner: photo,
            image,
            mayPaint: () =>
              painted ? painted === signal && current() : pending(),
            didPaint() {
              painted = signal;
              finish();
            },
          });
        });
      },
      // A missing photo still leaves the saved description available.
      () => {},
      true,
    );
    const retire = () => {
      retired = true;
      stopRead();
      setLoaded({ owner: photo });
    };
    const unsubscribe = photo.subscribe(retire);
    const phase = subscribeToAppStateChanges(() => {
      if (!photo.current()) retire();
    });
    if (!photo.current()) retire();
    return () => {
      retired = true;
      stopRead();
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
  const image =
    photo && loaded?.owner === photo && loaded.mayPaint?.()
      ? loaded.image
      : undefined;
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
