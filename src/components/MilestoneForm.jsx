import { useState } from 'react';
import { A } from '../state/actions.js';
import { useStore } from '../state/store.jsx';
import { MILESTONE_TYPES, WORK_CLASSES, milestoneColors, typeMeta } from '../utils/milestoneStyle.js';
import { milestoneWarnings, validateWeeks } from '../utils/planValidation.js';
import { weekRangeText } from '../utils/weekCalendar.js';
import { DEFAULT_WORKLOAD_MATRIX, FAMILY_SIZES, categoryLabel, estimateTasks, familyImpactOf } from '../utils/workloadMatrix.js';
import { round2 } from '../utils/capacityCalculations.js';
import DeleteImpactDialog from './DeleteImpactDialog.jsx';
import { Banner, Field, Modal } from './ui.jsx';

const FAMILY_FIELDS = [['smalls', 'SMALLS'], ['ums', 'UMS'], ['mega', 'MEGA']];
const countOf = (raw) => (raw === '' ? 0 : Number(raw));

export default function MilestoneForm({ line, milestone, defaults, onClose, onDeleted }) {
  const { data, model, dispatch, notify } = useStore();
  const types = data.milestones.meta.milestoneTypes;
  const [label, setLabel] = useState(milestone?.label ?? '');
  const [type, setType] = useState(milestone?.type ?? 'OTHER');
  const [workClass, setWorkClass] = useState(milestone?.workClass ?? '');
  const [start, setStart] = useState(String(milestone?.startWeek ?? defaults?.startWeek ?? ''));
  const [end, setEnd] = useState(String(milestone?.endWeek ?? defaults?.endWeek ?? ''));
  const [override, setOverride] = useState(!!milestone?.colorOverride);
  const [color, setColor] = useState(milestone?.colorOverride ?? typeMeta(types, 'OTHER').color);
  const [notes, setNotes] = useState(milestone?.notes ?? '');
  const [family, setFamily] = useState(() => {
    const f = familyImpactOf(milestone);
    return { smalls: String(f.smalls), ums: String(f.ums), mega: String(f.mega) };
  });
  const [confirmDelete, setConfirmDelete] = useState(false);

  const s = Number(start);
  const e = Number(end);
  // Only whole numbers ≥ 0 are accepted; the input is filtered so these checks are a safety net.
  const familyCounts = { smalls: countOf(family.smalls), ums: countOf(family.ums), mega: countOf(family.mega) };
  const familyValid = Object.values(familyCounts).every((n) => Number.isInteger(n) && n >= 0);
  const totalFamilies = familyCounts.smalls + familyCounts.ums + familyCounts.mega;
  const errors = validateWeeks(s, e);
  if (!label.trim()) errors.unshift('Label is required.');
  if (!familyValid) errors.push('Family counts must be whole numbers of 0 or more.');
  const warnings = errors.length ? [] : milestoneWarnings(line, { id: milestone?.id, type, startWeek: s, endWeek: e }, model.year);
  const taskCount = milestone ? (model.tasksByMs[milestone.id]?.length ?? 0) : 0;
  const matrix = data.settings.workloadMatrix ?? DEFAULT_WORKLOAD_MATRIX;
  const previewTasks = estimateTasks(workClass, familyCounts, matrix);
  const previewHours = round2(previewTasks.reduce((sum, t) => sum + t.hours, 0));
  const preview = milestoneColors({ type, sourceColor: override ? null : milestone?.sourceColor, colorOverride: override ? color : null }, types);

  const setCount = (key) => (ev) => setFamily((f) => ({ ...f, [key]: ev.target.value.replace(/\D/g, '') }));

  const save = () => {
    if (errors.length) return;
    const body = {
      label, type, workClass: workClass || null, startWeek: s, endWeek: e, colorOverride: override ? color : null, notes,
      familyImpact: familyCounts,
    };
    if (milestone) dispatch(A.msUpdate(milestone.id, body));
    else dispatch(A.msAdd(line.id, body));
    notify(warnings.length ? `Saved with ${warnings.length} warning(s)` : 'Milestone saved', warnings.length ? 'warn' : 'ok');
    onClose();
  };

  return (
    <>
      <Modal
        title={`${milestone ? 'Edit' : 'Add'} milestone — ${line.project} (${line.bu})`}
        onClose={onClose}
        footer={(
          <>
            {milestone && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => setConfirmDelete(true)}>Delete</button>}
            <button className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" disabled={!!errors.length} onClick={save}>Save</button>
          </>
        )}
      >
        <div className="form-grid">
          <Field label="Label" className="full"><input autoFocus value={label} onChange={(ev) => setLabel(ev.target.value)} placeholder="e.g. SOP, VS2, DOC" /></Field>
          <Field label="Type" hint={typeMeta(types, type).label}>
            <select value={type} onChange={(ev) => setType(ev.target.value)}>{MILESTONE_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          </Field>
          <Field label="Work class" hint={workClass ? categoryLabel(workClass) : 'TBC — no workload estimate yet'}>
            <select value={workClass} onChange={(ev) => setWorkClass(ev.target.value)}>
              <option value="">TBC</option>
              {WORK_CLASSES.map((w) => <option key={w} value={w}>{categoryLabel(w)}</option>)}
            </select>
          </Field>
          <Field label="Start week (1–52)" hint={weekRangeText(s)}><input type="number" min="1" max="52" value={start} onChange={(ev) => setStart(ev.target.value)} /></Field>
          <Field label="End week (1–52)" hint={weekRangeText(e)}><input type="number" min="1" max="52" value={end} onChange={(ev) => setEnd(ev.target.value)} /></Field>
          <div className="full family-impact">
            <div className="family-impact-head">
              <strong>Family Impact</strong>
              <span className="badge">Total impacted families: {totalFamilies}</span>
            </div>
            <p className="muted">Number of SMALLS, UMS and MEGA families impacted by this milestone. Whole numbers ≥ 0; the workload is estimated from these counts.</p>
            <div className="family-impact-grid">
              {FAMILY_FIELDS.map(([key, name]) => (
                <Field key={key} label={name}>
                  <input type="text" inputMode="numeric" aria-label={`Number of ${name} families`} value={family[key]} onChange={setCount(key)} placeholder="0" />
                </Field>
              ))}
              <Field label="Total"><input type="text" readOnly value={totalFamilies} aria-label="Total impacted families" /></Field>
            </div>
          </div>
          <div className="full row">
            <label className="row"><input type="checkbox" checked={override} onChange={(ev) => setOverride(ev.target.checked)} /> Colour override</label>
            {override && <input type="color" value={color} onChange={(ev) => setColor(ev.target.value)} />}
            <span className="badge" style={{ background: preview.bg, color: preview.fg }}>{label || 'Preview'}</span>
          </div>
          <Field label="Notes" className="full"><textarea value={notes} onChange={(ev) => setNotes(ev.target.value)} /></Field>
        </div>
        {errors.map((x) => <Banner key={x} type="err">{x}</Banner>)}
        {warnings.map((x) => <Banner key={x} type="warn">{x}</Banner>)}
        {!workClass && <Banner type="warn">Work class is TBC: no workload is estimated and no matrix tasks are generated until a Category is selected.</Banner>}
        {workClass && previewTasks.length > 0 && (
          <Banner type="info">
            {categoryLabel(workClass)}: saving generates/updates {previewTasks.length} matrix task(s) totalling {previewHours} h
            {' '}({FAMILY_SIZES.map((f, i) => `${f} ${familyCounts[FAMILY_FIELDS[i][0]]}`).join(', ')}). Manual estimate, assignment and progress changes on those tasks are preserved.
          </Banner>
        )}
        {workClass && totalFamilies === 0 && <Banner type="info">No families are impacted, so the estimated workload is 0 h.</Banner>}
        {milestone && taskCount > 0 && <Banner type="info">{taskCount} task(s) use this milestone. Changing the weeks moves tasks that follow the milestone window and flags other dated tasks for review.</Banner>}
      </Modal>
      {confirmDelete && (
        <DeleteImpactDialog
          title="Delete milestone"
          summary={`Delete “${milestone.label}” from ${line.project}?`}
          taskCount={taskCount}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={(mode) => {
            dispatch(A.msDelete(milestone.id, mode));
            notify('Milestone deleted (Undo available)', 'ok');
            onDeleted?.();
            onClose();
          }}
        />
      )}
    </>
  );
}
