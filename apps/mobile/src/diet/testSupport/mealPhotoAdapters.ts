import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { setupPhotoSend } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import type { ApiHttpResponse } from '../../providers/apiKey/apiKeyProviderTypes';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { MEAL_MENU_RECOGNITION_PROMPT } from '../mealMenuRecognitionResponse';

/** Every photo model behind its own transport boundary, with synthetic answers. */
export interface MealPhotoAdapter {
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  /** Photos and instruction recorded at the adapter's transport boundary. */
  readonly submitted: () => { photos: string[]; text: string }[];
}

/** Holds the answer of a request that already reached the transport boundary. */
type AnswerAfter = () => Promise<void>;

const reply = (text: string): Record<string, ApiHttpResponse> => ({
  'anthropic-api': {
    status: 200,
    json: {
      type: 'message',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text }],
    },
  },
  'gemini-api': {
    status: 200,
    json: {
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
    },
  },
});

function apiAdapter(
  id: 'anthropic-api' | 'gemini-api',
  answerAfter?: AnswerAfter,
): MealPhotoAdapter {
  const ok = reply('김치찌개')[id]!;
  // Six replies cover both smaller pause tests and full 6-meal batch completions.
  const { http, selected } = photoSelection(id, ok, true, {
    later: [ok, ok, ok, ok, ok],
    transport: recorded => async (request, signal) => {
      const answer = await recorded(request, signal);
      await answerAfter?.();
      return answer;
    },
  });
  return {
    selected,
    submitted: () =>
      http.requests.map(request => ({
        photos: [...(request.body ?? '').matchAll(/"data":"([^"]+)"/g)].map(
          match => match[1]!,
        ),
        text: request.body?.includes(
          JSON.stringify(MEAL_MENU_RECOGNITION_PROMPT),
        )
          ? MEAL_MENU_RECOGNITION_PROMPT
          : '',
      })),
  };
}

function appleAdapter(
  route: 'on-device' | 'private-cloud-compute',
  answerAfter?: AnswerAfter,
): MealPhotoAdapter {
  const apple = appleImageInputFixture({
    reply: async () => {
      await answerAfter?.();
      return { text: '김치찌개\n계란말이' };
    },
  });
  return {
    selected: route === 'on-device' ? apple.onDevice : apple.privateCloud,
    submitted: () =>
      apple.requests
        .filter(request => request.route === route)
        .map(r => ({ photos: [...r.jpegBase64s], text: r.prompt })),
  };
}

export const mealPhotoAdapters: Record<
  string,
  (answerAfter?: AnswerAfter) => MealPhotoAdapter
> = {
  'ChatGPT Plan': answerAfter => {
    const plan = setupPhotoSend({ modelId: 'gpt-6.2-sol' });
    const answer = plan.startPhotoResponse.getMockImplementation()!;
    plan.startPhotoResponse.mockImplementation(async (...request) => {
      await answerAfter?.();
      return answer(...request);
    });
    return {
      selected: plan.input.selected,
      submitted: () =>
        plan.startPhotoResponse.mock.calls.map(([, , body]) => {
          const photo = (
            body as {
              directPhoto: {
                text: string;
                jpegBase64?: string;
                jpegBase64s?: string[];
              };
            }
          ).directPhoto;
          return {
            photos: photo.jpegBase64s ?? [photo.jpegBase64!],
            text: photo.text,
          };
        }),
    };
  },
  'Claude API': answerAfter => apiAdapter('anthropic-api', answerAfter),
  'Gemini API': answerAfter => apiAdapter('gemini-api', answerAfter),
  'Apple on-device': answerAfter => appleAdapter('on-device', answerAfter),
  'Apple Private Cloud Compute': answerAfter =>
    appleAdapter('private-cloud-compute', answerAfter),
};
