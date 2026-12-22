import type { LiveOutsideConsent } from './liveOutsideConsentTurn';
import type { runLiveConversationTurn } from './runLiveConversationTurn';
import type { LiveStoredSaveResult } from './runLiveStoredSave';

/** How one admitted turn of a call ended. */
export type LiveTurnResult =
  | NonNullable<Awaited<ReturnType<typeof runLiveConversationTurn>>>
  | LiveStoredSaveResult
  | LiveOutsideConsent;

/** The same result for the wire: its call receipt without the arguments. */
export type SettlementResult = LiveTurnResult extends infer Owned
  ? Owned extends { call: infer Receipt }
    ? Omit<Owned, 'call'> & { readonly call: Omit<Receipt, 'args'> }
    : never
  : never;
