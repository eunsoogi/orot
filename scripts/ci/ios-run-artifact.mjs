import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A rerun of single jobs starts a new attempt but keeps the finished jobs of earlier attempts. Their
 * artifacts carry the attempt that made them, so every producer passes on its full artifact name and
 * consumers read the attempt from it. A name of another run or of a later attempt is refused.
 */
export function artifactAttempt(name, env = process.env) {
  const current = env.GITHUB_RUN_ATTEMPT ?? '';
  const match = /^[a-z0-9]+(?:-[a-z0-9]+)*?-([1-9]\d*)-([1-9]\d*)$/.exec(name ?? '');
  if (!match) throw new Error(`No earlier job of this run named its artifact: "${name ?? ''}"`);
  if (!/^[1-9]\d*$/.test(current) || match[1] !== env.GITHUB_RUN_ID)
    throw new Error(`Artifact ${name} does not belong to run ${env.GITHUB_RUN_ID}`);
  if (Number(match[2]) > Number(current))
    throw new Error(`Artifact ${name} is newer than attempt ${current} of this run`);
  return match[2];
}

/** The workflow context in which the named artifact was made, for the unchanged strict comparisons. */
export function artifactEnvironment(name, env = process.env) {
  return { ...env, GITHUB_RUN_ATTEMPT: artifactAttempt(name, env) };
}

/**
 * Choose each selected cohort's report from its newest attempt. The caller has already required that
 * the newest execution of every cohort succeeded. A report from before the products were built again
 * describes other products, so it is refused.
 */
export function newestCohortReports(directory, cohorts, productAttempt, env = process.env) {
  const newest = new Map();
  for (const name of readdirSync(directory)) {
    const cohort = cohorts.find((entry) =>
      new RegExp(`^ios-cohort-report-${entry}-\\d+-\\d+$`).test(name),
    );
    if (!cohort) throw new Error(`Integration reports include an unexpected report: ${name}`);
    const attempt = artifactAttempt(name, env);
    if (Number(attempt) > Number(newest.get(cohort)?.attempt ?? 0))
      newest.set(cohort, { name, attempt });
  }
  for (const cohort of cohorts) {
    const report = newest.get(cohort);
    if (!report) throw new Error(`Integration reports omit a selected cohort: ${cohort}`);
    if (Number(report.attempt) < Number(productAttempt(cohort)))
      throw new Error(`Integration report ${report.name} is older than its products`);
  }
  return newest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [name, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error('Usage: ios-run-artifact.mjs <artifact-name>');
  const attempt = artifactAttempt(name);
  console.log(`IOS_RUN_ARTIFACT name=${name} attempt=${attempt}/${process.env.GITHUB_RUN_ATTEMPT}`);
}
