import type { JsonValue } from '@orot/model-runtime';
import type { EvidenceReference } from './evidenceContracts';

export type TaskResultValidation<TResult> =
  | { readonly status: 'valid'; readonly value: TResult }
  | { readonly status: 'invalid'; readonly reason: string }
  | { readonly status: 'needs_clarification'; readonly message: string };
/** Task-approved result shape whose display copy may survive an evidence-coverage stop. */
export interface TaskClarificationValue {
  readonly status: 'needs_clarification';
  readonly message: string;
}

/** Bound citations exist only after the final envelope passes exact reference resolution. */
export type TaskResultValidator<TResult, TInput> = (
  value: JsonValue,
  input: TInput,
  boundCitations?: readonly EvidenceReference[],
) => TaskResultValidation<TResult>;
