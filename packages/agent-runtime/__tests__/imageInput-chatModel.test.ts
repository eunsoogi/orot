import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { ImageInputPort, ImageInputRequest } from '@orot/model-runtime';
import { ImageInputChatModel, imageAnalysisMessage, runImageAnalysisWorkflow } from '../src';

/** Synthetic JPEG payloads only; no provider, device or network is involved. */
const photoA = '/9j/AAAA';
const photoB = '/9j/BBBB';

function recordingPort(reply: (request: ImageInputRequest) => Promise<string | null>) {
  const requests: ImageInputRequest[] = [];
  const port: ImageInputPort = {
    model: 'synthetic-vision-model',
    destination: 'remote',
    send: jest.fn(async (request: ImageInputRequest) => {
      requests.push(request);
      return reply(request);
    }),
  };
  return { port, requests };
}

describe('ImageInputChatModel', () => {
  test('carries standard multimodal content to the adapter port unchanged', async () => {
    const { port, requests } = recordingPort(async () => '김치찌개');
    const beforeNativeStart = jest.fn(() => true);
    const model = new ImageInputChatModel(port, { isCurrent: () => true, beforeNativeStart });
    const request = imageAnalysisMessage('메뉴만', [photoA, photoB]);
    const reply = await model.invoke([request]);
    expect(reply.content).toBe('김치찌개');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      text: '메뉴만',
      jpegBase64s: [photoA, photoB],
      beforeNativeStart,
    });
    expect(beforeNativeStart).not.toHaveBeenCalled();
    expect(request.content).toEqual([
      { type: 'text', text: '메뉴만' },
      { type: 'image', mimeType: 'image/jpeg', data: photoA },
      { type: 'image', mimeType: 'image/jpeg', data: photoB },
    ]);
  });

  test('a replaced selection cannot dispatch or publish a late answer', async () => {
    let current = false;
    const { port } = recordingPort(async () => {
      current = false;
      return 'stale';
    });
    const model = new ImageInputChatModel(port, { isCurrent: () => current });
    const invoke = () => model.invoke([imageAnalysisMessage('', [photoA])]);
    await expect(invoke()).rejects.toMatchObject({ name: 'AbortError' });
    expect(port.send).not.toHaveBeenCalled();
    current = true;
    await expect(invoke()).rejects.toMatchObject({ name: 'AbortError' });
    expect(port.send).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['a URL image', [{ type: 'image', mimeType: 'image/jpeg', url: 'https://x' }]],
    ['a PNG image', [{ type: 'image', mimeType: 'image/png', data: photoA }]],
    ['text only', [{ type: 'text', text: '메뉴만' }]],
  ])('rejects %s without calling the port', async (_name, content) => {
    const { port } = recordingPort(async () => 'x');
    const model = new ImageInputChatModel(port, { isCurrent: () => true });
    await expect(model.invoke([new HumanMessage({ content: content as never })])).rejects.toThrow();
    await expect(
      model.invoke([new SystemMessage('x'), imageAnalysisMessage('메뉴만', [photoA])]),
    ).rejects.toThrow();
    expect(port.send).not.toHaveBeenCalled();
  });

  test('does not reach the port after cancellation and reports adapter failures', async () => {
    const { port } = recordingPort(async (request) => {
      request.onFailure?.({ code: 'rate_limited', message: '', retryable: false });
      return null;
    });
    const onFailure = jest.fn();
    const model = new ImageInputChatModel(port, { isCurrent: () => true, onFailure });
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(
      model.invoke([imageAnalysisMessage('메뉴만', [photoA])], { signal: cancelled.signal }),
    ).rejects.toThrow();
    expect(port.send).not.toHaveBeenCalled();
    await expect(model.invoke([imageAnalysisMessage('메뉴만', [photoA])])).rejects.toMatchObject({
      code: 'rate_limited',
    });
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({ code: 'rate_limited' }));
  });
});

describe('runImageAnalysisWorkflow', () => {
  test('runs prepare, admit and analyze in order', async () => {
    const order: string[] = [];
    const reply = await runImageAnalysisWorkflow<string>({
      prepare: async () => {
        order.push('prepare');
        return [photoA];
      },
      unprepared: 'none',
      admit: async (photos) => {
        order.push(`admit:${photos.length}`);
        return null;
      },
      analyze: async (photos) => {
        order.push('analyze');
        return `sent:${photos[0]}`;
      },
    });
    expect(reply).toBe(`sent:${photoA}`);
    expect(order).toEqual(['prepare', 'admit:1', 'analyze']);
  });

  test('stops unsent when nothing is prepared or admission refuses', async () => {
    const analyze = jest.fn(async () => 'sent');
    const admit = jest.fn(async () => 'not_consented');
    await expect(
      runImageAnalysisWorkflow({ prepare: async () => null, unprepared: 'none', admit, analyze }),
    ).resolves.toBe('none');
    expect(admit).not.toHaveBeenCalled();
    await expect(
      runImageAnalysisWorkflow({
        prepare: async () => [photoA],
        unprepared: 'none',
        admit,
        analyze,
      }),
    ).resolves.toBe('not_consented');
    expect(analyze).not.toHaveBeenCalled();
  });
});
