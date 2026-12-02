// Hidden rows can outlive the process, but their UI Undo handles cannot.
const protections = new Set<{ id: string; version: number }>();
let revision = 0;

export function protectConversationPhotosForUndo(id: string, version: number) {
  const protection = { id, version };
  protections.add(protection);
  revision++;
  return () => {
    if (protections.delete(protection)) revision++;
  };
}

export const conversationPhotoUndoRevision = () => revision;

export function hasConversationPhotoUndo(id: unknown, version: unknown) {
  for (const protection of protections)
    if (protection.id === id && protection.version === version) return true;
  return false;
}
