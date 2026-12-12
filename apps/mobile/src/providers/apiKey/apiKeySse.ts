import { ApiConnectionError } from './apiKeyHttp';

export function parseStreamJson(data: string): unknown {
  try {
    return JSON.parse(data) as unknown;
  } catch {
    throw new ApiConnectionError('malformed');
  }
}

/** SSE frames end at a blank line. A disconnected stream can leave a partial
 * frame, which must never be interpreted as a terminal vendor message. */
export function createSseFrameReader() {
  let data: string[] = [];
  return function readFrame(line: string): string | undefined {
    if (line === '') {
      const frame = data.length ? data.join('\n') : undefined;
      data = [];
      return frame;
    }
    if (line === 'data') data.push('');
    else if (line.startsWith('data:'))
      data.push(line.slice(5).replace(/^ /, ''));
    return undefined;
  };
}
