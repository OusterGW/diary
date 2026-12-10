import { esc, getSmartDefaultDay } from './config.js';
import { applyTheme, getState, isAdmin, setState, subscribe } from './state/store.js';
import { getDb } from './services/supabase.js';
import { loadOrCreateProfile, updatePassword } from './services/auth.js';
import { loadBellSchedule, loadDiaryData } from './services/diary.js';
import { loadMembers } from './services/members.js';
import { loadRequests, startRealtimeSubscriptions, stopRealtimeSubscriptions } from './services/requests.js';
import { bindServiceWorkerNavigation, ensureServiceWorker, refreshPushStatus } from './services/push.js';
import { renderAuthView } from './views/authView.js';
import { openAdminAddMenu, openDayActionsMenu, renderDiaryView } from './views/diaryView.js';
import { renderOverviewView } from './views/overviewView.js';
import { renderProfileView } from './views/profileView.js';
import { ICON } from './components/icons.js';
import { openSheet } from './components/sheet.js';
import { showToast } from './components/toast.js';

const rootEl = document.getElementById('app');
let prevRenderedTab = null;
let prevOnlyUndone = null;
let prevOverviewFilter = null;

function applyDeepLinkParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    const dayParam = Number(params.get('day'));
    const pageParam = params.get('page');
    const patch = {};
    if (dayParam >= 1 && dayParam <= 5) patch.selectedDay = dayParam;
    if (pageParam === 'requests') {
      patch.activeTab = 'overview';
      patch.overviewFilter = 'requests';
    } else if (pageParam === 'hw' || pageParam === 'diary') {
      patch.activeTab = 'diary';
    } else if (pageParam === 'profile' || pageParam === 'members') {
      patch.activeTab = 'profile';
    }
    if (Object.keys(patch).length) setState(patch);
  } catch (e) {}
}

function renderApp() {
  const state = getState();

  if (state.booting) {
    rootEl.innerHTML = `
      <div class="splash-screen">
        <img src="icon.png" class="splash-icon" alt="Diary" onerror="this.style.display='none'" />
        <div class="splash-title">Diary</div>
        <div class="spinner" aria-label="Загрузка"></div>
      </div>
    `;
    return;
  }

  if (!state.user) {
    renderAuthView(rootEl);
    return;
  }

  const admin = isAdmin();
  const pendingReqs = state.requests.filter(r => r.status !== 'done').length;

  rootEl.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <div class="topbar-title-group">
            <img src="icon.png" class="topbar-icon" alt="" onerror="this.style.display='none'" />
            <span class="topbar-brand">Diary</span>
            ${state.studentPreview ? '<span class="topbar-pill">Режим ученика</span>' : ''}
          </div>
          <div class="topbar-actions">
            ${state.activeTab === 'diary' && state.studentPreview ? `
              <button type="button" id="exitPreviewBtn" class="btn sm tinted">Вернуть админа</button>
            ` : ''}
            ${state.activeTab === 'diary' && admin ? `
              <button type="button" id="topbarMoreBtn" class="icon-btn" aria-label="Действия дня">
                ${ICON.more}
              </button>
              <button type="button" id="topbarAddBtn" class="icon-btn primary" aria-label="Добавить">
                ${ICON.plus}
              </button>
            ` : ''}
          </div>
        </div>
      </header>

      <main class="main-content">
        ${!state.online ? `
          <div class="offline-pill">Офлайн-режим · показаны сохранённые данные</div>
        ` : ''}
        <div id="tabContent"></div>
      </main>

      <div class="tabbar-wrap">
        <nav class="tabbar" aria-label="Навигация">
          <button type="button" class="tab-btn ${state.activeTab === 'diary' ? 'active' : ''}" data-tab="diary">
            ${ICON.diary}
            <span>Дневник</span>
          </button>
          <button type="button" class="tab-btn ${state.activeTab === 'overview' ? 'active' : ''}" data-tab="overview">
            ${ICON.overview}
            <span>Обзор</span>
            ${admin && pendingReqs > 0 ? `<span class="tab-badge">${pendingReqs}</span>` : ''}
          </button>
          <button type="button" class="tab-btn ${state.activeTab === 'profile' ? 'active' : ''}" data-tab="profile">
            ${ICON.profile}
            <span>Профиль</span>
          </button>
        </nav>
      </div>
    </div>
  `;

  const tabContainer = rootEl.querySelector('#tabContent');
  const shouldAnimate = (prevRenderedTab !== null && state.activeTab !== prevRenderedTab)
    || (state.activeTab === 'diary' && prevOnlyUndone !== null && state.onlyUndone !== prevOnlyUndone)
    || (state.activeTab === 'overview' && prevOverviewFilter !== null && state.overviewFilter !== prevOverviewFilter);
  if (shouldAnimate) tabContainer.classList.add('view-enter');
  prevRenderedTab = state.activeTab;
  prevOnlyUndone = state.onlyUndone;
  prevOverviewFilter = state.overviewFilter;

  if (state.activeTab === 'diary') renderDiaryView(tabContainer);
  else if (state.activeTab === 'overview') renderOverviewView(tabContainer);
  else renderProfileView(tabContainer);

  rootEl.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      setState({ activeTab: btn.getAttribute('data-tab') });
    });
  });

  rootEl.querySelector('#topbarAddBtn')?.addEventListener('click', openAdminAddMenu);
  rootEl.querySelector('#topbarMoreBtn')?.addEventListener('click', openDayActionsMenu);
  rootEl.querySelector('#exitPreviewBtn')?.addEventListener('click', () => {
    setState({ studentPreview: false });
  });
}

async function handleAuthenticatedUser(user) {
  setState({ user, booting: false });
  try {
    const profile = await loadOrCreateProfile(user);
    setState({ profile });
  } catch (e) {}

  await Promise.allSettled([
    loadBellSchedule(),
    loadDiaryData(),
    loadMembers(),
    loadRequests(),
    refreshPushStatus()
  ]);

  const urlHasDay = new URLSearchParams(window.location.search).has('day');
  if (!urlHasDay) {
    setState({ selectedDay: getSmartDefaultDay(getState().lessons) });
  }

  startRealtimeSubscriptions();
}

async function bootstrap() {
  applyTheme(getState().theme);
  applyDeepLinkParams();

  subscribe(() => {
    renderApp();
  });
  renderApp();

  window.addEventListener('online', () => {
    setState({ online: true });
    if (getState().user) {
      loadDiaryData({ silent: true }).catch(() => {});
      loadRequests();
    }
  });
  window.addEventListener('offline', () => setState({ online: false }));

  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getState().theme === 'auto') applyTheme('auto');
  });

  bindServiceWorkerNavigation(data => {
    const patch = {};
    if (data.day && Number(data.day) >= 1 && Number(data.day) <= 5) {
      patch.selectedDay = Number(data.day);
    }
    if (data.page === 'requests') {
      patch.activeTab = 'overview';
      patch.overviewFilter = 'requests';
    } else if (data.page === 'hw' || data.page === 'diary') {
      patch.activeTab = 'diary';
    }
    if (Object.keys(patch).length) setState(patch);
  });

  ensureServiceWorker();

  try {
    const db = await getDb();
    const { data: { session } } = await db.auth.getSession();
    if (session?.user) {
      await handleAuthenticatedUser(session.user);
    } else {
      setState({ user: null, booting: false });
    }

    db.auth.onAuthStateChange(async (event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        if (session?.user && getState().user?.id !== session.user.id) {
          await handleAuthenticatedUser(session.user);
        }
        openSheet({
          title: 'Новый пароль',
          bodyHtml: `
            <form id="pwRecoveryForm" class="stack">
              <div class="field">
                <label for="newPwInput">Придумайте новый пароль</label>
                <input id="newPwInput" class="input" type="password" minlength="6" placeholder="Минимум 6 символов" required />
              </div>
              <button type="submit" class="btn">Сохранить пароль</button>
            </form>
          `,
          onMount(panel, close) {
            panel.querySelector('#pwRecoveryForm').addEventListener('submit', async e => {
              e.preventDefault();
              try {
                await updatePassword(panel.querySelector('#newPwInput').value);
                close();
                showToast('Пароль обновлён');
              } catch (err) {
                showToast(err.message);
              }
            });
          }
        });
        return;
      }
      if (event === 'SIGNED_OUT' || !session?.user) {
        await stopRealtimeSubscriptions();
        setState({ user: null, profile: null, booting: false });
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        if (getState().user?.id !== session.user.id) {
          await handleAuthenticatedUser(session.user);
        }
      }
    });
  } catch (err) {
    setState({ booting: false });
    rootEl.innerHTML = `
      <div class="splash-screen">
        <div class="splash-title">Ошибка запуска</div>
        <p style="color:var(--text-secondary);text-align:center;max-width:320px;">${esc(err.message)}</p>
        <button type="button" id="retryBootBtn" class="btn sm">Повторить</button>
      </div>
    `;
    rootEl.querySelector('#retryBootBtn')?.addEventListener('click', () => location.reload());
  }
}

bootstrap();
