import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import type { ToolCall } from '@orot/model-runtime';
import type {
  ApiHttpRequest,
  ApiHttpResponse,
  ApiHttpStreamTransport,
} from '../../../providers/apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  textFrames,
  textReply,
  toolReply,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { syntheticApiHttp } from '../../../providers/apiKey/testSupport/syntheticApiHttp';

let active:
  | {
      readonly requests: ApiHttpRequest[];
      readonly frames: readonly (readonly unknown[])[];
    }
  | undefined;

export function syntheticReportStreamModule() {
  const nativeApiHttpStreamTransport: ApiHttpStreamTransport = async function* (
    wire,
  ) {
    if (!active) throw new Error('No synthetic report stream');
    const frames = active.frames[active.requests.length];
    if (!frames) throw new Error('Unexpected duplicate synthetic report send');
    active.requests.push(wire);
    yield { type: 'open' };
    for (const frame of frames) yield streamFrame(frame);
    yield { type: 'end' };
  };
  return { nativeApiHttpStreamTransport };
}

export function prepareSyntheticReportWire(
  metadata: ApiHttpResponse,
  call: ToolCall | undefined,
  final: string,
) {
  const tool = call ? toolReply('anthropic-api', call) : undefined;
  const http = syntheticApiHttp(
    metadata,
    ...(tool ? [{ status: 200, json: tool.json }] : []),
    { status: 200, json: textReply('anthropic-api', final) },
  );
  active = {
    requests: [],
    frames: [
      ...(tool ? [tool.frames] : []),
      textFrames('anthropic-api', [final]),
    ],
  };
  return { ...http, streams: active.requests };
}

export type SyntheticReportWire = ReturnType<typeof prepareSyntheticReportWire>;

export function expectSyntheticReportWires(
  http: SyntheticReportWire,
  authorizations: readonly OutboundProcessingRequest[],
  modelId: string,
  maximum: number,
) {
  expect(http.requests[0]).toMatchObject({
    method: 'GET',
    url: 'https://api.anthropic.com/v1/models/' + modelId,
  });
  expect(http.requests[0]?.body).toBeUndefined();
  const messages = [...http.requests.slice(1), ...http.streams];
  expect(messages).toHaveLength(2);
  expect(messages.every(wire => wire.method === 'POST')).toBe(true);
  expect(messages.map(wire => JSON.parse(wire.body!))).toEqual(
    Array.from({ length: 2 }, () =>
      expect.objectContaining({ model: modelId, max_tokens: maximum }),
    ),
  );
  expect(authorizations.map(request => request.payload)).toEqual(
    Array.from({ length: 2 }, () =>
      expect.objectContaining({ maxOutputTokens: maximum }),
    ),
  );
}
