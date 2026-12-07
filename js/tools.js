// --- Калькулятор оценок (синхронизация с Supabase + локальный офлайн-кэш) ---
const GRADE_CALC_STORAGE_KEY = 'diary_grade_calc_v1';
const ALL_SUBJECTS_MODE = 'Все предметы';
const QUICK_CALC_MODE = 'Быстрый расчёт';
const GRADE_FIVE_THRESHOLD = 4.5;

const ALL_SORT_OPTIONS = [
  { id: 'default', label: 'По порядку' },
  { id: 'lowest', label: 'Сначала ниже балл' },
  { id: 'highest', label: 'Сначала выше балл' },
  { id: 'more_needed', label: 'Больше нужно до «5»' },
  { id: 'less_needed', label: 'Меньше нужно до «5»' },
  { id: 'more_count', label: 'Больше всего оценок' },
  { id: 'less_count', label: 'Меньше всего оценок' }
];

const DEFAULT_GRADE_CALC_STATE = {
  activeSubject: QUICK_CALC_MODE,
  batchCount: 1,
  threshold: GRADE_FIVE_THRESHOLD,
  allSort: 'default',
  updatedAt: 0,
  bySubject: {
    [QUICK_CALC_MODE]: []
  }
};

let gradeCalcState = loadGradeCalcState();
let expandedAllSubjects = new Set();
let lastAddedChipIds = new Set();
let lastCalcSectionSwap = false;
let calcSubjectMenuOpen = false;
let calcSortMenuOpen = false;
let gradesServerLoadedUserId = null;
let gradesSchemaMissing = false;
let gradesSyncStatus = 'idle'; // idle | loading | saving | synced | offline | no_table | error
let gradesSyncTimer = null;
let prevRenderedAvgStr = '';

function renderOdometerValueHtml(avgStr, prevStr) {
  const str = String(avgStr || '0.00');
  const prev = String(prevStr || '');
  const canAnim = prev.length > 0 && (typeof document === 'undefined' || document.documentElement?.getAttribute('data-anim-master') !== 'off');
  const digits = '0123456789'.split('').map(d => `<span>${d}</span>`).join('');
  return Array.from(str).map((ch, idx) => {
    if (!/[0-9]/.test(ch)) {
      return `<span class="calc-odometer-sep">${esc(ch)}</span>`;
    }
    const prevIdx = idx - (str.length - prev.length);
    const prevCh = canAnim && prevIdx >= 0 && /[0-9]/.test(prev[prevIdx]) ? prev[prevIdx] : ch;
    const startPct = Number(prevCh) * 10;
    return `<span class="calc-odometer-digit"><span class="calc-odometer-track" data-target="${ch}" style="transform:translate3d(0,-${startPct}%,0)">${digits}</span></span>`;
  }).join('');
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (calcSubjectMenuOpen && !t?.closest?.('#calcSubjectDropdown')) {
      calcSubjectMenuOpen = false;
      document.getElementById('calcSubjectDropdown')?.classList.remove('open');
    }
    if (calcSortMenuOpen && !t?.closest?.('#calcSortDropdown')) {
      calcSortMenuOpen = false;
      document.getElementById('calcSortDropdown')?.classList.remove('open');
    }
  });
}

function isCalcSubjectExcluded(subj) {
  if (!subj || subj === ALL_SUBJECTS_MODE || subj === QUICK_CALC_MODE) return true;
  if (typeof isExcludedFromSearch === 'function' && isExcludedFromSearch(subj)) return true;
  const s = String(subj).trim().toLowerCase().replace(/ё/g, 'е');
  return s.includes('разговор о важном') || s.includes('разговоры о важном') || s.includes('мои горизонты');
}

function structuredCloneSafe(obj) {
  if (typeof structuredClone === 'function') {
    try { return structuredClone(obj); } catch (e) {}
  }
  return JSON.parse(JSON.stringify(obj));
}

function getGradeStorageKey() {
  const uid = typeof currentUser !== 'undefined' && currentUser?.id ? String(currentUser.id) : '';
  return uid ? `${GRADE_CALC_STORAGE_KEY}_${uid}` : GRADE_CALC_STORAGE_KEY;
}

function normalizeGradeCalcPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return structuredCloneSafe(DEFAULT_GRADE_CALC_STATE);
  const rawBySubject = (parsed.bySubject && typeof parsed.bySubject === 'object') ? parsed.bySubject : {};
  const bySubject = {};
  for (const [k, v] of Object.entries(rawBySubject)) {
    if (!Array.isArray(v)) continue;
    const cleanItems = v
      .map(item => ({
        id: Number(item?.id) || (Date.now() + Math.floor(Math.random() * 10000)),
        grade: Number(item?.grade),
        weight: Math.max(1, Number(item?.weight) || 1)
      }))
      .filter(item => [2, 3, 4, 5].includes(item.grade));
    if (k === 'Общий') {
      bySubject[QUICK_CALC_MODE] = [...(bySubject[QUICK_CALC_MODE] || []), ...cleanItems];
    } else if (k === QUICK_CALC_MODE || !isCalcSubjectExcluded(k)) {
      bySubject[k] = cleanItems;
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

  const batchCount = 1;
  const allSort = ALL_SORT_OPTIONS.some(o => o.id === parsed.allSort) ? parsed.allSort : 'default';
  const updatedAt = Number(parsed.updatedAt) || 0;
  return { activeSubject, batchCount, threshold: GRADE_FIVE_THRESHOLD, allSort, updatedAt, bySubject };
}

function loadGradeCalcState() {
  try {
    const scopedKey = getGradeStorageKey();
    let raw = localStorage.getItem(scopedKey);
    if (!raw && scopedKey !== GRADE_CALC_STORAGE_KEY) {
      raw = localStorage.getItem(GRADE_CALC_STORAGE_KEY);
    }
    if (!raw) return structuredCloneSafe(DEFAULT_GRADE_CALC_STATE);
    return normalizeGradeCalcPayload(JSON.parse(raw));
  } catch (e) {
    return structuredCloneSafe(DEFAULT_GRADE_CALC_STATE);
  }
}

function countAllStoredMarks(stateObj) {
  const map = stateObj?.bySubject || {};
  let total = 0;
  for (const list of Object.values(map)) {
    if (Array.isArray(list)) total += list.length;
  }
  return total;
}

function saveGradeCalcStateLocal(touchTimestamp = true) {
  if (touchTimestamp) {
    gradeCalcState.updatedAt = Date.now();
  }
  try {
    const toSave = { ...gradeCalcState, batchCount: 1 };
    localStorage.setItem(getGradeStorageKey(), JSON.stringify(toSave));
  } catch (e) { }
}

function saveGradeCalcState() {
  saveGradeCalcStateLocal(true);
  scheduleGradesSync();
}

function isMissingGradesSchemaError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return code === 'PGRST205' || code === '42P01' || msg.includes('user_grades');
}

function scheduleGradesSync() {
  if (gradesSchemaMissing) {
    gradesSyncStatus = 'no_table';
    return;
  }
  if (typeof db === 'undefined' || !db || !currentUser?.id) return;
  if (typeof isOfflineSession !== 'undefined' && isOfflineSession) {
    gradesSyncStatus = 'offline';
    return;
  }
  clearTimeout(gradesSyncTimer);
  gradesSyncTimer = setTimeout(() => {
    syncGradesToServerNow();
  }, 1600);
}

async function syncGradesToServerNow() {
  clearTimeout(gradesSyncTimer);
  if (gradesSchemaMissing || typeof db === 'undefined' || !db || !currentUser?.id) return false;
  if (typeof isOfflineSession !== 'undefined' && isOfflineSession) {
    gradesSyncStatus = 'offline';
    return false;
  }
  try {
    const payload = {
      user_id: currentUser.id,
      data: { ...gradeCalcState, batchCount: 1 }
    };
    const { error } = await db.from('user_grades').upsert(payload, { onConflict: 'user_id' });
    if (error) {
      if (isMissingGradesSchemaError(error)) {
        gradesSchemaMissing = true;
        gradesSyncStatus = 'no_table';
      } else {
        gradesSyncStatus = 'error';
      }
      if (typeof currentPage !== 'undefined' && currentPage === 'grades') renderGradesPage();
      return false;
    }
    gradesSyncStatus = 'synced';
    if (typeof currentPage !== 'undefined' && currentPage === 'grades') {
      const badge = document.getElementById('calcSyncBadge');
      if (badge) updateCalcSyncBadgeEl(badge);
    }
    return true;
  } catch (e) {
    gradesSyncStatus = 'offline';
    return false;
  }
}

async function loadGradesFromServer(force = false) {
  if (!currentUser?.id) return;
  if (!force && gradesServerLoadedUserId === currentUser.id) return;

  gradeCalcState = loadGradeCalcState();

  if (gradesSchemaMissing) {
    gradesSyncStatus = 'no_table';
    return;
  }
  if (typeof db === 'undefined' || !db || (typeof isOfflineSession !== 'undefined' && isOfflineSession)) {
    gradesSyncStatus = 'offline';
    return;
  }

  gradesSyncStatus = 'loading';
  try {
    const { data, error } = await db
      .from('user_grades')
      .select('data, updated_at')
      .eq('user_id', currentUser.id)
      .maybeSingle();

    if (error) {
      if (isMissingGradesSchemaError(error)) {
        gradesSchemaMissing = true;
        gradesSyncStatus = 'no_table';
      } else {
        gradesSyncStatus = 'error';
      }
      if (typeof currentPage !== 'undefined' && currentPage === 'grades') renderGradesPage();
      return;
    }

    gradesServerLoadedUserId = currentUser.id;
    const serverUpdatedAt = data?.updated_at ? Date.parse(data.updated_at) || 0 : 0;
    const remoteState = data?.data ? normalizeGradeCalcPayload(data.data) : null;
    const remoteTs = Math.max(remoteState?.updatedAt || 0, serverUpdatedAt);
    const localTs = Number(gradeCalcState.updatedAt) || 0;
    const localCount = countAllStoredMarks(gradeCalcState);
    const remoteCount = countAllStoredMarks(remoteState);

    if (remoteState && (remoteTs >= localTs || localCount === 0)) {
      if (remoteCount > 0 || remoteTs > localTs) {
        gradeCalcState = remoteState;
        saveGradeCalcStateLocal(false);
      }
      gradesSyncStatus = 'synced';
    } else if (localCount > 0) {
      gradesSyncStatus = 'saving';
      await syncGradesToServerNow();
    } else {
      gradesSyncStatus = 'synced';
    }

    if (typeof currentPage !== 'undefined' && currentPage === 'grades') {
      renderGradesPage();
    }
  } catch (e) {
    gradesSyncStatus = 'offline';
  }
}

function resetGradesSessionState() {
  clearTimeout(gradesSyncTimer);
  gradesServerLoadedUserId = null;
  gradesSyncStatus = 'idle';
  gradeCalcState = structuredCloneSafe(DEFAULT_GRADE_CALC_STATE);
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
  return [QUICK_CALC_MODE, ALL_SUBJECTS_MODE, ...getGradeCalculatorSubjectNames()];
}

function calculateWeightedStats(entries, threshold = GRADE_FIVE_THRESHOLD) {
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
  const stepFrac = Number((Number(threshold) - 4).toFixed(2));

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

function toggleCalcSubjectMenu(forceState) {
  calcSortMenuOpen = false;
  calcSubjectMenuOpen = typeof forceState === 'boolean' ? forceState : !calcSubjectMenuOpen;
  document.getElementById('calcSortDropdown')?.classList.remove('open');
  document.getElementById('calcSubjectDropdown')?.classList.toggle('open', calcSubjectMenuOpen);
}

function toggleCalcSortMenu(forceState) {
  calcSubjectMenuOpen = false;
  calcSortMenuOpen = typeof forceState === 'boolean' ? forceState : !calcSortMenuOpen;
  document.getElementById('calcSubjectDropdown')?.classList.remove('open');
  document.getElementById('calcSortDropdown')?.classList.toggle('open', calcSortMenuOpen);
}

function setGradeSubject(subj) {
  const name = (subj || '').trim() || QUICK_CALC_MODE;
  calcSubjectMenuOpen = false;
  calcSortMenuOpen = false;
  if (gradeCalcState.activeSubject !== name) {
    lastCalcSectionSwap = true;
  }
  gradeCalcState.activeSubject = name;
  if (name !== ALL_SUBJECTS_MODE && !Array.isArray(gradeCalcState.bySubject[name])) {
    gradeCalcState.bySubject[name] = [];
  }
  saveGradeCalcStateLocal(false);
  renderGradesPage();
}

function setGradeBatchCount(count) {
  const c = Math.min(5, Math.max(1, Number(count) || 1));
  gradeCalcState.batchCount = c;
  renderGradesPage();
}

function resetGradeBatchCount() {
  if (gradeCalcState && gradeCalcState.batchCount !== 1) {
    gradeCalcState.batchCount = 1;
  }
}

function renderGradesPageWithCardAnim(prevCardH) {
  renderGradesPage();
  if (prevCardH > 0 && typeof document !== 'undefined' && typeof animateContainerHeight === 'function') {
    const card = document.querySelector('#gradesContent .calc-pad-card');
    if (card) animateContainerHeight(card, prevCardH, 320);
  }
}

function setGradeAllSort(sortId) {
  const next = ALL_SORT_OPTIONS.some(o => o.id === sortId) ? sortId : 'default';
  calcSortMenuOpen = false;
  gradeCalcState.allSort = next;
  saveGradeCalcStateLocal(false);
  renderGradesPage();
}

let lastGradeMarkTapAt = 0;
let lastGradeMarkTapVal = null;

function addGradeMark(mark, ev = null) {
  const g = Number(mark);
  if (![2, 3, 4, 5].includes(g)) return;
  if (ev) {
    const now = Date.now();
    if (now - lastGradeMarkTapAt < 120 && lastGradeMarkTapVal === g) return;
    lastGradeMarkTapAt = now;
    lastGradeMarkTapVal = g;
  }
  const prevCardH = typeof document !== 'undefined'
    ? (document.querySelector('#gradesContent .calc-pad-card')?.offsetHeight || 0)
    : 0;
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
  renderGradesPageWithCardAnim(prevCardH);
}

function removeGradeMarkAt(idx, subjOverride = null) {
  const prevCardH = typeof document !== 'undefined'
    ? (document.querySelector('#gradesContent .calc-pad-card')?.offsetHeight || 0)
    : 0;
  const subj = subjOverride || gradeCalcState.activeSubject || QUICK_CALC_MODE;
  const list = gradeCalcState.bySubject[subj];
  if (!Array.isArray(list) || idx < 0 || idx >= list.length) return;
  list.splice(idx, 1);
  saveGradeCalcState();
  renderGradesPageWithCardAnim(prevCardH);
}

function clearSubjectGrades() {
  const prevCardH = typeof document !== 'undefined'
    ? (document.querySelector('#gradesContent .calc-pad-card')?.offsetHeight || 0)
    : 0;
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
  renderGradesPageWithCardAnim(prevCardH);
}

async function requestClearSubjectGrades() {
  const subj = gradeCalcState.activeSubject || QUICK_CALC_MODE;
  const label = subj === ALL_SUBJECTS_MODE
    ? 'Удалить все оценки по всем предметам?'
    : `Удалить все оценки в разделе «${subj}»?`;
  if (typeof showIosConfirm === 'function') {
    const ok = await showIosConfirm(label, { title: 'Очистка оценок', danger: true });
    if (!ok) return;
  }
  clearSubjectGrades();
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

function gradeBadgeTone(val, threshold = GRADE_FIVE_THRESHOLD) {
  const stepFrac = Number((Number(threshold) - 4).toFixed(2));
  if (val + 1e-9 >= 4 + stepFrac) return 'green';
  if (val + 1e-9 >= 3 + stepFrac) return 'blue';
  if (val + 1e-9 >= 2 + stepFrac) return 'orange';
  return 'red';
}

function sortPerSubjectSummary(rows, sortMode) {
  const arr = [...rows];
  if (sortMode === 'lowest') {
    arr.sort((a, b) => a.avg - b.avg || a.subj.localeCompare(b.subj, 'ru'));
  } else if (sortMode === 'highest') {
    arr.sort((a, b) => b.avg - a.avg || a.subj.localeCompare(b.subj, 'ru'));
  } else if (sortMode === 'more_needed') {
    arr.sort((a, b) => {
      const na = a.neededFor5 ?? 0;
      const nb = b.neededFor5 ?? 0;
      return nb - na || a.avg - b.avg;
    });
  } else if (sortMode === 'less_needed') {
    arr.sort((a, b) => {
      const aDone = (a.neededFor5 ?? 0) === 0;
      const bDone = (b.neededFor5 ?? 0) === 0;
      if (aDone !== bDone) return aDone ? 1 : -1;
      const na = a.neededFor5 ?? 0;
      const nb = b.neededFor5 ?? 0;
      return na - nb || b.avg - a.avg;
    });
  } else if (sortMode === 'more_count') {
    arr.sort((a, b) => b.count - a.count || b.avg - a.avg);
  } else if (sortMode === 'less_count') {
    arr.sort((a, b) => a.count - b.count || a.avg - a.avg);
  }
  return arr;
}

function pluralMarks(n, wordForms) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ${wordForms[0]}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${wordForms[1]}`;
  return `${n} ${wordForms[2]}`;
}

function getCalcSyncLabel() {
  if (gradesSyncStatus === 'synced') return { cls: 'ok', text: 'Облако' };
  if (gradesSyncStatus === 'saving') return { cls: 'busy', text: 'Сохранение...' };
  if (gradesSyncStatus === 'loading') return { cls: 'busy', text: 'Синхронизация...' };
  if (gradesSyncStatus === 'no_table') return { cls: 'warn', text: 'Локально' };
  if (gradesSyncStatus === 'offline') return { cls: 'warn', text: 'Офлайн' };
  if (gradesSyncStatus === 'error') return { cls: 'warn', text: 'Локально' };
  return { cls: '', text: '' };
}

function updateCalcSyncBadgeEl(el) {
  const info = getCalcSyncLabel();
  el.className = `calc-sync-pill ${info.cls}`;
  el.textContent = info.text;
}

function renderGradesPage() {
  const box = document.getElementById('gradesContent');
  if (!box) return;
  const subjects = getGradeCalculatorSubjects();
  const activeSubj = gradeCalcState.activeSubject || QUICK_CALC_MODE;
  const isAllMode = activeSubj === ALL_SUBJECTS_MODE;
  const threshold = GRADE_FIVE_THRESHOLD;
  const allSubjectEntries = getAllSubjectsGradeEntries();
  const entries = isAllMode
    ? allSubjectEntries
    : (gradeCalcState.bySubject[activeSubj] || []);
  const stats = calculateWeightedStats(entries, threshold);
  const avgStr = stats.totalWeight > 0 ? stats.avg.toFixed(2) : '0.00';
  const tone = stats.totalWeight > 0 ? gradeBadgeTone(stats.avg, threshold) : 'neutral';
  const swapCls = lastCalcSectionSwap ? 'calc-panel-enter' : '';
  lastCalcSectionSwap = false;
  const syncInfo = getCalcSyncLabel();

  // Кнопка очистки в правом верхнем углу заголовка #pageGrades (далеко от оценок, всегда на месте)
  const headerClearBtn = document.getElementById('clearGradesHeaderBtn');
  if (headerClearBtn) {
    const empty = entries.length === 0;
    headerClearBtn.classList.toggle('is-hidden', empty);
    headerClearBtn.setAttribute?.('aria-hidden', empty ? 'true' : 'false');
    headerClearBtn.disabled = empty;
  }

  const activeCount = isAllMode
    ? allSubjectEntries.length
    : (gradeCalcState.bySubject[activeSubj] || []).length;

  const forecastRows = [];
  if (stats.totalWeight === 0) {
    forecastRows.push({ target: '5', text: 'До 5 осталось —', muted: true });
  } else if (stats.rounded === 5) {
    forecastRows.push({ target: '5', text: 'До 5 осталось 0', ok: true });
  } else if (stats.rounded === 4) {
    forecastRows.push(
      stats.neededFor5 !== null
        ? { target: '5', text: `До 5 осталось ${pluralMarks(stats.neededFor5, ['пятёрка', 'пятёрки', 'пятёрок'])}` }
        : { target: '5', text: 'До 5 осталось —', muted: true }
    );
  } else if (stats.rounded === 3) {
    const parts = [];
    if (stats.neededFor4With5 !== null) parts.push(pluralMarks(stats.neededFor4With5, ['пятёрка', 'пятёрки', 'пятёрок']));
    if (stats.neededFor4With4 !== null) parts.push(pluralMarks(stats.neededFor4With4, ['четвёрка', 'четвёрки', 'четвёрок']));
    forecastRows.push(
      parts.length
        ? { target: '4', text: `До 4 осталось ${parts.join(' или ')}` }
        : { target: '4', text: 'До 4 осталось —', muted: true }
    );
  } else {
    forecastRows.push(
      stats.neededFor3With4 !== null
        ? { target: '3', text: `До 3 осталось ${pluralMarks(stats.neededFor3With4, ['четвёрка', 'четвёрки', 'четвёрок'])}` }
        : { target: '3', text: 'До 3 осталось —', muted: true }
    );
  }

  const rawPerSubjectSummary = isAllMode
    ? getGradeCalculatorSubjectNames()
        .map(subj => {
          const list = gradeCalcState.bySubject[subj] || [];
          if (!list.length) return null;
          const st = calculateWeightedStats(list, threshold);
          return {
            subj,
            list,
            count: list.length,
            avg: st.avg,
            rounded: st.rounded,
            neededFor5: st.neededFor5 ?? 0,
            tone: gradeBadgeTone(st.avg, threshold),
            expanded: expandedAllSubjects.has(subj)
          };
        })
        .filter(Boolean)
    : [];
  const sortMode = gradeCalcState.allSort || 'default';
  const perSubjectSummary = sortPerSubjectSummary(rawPerSubjectSummary, sortMode);
  const activeSortLabel = ALL_SORT_OPTIONS.find(o => o.id === sortMode)?.label || 'По порядку';

  box.innerHTML = `
    <div id="calcSubjectDropdown" class="calc-dropdown ${calcSubjectMenuOpen ? 'open' : ''}">
      <button type="button" id="calcSubjectBtn" class="calc-dropdown-btn" onclick="toggleCalcSubjectMenu()" aria-expanded="${calcSubjectMenuOpen ? 'true' : 'false'}">
        <span class="calc-dropdown-kicker">Предмет</span>
        <span class="calc-dropdown-val">
          <span>${esc(activeSubj)}${activeCount ? ` · ${activeCount}` : ''}</span>
          <span class="calc-dropdown-chev" aria-hidden="true">⌄</span>
        </span>
      </button>
      <div class="calc-dropdown-menu" role="listbox" aria-label="Выбор предмета">
        ${subjects.map((subj, idx) => {
          const count = subj === ALL_SUBJECTS_MODE
            ? allSubjectEntries.length
            : (gradeCalcState.bySubject[subj] || []).length;
          const isActive = subj === activeSubj;
          return `
            ${idx === 2 ? '<div class="calc-dropdown-divider"></div>' : ''}
            <button type="button" class="calc-dropdown-item ${isActive ? 'active' : ''}"
                    data-grade-subj="${esc(subj)}" onclick="setGradeSubject(this.dataset.gradeSubj)">
              <span class="calc-dropdown-item-name">${esc(subj)}</span>
              <span class="calc-dropdown-item-right">
                ${count ? `<span class="calc-dropdown-count">${count}</span>` : ''}
                ${isActive ? '<span class="calc-dropdown-check">✓</span>' : ''}
              </span>
            </button>
          `;
        }).join('')}
      </div>
    </div>

    <div class="calc-summary-card ${swapCls}">
      <div class="calc-summary-top">
        <div>
          <div class="calc-summary-label-row">
            <span class="calc-summary-label">${isAllMode ? 'Общий средний балл · Все предметы' : `Средний балл · ${esc(activeSubj)}`}</span>
            ${syncInfo.text ? `<span id="calcSyncBadge" class="calc-sync-pill ${syncInfo.cls}">${esc(syncInfo.text)}</span>` : ''}
          </div>
          <div class="calc-summary-value ${tone}">${renderOdometerValueHtml(avgStr, prevRenderedAvgStr)}</div>
        </div>
        <div class="calc-round-box">
          <span class="calc-round-kicker">Итог</span>
          <span class="calc-round-mark ${tone}">${stats.rounded}</span>
        </div>
      </div>

      ${forecastRows.length ? `
        <div class="calc-forecast-list">
          ${forecastRows.map(r => `
            <div class="calc-forecast-item ${r.ok ? 'is-ok' : ''} ${r.muted ? 'is-muted' : ''}">
              <span>${esc(r.text)}</span>
            </div>
          `).join('')}
        </div>
      ` : `<div class="calc-empty-hint">${isAllMode ? 'Выберите предмет в меню выше и добавьте оценки — сводка появится здесь' : 'Нажмите на оценки ниже, чтобы посчитать балл'}</div>`}
    </div>

    ${isAllMode ? `
      <div class="calc-pad-card ${swapCls}">
        <div class="calc-all-header">
          <span class="calc-all-title">По предметам (${perSubjectSummary.length})</span>
          ${perSubjectSummary.length ? `
            <div id="calcSortDropdown" class="calc-dropdown compact ${calcSortMenuOpen ? 'open' : ''}">
              <button type="button" id="calcAllSortBtn" class="calc-sort-trigger" onclick="toggleCalcSortMenu()" aria-expanded="${calcSortMenuOpen ? 'true' : 'false'}">
                <span>${esc(activeSortLabel)}</span>
                <span class="calc-dropdown-chev sm" aria-hidden="true">⌄</span>
              </button>
              <div class="calc-dropdown-menu right" role="listbox" aria-label="Сортировка предметов">
                ${ALL_SORT_OPTIONS.map(o => `
                  <button type="button" class="calc-dropdown-item ${o.id === sortMode ? 'active' : ''}"
                          onclick="setGradeAllSort('${o.id}')">
                    <span class="calc-dropdown-item-name">${esc(o.label)}</span>
                    ${o.id === sortMode ? '<span class="calc-dropdown-check">✓</span>' : ''}
                  </button>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
        ${perSubjectSummary.length ? `
          <div class="calc-all-list">
            ${perSubjectSummary.map(row => {
              const goalTag = row.neededFor5 === 0
                ? '✓ 5'
                : `+${row.neededFor5} до «5»`;
              return `
                <div class="calc-all-item ${row.expanded ? 'open' : ''}">
                  <button type="button" class="calc-all-row" data-grade-subj="${esc(row.subj)}"
                          onclick="toggleAllSubjectExpand(this.dataset.gradeSubj, this)">
                    <span class="calc-all-subj">${esc(row.subj)}</span>
                    <span class="calc-all-meta">${row.count} оц. · ${goalTag}</span>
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
              `;
            }).join('')}
          </div>
        ` : '<span class="calc-no-marks">Выберите любой предмет выше и добавьте оценки — они автоматически соберутся здесь</span>'}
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
          <button type="button" class="calc-mark-btn m5" onclick="addGradeMark(5, event)">5</button>
          <button type="button" class="calc-mark-btn m4" onclick="addGradeMark(4, event)">4</button>
          <button type="button" class="calc-mark-btn m3" onclick="addGradeMark(3, event)">3</button>
          <button type="button" class="calc-mark-btn m2" onclick="addGradeMark(2, event)">2</button>
        </div>

        <div class="calc-marks-list-head">
          <span>Добавленные оценки (${entries.length})</span>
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
  if (typeof requestAnimationFrame === 'function') {
    const tracks = box.querySelectorAll?.('.calc-odometer-track[data-target]');
    if (tracks && tracks.length) {
      requestAnimationFrame(() => {
        tracks.forEach(tr => {
          tr.style.transform = `translate3d(0, -${Number(tr.dataset.target) * 10}%, 0)`;
        });
      });
    }
  }
  prevRenderedAvgStr = avgStr;
  lastAddedChipIds.clear();
}
