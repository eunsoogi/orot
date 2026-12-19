import { t } from '../../i18n';
import { observeModalCompactAfterDetach } from '../../layout/testSupport/modalCompactOwnerFixture';
import { fireEvent, screen } from '@testing-library/react-native';
import {
  firstShortModal,
  modalWindowSensorID,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import type { TaskResponderInput } from '@orot/agent-runtime';
import { storePairedDetails } from '../archivedPairedDetailsLayout';
import { conversationA2UICatalog } from '../conversationA2UI';
import { ragConversationTask } from '../task';

export const title1 = '근거 예시 보기';
export const title2 = '비교 방법 보기';
export const detail1 = '첫 번째 예시 문장';
export const detail2 = '두 번째 예시 문장';
export const answer = ['요약', title1, detail1, title2, detail2].join('\n');
export const artifactId = 'archive-row';
export const sessionId = 'archive-session';
export const createdAt = '2026-11-26T02:00:00.000Z';
/** Keep the real version 8 paired archive marker in mounted SQLite tests. */
export function archivedShape() {
  const node = (id: string, text: string) => ({ id, component: 'Text', text });
  const result = ragConversationTask.validateResult(
    {
      answer,
      answerKind: 'conversation',
      a2uiFrames: [
        JSON.stringify({
          version: '1.0',
          createSurface: {
            surfaceId: 'orot:response:draft',
            catalogId: conversationA2UICatalog,
            components: [
              {
                id: 'root',
                component: 'Column',
                children: ['intro', 'first', 'second'],
              },
              node('intro', '요약'),
              {
                id: 'first',
                component: 'Modal',
                trigger: 'title1',
                content: 'content1',
              },
              {
                id: 'second',
                component: 'Modal',
                trigger: 'title2',
                content: 'content2',
              },
              node('title1', title1),
              node('content1', detail1),
              node('title2', title2),
              node('content2', detail2),
            ],
          },
        }),
      ],
    },
    {
      request: '예시를 보여 줘.',
      context: [],
      evidence: { items: [], coverage: [], conflicts: [] },
    } as TaskResponderInput,
  );
  if (result.status !== 'valid' || !result.value.a2uiPresentation)
    throw new Error('Expected a locally admitted paired surface.');
  const archived = storePairedDetails(result.value.a2uiPresentation, answer);
  if (!archived) throw new Error('Expected version 8 shape.');
  return archived;
}

type ModalFixtureNode = ReturnType<typeof screen.getByTestId>;

/** Own the first short receipt with the actual modal sensor, never the presenter. */
export async function closeFirstShortArchiveModal(presenter: ModalFixtureNode) {
  const pane = screen.getByText(detail2);
  let modal = pane.parent;
  while (modal && modal.type !== 'Modal') modal = modal.parent;
  if (!modal) throw Error('Expected the admitted archive modal.');
  expect(modal).toHaveProp('presentationStyle', 'overFullScreen');
  expect(modal.props.allowSwipeDismissal).not.toBe(true);
  const findClose = () =>
    screen.queryByRole('button', { name: t('savedMemory.close') });
  const earlyTop = Boolean(findClose());
  const sensor = screen
    .getAllByTestId(modalWindowSensorID, { includeHiddenElements: true })
    .find(node => node !== presenter);
  if (!sensor) throw Error('Expected the archive modal sensor.');
  await fireEvent(sensor, 'geometryChange', { nativeEvent: firstShortModal() });
  expect(pane).toBeVisible();
  expect(screen.getByTestId('saved-paired-details-close-escape')).toHaveStyle({
    bottom: 430,
  });
  const close = screen.getByTestId('saved-paired-details-close');
  expect(close).toBeEnabled();
  const { compact, detachedTop } = await observeModalCompactAfterDetach(
    sensor,
    firstShortModal().windowObservationID,
    findClose,
  );
  await fireEvent.press(compact);
  expect(screen.queryByText(detail2)).toBeNull();
  expect({ earlyTop, detachedTop }).toEqual({
    earlyTop: false,
    detachedTop: false,
  });
}
