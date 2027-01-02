import { withMealRecordScope } from '../../../agent/execution/conversationSettingsPermissions';
import { visitBaseConsentScope } from '../../../agent/execution/inferenceConsentScopes';
import { visitRouteGenerationResult } from '../visitQuestionsRouteResult';

test.each([
  [false, false, 'local-records-v1'],
  [false, true, 'local-records-meals-v1'],
  [true, false, 'local-artifacts-v1'],
  [true, true, 'local-artifacts-meals-v1'],
] as const)(
  'artifacts %s and meals %s dispatch under %s',
  (artifacts, meals, policyVersion) => {
    const scope = withMealRecordScope(visitBaseConsentScope(artifacts), meals);
    expect(scope.policyVersion).toBe(policyVersion);
    expect(scope.dataCategories.includes('meal_records')).toBe(meals);
  },
);

test('a run whose photo lease retired is not offered, and omission lines stay local', () => {
  const ready = {
    status: 'ready',
    questions: [],
    unreadCoverage: [],
  } as unknown as Parameters<typeof visitRouteGenerationResult>[0];
  const retainedSource = () => undefined;
  const evidence = {
    includesMeals: false,
    notices: () => ['사진 1장(첨부 날짜 2026-12-07)을 반영하지 못했어요.'],
    maySend: () => true,
  };
  expect(
    visitRouteGenerationResult(ready, [], retainedSource, evidence),
  ).toEqual(
    expect.objectContaining({
      status: 'ready',
      localNotices: ['사진 1장(첨부 날짜 2026-12-07)을 반영하지 못했어요.'],
    }),
  );
});
