/** Terminal response on the actual shared task_response wire; the selected
 * fixture still supplies its original indexes and analysis unchanged. */
export function encodeDailyGraphResult(value: unknown): string {
  return JSON.stringify({ type: 'result', value });
}
