/** Why one new question was not saved. A cited record or note is gone, what it
 * quotes changed, or the text holds a date or value that no evidence has. */
export type VisitQuestionRefusalReason =
  'source_deleted' | 'evidence_changed' | 'unsupported_value';

export interface RefusedVisitQuestion {
  readonly id: string;
  readonly reason: VisitQuestionRefusalReason;
}

/** Refuses one question. The other questions of the same save are not affected. */
export class VisitQuestionRefusedError extends Error {
  constructor(
    readonly reason: VisitQuestionRefusalReason,
    message: string,
  ) {
    super(message);
  }
}

/** The visit itself is another one now, so no question of the save is stored. */
export class VisitAppointmentChangedError extends Error {}

/** The review no longer belongs to the list that is stored or shown now. */
export class VisitReviewOutdatedError extends Error {}
