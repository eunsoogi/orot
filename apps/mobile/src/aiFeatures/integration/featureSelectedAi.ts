import {
  requireSelectedAi,
  resolveSelectedAiProvider,
  type SelectedAiResolverOptions,
} from './provider';

/** Only a scoped fresh Conversation caller may request the optional local typed port. */
export function featureSelectedAi(options?: SelectedAiResolverOptions) {
  return async (scope?: 'conversation') =>
    requireSelectedAi(
      await resolveSelectedAiProvider(options, undefined, scope),
    );
}
