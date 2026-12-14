import { runOrdinaryLocalTextGraph } from '@orot/agent-runtime';
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { invokeSelectedLocalMedGemmaPlainText } from '../providers/medgemma/selectedLocalMedGemmaPlainText';
import { isLocalMedGemmaSelection } from '../providers/medgemma/localMedGemmaSelection';
import type { ConversationSessions } from './conversationSessionTypes';
import { useRootConversationVisibilitySubscription } from './ConversationSessionsContext';
import {
  optionalConversationExecutionModule,
  subscribeToOrdinaryLocalPresentationRetirement,
} from './conversationExecutionNativeModule';
type OrdinaryRun = { current(): boolean; cancel(): void };
let nextCorrelation = 0;
export function useSelectedOrdinaryLocalComposer(
  id: number,
  routeKey: string | undefined,
  revision: number | undefined,
  draftAtRender: string,
  eligible: () => boolean,
  store: ConversationSessions,
) {
  const subscribeRoot = useRootConversationVisibilitySubscription();
  const candidate =
    Platform.OS === 'ios' && optionalConversationExecutionModule();
  const bridge =
    candidate &&
    candidate.openOrdinaryLocalText &&
    candidate.runOrdinaryLocalText &&
    candidate.cancelOrdinaryLocalText
      ? candidate
      : undefined;
  const eligibility = useRef(eligible);
  eligibility.current = eligible;
  const latestDraft = useRef(draftAtRender);
  latestDraft.current = draftAtRender;
  const running = useRef<OrdinaryRun | null>(null);
  const [pending, setPending] = useState(false);
  const display = useRef<
    ReturnType<ConversationSessions['bindOrdinaryLocalDisplay']> | undefined
  >(undefined);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    setFailed(false);
    setPending(false);
    if (!bridge) return;
    const mounted = store.bindOrdinaryLocalDisplay(id);
    const retire = (reset = true) => {
      if (display.current !== mounted) return;
      const owner = running.current;
      running.current = null;
      owner?.cancel();
      mounted.clear();
      if (reset) {
        setFailed(false);
        setPending(false);
      }
    };
    const unsubscribe = subscribeToOrdinaryLocalPresentationRetirement(
      bridge,
      retire,
    );
    if (!unsubscribe) return;
    display.current = mounted;
    const unwatch = mounted.watch(store.subscribe, retire, subscribeRoot);
    return () => {
      unsubscribe();
      unwatch();
      retire(false);
      if (display.current === mounted) display.current = undefined;
    };
  }, [bridge, id, routeKey, revision, store, subscribeRoot]);
  useLayoutEffect(() => {
    if (!eligible()) display.current?.clear();
    const owner = running.current;
    if (!owner || owner.current()) return;
    // A committed edit or lost composer eligibility retires the native turn,
    // rather than spending the remaining work just to discard its answer.
    running.current = null;
    owner.cancel();
    setPending(false);
  }, [draftAtRender, eligible]);
  return {
    failed,
    pending,
    stop() {
      if (!running.current) return false;
      running.current.cancel();
      running.current = null;
      setPending(false);
      return true;
    },
    send(draft: string, runAlreadySelectedStockRoute: () => void) {
      if (
        !bridge?.openOrdinaryLocalText ||
        !bridge.runOrdinaryLocalText ||
        !eligibility.current()
      )
        return false;
      if (running.current) return true;
      const text = draft.trim();
      if (!text) return false;
      const publish = display.current?.begin(draft);
      const correlation = `ordinary-${++nextCorrelation}`;
      const abort = new AbortController();
      const owner: OrdinaryRun = {
        current: () =>
          running.current === owner &&
          eligibility.current() &&
          latestDraft.current === draft &&
          AppState.currentState === 'active',
        cancel() {
          if (abort.signal.aborted) return;
          abort.abort();
          try {
            bridge.cancelOrdinaryLocalText?.(correlation);
          } catch {
            // A retired bridge may throw. The local owner remains revoked and
            // Stop or final settlement must still release the composer.
          }
        },
      };
      running.current = owner;
      setPending(true);
      setFailed(false);
      const current = owner.current;
      (async () => {
        const raw = await bridge.openOrdinaryLocalText?.(correlation);
        if (!current() || abort.signal.aborted) return;
        if (!raw || typeof raw !== 'object' || !('status' in raw)) {
          setFailed(true);
          return;
        }
        if (raw.status === 'not-selected') {
          // Only this exact native branch may use the existing selected route.
          running.current = null;
          setPending(false);
          runAlreadySelectedStockRoute();
          return;
        }
        // Only a visible, exact editor owner may use the selected native lane.
        if (
          !publish ||
          raw.status !== 'selected' ||
          !('token' in raw) ||
          typeof raw.token !== 'string' ||
          !/^[0-9a-f-]{36}$/i.test(raw.token) ||
          !('providerId' in raw) ||
          typeof raw.providerId !== 'string' ||
          !('modelId' in raw) ||
          typeof raw.modelId !== 'string'
        ) {
          setFailed(true);
          return;
        }
        // Only the real native open supplies provider/model identity and token.
        const selection = { providerId: raw.providerId, modelId: raw.modelId };
        if (!isLocalMedGemmaSelection(selection)) {
          setFailed(true);
          return;
        }
        const token = raw.token;
        const live = () => current() && !abort.signal.aborted;
        const subscribe = (listener: () => void) => {
          abort.signal.addEventListener('abort', listener, { once: true });
          return () => abort.signal.removeEventListener('abort', listener);
        };
        let opened = false;
        const response = await runOrdinaryLocalTextGraph({
          current: live,
          signal: abort.signal,
          invokeOnce: graphSignal =>
            invokeSelectedLocalMedGemmaPlainText(
              selection,
              { current: live, subscribe },
              {
                async openSelectedPlainText(signal) {
                  if (opened || !live() || signal.aborted) return;
                  opened = true;
                  return {
                    selection,
                    current: live,
                    subscribe,
                    async generate(request, requestSignal) {
                      const message = request.messages[0];
                      const parts =
                        message?.role === 'user' ? message.content : undefined;
                      const normalizedText =
                        typeof parts === 'string'
                          ? parts
                          : parts?.length === 1 && parts[0]?.type === 'text'
                            ? parts[0].text
                            : undefined;
                      if (
                        request.messages.length !== 1 ||
                        normalizedText !== text ||
                        !live() ||
                        requestSignal.aborted
                      )
                        return { status: 'unavailable' };
                      const result = await bridge.runOrdinaryLocalText?.(
                        correlation,
                        token,
                        text,
                      );
                      if (!live() || requestSignal.aborted)
                        return { status: 'interrupted' };
                      if (
                        !result ||
                        typeof result !== 'object' ||
                        !('status' in result) ||
                        result.status !== 'complete' ||
                        !('text' in result) ||
                        typeof result.text !== 'string' ||
                        !result.text.trim()
                      )
                        return { status: 'unavailable' };
                      return {
                        status: 'verified-stop',
                        response: {
                          text: result.text,
                          toolCalls: [],
                          finishReason: 'complete',
                        },
                      };
                    },
                  };
                },
              },
              { messages: [{ role: 'user', content: text }] },
              graphSignal,
            ),
        });
        if (!live()) return;
        if (response?.finishReason === 'complete' && response.text.trim())
          publish(response.text);
        else setFailed(true);
      })()
        .catch(() => {
          if (current()) setFailed(true);
        })
        .finally(() => {
          owner.cancel();
          if (running.current !== owner) return;
          running.current = null;
          setPending(false);
        });
      return true;
    },
  };
}
