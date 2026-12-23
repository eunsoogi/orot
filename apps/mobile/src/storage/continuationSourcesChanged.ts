/** The evidence of a waiting answer changed or was deleted before the person continued.
 * Nothing was dispatched, so the conversation can say that the records changed. */
export class ContinuationSourcesChangedError extends Error {
  constructor() {
    super('Continuation sources changed.');
  }
}
