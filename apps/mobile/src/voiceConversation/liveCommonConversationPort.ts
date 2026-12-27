import type {
  LiveMutation,
  runLiveConversationTurn,
} from './runLiveConversationTurn';
import type { LiveSave } from './runLiveSave';
import type { LiveStoredSaveResult } from './runLiveStoredSave';
import type { OwnedLiveGraphToolOptions } from '@orot/agent-runtime';
import type { GroundedRagAnswer } from '../ragConversation/task';
import type { LiveCommonPolicy } from '../voiceSettings/liveResponsesSettingsIdentity';

type Graph = OwnedLiveGraphToolOptions<GroundedRagAnswer>;
type Result =
  | NonNullable<Awaited<ReturnType<typeof runLiveConversationTurn>>>
  | LiveStoredSaveResult;
export type LiveCommonTurn = Pick<
  Graph,
  | 'workflow'
  | 'owner'
  | 'utterance'
  | 'select'
  | 'nativeChallengeCurrent'
  | 'permitsExternalRead'
> & {
  readonly mutation?: LiveMutation;
  readonly save?: LiveSave;
  readonly queuedCurrent?: () => boolean;
  readonly nativeRetirement?: AbortSignal;
  readonly blockedRead?: () => string | undefined;
};

type SettlementResult = Result extends infer Owned
  ? Owned extends { call: infer Receipt }
    ? Omit<Owned, 'call'> & { readonly call: Omit<Receipt, 'args'> }
    : never
  : never;

/** Exposed only by the future exact verified native and new Settings pair.
 * This is not inferred from old v2 health support or enablement flags. */
export interface LiveCommonConversationPort {
  readonly commonToolsPolicy: LiveCommonPolicy;
  current(): boolean;
  cancelCurrent?(): void;
  protectedDataAvailable(): Promise<boolean>;
  subscribe(callId: string, accept: (turn: LiveCommonTurn) => void): () => void;
  prepareSettlement(
    result: SettlementResult,
    signal: AbortSignal,
  ): Promise<
    | undefined
    | {
        remoteCurrent(): boolean;
        settle(current: () => boolean): Promise<boolean | void>;
      }
  >;
}
