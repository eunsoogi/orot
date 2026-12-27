import type { JsonObject, LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import type { AppleGenerationOptions, AppleNativeResponse, AppleNativeStreamPacket } from './types';

/** A low estimate of the text in one output token. In 829 recorded replies of the device
 * model (all of version 27) the smallest was 1.547 characters. None of them would pass for
 * complete at its limit, and none of 948 complete replies, 642 at most, for cut at 512. */
const CHARACTERS_PER_TOKEN = 1.5;

/** The smaller of the caller's own limit and the reply limit is sent to the SDK. */
export function withReplyOutputLimit(
  request: LanguageModelRequest,
  limit: number | undefined,
): LanguageModelRequest {
  if (limit === undefined) return request;
  return { ...request, maxOutputTokens: Math.min(request.maxOutputTokens ?? limit, limit) };
}

/** Whether the SDK ended this reply before the model did, for any kind of request.
 * `request` is the one that was sent, with its limit. The SDK's own completeness is no
 * evidence: it reported true, with valid JSON, for replies that it had cut. */
export function appleReplyWasCut(
  request: LanguageModelRequest,
  response: AppleNativeResponse,
): boolean {
  if (request.maxOutputTokens === undefined || response.finishReason !== 'complete') return false;
  if (response.outputTokenCount !== undefined)
    return response.outputTokenCount >= request.maxOutputTokens;
  // Before 27.0 there is no count, so the size of the delivered text stands in for it.
  // Output that the SDK counted but never delivered leaves the text short. There a missing
  // required field still proves a cut, and a cut after the last of them stays unnoticed.
  if (response.text.length >= request.maxOutputTokens * CHARACTERS_PER_TOKEN) return true;
  return (
    request.responseFormat !== undefined &&
    response.structuredOutput !== undefined &&
    !hasRequiredFields(request.responseFormat.schema, response.structuredOutput)
  );
}

/** Marks a cut reply when the caller limits replies. A caller that sets no such limit,
 * a report today, gets the same response as before. The native count never leaves here. */
export function appleReply(
  request: LanguageModelRequest,
  native: AppleNativeResponse,
  { replyOutputLimit }: Pick<AppleGenerationOptions, 'replyOutputLimit'>,
): LanguageModelResponse {
  const cut = replyOutputLimit !== undefined && appleReplyWasCut(request, native);
  if (!cut && native.outputTokenCount === undefined) return native;
  const response = { ...native };
  delete response.outputTokenCount;
  return cut ? { ...response, finishReason: 'length_limit' } : response;
}

/** The same for the last packet of a stream. Every other packet passes unchanged. */
export const appleReplyPacket = (
  request: LanguageModelRequest,
  packet: AppleNativeStreamPacket,
  options: Pick<AppleGenerationOptions, 'replyOutputLimit'>,
): AppleNativeStreamPacket =>
  packet.type === 'completed'
    ? { ...packet, response: appleReply(request, packet.response, options) }
    : packet;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function hasRequiredFields(schema: unknown, value: unknown): boolean {
  if (!isObject(schema)) return true;
  const choices = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(choices)) return choices.some((choice) => hasRequiredFields(choice, value));
  if (Array.isArray(value)) return value.every((item) => hasRequiredFields(schema.items, item));
  if (!isObject(schema.properties)) return true;
  if (!isObject(value)) return false;
  const { properties, required } = schema;
  return (
    (!Array.isArray(required) || required.every((key) => String(key) in value)) &&
    Object.entries(value).every(([key, child]) => hasRequiredFields(properties[key], child))
  );
}
