import { NativeEventEmitter } from 'react-native';
import { useEffect, useRef, useState } from 'react';
import { isLocalMedGemmaSelection } from '../medgemma/localMedGemmaSelection';
import { optionalConversationExecutionModule } from '../../ragConversation/conversationExecutionNativeModule';
import type { ProviderSelection, ProviderSelectionStore } from './types';

/** The shared store may already be saved while native stock dispatch is vetoed. */
export function useEffectiveStockChoice(
  selectionStore: ProviderSelectionStore,
  checkNativeOrdinaryChoice: boolean,
) {
  const [savedSelection, setSelection] = useState<ProviderSelection | null>(
    null,
  );
  const [stockChoiceNeedsConfirmation, setNeedsConfirmation] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const confirmedRevision = useRef(0);
  useEffect(() => {
    let mounted = true;
    const revision = confirmedRevision.current;
    const current = () => mounted && confirmedRevision.current === revision;
    const bridge = checkNativeOrdinaryChoice
      ? optionalConversationExecutionModule()
      : undefined;
    const events = bridge?.ordinaryStockFallbackAllowed
      ? new NativeEventEmitter(bridge).addListener(
          'ConversationExecutionChanged',
          (event: { kind?: unknown } | null) => {
            if (!mounted || event?.kind !== 'ordinaryLocalChoiceChanged')
              return;
            const observed = ++confirmedRevision.current;
            selectionStore.load().then(
              selection => {
                if (!mounted || confirmedRevision.current !== observed) return;
                const local = isLocalMedGemmaSelection(selection);
                setSelection(local ? selection : null);
                setNeedsConfirmation(!local);
                setLoading(false);
              },
              () => {
                if (!mounted || confirmedRevision.current !== observed) return;
                setSelection(null);
                setNeedsConfirmation(true);
                setLoading(false);
              },
            );
          },
        )
      : undefined;
    Promise.all([
      selectionStore.load(),
      Promise.resolve()
        .then(async () => {
          if (!bridge?.ordinaryStockFallbackAllowed)
            return Boolean(bridge?.openOrdinaryLocalText);
          return (await bridge.ordinaryStockFallbackAllowed()) !== true;
        })
        .catch(() => true),
    ])
      .then(([selection, needsConfirmation]) => {
        if (!current()) return;
        const needsStockConfirmation =
          needsConfirmation && !isLocalMedGemmaSelection(selection);
        setNeedsConfirmation(needsStockConfirmation);
        setSelection(needsStockConfirmation ? null : selection);
      })
      .catch(() => {
        if (current()) setLoadError(true);
      })
      .finally(() => {
        if (current()) setLoading(false);
      });
    return () => {
      mounted = false;
      events?.remove();
    };
  }, [selectionStore, checkNativeOrdinaryChoice]);
  return {
    savedSelection,
    loading,
    loadError,
    stockChoiceNeedsConfirmation,
    setSavedSelection(selection: ProviderSelection) {
      confirmedRevision.current++;
      setLoading(false);
      setLoadError(false);
      setNeedsConfirmation(false);
      setSelection(selection);
    },
  };
}
