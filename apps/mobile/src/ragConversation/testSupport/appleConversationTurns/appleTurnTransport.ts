import type {
  ContextTokenPiece,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type {
  AppleModelAvailability,
  AppleNativeStreamPacket,
} from '@orot/provider-apple';
import type { AppleNativeRequest } from '../../../providers/apple/schema';

/** One SDK generation as the host measured it. Times are epoch milliseconds. */
export interface HostGeneration {
  readonly index: number;
  /** Host-local identity. Multiple requests can share one SDK session. */
  readonly sessionId: string;
  readonly bridgeRequestId?: string;
  readonly route: 'plain' | 'native_tools' | 'native_required';
  readonly toolCount: number;
  readonly hasSchema: boolean;
  readonly startedAt?: number;
  readonly firstTokenAt?: number;
  readonly endedAt?: number;
  readonly failure?: string;
  readonly failureCategory?: string;
  readonly longestGapMs?: number;
  readonly usage?: {
    readonly input: number;
    readonly cached: number;
    readonly output: number;
    readonly reasoning: number;
  };
  readonly nativeTokens: {
    readonly instructions?: number;
    readonly prompt?: number;
    readonly tools?: number;
    readonly schema?: number;
  };
}

export type MeasuredGeneration = Pick<
  HostGeneration,
  | 'index'
  | 'sessionId'
  | 'route'
  | 'nativeTokens'
  | 'usage'
  | 'failure'
  | 'failureCategory'
  | 'longestGapMs'
> & {
  readonly firstTokenMs?: number;
  readonly totalMs?: number;
};

/** The calls `AppleFoundationModelsModule` receives, served by a host process. */
export interface AppleTurnTransport {
  availability(): Promise<AppleModelAvailability>;
  countTokens(pieces: readonly ContextTokenPiece[]): Promise<readonly number[]>;
  generate(
    payload: AppleNativeRequest,
    requestId: string,
  ): Promise<LanguageModelResponse>;
  stream(
    payload: AppleNativeRequest,
    requestId: string,
    onPacket: (packet: AppleNativeStreamPacket) => void,
  ): void;
  cancel(requestId: string): void;
  /** The conversation closed. */
  release(): void;
  /** Wait for open SDK generations, then return and forget their measurements.
   * A token count evicts the model state, so live turns leave it for the end. */
  drain(countLater?: boolean): Promise<readonly HostGeneration[]>;
  /** Native token counts of generations that `drain(true)` returned without them. */
  countInputs(): Promise<
    readonly Pick<HostGeneration, 'index' | 'nativeTokens'>[]
  >;
  close(): Promise<void>;
}

const { spawn } = require('node:child_process') as {
  spawn(
    command: string,
    args: readonly string[],
    options: { stdio: readonly string[] },
  ): {
    stdin: { write(text: string): void; end(): void };
    stdout: {
      on(
        event: 'data',
        listener: (chunk: { toString(encoding: 'utf8'): string }) => void,
      ): void;
    };
    on(event: 'exit', listener: (code: number | null) => void): void;
    kill(): void;
  };
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

/** JSON lines to `scripts/bench/apple-conversation-turns/HostMain.swift`. */
export function spawnAppleTurnHost(executable: string): AppleTurnTransport {
  const child = spawn(executable, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map<string, Pending>();
  const streams = new Map<string, (packet: AppleNativeStreamPacket) => void>();
  let buffered = '';
  let sequence = 0;
  let exited = false;
  child.stdout.on('data', chunk => {
    buffered += chunk.toString('utf8');
    let newline = buffered.indexOf('\n');
    while (newline >= 0) {
      const line = buffered.slice(0, newline);
      buffered = buffered.slice(newline + 1);
      newline = buffered.indexOf('\n');
      if (!line.trim()) continue;
      const message = JSON.parse(line) as {
        id?: string;
        result?: unknown;
        error?: { code?: string; message?: string; status?: string };
        event?: { requestId: string; packet: AppleNativeStreamPacket };
      };
      if (message.event) {
        const listener = streams.get(message.event.requestId);
        const packet = message.event.packet;
        if (
          packet.type === 'completed' ||
          packet.type === 'cancelled' ||
          packet.type === 'error'
        )
          streams.delete(message.event.requestId);
        listener?.(packet);
        continue;
      }
      const waiter = message.id ? pending.get(message.id) : undefined;
      if (!waiter || !message.id) continue;
      pending.delete(message.id);
      if (message.error)
        waiter.reject(
          Object.assign(new Error(message.error.message ?? 'Host failure.'), {
            code: message.error.code,
            status: message.error.status,
            userInfo: { status: message.error.status },
          }),
        );
      else waiter.resolve(message.result);
    }
  });
  child.on('exit', () => {
    exited = true;
    for (const waiter of pending.values())
      waiter.reject(new Error('The Apple turn host exited.'));
    pending.clear();
  });
  const call = <T>(message: Record<string, unknown>) =>
    new Promise<T>((resolve, reject) => {
      if (exited) {
        reject(new Error('The Apple turn host exited.'));
        return;
      }
      const id = `host-${++sequence}`;
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      child.stdin.write(JSON.stringify({ ...message, id }) + '\n');
    });
  return {
    availability: () => call({ op: 'availability' }),
    countTokens: pieces => call({ op: 'countTokens', pieces }),
    generate: (payload, requestId) =>
      call({ op: 'generate', payload, requestId }),
    stream(payload, requestId, onPacket) {
      streams.set(requestId, onPacket);
      child.stdin.write(
        JSON.stringify({ op: 'stream', payload, requestId }) + '\n',
      );
    },
    cancel(requestId) {
      if (!exited)
        child.stdin.write(JSON.stringify({ op: 'cancel', requestId }) + '\n');
    },
    release() {
      if (!exited) child.stdin.write('{"op":"releaseKeptConversation"}\n');
    },
    async drain(countLater = false) {
      const result = await call<{ requests: HostGeneration[] }>({
        op: 'drain',
        timeoutMs: 120_000,
        countLater,
      });
      return result.requests;
    },
    async countInputs() {
      const result = await call<{ requests: HostGeneration[] }>({
        op: 'countInputs',
      });
      return result.requests;
    },
    async close() {
      if (exited) return;
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => child.kill(), 5_000);
        child.on('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        child.stdin.end();
      });
    },
  };
}
