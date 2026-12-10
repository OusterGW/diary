import { DAYS, esc, hasHomeworkContent, linkifyText } from '../config.js';
import { getState, isAdmin, setState } from '../state/store.js';
import { toggleLessonCompletion } from '../services/diary.js';
import { deleteHomeworkRequest, updateRequestStatus } from '../services/requests.js';
import { getMemberName } from '../services/members.js';
import { openRequestSheet } from './diaryView.js';
import { ICON } from '../components/icons.js';
import { confirmDialog } from '../components/sheet.js';
import { openLightbox } from '../components/lightbox.js';
import { showToast } from '../components/toast.js';

const STATUS_LABELS = {
  pending: 'Ожидает',
  in_progress: 'Принято',
  done: 'Готово'
};

export function renderOverviewView(container) {
  const state = getState();
  const admin = isAdmin();
  const pendingCount = state.requests.filter(r => r.status !== 'done').length;

  container.innerHTML = `
    <div class="large-title-row">
      <h1 class="large-title">Обзор</h1>
      <span class="large-subtitle">Вся неделя</span>
    </div>

    <div class="search-box">
      ${ICON.overview}
      <input id="overviewSearchInput" class="input" type="search" placeholder="Поиск по предметам, учителям и ДЗ..." value="${esc(state.searchQuery)}" />
    </div>

    <div class="search-filters">
      <div class="filter-chips-row" role="group" aria-label="Фильтр по дню">
        <button type="button" class="filter-chip ${state.searchDay === 0 ? 'active' : ''}" data-search-day="0">Все дни</button>
        ${DAYS.map(d => `
          <button type="button" class="filter-chip ${state.searchDay === d.id ? 'active' : ''}" data-search-day="${d.id}">${esc(d.short)}</button>
        `).join('')}
      </div>
      <div class="filter-chips-row" role="group" aria-label="Фильтр по типу">
        <button type="button" class="filter-chip ${state.searchType === 'all' ? 'active' : ''}" data-search-type="all">Всё</button>
        <button type="button" class="filter-chip ${state.searchType === 'undone' ? 'active' : ''}" data-search-type="undone">Несделанные</button>
        <button type="button" class="filter-chip ${state.searchType === 'photos' ? 'active' : ''}" data-search-type="photos">С фото</button>
        <button type="button" class="filter-chip ${state.searchType === 'files' ? 'active' : ''}" data-search-type="files">С файлами</button>
      </div>
    </div>

    <div class="segmented" style="margin-bottom:14px;">
      <button type="button" class="seg-btn ${state.overviewFilter === 'undone' ? 'active' : ''}" data-ov-filter="undone">Несделанные</button>
      <button type="button" class="seg-btn ${state.overviewFilter === 'requests' ? 'active' : ''}" data-ov-filter="requests">
        Запросы${pendingCount > 0 ? ` (${pendingCount})` : ''}
      </button>
      <button type="button" class="seg-btn ${state.overviewFilter === 'photos' ? 'active' : ''}" data-ov-filter="photos">С фото</button>
    </div>

    <div id="overviewResults" class="stack"></div>
  `;

  const resultsEl = container.querySelector('#overviewResults');
  renderResults(resultsEl);

  const searchInput = container.querySelector('#overviewSearchInput');
  searchInput.addEventListener('input', e => {
    state.searchQuery = e.target.value;
    renderResults(resultsEl);
  });

  container.querySelectorAll('[data-search-day]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.searchDay = Number(btn.getAttribute('data-search-day'));
      container.querySelectorAll('[data-search-day]').forEach(b => b.classList.toggle('active', b === btn));
      renderResults(resultsEl);
    });
  });

  container.querySelectorAll('[data-search-type]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.searchType = btn.getAttribute('data-search-type');
      container.querySelectorAll('[data-search-type]').forEach(b => b.classList.toggle('active', b === btn));
      renderResults(resultsEl);
    });
  });

  container.querySelectorAll('[data-ov-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      setState({ overviewFilter: btn.getAttribute('data-ov-filter') });
    });
  });

  function applySearchFilters(lessons, curState) {
    const query = String(curState.searchQuery || '').trim().toLowerCase();
    return lessons.filter(l => {
      if (curState.searchDay > 0 && l.day_of_week !== curState.searchDay) return false;
      if (curState.searchType === 'undone') {
        if (!hasHomeworkContent(l) || curState.completions.has(Number(l.id))) return false;
      } else if (curState.searchType === 'photos') {
        if (!Array.isArray(l.photo_urls) || !l.photo_urls.length) return false;
      } else if (curState.searchType === 'files') {
        if (!Array.isArray(l.attachments) || !l.attachments.length) return false;
      }
      if (query) {
        const text = `${l.subject || ''} ${l.teacher || ''} ${l.homework || ''}`.toLowerCase();
        if (!text.includes(query)) return false;
      }
      return true;
    });
  }

  function renderResults(target) {
    target.classList.remove('results-animate');
    void target.offsetWidth;
    target.classList.add('results-animate');

    const curState = getState();
    const query = String(curState.searchQuery || '').trim().toLowerCase();
    const hasActiveSearchFilters = Boolean(query) || curState.searchDay > 0 || curState.searchType !== 'all';

    if (hasActiveSearchFilters) {
      const matched = applySearchFilters(curState.lessons, curState)
        .filter(l => hasHomeworkContent(l) || l.subject);

      if (!matched.length) {
        target.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Ничего не найдено</div>
            <div class="empty-state-sub">Измените запрос или сбросьте фильтры</div>
          </div>
        `;
        return;
      }

      target.innerHTML = matched.map(l => renderCompactLessonRow(l, curState)).join('');
      bindLessonActions(target, curState);
      return;
    }

    if (curState.overviewFilter === 'undone') {
      const undone = curState.lessons.filter(
        l => hasHomeworkContent(l) && !curState.completions.has(Number(l.id))
      );
      if (!undone.length) {
        target.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Все задания выполнены</div>
            <div class="empty-state-sub">На этой неделе не осталось несделанных ДЗ</div>
          </div>
        `;
        return;
      }

      const byDay = DAYS.map(d => ({
        day: d,
        items: undone.filter(l => l.day_of_week === d.id).sort((a, b) => a.lesson_number - b.lesson_number)
      })).filter(g => g.items.length > 0);

      target.innerHTML = byDay.map(g => `
        <div class="group-title">${esc(g.day.full)}</div>
        <div class="stack">${g.items.map(l => renderCompactLessonRow(l, curState)).join('')}</div>
      `).join('');
      bindLessonActions(target, curState);
      return;
    }

    if (curState.overviewFilter === 'photos') {
      const withPhotos = curState.lessons.filter(
        l => Array.isArray(l.photo_urls) && l.photo_urls.length > 0
      );
      if (!withPhotos.length) {
        target.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Фотографий пока нет</div>
            <div class="empty-state-sub">Здесь появятся все уроки с прикреплёнными фото</div>
          </div>
        `;
        return;
      }

      target.innerHTML = withPhotos.map(l => renderCompactLessonRow(l, curState)).join('');
      bindLessonActions(target, curState);
      return;
    }

    // Requests tab
    const reqs = curState.requests;
    target.innerHTML = `
      ${!admin ? `
        <button type="button" id="ovNewReqBtn" class="btn tinted">
          ${ICON.bell}
          <span>Новый запрос ДЗ</span>
        </button>
      ` : ''}
      ${reqs.length === 0 ? `
        <div class="card empty-state">
          <div class="empty-state-title">Запросов пока нет</div>
          <div class="empty-state-sub">Когда ученики попросят ДЗ за день, запросы появятся здесь</div>
        </div>
      ` : reqs.map(r => renderRequestCard(r, curState, admin)).join('')}
    `;

    target.querySelector('#ovNewReqBtn')?.addEventListener('click', () => {
      openRequestSheet(curState.selectedDay);
    });
    bindRequestActions(target, curState);
  }
}

function renderCompactLessonRow(lesson, state) {
  const day = DAYS.find(d => d.id === lesson.day_of_week);
  const isDone = state.completions.has(Number(lesson.id));
  const photos = Array.isArray(lesson.photo_urls) ? lesson.photo_urls : [];
  const attachments = Array.isArray(lesson.attachments) ? lesson.attachments : [];
  const hasHw = hasHomeworkContent(lesson);

  return `
    <div class="lesson-card ${isDone ? 'is-done' : ''}">
      <div class="lesson-body">
        <div class="lesson-head">
          <div class="lesson-subject">${esc(lesson.subject)}</div>
          <button type="button" class="btn sm secondary" data-go-day="${lesson.day_of_week}">
            ${esc(day?.short || '')} · ${lesson.lesson_number} ур.
          </button>
        </div>
        ${lesson.homework ? `<div class="lesson-hw">${linkifyText(lesson.homework)}</div>` : ''}
        ${photos.length ? `
          <div class="photos-grid">
            ${photos.map((url, idx) => `
              <button type="button" class="photo-thumb" data-ov-photo-lesson="${lesson.id}" data-ov-photo-idx="${idx}">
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
      ${hasHw ? `
        <div class="lesson-actions-col">
          <button type="button" class="check-circle ${isDone ? 'checked' : ''}" data-ov-toggle="${lesson.id}" aria-label="Отметить выполненным">
            ${ICON.check}
          </button>
        </div>
      ` : ''}
    </div>
  `;
}

function renderRequestCard(req, state, admin) {
  const day = DAYS.find(d => d.id === req.day_of_week);
  const author = getMemberName(req.user_id);
  const canDelete = admin || (req.user_id === state.user?.id && req.status === 'pending');

  return `
    <div class="req-card">
      <div class="req-top">
        <strong>${esc(day?.full || req.subject)}</strong>
        <span class="status-pill ${esc(req.status)}">${esc(STATUS_LABELS[req.status] || req.status)}</span>
      </div>
      <div class="list-row-sub">От: ${esc(author)}</div>
      ${req.comment ? `<div style="font-size:14px;">${esc(req.comment)}</div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:2px;">
        <button type="button" class="btn sm secondary" data-go-day="${req.day_of_week}">К дню</button>
        ${admin && req.status === 'pending' ? `
          <button type="button" class="btn sm tinted" data-req-status="in_progress" data-req-id="${req.id}">Принять</button>
        ` : ''}
        ${admin && req.status !== 'done' ? `
          <button type="button" class="btn sm" data-req-status="done" data-req-id="${req.id}">Готово</button>
        ` : ''}
        ${canDelete ? `
          <button type="button" class="btn sm danger" data-req-del="${req.id}">Удалить</button>
        ` : ''}
      </div>
    </div>
  `;
}

function bindLessonActions(target, state) {
  target.querySelectorAll('[data-go-day]').forEach(btn => {
    btn.addEventListener('click', () => {
      setState({
        selectedDay: Number(btn.getAttribute('data-go-day')),
        activeTab: 'diary'
      });
    });
  });

  target.querySelectorAll('[data-ov-toggle]').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await toggleLessonCompletion(Number(btn.getAttribute('data-ov-toggle')));
      } catch (err) {
        showToast('Не удалось обновить отметку');
      }
    });
  });

  target.querySelectorAll('[data-ov-photo-lesson]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = Number(btn.getAttribute('data-ov-photo-lesson'));
      const idx = Number(btn.getAttribute('data-ov-photo-idx')) || 0;
      const l = state.lessons.find(x => x.id === id);
      if (l?.photo_urls?.length) openLightbox(l.photo_urls, idx);
    });
  });
}

function bindRequestActions(target) {
  target.querySelectorAll('[data-go-day]').forEach(btn => {
    btn.addEventListener('click', () => {
      setState({
        selectedDay: Number(btn.getAttribute('data-go-day')),
        activeTab: 'diary'
      });
    });
  });

  target.querySelectorAll('[data-req-status]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-req-id'));
      const st = btn.getAttribute('data-req-status');
      try {
        await updateRequestStatus(id, st);
        showToast(`Статус: ${STATUS_LABELS[st] || st}`);
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  target.querySelectorAll('[data-req-del]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-req-del'));
      const ok = await confirmDialog({
        title: 'Удалить запрос',
        message: 'Удалить этот запрос ДЗ?',
        confirmText: 'Удалить',
        danger: true
      });
      if (!ok) return;
      try {
        await deleteHomeworkRequest(id);
        showToast('Запрос удалён');
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}
