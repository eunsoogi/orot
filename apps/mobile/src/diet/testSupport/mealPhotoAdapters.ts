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

function apiAdapter(id: 'anthropic-api' | 'gemini-api'): MealPhotoAdapter {
  const ok = reply('김치찌개')[id]!;
  const { http, selected } = photoSelection(id, ok, true, {
    later: [ok, ok],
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

export const mealPhotoAdapters: Record<string, () => MealPhotoAdapter> = {
  'ChatGPT Plan': () => {
    const plan = setupPhotoSend({ modelId: 'gpt-6.2-sol' });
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
  'Claude API': () => apiAdapter('anthropic-api'),
  'Gemini API': () => apiAdapter('gemini-api'),
  'Apple on-device': () => {
    const apple = appleImageInputFixture();
    return {
      selected: apple.onDevice,
      submitted: () =>
        apple.requests
          .filter(request => request.route === 'on-device')
          .map(r => ({ photos: [...r.jpegBase64s], text: r.prompt })),
    };
  },
  'Apple Private Cloud Compute': () => {
    const apple = appleImageInputFixture();
    return {
      selected: apple.privateCloud,
      submitted: () =>
        apple.requests
          .filter(request => request.route === 'private-cloud-compute')
          .map(r => ({ photos: [...r.jpegBase64s], text: r.prompt })),
    };
  },
};
