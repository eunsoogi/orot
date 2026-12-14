import { createContext } from 'react';

// The shared chooser opts in only where it can consume the two live callbacks.
// Never expose row IDs, storage handles, permissions or a sender to the sheet.
export const ReferencePickerEnabled = createContext(true);
export const ConversationReferenceActions = createContext<{
  files?: () => void;
  recordings(): void;
  materials(): void;
} | null>(null);
