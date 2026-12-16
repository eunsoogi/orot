import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/ownedRepositories';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState, Share } from 'react-native';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { installSavedMemoryShareRevision } from '../../storage/savedMemoryShareRevision';
import { mockManualHistoryScreenOwner } from './manualHistoryScreenOwner';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';

jest.mock('../unifiedSavedMemories', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/memory/unifiedSavedMemories',
  ),
);
jest.mock('../resumeStatementMemoryAfterRead');
jest.mock('../savedLocalMemories', () => ({
  readSavedLocalMemoryDatabase: async () =>
    ['projection', 'historical', 'quarantined'].map(id => ({
      id,
      kind: 'preference',
      text: 'Synthetic projection',
      createdAt: 1,
      provenance: { sourceIds: [], reviewState: 'user_confirmed' },
      historicalSnapshot: id === 'historical' || undefined,
      unavailableReason:
        id === 'quarantined' ? 'unverifiable_parent' : undefined,
    })),
}));
jest.mock('../openSavedGeneratedReportReferences', () => ({
  openSavedGeneratedReportReferences: async () => ({
    listSavedGeneratedReportReferences: async () => [
      { artifactId: 'report', savedAt: '2026-01-01T00:00:00Z' },
    ],
    listSavedConversationAnswers: async () => [
      { artifactId: 'answer', savedAt: '2026-01-01T00:00:00Z' },
    ],
  }),
}));

const install = mockNativeModulePerTest('OrotSavedMemoryShare');
export const draft = {
  kind: 'note' as const,
  title: 'Synthetic title',
  details: 'Synthetic original',
  effectiveDate: { status: 'unknown' as const },
};
const previous = AppState.currentState;
let restoreDigest: () => void;
beforeEach(() => {
  AppState.currentState = 'active';
  restoreDigest = installConsentFingerprint();
});
afterEach(() => {
  restoreDigest();
  jest.restoreAllMocks();
  AppState.currentState = previous;
});

/** A mounted stock list with a real primary and a controllable native boundary. */
export async function mountSavedMemoryShareBrowser(
  raw: SqlDatabase,
  mode: 'ready' | 'denied' | 'missing' | 'detached' = 'ready',
) {
  const database = guardedNativeDatabase(raw);
  const records = createRecordRepository(database);
  mockManualHistoryScreenOwner(agentMemoryDatabaseFacade(database), records);
  await database.transaction(installSavedMemoryShareRevision);
  const history = records.manualHistory;
  const first = await history.create(draft);
  const selected = await history.correct(first.id, {
    ...draft,
    details: '합성 정정본\nSecond line',
    correctionNote: 'Private synthetic edit',
  });
  const id = 'manual-history:' + selected.id;
  const eligible = jest.fn(async (ids: string[]) =>
    mode === 'denied' ? [] : ids,
  );
  const capture = jest.fn(async () => 'ticket');
  const present = jest.fn(async () => 'cancelled');
  const retire = jest.fn(() => true);
  install({
    eligible,
    capture,
    present,
    retire: mode === 'missing' ? undefined : retire,
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const genericShare = jest.spyOn(Share, 'share');
  const open = jest.fn();
  const listeners = new Set<() => void>();
  let current = true;
  const ownership = {
    isCurrent: () => current,
    isRetained: () => true,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const view = await render(
    <SavedMemoryBrowser
      ownership={ownership}
      onOpenMemory={mode === 'detached' ? undefined : open}
    />,
  );
  const surface = () => screen.getByTestId('saved-memory-swipe-' + id);
  const row = () => screen.getByTestId('saved-memory-entry-' + id);
  await waitFor(() =>
    expect(surface().props.materialActions).toHaveLength(
      mode === 'ready' ? 2 : 1,
    ),
  );
  return {
    history,
    selected,
    eligible,
    capture,
    present,
    retire,
    alert,
    genericShare,
    id,
    surface,
    row,
    open,
    view,
    leave() {
      current = false;
      for (const listener of listeners) listener();
      current = true;
    },
    press(name: string, index = 0) {
      return fireEvent(surface(), 'materialSwipeAction', {
        nativeEvent: { index, actionID: 'saved-memory-' + name + '-' + id },
      });
    },
  };
}
