import { createContext, useContext, useLayoutEffect } from 'react';

export type AttachTypedConversationService = (
  service: object,
) => (() => void) | undefined;

export const TypedConversationRootOwner = createContext<
  AttachTypedConversationService | undefined
>(undefined);

export function useOwnedTypedConversationBinding(services: object | null) {
  const attach = useContext(TypedConversationRootOwner);
  useLayoutEffect(() => {
    if (services) return attach?.(services);
  }, [attach, services]);
}
