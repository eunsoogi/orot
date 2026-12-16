import { isVisibleFeaturePhrase } from '../visibleFeaturePhrase';
import {
  clinicalClaims as claims,
  visibleDescriptions as visible,
} from '../testSupport/visibleFeatureCorpus';

test.each(visible)('an ordinary visible description is kept: %s', phrase => {
  expect(isVisibleFeaturePhrase(phrase)).toBe(true);
});

test.each(claims)('a claim or condition name is rejected: %s', phrase => {
  expect(isVisibleFeaturePhrase(phrase)).toBe(false);
});
