import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  Alert,
  findNodeHandle,
  StyleSheet,
  View,
} from 'react-native';
import { openLocalConversationArchiveDatabase } from '../storage/secureConversationArchiveDatabase';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import {
  prepareSingleAnswerDeletion,
  type SingleAnswerDeletionTarget,
} from '../storage/singleAnswerDeletion';
import {
  prepareVoiceCallDeletion,
  type VoiceCallDeletionTarget,
} from '../storage/voiceCallDeletion';
import {
  prepareConversationSessionDeletion,
  type PreparedSessionDeletion,
} from '../storage/conversationSessionDeletion';
import { reconcileStoredConversationPhotos } from './conversationStoredPhotos';
import { createConversationConfirmedPhotoCleanup } from './conversationConfirmedPhotoCleanup';
import { discardConfirmedConversationPhoto } from '../medicalDocuments/discardConfirmedConversationPhoto';
import { ConversationDeletionContext } from './ConversationDeletionContext';
import { ConversationSessionDeletionPreviewModal } from './ConversationSessionDeletionPreviewModal';
import {
  confirmPreparedSessionDeletion,
  confirmSingleAnswerDeletion,
  confirmVoiceCallDeletion,
} from './conversationDeletionActions';
import { conversationDeletionCopy as copy } from '../i18n/conversationDeletionKo';
import { useOptionalConversationSessions } from './ConversationSessionsContext';

type ReadySession = Extract<PreparedSessionDeletion, { status: 'ready' }>;

/**
 * Provides Conversation single-answer, ended-call, and whole-session deletion
 * handlers backed by the encrypted archive database, along with the mandatory
 * single-session preview modal and active-work checks.
 */
export function ConversationDeletionHost({
  children,
  openDb = openLocalConversationArchiveDatabase,
}: {
  readonly children: ReactNode;
  readonly openDb?: typeof openLocalConversationArchiveDatabase;
}) {
  const store = useOptionalConversationSessions();
  const hostRef = useRef<ComponentRef<typeof View>>(null);
  const pendingFocusRestoreRef = useRef(false);
  const [pendingSession, setPendingSession] = useState<ReadySession | null>(
    null,
  );

  const restoreFocus = useCallback(() => {
    const node = hostRef.current ? findNodeHandle(hostRef.current) : null;
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  }, []);

  // Restore focus after the deletion preview modal unmounts.
  useEffect(() => {
    if (!pendingSession && pendingFocusRestoreRef.current) {
      pendingFocusRestoreRef.current = false;
      restoreFocus();
    }
  }, [pendingSession, restoreFocus]);

  const hasActiveWork = useCallback(
    (sessionId: string) => {
      if (!store) return false;
      const snap = store.getSnapshot();
      return snap.sessions.some(session => {
        const durableId =
          session.listed?.id ?? store.toolSourceSessionId?.(session.id) ?? null;
        return (
          durableId === sessionId &&
          (session.busy ||
            session.preparingSend ||
            session.retryingSave ||
            Boolean(session.pendingMessage) ||
            Boolean(session.requestActivity) ||
            Boolean(session.directPhotoActivityId))
        );
      });
    },
    [store],
  );

  const openReady = useCallback(async () => {
    const db = await openDb();
    const storage = createConversationArtifactStorage(db);
    await storage.currentGeneration();
    return db;
  }, [openDb]);

  const refresh = useCallback(() => {
    store?.refreshAfterSourceDeletion();
  }, [store]);

  const onDeleteAnswer = useCallback(
    (target: SingleAnswerDeletionTarget) => {
      confirmSingleAnswerDeletion(
        async () =>
          prepareSingleAnswerDeletion(
            await openReady(),
            async () => {},
            target,
            {
              hasActiveWork: sessionId => hasActiveWork(sessionId),
              reconcileStoredPhotos: reconcileStoredConversationPhotos,
            },
          ),
        refresh,
        refresh,
      ).catch(() => {});
    },
    [hasActiveWork, openReady, refresh],
  );

  const onDeleteCall = useCallback(
    (target: VoiceCallDeletionTarget) => {
      confirmVoiceCallDeletion(
        async () =>
          prepareVoiceCallDeletion(
            await openReady(),
            async () => {},
            target,
            hasActiveWork,
          ),
        refresh,
        refresh,
      ).catch(() => {});
    },
    [hasActiveWork, openReady, refresh],
  );

  const onRequestDeleteSession = useCallback(
    (sessionId: string) => {
      openReady()
        .then(db =>
          prepareConversationSessionDeletion(db, async () => {}, sessionId, {
            hasActiveWork,
            reconcileStoredPhotos: reconcileStoredConversationPhotos,
            retryConfirmedPhotoCleanup: createConversationConfirmedPhotoCleanup(
              async () => createConversationArtifactStorage(db),
              discardConfirmedConversationPhoto,
            ),
          }),
        )
        .then(prepared => {
          if (prepared.status === 'active_work') {
            Alert.alert(copy.activeWorkBlocked);
            return;
          }
          if (prepared.status !== 'ready') {
            Alert.alert(copy.failedConversation());
            return;
          }
          setPendingSession(prepared);
        })
        .catch(() => Alert.alert(copy.failedConversation()));
    },
    [hasActiveWork, openReady],
  );

  const handlers = useMemo(
    () => ({ onDeleteAnswer, onDeleteCall, onRequestDeleteSession }),
    [onDeleteAnswer, onDeleteCall, onRequestDeleteSession],
  );

  const closeModal = useCallback(() => {
    pendingFocusRestoreRef.current = true;
    setPendingSession(null);
  }, []);

  return (
    <ConversationDeletionContext.Provider value={handlers}>
      <View ref={hostRef} style={styles.host} collapsable={false}>
        {children}
      </View>
      <ConversationSessionDeletionPreviewModal
        preview={pendingSession?.preview ?? null}
        onClose={closeModal}
        onConfirmDelete={() => {
          const target = pendingSession;
          if (!target) return;
          confirmPreparedSessionDeletion(
            target,
            () => {
              closeModal();
              refresh();
            },
            () => {
              closeModal();
              refresh();
            },
            closeModal,
          );
        }}
      />
    </ConversationDeletionContext.Provider>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },
});
