import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { Image, StyleSheet } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { t } from '../../i18n';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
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
    const controller = new AbortController();
    const protection = createNativeProtectedDataWitness();
    let pending = true;
    let painted = false;
    let stopProtection: (() => void) | undefined;
    const settle = () => {
      pending = false;
      stopProtection?.();
      stopProtection = undefined;
    };
    const retire = () => {
      controller.abort();
      settle();
      setLoaded({ owner: photo });
    };
    const keepPending = () =>
      pending &&
      !controller.signal.aborted &&
      photo.current() &&
      protection?.isForeground() === true;
    const mayPaint = () =>
      (painted && !controller.signal.aborted && photo.current()) ||
      keepPending();
    const unsubscribe = photo.subscribe(retire);
    const phase = subscribeToAppStateChanges(() => {
      if (!photo.current()) retire();
    });
    const load = async () => {
      if (!protection) return settle();
      // Hold a separate first-paint fence beyond the native reader's scope.
      // Outer report and archive reproof may still be awaiting after it exits.
      stopProtection = protection.subscribeToLoss(() => {
        if (!pending) return;
        controller.abort();
        settle();
        // A cancelled first paint still leaves the saved source description.
        setLoaded(undefined);
      });
      if (!pending) return settle();
      try {
        if (
          !keepPending() ||
          !(await protection.confirmAvailable()) ||
          !keepPending()
        )
          return settle();
        const image = await photo.read(controller.signal);
        if (
          !image ||
          !keepPending() ||
          !(await protection.confirmAvailable()) ||
          !keepPending()
        )
          return settle();
        setLoaded({
          owner: photo,
          image,
          mayPaint,
          didPaint() {
            // Ordinary lock or background must not clear an already shown photo.
            painted = true;
            settle();
          },
        });
      } catch {
        settle();
      }
    };
    if (photo.current()) load();
    else retire();
    return () => {
      controller.abort();
      settle();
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
