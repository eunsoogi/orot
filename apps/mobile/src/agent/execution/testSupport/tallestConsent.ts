import type { MealPhotoReview } from '../../../diet/mealPhotoSettingsConsent';
import { t } from '../../../i18n';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import { reviewLiveResponsesAggregate } from '../../../voiceSettings/reviewLiveResponsesAggregate';
import type { LiveResponsesBackend } from '../../../voiceSettings/liveResponsesSettingsIdentity';
import { disclosureFor } from '../modelSettingsDisclosure';
import type { SettingsDisclosureSummary } from '../settingsDisclosureSummary';

const names = { recipient: 'Google Cloud API', model: 'Gemini 4 Hydrogen' };

/** The unified consent with every kind the app can disclose at once. It is built by the
 * production builder; only the names are synthetic. */
export function tallestConsent(vendorLine: boolean): SettingsDisclosureSummary {
  const mealPhotos: Pick<MealPhotoReview, 'paragraphs' | 'menu'> = {
    menu: true,
    paragraphs: [
      {
        kind: 'meal-photos',
        text: t('modelSettings.consentMealMenuPhotos', names),
      },
      { kind: 'day-photos', text: t('modelSettings.consentDayPhotos', names) },
    ],
  };
  const summary = disclosureFor(
    'conversation',
    {
      provider: { id: 'gemini-api' },
      modelId: 'gemini-4-hydrogen',
      displayName: names.model,
      privacyBoundary: 'selected-context-remote',
      availability: { status: 'available' },
    } as unknown as ProviderSelectionOption,
    { web: true, medical: true },
    {
      calendarRecipient: 'OpenAI API',
      calendarModel: 'gpt-6-luna',
      calendarProviderId: 'openai-api-decisions',
    } as Parameters<typeof disclosureFor>[3],
    true,
    { mealRecords: true, analysisPhotos: true, selectedFile: 'extracted_text' },
    mealPhotos,
  )!;
  return vendorLine ? summary : { ...summary, vendorNotices: [] };
}

/** The consent of an on-device model whose only recipient is the literature search. */
export const literatureConsent = () =>
  disclosureFor(
    'conversation',
    {
      provider: { id: 'apple-local' },
      modelId: 'local',
      displayName: 'Synthetic local model',
      privacyBoundary: 'on-device',
      availability: { status: 'available' },
    } as unknown as ProviderSelectionOption,
    { web: false, medical: true },
    undefined,
    false,
  )!;

/** The consent for voice tools, taken from the production review before anybody answers it.
 * The shared tools add the paragraph about the call audio. */
export async function voiceToolsConsent(
  backend: LiveResponsesBackend = 'gpt-6-luna',
  audio = true,
): Promise<SettingsDisclosureSummary> {
  let shown: SettingsDisclosureSummary | undefined;
  await reviewLiveResponsesAggregate({
    backend,
    ...(audio && { commonTools: true }),
    signal: new AbortController().signal,
    current: () => true,
    confirm: async summary => {
      shown = summary;
      return false;
    },
  });
  return shown!;
}
