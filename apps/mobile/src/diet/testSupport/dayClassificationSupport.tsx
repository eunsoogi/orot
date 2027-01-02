import { render } from '@testing-library/react-native';
import { conversationModelPhotoInput } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import { dietClassificationModelStore } from '../dietClassificationModel';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { DayClassification } from '../DayClassification';
import {
  createMealMenuRecognitionConsent,
  dayPhotoScope,
  localMealMenuRecognitionConsent,
} from '../mealMenuRecognitionConsent';
import { mealPhotoNative } from '../mealPhotoNative';
import { DietProviders, dietScreenFixture } from './dietScreenSupport';
import { hashOf, storedResult } from './dietTestSupport';
import {
  cleanJpeg,
  fakePhotoInput,
  lookupFixture,
  lookupNow,
  sha256,
} from './mealMenuRecognitionTestSupport';

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

export function cloudPreview(id: string) {
  return {
    assetLocalId: id,
    assetAt: lookupNow,
    contentHash: hashOf(id),
    revision: 'cloud:' + id,
    jpeg: cleanJpeg(id.charCodeAt(0)),
  };
}

/** A synthetic Photos bridge that makes staged originals readable by the fake file store. */
export function availableDayPhoto(
  store: (id: string) => void,
  id: string,
  revision: string | null,
) {
  if (!revision) return cloudPreview(id);
  const original = storedResult(id, null);
  store(original.id);
  return original;
}

export async function renderDayClassification(options?: {
  day?: string;
  granted?: boolean;
  modelStatus?: 'unselected' | 'unsupported';
  selectedModel?: SelectedAiResolution;
  structuredOutput?: true;
}) {
  const f = await dietScreenFixture();
  const day = options?.day ?? '2026-12-07';
  if (day !== '2026-12-07') f.session.update({ date: day });
  const grants = await lookupFixture();
  const consent = createMealMenuRecognitionConsent({
    scope: dayPhotoScope,
    receipts: grants.receipts,
    digest: sha256,
  });
  // Classification and registration must see the same real meal rows.
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  jest.mocked(localMealMenuRecognitionConsent).mockReturnValue(consent);
  const fake = fakePhotoInput(() => ({ status: 'text', text: '["food"]' }));
  const model = {
    ...fake,
    input: { ...fake.input, structuredOutput: options?.structuredOutput },
  };
  if (options?.granted) await consent.grant(model.input);
  const selected =
    options?.selectedModel ??
    selectedTextProvider(
      new InMemoryFakeLanguageModelProvider({
        id: model.input.providerId,
        response: { text: '', toolCalls: [], finishReason: 'complete' },
      }),
      true,
      model.input.modelId,
      model.input.recipient,
    );
  if (selected.status !== 'ready' || options?.modelStatus === 'unselected')
    await dietClassificationModelStore.clear();
  else await dietClassificationModelStore.save(selected.selection);
  jest.mocked(resolveSelectedAiProvider).mockResolvedValue(selected);
  const photoInput = jest.mocked(conversationModelPhotoInput);
  if (options?.selectedModel) {
    const actual = jest.requireActual<
      typeof import('../../aiFeatures/integration/conversationModelPhotoInput')
    >('../../aiFeatures/integration/conversationModelPhotoInput');
    photoInput.mockImplementation(actual.conversationModelPhotoInput);
  } else {
    photoInput.mockReturnValue(
      options?.modelStatus ? { status: options.modelStatus } : model.input,
    );
  }
  jest.mocked(mealPhotoNative).mockReturnValue(f.native);
  const view = await render(
    <DietProviders repository={f.repository} session={f.session}>
      <DayClassification day={day} actions={f.actions} />
    </DietProviders>,
  );
  return {
    ...f,
    model,
    consent,
    view,
    closeAll() {
      grants.close();
      f.close();
    },
  };
}
