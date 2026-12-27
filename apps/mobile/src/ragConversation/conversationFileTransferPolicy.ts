/** Pending or staged files must block text-only Send and Steer bypasses. */
export function shouldBlockTextOnlySendForFileDraft(state: {
  readonly pending: boolean;
  readonly staged: boolean;
}): boolean {
  return state.pending || state.staged;
}
