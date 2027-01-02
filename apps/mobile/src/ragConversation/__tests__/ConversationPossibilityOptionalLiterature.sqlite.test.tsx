import '../../../test-support/mocks/conversationExecution';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ConversationScreen } from '../ConversationScreen';
import { submitPossibilityFixture } from '../testSupport/semanticPossibilityBookmarkFixture';
import { answer } from '../testSupport/structuredPossibilityReportFixture';
import { syntheticBibliography } from '../testSupport/syntheticLiteraturePublication';
import {
  literatureModes,
  optionalLiteratureReportFixture,
} from '../testSupport/optionalLiteratureReportFixture';

jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

/** Mount the report composer, protected LangGraph workflow and real SQLite health reader;
 * only the selected model and external transport are synthetic. */
test.each(literatureModes)(
  'handles optional literature after a current local read (%s)',
  async mode => {
    const {
      f,
      question,
      submitted,
      generate,
      authorize,
      search,
      archives,
      id,
      item,
    } = await optionalLiteratureReportFixture(mode);
    const open = jest.fn();
    const mounted = await render(
      <ConversationScreen
        onBack={jest.fn()}
        onOpenSource={open}
        onSend={submitted}
      />,
    );
    try {
      await submitPossibilityFixture(question);
      await waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
      const result = await submitted.mock.results[0]!.value;
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(search).toHaveBeenCalledTimes(mode === 'denied' ? 0 : 1);
      if (mode === 'unavailable' || mode === 'bibliography-only') {
        expect(search).toHaveBeenCalledWith(
          'sleep',
          expect.objectContaining({ externalQueryConsented: true }),
        );
        expect(result).toMatchObject({
          status: 'answer',
          citations: [
            expect.objectContaining({
              sourceKind: 'personal_record',
              evidenceId: item.evidenceId,
              evidenceRevision: item.evidenceRevision,
            }),
          ],
        });
        expect(generate).toHaveBeenCalledTimes(2);
        if (mode === 'bibliography-only') {
          const finalPrompt = JSON.stringify(
            generate.mock.lastCall?.[0].messages,
          );
          expect(finalPrompt).not.toContain(syntheticBibliography.title);
          expect(JSON.stringify(result)).not.toContain(
            syntheticBibliography.title,
          );
        }
        expect(result).toMatchObject({
          answer: expect.stringContaining(
            t('ragConversation.unreadSource.notice', {
              sources: t('ragConversation.unreadSource.externalMedical'),
            }),
          ),
          committedPossibilityOriginal: true,
        });
        const retained = await createConversationArtifactStorage(
          f.database,
        ).read(id);
        expect(retained).toMatchObject({
          answer: expect.stringContaining(answer.observations),
          possibilityOriginal: expect.objectContaining({
            ranges: expect.arrayContaining([
              [expect.any(Number), expect.any(Number)],
            ]),
          }),
          citations: [
            expect.objectContaining({ sourceKind: 'personal_record' }),
          ],
        });
        expect(retained?.possibilityOriginal?.ranges).toHaveLength(5);
        expect(retained?.answer).toContain(
          t('ragConversation.unreadSource.externalMedical'),
        );
        expect(await screen.findByText(answer.observations)).toBeTruthy();
        const [source] = screen.getAllByLabelText(/원문 근거 열기/u);
        expect(source).not.toBeUndefined();
        await fireEvent.press(source!);
        expect(open).toHaveBeenCalledTimes(1);
      } else if (mode.startsWith('stale-local')) {
        expect(result).toMatchObject({ status: 'answer' });
        expect(generate).toHaveBeenCalledTimes(2);
        expect(await screen.findByText(answer.observations)).toBeTruthy();
      } else {
        expect(result.status).not.toBe('answer');
        expect(screen.queryByText(answer.observations)).toBeNull();
        expect(await archives.read(id)).toBeNull();
      }
      if (
        mode.startsWith('explicit-') ||
        [
          'unknown-error',
          'withdrawn',
          'denied',
          'withdrawn-bibliography',
        ].includes(mode)
      )
        expect(generate).toHaveBeenCalledTimes(1);
      if (mode === 'provider-refused')
        expect(result).toEqual({ status: 'failure', kind: 'provider_refused' });
    } finally {
      await mounted.unmount();
      f.close();
    }
  },
);
