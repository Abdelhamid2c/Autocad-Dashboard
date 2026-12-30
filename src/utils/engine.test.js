import { describe, expect, it } from 'vitest';
import milestones from '../data/milestones.json';
import organization from '../data/organization.json';
import { applyOp } from '../state/planOps.js';
import { DEFAULT_SETTINGS, loadStatus, remainingHours, selfTest, utilizationPct } from './capacityCalculations.js';
import { generateDemoTasks } from './demoData.js';
import { buildLoadIndex } from './scheduling.js';
import { dashboardStats, computeModel, techWeek } from './workloadAggregation.js';
import { validateWeeks, milestoneWarnings } from './planValidation.js';
import { parseEop } from './eop.js';
import { weekStart, weekEnd, weekOfDate, weekRangeText } from './weekCalendar.js';
import { DEFAULT_WORKLOAD_MATRIX, estimateTasks, matrixFromRows, matrixToRows, matrixTotals, milestoneWorkload } from './workloadMatrix.js';
import { buildXlsx, readXlsxRows } from './xlsx.js';

const base = () => ({ milestones: structuredClone(milestones), organization: structuredClone(organization), tasks: [], assignments: {}, settings: structuredClone(DEFAULT_SETTINGS), editLog: [] });

describe('capacity engine', () => {
  it('reference example: 22.5 h of 40 h → 17.5 h left, 56.25 %', () => {
    expect(remainingHours(40, 22.5)).toBe(17.5);
    expect(utilizationPct(22.5, 40)).toBe(56.25);
    expect(selfTest().ok).toBe(true);
  });
  it('threshold classes: 28/40 = 70 % → moderate', () => {
    expect(loadStatus(utilizationPct(28, 40))).toBe('moderate');
    expect(loadStatus(69.9)).toBe('available');
    expect(loadStatus(90)).toBe('high');
    expect(loadStatus(100)).toBe('high');
    expect(loadStatus(100.1)).toBe('overloaded');
  });
  it('week helpers follow ISO: W01 2027 = Mon 2027-01-04', () => {
    expect(weekStart(1)).toBe('2027-01-04');
    expect(weekEnd(15)).toBe('2027-04-16');
    expect(weekOfDate('2027-12-31')).toBe(52);
    expect(weekRangeText(15)).toBe('W15 → Mon 12 Apr 2027');
  });
  it('spreads a 40 h task over one working week without counting weekends and counts it once', () => {
    const data = base();
    const task = { id: 't1', milestoneId: null, name: 'x', estimatedMinutes: 22.5 * 60, status: 'NOT_STARTED', startDate: '2027-01-04', endDate: '2027-01-10', technicianId: 'TECH-YMM1-01', plant: 'YMM1' };
    const idx = buildLoadIndex([task], data.settings, '2027-01-04');
    expect(idx.techDay['TECH-YMM1-01']['2027-01-09']).toBeUndefined();
    expect(idx.techWeek['TECH-YMM1-01'][1]).toBeCloseTo(22.5);
    const model = computeModel({ ...data, tasks: [task] });
    const s = techWeek(model, 'TECH-YMM1-01', 1);
    expect(s.capacity).toBe(40);
    expect(s.remaining).toBe(17.5);
    expect(s.util).toBe(56.25);
  });
  it('completed tasks stop consuming future capacity', () => {
    const data = base();
    const task = { id: 't1', name: 'x', estimatedMinutes: 600, status: 'COMPLETED', startDate: '2027-02-01', endDate: '2027-02-05', technicianId: 'TECH-YMM1-01' };
    const idx = buildLoadIndex([task], data.settings, '2027-01-04');
    expect(idx.techWeek['TECH-YMM1-01']).toBeUndefined();
  });
});

describe('plan rules', () => {
  it('validates weeks and EOP', () => {
    expect(validateWeeks(5, 3).length).toBe(1);
    expect(validateWeeks(0, 3).length).toBe(1);
    expect(validateWeeks(20, 22)).toEqual([]);
    expect(parseEop('06/2028').month).toBe(6);
    expect(parseEop('2028').precision).toBe('year');
    expect(parseEop('TBC').status).toBe('TBC');
  });
  it('flags an EOP milestone after the line EOP', () => {
    const line = { eop: parseEop('06/2027'), milestones: [] };
    expect(milestoneWarnings(line, { type: 'EOP', startWeek: 30, endWeek: 30 }).length).toBe(1);
    expect(milestoneWarnings(line, { type: 'EOP', startWeek: 25, endWeek: 25 }).length).toBe(0);
  });
  it('workflow A: add BU → line → SOP W20–W22; propagation flags dated tasks', () => {
    let data = base();
    const apply = (a) => { const r = applyOp(data, a); data = { ...data, ...r.changes }; };
    apply({ type: 'BU_ADD', bu: { name: 'Test BU', plantGroup: 'YMOK' } });
    apply({ type: 'LINE_ADD', line: { id: 'L1', bu: 'Test BU', project: 'P', eop: parseEop('06/2028'), plant: 'YMOK' } });
    apply({ type: 'MS_ADD', lineId: 'L1', ms: { id: 'M1', label: 'SOP', type: 'SOP', startWeek: 20, endWeek: 22 } });
    const m = data.milestones.projectLines.find((l) => l.id === 'L1').milestones[0];
    expect(m.startDate).toBe('2027-05-17');
    expect(m.endDate).toBe('2027-06-04');
    apply({ type: 'TASK_SAVE', task: { name: 'T', milestoneId: 'M1', estimatedMinutes: 360, status: 'NOT_STARTED', startDate: '2027-05-17', endDate: '2027-05-21', plant: 'YMOK' } });
    apply({ type: 'MS_UPDATE', id: 'M1', patch: { startWeek: 21, endWeek: 23 } });
    expect(data.tasks[0].needsReview).toBe(true);
    apply({ type: 'MS_DELETE', id: 'M1', taskMode: 'orphan' });
    expect(data.tasks[0].orphan).toBe(true);
    expect(data.tasks[0].milestoneId).toBe(null);
  });
});

describe('workload matrix', () => {
  const setup = () => {
    let data = base();
    const apply = (a) => { const r = applyOp(data, a); data = { ...data, ...r.changes }; };
    apply({ type: 'BU_ADD', bu: { name: 'Test BU', plantGroup: 'YMOK' } });
    apply({ type: 'LINE_ADD', line: { id: 'L1', bu: 'Test BU', project: 'P', eop: parseEop('06/2028'), plant: 'YMOK' } });
    return { apply, get: () => data };
  };
  const hours = (d) => d.tasks.reduce((s, t) => s + t.estimatedMinutes / 60, 0);
  const sumOf = (wc, family) => milestoneWorkload({ workClass: wc, familyImpact: family }).hours;

  it('reference totals per Category match the spec (508 h overall)', () => {
    const totals = matrixTotals(DEFAULT_WORKLOAD_MATRIX);
    expect(totals['ECOs Simple']).toEqual([5.8, 11, 20]);
    expect(totals['MY Complex & OTOP & Ergono']).toEqual([24.5, 50, 93.5]);
    expect(totals['First OT']).toEqual([29, 64, 108]);
    const grand = Object.values(totals).flat().reduce((s, v) => s + v, 0);
    expect(Math.round(grand * 10) / 10).toBe(508);
  });
  it('Scenario 1: ECOs Simple with 3/2/1 families gives Task 1 = 5.5 h', () => {
    const t1 = estimateTasks('ECOs Simple', { smalls: 3, ums: 2, mega: 1 }).find((t) => t.key === 'T1');
    expect(t1.hours).toBe(5.5);
  });
  it('Scenario 2: MY Complex with 2/1/0 families gives Task 5 = 32 h and Task 6 = 16 h', () => {
    const tasks = estimateTasks('MY Complex & OTOP & Ergono', { smalls: 2, ums: 1, mega: 0 });
    expect(tasks.find((t) => t.key === 'T5').hours).toBe(32);
    expect(tasks.find((t) => t.key === 'T6').hours).toBe(16);
  });
  it('dash tasks are skipped, not counted as zero; zero families → 0 h; TBC → no tasks', () => {
    expect(estimateTasks('ECOs Simple', { smalls: 1, ums: 0, mega: 0 }).map((t) => t.key)).not.toContain('T5');
    expect(sumOf('First OT', { smalls: 0, ums: 0, mega: 0 })).toBe(0);
    expect(milestoneWorkload({ workClass: null, familyImpact: { smalls: 2, ums: 0, mega: 0 } })).toMatchObject({ tbc: true, hours: 0, tasks: [] });
  });
  it('a milestone without familyImpact (legacy data) is treated as zero families', () => {
    expect(milestoneWorkload({ workClass: 'First OT' }).hours).toBe(0);
  });
  it('MS_ADD generates matrix tasks; family edits recalculate without duplicates and keep manual work', () => {
    const { apply, get } = setup();
    apply({ type: 'MS_ADD', lineId: 'L1', ms: { id: 'M1', label: 'SOP', type: 'SOP', startWeek: 20, endWeek: 22, workClass: 'ECOs Simple', familyImpact: { smalls: 3, ums: 2, mega: 1 } } });
    const t1 = get().tasks.find((t) => t.matrixKey === 'T1');
    expect(t1.estimatedMinutes).toBe(330);
    expect(hours(get())).toBeCloseTo(sumOf('ECOs Simple', { smalls: 3, ums: 2, mega: 1 }));
    apply({ type: 'TASK_PATCH', id: t1.id, patch: { status: 'IN_PROGRESS', technicianId: 'TECH-YMM1-01' } });
    apply({ type: 'MS_UPDATE', id: 'M1', patch: { familyImpact: { smalls: 1, ums: 0, mega: 0 } } });
    const count = get().tasks.length;
    const kept = get().tasks.find((t) => t.id === t1.id);
    expect(kept.status).toBe('IN_PROGRESS');
    expect(kept.technicianId).toBe('TECH-YMM1-01');
    expect(kept.estimatedMinutes).toBe(30);
    apply({ type: 'MS_UPDATE', id: 'M1', patch: { familyImpact: { smalls: 2, ums: 0, mega: 0 } } });
    expect(get().tasks.length).toBe(count);
    expect(get().tasks.filter((t) => t.matrixKey === 'T1').length).toBe(1);
  });
  it('TBC milestone generates no tasks; setting a class later creates them', () => {
    const { apply, get } = setup();
    apply({ type: 'MS_ADD', lineId: 'L1', ms: { id: 'M1', label: 'SOP', type: 'SOP', startWeek: 20, endWeek: 22, familyImpact: { smalls: 3, ums: 2, mega: 1 } } });
    expect(get().tasks.length).toBe(0);
    apply({ type: 'MS_UPDATE', id: 'M1', patch: { workClass: 'ECOs complex' } });
    expect(hours(get())).toBeCloseTo(sumOf('ECOs complex', { smalls: 3, ums: 2, mega: 1 }));
  });
  it('editing a standard matrix in settings recalculates unstarted tasks', () => {
    const { apply, get } = setup();
    apply({ type: 'MS_ADD', lineId: 'L1', ms: { id: 'M1', label: 'SOP', type: 'SOP', startWeek: 20, endWeek: 22, workClass: 'ECOs Simple', familyImpact: { smalls: 3, ums: 2, mega: 1 } } });
    const tasks = structuredClone(DEFAULT_WORKLOAD_MATRIX.tasks);
    tasks[0].rates['ECOs Simple'] = [1, 1, 1];
    apply({ type: 'SETTINGS_UPDATE', patch: { workloadMatrix: { tasks } } });
    expect(get().tasks.find((t) => t.matrixKey === 'T1').estimatedMinutes).toBe(360);
  });
  it('a task entered by family hours is added once to the matrix and gets hours from the family counts', () => {
    const { apply, get } = setup();
    apply({ type: 'MS_ADD', lineId: 'L1', ms: { id: 'M1', label: 'SOP', type: 'SOP', startWeek: 20, endWeek: 22, workClass: 'ECOs Simple', familyImpact: { smalls: 3, ums: 2, mega: 1 } } });
    const before = get().tasks.length;
    apply({ type: 'MATRIX_TASK_SAVE', task: { name: 'Discussion', milestoneId: 'M1', status: 'NOT_STARTED' }, rates: [1, 2, 3], workClass: 'ECOs Simple', crossPlant: false });
    const rule = get().settings.workloadMatrix.tasks.find((t) => t.name === 'Discussion');
    expect(rule.rates['ECOs Simple']).toEqual([1, 2, 3]);
    expect(rule.rates['MY Simple']).toBeUndefined();
    const generated = get().tasks.filter((t) => t.matrixKey === `T${rule.no}`);
    expect(generated.length).toBe(1);
    expect(generated[0].estimatedMinutes).toBe(600);
    expect(get().tasks.length).toBe(before + 1);
  });
  it('matrix rows round-trip through the spreadsheet layout; blanks, dashes and negatives are handled', () => {
    const rows = matrixToRows(DEFAULT_WORKLOAD_MATRIX);
    expect(rows[0].length).toBe(17);
    const norm = (tasks) => tasks.map((t) => ({ no: t.no, name: t.name, rates: Object.fromEntries(Object.entries(t.rates).filter(([, v]) => v)) }));
    expect(norm(matrixFromRows(rows).matrix.tasks)).toEqual(norm(DEFAULT_WORKLOAD_MATRIX.tasks));
    const added = matrixFromRows([...rows, ['', 'Discussion', '-', '-', '-', '-', '-', '-', '1', '2', '3', '-', '-', '-', '-', '-', '-']]);
    expect(added.matrix.tasks.at(-1)).toMatchObject({ no: 11, name: 'Discussion', rates: { 'MY Simple': [1, 2, 3] } });
    expect(matrixFromRows([...rows, ['', 'Bad', '-', '-', '-', '-', '-', '-', '-1', '2', '3', '-', '-', '-', '-', '-', '-']]).errors.length).toBeGreaterThan(0);
  });
  it('Excel export is read back to the same rows', async () => {
    const rows = matrixToRows(DEFAULT_WORKLOAD_MATRIX);
    const bytes = buildXlsx(rows, { sheetName: 'Workload Standards' });
    expect(await readXlsxRows(bytes.buffer)).toEqual(rows);
  });
});

describe('demo data', () => {
  it('generates demo tasks with origin demo and plausible load', () => {
    const data = base();
    const { tasks, assignments } = generateDemoTasks(data);
    expect(tasks.length).toBeGreaterThan(20);
    expect(tasks.every((t) => t.origin === 'demo')).toBe(true);
    const model = computeModel({ ...data, tasks, assignments });
    const st = dashboardStats(model, 52);
    expect(st.classes.overloaded).toBeGreaterThan(0);
    expect(st.unassigned).toBeGreaterThan(0);
    expect(st.capacity).toBe(13 * 40 * 52);
  });
});
