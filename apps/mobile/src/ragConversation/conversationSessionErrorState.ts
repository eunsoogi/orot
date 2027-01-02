import type {
  ConversationSession,
  ConversationSnapshot,
} from './conversationSessionTypes';

/** True when the error still renders inside the composer accessory warning lane. */
export const showsComposerNotice = (
  surface: ConversationSession['errorSurface'],
) =>
  surface === 'composerPreflight' ||
  surface === 'acceptedPhotoFailure' ||
  surface === 'acceptedPhotoNotice';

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
    // Programmatic prompt restoration keeps a terminal failure notice;
    // direct user edits clear composer warnings while keeping the
    // At a Glance failure bubble until tapped or superseded.
    preserveError = false,
  ): Partial<ConversationSession> {
    const changed = !preserveError && session?.draft !== draft;
    return {
      draft,
      draftEditRevision:
        (session?.draftEditRevision ?? 0) + Number(session?.draft !== draft),
      ...(changed && session?.errorSurface === 'acceptedPhotoFailure'
        ? { errorSurface: 'acceptedPhotoBubble' }
        : changed && showsComposerNotice(session?.errorSurface)
          ? { error: '' }
          : {}),
    };
  },
};
