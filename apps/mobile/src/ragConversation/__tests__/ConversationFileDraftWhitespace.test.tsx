import { pairRows } from '../../../test-support/pairRows';
import '../testSupport/mockLocalConversationFileAttachment';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { gate } from '../../../test-support/deferred';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { syntheticFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import {
  syntheticFileGrant,
  syntheticFileRead,
} from '../testSupport/approveSyntheticFile';
import { renderStagedFileComposer } from '../testSupport/stagedFileComposer';

// Synthetic drafts only: leading, trailing and inner spaces and line breaks.
const DRAFTS = [
  '  Synthetic question 3916  ',
  '\n\tSynthetic  question\n\n3916 \n',
  ' 합성   질문\n3916\n ',
];

/** What happens while the stored Settings consent is being read. */
type Path = (changeModel: () => void) => void | Promise<void>;
const PATHS: ReadonlyArray<readonly [string, Path]> = [
  [
    'removing the attachment during the consent check',
    async () => {
      await fireEvent.press(screen.getByTestId('conversation-file-remove'));
    },
  ],
  [
    'a model change during the consent check (route_changed)',
    changeModel => changeModel(),
  ],
];

async function stage(draftText: string, path?: Path, granted = true) {
  jest.clearAllMocks();
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async current => current?.() ?? true);
  jest
    .mocked(fileNative.consumeVerifiedConversationFile)
    .mockResolvedValue(syntheticFileRead);
  const consentCheck = gate();
  let routeCurrent = true;
  const listeners = new Set<() => void>();
  jest.mocked(conversationSelectedFilePorts.authorization).mockResolvedValue({
    selected: syntheticFileSelection(),
    current: () => routeCurrent,
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  jest
    .mocked(conversationSelectedFilePorts.grant)
    .mockImplementationOnce(async () => {
      await consentCheck.wait;
      return granted ? syntheticFileGrant : null;
    });
  const rendered = await renderStagedFileComposer(draftText);
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  await path?.(() => {
    routeCurrent = false;
    listeners.forEach(listener => listener());
  });
  await act(async () => consentCheck.release());
  return {
    ...rendered,
    dispose: async () => {
      await rendered.view.unmount();
      rendered.store.dispose();
    },
  };
}

describe.each(PATHS)('%s', (_name, path) => {
  test.each(
    pairRows(PATHS, DRAFTS)
      .filter(([own]) => own[1] === path)
      .map(([, text]) => text),
  )('keeps draft %j byte for byte', async text => {
    const { draft, send, dispose } = await stage(text, path);
    try {
      expect(conversationSelectedFilePorts.grant).toHaveBeenCalledTimes(1);
      expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(draft()).toBe(text);
    } finally {
      await dispose();
    }
  });
});

test.each(DRAFTS)(
  'missing Settings consent keeps draft %j unchanged',
  async text => {
    const { draft, send, dispose } = await stage(text, undefined, false);
    try {
      expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(draft()).toBe(text);
    } finally {
      await dispose();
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
      await view.unmount();
      store.dispose();
    }
  },
);

test.each(DRAFTS)(
  'a permitted send gives the model the trimmed text of %j',
  async text => {
    const { send, dispose } = await stage(text);
    try {
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]![0]).toBe(text.trim());
    } finally {
      await dispose();
    }
  },
);
