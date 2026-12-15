/** Exact mounted History gesture. Quarantine does not own or revoke this route. */
export type ConversationHistoryRemoveOwner = Readonly<{
  id: number;
  signal: AbortSignal;
  isCurrent: () => boolean;
}>;
