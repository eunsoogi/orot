import { fireEvent, screen, within } from '@testing-library/react-native';
import { savedLabel } from '../savedAttachmentLabel';
import { openSource } from './openConversationReferencePicker';
import { AppState, Pressable, Text } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import {
  bindCanonicalEvidenceOwner,
  currentCanonicalEvidenceOwner,
} from '../../storage/canonicalEvidenceOwner';
import * as confirmation from '../confirmSelectedSource';
import * as protection from '../conversationRecordingPickerPage';
import * as storage from '../../routes/recentSourceStorage';
import { useSyncExternalStore } from 'react';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { ConversationRecordingComposer } from '../ConversationRecordingComposer';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import type { createConversationSessions } from '../conversationSessions';
import { useGeneratedMaterialPicker } from '../useGeneratedMaterialPicker';

type Store = ReturnType<typeof createConversationSessions>;

export function PatternComposer({
  store,
  modelRevision,
  onSend,
}: {
  store: Store;
  modelRevision: number;
  onSend: ConversationScreenProps['onSend'];
}) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session = snapshot.sessions.find(
    item => item.id === snapshot.activeId,
  )!;
  return (
    <AttachmentChooserEnabled.Provider value>
      <ConversationRecordingComposer
        unified
        ordinaryEntry
        routeKey="overview"
        modelRevision={modelRevision}
        session={session}
        store={store}
        send={onSend}
        onChangeText={text => store.setDraft(session.id, text)}
        compact={false}
        preflightError=""
        photo={{ status: 'empty', onSelect: () => {}, onRemove: () => {} }}
      />
    </AttachmentChooserEnabled.Provider>
  );
}

export function Picker({ store }: { store: Store }) {
  const picker = useGeneratedMaterialPicker({
    store,
    id: store.getSnapshot().activeId,
    enabled: true,
    modelRevision: 1,
  });
  return (
    <>
      <Pressable accessibilityRole="button" onPress={picker.open}>
        <Text>Open generated picker</Text>
      </Pressable>
      {picker.surface}
    </>
  );
}

/** Only native boundaries are substituted; discovery, selected read and archive share one real SQLite owner. */
export function protectGeneratedPatternSelection(db: SqlDatabase) {
  const oldOwner = currentCanonicalEvidenceOwner();
  bindCanonicalEvidenceOwner(() => db);
  const oldAppState = AppState.currentState;
  AppState.currentState = 'active';
  let protectedData = true;
  const gate = jest
    .spyOn(protection, 'currentRecordingProtection')
    .mockImplementation(async () => protectedData);
  const confirm = jest
    .spyOn(confirmation, 'confirmSelectedSource')
    .mockResolvedValue(true);
  const open = jest
    .spyOn(storage, 'loadRecentSourceStorage')
    .mockResolvedValue({
      openLocalAgentMemoryDatabase: async () => db,
      isCurrentLocalAgentMemoryDatabase: owner =>
        owner === db && currentCanonicalEvidenceOwner() === db,
    } as Awaited<ReturnType<typeof storage.loadRecentSourceStorage>>);
  return {
    confirm,
    current: async () => protectedData,
    lock() {
      protectedData = false;
    },
    unlock() {
      protectedData = true;
    },
    restore() {
      open.mockRestore();
      gate.mockRestore();
      confirm.mockRestore();
      bindCanonicalEvidenceOwner(() => oldOwner);
      AppState.currentState = oldAppState;
    },
  };
}

/** Open the actual attachment route and pick the second exact object if the visible labels tie. */
export async function selectPatternFromComposer(tiedDate?: string) {
  await openSource('생성된 자료');
  if (!tiedDate) {
    await fireEvent.press(await screen.findByText('건강 패턴 찾기'));
    return;
  }
  const first = await screen.findByTestId('generated-material-option-0');
  const second = screen.getByTestId('generated-material-option-1');
  for (const [index, row] of [first, second].entries()) {
    expect(within(row).getByText('건강 패턴 찾기')).toBeVisible();
    expect(within(row).getByText(savedLabel(tiedDate, index))).toBeVisible();
  }
  await fireEvent.press(second);
}
