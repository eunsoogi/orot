import assert from 'node:assert/strict';
import test from 'node:test';
import { ATTRIBUTION, attributionFor } from '../../nutrition-reference/manifest.mjs';

test('a partial --include build credits only the datasets it bundles', () => {
  const raw = attributionFor(['raw']);
  assert.match(
    raw,
    /^농촌진흥청 및 해양수산부 「전국통합식품영양성분정보\(원재료성식품\)표준데이터」를 이용했어요\.$/,
  );
  assert.equal(raw.includes('식품의약품안전처'), false);
  assert.equal(attributionFor(['processed', 'dish', 'raw']), ATTRIBUTION);
});
