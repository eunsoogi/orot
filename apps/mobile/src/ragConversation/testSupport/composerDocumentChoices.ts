import './mockConversationFilePicker';
import './mockSelectedFileAuthorization';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import {
  onDeviceFileSelection,
  syntheticFileSelection,
} from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { t } from '../../i18n';
import {
  consumeVerifiedConversationFile,
  consumeVerifiedLocalFileText,
  pickConversationFile,
} from '../conversationFileNativeModule';
import type { RagConversationObserver } from '../conversationObserver';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import { syntheticFileGrant, syntheticFileRead } from './approveSyntheticFile';

/** One synthetic choice of every kind, made through the app's own + menu and
 * pickers. Only the sources behind the pickers are synthetic. */
const savedAt = '2026-02-01T00:00:00.000Z';
const mockRecording = {
  kind: 'audio_recording',
  id: 'synthetic-recording',
  key: 'synthetic-recording',
  title: 'Synthetic recording',
  createdAt: savedAt,
};
const mockMaterial = { kind: 'visit_questions', savedAt };
const mockObservation = {
  kind: 'health_observation',
  record: healthObservation('synthetic-mass', 'body_mass', savedAt),
};
/** The last check of a held choice, right before its Send. */
export const mockSourceReady = jest.fn(async () => true);
const mockHold = (current: () => boolean) => async () =>
  current() && (await mockSourceReady())
    ? { current, dispose: () => {} }
    : undefined;

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  ...jest.requireActual('../../encounterReview/localEncounterProtection'),
  bindLocalProtectedDataGeneration: () => async (current?: () => boolean) =>
    current?.() ?? true,
}));
jest.mock('../../routes/recentSourceReader', () => ({
  loadRecentSourceMaterial: async () => [mockRecording],
}));
jest.mock('../recordingTranscriptPin', () => ({
  pinRecordingTranscript: async () => {
    let live = true;
    const current = () => live;
    return {
      current,
      retire: () => {
        live = false;
      },
      hold: mockHold(current),
    };
  },
}));
jest.mock('../../routes/recentSourceStorage', () => ({
  loadRecentSourceStorage: async () => ({
    openLocalAgentMemoryDatabase: async () => ({}),
    isCurrentLocalAgentMemoryDatabase: () => true,
  }),
}));
jest.mock('../generatedMaterialSelection', () => ({
  generatedMaterialSelection: async (_db: unknown, current: () => boolean) => ({
    rows: [mockMaterial],
    remove: () => {},
    pick: async () => ({
      preview: mockMaterial,
      identity: () => ({}),
      read: async () => 'Synthetic result',
      holdRevision: mockHold(current),
      retired: () => false,
      recheck: async () => current() && mockSourceReady(),
    }),
  }),
}));
jest.mock('../pinHealthRecords', () => ({
  ...jest.requireActual('../pinHealthRecords'),
  pinHealthRecords: (
    _db: unknown,
    records: unknown,
    current: () => boolean,
  ) => ({ records, retired: () => false, hold: mockHold(current) }),
}));
jest.mock('../healthRecordBrowser', () => ({
  ...jest.requireActual('../healthRecordBrowser'),
  createHealthRecordBrowser: () => ({
    state: () => ({
      category: 'all',
      range: { kind: 'week' },
      applied: {},
      entries: [mockObservation],
      status: 'ready',
      more: false,
      checked: new Map([['synthetic', mockObservation]]),
    }),
    owner: () => ({ database: {}, current: () => true }),
    load: () => {},
    dispose: () => {},
    suspend: () => {},
    removed: () => {},
    refused: () => {},
  }),
}));

export const documentKinds = [
  'file',
  'recording',
  'material',
  'health',
] as const;
export type DocumentKind = (typeof documentKinds)[number];

const menu = {
  file: 'files',
  recording: 'recordings',
  material: 'materials',
  health: 'health',
} as const;
const choose = {
  file: () => undefined,
  recording: () => screen.findByTestId('recording-details-synthetic-recording'),
  material: () => screen.findByTestId('generated-material-option-0'),
  health: () => screen.findByTestId('conversation-health-attach'),
};

export const chip = (kind: DocumentKind) =>
  screen.queryByTestId(`conversation-${kind}-selection`);
export const removeChip = (kind: DocumentKind) =>
  screen.getByTestId(`conversation-${kind}-remove`);

export async function attachDocument(kind: DocumentKind) {
  if (kind === 'file')
    jest.mocked(pickConversationFile).mockResolvedValueOnce({
      id: 'synthetic-file',
      mediaType: 'text/plain',
      byteCount: 11,
    });
  await fireEvent.press(
    screen.getByRole('button', { name: t('ragConversation.attachment.open') }),
  );
  const { onDismiss } = screen.getByTestId(
    'conversation-attachment-sheet',
  ).props;
  await fireEvent.press(screen.getByTestId(`attachment-choice-${menu[kind]}`));
  await act(async () => onDismiss());
  const row = await choose[kind]();
  if (row) await fireEvent.press(row);
  await waitFor(() => expect(chip(kind)).toBeTruthy());
}

/** The model that the next file Send finds, with its Settings consent. */
export function fileModel(model: string) {
  const live = { current: () => true, subscribe: () => () => {} };
  const { status, sections, contentHash } = syntheticFileRead;
  jest.mocked(conversationSelectedFilePorts.authorization).mockResolvedValue({
    ...live,
    selected:
      model === 'on-device' ? onDeviceFileSelection : syntheticFileSelection(),
  });
  jest
    .mocked(conversationSelectedFilePorts.grant)
    .mockResolvedValue(syntheticFileGrant);
  jest
    .mocked(consumeVerifiedConversationFile)
    .mockResolvedValue(syntheticFileRead);
  jest
    .mocked(consumeVerifiedLocalFileText)
    .mockResolvedValue({ status, sections, contentHash });
}

/** What the model's turn received for each kind. */
export const sentDocument = (
  kind: DocumentKind,
  observer?: RagConversationObserver,
) =>
  ({
    file: observer?.selectedLocalFile,
    recording: observer?.selectedRecordingTranscript,
    material: observer?.selectedMaterial,
    health: observer?.selectedHealthRecords,
  })[kind];
