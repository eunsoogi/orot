export type RetainedSourceInvalidReason = 'changed' | 'deleted' | 'stale';

/** A saved answer cannot safely regain provenance after an input is removed or changed. */
export class RetainedSourceInvalidError extends Error {
  constructor(
    message: string,
    readonly reason: RetainedSourceInvalidReason = 'changed',
  ) {
    super(message);
    this.name = 'RetainedSourceInvalidError';
  }
}

/** An old archive owner can never gain authority through a save retry. */
export const retiredConversationArchiveOwner = () =>
  new RetainedSourceInvalidError(
    'Conversation archive database owner retired.',
    'stale',
  );
