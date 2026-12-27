import { createContext } from 'react';

// Files is optional so a missing native picker leaves the other sources usable.
// Never expose row IDs, storage handles, permissions or a sender to the sheet.
export const ReferencePickerEnabled = createContext(true);
export const ConversationReferenceActions = createContext<{
  files?: () => void;
  recordings(): void;
  materials(): void;
  health?(): void;
} | null>(null);
