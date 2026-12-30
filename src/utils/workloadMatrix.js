import { WORK_CLASSES } from './milestoneStyle.js';

/**
 * Standard workload matrix (hours per family). Work classes map to Category 1–5 in WORK_CLASSES order.
 * rates[workClass] = [SMALLS, UMS, MEGA] hours per family, or null when the task does not apply to that class.
 * Persisted in settings.workloadMatrix so it can be edited, exported and restored without code changes.
 */
export const FAMILY_SIZES = ['SMALLS', 'UMS', 'MEGA'];
const FAMILY_KEYS = ['smalls', 'ums', 'mega'];
const [ECO_SIMPLE, ECO_COMPLEX, MY_SIMPLE, MY_COMPLEX, FIRST_OT] = WORK_CLASSES;

export const DEFAULT_WORKLOAD_TASKS = [
  { no: 1, name: 'Receive board layouts from PTC and print drawings (Jig & CCB).', rates: { [ECO_SIMPLE]: [0.5, 1, 2], [ECO_COMPLEX]: [1, 1.5, 4], [MY_SIMPLE]: [0.5, 0.8, 1], [MY_COMPLEX]: [1, 2, 4], [FIRST_OT]: [3, 5, 8] } },
  { no: 2, name: 'Review quality reports, implement corrections, and print updated layouts (Jig & CCB).', rates: { [ECO_SIMPLE]: [0.3, 0.5, 1], [ECO_COMPLEX]: [0.5, 1, 2], [MY_SIMPLE]: [0.3, 0.5, 0.4], [MY_COMPLEX]: [0.5, 1, 1.5], [FIRST_OT]: [2, 3, 4] } },
  { no: 3, name: 'Create Visual Inspection documentation based on physical cable routing (VI).', rates: { [ECO_SIMPLE]: [1, 2, 3], [ECO_COMPLEX]: [2, 3, 5], [MY_SIMPLE]: [1.5, 2.5, 4], [MY_COMPLEX]: [3, 6, 8], [FIRST_OT]: [16, 40, 64] } },
  { no: 4, name: 'Review quality reports, implement corrections, and print updated layouts (VI).', rates: { [ECO_SIMPLE]: [0.5, 1, 2], [ECO_COMPLEX]: [1, 2, 2.5], [MY_SIMPLE]: [1.2, 2, 3], [MY_COMPLEX]: [2, 4, 6], [FIRST_OT]: [8, 16, 32] } },
  { no: 5, name: 'Implement ergonomic-related corrections (Jig & CCB & VI).', rates: { [MY_COMPLEX]: [8, 16, 32] } },
  { no: 6, name: 'Final review quality reports, validation, and printing of corrected layouts (Jig & CCB & VI).', rates: { [MY_COMPLEX]: [4, 8, 16] } },
  { no: 7, name: 'Internal ECOs Change (Simple & Complex) / Jig, CCB, VI.', rates: { [ECO_SIMPLE]: [2, 4, 8], [ECO_COMPLEX]: [4, 8, 12] } },
  { no: 8, name: 'Review quality reports, implement corrections, and print updated layouts (Jig & CCB & VI).', rates: { [ECO_SIMPLE]: [1.5, 2.5, 4], [ECO_COMPLEX]: [3, 6, 8] } },
  { no: 9, name: 'Internal MY Change (Simple & Complex) / Jig, CCB, VI.', rates: { [MY_SIMPLE]: [2, 4, 6], [MY_COMPLEX]: [4, 9, 18] } },
  { no: 10, name: 'Review quality reports, implement corrections, and print updated layouts (Jig & CCB & VI).', rates: { [MY_SIMPLE]: [1, 2, 3], [MY_COMPLEX]: [2, 4, 8] } },
];

export const DEFAULT_WORKLOAD_MATRIX = { tasks: DEFAULT_WORKLOAD_TASKS };

const round = (n) => Math.round(n * 1e6) / 1e6;
const cellOk = (v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);

export const categoryNumber = (workClass) => {
  const i = WORK_CLASSES.indexOf(workClass);
  return i < 0 ? null : i + 1;
};
export const categoryLabel = (workClass) => {
  const n = categoryNumber(workClass);
  return n ? `Category ${n} — ${workClass}` : 'TBC';
};

/** Returns a list of human-readable problems; an empty list means the matrix is usable. */
export function validateMatrix(matrix) {
  if (!matrix || !Array.isArray(matrix.tasks)) return ['The matrix needs a "tasks" list.'];
  const errors = [];
  const nos = new Set();
  matrix.tasks.forEach((t, i) => {
    const label = `Task ${t?.no ?? i + 1}`;
    if (!t || !Number.isInteger(t.no) || t.no < 1) return errors.push(`Task at position ${i + 1} needs a positive whole "no".`);
    if (nos.has(t.no)) errors.push(`${label}: duplicate task number.`);
    nos.add(t.no);
    if (typeof t.name !== 'string' || !t.name.trim()) errors.push(`${label}: name is required.`);
    if (!t.rates || typeof t.rates !== 'object') return errors.push(`${label}: rates are missing.`);
    for (const [wc, r] of Object.entries(t.rates)) {
      if (!WORK_CLASSES.includes(wc)) errors.push(`${label}: unknown work class "${wc}".`);
      else if (r !== null && (!Array.isArray(r) || r.length !== 3 || !r.every(cellOk))) errors.push(`${label} / ${wc}: expects 3 hour values ≥ 0 (SMALLS, UMS, MEGA) or a dash.`);
    }
  });
  return errors;
}

/** Family counts stored on a milestone, coerced to non-negative integers (missing = 0). */
export function familyImpactOf(ms) {
  const f = ms?.familyImpact ?? {};
  const out = {};
  for (const k of FAMILY_KEYS) {
    const n = Number(f[k]);
    out[k] = Number.isInteger(n) && n > 0 ? n : 0;
  }
  return out;
}
export const totalFamilies = (f) => f.smalls + f.ums + f.mega;

/**
 * Applicable tasks for a work class and family counts. Each task's hours = Σ count × rate per family size.
 * Returns [] when no work class is set (TBC). Dash/null tasks are skipped, not treated as zero.
 */
export function estimateTasks(workClass, family, matrix = DEFAULT_WORKLOAD_MATRIX) {
  if (!workClass) return [];
  const counts = FAMILY_KEYS.map((k) => family?.[k] ?? 0);
  return (matrix?.tasks ?? []).flatMap((t) => {
    const rates = t.rates?.[workClass];
    if (!rates) return [];
    const parts = rates.map((r, i) => round((r ?? 0) * counts[i]));
    const hours = round(parts.reduce((s, p) => s + p, 0));
    return [{ key: `T${t.no}`, no: t.no, name: t.name, rates, parts, hours, minutes: Math.round(hours * 60), description: `Matrix Task ${t.no} — ${categoryLabel(workClass)}` }];
  });
}

/** Full estimate for one milestone: family counts, TBC state, per-task rows and total hours. */
export function milestoneWorkload(ms, matrix = DEFAULT_WORKLOAD_MATRIX) {
  const family = familyImpactOf(ms);
  const tasks = estimateTasks(ms?.workClass, family, matrix);
  return {
    tbc: !ms?.workClass,
    family,
    totalFamilies: totalFamilies(family),
    tasks,
    hours: round(tasks.reduce((s, t) => s + t.hours, 0)),
  };
}

/** Spreadsheet header: No, Task, then Category 1 SMALLS/UMS/MEGA … Category 5 SMALLS/UMS/MEGA. */
export const MATRIX_HEADER = [
  'No', 'Task',
  ...WORK_CLASSES.flatMap((wc, i) => FAMILY_SIZES.map((f) => `Category ${i + 1} ${f}`)),
];

/** Matrix → 2D rows (header first). Non-applicable cells are written as "-". */
export function matrixToRows(matrix = DEFAULT_WORKLOAD_MATRIX) {
  const rows = [MATRIX_HEADER];
  for (const t of matrix?.tasks ?? []) {
    const cells = WORK_CLASSES.flatMap((wc) => {
      const r = t.rates?.[wc];
      return r ? r : [null, null, null];
    }).map((v) => (v === null ? '-' : v));
    rows.push([t.no, t.name, ...cells]);
  }
  return rows;
}

const isBlankCell = (v) => v === null || v === undefined || String(v).trim() === '' || String(v).trim() === '-';

/**
 * 2D rows → matrix. Row 1 is the header. A blank or "-" rate means not applicable.
 * A blank task No means a new task (next free number). Returns { matrix, errors }.
 */
export function matrixFromRows(rows) {
  const errors = [];
  if (!Array.isArray(rows) || rows.length < 2) return { matrix: null, errors: ['The file has no task rows.'] };
  const body = rows.slice(1).filter((r) => Array.isArray(r) && r.some((c) => !isBlankCell(c)));
  let next = Math.max(0, ...body.map((r) => Number(r[0]) || 0)) + 1;
  const tasks = [];
  body.forEach((r, idx) => {
    const line = idx + 2;
    const noRaw = r[0];
    const no = isBlankCell(noRaw) ? next++ : Number(noRaw);
    if (!Number.isInteger(no) || no < 1) return errors.push(`Row ${line}: task No must be a positive whole number.`);
    const name = String(r[1] ?? '').trim();
    const rates = {};
    WORK_CLASSES.forEach((wc, wi) => {
      const cells = [0, 1, 2].map((fi) => r[2 + wi * 3 + fi]);
      if (cells.every(isBlankCell)) { rates[wc] = null; return; }
      const nums = cells.map((c) => (isBlankCell(c) ? null : Number(c)));
      if (nums.some((n) => n !== null && (!Number.isFinite(n) || n < 0))) {
        errors.push(`Row ${line} (Task ${no}) / Category ${wi + 1}: values must be numbers ≥ 0.`);
      }
      rates[wc] = nums.map((n) => n ?? 0);
    });
    tasks.push({ no, name, rates });
  });
  const matrix = { tasks };
  errors.push(...validateMatrix(matrix));
  return { matrix: errors.length ? null : matrix, errors };
}

/** Standard hours per work class and family size (sum of applicable task rates). */
export function matrixTotals(matrix = DEFAULT_WORKLOAD_MATRIX) {
  const out = Object.fromEntries(WORK_CLASSES.map((wc) => [wc, [0, 0, 0]]));
  for (const t of matrix?.tasks ?? []) {
    for (const [wc, r] of Object.entries(t.rates ?? {})) {
      if (!r || !out[wc]) continue;
      r.forEach((v, i) => { out[wc][i] = round(out[wc][i] + (v ?? 0)); });
    }
  }
  return out;
}
