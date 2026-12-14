import { useCallback, useContext, useRef } from 'react';
import type { SelectedNativeLiteraturePress } from '../aiFeatures/integration/sceneNativeLiteratureEntry';
import { TypedConversationRootOwner } from '../aiFeatures/integration/typedConversationRootContext';
import type { RagConversationOutcome } from './service';
import type {
  ConversationSender,
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';

/** A private route presentation inlet. No serialized request, grant or chosen ID. */
export interface MountedNativeLiteraturePress extends Pick<
  SelectedNativeLiteraturePress,
  'pressedDraft' | 'isCurrent' | 'retire'
> {
  /** The private native peer proves its issued selection and accepts Graph ownership. */
  beginGraphOwnership(): Promise<boolean>;
  runSignedGraph(signal: AbortSignal): Promise<RagConversationOutcome>;
}

export type SceneNativeLiteratureDispatch = (owner: {
  current(): boolean;
  session(): ConversationSession | undefined;
  noPhoto(): boolean;
  send(sender: ConversationSender): Promise<void>;
}) => Promise<void>;

export function nativeSceneDispatch(
  input: {
    disposed(): boolean;
    current(id: number): boolean;
    find(id: number): ConversationSession | undefined;
    photoDrafts: { get(id: number): { status: string } };
    requests: { send(id: number, sender: ConversationSender): Promise<void> };
  },
  preparing: ReadonlyMap<number, AbortController>,
) {
  return (id: number, receive: SceneNativeLiteratureDispatch) =>
    receive({
      current: () =>
        !input.disposed() && input.current(id) && !preparing.has(id),
      session: () => input.find(id),
      noPhoto: () => input.photoDrafts.get(id).status === 'empty',
      send: sender => input.requests.send(id, sender),
    });
}

export type NativeLiteratureReceiver = (
  press: MountedNativeLiteraturePress,
) => Promise<void>;

/** Reuse the existing request/store owner for Busy, Stop, failure and final publication.
 * The native admission cannot reach ordinary provider preflight or persisted selection. */
export function useNativeLiteratureReceiver(
  store: ConversationSessions,
  id: number,
  ownsEntry: () => boolean,
): NativeLiteratureReceiver | undefined {
  const typedRoot = useContext(TypedConversationRootOwner) !== undefined;
  const latest = useRef(ownsEntry);
  latest.current = ownsEntry;
  const receive = useCallback<NativeLiteratureReceiver>(
    async press => {
      if (!typedRoot) {
        press.retire();
        return;
      }
      await store.sendSelectedNativeLiterature(id, async owner => {
        const expected = press.pressedDraft;
        const exact = () =>
          owner.current() &&
          latest.current() &&
          owner.noPhoto() &&
          press.isCurrent();
        const draftCurrent = () => {
          const session = owner.session();
          return (
            exact() &&
            session?.draft === expected &&
            !session.busy &&
            !session.preparingSend
          );
        };
        try {
          if (
            !draftCurrent() ||
            !(await press.beginGraphOwnership()) ||
            !draftCurrent()
          )
            return;
          await owner.send(async (question, _history, signal) => {
            if (
              !signal ||
              !exact() ||
              signal.aborted ||
              question !== expected.trim()
            )
              return { status: 'failure', kind: 'cancelled' };
            return press.runSignedGraph(signal);
          });
        } finally {
          press.retire();
        }
      });
    },
    [id, typedRoot, store],
  );
  return typedRoot ? receive : undefined;
}
