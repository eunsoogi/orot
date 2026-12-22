import { openLocalStorage } from '../storage/secureDatabase';
import {
  errorKindLabel,
  sqliteFailureLabel,
} from '../storage/storageFailureDetail';
import { appearanceFailureCode } from '../assistantAppearance/appearanceLoadDiagnostics';
import {
  seedSyntheticEncounter,
  type syntheticEncounterModel,
} from '../agent/encounter/syntheticFixture';
import type { EncounterReviewService } from './controller';
import { prepareStoredReflowCandidates } from './nativeFixture';

type SetupStage =
  | 'fixture-check'
  | 'storage-open'
  | 'source-lookup'
  | 'source-seed'
  | 'source-readback'
  | 'title-update'
  | 'review-prepare';

/** Only fixed labels leave this function. Messages can hold record text, keys or paths,
 * so the storage open reuses the closed code list and other steps keep the error kind.
 * XCTest matches the `failed` prefix and prints the whole label as its failure evidence.
 */
function setupFailureLabel(stage: SetupStage, error: unknown) {
  const category =
    stage === 'storage-open'
      ? appearanceFailureCode(error, false)
      : [sqliteFailureLabel(error) ?? '-', errorKindLabel(error)].join('/');
  return `failed; stage=${stage}; category=${category}`;
}

/** Prepares the owned recording for the native review probe. Resolves to `ready` or to the
 * terminal failure label; it never rejects, so the probe cannot lose the failed step.
 */
export async function prepareNativeReview({
  sourceId,
  mode,
  titled,
  reflow,
  service,
  consent,
  signal,
}: {
  readonly sourceId: string;
  readonly mode: unknown;
  readonly titled: boolean;
  readonly reflow: boolean;
  readonly service: EncounterReviewService;
  readonly consent: ReturnType<
    typeof syntheticEncounterModel
  >['model']['consent'];
  readonly signal: AbortSignal;
}): Promise<string> {
  let stage: SetupStage = 'fixture-check';
  try {
    if (!/^test-persistence-[a-f0-9-]{36}:ui-review$/i.test(sourceId))
      throw new Error('Owned UI fixture required.');
    stage = 'storage-open';
    const repository = await openLocalStorage();
    stage = 'source-lookup';
    let source = await repository.get('source_record', sourceId);
    if (!source && mode === 'restore')
      throw new Error('Restore cannot seed a missing source.');
    if (!source) {
      stage = 'source-seed';
      await seedSyntheticEncounter(
        repository,
        sourceId,
        new Date().toISOString(),
      );
      stage = 'source-readback';
      source = await repository.get('source_record', sourceId);
    }
    if (source?.sourceKind !== 'audio_recording')
      throw new Error('Recording fixture missing.');
    if (mode === 'seed' && (titled || reflow)) {
      stage = 'title-update';
      await repository.put('source_record', {
        ...source,
        title: '합성 저장 녹음 제목',
      });
    }
    if (mode === 'seed' && reflow) {
      stage = 'review-prepare';
      await prepareStoredReflowCandidates(service, sourceId, consent, signal);
    }
    return 'ready';
  } catch (error) {
    return setupFailureLabel(stage, error);
  }
}
