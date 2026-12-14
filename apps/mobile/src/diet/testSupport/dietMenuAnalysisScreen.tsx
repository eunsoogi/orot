import { fireEvent, render, screen } from '@testing-library/react-native';
import { mealIdsFor } from '../dietRegistration';
import { DietMenuAnalysisRoute } from '../DietMenuAnalysisRoute';
import type { DietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import type { DietMenuAnalysisRequest } from '../dietSession';
import { passedGate } from './dietMenuAnalysisSupport';
import { DietProviders, dietScreenFixture } from './dietScreenSupport';
import { preparedPhoto } from './dietTestSupport';

/** Two stored meals with one photo each, and the analysis screen over them. */
export async function dietMenuAnalysisScreenFixture() {
  const fixture = await dietScreenFixture();
  const drafts = ['a', 'b'].map(digit => {
    const photo = preparedPhoto(digit);
    fixture.store(photo.id);
    return { key: photo.id, photos: [photo] };
  });
  const mealIds = drafts.map(draft => `meal-${draft.key}`);
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );

  /** The detail button's request for the first meal unless a test changes it. */
  const request = (
    change: Partial<DietMenuAnalysisRequest> = {},
  ): DietMenuAnalysisRequest => ({
    mealIds: mealIds.slice(0, 1),
    trigger: 'manual',
    next: 'detail',
    gate: passedGate('ready'),
    ...change,
  });

  const renderAnalysis = async (
    analysis: DietMenuAnalysisPorts,
    entry: DietMenuAnalysisRequest,
  ) => {
    fixture.session.update({ analysis: entry });
    const view = await render(
      <DietProviders
        repository={fixture.repository}
        session={fixture.session}
        analysis={analysis}
      >
        <DietMenuAnalysisRoute actions={fixture.actions} />
      </DietProviders>,
    );
    await screen.findByTestId('diet-analysis-screen');
    // The ring appears once its stage has a size.
    const stage = screen.queryByTestId('diet-analysis-stage');
    if (stage)
      await fireEvent(stage, 'layout', {
        nativeEvent: { layout: { width: 360, height: 480 } },
      });
    return view;
  };

  return { fixture, mealIds, request, renderAnalysis };
}
