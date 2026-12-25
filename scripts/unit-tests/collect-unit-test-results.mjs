#!/usr/bin/env node
/**
 * Run the Vitest suite and write build-reports/unit-tests/data.json for the build report:
 * test totals, and one entry per test file.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';

const OUTPUT_DIR = 'build-reports/unit-tests';
const RAW = `${OUTPUT_DIR}/vitest.json`;

mkdirSync(OUTPUT_DIR, { recursive: true });
const run = spawnSync('npx', ['vitest', 'run', '--reporter=json', `--outputFile=${RAW}`], { stdio: 'inherit' });
const results = JSON.parse(readFileSync(RAW, 'utf8'));
const { numTotalTests: total, numPassedTests: passed, numFailedTests: failed } = results;

const tests = results.testResults.map(file => {
  const failures = file.assertionResults.filter(test => test.status === 'failed')
    .map(test => `${test.fullName}\n${test.failureMessages.join('\n')}`);
  return {
    name: relative(process.cwd(), file.name),
    script: `${file.assertionResults.length} tests`,
    status: file.status,
    output: [file.message, ...failures].filter(Boolean).join('\n\n') || 'All tests passed',
    duration: `${Math.round(file.endTime - file.startTime)}ms`,
  };
});

writeFileSync(`${OUTPUT_DIR}/data.json`, JSON.stringify({
  summary: {
    total_tests: total,
    passed_tests: passed,
    failed_tests: failed,
    pass_rate: total ? Number((passed / total * 100).toFixed(1)) : 0,
    generated_at: new Date().toISOString(),
  },
  tests,
}, null, 2));
console.log(`Unit test results: ${passed} of ${total} passed, ${failed} failed`);
process.exit(run.status ?? 1);
