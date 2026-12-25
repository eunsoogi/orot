/** A save that stopped before its commit: the writer itself knows that nothing
 * was stored. Any other failure of a started write leaves the result unknown,
 * so never use this once a commit may have happened. */
export class UnwrittenSaveError extends Error {}
