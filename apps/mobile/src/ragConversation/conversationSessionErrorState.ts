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
              // An error never inherits the kind or owner of the one it replaces.
              ...(change.error !== undefined
                ? {
                    errorKind: undefined,
                    generationFailureKind: undefined,
                    errorIntent: undefined,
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
      draftIdentity:
        session?.draft === draft
          ? session.draftIdentity
          : draft
            ? Symbol()
            : undefined,
      // The notice describes the rejected draft, not the newly edited text.
      ...(session?.errorSurface && session.draft !== draft
        ? { error: '' }
        : {}),
    };
  },
};
