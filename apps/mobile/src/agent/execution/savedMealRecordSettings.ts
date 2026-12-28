import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import {
  mealRecordPermissionFor,
  mealRecordPermissions,
} from './conversationSettingsPermissions';
import {
  openSavedConversationGrantEditor,
  productionConversationGrantEditorServices,
  type ConversationGrantEditorServices,
} from './savedConversationGrantEditor';
import { settingsPermissionKey } from './settingsConsentGrant';

const mealKeys = new Set(mealRecordPermissions.map(settingsPermissionKey));

export type MealRecordSettingsServices = ConversationGrantEditorServices;

/** Open only the protected, already-saved conversation owner; never use pending or inferred model selections. */
export async function readSavedMealRecordSettings(
  signal: AbortSignal,
  services: MealRecordSettingsServices = productionConversationGrantEditorServices,
) {
  const editor = await openSavedConversationGrantEditor(signal, services);
  if (!editor) return null;
  const retained = editor.model.permissions.filter(
    row => !mealKeys.has(settingsPermissionKey(row)),
  );
  const permitted = new Set(
    retained.flatMap(row => {
      const exact = mealRecordPermissionFor(row);
      return exact ? [settingsPermissionKey(exact)] : [];
    }),
  );
  // Preserve canonical mealRecordPermissions ordering while scoping to retained base rows.
  const permittedRows = mealRecordPermissions.filter(row =>
    permitted.has(settingsPermissionKey(row)),
  );
  const existing = new Set(editor.model.permissions.map(settingsPermissionKey));
  // A partial historical grant can authorize the exact existing rows. It can
  // only be removed here, not upgraded into all enabled purposes.
  const count = [...mealKeys].filter(key => existing.has(key)).length;
  const targetCount = permitted.size > 0 ? permitted.size : mealKeys.size;
  const enabled =
    count > 0 &&
    count === targetCount &&
    [...permitted].every(key => existing.has(key));
  const partial = count > 0 && !enabled;
  const canChange = (next: boolean) =>
    !editor.searchFault &&
    (next ? count === 0 && permitted.size > 0 : count > 0);
  return {
    enabled,
    partial,
    searchFault: editor.searchFault,
    canChange,
    selected: editor.saved,
    recipient: editor.recipient,
    isCurrent: editor.isCurrent,
    subscribe: editor.owner.subscribeInvalidation,
    write: (next: boolean, reviewed: () => boolean) => {
      if (!canChange(next)) return Promise.resolve(false);
      return editor.commitPermissions(
        next ? [...retained, ...permittedRows] : retained,
        reviewed,
      );
    },
  };
}

export function subscribeSavedMealRecordSettings(
  listener: () => void,
  settled?: () => void,
) {
  return providerSelectionStore.subscribeChanges(listener, settled);
}
