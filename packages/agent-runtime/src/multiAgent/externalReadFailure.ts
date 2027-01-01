/** Thrown by an external adapter only after its provider settled with an explicit failure.
 * Unknown dispatch, consent, provenance and storage errors must never use this cause. */
export class ExternalReadFailedError extends Error {}

/** An unknown dispatch can become the identical gap only inside its durable
 * journal closure, never in the outer error handler or on the unjournaled path. */
export class ExternalReadOutcomeUnknownError extends Error {
  constructor(
    message = '',
    readonly current?: () => boolean,
  ) {
    super(message);
  }
}
