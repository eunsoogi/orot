import { AppState } from 'react-native';
import { providerFailure } from '@orot/model-runtime';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  syntheticVisitProvider,
  type SyntheticVisitReply,
  type VisitModelKind,
} from './syntheticVisitReplies';
import type { VisitSceneFault } from './overviewVisitTakeoverTypes';

export function createFaultAdapter(
  fault: VisitSceneFault,
  setLease: (id: string) => void,
) {
  const observers = new Set<(event: unknown) => void>();
  const adapter = {
    get bridgeAvailable() {
      return fault.bridge !== false;
    },
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: async () => fault.unlocked !== false,
    begin: async (id: string) => {
      setLease(id);
      if (fault.begin === 'throw') throw new Error('synthetic lease');
      return fault.begin !== false;
    },
    isActive: async () => {
      if (fault.active === 'throw') throw new Error('synthetic lease');
      return fault.active !== false;
    },
    pauseStillCurrent: async () => true,
    end: () => {},
    subscribe: (observer: (event: unknown) => void) => {
      observers.add(observer);
      return () => observers.delete(observer);
    },
  };
  const emit = (event: unknown) => {
    for (const observer of [...observers]) observer(event);
  };
  return { adapter, emit };
}

export function createFaultWrappedProvider(input: {
  model: VisitModelKind;
  fault: VisitSceneFault;
  getQueue: () => SyntheticVisitReply[];
  onCall: () => number;
  onTotalCall: () => number;
}) {
  const rawProvider = syntheticVisitProvider(input.model, offers => {
    const queue = input.getQueue();
    while (queue.length > 1 && queue[0]!.calls && !offers) queue.shift();
    return queue.length > 1 ? queue.shift()! : queue[0]!;
  });
  const provider = input.fault.providerIdOverride
    ? Object.assign(rawProvider, { id: input.fault.providerIdOverride })
    : rawProvider;
  const before = async () => {
    if (input.onTotalCall() > 30) throw new Error('unbounded model calls');
    const calls = input.onCall();
    if (input.fault.keyCurrent && !input.fault.keyCurrent()) {
      return providerFailure({
        code: 'credential_unavailable',
        message: 'synthetic rotated key',
        retryable: false,
      });
    }
    await input.fault.onModel?.(calls);
    return input.fault.code
      ? providerFailure({
          code: input.fault.code,
          message: 'synthetic',
          retryable: false,
        })
      : undefined;
  };
  const generate = provider.generate.bind(provider);
  provider.generate = (async (...args: Parameters<typeof generate>) =>
    (await before()) ?? generate(...args)) as typeof generate;
  if (provider.stream) {
    const stream = provider.stream.bind(provider);
    provider.stream = async function* (...args: Parameters<typeof stream>) {
      const failed = await before();
      if (failed) yield failed;
      else yield* stream(...args);
    } as typeof stream;
  }
  return provider;
}

export function createFaultStorageProxy(
  realStorage: ReturnType<typeof createConversationArtifactStorage>,
  fault: VisitSceneFault,
  markHit: () => void,
) {
  return new Proxy(realStorage, {
    get(target, key) {
      const value = target[key as keyof typeof target];
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (
          fault.failStorage?.test(String(key)) &&
          !/^(read|list|load|get)/.test(String(key))
        ) {
          markHit();
          return Promise.reject(new Error('synthetic storage failure'));
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}
