import { NativeModules } from 'react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { beginAppleTranscriptRevision } from '../src/encounterReview/appleTranscriptNative';
import { providerSelectionStore } from '../src/providers/selection/keychainSelectionStore';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../src/providers/selection/options';
import { openLocalStorage } from '../src/storage/secureDatabase';
import { seedSelectedEncounterDetails } from './selectedEncounterRecordings';

const fixture = NativeModules.OrotSelectedEncounterPageOwner as {
  selectedEncounterFixture(action: 'verify-empty'): Promise<unknown>;
};
const model = NativeModules.OrotAppleModelMock as
  | {
      configure(value: { status: 'available' }): Promise<void>;
      enqueue(value: {
        mode: 'structured';
        streaming: false;
        prompt: string;
        text: string;
      }): Promise<void>;
    }
  | undefined;

/** Admit a fresh install before opening storage, then read the revised tail
 * through the production Apple bridge without provisioning any model account. */
export async function verifyAppleProtectedRead(
  base: string,
  signal: AbortSignal,
) {
  let stage = 'verify-empty';
  try {
    if ((await fixture.selectedEncounterFixture('verify-empty')) !== true)
      return 'fixture-verify-empty-failed';
    stage = 'storage-open';
    const repository = await openLocalStorage();
    stage = 'recording';
    await seedSelectedEncounterDetails(repository, base);
    stage = 'apple-protected-read';
    const source = `${base}:9`;
    const operation =
      'encounter-local-long-' + base.slice(-36).replace(/-/g, '');
    const lease = await beginAppleTranscriptRevision(
      operation,
      source,
      signal,
      () => !signal.aborted,
    );
    if (!lease) return 'fixture-apple-protected-read-failed';
    try {
      const first = await lease.readPage(0);
      const last = await lease.readPage(1);
      // Page width alone could hide repeated or reordered segments. Check the
      // revision fields separately from the IDs and verify the correction text.
      if (
        first?.done === false &&
        first.segments.length === 8 &&
        first.segments.every(
          (segment, ordinal) =>
            segment.id === `${source}:segment:${ordinal}:r1` &&
            segment.revision === 1,
        ) &&
        last?.done === true &&
        last.segments.length === 1 &&
        last.segments[0]?.id === `${source}:segment:8:r2` &&
        last.segments[0].revision === 2 &&
        last.segments[0].text === '합성약을 논의하고 추적 방문을 계획해요.' &&
        lease.confirm()
      )
        return 'apple-protected-read-ready';
    } finally {
      lease.dispose();
    }
  } catch {
    // Report only the failing boundary, never a receipt or transcript payload.
  }
  return `fixture-${stage}-failed`;
}

// Supply only raw model replies. The protected owner, page binding, route, Save
// gesture and SQLCipher write all use their normal implementation.
export async function prepareAppleProtectedReview(base: string) {
  let stage = 'verify-empty';
  try {
    if (
      !model ||
      (await fixture.selectedEncounterFixture('verify-empty')) !== true
    )
      return 'fixture-verify-empty-failed';
    stage = 'recording';
    const repository = await openLocalStorage();
    await seedSelectedEncounterDetails(repository, base);
    const rows = await repository.transcripts.listForRecording(`${base}:9`);
    const last = rows.at(-1);
    const previous = rows[8];
    // The repository retains superseded rows, while the native owner reads the current revision.
    if (
      rows.length !== 10 ||
      !last ||
      !previous ||
      last.revision !== 2 ||
      last.supersedesId !== previous.id
    )
      return 'fixture-recording-failed';

    stage = 'apple-reply';
    await model.configure({ status: 'available' });
    // Distinct candidates prove foreground recovery starts a new review rather than restoring the stale one.
    for (const candidateText of ['추적 방문', '추적 방문 계획']) {
      for (const page of [rows.slice(0, 8), [last]]) {
        const segments = page.map(
          ({ id, transcriptId, revision, text, effectiveAt, audioRange }) => ({
            id,
            transcriptId,
            revision,
            text,
            effectiveAt,
            audioRange,
          }),
        );
        const ids = segments.map(segment => segment.id);
        const includesRevision = ids.includes(last.id);
        const candidates = includesRevision
          ? [
              {
                kind: 'plan',
                speaker: 'unknown',
                text: candidateText,
                evidence: [
                  {
                    segmentId: last.id,
                    startOffset: 0,
                    endOffset: last.text.length,
                    quote: last.text,
                  },
                ],
              },
            ]
          : [];
        const transcript = JSON.stringify({
          request:
            'Extract reviewable medication and follow-up plan candidates.',
          segments,
        });
        await model.enqueue({
          mode: 'structured',
          streaming: false,
          prompt:
            'user: ' +
            transcript +
            '\nuser: Allowed citation references (return citations as their evidenceId strings; do not invent IDs):\n' +
            JSON.stringify(ids),
          text: JSON.stringify({
            type: 'result',
            value: { candidates },
            citations: includesRevision ? [last.id] : [],
          }),
        });
      }
    }

    stage = 'settings';
    // This local-only fixture selects Apple without issuing any remote consent.
    await providerSelectionStore.save({
      providerId: APPLE_PROVIDER_ID,
      modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    });
    return 'ready';
  } catch {
    return `fixture-${stage}-failed`;
  }
}
