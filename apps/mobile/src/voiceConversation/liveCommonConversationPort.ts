import type { LiveMutation } from './runLiveConversationTurn';
import type { LiveOutsideConsent } from './liveOutsideConsentTurn';
import type { LostLiveChange } from './liveChangeWatch';
import type { LiveSave } from './runLiveSave';
import type { SettlementResult } from './liveTurnResult';
import type { OwnedLiveGraphToolOptions } from '@orot/agent-runtime';
import type { GroundedRagAnswer } from '../ragConversation/task';
import type { LiveCommonPolicy } from '../voiceSettings/liveResponsesSettingsIdentity';

type Graph = OwnedLiveGraphToolOptions<GroundedRagAnswer>;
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
  readonly outsideConsent?: LiveOutsideConsent;
  readonly queuedCurrent?: () => boolean;
  readonly nativeRetirement?: AbortSignal;
  readonly blockedRead?: () => string | undefined;
};

/** Exposed only by the future exact verified native and new Settings pair.
 * This is not inferred from old v2 health support or enablement flags. */
export interface LiveCommonConversationPort {
  readonly commonToolsPolicy: LiveCommonPolicy;
  current(): boolean;
  cancelCurrent?(): void;
  protectedDataAvailable(): Promise<boolean>;
  subscribe(
    callId: string,
    accept: (turn: LiveCommonTurn) => void,
    /** A change that ended before the store could decide about it. */
    onLost?: (change: LostLiveChange) => void,
  ): () => void;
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
