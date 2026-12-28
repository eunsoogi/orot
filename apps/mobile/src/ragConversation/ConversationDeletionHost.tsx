import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Alert } from 'react-native';
import { openSecureConversationArchiveDatabase } from '../storage/secureConversationArchiveDatabase';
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
 * single-session preview modal.
 */
export function ConversationDeletionHost({
  children,
  openDb = openSecureConversationArchiveDatabase,
}: {
  readonly children: ReactNode;
  readonly openDb?: typeof openSecureConversationArchiveDatabase;
}) {
  const store = useOptionalConversationSessions();
  const [pendingSession, setPendingSession] = useState<ReadySession | null>(
    null,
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
              reconcileStoredPhotos: reconcileStoredConversationPhotos,
            },
          ),
        refresh,
        refresh,
      ).catch(() => {});
    },
    [openReady, refresh],
  );

  const onDeleteCall = useCallback(
    (target: VoiceCallDeletionTarget) => {
      confirmVoiceCallDeletion(
        async () =>
          prepareVoiceCallDeletion(await openReady(), async () => {}, target),
        refresh,
        refresh,
      ).catch(() => {});
    },
    [openReady, refresh],
  );

  const onRequestDeleteSession = useCallback(
    (sessionId: string) => {
      openReady()
        .then(db =>
          prepareConversationSessionDeletion(db, async () => {}, sessionId, {
            reconcileStoredPhotos: reconcileStoredConversationPhotos,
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
    [openReady],
  );

  const handlers = useMemo(
    () => ({ onDeleteAnswer, onDeleteCall, onRequestDeleteSession }),
    [onDeleteAnswer, onDeleteCall, onRequestDeleteSession],
  );

  return (
    <ConversationDeletionContext.Provider value={handlers}>
      {children}
      <ConversationSessionDeletionPreviewModal
        preview={pendingSession?.preview ?? null}
        onClose={() => setPendingSession(null)}
        onConfirmDelete={() => {
          const target = pendingSession;
          if (!target) return;
          confirmPreparedSessionDeletion(
            target,
            () => {
              setPendingSession(null);
              refresh();
            },
            () => {
              setPendingSession(null);
              refresh();
            },
          );
        }}
      />
    </ConversationDeletionContext.Provider>
  );
}
