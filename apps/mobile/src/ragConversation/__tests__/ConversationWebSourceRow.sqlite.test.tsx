import { protectedData } from '../../../test-support/mocks/unlockedDevice';
import { fireEvent, render, within } from '@testing-library/react-native';
import { AppState, Linking, StyleSheet } from 'react-native';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { appColors } from '../../layout/appColors';
import {
  ConversationMessage,
  type DisplayMessage,
} from '../ConversationMessage';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { ResolveArchivedCitationContext } from '../useArchivedCitationOpen';
import { archivedCitationOriginalUrl } from '../archivedCitationOriginalUrl';
import { savedReportPublicCitationUrl } from '../../generatedReports/savedReportPublicCitation';

import {
  firstWebPage,
  thirdWebPage,
  publicWebPageCases,
} from '../../externalMedicalEvidence/testSupport/publicWebPageFixtures';

const cases = [1, 2, 3, 5, 200]
  .map(count => {
    const pages = Array.from({ length: count }, (_, index) => ({
      title: `Page ${index + 1}`,
      url: `https://example.org/page-${index + 1}`,
    }));
    return { count, label: `${count} ordinary`, raw: pages, sources: pages };
  })
  .concat(
    publicWebPageCases.map(([label, bad, sources]) => ({
      count: sources.length,
      label,
      raw: [firstWebPage, bad, thirdWebPage],
      sources: [...sources],
    })),
  );

test.each(cases)(
  'fresh and reopened conversation replies expose the same web pages: $label',
  async ({ count, raw, sources }) => {
    const f = await setup();
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const previousPhase = AppState.currentState;
    const onOpenSource = jest.fn();
    const onLinkError = jest.fn();
    const archive = createArchivedCitationService(
      async () =>
        ({
          openConversationArtifactStorage: async () => f.storage,
        }) as AiFeatureLocalData,
    );
    const reference = {
      ...f.external.reference,
      sourceId: 'public-web',
      locator: { kind: 'public_web_search', sources: raw },
    };
    if (raw.length !== sources.length) {
      const removed = { kind: 'public_web', publicOrdinal: 1 } as const;
      expect(archivedCitationOriginalUrl(removed, reference)).toBeUndefined();
      expect(savedReportPublicCitationUrl(removed, reference)).toBeUndefined();
    }
    const fresh: DisplayMessage = {
      id: 2,
      role: 'assistant',
      content: 'Synthetic reply',
      citations: [reference],
    };
    const host = (message: DisplayMessage) => (
      <ResolveArchivedCitationContext.Provider value={archive.resolve}>
        <ConversationMessage
          message={message}
          onOpenSource={onOpenSource}
          onLinkError={onLinkError}
        />
      </ResolveArchivedCitationContext.Provider>
    );
    try {
      const saved = await f.save('many-web-pages', {
        answer: fresh.content,
        sources: [{ ...f.external, reference }],
        citations: [reference],
      });
      const read = conversationSavedHistoryDisplayOption(async () => ({
        ...f.storage,
        readSessionPresentationMany: (_sessionId, version, ids) =>
          f.display(ids, version),
      }));
      const page = await read(saved.sessionId, 0, new AbortController().signal);
      const restored = savedHistoryTranscript(
        [{ row: page.rows[0]!, questionId: -1, answerId: -2 }],
        [],
      )[1]!;
      for (const message of [fresh, restored]) {
        const view = await render(host(message));
        try {
          const links = () =>
            within(view.getByTestId('rag-conversation-sources')).getAllByRole(
              'link',
            );
          expect(links().map(link => link.props.accessibilityLabel)).toEqual(
            sources
              .slice(0, 2)
              .map(source =>
                message === fresh
                  ? `웹 출처 열기 ${source.title}`
                  : source.title,
              ),
          );
          if (count > 2) {
            const more = view.getByRole('button', {
              name: `근거 ${count - 2}개 더 보기`,
            });
            expect(within(more).getByText(`+${count - 2}`)).toBeTruthy();
            expect(StyleSheet.flatten(more.props.style)).toMatchObject({
              minHeight: 44,
              backgroundColor: appColors.surface,
            });
            await fireEvent.press(more);
          }
          expect(
            view.queryByRole('button', { name: /근거 .*개 더 보기/u }),
          ).toBeNull();
          const allLabels = sources.map(source =>
            message === fresh ? `웹 출처 열기 ${source.title}` : source.title,
          );
          expect(links().map(link => link.props.accessibilityLabel)).toEqual(
            allLabels,
          );
          // App lifecycle changes while the same answer remains mounted cannot
          // collapse an expansion selected by the person.
          for (const phase of ['inactive', 'background', 'active'] as const) {
            AppState.currentState = phase;
            protectedData.available = phase !== 'background';
            await view.rerender(host(message));
            expect(links().map(link => link.props.accessibilityLabel)).toEqual(
              allLabels,
            );
          }
          openURL.mockClear();
          const checked =
            count <= 5
              ? sources
              : [sources[0]!, sources[2]!, sources[count - 1]!];
          for (const source of checked) {
            const label =
              message === fresh ? `웹 출처 열기 ${source.title}` : source.title;
            await fireEvent.press(view.getByRole('link', { name: label }));
          }
          expect(openURL.mock.calls.map(([url]) => url)).toEqual(
            checked.map(source => source.url),
          );
          expect(onOpenSource).not.toHaveBeenCalled();
          expect(onLinkError).not.toHaveBeenCalled();
        } finally {
          await view.unmount();
        }
      }
    } finally {
      AppState.currentState = previousPhase;
      protectedData.available = true;
      openURL.mockRestore();
      f.close();
    }
  },
);
