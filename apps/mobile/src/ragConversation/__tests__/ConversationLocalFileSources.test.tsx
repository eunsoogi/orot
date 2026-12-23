import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { type EvidenceReference } from '@orot/agent-runtime';
import { DailyReportSourceSheetScopeProvider } from '../../aiFeatures/integration/DailyReportSourceSheetScope';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createNavigationController } from '../../navigation/navigationController';
import { onDeviceFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import type { ConversationFileSections } from '../conversationFileTurnTypes';
import type { RagConversationObserver } from '../conversationObserver';
import { ConversationMessage } from '../ConversationMessage';
import { mockDirectPhotoAppState } from '../testSupport/mockDirectPhotoAppState';
import {
  attachLocalFileCitation,
  localFileCitationFor,
  moveLocalFileCitation,
} from '../ephemeralLocalFileCitations';

const document = [
  { pageNumber: 1, text: 'Synthetic citation alpha.' },
  { pageNumber: 2, text: 'Synthetic citation beta.' },
] as const;

function setup(
  useWrongRevision = false,
  sections: ConversationFileSections = document,
) {
  const app = mockDirectPhotoAppState();
  const modelListeners = new Set<() => void>();
  let modelCurrent = true;
  let resolve: (() => void) | undefined;
  let allow = true;
  const file = {
    sourceId: 'private-receipt',
    contentHash: 'sha256:' + 'a'.repeat(64),
    isCurrent: () => false, // The send already settled; the read has its own authority.
    protectedCurrent: async () => false,
    signal: new AbortController().signal,
    sections,
    mediaType: 'application/pdf' as const,
    route: {
      selected: onDeviceFileSelection,
      current: () => modelCurrent,
      subscribe(listener: () => void) {
        modelListeners.add(listener);
        return () => {
          modelListeners.delete(listener);
        };
      },
    },
    citationProtection: jest.fn(async (current: () => boolean) => {
      if (resolve)
        await new Promise<void>(next => {
          resolve = next;
        });
      return allow && current();
    }),
  } satisfies NonNullable<RagConversationObserver['selectedLocalFile']>;
  const registry = new LocalEvidenceReferenceRegistry();
  const reference: EvidenceReference = {
    sourceKind: 'personal_record',
    sourceId: file.sourceId,
    sourceRevision: file.contentHash,
    evidenceId: file.sourceId,
    evidenceRevision: useWrongRevision ? 'forged' : file.contentHash,
    locator: { kind: 'attached-local-document' },
    effectiveTime: null,
    reviewState: 'unreviewed',
  };
  const alias = registry.add({
    reference,
    content: 'Synthesized grounding payload',
    validate: async () => true,
    readSource: async () => ({ status: 'missing' }),
  });
  const outcome = { status: 'answer', answer: 'Synthetic answer.' };
  const row = { id: 3, role: 'assistant' as const, content: outcome.answer };
  attachLocalFileCitation({
    outcome,
    references: [alias],
    registry,
    file,
  });
  moveLocalFileCitation(outcome, row);
  const navigation = createNavigationController<'conversation' | 'other'>(
    'conversation',
  );
  const key = navigation.getSnapshot().currentRoute.key;
  const current = () => navigation.getSnapshot().currentRoute.key === key;
  const owner = Object.assign(current, {
    route: { isCurrent: current, subscribe: navigation.subscribe },
  });
  const openGeneric = jest.fn();
  return {
    app,
    file,
    row,
    openGeneric,
    navigate: () => navigation.push('other'),
    revokeModel() {
      modelCurrent = false;
      modelListeners.forEach(listener => listener());
    },
    delay: () => {
      resolve = () => {};
    },
    release: () => resolve?.(),
    lock() {
      allow = false;
      app.loseProtection();
    },
    content: (message = row) => (
      <DailyReportSourceSheetScopeProvider owner={owner}>
        <ConversationMessage
          message={message}
          onOpenSource={openGeneric}
          onLinkError={() => {}}
        />
      </DailyReportSourceSheetScopeProvider>
    ),
  };
}

test('opens actual extracted pages using the shared source UI and only the exact live row', async () => {
  const f = setup();
  try {
    expect(JSON.stringify(f.row)).not.toContain('Synthetic citation alpha');
    expect(localFileCitationFor({ ...f.row })).toBeUndefined();
    const view = await render(f.content());
    expect(screen.queryByText(/Synthetic citation alpha/)).toBeNull();
    expect(f.file.citationProtection).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('conversation-local-file-source'));
    expect(await screen.findByText(/Synthetic citation alpha/)).toBeVisible();
    expect(screen.getByText(/Synthetic citation beta/)).toBeVisible();
    expect(f.file.citationProtection).toHaveBeenCalledTimes(1);
    expect(f.openGeneric).not.toHaveBeenCalled();
    // Another projected object with the same ID cannot regain the original reader.
    await view.rerender(f.content({ ...f.row }));
    expect(screen.queryByTestId('conversation-local-file-source')).toBeNull();
    expect(screen.queryByText(/Synthetic citation alpha/)).toBeNull();
  } finally {
    f.app.restore();
  }
});

test('a file without text that can be shown says so instead of opening blank', async () => {
  const f = setup(false, []);
  try {
    await render(f.content());
    await fireEvent.press(screen.getByTestId('conversation-local-file-source'));
    expect(
      await screen.findByText('이 파일의 본문은 여기에 표시할 수 없어요.'),
    ).toBeVisible();
  } finally {
    f.app.restore();
  }
});

test('matching display title cannot open a mismatched validated revision', async () => {
  const f = setup(true);
  try {
    await render(f.content());
    expect(screen.queryByTestId('conversation-local-file-source')).toBeNull();
    expect(f.file.citationProtection).not.toHaveBeenCalled();
  } finally {
    f.app.restore();
  }
});

test.each(['route', 'model', 'cancel', 'lock'] as const)(
  'a late protected read cannot present private text after %s',
  async cause => {
    const f = setup();
    try {
      f.delay();
      await render(f.content());
      await fireEvent.press(
        screen.getByTestId('conversation-local-file-source'),
      );
      expect(screen.getByTestId('ai-feature-source-loading')).toBeVisible();
      if (cause === 'cancel')
        await fireEvent(
          screen.getByTestId('conversation-personal-source-sheet'),
          'requestClose',
        );
      else
        await act(() => {
          if (cause === 'route') f.navigate();
          if (cause === 'model') f.revokeModel();
          if (cause === 'lock') f.lock();
        });
      await act(async () => f.release());
      expect(screen.queryByText(/Synthetic citation alpha/)).toBeNull();
      if (cause === 'lock')
        expect(
          screen.getByTestId('ai-feature-source-unavailable'),
        ).toBeVisible();
      else
        expect(
          screen.queryByTestId('conversation-personal-source-sheet'),
        ).toBeNull();
    } finally {
      f.app.restore();
    }
  },
);

test('keeps an already painted sheet on background and lock, but reopening rechecks access', async () => {
  const f = setup();
  try {
    await render(f.content());
    await fireEvent.press(screen.getByTestId('conversation-local-file-source'));
    expect(await screen.findByText(/Synthetic citation alpha/)).toBeVisible();
    await act(() => {
      f.app.phase('background');
      f.lock();
    });
    expect(screen.getByText(/Synthetic citation alpha/)).toBeVisible();
    await act(() => f.app.phase('active'));
    await fireEvent(
      screen.getByTestId('conversation-personal-source-sheet'),
      'requestClose',
    );
    await fireEvent.press(screen.getByTestId('conversation-local-file-source'));
    expect(
      await screen.findByTestId('ai-feature-source-unavailable'),
    ).toBeVisible();
    expect(screen.queryByText(/Synthetic citation alpha/)).toBeNull();
    expect(f.file.citationProtection).toHaveBeenCalledTimes(2);
  } finally {
    f.app.restore();
  }
});
