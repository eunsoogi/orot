import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { classifyDay } from '../classifyDayPhotos';
import {
  createMealMenuRecognitionConsent,
  dayPhotoScope,
} from '../mealMenuRecognitionConsent';
import type { DayPhoto } from '../mealPhotoNative';
import {
  memoryReceipts,
  sha256,
} from '../testSupport/mealMenuRecognitionTestSupport';

const photos: DayPhoto[] = [
  {
    assetLocalId: 'synthetic-photo',
    assetAt: '2026-12-16T12:00:00Z',
    jpeg: syntheticDirectJPEG,
    contentHash: 'synthetic-hash',
  },
];

test.each(['request_too_large', 'invalid_request_error'] as const)(
  'day-photo classification retains its ordinary unavailable result for Claude HTTP413 %s',
  async type => {
    const api = photoSelection(
      'anthropic-api',
      {
        status: 413,
        json: { type: 'error', error: { type } },
      },
      true,
      { structured: true },
    );
    const photo = await resolveFeaturePhotoInput(api.selected);
    if (photo.status !== 'supported') throw new Error(photo.status);
    const consent = createMealMenuRecognitionConsent({
      receipts: memoryReceipts(),
      digest: sha256,
      scope: dayPhotoScope,
      credentialEpoch: async () => 'synthetic-current',
    });
    await consent.grant(photo);
    const progress = jest.fn();
    const result = await classifyDay(
      photos,
      photo,
      new AbortController().signal,
      progress,
      async () => photo,
      consent,
    );
    expect(result).toEqual({ results: new Map(), reason: 'unavailable' });
    expect(api.http.requests).toHaveLength(1);
    expect(progress).not.toHaveBeenCalled();
  },
);
