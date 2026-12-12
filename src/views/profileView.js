import {
  APP_VERSION,
  AVATAR_COLORS,
  computeLessonTimesFromBellSchedule,
  esc,
  getBellScheduleConfig
} from '../config.js';
import { applyTheme, getState, isRealAdmin, isSuperAdmin } from '../state/store.js';
import { signOutAccount } from '../services/auth.js';
import { saveBellSchedule } from '../services/diary.js';
import { getAvatarColor, updateMemberRole, updateMyProfile } from '../services/members.js';
import { disablePushNotifications, enablePushNotifications } from '../services/push.js';
import { stopRealtimeSubscriptions } from '../services/requests.js';
import { confirmDialog, openSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';

const ROLE_LABELS = {
  user: 'Ученик',
  admin: 'Админ',
  super_admin: 'Главный админ'
};

function renderAvatarHtml(profile, small = false) {
  const name = profile?.full_name || 'Ученик';
  const initial = esc(name.trim().charAt(0).toUpperCase() || '?');
  const color = getAvatarColor(profile);
  const cls = small ? 'avatar sm' : 'avatar';
  if (profile?.avatar_url) {
    return `<div class="${cls}"><img src="${esc(profile.avatar_url)}" alt="${esc(name)}" /></div>`;
  }
  return `<div class="${cls}" style="background:${esc(color)}">${initial}</div>`;
}

export function renderProfileView(container) {
  const state = getState();
  const profile = state.profile;
  const superAdmin = isSuperAdmin();
  const realAdmin = isRealAdmin(profile);

  container.innerHTML = `
    <div class="large-title-row">
      <h1 class="large-title">Профиль</h1>
    </div>

    <div class="profile-hero">
      ${renderAvatarHtml(profile)}
      <div class="list-row-main">
        <div class="list-row-title" style="font-size:17px;font-weight:700;">
          ${esc(profile?.full_name || 'Ученик')}
        </div>
        <div class="list-row-sub">${esc(state.user?.email || '')}</div>
        <div style="margin-top:6px;">
          <span class="role-pill ${esc(profile?.role || 'user')}">
            ${esc(ROLE_LABELS[profile?.role] || 'Ученик')}
          </span>
        </div>
      </div>
      <button type="button" id="editProfileBtn" class="btn sm tinted">Изменить</button>
    </div>

    <div class="group-title">Оформление и уведомления</div>
    <div class="grouped-list">
      <div class="list-row">
        <div class="list-row-main">
          <div class="list-row-title">Тема</div>
        </div>
        <div class="segmented" style="width:210px;">
          <button type="button" class="seg-btn ${state.theme === 'auto' ? 'active' : ''}" data-theme-val="auto">Авто</button>
          <button type="button" class="seg-btn ${state.theme === 'light' ? 'active' : ''}" data-theme-val="light">Светлая</button>
          <button type="button" class="seg-btn ${state.theme === 'dark' ? 'active' : ''}" data-theme-val="dark">Тёмная</button>
        </div>
      </div>

      <div class="list-row">
        <div class="list-row-main">
          <div class="list-row-title">Push-уведомления</div>
          <div class="list-row-sub">
            ${!state.pushSupported
              ? 'На iPhone откройте с экрана «Домой»'
              : state.pushEnabled
                ? 'Включены для этого устройства'
                : 'Новое ДЗ и ответы на запросы'}
          </div>
        </div>
        <button
          type="button"
          id="pushToggleSwitch"
          class="ios-switch ${state.pushEnabled ? 'on' : ''}"
          aria-pressed="${state.pushEnabled}"
          ${!state.pushSupported ? 'disabled' : ''}
        ></button>
      </div>
    </div>

    ${realAdmin && superAdmin ? `
      <div class="group-title">Администрирование</div>
      <div class="grouped-list">
        <button type="button" id="openBellScheduleBtn" class="list-row" style="width:100%;text-align:left;">
          <div class="list-row-main">
            <div class="list-row-title">Расписание звонков</div>
            <div class="list-row-sub">Начало, длительность уроков и перемены</div>
          </div>
          <span style="color:var(--text-tertiary);">›</span>
        </button>
      </div>
    ` : ''}

    <div class="group-title">Класс · ${state.members.length}</div>
    <div class="grouped-list">
      ${state.members.map(m => `
        <div class="list-row">
          ${renderAvatarHtml(m, true)}
          <div class="list-row-main">
            <div class="list-row-title">
              ${esc(m.full_name || 'Ученик')}
              ${m.id === state.user?.id ? ' <span style="color:var(--text-tertiary);font-size:12px;">(Вы)</span>' : ''}
            </div>
            <div class="list-row-sub">${esc(ROLE_LABELS[m.role] || 'Ученик')}</div>
          </div>
          ${superAdmin && m.id !== state.user?.id ? `
            <select class="select" style="width:auto;padding:6px 10px;font-size:13px;" data-member-role="${m.id}">
              <option value="user" ${m.role === 'user' ? 'selected' : ''}>Ученик</option>
              <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Админ</option>
              <option value="super_admin" ${m.role === 'super_admin' ? 'selected' : ''}>Гл. админ</option>
            </select>
          ` : ''}
        </div>
      `).join('')}
    </div>

    <div style="margin-top:20px;" class="stack">
      <button type="button" id="signOutBtn" class="btn danger">Выйти из аккаунта</button>
      <div style="text-align:center;font-size:12px;color:var(--text-tertiary);">
        Diary v${APP_VERSION} · Дневник класса
      </div>
    </div>
  `;

  container.querySelector('#editProfileBtn')?.addEventListener('click', () => {
    openEditProfileSheet(profile);
  });

  container.querySelectorAll('[data-theme-val]').forEach(btn => {
    btn.addEventListener('click', () => {
      applyTheme(btn.getAttribute('data-theme-val'));
    });
  });

  container.querySelector('#pushToggleSwitch')?.addEventListener('click', async btnEv => {
    const btn = btnEv.currentTarget;
    btn.disabled = true;
    try {
      if (state.pushEnabled) {
        await disablePushNotifications();
        showToast('Уведомления отключены');
      } else {
        await enablePushNotifications();
        showToast('Уведомления включены');
      }
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  container.querySelector('#openBellScheduleBtn')?.addEventListener('click', openBellScheduleSheet);

  container.querySelectorAll('[data-member-role]').forEach(sel => {
    sel.addEventListener('change', async () => {
      const targetId = sel.getAttribute('data-member-role');
      const nextRole = sel.value;
      try {
        await updateMemberRole(targetId, nextRole);
        showToast('Роль обновлена');
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  container.querySelector('#signOutBtn')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Выйти из аккаунта',
      message: 'Вы уверены, что хотите выйти?',
      confirmText: 'Выйти',
      danger: true
    });
    if (!ok) return;
    await stopRealtimeSubscriptions();
    await signOutAccount(() => disablePushNotifications());
  });
}

function openEditProfileSheet(profile) {
  let selectedColor = getAvatarColor(profile);
  let selectedFile = null;
  let removeAvatar = false;

  openSheet({
    title: 'Редактировать профиль',
    bodyHtml: `
      <form id="editProfileForm" class="stack">
        <div class="field">
          <label for="profNameInput">Имя</label>
          <input id="profNameInput" class="input" type="text" value="${esc(profile?.full_name || '')}" required />
        </div>

        <div class="field">
          <label>Фото профиля</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <label class="btn sm tinted" style="cursor:pointer;">
              <span>Выбрать фото</span>
              <input id="profAvatarFile" type="file" accept="image/*" class="hidden" />
            </label>
            ${profile?.avatar_url ? `
              <button type="button" id="profRemoveAvatarBtn" class="btn sm danger">Удалить фото</button>
            ` : ''}
          </div>
          <div id="profFileNote" class="list-row-sub"></div>
        </div>

        <div class="field">
          <label>Цвет аватара</label>
          <div class="color-swatches">
            ${AVATAR_COLORS.map(c => `
              <button type="button" class="color-swatch ${c === selectedColor ? 'active' : ''}" data-swatch="${c}" style="background:${c};" aria-label="Цвет ${c}"></button>
            `).join('')}
          </div>
        </div>

        <button type="submit" id="saveProfBtn" class="btn">Сохранить</button>
      </form>
    `,
    onMount(panel, close) {
      panel.querySelectorAll('[data-swatch]').forEach(sw => {
        sw.addEventListener('click', () => {
          selectedColor = sw.getAttribute('data-swatch');
          panel.querySelectorAll('[data-swatch]').forEach(s => s.classList.toggle('active', s === sw));
        });
      });

      panel.querySelector('#profAvatarFile')?.addEventListener('change', e => {
        const f = e.target.files?.[0] || null;
        selectedFile = f;
        removeAvatar = false;
        panel.querySelector('#profFileNote').textContent = f ? `Выбран файл: ${f.name}` : '';
      });

      panel.querySelector('#profRemoveAvatarBtn')?.addEventListener('click', () => {
        selectedFile = null;
        removeAvatar = true;
        panel.querySelector('#profFileNote').textContent = 'Фото будет удалено';
      });

      panel.querySelector('#editProfileForm').addEventListener('submit', async e => {
        e.preventDefault();
        const btn = panel.querySelector('#saveProfBtn');
        btn.disabled = true;
        try {
          await updateMyProfile({
            full_name: panel.querySelector('#profNameInput').value,
            avatar_color: selectedColor,
            avatarFile: selectedFile,
            removeAvatar
          });
          close();
          showToast('Профиль обновлён');
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      });
    }
  });
}

function openBellScheduleSheet() {
  const cfg = getBellScheduleConfig();
  let draft = { ...cfg, breaks: [...cfg.breaks] };

  openSheet({
    title: 'Расписание звонков',
    bodyHtml: `
      <form id="bellForm" class="stack">
        <div class="field">
          <label for="bellStart">Начало 1-го урока</label>
          <input id="bellStart" class="input" type="time" value="${esc(draft.firstStart)}" />
        </div>
        <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px;">
          <div class="field">
            <label for="bellDur">Урок (мин)</label>
            <input id="bellDur" class="input" type="number" min="15" max="90" value="${draft.lessonDuration}" />
          </div>
          <div class="field">
            <label for="bellCount">Количество уроков</label>
            <input id="bellCount" class="input" type="number" min="4" max="12" value="${draft.lessonCount}" />
          </div>
        </div>
        <div id="bellPreviewList" class="grouped-list"></div>
        <button type="submit" id="bellSaveBtn" class="btn">Сохранить для класса</button>
      </form>
    `,
    onMount(panel, close) {
      const previewEl = panel.querySelector('#bellPreviewList');
      const syncBreaksLength = count => {
        const needed = Math.max(1, count - 1);
        while (draft.breaks.length < needed) draft.breaks.push(10);
        if (draft.breaks.length > needed) draft.breaks = draft.breaks.slice(0, needed);
      };

      const refreshTimesOnly = () => {
        const times = computeLessonTimesFromBellSchedule(draft);
        previewEl.querySelectorAll('[data-bell-time]').forEach(el => {
          const num = Number(el.getAttribute('data-bell-time'));
          el.textContent = times[num] || '';
        });
      };

      const renderPreview = () => {
        syncBreaksLength(draft.lessonCount);
        const times = computeLessonTimesFromBellSchedule(draft);
        const rows = [];
        for (let n = 1; n <= draft.lessonCount; n++) {
          rows.push(`
            <div class="list-row" style="min-height:40px;padding:8px 12px;">
              <span class="list-row-title">${n} урок</span>
              <span class="list-row-sub tabular" data-bell-time="${n}">${esc(times[n] || '')}</span>
            </div>
          `);
          if (n < draft.lessonCount) {
            const brIdx = n - 1;
            const brVal = draft.breaks[brIdx] ?? 10;
            rows.push(`
              <div class="list-row bell-break-row">
                <span class="list-row-sub">Перемена после ${n}-го</span>
                <div class="bell-break-input-wrap">
                  <input type="number" class="bell-break-input tabular" min="0" max="60" value="${brVal}" data-break-idx="${brIdx}" aria-label="Перемена после ${n}-го урока" />
                  <span class="list-row-sub">мин</span>
                </div>
              </div>
            `);
          }
        }
        previewEl.innerHTML = rows.join('');

        previewEl.querySelectorAll('[data-break-idx]').forEach(inp => {
          inp.addEventListener('input', e => {
            const idx = Number(e.target.getAttribute('data-break-idx'));
            const val = Number(e.target.value);
            draft.breaks[idx] = Number.isFinite(val) ? Math.min(60, Math.max(0, Math.round(val))) : 0;
            refreshTimesOnly();
          });
        });
      };
      renderPreview();

      panel.querySelector('#bellStart').addEventListener('input', e => {
        draft.firstStart = e.target.value;
        refreshTimesOnly();
      });
      panel.querySelector('#bellDur').addEventListener('input', e => {
        draft.lessonDuration = Number(e.target.value) || 40;
        refreshTimesOnly();
      });
      panel.querySelector('#bellCount').addEventListener('input', e => {
        draft.lessonCount = Math.min(12, Math.max(4, Number(e.target.value) || 8));
        renderPreview();
      });

      panel.querySelector('#bellForm').addEventListener('submit', async e => {
        e.preventDefault();
        const btn = panel.querySelector('#bellSaveBtn');
        btn.disabled = true;
        try {
          await saveBellSchedule(draft);
          close();
          showToast('Расписание звонков сохранено');
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      });
    }
  });
}
