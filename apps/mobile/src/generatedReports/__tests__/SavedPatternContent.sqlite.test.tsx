import { fireEvent, render, screen } from '@testing-library/react-native';
import { presentSavedHealthPattern } from '../../routes/overview/healthPatternResultPresentation';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { GeneratedReportContent } from '../GeneratedReportContent';
import { ownedConversationMaterialFixture } from '../testSupport/ownedPossibilityFixture';

test('the detail follows Conversation for archived text and citation availability after a measurement changes', async () => {
  const f = await ownedConversationMaterialFixture(true);
  try {
    const read = () => f.reader.read(f.row, new AbortController().signal);
    const detail = await read();
    const before = await f.body();
    const shown = presentSavedHealthPattern(savedHealthPattern);
    if (!detail?.conversationSources || !shown)
      throw Error('Missing saved comparison');
    const open = jest.fn();
    const view = await render(
      <GeneratedReportContent
        detail={detail}
        savedReader
        onOpenCitation={open}
      />,
    );
    for (const text of [
      shown.question,
      shown.statement,
      shown.comparison,
      shown.rule,
      shown.period,
    ]) {
      expect(screen.getByText(text)).toBeVisible();
    }
    const { target, citations } = detail.conversationSources;
    expect(citations).toHaveLength(1);
    await fireEvent.press(
      screen.getByTestId('generated-report-source-citation-0'),
    );
    expect(open).toHaveBeenCalledWith(
      { target, ordinal: citations[0]!.ordinal },
      citations[0],
    );
    expect(open).toHaveBeenCalledTimes(1);
    // The source revision changed. The two archive surfaces must retire the
    // stale link together without replacing the saved comparison itself.
    await f.db.execute(
      "UPDATE health_observations SET payload_json=json_set(payload_json, '$.value.amount', 90) WHERE id=?",
      [f.inside.id],
    );
    const after = await read();
    const [archived] = await f.display(['target']);
    if (!after || archived?.status !== 'complete')
      throw Error('Missing archive');
    expect(archived.healthPattern).toEqual(savedHealthPattern);
    expect(after.healthPattern).toEqual(archived.healthPattern);
    expect(after.conversationSources?.citations ?? []).toEqual(
      archived.savedCitations ?? [],
    );
    expect(await f.body()).toEqual(before);
    expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
    await view.rerender(
      <GeneratedReportContent
        detail={after}
        savedReader
        onOpenCitation={open}
      />,
    );
    expect(screen.getByText(shown.statement)).toBeVisible();
    expect(
      screen.queryByTestId('generated-report-source-citation-0'),
    ).toBeNull();
  } finally {
    f.close();
  }
});
