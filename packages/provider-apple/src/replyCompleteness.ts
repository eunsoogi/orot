import type { LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import type { AppleNativeResponse, AppleNativeStreamPacket } from './types';

/** An explicit request maximum is a real SDK control. Without such a maximum,
 * neither text size nor a token count establishes a cut reply. The native bridge
 * already rejects SDK-declared incomplete content. */
export function appleReply(
  request: LanguageModelRequest,
  native: AppleNativeResponse,
): LanguageModelResponse {
  const cut =
    request.maxOutputTokens !== undefined &&
    native.finishReason === 'complete' &&
    native.outputTokenCount !== undefined &&
    native.outputTokenCount >= request.maxOutputTokens;
  if (!cut && native.outputTokenCount === undefined) return native;
  const response = { ...native };
  delete response.outputTokenCount;
  return cut ? { ...response, finishReason: 'length_limit' } : response;
}

/** The same for the last packet of a stream. Every other packet passes unchanged. */
export const appleReplyPacket = (
  request: LanguageModelRequest,
  packet: AppleNativeStreamPacket,
): AppleNativeStreamPacket =>
  packet.type === 'completed'
    ? { ...packet, response: appleReply(request, packet.response) }
    : packet;
