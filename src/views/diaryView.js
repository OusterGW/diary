import {
  DAYS,
  LESSON_TIMES,
  SUBJECT_SUGGESTIONS,
  esc,
  getBellScheduleConfig,
  getCurrentBreakInfo,
  getLessonRemainingMinutes,
  getTodayWeekday,
  hasHomeworkContent,
  isWindowLesson,
  linkifyText,
  matchTeacherBySubject
} from '../config.js';
import { getState, isAdmin, isSuperAdmin, setState } from '../state/store.js';
import {
  clearDayHomework,
  deleteAnnouncement,
  deleteLesson,
  restoreDayFromBase,
  saveAnnouncement,
  saveDayAsBase,
  saveLesson,
  toggleLessonCompletion
} from '../services/diary.js';
import { createHomeworkRequest, resolveRequestsForDay } from '../services/requests.js';
import { enablePushNotifications } from '../services/push.js';
import { ICON } from '../components/icons.js';

const PUSH_PROMPT_DISMISSED_KEY = 'diary_push_prompt_dismissed';

function isPushPromptDismissed() {
  try {
    return localStorage.getItem(PUSH_PROMPT_DISMISSED_KEY) === '1';
  } catch (e) {
    return false;
  }
}
import { confirmDialog, openSheet } from '../components/sheet.js';
import { openLightbox } from '../components/lightbox.js';
import { showToast } from '../components/toast.js';

let lastRenderedDay = null;
let lastProgressPct = null;
let pendingSlideDir = null;

function buildDayStageInnerHtml(dayId, state, admin, initialPctOverride = null) {
  const dayInfo = DAYS.find(d => d.id === dayId) || DAYS[0];
  const dayLessons = state.lessons
    .filter(l => l.day_of_week === dayId)
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);

  const hwLessons = dayLessons.filter(l => hasHomeworkContent(l));
  const totalHw = hwLessons.length;
  const doneHw = hwLessons.filter(l => state.completions.has(Number(l.id))).length;
  const pct = totalHw > 0 ? Math.round((doneHw / totalHw) * 100) : 0;
  const initialPct = initialPctOverride !== null ? initialPctOverride : pct;

  const dayAnnouncements = state.announcements.filter(
    a => a.day_of_week === 0 || a.day_of_week === dayId
  );
  const activeDayRequests = state.requests.filter(
    r => r.day_of_week === dayId && r.status !== 'done'
  );
  const myPendingDayRequest = state.requests.find(
    r => r.user_id === state.user?.id && r.day_of_week === dayId && r.status !== 'done'
  );
  const visibleLessons = state.onlyUndone
    ? dayLessons.filter(l => hasHomeworkContent(l) && !state.completions.has(Number(l.id)))
    : dayLessons;
  const breakInfo = dayId === getTodayWeekday() ? getCurrentBreakInfo(state.lessons) : null;

  return {
    pct,
    html: `
      ${!admin ? `
        <div class="day-top-request-row">
          <button type="button" id="askDayHwBtn" class="btn tinted day-request-btn">
            ${ICON.bell}
            <span>Запросить ДЗ</span>
          </button>
          ${myPendingDayRequest ? `
            <span class="day-req-status-pill">Запрос отправлен</span>
          ` : ''}
        </div>
      ` : ''}

      ${totalHw > 0 ? `
        <div class="progress-card">
          <div class="progress-info">
            <div class="progress-top">
              <span class="progress-label">${doneHw === totalHw ? 'Всё ДЗ выполнено' : 'Прогресс дня'}</span>
              <span class="progress-count tabular">${doneHw} / ${totalHw}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${doneHw === totalHw ? 'complete' : ''}" style="width:${initialPct}%"></div>
            </div>
          </div>
          <button type="button" id="onlyUndoneBtn" class="filter-pill ${state.onlyUndone ? 'active' : ''}">
            Несделанные
          </button>
        </div>
      ` : ''}

      ${admin && activeDayRequests.length > 0 ? `
        <div class="admin-req-banner">
          <span class="admin-req-banner-text">Запросов ДЗ на ${esc(dayInfo.short)}: ${activeDayRequests.length}</span>
          <button type="button" id="resolveDayReqsBtn" class="btn sm tinted">Готово</button>
        </div>
      ` : ''}

      ${breakInfo ? `
        <div class="live-break-banner">
          <div class="live-break-main">
            <span class="live-break-title">Перемена · осталось ${breakInfo.remainingMin} из ${breakInfo.totalMin} мин</span>
            ${breakInfo.nextSubject ? `<span class="live-break-next">Далее: ${esc(breakInfo.nextSubject)}</span>` : ''}
          </div>
        </div>
      ` : ''}

      ${dayAnnouncements.length ? `
        <div class="stack" style="margin-bottom:12px;">
          ${dayAnnouncements.map(ann => `
            <div class="announcement-card">
              <div class="announcement-body">
                ${ann.subject ? `<div class="announcement-subject">${esc(ann.subject)}</div>` : ''}
                <div class="announcement-text">${linkifyText(ann.body)}</div>
              </div>
              ${admin ? `
                <button type="button" class="edit-mini-btn" data-edit-ann="${ann.id}" aria-label="Редактировать объявление">
                  ${ICON.edit}
                </button>
              ` : ''}
            </div>
          `).join('')}
        </div>
      ` : ''}

      ${state.loadingDiary && state.lessons.length === 0 ? `
        <div class="stack">
          <div class="skeleton-card"></div>
          <div class="skeleton-card"></div>
          <div class="skeleton-card"></div>
        </div>
      ` : visibleLessons.length === 0 ? `
        <div class="card empty-state">
          <div class="empty-state-title">
            ${state.onlyUndone ? 'Всё на этот день сделано' : 'Уроков пока нет'}
          </div>
          <div class="empty-state-sub">
            ${state.onlyUndone
              ? 'Можно переключить фильтр или посмотреть другой день'
              : admin
                ? 'Нажмите «+» сверху, чтобы добавить урок или загрузить основное расписание'
                : 'Домашние задания ещё не добавлены'}
          </div>
        </div>
      ` : `
        <div class="stack">
          ${visibleLessons.map(lesson => renderLessonCard(lesson, state, admin)).join('')}
        </div>
      `}
    `
  };
}

export function renderDiaryView(container) {
  const state = getState();
  const admin = isAdmin();

  const dayLessons = state.lessons.filter(l => l.day_of_week === state.selectedDay);
  const hwLessons = dayLessons.filter(l => hasHomeworkContent(l));
  const totalHw = hwLessons.length;
  const doneHw = hwLessons.filter(l => state.completions.has(Number(l.id))).length;
  const pct = totalHw > 0 ? Math.round((doneHw / totalHw) * 100) : 0;

  const animateProgress = lastRenderedDay === state.selectedDay
    && lastProgressPct !== null
    && lastProgressPct !== pct;
  const initialPct = animateProgress ? lastProgressPct : pct;

  const slideDir = pendingSlideDir;
  pendingSlideDir = null;
  const slideClass = slideDir === 'right'
    ? 'slide-from-right'
    : slideDir === 'left'
      ? 'slide-from-left'
      : '';

  lastRenderedDay = state.selectedDay;
  lastProgressPct = pct;

  const showPushPrompt = state.pushSupported && !state.pushEnabled && !isPushPromptDismissed();
  const stageBuilt = buildDayStageInnerHtml(state.selectedDay, state, admin, initialPct);

  container.innerHTML = `
    <div class="days-strip" role="tablist" aria-label="Дни недели">
      ${DAYS.map(d => {
        const list = state.lessons.filter(l => l.day_of_week === d.id);
        const dHw = list.filter(l => hasHomeworkContent(l));
        const allDone = dHw.length > 0 && dHw.every(l => state.completions.has(Number(l.id)));
        const hasPendingReq = admin && state.requests.some(r => r.day_of_week === d.id && r.status !== 'done');
        return `
          <button type="button" class="day-pill ${d.id === state.selectedDay ? 'active' : ''}" data-select-day="${d.id}">
            <span class="day-pill-name">${esc(d.short)}</span>
            <span class="day-pill-dots">
              ${dHw.length > 0 ? `<span class="day-dot ${allDone ? 'done' : ''}"></span>` : ''}
              ${hasPendingReq ? '<span class="day-dot warn"></span>' : ''}
            </span>
          </button>
        `;
      }).join('')}
    </div>

    ${showPushPrompt ? `
      <div id="pushPromptCard" class="push-prompt-card">
        <div class="push-prompt-text">Включите уведомления, чтобы сразу узнавать о новом ДЗ</div>
        <div class="push-prompt-actions">
          <button type="button" id="enablePushPromptBtn" class="btn sm">Включить</button>
          <button type="button" id="dismissPushPromptBtn" class="edit-mini-btn" aria-label="Скрыть">
            ${ICON.close}
          </button>
        </div>
      </div>
    ` : ''}

    <div id="diarySwipeWrap" class="diary-swipe-wrap">
      <div id="diaryDayStage" class="diary-day-stage ${slideClass}">
        ${stageBuilt.html}
      </div>
    </div>
  `;

  if (animateProgress) {
    const fill = container.querySelector('.progress-fill');
    if (fill) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          fill.style.width = `${pct}%`;
        });
      });
    }
  }

  bindDiaryEvents(container, state);
}

function renderLessonCard(lesson, state, admin) {
  const isWin = isWindowLesson(lesson);
  const isDone = state.completions.has(Number(lesson.id));
  const remainingMin = getLessonRemainingMinutes(lesson);
  const isCurrent = remainingMin !== null;
  const hasHw = hasHomeworkContent(lesson);
  const photos = Array.isArray(lesson.photo_urls) ? lesson.photo_urls : [];
  const attachments = Array.isArray(lesson.attachments) ? lesson.attachments : [];
  const timeText = lesson.lesson_time || LESSON_TIMES[lesson.lesson_number] || '';

  if (isWin) {
    return `
      <div class="lesson-card is-window">
        <div class="lesson-num-col">
          <div class="lesson-num tabular">${lesson.lesson_number}</div>
        </div>
        <div class="lesson-body">
          <div class="lesson-head">
            <span class="lesson-subject" style="color:var(--text-tertiary);font-weight:500;">Нет урока</span>
            ${admin ? `<button type="button" class="edit-mini-btn" data-edit-lesson="${lesson.id}" aria-label="Изменить">${ICON.edit}</button>` : ''}
          </div>
          ${timeText ? `<div class="lesson-meta tabular">${esc(timeText)}</div>` : ''}
        </div>
      </div>
    `;
  }

  return `
    <article class="lesson-card ${isCurrent ? 'is-current' : ''} ${isDone && !lesson.is_cancelled ? 'is-done' : ''} ${lesson.is_cancelled ? 'is-cancelled' : ''}">
      <div class="lesson-num-col">
        <div class="lesson-num tabular">${lesson.lesson_number}</div>
      </div>
      <div class="lesson-body">
        <div class="lesson-head">
          <div class="lesson-subject">${esc(lesson.subject)}</div>
        </div>
        <div class="lesson-meta">
          ${timeText ? `<span class="tabular">${esc(timeText)}</span>` : ''}
          ${lesson.teacher ? `<span>${esc(lesson.teacher)}</span>` : ''}
          ${isCurrent ? `<span class="lesson-live-pill tabular">Сейчас · осталось ${remainingMin} мин</span>` : ''}
          ${lesson.is_cancelled ? '<span class="lesson-cancel-pill">Отменён</span>' : ''}
        </div>

        ${!lesson.is_cancelled && lesson.homework ? `
          <div class="lesson-hw">${linkifyText(lesson.homework)}</div>
        ` : !lesson.is_cancelled && !photos.length && !attachments.length ? `
          <div class="lesson-hw-empty">Без домашнего задания</div>
        ` : ''}

        ${photos.length ? `
          <div class="photos-grid">
            ${photos.map((url, idx) => `
              <button type="button" class="photo-thumb" data-photo-lesson="${lesson.id}" data-photo-idx="${idx}">
                <img src="${esc(url)}" alt="Фото ДЗ" loading="lazy" />
              </button>
            `).join('')}
          </div>
        ` : ''}

        ${attachments.length ? `
          <div class="attachments-row">
            ${attachments.map(att => `
              <a class="attach-chip" href="${esc(att.url || '#')}" target="_blank" rel="noopener noreferrer">
                ${ICON.file}
                <span>${esc(att.name || 'Файл')}</span>
              </a>
            `).join('')}
          </div>
        ` : ''}
      </div>

      <div class="lesson-actions-col">
        ${hasHw ? `
          <button type="button" class="check-circle ${isDone ? 'checked' : ''}" data-toggle-lesson="${lesson.id}" aria-label="${isDone ? 'Снять отметку' : 'Отметить выполненным'}">
            ${ICON.check}
          </button>
        ` : ''}
        ${admin ? `
          <button type="button" class="edit-mini-btn" data-edit-lesson="${lesson.id}" aria-label="Редактировать урок">
            ${ICON.edit}
          </button>
        ` : ''}
      </div>
    </article>
  `;
}

function switchDayAnimated(nextDay, forcedDir = null) {
  const curDay = getState().selectedDay;
  if (nextDay < 1 || nextDay > 5 || nextDay === curDay) return;
  pendingSlideDir = forcedDir || (nextDay > curDay ? 'right' : 'left');
  setState({ selectedDay: nextDay });
}

function getTargetDay(curDay, dir) {
  if (dir > 0) return curDay === 5 ? 1 : curDay + 1;
  return curDay === 1 ? 5 : curDay - 1;
}

function bindDaySwipe(container) {
  const wrap = container.querySelector('#diarySwipeWrap');
  const stage = container.querySelector('#diaryDayStage');
  if (!wrap || !stage) return;

  let tracking = false;
  let horizontal = false;
  let settling = false;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let dx = 0;
  let previewEl = null;
  let previewDir = 0;
  let targetDayId = null;
  let settleTimer = null;
  let pendingCommitDay = null;
  let needsRebind = false;

  const GAP = 24;
  const SWIPE_EASE = 'transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)';

  const clearPreview = () => {
    if (previewEl) {
      previewEl.remove();
      previewEl = null;
    }
    previewDir = 0;
    targetDayId = null;
    wrap.style.minHeight = '';
  };

  const interruptSettle = () => {
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    settling = false;
    if (pendingCommitDay !== null) {
      if (previewEl) {
        stage.innerHTML = previewEl.innerHTML;
        needsRebind = true;
      }
      const committed = pendingCommitDay;
      pendingCommitDay = null;
      getState().selectedDay = committed;
      lastRenderedDay = committed;
    }
    stage.style.transition = 'none';
    stage.style.transform = '';
    clearPreview();
  };

  const ensurePreview = (dir, wrapW) => {
    if (previewEl && previewDir === dir) return;
    clearPreview();
    const state = getState();
    const admin = isAdmin();
    targetDayId = getTargetDay(state.selectedDay, dir);
    previewDir = dir;

    previewEl = document.createElement('div');
    previewEl.className = 'diary-swipe-preview';
    previewEl.setAttribute('aria-hidden', 'true');
    previewEl.innerHTML = buildDayStageInnerHtml(targetDayId, state, admin).html;
    wrap.appendChild(previewEl);

    const maxH = Math.max(stage.offsetHeight || 0, previewEl.offsetHeight || 0);
    if (maxH > 0) wrap.style.minHeight = `${maxH}px`;

    const offX = dir > 0 ? (wrapW + GAP) : -(wrapW + GAP);
    previewEl.style.transition = 'none';
    previewEl.style.transform = `translate3d(${offX}px, 0, 0)`;
  };

  wrap.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    if (document.querySelector('.sheet-backdrop.open, .lightbox.open')) return;
    if (e.target.closest('input, textarea, select')) return;
    if (settling) interruptSettle();
    tracking = true;
    horizontal = false;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    startTime = Date.now();
    dx = 0;
    stage.style.transition = 'none';
  }, { passive: true });

  wrap.addEventListener('touchmove', e => {
    if (!tracking || e.touches.length !== 1) return;
    const curX = e.touches[0].clientX;
    const curY = e.touches[0].clientY;
    const diffX = curX - startX;
    const diffY = curY - startY;

    if (!horizontal) {
      if (Math.abs(diffX) < 10 && Math.abs(diffY) < 10) return;
      if (Math.abs(diffY) > Math.abs(diffX)) {
        tracking = false;
        stage.style.transition = '';
        return;
      }
      horizontal = true;
    }

    if (e.cancelable) e.preventDefault();
    const wrapW = wrap.offsetWidth || window.innerWidth || 360;
    const dir = diffX < 0 ? 1 : -1;
    ensurePreview(dir, wrapW);

    dx = diffX;
    const offX = dir > 0 ? (wrapW + GAP) : -(wrapW + GAP);
    stage.style.transform = `translate3d(${dx}px, 0, 0)`;
    if (previewEl) {
      previewEl.style.transform = `translate3d(${offX + dx}px, 0, 0)`;
    }
  }, { passive: false });

  const finishSwipe = () => {
    if (!tracking) return;
    tracking = false;

    if (!horizontal || !previewEl) {
      stage.style.transition = '';
      stage.style.transform = '';
      clearPreview();
      horizontal = false;
      dx = 0;
      if (needsRebind) {
        needsRebind = false;
        pendingSlideDir = null;
        setState({ selectedDay: getState().selectedDay });
      }
      return;
    }

    const wrapW = wrap.offsetWidth || window.innerWidth || 360;
    const offX = previewDir > 0 ? (wrapW + GAP) : -(wrapW + GAP);
    const dt = Math.max(1, Date.now() - startTime);
    const velocity = Math.abs(dx) / dt;
    const commit = Math.abs(dx) > Math.max(55, wrapW * 0.22) || (Math.abs(dx) > 30 && velocity > 0.35);

    settling = true;
    stage.style.transition = SWIPE_EASE;
    previewEl.style.transition = SWIPE_EASE;

    if (commit && targetDayId) {
      const nextDay = targetDayId;
      pendingCommitDay = nextDay;
      container.querySelectorAll('[data-select-day]').forEach(btn => {
        btn.classList.toggle('active', Number(btn.getAttribute('data-select-day')) === nextDay);
      });
      stage.style.transform = `translate3d(${-offX}px, 0, 0)`;
      previewEl.style.transform = 'translate3d(0, 0, 0)';
      settleTimer = setTimeout(() => {
        settleTimer = null;
        settling = false;
        pendingCommitDay = null;
        pendingSlideDir = null;
        setState({ selectedDay: nextDay });
      }, 320);
    } else {
      pendingCommitDay = null;
      stage.style.transform = 'translate3d(0, 0, 0)';
      previewEl.style.transform = `translate3d(${offX}px, 0, 0)`;
      settleTimer = setTimeout(() => {
        settleTimer = null;
        settling = false;
        stage.style.transition = '';
        stage.style.transform = '';
        clearPreview();
        if (needsRebind) {
          needsRebind = false;
          pendingSlideDir = null;
          setState({ selectedDay: getState().selectedDay });
        }
      }, 320);
    }

    horizontal = false;
    dx = 0;
  };

  wrap.addEventListener('touchend', finishSwipe);
  wrap.addEventListener('touchcancel', finishSwipe);
}

function bindDiaryEvents(container, state) {
  bindDaySwipe(container);

  container.querySelectorAll('[data-select-day]').forEach(btn => {
    btn.addEventListener('click', () => {
      switchDayAnimated(Number(btn.getAttribute('data-select-day')));
    });
  });

  container.querySelector('#onlyUndoneBtn')?.addEventListener('click', () => {
    setState({ onlyUndone: !getState().onlyUndone });
  });

  container.querySelector('#enablePushPromptBtn')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await enablePushNotifications();
      showToast('Уведомления включены');
    } catch (err) {
      showToast(err.message);
      btn.disabled = false;
    }
  });

  container.querySelector('#dismissPushPromptBtn')?.addEventListener('click', () => {
    try {
      localStorage.setItem(PUSH_PROMPT_DISMISSED_KEY, '1');
    } catch (e) {}
    container.querySelector('#pushPromptCard')?.remove();
  });

  container.querySelectorAll('[data-toggle-lesson]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-toggle-lesson'));
      try {
        await toggleLessonCompletion(id);
      } catch (err) {
        showToast('Не удалось сохранить отметку');
      }
    });
  });

  container.querySelectorAll('[data-photo-lesson]').forEach(btn => {
    btn.addEventListener('click', () => {
      const lessonId = Number(btn.getAttribute('data-photo-lesson'));
      const idx = Number(btn.getAttribute('data-photo-idx')) || 0;
      const lesson = state.lessons.find(l => l.id === lessonId);
      if (lesson?.photo_urls?.length) {
        openLightbox(lesson.photo_urls, idx);
      }
    });
  });

  container.querySelectorAll('[data-edit-lesson]').forEach(btn => {
    btn.addEventListener('click', () => {
      openLessonSheet(Number(btn.getAttribute('data-edit-lesson')));
    });
  });

  container.querySelectorAll('[data-edit-ann]').forEach(btn => {
    btn.addEventListener('click', () => {
      openAnnouncementSheet(Number(btn.getAttribute('data-edit-ann')));
    });
  });

  container.querySelector('#resolveDayReqsBtn')?.addEventListener('click', async () => {
    try {
      await resolveRequestsForDay(state.selectedDay);
      showToast('Запросы дня отмечены выполненными');
    } catch (err) {
      showToast(err.message);
    }
  });

  container.querySelector('#askDayHwBtn')?.addEventListener('click', () => {
    openRequestSheet(state.selectedDay);
  });
}

export function openAdminAddMenu() {
  openSheet({
    title: 'Добавить',
    bodyHtml: `
      <div class="sheet-actions-list">
        <button type="button" class="sheet-action-row" data-add-action="lesson">
          <span>Новый урок или ДЗ</span>
          ${ICON.plus}
        </button>
        <button type="button" class="sheet-action-row" data-add-action="announcement">
          <span>Объявление для класса</span>
          ${ICON.bell}
        </button>
      </div>
    `,
    onMount(panel, close) {
      panel.querySelector('[data-add-action="lesson"]').addEventListener('click', () => {
        close();
        openLessonSheet(null);
      });
      panel.querySelector('[data-add-action="announcement"]').addEventListener('click', () => {
        close();
        openAnnouncementSheet(null);
      });
    }
  });
}

export function openDayActionsMenu() {
  const { selectedDay, studentPreview } = getState();
  const dayFull = DAYS.find(d => d.id === selectedDay)?.full || '';

  openSheet({
    title: `Действия · ${dayFull}`,
    bodyHtml: `
      <div class="sheet-actions-list">
        <button type="button" class="sheet-action-row" data-day-act="preview">
          <span>${studentPreview ? 'Вернуться в режим админа' : 'Посмотреть глазами ученика'}</span>
          ${ICON.eye}
        </button>
        <button type="button" class="sheet-action-row" data-day-act="save-base">
          <span>Сделать расписание основным</span>
        </button>
        <button type="button" class="sheet-action-row" data-day-act="load-base">
          <span>Загрузить основное расписание</span>
        </button>
        <button type="button" class="sheet-action-row danger" data-day-act="clear-hw">
          <span>Удалить всё ДЗ за ${esc(dayFull)}</span>
          ${ICON.trash}
        </button>
      </div>
    `,
    onMount(panel, close) {
      panel.querySelector('[data-day-act="preview"]').addEventListener('click', () => {
        close();
        setState({ studentPreview: !studentPreview });
      });

      panel.querySelector('[data-day-act="save-base"]').addEventListener('click', async () => {
        close();
        const ok = await confirmDialog({
          title: 'Основное расписание',
          message: `Сохранить текущие уроки (${dayFull}) как основное расписание?`,
          confirmText: 'Сохранить'
        });
        if (!ok) return;
        try {
          await saveDayAsBase(selectedDay);
          showToast('Основное расписание сохранено');
        } catch (err) {
          showToast(err.message);
        }
      });

      panel.querySelector('[data-day-act="load-base"]').addEventListener('click', async () => {
        close();
        const ok = await confirmDialog({
          title: 'Загрузить основное',
          message: `Текущие уроки и ДЗ за ${dayFull} будут заменены основным расписанием.`,
          confirmText: 'Загрузить',
          danger: true
        });
        if (!ok) return;
        try {
          await restoreDayFromBase(selectedDay);
          showToast('Расписание восстановлено');
        } catch (err) {
          showToast(err.message);
        }
      });

      panel.querySelector('[data-day-act="clear-hw"]').addEventListener('click', async () => {
        close();
        const ok = await confirmDialog({
          title: 'Очистить ДЗ дня',
          message: `Удалить все домашние задания и фото за ${dayFull}? Сами уроки останутся.`,
          confirmText: 'Удалить',
          danger: true
        });
        if (!ok) return;
        try {
          await clearDayHomework(selectedDay);
          showToast('ДЗ дня очищено');
        } catch (err) {
          showToast(err.message);
        }
      });
    }
  });
}

export function openLessonSheet(lessonId = null) {
  const state = getState();
  const existing = lessonId ? state.lessons.find(l => l.id === lessonId) : null;
  const bellCfg = getBellScheduleConfig();

  const nextNum = (() => {
    if (existing) return existing.lesson_number;
    const nums = state.lessons
      .filter(l => l.day_of_week === state.selectedDay)
      .map(l => l.lesson_number);
    return nums.length ? Math.min(bellCfg.lessonCount, Math.max(...nums) + 1) : 1;
  })();

  let isWindow = existing ? isWindowLesson(existing) : false;
  let existingPhotos = Array.isArray(existing?.photo_urls) ? [...existing.photo_urls] : [];
  let pendingFiles = [];

  openSheet({
    title: existing ? 'Редактировать урок' : 'Новый урок',
    bodyHtml: `
      <form id="lessonForm" class="stack">
        <div class="segmented">
          <button type="button" class="seg-btn ${!isWindow ? 'active' : ''}" data-ltype="lesson">Урок</button>
          <button type="button" class="seg-btn ${isWindow ? 'active' : ''}" data-ltype="window">Окно (нет урока)</button>
        </div>

        <div class="field">
          <label for="edNum">Номер урока</label>
          <select id="edNum" class="select">
            ${Array.from({ length: bellCfg.lessonCount }, (_, idx) => {
              const n = idx + 1;
              return `<option value="${n}" ${n === nextNum ? 'selected' : ''}>${n} урок · ${esc(LESSON_TIMES[n] || '')}</option>`;
            }).join('')}
          </select>
        </div>

        <div id="lessonFieldsWrap" class="stack ${isWindow ? 'hidden' : ''}">
          <div class="field">
            <label for="edSubj">Предмет</label>
            <input id="edSubj" class="input" list="subjectList" value="${esc(existing && !isWindow ? existing.subject : '')}" placeholder="Например: Алгебра" />
            <datalist id="subjectList">
              ${SUBJECT_SUGGESTIONS.map(s => `<option value="${esc(s)}"></option>`).join('')}
            </datalist>
          </div>

          <div class="field">
            <label for="edTeacher">Учитель</label>
            <input id="edTeacher" class="input" value="${esc(existing?.teacher || '')}" placeholder="Подбирается автоматически" />
          </div>

          <div class="field">
            <label for="edHw">Домашнее задание</label>
            <textarea id="edHw" class="textarea" placeholder="Номера, параграфы, ссылки...">${esc(existing?.homework || '')}</textarea>
          </div>

          <div class="field">
            <label>Фотографии</label>
            <div id="edPhotosGrid" class="photos-grid"></div>
            <label class="btn sm tinted" style="margin-top:6px;cursor:pointer;">
              ${ICON.photo}
              <span>Добавить фото</span>
              <input id="edPhotoInput" type="file" accept="image/*" multiple class="hidden" />
            </label>
          </div>

          <div class="list-row" style="padding:4px 0;">
            <span class="list-row-title">Урок отменён</span>
            <button type="button" id="edCancelSwitch" class="ios-switch ${existing?.is_cancelled ? 'on' : ''}" aria-pressed="${Boolean(existing?.is_cancelled)}"></button>
          </div>

          ${isSuperAdmin() ? `
            <div class="list-row" style="padding:4px 0;">
              <span class="list-row-title">Сохранить без Push-уведомления</span>
              <button type="button" id="edSilentSwitch" class="ios-switch" aria-pressed="false"></button>
            </div>
          ` : ''}
        </div>

        <div id="edErr" class="form-error hidden"></div>

        <div style="display:flex;gap:10px;margin-top:4px;">
          ${existing ? `<button type="button" id="edDeleteBtn" class="btn danger" style="flex:1;">Удалить</button>` : ''}
          <button type="submit" id="edSaveBtn" class="btn" style="flex:2;">Сохранить</button>
        </div>
      </form>
    `,
    onMount(panel, close) {
      const form = panel.querySelector('#lessonForm');
      const wrap = panel.querySelector('#lessonFieldsWrap');
      const subjInput = panel.querySelector('#edSubj');
      const teacherInput = panel.querySelector('#edTeacher');
      const photosGrid = panel.querySelector('#edPhotosGrid');
      const cancelSwitch = panel.querySelector('#edCancelSwitch');
      const silentSwitch = panel.querySelector('#edSilentSwitch');
      const errEl = panel.querySelector('#edErr');

      let cancelled = Boolean(existing?.is_cancelled);
      let silentPush = false;

      const renderPhotos = () => {
        const items = [
          ...existingPhotos.map((url, idx) => ({ url, kind: 'existing', idx })),
          ...pendingFiles.map((f, idx) => ({ url: f.preview, kind: 'pending', idx }))
        ];
        photosGrid.classList.toggle('hidden', !items.length);
        photosGrid.innerHTML = items.map(item => `
          <div class="photo-thumb">
            <img src="${esc(item.url)}" alt="" />
            <button type="button" class="photo-thumb-remove" data-rm-kind="${item.kind}" data-rm-idx="${item.idx}" aria-label="Удалить фото">
              ${ICON.close}
            </button>
          </div>
        `).join('');

        photosGrid.querySelectorAll('[data-rm-kind]').forEach(btn => {
          btn.addEventListener('click', () => {
            const kind = btn.getAttribute('data-rm-kind');
            const idx = Number(btn.getAttribute('data-rm-idx'));
            if (kind === 'existing') existingPhotos.splice(idx, 1);
            else {
              URL.revokeObjectURL(pendingFiles[idx].preview);
              pendingFiles.splice(idx, 1);
            }
            renderPhotos();
          });
        });
      };

      renderPhotos();

      panel.querySelectorAll('[data-ltype]').forEach(btn => {
        btn.addEventListener('click', () => {
          isWindow = btn.getAttribute('data-ltype') === 'window';
          panel.querySelectorAll('[data-ltype]').forEach(b => b.classList.toggle('active', b === btn));
          wrap.classList.toggle('hidden', isWindow);
        });
      });

      subjInput.addEventListener('input', () => {
        const matched = matchTeacherBySubject(subjInput.value);
        if (matched) teacherInput.value = matched;
      });

      panel.querySelector('#edPhotoInput').addEventListener('change', e => {
        const files = Array.from(e.target.files || []);
        files.forEach(file => {
          pendingFiles.push({ file, preview: URL.createObjectURL(file) });
        });
        e.target.value = '';
        renderPhotos();
      });

      cancelSwitch.addEventListener('click', () => {
        cancelled = !cancelled;
        cancelSwitch.classList.toggle('on', cancelled);
        cancelSwitch.setAttribute('aria-pressed', String(cancelled));
      });

      silentSwitch?.addEventListener('click', () => {
        silentPush = !silentPush;
        silentSwitch.classList.toggle('on', silentPush);
        silentSwitch.setAttribute('aria-pressed', String(silentPush));
      });

      panel.querySelector('#edDeleteBtn')?.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Удалить урок',
          message: `Удалить «${existing.subject}» из расписания?`,
          confirmText: 'Удалить',
          danger: true
        });
        if (!ok) return;
        try {
          await deleteLesson(existing.id);
          showToast('Урок удалён');
        } catch (err) {
          showToast(err.message);
        }
      });

      form.addEventListener('submit', async e => {
        e.preventDefault();
        errEl.classList.add('hidden');
        const num = Number(panel.querySelector('#edNum').value) || 1;
        const subject = subjInput.value.trim();

        if (!isWindow && !subject) {
          errEl.textContent = 'Введите название предмета';
          errEl.classList.remove('hidden');
          return;
        }

        const saveBtn = panel.querySelector('#edSaveBtn');
        saveBtn.disabled = true;
        saveBtn.textContent = 'Сохранение...';

        try {
          await saveLesson({
            id: existing?.id || null,
            day_of_week: existing ? existing.day_of_week : state.selectedDay,
            lesson_number: num,
            subject,
            teacher: teacherInput.value.trim(),
            lesson_time: LESSON_TIMES[num] || existing?.lesson_time || '',
            homework: panel.querySelector('#edHw').value,
            is_cancelled: cancelled,
            photo_urls: existingPhotos,
            attachments: existing?.attachments || [],
            newFiles: pendingFiles.map(f => f.file),
            isWindow,
            silentPush
          });
          pendingFiles.forEach(f => URL.revokeObjectURL(f.preview));
          close();
          showToast(existing ? 'Урок обновлён' : 'Урок добавлен');
        } catch (err) {
          errEl.textContent = err.message || 'Ошибка сохранения';
          errEl.classList.remove('hidden');
          saveBtn.disabled = false;
          saveBtn.textContent = 'Сохранить';
        }
      });
    }
  });
}

export function openAnnouncementSheet(annId = null) {
  const state = getState();
  const existing = annId ? state.announcements.find(a => a.id === annId) : null;
  const defaultDay = existing ? existing.day_of_week : state.selectedDay;

  openSheet({
    title: existing ? 'Редактировать объявление' : 'Новое объявление',
    bodyHtml: `
      <form id="annForm" class="stack">
        <div class="field">
          <label for="annDay">Когда показывать</label>
          <select id="annDay" class="select">
            <option value="0" ${defaultDay === 0 ? 'selected' : ''}>На всю неделю</option>
            ${DAYS.map(d => `<option value="${d.id}" ${defaultDay === d.id ? 'selected' : ''}>${esc(d.full)}</option>`).join('')}
          </select>
        </div>

        <div class="field">
          <label for="annSubj">Заголовок (необязательно)</label>
          <input id="annSubj" class="input" value="${esc(existing?.subject || '')}" placeholder="Например: Контрольная работа" />
        </div>

        <div class="field">
          <label for="annBody">Текст</label>
          <textarea id="annBody" class="textarea" required placeholder="Текст объявления...">${esc(existing?.body || '')}</textarea>
        </div>

        <div style="display:flex;gap:10px;">
          ${existing ? `<button type="button" id="annDelBtn" class="btn danger" style="flex:1;">Удалить</button>` : ''}
          <button type="submit" id="annSaveBtn" class="btn" style="flex:2;">Сохранить</button>
        </div>
      </form>
    `,
    onMount(panel, close) {
      panel.querySelector('#annDelBtn')?.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Удалить объявление',
          message: 'Удалить это объявление?',
          confirmText: 'Удалить',
          danger: true
        });
        if (!ok) return;
        try {
          await deleteAnnouncement(existing.id);
          showToast('Объявление удалено');
        } catch (err) {
          showToast(err.message);
        }
      });

      panel.querySelector('#annForm').addEventListener('submit', async e => {
        e.preventDefault();
        const btn = panel.querySelector('#annSaveBtn');
        btn.disabled = true;
        try {
          await saveAnnouncement({
            id: existing?.id || null,
            day_of_week: Number(panel.querySelector('#annDay').value),
            subject: panel.querySelector('#annSubj').value,
            body: panel.querySelector('#annBody').value
          });
          close();
          showToast('Объявление сохранено');
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      });
    }
  });
}

export function openRequestSheet(defaultDay = getState().selectedDay) {
  openSheet({
    title: 'Запросить ДЗ',
    bodyHtml: `
      <form id="reqForm" class="stack">
        <div class="field">
          <label for="reqDay">День недели</label>
          <select id="reqDay" class="select">
            ${DAYS.map(d => `<option value="${d.id}" ${d.id === defaultDay ? 'selected' : ''}>${esc(d.full)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="reqComment">Комментарий (необязательно)</label>
          <textarea id="reqComment" class="textarea" placeholder="Например: Что задали по геометрии?"></textarea>
        </div>
        <button type="submit" id="reqSubmitBtn" class="btn">Отправить запрос админам</button>
      </form>
    `,
    onMount(panel, close) {
      panel.querySelector('#reqForm').addEventListener('submit', async e => {
        e.preventDefault();
        const btn = panel.querySelector('#reqSubmitBtn');
        btn.disabled = true;
        try {
          await createHomeworkRequest({
            day_of_week: Number(panel.querySelector('#reqDay').value),
            comment: panel.querySelector('#reqComment').value
          });
          close();
          showToast('Запрос отправлен');
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      });
    }
  });
}
