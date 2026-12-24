import type {
  ApiHttpStreamTransport,
  ApiHttpTransport,
} from '../apiKeyProviderTypes';
import { isRecord } from '../wireJson';
import { deliverPacket, observeBridge } from './httpStreamBridge';
import { streamFrame } from './syntheticApiKeyStream';

/** The frames that carry one complete reply. Gemini sends the reply itself.
 * Claude sends each content block, then its stop reason. */
function framesOf(url: string, json: unknown): readonly unknown[] {
  if (!url.includes('api.anthropic.com')) return [json];
  const reply = isRecord(json) ? json : {};
  const content = Array.isArray(reply.content) ? reply.content : [];
  return [
    {
      type: 'message_start',
      message: { type: 'message', usage: reply.usage },
    },
    ...content.flatMap((block, index) => [
      { type: 'content_block_start', index, content_block: block },
      { type: 'content_block_stop', index },
    ]),
    { type: 'message_delta', delta: { stop_reason: reply.stop_reason } },
    { type: 'message_stop' },
  ];
}

/** Reports stream their reply so that one without progress can end. A scripted
 * complete reply therefore also describes the streamed request. */
export function streamFromReplies(
  transport: ApiHttpTransport,
): ApiHttpStreamTransport {
  return async function* (request, signal) {
    const reply = await transport(request, signal);
    if (reply.status !== 200) {
      yield {
        type: 'httpError',
        status: reply.status,
        body: JSON.stringify(reply.json),
      };
      return;
    }
    yield { type: 'open' };
    for (const frame of framesOf(request.url, reply.json))
      yield streamFrame(frame);
    yield { type: 'end' };
  };
}

/** The same replies behind the native stream module, for a test that opens the
 * provider through its ordinary selection. */
export function bridgeFromReplies(transport: ApiHttpTransport) {
  const native = observeBridge();
  const stream = streamFromReplies(transport);
  native.start.mockImplementation(
    async (
      id: string,
      url: string,
      headers: Readonly<Record<string, string>>,
      body: string,
    ) => {
      try {
        for await (const packet of stream({
          method: 'POST',
          url,
          headers,
          body,
        }))
          deliverPacket(id, packet);
      } catch {
        deliverPacket(id, { type: 'failure' });
      }
    },
  );
  return native;
}
