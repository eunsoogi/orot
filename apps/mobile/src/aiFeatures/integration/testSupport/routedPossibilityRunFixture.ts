import {
  decoded,
  period,
  type openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import type { RagConversationRunOptions } from '../../../ragConversation/service';
import { routedDiseaseConversationPhotos } from '../routedDiseaseConversationPhotos';

export type PhotoFixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;
export const possibilityQuestion = '질환 가능성을 검토해 주세요.';
export const possibilityAnswer = {
  status: 'answer',
  answer: '검토 보고서',
  citations: [],
} as unknown as RagConversationOutcome;
/** A Conversation-requested Disease report: the explicit Analyze choice. */
export const possibilityReport = {
  question: possibilityQuestion,
  entryIntent: 'possibilities',
  explicitPossibilityChoice: true,
  previousMessages: [],
  workflow: {},
} as unknown as RagConversationRunOptions;

/** Every image request in dispatch order, as the JPEG bytes that left. */
export const sentImages = (f: PhotoFixture) =>
  f.photo.startPhotoResponse.mock.calls.map(([, , { directPhoto }]) =>
    'jpegBase64s' in directPhoto
      ? directPhoto.jpegBase64s.map(decoded)
      : 'jpegBase64' in directPhoto
        ? [decoded(directPhoto.jpegBase64)]
        : [],
  );

/** Run the routed wrapper over a synthetic main run that records its input. */
export async function runRoutedPossibility(
  f: PhotoFixture,
  options: RagConversationRunOptions = possibilityReport,
  during?: () => unknown,
) {
  const main = jest.fn(async (_options: RagConversationRunOptions) => {
    await during?.();
    return possibilityAnswer;
  });
  const outcome = await routedDiseaseConversationPhotos(
    main as never,
    f.selected,
    f.photo.controller.signal,
    () => period.toExclusive,
  )(options, {});
  expect(main).toHaveBeenCalledTimes(1);
  const sent = main.mock.calls[0]![0];
  return {
    outcome,
    options: sent,
    photos: sent.conversationPhotoContext ?? [],
    /** Lines the app wrote after the admitted answer. */
    appLines:
      outcome.status === 'answer' ? outcome.answer.split('\n\n').slice(1) : [],
  };
}
