import type { bindOwnedLiveFinalizedRequest } from '@orot/agent-runtime';
import type { LiveCommonRegistration } from './liveCommonRegistrationTypes';

export type RegisteredRead = Readonly<{
  request: NonNullable<ReturnType<typeof bindOwnedLiveFinalizedRequest>>;
  registration: LiveCommonRegistration;
  tool: string;
  signal: AbortSignal;
  /** The trusted owner must attest this exact input, tool and registration. */
  current: (read: RegisteredRead) => boolean;
}>;

/** Only the registered read owner can bind a scoped decision to a finalized
 * input. A settings snapshot or a generic tool failure is never evidence. */
export type RecordDecline = Readonly<{
  read: RegisteredRead;
  status: 'missing' | 'revoked' | 'insufficient';
  current: () => boolean;
}>;
