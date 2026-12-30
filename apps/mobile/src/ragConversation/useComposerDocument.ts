import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import type {
  ComposerDocument,
  ComposerDocumentKind,
} from './composerDocuments';
import { ownComposerDocumentScope } from './composerDocumentScope';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSessions } from './conversationSessionTypes';
import { sendComposerDocument } from './sendComposerDocument';

export type ComposerDocumentScope = {
  readonly store: ConversationSessions;
  readonly id: number;
  readonly enabled: boolean;
  readonly isEntryCurrent?: () => boolean;
  readonly modelRevision?: number;
};

/** One kind of attachment as this mounted composer sees it. The choice belongs
 * to the app, and so does its Send; only the pickers end with this composer. */
export function useComposerDocument<Kind extends ComposerDocumentKind>(
  kind: Kind,
  scope: ComposerDocumentScope,
) {
  const { store, id, enabled } = scope;
  const { documents } = store.directPhotoDrafts;
  useSyncExternalStore(documents.subscribe, documents.version);
  const latest = useRef(scope);
  latest.current = scope;
  const sends = useRef(new Set<AbortController>());
  const mounted = useRef(false);
  const current = useCallback(
    (options?: {
      purpose?: 'display';
      sending?: boolean;
      ordinary?: boolean;
    }) =>
      (options?.sending
        ? store.selectionUnchanged?.() !== false
        : mounted.current) &&
      ownComposerDocumentScope({
        store,
        id,
        enabled,
        entry: latest.current.isEntryCurrent,
        modelRevision: latest.current.modelRevision,
        ...options,
      }),
    [store, id, enabled],
  );
  const stop = useCallback(() => {
    for (const controller of sends.current) controller.abort();
    sends.current.clear();
  }, []);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [store, id]);
  /** The person's own Stop in this composer also ends this Send. */
  const track = useCallback((controller: AbortController) => {
    sends.current.add(controller);
    return () => {
      sends.current.delete(controller);
    };
  }, []);

  return {
    documents,
    document: documents.find(kind),
    current,
    stop,
    /** A press that cannot start says so and leaves everything in the composer.
     * A locked or inactive app starts nothing and shows nothing new. */
    refuse(reason?: string) {
      if (!store.directPhotoDrafts.paused()) store.refuseSend(id, reason);
    },
    track,
    async send(
      document: ComposerDocument,
      onSend: ConversationScreenProps['onSend'],
      {
        ready,
        observe,
      }: Pick<Parameters<typeof sendComposerDocument>[0], 'ready' | 'observe'>,
    ) {
      // Consent is asked for each Send and never moves to another model.
      const { modelRevision } = scope;
      let release = () => {};
      await sendComposerDocument({
        store,
        id,
        onSend,
        document,
        ready,
        observe,
        started: controller => {
          release = track(controller);
        },
        current: () =>
          latest.current.modelRevision === modelRevision &&
          current({ sending: true }),
      }).finally(() => release());
    },
  };
}
