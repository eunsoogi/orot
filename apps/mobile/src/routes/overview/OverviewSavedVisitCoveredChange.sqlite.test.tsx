import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { useOverviewSavedVisitPreviewState } from './useOverviewSavedVisitPreview';

/** A retained owner that cannot read while covered must keep a real change
 * pending and apply it once when it can read again. #3142: the question
 * cites a health period; deleting a row inside it keeps the saved row. */
test.each(['review edit', 'in-period deletion'] as const)(
  'a covered saved Visit applies a %s once it can read again',
  async change => {
    const f = await visitHealthFixture();
    let visible = true;
    const listeners = new Set<() => void>();
    const ownership = {
      isCurrent: () => visible,
      isRetained: () => true,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    const notify = () =>
      act(async () => {
        for (const listener of listeners) listener();
      });
    const load = jest.fn((appointmentId: string) =>
      loadSavedVisitQuestionState({
        appointmentId,
        records: f.records,
        readHealthContext: f.read,
        registry: new LocalEvidenceReferenceRegistry(),
        sourceReader: createLocalHealthEvidenceRepository(f.database),
      }),
    );
    function Card({ active }: { active: boolean }) {
      const result = useOverviewSavedVisitPreviewState({
        active,
        ownership,
        appointment: f.prepared.appointment,
        loadSaved: load,
      });
      return (
        <>
          {result.content}
          <Text>{result.status}</Text>
        </>
      );
    }
    await f.save();
    const view = await render(<Card active />);
    try {
      await screen.findByText(f.question.questionText);
      visible = false;
      await notify();
      await view.rerender(<Card active={false} />);
      const edited = '합성 질문을 저장한 뒤 어떻게 확인할까요?';
      const reads = load.mock.calls.length;
      if (change === 'review edit')
        await act(async () => {
          await f.save({
            questions: [{ ...f.question, questionText: edited }],
          });
        });
      else
        await act(async () => {
          const deleted = await commitHealthKitChanges(f.records, async w =>
            Number(await w.delete('health_observation', f.observation.id)),
          );
          expect(deleted).toBe(1);
        });
      // Nothing is read while the owner cannot read.
      expect(load).toHaveBeenCalledTimes(reads);
      visible = true;
      await notify();
      await view.rerender(<Card active />);
      if (change === 'review edit') {
        await waitFor(() =>
          expect(screen.queryByText(f.question.questionText)).toBeNull(),
        );
        expect(await screen.findByText(edited)).toBeVisible();
      } else
        expect(
          (await f.records.list('visit_question')).map(row => row.id),
        ).toContain(f.question.identity.id);
      // A commit that removed no saved question row needs no reread.
      expect(load).toHaveBeenCalledTimes(
        change === 'review edit' ? reads + 1 : reads,
      );
    } finally {
      await view.unmount();
      f.close();
    }
  },
);
