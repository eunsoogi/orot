const createPackageJestConfig = require('../../jest.package-preset');

const config = createPackageJestConfig(__dirname);
const manualVisitQuestionEval = process.env.OROT_RUN_VISIT_QUESTION_EVAL === '1';
const testPathIgnorePatterns = [...(config.testPathIgnorePatterns ?? [])];

// Keep the opt-in app-graph exercise out of the default no-skips unit inventory.
if (!manualVisitQuestionEval) {
  testPathIgnorePatterns.push('<rootDir>/__tests__/visitQuestionWorkflow.integration.test.ts');
}

module.exports = { ...config, testPathIgnorePatterns };
