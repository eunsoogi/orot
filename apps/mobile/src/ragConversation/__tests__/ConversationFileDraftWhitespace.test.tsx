import { act, fireEvent, screen } from '@testing-library/react-native';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import {
  selectedFileRouteChanges,
  syntheticFileSelection,
  syntheticFileTransport,
} from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import { renderStagedFileComposer } from '../testSupport/stagedFileComposer';

jest.mock('../conversationFileNativeModule', () => ({
  hasConversationFilePicker: jest.fn(() => true),
  pickConversationFile: jest.fn(),
  removeConversationFile: jest.fn(async () => {}),
  invalidateConversationFileDraft: jest.fn(async () => {}),
  consumeVerifiedConversationFile: jest.fn(async () => null),
  conversationFileErrorCode: jest.fn(() => 'UNAVAILABLE'),
}));

jest.mock('../conversationSelectedFileAuthorization', () => ({
  conversationSelectedFilePorts: {
    authorization: jest.fn(),
    grant: jest.fn(),
    confirm: jest.fn(),
  },
}));

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;
type Path = (input: {
  selected: ReadySelection;
  storeChange: () => void;
}) => boolean | Promise<boolean>;

// Synthetic drafts only: leading, trailing and inner spaces and line breaks.
const DRAFTS = [
  '  Synthetic question 3916  ',
  '\n\tSynthetic  question\n\n3916 \n',
  ' 합성   질문\n3916\n ',
];

// The composer's stop control appears once the re-rendered session is busy.
let refresh: () => Promise<unknown> | unknown = () => {};
const pressCancel = async () => {
  await act(async () => {
    await refresh();
  });
  await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
};

const PATHS: ReadonlyArray<readonly [string, Path]> = [
  ['a refused confirmation', () => false],
  [
    'removing the attachment during confirmation',
    () => {
      fireEvent.press(screen.getByTestId('conversation-file-remove'));
      return true;
    },
  ],
  [
    'cancelling the send during confirmation',
    async () => {
      await pressCancel();
      return true;
    },
  ],
  [
    'an approved model change (route_changed)',
    ({ selected }) => {
      selectedFileRouteChanges.model(selected);
      return true;
    },
  ],
  [
    'an approved settings-store change (route_changed)',
    ({ storeChange }) => {
      storeChange();
      return true;
    },
  ],
];

async function stage(
  draftText: string,
  onConfirm?: Path,
  { grant = true, bytes = false } = {},
) {
  jest.clearAllMocks();
  if (bytes)
    jest
      .mocked(fileNative.consumeVerifiedConversationFile)
      .mockResolvedValueOnce({
        mediaType: 'text/plain',
        base64: 'SGVsbG8gd29ybGQ=',
        byteCount: 11,
        utf8Text: 'Hello world',
      });
  const transport = syntheticFileTransport();
  const selected = syntheticFileSelection(transport) as ReadySelection;
  let routeCurrent = true;
  const listeners = new Set<() => void>();
  const storeChange = () => {
    routeCurrent = false;
    listeners.forEach(listener => listener());
  };
  jest.mocked(conversationSelectedFilePorts.authorization).mockResolvedValue({
    selected,
    current: () => routeCurrent,
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  jest
    .mocked(conversationSelectedFilePorts.grant)
    .mockResolvedValue(
      grant ? { current: () => true, subscribe: () => () => {} } : null,
    );
  jest
    .mocked(conversationSelectedFilePorts.confirm)
    .mockImplementationOnce(async () =>
      onConfirm ? onConfirm({ selected, storeChange }) : true,
    );
  const rendered = await renderStagedFileComposer(draftText);
  refresh = rendered.refresh;
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  await act(async () => {});
  return {
    ...rendered,
    transport,
    dispose: () => {
      rendered.view.unmount();
      rendered.store.dispose();
    },
  };
}

describe.each(PATHS)('%s', (_name, onConfirm) => {
  test.each(DRAFTS)('restores draft %j byte for byte', async text => {
    const { draft, transport, dispose } = await stage(text, onConfirm);
    try {
      expect(conversationSelectedFilePorts.confirm).toHaveBeenCalledTimes(1);
      expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
      expect(transport).not.toHaveBeenCalled();
      expect(draft()).toBe(text);
    } finally {
      dispose();
    }
  });
});

test.each(DRAFTS)(
  'missing Settings consent keeps draft %j unchanged',
  async text => {
    const { draft, dispose } = await stage(text, undefined, { grant: false });
    try {
      expect(conversationSelectedFilePorts.confirm).not.toHaveBeenCalled();
      expect(draft()).toBe(text);
    } finally {
      dispose();
    }
  },
);

test.each(DRAFTS)(
  'removing the attachment before sending leaves draft %j untouched',
  async text => {
    jest.clearAllMocks();
    const { draft, view, store } = await renderStagedFileComposer(text);
    try {
      await fireEvent.press(screen.getByTestId('conversation-file-remove'));
      await act(async () => {});
      expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
      expect(draft()).toBe(text);
    } finally {
      view.unmount();
      store.dispose();
    }
  },
);

test.each(DRAFTS)(
  'an approved send still gives the model the trimmed text of %j',
  async text => {
    const { transport, dispose } = await stage(text, undefined, {
      bytes: true,
    });
    try {
      await act(async () => {});
      expect(transport).toHaveBeenCalledTimes(1);
      const body = JSON.parse(transport.mock.calls[0][0].body ?? '{}');
      expect(body.messages[0].content[1].text).toBe(text.trim());
    } finally {
      dispose();
    }
  },
);
