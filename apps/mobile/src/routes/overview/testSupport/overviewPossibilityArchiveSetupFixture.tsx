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
