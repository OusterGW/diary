// --- Калькулятор оценок (полностью локально) ---
const GRADE_CALC_STORAGE_KEY = 'diary_grade_calc_v1';
const ALL_SUBJECTS_MODE = 'Все предметы';
const QUICK_CALC_MODE = 'Быстрый расчёт';

const DEFAULT_GRADE_CALC_STATE = {
  activeSubject: QUICK_CALC_MODE,
  batchCount: 1,
  threshold: 4.6,
  bySubject: {
    [QUICK_CALC_MODE]: []
  }
};

let gradeCalcState = loadGradeCalcState();
let expandedAllSubjects = new Set();
let lastAddedChipIds = new Set();
let lastCalcSectionSwap = false;

function isCalcSubjectExcluded(subj) {
  if (!subj || subj === ALL_SUBJECTS_MODE || subj === QUICK_CALC_MODE) return true;
  if (typeof isExcludedFromSearch === 'function' && isExcludedFromSearch(subj)) return true;
  const s = String(subj).trim().toLowerCase().replace(/ё/g, 'е');
  return s.includes('разговор о важном') || s.includes('разговоры о важном') || s.includes('мои горизонты');
}

function structuredCloneSafe(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function loadGradeCalcState() {
  try {
    const raw = localStorage.getItem(GRADE_CALC_STORAGE_KEY);
    if (!raw) return structuredCloneSafe(DEFAULT_GRADE_CALC_STATE);
    const parsed = JSON.parse(raw);
    const rawBySubject = (parsed && typeof parsed.bySubject === 'object' && parsed.bySubject)
      ? parsed.bySubject
      : {};
    const bySubject = {};
    for (const [k, v] of Object.entries(rawBySubject)) {
      if (!Array.isArray(v)) continue;
      if (k === 'Общий') {
        bySubject[QUICK_CALC_MODE] = [...(bySubject[QUICK_CALC_MODE] || []), ...v];
      } else if (k === QUICK_CALC_MODE || !isCalcSubjectExcluded(k)) {
        bySubject[k] = v;
      }
    }
    if (!Array.isArray(bySubject[QUICK_CALC_MODE])) bySubject[QUICK_CALC_MODE] = [];

    let activeSubject = typeof parsed.activeSubject === 'string' && parsed.activeSubject.trim()
      ? parsed.activeSubject.trim()
      : QUICK_CALC_MODE;
    if (activeSubject === 'Общий') activeSubject = QUICK_CALC_MODE;
    if (activeSubject !== ALL_SUBJECTS_MODE && activeSubject !== QUICK_CALC_MODE && isCalcSubjectExcluded(activeSubject)) {
      activeSubject = QUICK_CALC_MODE;
    }
    if (activeSubject !== ALL_SUBJECTS_MODE && !Array.isArray(bySubject[activeSubject])) {
      bySubject[activeSubject] = [];
    }

    const batchCandidate = Number(parsed.batchCount);
    const batchCount = [1, 2, 3, 4, 5].includes(batchCandidate) ? batchCandidate : 1;
    const threshold = [4.5, 4.6, 4.65, 4.7].includes(Number(parsed.threshold))
      ? Number(parsed.threshold)
      : 4.6;
    return { activeSubject, batchCount, threshold, bySubject };
  } catch (e) {
    return structuredCloneSafe(DEFAULT_GRADE_CALC_STATE);
  }
}

function saveGradeCalcState() {
  try {
    localStorage.setItem(GRADE_CALC_STORAGE_KEY, JSON.stringify(gradeCalcState));
  } catch (e) { }
}

function getGradeCalculatorSubjectNames() {
  const seen = new Set();
  const list = [];
  const lessons = typeof lessonsCache !== 'undefined' && Array.isArray(lessonsCache) ? lessonsCache : [];
  for (const l of lessons) {
    const subj = (l?.subject || '').trim();
    if (!subj) continue;
    if (typeof isWindowLesson === 'function' && isWindowLesson(l)) continue;
    if (isCalcSubjectExcluded(subj)) continue;
    if (!seen.has(subj)) {
      seen.add(subj);
      list.push(subj);
    }
  }
  for (const k of Object.keys(gradeCalcState.bySubject || {})) {
    if (!k || isCalcSubjectExcluded(k)) continue;
    if (!seen.has(k)) {
      seen.add(k);
      list.push(k);
    }
  }
  return list;
}

function getAllSubjectsGradeEntries() {
  const names = getGradeCalculatorSubjectNames();
  const out = [];
  for (const subj of names) {
    const arr = gradeCalcState.bySubject[subj] || [];
    arr.forEach((item, idx) => {
      out.push({ ...item, subject: subj, indexInSubject: idx });
    });
  }
  return out;
}

function getGradeCalculatorSubjects() {
  return [ALL_SUBJECTS_MODE, QUICK_CALC_MODE, ...getGradeCalculatorSubjectNames()];
}

function calculateWeightedStats(entries, threshold = 4.6) {
  const list = Array.isArray(entries) ? entries : [];
  let weightedSum = 0;
  let totalWeight = 0;
  for (const item of list) {
    const val = Number(item?.grade);
    const w = Math.max(1, Number(item?.weight) || 1);
    if (val >= 2 && val <= 5) {
      weightedSum += val * w;
      totalWeight += w;
    }
  }
  const avg = totalWeight > 0 ? (weightedSum / totalWeight) : 0;
  const stepFrac = Number((threshold - 4).toFixed(2));

  function neededCount(targetMark, addGrade) {
    if (totalWeight === 0) return null;
    const goalThreshold = (targetMark - 1) + stepFrac;
    if (avg + 1e-9 >= goalThreshold) return 0;
    if (addGrade <= goalThreshold) return null;
    const raw = (goalThreshold * totalWeight - weightedSum) / (addGrade - goalThreshold);
    return Math.max(1, Math.ceil(raw - 1e-9));
  }

  let rounded = '—';
  if (totalWeight > 0) {
    if (avg + 1e-9 >= 4 + stepFrac) rounded = 5;
    else if (avg + 1e-9 >= 3 + stepFrac) rounded = 4;
    else if (avg + 1e-9 >= 2 + stepFrac) rounded = 3;
    else rounded = 2;
  }

  return {
    count: list.length,
    totalWeight,
    weightedSum,
    avg,
    rounded,
    neededFor5: neededCount(5, 5),
    neededFor4With5: neededCount(4, 5),
    neededFor4With4: neededCount(4, 4),
    neededFor3With4: neededCount(3, 4)
  };
}

function setGradeSubject(subj) {
  const name = (subj || '').trim() || QUICK_CALC_MODE;
  if (gradeCalcState.activeSubject !== name) {
    lastCalcSectionSwap = true;
  }
  gradeCalcState.activeSubject = name;
  if (name !== ALL_SUBJECTS_MODE && !Array.isArray(gradeCalcState.bySubject[name])) {
    gradeCalcState.bySubject[name] = [];
  }
  saveGradeCalcState();
  renderGradesPage();
}

function setGradeBatchCount(count) {
  const c = Math.min(5, Math.max(1, Number(count) || 1));
  gradeCalcState.batchCount = c;
  saveGradeCalcState();
  renderGradesPage();
}

function setGradeThreshold(val) {
  const t = Number(val);
  if ([4.5, 4.6, 4.65, 4.7].includes(t)) {
    gradeCalcState.threshold = t;
    saveGradeCalcState();
    renderGradesPage();
  }
}

function addGradeMark(mark) {
  const g = Number(mark);
  if (![2, 3, 4, 5].includes(g)) return;
  const subj = gradeCalcState.activeSubject === ALL_SUBJECTS_MODE
    ? QUICK_CALC_MODE
    : (gradeCalcState.activeSubject || QUICK_CALC_MODE);
  if (!Array.isArray(gradeCalcState.bySubject[subj])) gradeCalcState.bySubject[subj] = [];
  const qty = Math.min(5, Math.max(1, Number(gradeCalcState.batchCount) || 1));
  const baseId = Date.now() * 100 + Math.floor(Math.random() * 100);
  lastAddedChipIds = new Set();
  for (let i = 0; i < qty; i++) {
    const id = baseId + i;
    lastAddedChipIds.add(id);
    gradeCalcState.bySubject[subj].push({ id, grade: g, weight: 1 });
  }
  saveGradeCalcState();
  renderGradesPage();
}

function removeGradeMarkAt(idx, subjOverride = null) {
  const subj = subjOverride || gradeCalcState.activeSubject || QUICK_CALC_MODE;
  const list = gradeCalcState.bySubject[subj];
  if (!Array.isArray(list) || idx < 0 || idx >= list.length) return;
  list.splice(idx, 1);
  saveGradeCalcState();
  renderGradesPage();
}

function clearSubjectGrades() {
  const subj = gradeCalcState.activeSubject || QUICK_CALC_MODE;
  if (subj === ALL_SUBJECTS_MODE) {
    for (const s of getGradeCalculatorSubjectNames()) {
      gradeCalcState.bySubject[s] = [];
    }
    expandedAllSubjects.clear();
  } else {
    gradeCalcState.bySubject[subj] = [];
  }
  saveGradeCalcState();
  renderGradesPage();
}

function toggleAllSubjectExpand(subj, btnEl = null) {
  if (!subj) return;
  if (expandedAllSubjects.has(subj)) expandedAllSubjects.delete(subj);
  else expandedAllSubjects.add(subj);
  const itemEl = btnEl?.closest?.('.calc-all-item');
  if (itemEl) {
    itemEl.classList.toggle('open', expandedAllSubjects.has(subj));
    return;
  }
  renderGradesPage();
}

function gradeBadgeTone(val) {
  if (val >= 4.5) return 'green';
  if (val >= 3.5) return 'blue';
  if (val >= 2.5) return 'orange';
  return 'red';
}

function pluralMarks(n, wordForms) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ${wordForms[0]}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${wordForms[1]}`;
  return `${n} ${wordForms[2]}`;
}

function renderGradesPage() {
  const box = document.getElementById('gradesContent');
  if (!box) return;
  const subjects = getGradeCalculatorSubjects();
  const activeSubj = gradeCalcState.activeSubject || QUICK_CALC_MODE;
  const isAllMode = activeSubj === ALL_SUBJECTS_MODE;
  const allSubjectEntries = getAllSubjectsGradeEntries();
  const entries = isAllMode
    ? allSubjectEntries
    : (gradeCalcState.bySubject[activeSubj] || []);
  const stats = calculateWeightedStats(entries, gradeCalcState.threshold);
  const avgStr = stats.totalWeight > 0 ? stats.avg.toFixed(2) : '0.00';
  const tone = stats.totalWeight > 0 ? gradeBadgeTone(stats.avg) : 'neutral';
  const swapCls = lastCalcSectionSwap ? 'calc-panel-enter' : '';
  lastCalcSectionSwap = false;

  const forecastRows = [];
  if (stats.totalWeight > 0) {
    if (stats.rounded === 5) {
      forecastRows.push({ target: '5', text: 'Пятёрка уже выходит', ok: true });
    } else if (stats.neededFor5 !== null) {
      forecastRows.push({ target: '5', text: `Нужно ещё ${pluralMarks(stats.neededFor5, ['пятёрку', 'пятёрки', 'пятёрок'])}` });
    }
    if (stats.rounded >= 4) {
      forecastRows.push({ target: '4', text: 'Четвёрка уже обеспечена', ok: true });
    } else if (stats.neededFor4With4 !== null || stats.neededFor4With5 !== null) {
      const parts = [];
      if (stats.neededFor4With5 !== null) parts.push(pluralMarks(stats.neededFor4With5, ['пятёрку', 'пятёрки', 'пятёрок']));
      if (stats.neededFor4With4 !== null) parts.push(pluralMarks(stats.neededFor4With4, ['четвёрку', 'четвёрки', 'четвёрок']));
      forecastRows.push({ target: '4', text: `Нужно ещё ${parts.join(' или ')}` });
    }
    if (stats.rounded <= 2 && stats.neededFor3With4 !== null) {
      forecastRows.push({ target: '3', text: `До тройки нужно ${pluralMarks(stats.neededFor3With4, ['четвёрку', 'четвёрки', 'четвёрок'])}` });
    }
  }

  const perSubjectSummary = isAllMode
    ? getGradeCalculatorSubjectNames()
        .map(subj => {
          const list = gradeCalcState.bySubject[subj] || [];
          if (!list.length) return null;
          const st = calculateWeightedStats(list, gradeCalcState.threshold);
          return {
            subj,
            list,
            count: list.length,
            avg: st.avg,
            tone: gradeBadgeTone(st.avg),
            expanded: expandedAllSubjects.has(subj)
          };
        })
        .filter(Boolean)
    : [];

  box.innerHTML = `
    <div class="req-chips calc-subject-strip">
      ${subjects.map(subj => {
        const count = subj === ALL_SUBJECTS_MODE
          ? allSubjectEntries.length
          : (gradeCalcState.bySubject[subj] || []).length;
        return `
          <button type="button" class="req-chip ${subj === activeSubj ? 'active' : ''}"
                  data-grade-subj="${esc(subj)}" onclick="setGradeSubject(this.dataset.gradeSubj)">
            ${esc(subj)}${count ? ` · ${count}` : ''}
          </button>
        `;
      }).join('')}
    </div>

    <div class="calc-summary-card ${swapCls}">
      <div class="calc-summary-top">
        <div>
          <div class="calc-summary-label">${isAllMode ? 'Общий средний балл · Все предметы' : `Средний балл · ${esc(activeSubj)}`}</div>
          <div class="calc-summary-value ${tone}">${avgStr}</div>
        </div>
        <div class="calc-round-box">
          <span class="calc-round-kicker">Итог</span>
          <span class="calc-round-mark ${tone}">${stats.rounded}</span>
        </div>
      </div>

      <div class="calc-threshold-row">
        <span>Порог пятёрки:</span>
        <div class="calc-threshold-pills">
          ${[4.5, 4.6, 4.65, 4.7].map(t => `
            <button type="button" class="calc-mini-pill ${gradeCalcState.threshold === t ? 'active' : ''}"
                    onclick="setGradeThreshold(${t})">${t.toFixed(2)}</button>
          `).join('')}
        </div>
      </div>

      ${forecastRows.length ? `
        <div class="calc-forecast-list">
          ${forecastRows.map(r => `
            <div class="calc-forecast-item ${r.ok ? 'is-ok' : ''}">
              <span class="calc-forecast-badge">${r.target}</span>
              <span>${esc(r.text)}</span>
            </div>
          `).join('')}
        </div>
      ` : `<div class="calc-empty-hint">${isAllMode ? 'Добавьте оценки в любом предмете выше — они появятся здесь' : 'Нажмите на оценки ниже, чтобы посчитать балл'}</div>`}
    </div>

    ${isAllMode ? `
      <div class="calc-pad-card ${swapCls}">
        <div class="calc-marks-list-head" style="margin-top:0;">
          <span>Сводка по предметам (${perSubjectSummary.length})</span>
          ${entries.length ? `<button type="button" class="calc-clear-link" onclick="clearSubjectGrades()">Очистить всё</button>` : ''}
        </div>
        ${perSubjectSummary.length ? `
          <div class="calc-all-list">
            ${perSubjectSummary.map(row => `
              <div class="calc-all-item ${row.expanded ? 'open' : ''}">
                <button type="button" class="calc-all-row" data-grade-subj="${esc(row.subj)}"
                        onclick="toggleAllSubjectExpand(this.dataset.gradeSubj, this)">
                  <span class="calc-all-subj">${esc(row.subj)}</span>
                  <span class="calc-all-meta">${pluralMarks(row.count, ['оценка', 'оценки', 'оценок'])}</span>
                  <span class="calc-all-avg ${row.tone}">${row.avg.toFixed(2)}</span>
                  <span class="calc-all-chevron" aria-hidden="true">⌄</span>
                </button>
                <div class="calc-accordion-body">
                  <div class="calc-accordion-inner">
                    <div class="calc-chips-wrap">
                      ${row.list.map((item, i) => `
                        <button type="button" class="calc-grade-chip m${item.grade}"
                                data-grade-subj="${esc(row.subj)}"
                                onclick="removeGradeMarkAt(${i}, this.dataset.gradeSubj)"
                                title="Нажмите, чтобы удалить оценку">
                          <span>${item.grade}</span>${item.weight > 1 ? `<sub>×${item.weight}</sub>` : ''}
                        </button>
                      `).join('')}
                    </div>
                    <button type="button" class="calc-all-open-subj" data-grade-subj="${esc(row.subj)}"
                            onclick="setGradeSubject(this.dataset.gradeSubj)">
                      Добавить оценки в «${esc(row.subj)}» →
                    </button>
                  </div>
                </div>
              </div>
            `).join('')}
          </div>
        ` : '<span class="calc-no-marks">Откройте любой предмет выше и добавьте оценки — они автоматически соберутся здесь</span>'}
      </div>
    ` : `
      <div class="calc-pad-card ${swapCls}">
        <div class="calc-pad-head">
          <span>Сколько добавить</span>
          <div class="calc-weight-row">
            ${[1, 2, 3, 4, 5].map(c => `
              <button type="button" class="calc-weight-btn ${gradeCalcState.batchCount === c ? 'active' : ''}"
                      onclick="setGradeBatchCount(${c})">${c} шт</button>
            `).join('')}
          </div>
        </div>

        <div class="calc-marks-grid">
          <button type="button" class="calc-mark-btn m5" onclick="addGradeMark(5)">5</button>
          <button type="button" class="calc-mark-btn m4" onclick="addGradeMark(4)">4</button>
          <button type="button" class="calc-mark-btn m3" onclick="addGradeMark(3)">3</button>
          <button type="button" class="calc-mark-btn m2" onclick="addGradeMark(2)">2</button>
        </div>

        <div class="calc-marks-list-head">
          <span>Добавленные оценки (${entries.length})</span>
          ${entries.length ? `<button type="button" class="calc-clear-link" onclick="clearSubjectGrades()">Очистить</button>` : ''}
        </div>

        <div class="calc-chips-wrap">
          ${entries.length ? entries.map((item, i) => `
            <button type="button" class="calc-grade-chip m${item.grade} ${lastAddedChipIds.has(item.id) ? 'is-new' : ''}" onclick="removeGradeMarkAt(${i})" title="Нажмите, чтобы удалить">
              <span>${item.grade}</span>${item.weight > 1 ? `<sub>×${item.weight}</sub>` : ''}
            </button>
          `).join('') : '<span class="calc-no-marks">Пока нет оценок — нажмите на любую кнопку выше</span>'}
        </div>
      </div>
    `}
  `;
  lastAddedChipIds.clear();
}
