import { fireEvent, render } from '@testing-library/react-native';
import { Linking } from 'react-native';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { ConversationMessage } from '../ConversationMessage';
import { admitConversationA2UIPresentation } from '../conversationA2UIPresentation';
import { storeConversationA2UILayout } from '../conversationA2UIArchive';
import { conversationA2UICatalog } from '../conversationA2UI';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { ResolveArchivedCitationContext } from '../useArchivedCitationOpen';

test('reopens the exact validated reply and opens its retained source', async () => {
  const f = await setup();
  const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const onOpenSource = jest.fn();
  const answer = 'Synthetic first paragraph.\n\nSynthetic second paragraph.';
  const frame = JSON.stringify({
    version: '1.0',
    createSurface: {
      surfaceId: 'orot:response:draft',
      catalogId: conversationA2UICatalog,
      components: [
        { id: 'root', component: 'Column', children: ['first', 'second'] },
        { id: 'first', component: 'Text', text: 'Synthetic first paragraph.' },
        {
          id: 'second',
          component: 'Text',
          text: 'Synthetic second paragraph.',
        },
      ],
    },
  });
  const root = admitConversationA2UIPresentation(frame, answer);
  if (!root) throw new Error('Expected a validated layout.');
  const layout = storeConversationA2UILayout(root, answer);
  if (!layout) throw new Error('Expected an archived layout.');
  const reference = {
    ...f.external.reference,
    sourceId: 'public-web',
    locator: {
      kind: 'public_web_search',
      sources: [
        { title: 'Synthetic source', url: 'https://example.org/source' },
      ],
    },
  };
  const archive = createArchivedCitationService(
    async () =>
      ({
        openConversationArtifactStorage: async () => f.storage,
      }) as AiFeatureLocalData,
  );
  try {
    const saved = await f.save('cited-layout', {
      answer,
      archivedA2UILayout: layout,
      sources: [{ ...f.external, reference }],
      citations: [reference],
    });
    const live = await render(
      <ConversationMessage
        message={{
          id: 1,
          role: 'assistant',
          content: answer,
          citations: [reference],
          a2uiPresentation: root,
        }}
        verifiedA2UI={{ messageId: 1, root }}
        onOpenSource={onOpenSource}
        onLinkError={jest.fn()}
      />,
    );
    expect(live.getByText('Synthetic first paragraph.')).toBeTruthy();
    expect(live.getByText('Synthetic second paragraph.')).toBeTruthy();
    await live.unmount();
    const read = conversationSavedHistoryDisplayOption(async () => ({
      ...f.storage,
      readSessionPresentationMany: (_sessionId, version, ids) =>
        f.display(ids, version),
    }));
    const page = await read(saved.sessionId, 0, new AbortController().signal);
    const message = savedHistoryTranscript(
      [{ row: page.rows[0]!, questionId: -1, answerId: -2 }],
      [],
    )[1]!;
    expect(message.content).toBe(answer);
    // Cited archives deliberately fall back to the retained answer text.
    expect(message.archivedA2UIPresentation).toBeUndefined();
    const reopened = await render(
      <ResolveArchivedCitationContext.Provider value={archive.resolve}>
        <ConversationMessage
          message={message}
          onOpenSource={onOpenSource}
          onLinkError={jest.fn()}
        />
      </ResolveArchivedCitationContext.Provider>,
    );
    try {
      expect(reopened.getByText(answer)).toBeTruthy();
      expect(openUrl).not.toHaveBeenCalled();
      await fireEvent.press(
        reopened.getByRole('link', { name: /Synthetic source/u }),
      );
      expect(openUrl).toHaveBeenCalledWith('https://example.org/source');
    } finally {
      await reopened.unmount();
    }
  } finally {
    openUrl.mockRestore();
    f.close();
  }
});
