import { render } from '@testing-library/react-native';
import { conversationModelPhotoInput } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { DayClassification } from '../DayClassification';
import {
  createMealMenuRecognitionConsent,
  dayPhotoScope,
  localMealMenuRecognitionConsent,
} from '../mealMenuRecognitionConsent';
import { mealPhotoNative } from '../mealPhotoNative';
import { DietProviders, dietScreenFixture } from './dietScreenSupport';
import { hashOf } from './dietTestSupport';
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

export async function renderDayClassification(options?: {
  day?: string;
  granted?: boolean;
  modelStatus?: 'unselected' | 'unsupported';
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
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(grants.database);
  jest.mocked(localMealMenuRecognitionConsent).mockReturnValue(consent);
  const model = fakePhotoInput(() => ({ status: 'text', text: '["food"]' }));
  if (options?.granted) await consent.grant(model.input);
  jest
    .mocked(conversationModelPhotoInput)
    .mockReturnValue(
      options?.modelStatus ? { status: options.modelStatus } : model.input,
    );
  jest.mocked(mealPhotoNative).mockReturnValue(f.native);
  const manual = jest.fn();
  await render(
    <DietProviders repository={f.repository} session={f.session}>
      <DayClassification day={day} actions={f.actions} manual={manual} />
    </DietProviders>,
  );
  return {
    ...f,
    model,
    manual,
    consent,
    closeAll() {
      grants.close();
      f.close();
    },
  };
}
