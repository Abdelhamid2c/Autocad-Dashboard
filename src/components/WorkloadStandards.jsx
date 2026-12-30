import { Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Banner, Confirm } from './ui.jsx';
import { A } from '../state/actions.js';
import { useStore } from '../state/store.jsx';
import { downloadFile } from '../utils/csv.js';
import { WORK_CLASSES } from '../utils/milestoneStyle.js';
import { buildXlsx, downloadBytes, readXlsxRows } from '../utils/xlsx.js';
import { DEFAULT_WORKLOAD_MATRIX, FAMILY_SIZES, matrixFromRows, matrixToRows, matrixTotals, validateMatrix } from '../utils/workloadMatrix.js';

const NUMBER = /^\d+(\.\d+)?$/;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Converts persisted matrix tasks to editable strings; a null rate (dash) becomes "applies: false". */
const toDraft = (tasks) => tasks.map((t) => ({
  no: t.no,
  name: t.name,
  rates: Object.fromEntries(WORK_CLASSES.map((wc) => {
    const r = t.rates?.[wc];
    return [wc, r ? { applies: true, values: r.map(String) } : { applies: false, values: ['', '', ''] }];
  })),
}));

const fromDraft = (draft) => ({
  tasks: draft.map((t) => ({
    no: t.no,
    name: t.name,
    rates: Object.fromEntries(WORK_CLASSES.map((wc) => {
      const c = t.rates[wc];
      return [wc, c.applies ? c.values.map(Number) : null];
    })),
  })),
});

/** Cell-level problems in the draft; the same rules as validateMatrix, applied to the typed text. */
function draftErrors(draft) {
  const errors = [];
  draft.forEach((t) => {
    if (!t.name.trim()) errors.push(`Task ${t.no}: name is required.`);
    if (!WORK_CLASSES.some((wc) => t.rates[wc].applies)) errors.push(`Task ${t.no}: tick "Applies" for at least one Category, or remove the task.`);
    WORK_CLASSES.forEach((wc, ci) => {
      const c = t.rates[wc];
      if (!c.applies) return;
      c.values.forEach((v, i) => {
        if (!NUMBER.test(v.trim())) errors.push(`Task ${t.no} · Category ${ci + 1} · ${FAMILY_SIZES[i]}: enter a number ≥ 0.`);
      });
    });
  });
  return errors;
}

export default function WorkloadStandards() {
  const { data, dispatch, notify } = useStore();
  const saved = data.settings?.workloadMatrix ?? DEFAULT_WORKLOAD_MATRIX;
  const [draft, setDraft] = useState(() => toDraft(saved.tasks));
  const [confirm, setConfirm] = useState(null);
  const [importErr, setImportErr] = useState('');

  const errors = [...draftErrors(draft)];
  const matrix = errors.length ? null : fromDraft(draft);
  const structural = matrix ? validateMatrix(matrix) : [];
  const allErrors = [...errors, ...structural];
  const totals = matrix && !allErrors.length ? matrixTotals(matrix) : null;
  const dirty = JSON.stringify(fromDraft(draft)) !== JSON.stringify(saved);

  const setField = (ti, wc, idx, value) => setDraft((d) => d.map((t, i) => {
    if (i !== ti) return t;
    const c = t.rates[wc];
    return { ...t, rates: { ...t.rates, [wc]: { ...c, values: c.values.map((v, j) => (j === idx ? value : v)) } } };
  }));
  const setApplies = (ti, wc, applies) => setDraft((d) => d.map((t, i) => (i === ti ? { ...t, rates: { ...t.rates, [wc]: { ...t.rates[wc], applies } } } : t)));

  const setName = (ti, name) => setDraft((d) => d.map((t, i) => (i === ti ? { ...t, name } : t)));
  const addTask = () => setDraft((d) => [...d, {
    no: Math.max(0, ...d.map((t) => t.no)) + 1,
    name: '',
    rates: Object.fromEntries(WORK_CLASSES.map((wc) => [wc, { applies: false, values: ['', '', ''] }])),
  }]);
  const removeTask = (ti) => setDraft((d) => d.filter((_, i) => i !== ti));

  const save = () => {
    if (allErrors.length) return;
    dispatch(A.settingsUpdate({ workloadMatrix: fromDraft(draft) }));
    notify('Workload standards saved · milestone estimates recalculated', 'ok');
  };
  const restore = () => {
    setDraft(toDraft(DEFAULT_WORKLOAD_MATRIX.tasks));
    setConfirm(null);
    notify('Reference values restored in the editor — click Save to apply', 'ok');
  };
  const exportMatrix = () => downloadFile('cad-workload-standards.json', JSON.stringify({ workloadMatrix: fromDraft(draft) }, null, 2), 'application/json');
  const exportExcel = () => {
    const rows = matrixToRows(fromDraft(draft));
    downloadBytes('cad-workload-standards.xlsx', buildXlsx(rows, { sheetName: 'Workload Standards', widths: [6, 70] }), XLSX_MIME);
  };
  const loadCandidate = (candidate) => {
    const problems = validateMatrix(candidate);
    if (problems.length) throw new Error(problems.join(' '));
    setDraft(toDraft(candidate.tasks));
    setImportErr('');
    notify('Matrix loaded into the editor — click Save to apply', 'ok');
  };
  const importMatrix = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      loadCandidate(json.workloadMatrix ?? json);
    } catch (err) {
      setImportErr(`Import rejected: ${err.message}`);
    }
  };
  const importExcel = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const rows = await readXlsxRows(await file.arrayBuffer());
      const { matrix: parsed, errors: problems } = matrixFromRows(rows);
      if (!parsed) throw new Error(problems.join(' '));
      loadCandidate(parsed);
    } catch (err) {
      setImportErr(`Excel import rejected: ${err.message}`);
    }
  };

  return (
    <div className="card mt">
      <div className="card-head">
        <div>
          <h2>Workload Standards Configuration</h2>
          <div className="muted small">Standard hours per family for each Category (1–5) and task (1–10). Estimated hours = Σ family count × standard hours. Untick “Applies” for a task that does not apply to a Category (shown as a dash).</div>
        </div>
        <div className="row">
          <button className="btn sm" onClick={exportMatrix}><Download size={13} /> Export JSON</button>
          <label className="btn sm"><Upload size={13} /> Import JSON<input type="file" accept="application/json,.json" hidden onChange={importMatrix} /></label>
          <button className="btn sm" disabled={allErrors.length > 0} onClick={exportExcel}><Download size={13} /> Export Excel</button>
          <label className="btn sm"><Upload size={13} /> Import Excel<input type="file" accept=".xlsx" hidden onChange={importExcel} /></label>
          <button className="btn sm" onClick={() => setConfirm('restore')}><RotateCcw size={13} /> Restore defaults</button>
        </div>
      </div>
      {importErr && <Banner type="err">{importErr}</Banner>}

      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th rowSpan={2}>Task</th>
              {WORK_CLASSES.map((wc, ci) => (
                <th key={wc} colSpan={4} style={{ textAlign: 'center' }} title={wc}>Category {ci + 1} · {wc}</th>
              ))}
              <th rowSpan={2} />
            </tr>
            <tr>
              {WORK_CLASSES.map((wc) => (
                <Fragment key={wc}>
                  <th className="num">Applies</th>
                  {FAMILY_SIZES.map((f) => <th key={`${wc}-${f}`} className="num">{f}</th>)}
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {draft.map((t, ti) => (
              <tr key={t.no}>
                <td style={{ minWidth: 240, whiteSpace: 'normal' }}>
                  <b>T{t.no}</b>{' '}
                  <input type="text" aria-label={`Task ${t.no} name`} placeholder="New task name" value={t.name} onChange={(e) => setName(ti, e.target.value)} style={{ width: '70%' }} />
                </td>
                {WORK_CLASSES.map((wc) => {
                  const c = t.rates[wc];
                  return (
                    <Fragment key={wc}>
                      <td className="num"><input type="checkbox" aria-label={`Task ${t.no} applies to ${wc}`} checked={c.applies} onChange={(e) => setApplies(ti, wc, e.target.checked)} /></td>
                      {FAMILY_SIZES.map((f, i) => (
                        <td key={`${wc}-${f}`} className="num">
                          {c.applies
                            ? <input type="text" inputMode="decimal" aria-label={`Task ${t.no} ${wc} ${f} hours`} value={c.values[i]} onChange={(e) => setField(ti, wc, i, e.target.value)} style={{ width: 62, textAlign: 'right' }} />
                            : <span className="muted">–</span>}
                        </td>
                      ))}
                    </Fragment>
                  );
                })}
                <td>
                  <button className="btn sm" aria-label={`Remove task ${t.no}`} title="Remove task from the matrix" onClick={() => removeTask(ti)}><Trash2 size={13} /></button>
                </td>
              </tr>
            ))}
            <tr>
              <td><b>TOTAL (h per family)</b></td>
              {WORK_CLASSES.map((wc) => (
                <Fragment key={wc}>
                  <td />
                  {FAMILY_SIZES.map((f, i) => <td key={`${wc}-${f}`} className="num"><b>{totals ? totals[wc][i] : '—'}</b></td>)}
                </Fragment>
              ))}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="row mt">
        <button className="btn sm" onClick={addTask}><Plus size={13} /> Add task</button>
        <span className="muted small">New tasks apply to the Categories you tick. Hours are per family and are saved with the matrix.</span>
      </div>

      {allErrors.map((x) => <Banner key={x} type="err">{x}</Banner>)}
      <div className="row mt">
        <button className="btn primary" disabled={allErrors.length > 0 || !dirty} onClick={save}>Save standards</button>
        <button className="btn" disabled={!dirty} onClick={() => setDraft(toDraft(saved.tasks))}>Discard changes</button>
        <span className="muted small">{dirty ? 'Unsaved changes.' : 'Saved values are in use.'} Saving recalculates the estimates of unstarted matrix tasks; assigned, started or manually changed tasks are kept.</span>
      </div>

      {confirm === 'restore' && <Confirm title="Restore reference values" danger confirmLabel="Load reference values" message="Replaces the values in the editor with the reference matrix. Nothing changes until you click Save standards." onCancel={() => setConfirm(null)} onConfirm={restore} />}
    </div>
  );
}
