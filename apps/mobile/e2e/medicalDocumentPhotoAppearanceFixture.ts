import type { appearanceStore } from '../src/assistantAppearance/appearanceStore';

async function markSyncOnboardingCompleted() {
  const { recordSyncOnboardingPort } =
    await import('../src/onboarding/recordSyncOnboardingPort');
  await recordSyncOnboardingPort.writeMark('completed');
  await recordSyncOnboardingPort.writeCalendarMark('completed');
}

/** Seeds only an opted-in test entry; production never interprets these flags.
 * The seeded user is an existing user who finished first-run onboarding, so
 * the Record Sync and Calendar steps are marked complete as Later would mark them. */
export async function prepareMedicalDocumentPhotoAppearance(
  settings: Record<string, unknown> | undefined,
  store: Pick<typeof appearanceStore, 'load' | 'save'>,
  markOnboarded: () => Promise<void> = markSyncOnboardingCompleted,
): Promise<void> {
  const documentFixture =
    settings?.OROT_TEST_PROFILE === 'core' &&
    settings.OROT_E2E_PROBE === 'medical-document-import';
  const evidenceFixture =
    settings?.OROT_TEST_SCENARIO === 'ai-feature-visit-questions' &&
    settings.OROT_EVIDENCE_SOURCE_DUO_VISUAL_STATE === 'synthetic';
  if (
    (!documentFixture && !evidenceFixture) ||
    settings?.OROT_TEST_ASSISTANT_APPEARANCE !== 'synthetic'
  )
    return;
  // Preserve persisted choices and wait for the encrypted commit before mounting the real gate.
  if (!(await store.load()))
    await store.save({ avatar: 'neutral', name: null });
  await markOnboarded();
}
