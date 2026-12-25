import type {
  EncounterApproval,
  EncounterGraphResult,
  ExecutionConsentPort,
} from '@orot/agent-runtime';
import type { ReviewDiagnostics } from './diagnostics';

export type ReviewResult =
  | (EncounterGraphResult & {
      readonly retireSignal?: AbortSignal;
      readonly protectedReceipt?: {
        confirm: () => boolean;
        retire: () => void;
      };
      readonly display?: Awaited<
        ReturnType<
          typeof import('./settledEncounterDisplay').settleEncounterDisplay
        >
      >;
    })
  | {
      status:
        | 'idle'
        | 'no-transcript'
        | 'selection-required'
        /** The selected model cannot be used, so Start sent nothing. A review
         * that itself cannot be used stays 'unavailable'. */
        | 'model-unavailable'
        /** The request to the ready model ended without a usable answer, or its
         * native page owner could not take it. A request may have been sent. */
        | 'request-failed'
        | 'consent-denied'
        | 'transcript-too-long'
        | 'review-capacity'
        | 'invalid-candidates';
    };
export interface EncounterReviewService {
  diagnostics?: ReviewDiagnostics;
  restore(
    sourceId: string,
    signal: AbortSignal,
    lifetime?: AbortSignal,
  ): Promise<ReviewResult>;
  start(
    sourceId: string,
    consent: ExecutionConsentPort,
    signal: AbortSignal,
    lifetime?: AbortSignal,
    progress?: (completed: number) => void,
  ): Promise<ReviewResult>;
  decide(
    sourceId: string,
    approval: EncounterApproval,
    signal: AbortSignal,
  ): Promise<ReviewResult>;
}
