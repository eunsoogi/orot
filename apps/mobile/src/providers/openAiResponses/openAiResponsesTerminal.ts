import { isRecord, malformed } from '../apiKey/wireJson';

/** The caller has accepted a terminal event for the exact created response.
 * Its partial output never reaches a model result or tool dispatcher. */
export function incompleteResponsesFailure(response: Record<string, unknown>) {
  const details = response.incomplete_details;
  return malformed(
    'The Responses API turn was incomplete.',
    isRecord(details) && details.reason === 'max_output_tokens'
      ? 'generation_length'
      : undefined,
  );
}
