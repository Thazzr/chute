// The budgets that tv:times and tv:measure hold their medians against: reading the budgets file,
// the verdicts, their table, what the result file records of them and the exit code. A tool
// describes its budgets once as `spec`:
//   { file, keys, optional, unit, missed }
// `file` is the shipped budgets file in this folder. `keys` are the values that have a budget, in
// the order of the table; one in `optional` may be absent from the file, because nobody has
// measured it yet. `missed` is the verdict for a median on the wrong side: 'over' makes the budgets
// upper limits, 'under' makes them floors.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cell, renderTable } from './tv-measure-lib.mjs';

const BUDGET_FIELDS = ['device', 'measured'];

/** The exit code of a run in which a median misses its budget (1 is a failure, 2 a usage error). */
export const EXIT_BUDGET_MISSED = 3;

/**
 * Parses the budgets file: { device, measured, <value name>: number, ... } with the keys of `spec`
 * (a missing or unknown key is refused, so a typo cannot disable a budget). Every error names the
 * file. The result is what checkBudgets and formatBudgetTable read.
 */
export function parseBudgetsFile(text, file, spec) {
  const refuse = (problem) => {
    throw new Error(`Budgets file ${file}: ${problem}`);
  };
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return refuse('not valid JSON');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return refuse('not a JSON object');
  }
  const known = [...BUDGET_FIELDS, ...spec.keys];
  const unknown = Object.keys(data).find((key) => !known.includes(key));
  if (unknown !== undefined) return refuse(`unknown key "${unknown}"`);
  const missing = known.find((key) => !(key in data) && !spec.optional.includes(key));
  if (missing !== undefined) return refuse(`missing key "${missing}"`);
  const { device, measured, ...budgets } = data;
  const badField = BUDGET_FIELDS.find((key) => typeof data[key] !== 'string');
  if (badField !== undefined) return refuse(`"${badField}" must be a text`);
  const badBudget = Object.keys(budgets).find(
    (key) => !(Number.isFinite(data[key]) && data[key] >= 0),
  );
  if (badBudget !== undefined) return refuse(`"${badBudget}" must be a number, 0 or more`);
  return { spec, device, measured, budgets };
}

/** The parsed budgets file of --budgets, or the shipped one; null with --no-budgets. */
export function loadBudgets({ checkBudgets, budgets }, spec) {
  if (!checkBudgets) return null;
  const file = budgets ?? resolve(dirname(fileURLToPath(import.meta.url)), spec.file);
  let text;
  try {
    text = readFileSync(file, 'utf-8');
  } catch (error) {
    throw new Error(`Budgets file ${file}: cannot be read (${error.code})`, { cause: error });
  }
  return parseBudgetsFile(text, file, spec);
}

/**
 * Holds each median (`medians`: value name -> number, null or absent when it was not measured)
 * against its budget. verdict: 'ok' (a median exactly at the budget is ok), the spec's `missed`
 * (missedBy says by how much, rounded up) or 'not measured' (no median or no budget; that is never
 * a miss).
 */
export function checkBudgets(medians, { spec, budgets }) {
  return spec.keys.map((name) => {
    const median = medians[name] ?? null;
    const budget = budgets[name] ?? null;
    const check = { name, median, budget, missedBy: null };
    if (median === null || budget === null) return { ...check, verdict: 'not measured' };
    const excess = spec.missed === 'over' ? median - budget : budget - median;
    if (excess <= 0) return { ...check, verdict: 'ok' };
    return { ...check, verdict: spec.missed, missedBy: Math.ceil(excess) };
  });
}

/** The budget table: value, median, budget and the verdict. */
export function formatBudgetTable(checks, { spec, device, measured }) {
  const rows = [
    ['value', 'median', 'budget', 'verdict'],
    ...checks.map((c) => [
      c.name,
      cell(c.median),
      cell(c.budget),
      c.missedBy === null ? c.verdict : `${c.verdict} by ${c.missedBy} ${spec.unit}`,
    ]),
  ];
  return [`Budgets (${spec.unit}; ${device}, measured ${measured})`, renderTable(rows)].join('\n');
}

/**
 * What a result file records: per value the budget and whether the median was within it (null: not
 * measured). `checks` is null when the budgets were not checked; then there is no such field.
 */
export function budgetsField(checks) {
  if (!checks) return {};
  const withinBudget = (c) => (c.verdict === 'not measured' ? null : c.verdict === 'ok');
  return {
    budgets: Object.fromEntries(
      checks.map((c) => [c.name, { budget: c.budget, withinBudget: withinBudget(c) }]),
    ),
  };
}

/**
 * The exit code: a failed run is 1 whatever the budgets say, otherwise 3 when a median misses its
 * budget (`checks` is null when the budgets are not checked), otherwise 0.
 */
export function exitCodeOf({ failed, checks }) {
  if (failed) return 1;
  return checks?.some((c) => c.missedBy !== null) ? EXIT_BUDGET_MISSED : 0;
}
