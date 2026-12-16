import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import type { ConversationA2UINode } from './conversationA2UI';
import { createConversationA2UIInteractions } from './conversationA2UIInteractions';
import {
  conversationA2UIScopedActionsFor,
  scopedA2UIConversationAction,
  type ConversationA2UIScopedActionPayload,
  type ConversationA2UIScopedActionSpec,
} from './conversationA2UIScopedAction';

interface ScopedActionHost {
  readonly dispatch: (spec: ConversationA2UIScopedActionSpec) => void;
}

const ConversationA2UIScopedActionHost = createContext<
  ScopedActionHost | undefined
>(undefined);

/** Owns the one-use gesture receipt and live retirement boundary for scoped
 * action buttons on a single mounted surface. Archived or lost owners never dispatch. */
export function ConversationA2UIScopedActionProvider({
  root,
  surface,
  isCurrent,
  owner,
  children,
}: {
  readonly root: ConversationA2UINode;
  readonly surface: string | undefined;
  readonly isCurrent: () => boolean;
  readonly owner?: {
    readonly canAct?: () => boolean;
    readonly subscribe?: (listener: () => void) => () => void;
    readonly dispatchAction?: (
      root: ConversationA2UINode,
      payload: ConversationA2UIScopedActionPayload,
    ) => boolean;
  };
  readonly children: ReactNode;
}) {
  const canAct = owner?.canAct;
  const subscribe = owner?.subscribe;
  const dispatchAction = owner?.dispatchAction;
  const actions = conversationA2UIScopedActionsFor(root);
  const [host, setHost] = useState<ScopedActionHost | undefined>(undefined);
  const active = useRef<ScopedActionHost | undefined>(undefined);

  useLayoutEffect(() => {
    if (!actions?.length || !surface || !dispatchAction) {
      active.current = undefined;
      setHost(undefined);
      return;
    }
    const token = {};
    let retired = false;
    let instance: ScopedActionHost | undefined;
    const store = createConversationA2UIInteractions({
      owner: token,
      surfaceId: surface,
      renderedComponentIds: new Set(actions.map(item => item.buttonId)),
      allowedActionNames: new Set([scopedA2UIConversationAction]),
      fields: [],
      events: actions.map(item => ({
        componentId: item.buttonId,
        name: scopedA2UIConversationAction,
        context: [],
      })),
      isCurrent: () => !retired && active.current === instance && isCurrent(),
    });
    if (!store) {
      active.current = undefined;
      setHost(undefined);
      return;
    }
    const retire = () => {
      retired = true;
      store.retire();
      if (active.current === instance) active.current = undefined;
      setHost(current => (current === instance ? undefined : current));
    };
    instance = {
      dispatch(spec) {
        if (canAct?.() === false) return;
        if (retired || active.current !== instance || !isCurrent()) {
          retire();
          return;
        }
        const target = {
          owner: token,
          surfaceId: surface,
          componentId: spec.buttonId,
        };
        const receipt = store.prepareAction(
          target,
          scopedA2UIConversationAction,
        );
        const envelope = receipt && store.consumeAction(target, receipt);
        // Consume once and retire immediately so duplicate or stale presses cannot re-fire.
        retire();
        if (!envelope) return;
        dispatchAction(root, { action: envelope, label: spec.label });
      },
    };
    active.current = instance;
    setHost(instance);
    const stop = subscribe?.(() => {
      if (!isCurrent()) retire();
    });
    return () => {
      stop?.();
      retire();
    };
  }, [actions, canAct, dispatchAction, isCurrent, root, subscribe, surface]);

  return (
    <ConversationA2UIScopedActionHost.Provider value={host}>
      {children}
    </ConversationA2UIScopedActionHost.Provider>
  );
}

export function ConversationA2UIScopedActionButton({
  spec,
}: {
  readonly spec: ConversationA2UIScopedActionSpec;
}) {
  const host = useContext(ConversationA2UIScopedActionHost);
  if (!host) return <AppText allowFontScaling>{spec.label}</AppText>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spec.label}
      style={styles.button}
      onPress={() => host.dispatch(spec)}
    >
      <AppText allowFontScaling>{spec.label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    paddingHorizontal: appSpacing.md,
    justifyContent: 'center',
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.full,
  },
});
