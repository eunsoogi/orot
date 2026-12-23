import { nativeHandoffFence } from '../../providers/recording/nativeHandoffFence';
import {
  beginAsyncIterable,
  providerFailure,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import type {
  HoldRecordingRevision,
  RecordingRevisionWitness,
} from './recordingRevisionHold';

const stale = () =>
  providerFailure({
    code: 'provider_unavailable',
    message: 'The selected recording changed before dispatch.',
    retryable: false,
  });

/** Keep the source's read witness and a fresh native sample at the innermost
 * synchronous adapter handoff. This cannot make an external network send atomic. */
export function guardSelectedRecordingProvider(
  provider: LanguageModelProvider,
  protectedCurrent: () => Promise<boolean>,
  current: () => boolean,
  holdRevision?: HoldRecordingRevision,
): LanguageModelProvider {
  const sample = async () => {
    let witness: RecordingRevisionWitness | undefined;
    try {
      if (holdRevision) witness = await holdRevision();
      if ((holdRevision && !witness) || !(await protectedCurrent())) {
        witness?.dispose();
        return;
      }
      return { witness };
    } catch {
      witness?.dispose();
      return;
    }
  };
  const handoff = holdRevision ? nativeHandoffFence(provider) : undefined;
  if (handoff) {
    // A wrapped adapter object that cannot honor the innermost fence is not safe to use here.
    if (handoff.kind === 'refused')
      return {
        ...provider,
        generate: async () => stale(),
        async *stream() {
          yield stale();
        },
      };
    const fence = async () => {
      const admitted = await sample();
      if (!admitted?.witness) return;
      const witness = admitted.witness;
      return {
        current: () => current() && witness.current(),
        dispose: () => witness.dispose(),
      };
    };
    return handoff.withFence(fence);
  }
  return {
    ...provider,
    async generate(request, options) {
      const admitted = await sample();
      try {
        if (
          !admitted ||
          options?.signal?.aborted ||
          !current() ||
          admitted.witness?.current() === false
        )
          return stale();
        return provider.generate(request, options);
      } finally {
        admitted?.witness?.dispose();
      }
    },
    ...(provider.stream
      ? {
          async *stream(request, options) {
            const admitted = await sample();
            let started;
            try {
              if (
                admitted &&
                !options?.signal?.aborted &&
                current() &&
                admitted.witness?.current() !== false
              ) {
                started = beginAsyncIterable(
                  provider.stream!(request, options),
                );
              }
            } finally {
              admitted?.witness?.dispose();
            }
            if (!started) {
              yield stale();
              return;
            }
            yield* started;
          },
        }
      : {}),
  };
}
