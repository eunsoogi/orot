import type { SqlDatabase } from '@orot/storage';
import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import type { StartupReportHandoff } from '../startupReportHandoff';
import { Text } from 'react-native';
import { fireEvent, screen } from '@testing-library/react-native';
import * as archiveSchema from '../../../storage/conversationArtifactSchemaAdmission';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { useOverviewOwnedHealthWidgets } from '../OverviewOwnedHealthWidgets';

/** Exercise the production Possibility wiring on the test's protected archive. */
export function OwnedPossibility(
  props: Parameters<typeof useOverviewOwnedHealthWidgets>[0],
) {
  const { possibility, possibilitySettled } =
    useOverviewOwnedHealthWidgets(props);
  return (
    <>
      {possibility}
      {possibilitySettled && <Text testID="possibility-live-settled" />}
    </>
  );
}

/** Inject a failure only after real SQLite has produced the startup proof. */
export async function checkPossibilityArchiveSetupFailure({
  redraw,
  withProof,
  checkReused,
}: {
  redraw: (noProof: boolean) => Promise<void>;
  withProof: boolean;
  checkReused: () => void;
}) {
  const prepare = jest
    .spyOn(archiveSchema, 'ensureConversationArtifactSchema')
    .mockRejectedValue(new Error('Synthetic archive readiness failure.'));
  try {
    await redraw(!withProof);
    if (withProof) {
      expect(await screen.findByText(answer.observations)).toBeVisible();
      expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
      expect(prepare).not.toHaveBeenCalled();
      checkReused();
      return;
    }
    const retry = await screen.findByTestId('overview-possibility-reload');
    expect(screen.queryByText(answer.observations)).toBeNull();
    expect(prepare).toHaveBeenCalled();
    prepare.mockRestore();
    await fireEvent.press(retry);
    expect(await screen.findByText(answer.observations)).toBeVisible();
  } finally {
    prepare.mockRestore();
  }
}

/** The control case proves that database, session and version are all required. */
export function expectCommittedPossibilityLease(
  handoff: StartupReportHandoff,
  store: ConversationSessions,
  database: SqlDatabase,
  other: SqlDatabase,
) {
  const lease = store.savedReportLease(store.getSnapshot().activeId)!;
  expect(handoff.matchesOwner(other, lease)).toBe(false);
  expect(handoff.matchesOwner(database, { ...lease, id: 'other' })).toBe(false);
  expect(
    handoff.matchesOwner(database, { ...lease, version: lease.version + 1 }),
  ).toBe(false);
}

/** Hold only send-model UI state, preserving the real lease, revision, and report. */
export function holdPossibilitySendModel(
  store: ConversationSessions,
): ConversationSessions {
  const snapshot = store.getSnapshot();
  const pendingSnapshot = {
    ...snapshot,
    sessions: snapshot.sessions.map(session =>
      session.id === snapshot.activeId
        ? { ...session, modelSelectionPending: true }
        : session,
    ),
  };
  return { ...store, getSnapshot: () => pendingSnapshot };
}

/** A model that is still being checked is no reason against a creation. */
export function expectPossibilityUndecided() {
  expect(screen.getByTestId('overview-create-possibility')).toBeEnabled();
  expect(
    screen.queryByTestId('overview-possibility-create-blocked'),
  ).toBeNull();
}

export function expectPossibilitySourcesDuringModelSetup(citation: string) {
  expect(screen.getByTestId(citation)).toBeEnabled();
  expectPossibilityUndecided();
  expect(screen.getByTestId('possibility-live-settled')).toBeVisible();
}
