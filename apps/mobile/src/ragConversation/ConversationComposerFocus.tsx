import { createContext, useRef, type ReactNode } from 'react';
import type { HealthPatternComposerTurn } from './healthPatternComposerTurn';
import type { ComposerInputInstance } from './ConversationComposerInput';

export const ConversationHealthPatternCapture = createContext<
  | React.RefObject<(() => HealthPatternComposerTurn | undefined) | null>
  | undefined
>(undefined);

/** An opt-in screen can focus its already-mounted shared composer without submitting or changing its draft. */
export const ConversationComposerFocus = createContext<
  React.RefObject<ComposerInputInstance | null> | undefined
>(undefined);

export function ConversationComposerFocusScope({
  enabled,
  children,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  const input = useRef<ComposerInputInstance>(null);
  const capture = useRef<(() => HealthPatternComposerTurn | undefined) | null>(
    null,
  );
  return (
    <ConversationComposerFocus.Provider value={enabled ? input : undefined}>
      <ConversationHealthPatternCapture.Provider
        value={enabled ? capture : undefined}
      >
        {children}
      </ConversationHealthPatternCapture.Provider>
    </ConversationComposerFocus.Provider>
  );
}
