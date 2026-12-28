import type {
  ConversationSession,
  ConversationSnapshot,
} from './conversationSessionTypes';

// Keep local preflight notice placement tied to its original error and draft.
export const conversationSessionErrorState = {
  update(
    snapshot: ConversationSnapshot,
    id: number,
    change: Partial<ConversationSession>,
  ): ConversationSnapshot {
    return {
      ...snapshot,
      sessions: snapshot.sessions.map(session =>
        session.id === id
          ? {
              ...session,
              // A subsequent ordinary error must not inherit local preflight placement.
              ...(change.error !== undefined && session.errorSurface
                ? { errorSurface: undefined }
                : {}),
              // Clearing or replacing an error resets stale ownership metadata unless explicitly supplied.
              ...(change.error !== undefined && change.errorKind === undefined
                ? {
                    errorKind: undefined,
                    errorIntent: undefined,
                    errorRequestId: undefined,
                  }
                : {}),
              ...change,
            }
          : session,
      ),
    };
  },
  editDraft(
    session: ConversationSession | undefined,
    draft: string,
  ): Partial<ConversationSession> {
    return {
      draft,
      draftEditRevision:
        (session?.draftEditRevision ?? 0) + Number(session?.draft !== draft),
      // The notice describes the rejected draft, not the newly edited text.
      ...(session?.errorSurface && session.draft !== draft
        ? { error: '' }
        : {}),
    };
  },
};
