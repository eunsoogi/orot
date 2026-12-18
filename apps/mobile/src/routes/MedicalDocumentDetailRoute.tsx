import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { useNavigationRouteRefresh } from '../navigation/navigationRouteRefresh';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { MedicalDocumentSourceView } from '../medicalDocuments/MedicalDocumentSourceView';
import { ownMedicalDocumentDisplaySelection } from '../medicalDocuments/readMedicalDocumentForDisplay';
import {
  medicalDocumentImportService,
  type MedicalDocumentImportService,
  type SavedMedicalDocument,
} from '../medicalDocuments/medicalDocumentImportService';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';

/** A real native destination lets UIKit own interactive Back while the existing deletion guard remains authoritative. */
export function MedicalDocumentDetailRoute({
  sourceId,
  sourceOwner,
  service = medicalDocumentImportService,
  onBack,
  active = true,
  ownership,
}: {
  readonly sourceId?: string;
  readonly sourceOwner?: () => boolean;
  readonly service?: MedicalDocumentImportService;
  readonly onBack: () => Promise<boolean>;
  readonly active?: boolean;
  readonly ownership?: NavigationRouteOwnership;
}) {
  const [document, setDocument] = useState<SavedMedicalDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const generation = useRef(0);
  const pending = useRef<{
    request: number;
    manual: boolean;
    cancel: () => void;
  } | null>(null);
  const current = useRef({ active, ownership, service, sourceId, sourceOwner });
  current.current = { active, ownership, service, sourceId, sourceOwner };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const retireRead = useCallback(() => {
    generation.current += 1;
    const read = pending.current;
    pending.current = null;
    read?.cancel();
  }, []);
  const reload = useCallback(
    async (manual = false, acceptGesture?: () => void) => {
      const owner = current.current;
      const ownsRoute = () =>
        current.current.active &&
        current.current.sourceId === sourceId &&
        current.current.service === service &&
        current.current.sourceOwner === sourceOwner &&
        current.current.ownership === owner.ownership &&
        owner.ownership?.isCurrent() !== false;
      if (
        pending.current !== null ||
        !ownsRoute() ||
        (manual && AppState.currentState !== 'active')
      )
        return;
      const request = ++generation.current;
      const canceled = Symbol('retired document read');
      let cancel = () => {};
      const retired = new Promise<typeof canceled>(resolve => {
        cancel = () => resolve(canceled);
      });
      pending.current = { request, manual, cancel };
      const canPublish = () =>
        request === generation.current &&
        ownsRoute() &&
        (!manual || AppState.currentState === 'active');
      setLoading(true);
      if (!manual) {
        setDocument(null);
        setMessage(null);
      }
      try {
        // Refresh the one route-owned saved source, never the picker or import workflow.
        const readExact = async () => {
          if (!canPublish()) return canceled;
          acceptGesture?.();
          if (!sourceId || sourceOwner?.() === false) return null;
          return sourceOwner
            ? service.getDocument(
                sourceId,
                ownMedicalDocumentDisplaySelection(sourceOwner, canPublish),
              )
            : service.getDocument(sourceId);
        };
        const result = await Promise.race([readExact(), retired]);
        if (result === canceled || !canPublish()) return;
        const exact =
          sourceOwner?.() !== false && result?.id === sourceId ? result : null;
        setDocument(exact ?? null);
        setMessage(exact ? null : t('medicalDocument.source.notFound'));
      } catch {
        if (canPublish()) {
          // A failed read cannot establish that an old snapshot is still readable.
          setDocument(null);
          setMessage(t('medicalDocument.source.loadError'));
        }
      } finally {
        if (pending.current?.request === request) {
          pending.current = null;
          if (request === generation.current && ownsRoute()) setLoading(false);
        }
      }
    },
    [service, sourceId, sourceOwner],
  );
  useNavigationRouteRefresh(
    active && Boolean(sourceId) && !deleting && !deleted,
    acceptGesture => reload(true, acceptGesture),
  );
  useEffect(() => {
    reload().catch(() => undefined);
    // Invalidation clears readable excerpts immediately, before asynchronous file cleanup.
    const invalidate = () => {
      retireRead();
      setDocument(null);
      setLoading(false);
      setMessage(t('medicalDocument.source.notFound'));
    };
    const stopSource = subscribeLocalSourceDeletion((_origin, ids) => {
      const removed = sourceDeletionDetailsInDispatch()?.sourceRecordIds ?? ids;
      if (!removed || (sourceId && removed.has(sourceId))) invalidate();
    });
    const stopAll = subscribeLocalDataClear(invalidate);
    const appState = subscribeToAppStateChanges(value => {
      if (value === 'active' || !pending.current?.manual) return;
      // Ordinary suspension retires the unsettled pull without invalidating the parked detail.
      retireRead();
      setLoading(false);
    });
    return () => {
      retireRead();
      appState.remove();
      stopSource();
      stopAll();
    };
  }, [ownership, reload, retireRead, sourceId]);
  useNavigationLeaveStateRegistration({
    canLeave: !deleting,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: deleting,
    revision: 0,
    inputRevision: 0,
  });
  useEffect(() => {
    // Wait for the committed deletion guard to reopen before asking the native stack to pop.
    if (deleted && !deleting) onBack().catch(() => undefined);
  }, [deleted, deleting, onBack]);
  const ownsOriginal = useCallback(
    () =>
      mounted.current &&
      current.current.sourceId === sourceId &&
      current.current.sourceOwner === sourceOwner &&
      current.current.ownership === ownership &&
      current.current.service === service &&
      (ownership?.isRetained?.() ?? ownership?.isCurrent()) !== false &&
      sourceOwner?.() !== false,
    [ownership, service, sourceId, sourceOwner],
  );
  const subscribeOriginalOwner = useCallback(
    (listener: (withdraw?: boolean) => void) => {
      if (!ownership?.isRetained) return () => undefined;
      const observeRoute = ownership.subscribe(() => listener());
      const observeClear = subscribeLocalDataClear(() => listener(true));
      const observeRemoval = subscribeLocalSourceDeletion((_origin, ids) => {
        const removed =
          sourceDeletionDetailsInDispatch()?.sourceRecordIds ?? ids;
        if (!removed || (sourceId && removed.has(sourceId))) listener(true);
      });
      return () => {
        observeRoute();
        observeClear();
        observeRemoval();
      };
    },
    [ownership, sourceId],
  );
  if (document && document.id === sourceId && sourceOwner?.() !== false)
    return (
      <MedicalDocumentSourceView
        document={document}
        usesStackBack
        originalCurrent={sourceOwner ? ownsOriginal : undefined}
        subscribeOriginalOwner={
          ownership?.isRetained ? subscribeOriginalOwner : undefined
        }
        onBack={() => {
          if (!deleting) onBack().catch(() => undefined);
        }}
        onDeletionBusyChange={setDeleting}
        onDeleted={() => undefined}
        onDeletionCommitted={() => {
          if (mounted.current) setDeleted(true);
        }}
      />
    );
  // Loading and recovery keep the detail page's shared Settings title.
  return (
    <View style={styles.fallback} testID="medical-document-detail-fallback">
      <PageHeading testID="medical-document-detail-fallback-title">
        {t('medicalDocument.source.libraryTitle')}
      </PageHeading>
      <AppText accessibilityRole={message ? 'alert' : undefined}>
        {message ?? (loading ? t('medicalDocument.source.loading') : null)}
      </AppText>
      {!loading && !deleted ? (
        <AppButton
          title={t('appointments.retry')}
          testID="medical-document-detail-retry"
          onPress={() => {
            reload().catch(() => undefined);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { gap: appSpacing.md, ...pageHeadingStyles.inset },
});
