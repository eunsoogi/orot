import {
  ApiConnectionError,
  ApiContextRefusalError,
} from '../apiKey/apiKeyHttp';
import { isRecord } from '../apiKey/wireJson';

const contextCode = 'context_length_exceeded';

export function isOpenAiResponsesHttpContextRefusal(
  status: number | undefined,
  json: unknown,
) {
  return (
    status === 400 &&
    isRecord(json) &&
    isRecord(json.error) &&
    json.error.code === contextCode
  );
}

/** A failed response must be the exact response already admitted by this stream.
 * A top-level documented error event may precede response creation. */
export function responsesStreamFailure(
  raw: Record<string, unknown>,
  id: string | undefined,
) {
  const response = raw.response;
  return (raw.type === 'error' && raw.code === contextCode) ||
    (raw.type === 'response.failed' &&
      !!id &&
      isRecord(response) &&
      response.id === id &&
      response.status === 'failed' &&
      isRecord(response.error) &&
      response.error.code === contextCode)
    ? new ApiContextRefusalError()
    : new ApiConnectionError('malformed');
}
