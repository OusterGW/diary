const SMART_DAY_SWITCH_OFFSET_MIN = 30;
const FALLBACK_AFTER_SCHOOL_MIN = 15 * 60 + 30;
let lessonsCache = [];

function getTodayWeekday() {
  const d = new Date().getDay();
  return (d >= 1 && d <= 5) ? d : 1;
}

function getLastActiveLessonEndMinutes(dayId, lessonsSource = null) {
  const source = Array.isArray(lessonsSource)
    ? lessonsSource
    : (lessonsCache.length
      ? lessonsCache.filter(l => Number(l.day_of_week) === Number(dayId))
      : (typeof DEFAULT_BASE_SCHEDULE !== 'undefined' && Array.isArray(DEFAULT_BASE_SCHEDULE[dayId])
        ? DEFAULT_BASE_SCHEDULE[dayId]
        : []));

  let maxEndMin = null;
  for (const l of source) {
    if (!l || l.is_cancelled || isWindowLesson(l)) continue;
    const timeStr = l.lesson_time || (typeof LESSON_TIMES !== 'undefined' ? LESSON_TIMES[l.lesson_number] : '');
    const range = typeof parseLessonTimeRange === 'function' ? parseLessonTimeRange(timeStr) : null;
    if (range && (maxEndMin === null || range.endMin > maxEndMin)) {
      maxEndMin = range.endMin;
    }
  }
  return maxEndMin;
}

function getSmartDefaultDay(nowDate = new Date(), lessonsSource = null) {
  const now = nowDate instanceof Date ? nowDate : new Date();
  const dow = now.getDay(); // 0 = Вс, 1 = Пн, ..., 5 = Пт, 6 = Сб
  if (dow === 0 || dow === 6) return 1;

  const minutes = now.getHours() * 60 + now.getMinutes();
  const lastEndMin = getLastActiveLessonEndMinutes(dow, lessonsSource);
  const switchAtMin = lastEndMin !== null
    ? (lastEndMin + SMART_DAY_SWITCH_OFFSET_MIN)
    : FALLBACK_AFTER_SCHOOL_MIN;

  if (minutes >= switchAtMin) {
    return dow === 5 ? 1 : dow + 1;
  }
  return dow;
}

const LESSON_FILES_BUCKET = 'lesson-files';
const MAX_LESSON_FILE_MB = 25;

let selectedDay = getSmartDefaultDay();
let editorType = 'lesson';
let completedSet = new Set();
let daysInitialized = false;
let suppressNextClick = false;
let editingPhotos = [];
let pendingFiles = [];
let editingAttachments = [];

function isWindowLesson(l) {
  const s = (l?.subject || '').trim().toLowerCase();
  return s === 'нет урока' || s === 'окно';
}

function formatFileSize(bytes = 0) {
  if (!bytes) return '';
  if (bytes < 1024) return bytes + ' Б';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' КБ';
  return (bytes / (1024 * 1024)).toFixed(1) + ' МБ';
}

function getFileExtLabel(filename = '') {
  const parts = filename.split('.');
  if (parts.length < 2) return 'FILE';
  return parts.pop().toUpperCase().slice(0, 4);
}

let daySwipeInitialized = false;

function initDaysBar() {
  if (!daysInitialized) {
    const bar = document.getElementById('daysBar');
    DAYS.forEach(d => {
      const btn = document.createElement('button');
      btn.className = 'day-btn';
      btn.dataset.day = d.id;
      btn.innerHTML = `<span class="day-label">${d.short}</span><span class="day-req-dot hidden"></span>`;
      btn.onclick = () => selectDay(d.id);
      bar.appendChild(btn);
    });
    daysInitialized = true;
  }
  initDaySwipeGestures();
}

function getTargetDayByDelta(delta) {
  const len = DAYS.length;
  if (!len) return null;
  const curIdx = DAYS.findIndex(d => d.id === selectedDay);
  const baseIdx = curIdx >= 0 ? curIdx : 0;
  const nextIdx = ((baseIdx + delta) % len + len) % len;
  return DAYS[nextIdx] || null;
}

function stepDay(delta) {
  const nextDay = getTargetDayByDelta(delta);
  if (!nextDay || nextDay.id === selectedDay) return;
  selectDay(nextDay.id, delta > 0 ? 'day-slide-next' : 'day-slide-prev', { wrap: true });
}

let finalizeDaySwipeRef = null;

function initDaySwipeGestures() {
  if (daySwipeInitialized) return;
  const pageHw = document.getElementById('pageHw');
  if (!pageHw) return;
  daySwipeInitialized = true;

  let tracking = false;
  let lockedAxis = null;
  let startX = 0;
  let startY = 0;
  let lastDx = 0;
  let lastDy = 0;
  let startTime = 0;
  let previewEl = null;
  let swipeBadgeEl = null;
  let previewDir = 0;
  let previewDayId = null;
  let swipeFinishTimer = null;
  let swipeBounceTimer = null;
  let pendingSwipeRender = false;
  let ribbonTouchActive = false;
  let deferredSwipeFinalize = false;
  let ribbonScrollIdleTimer = null;
  let activeRibbonEl = null;
  const SWIPE_PANEL_GAP = 144;
  const SWIPE_DEPTH_GAP = 52;
  const SWIPE_BADGE_SIZE = 38;

  const isSwipeDepthEnabled = () => (
    document.documentElement?.getAttribute('data-swipe-depth') === 'on'
    && document.documentElement?.getAttribute('data-anim-master') !== 'off'
  );
  const getSwipeGap = () => (isSwipeDepthEnabled() ? SWIPE_DEPTH_GAP : SWIPE_PANEL_GAP);

  const unlockWrapHeight = () => {
    const wrap = document.getElementById('lessonsSwipeWrap');
    if (wrap && wrap.style) wrap.style.minHeight = '';
  };

  const lockWrapHeight = (extraH = 0) => {
    const wrap = document.getElementById('lessonsSwipeWrap');
    const list = document.getElementById('lessonsList');
    if (!wrap || !wrap.style || !list) return;
    const h = Math.max(list.offsetHeight || 0, extraH || 0);
    if (h > 0) wrap.style.minHeight = `${h}px`;
  };

  const removePreviewEl = () => {
    if (previewEl) {
      previewEl.remove?.();
      previewEl = null;
    }
    if (swipeBadgeEl) {
      swipeBadgeEl.remove?.();
      swipeBadgeEl = null;
    }
    previewDir = 0;
    previewDayId = null;
  };

  let scheduleDeferredFinalize = () => {};
  const onActiveRibbonScroll = () => {
    if (!ribbonTouchActive && deferredSwipeFinalize) {
      scheduleDeferredFinalize();
    }
  };
  const detachRibbonScrollListener = () => {
    if (activeRibbonEl && typeof activeRibbonEl.removeEventListener === 'function') {
      activeRibbonEl.removeEventListener('scroll', onActiveRibbonScroll);
    }
    activeRibbonEl = null;
  };

  const finalizePendingSwipe = (renderNow = true, opts = {}) => {
    if (!opts.force && renderNow && pendingSwipeRender && ribbonTouchActive) {
      deferredSwipeFinalize = true;
      return;
    }
    clearTimeout(swipeFinishTimer);
    swipeFinishTimer = null;
    clearTimeout(swipeBounceTimer);
    swipeBounceTimer = null;
    clearTimeout(ribbonScrollIdleTimer);
    ribbonScrollIdleTimer = null;
    deferredSwipeFinalize = false;
    detachRibbonScrollListener();

    const hadPending = pendingSwipeRender || Boolean(previewEl);
    pendingSwipeRender = false;
    const compactDay = document.documentElement?.getAttribute('data-compact-day') === 'on';

    const list = document.getElementById('lessonsList');
    if (list) {
      if (renderNow && hadPending) list.classList.add('swipe-settling');
      list.classList.remove('swipe-active', 'swipe-exiting');
      list.style.removeProperty('transition');
      list.style.transform = '';
      list.style.filter = '';
      list.style.opacity = '';
    }
    if (renderNow && hadPending) {
      const canPromotePreview = Boolean(
        list
        && previewEl
        && previewDayId === selectedDay
        && typeof list.replaceChildren === 'function'
        && previewEl.childNodes
        && previewEl.childNodes.length
      );
      if (canPromotePreview) {
        const prevRibbon = previewEl.querySelector?.('.day-photo-ribbon');
        const savedScrollLeft = prevRibbon ? (prevRibbon.scrollLeft || 0) : 0;
        list.replaceChildren(...previewEl.childNodes);
        list.classList.toggle('inline-photos-mode', inlinePhotosExpanded);
        list.querySelectorAll?.('.lesson-card[data-has-photos="1"]')?.forEach(card => {
          card.classList.toggle('photos-open', inlinePhotosExpanded);
        });
        list.querySelector?.('.day-photo-ribbon-wrap')?.classList?.toggle('photos-open', inlinePhotosExpanded);
        const promotedRibbon = list.querySelector?.('.day-photo-ribbon');
        if (promotedRibbon && savedScrollLeft > 0) {
          promotedRibbon.scrollLeft = savedScrollLeft;
        }
        if (inlinePhotosExpanded && !compactDay) bindInlinePhotosInContainer(list);
        if (typeof updateInlinePhotosBar === 'function') updateInlinePhotosBar();
        if (typeof isAdmin === 'function' && isAdmin()) attachDragHandlers();
        lastLiveLessonSig = getTodayLiveSignature(new Date());
      } else {
        renderLessons();
      }
    }
    removePreviewEl();
    unlockWrapHeight();
    if (list && renderNow && hadPending) {
      setTimeout(() => list.classList.remove('swipe-settling'), 120);
    }
  };
  scheduleDeferredFinalize = () => {
    clearTimeout(ribbonScrollIdleTimer);
    ribbonScrollIdleTimer = setTimeout(() => {
      ribbonScrollIdleTimer = null;
      if (!ribbonTouchActive && deferredSwipeFinalize) {
        deferredSwipeFinalize = false;
        finalizePendingSwipe(true, { force: true });
      }
    }, 140);
  };
  finalizeDaySwipeRef = finalizePendingSwipe;

  const computePreviewTopOffset = (list, preview) => {
    if (typeof window === 'undefined' || !list || !preview) return 0;
    const scrollY = window.scrollY || 0;
    if (scrollY <= 0) return 0;
    const docH = document.documentElement?.scrollHeight || document.body?.scrollHeight || 0;
    const vh = window.innerHeight || 0;
    const listH = list.offsetHeight || 0;
    const previewH = preview.offsetHeight || 0;
    if (!docH || !vh || !previewH || previewH >= listH) return 0;
    const estNewDocH = Math.max(0, docH - listH) + previewH;
    const maxNewScrollY = Math.max(0, estNewDocH - vh);
    return Math.max(0, Math.round(scrollY - maxNewScrollY));
  };

  const createPreviewForDir = (dir, wrap, list, dragX, wrapW) => {
    removePreviewEl();
    const targetDay = getTargetDayByDelta(dir);
    if (!targetDay || typeof document.createElement !== 'function' || !wrap) return false;

    previewDir = dir;
    previewDayId = targetDay.id;
    previewEl = document.createElement('div');
    previewEl.className = 'lesson-list lessons-swipe-preview';
    previewEl.setAttribute('aria-hidden', 'true');
    previewEl.innerHTML = renderLessonsHtmlForDay(previewDayId, new Date(), true);
    if (inlinePhotosExpanded && document.documentElement?.getAttribute('data-compact-day') !== 'on') {
      bindInlinePhotosInContainer(previewEl);
    }

    const gap = getSwipeGap();
    const baseOff = dir > 0 ? (wrapW + gap) : -(wrapW + gap);
    previewEl.style.transition = 'none';
    if (isSwipeDepthEnabled()) {
      previewEl.style.transform = `translate3d(${baseOff + dragX}px, 0, 0) scale(0.86)`;
      previewEl.style.filter = 'blur(8px)';
      previewEl.style.opacity = '0.55';
    } else {
      previewEl.style.transform = `translate3d(${baseOff + dragX}px, 0, 0)`;
    }
    wrap.appendChild(previewEl);

    const topOff = computePreviewTopOffset(list, previewEl);
    if (topOff > 0) {
      previewEl.style.top = `${topOff}px`;
    }
    lockWrapHeight(topOff + (previewEl.offsetHeight || 0));

    swipeBadgeEl = document.createElement('div');
    swipeBadgeEl.className = 'lessons-swipe-badge';
    swipeBadgeEl.setAttribute('aria-hidden', 'true');
    swipeBadgeEl.innerHTML = getBadgeArrowSvg(dir);
    wrap.appendChild(swipeBadgeEl);

    // Фиксируем геометрию и слой предпросмотра до запуска CSS-перехода (iOS WebKit)
    void previewEl.offsetWidth;
    return true;
  };

  const getBadgeArrowSvg = (dir) => {
    // dir > 0: свайп влево -> переход на следующий день справа (стрелка →)
    // dir < 0: свайп вправо -> переход на предыдущий день слева (стрелка ←)
    return dir > 0
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>';
  };

  const positionSwipeBadge = (dragX, wrapW, dir, animateEase = '', targetScale = null, targetOpacity = null) => {
    if (!swipeBadgeEl) return;
    const gap = getSwipeGap();
    const gapCenterX = dir > 0
      ? (wrapW + dragX + gap / 2)
      : (dragX - gap / 2);
    const leftX = gapCenterX - SWIPE_BADGE_SIZE / 2;
    const rawProg = Math.min(1, Math.abs(dragX) / 96);
    const scale = targetScale !== null ? targetScale : (0.34 + rawProg * 0.78);
    const opacity = targetOpacity !== null ? targetOpacity : (0.28 + rawProg * 0.72);
    swipeBadgeEl.classList.toggle('ready', Math.abs(dragX) >= 48);
    swipeBadgeEl.style.transition = animateEase || 'none';
    swipeBadgeEl.style.opacity = String(opacity);
    swipeBadgeEl.style.transform = `translate3d(${leftX}px, 0, 0) scale(${scale.toFixed(3)})`;
  };

  const resetListDrag = (animateBack) => {
    const list = document.getElementById('lessonsList');
    clearTimeout(swipeBounceTimer);
    swipeBounceTimer = null;
    if (!list) {
      removePreviewEl();
      unlockWrapHeight();
      return;
    }
    const wrap = document.getElementById('lessonsSwipeWrap');
    const wrapW = Math.max(260, wrap?.getBoundingClientRect?.().width || window.innerWidth || 360);
    const gap = getSwipeGap();
    const depthOn = isSwipeDepthEnabled();
    if (animateBack) {
      const baseEase = 'transform 0.56s cubic-bezier(0.22, 1, 0.36, 1)';
      const ease = depthOn
        ? `${baseEase}, filter 0.56s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.48s ease`
        : baseEase;
      list.classList.remove('swipe-exiting');
      list.classList.add('swipe-active');
      list.style.transition = ease;
      list.style.transform = '';
      list.style.filter = '';
      list.style.opacity = '';
      if (previewEl) {
        previewEl.style.transition = ease;
        const offX = previewDir > 0 ? (wrapW + gap) : -(wrapW + gap);
        if (depthOn) {
          previewEl.style.transform = `translate3d(${offX}px, 0, 0) scale(0.86)`;
          previewEl.style.filter = 'blur(8px)';
          previewEl.style.opacity = '0.55';
        } else {
          previewEl.style.transform = `translate3d(${offX}px, 0, 0)`;
        }
      }
      positionSwipeBadge(0, wrapW, previewDir || 1, `${baseEase}, opacity 0.48s ease`, 0.3, 0);
      swipeBounceTimer = setTimeout(() => {
        swipeBounceTimer = null;
        if (!tracking) {
          list.classList.remove('swipe-active', 'swipe-exiting');
          list.style.removeProperty('transition');
          removePreviewEl();
          unlockWrapHeight();
        }
      }, 570);
    } else {
      list.classList.remove('swipe-active', 'swipe-exiting');
      list.style.removeProperty('transition');
      list.style.transform = '';
      list.style.filter = '';
      list.style.opacity = '';
      removePreviewEl();
      unlockWrapHeight();
    }
  };

  pageHw.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { tracking = false; return; }
    if (document.querySelector('.modal-backdrop.open, .slide-screen.open, .lightbox.open, .top-menu.open, .lesson-card.dragging')) {
      tracking = false;
      return;
    }
    const t = e.touches[0];
    const target = e.target;
    const ribbonHit = target?.closest?.('.day-photo-ribbon-wrap, .day-photo-ribbon');
    if (ribbonHit) {
      tracking = false;
      if (pendingSwipeRender || previewEl) {
        ribbonTouchActive = true;
        clearTimeout(ribbonScrollIdleTimer);
        ribbonScrollIdleTimer = null;
        detachRibbonScrollListener();
        const ribbonEl = ribbonHit.classList?.contains?.('day-photo-ribbon')
          ? ribbonHit
          : ribbonHit.querySelector?.('.day-photo-ribbon');
        if (ribbonEl && typeof ribbonEl.addEventListener === 'function') {
          activeRibbonEl = ribbonEl;
          ribbonEl.addEventListener('scroll', onActiveRibbonScroll, { passive: true });
        }
      }
      return;
    }
    if (target?.closest?.('.days-bar, .drag-handle, button, a, input, textarea, select')) {
      tracking = false;
      return;
    }
    // Если предыдущий свайп ещё завершался — мгновенно доводим его до конца,
    // чтобы список не оставался уехавшим за экран и не давал чёрный экран
    if (swipeFinishTimer || pendingSwipeRender || swipeBounceTimer || previewEl) {
      finalizePendingSwipe(true, { force: true });
      const postHit = typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(t.clientX, t.clientY)
        : null;
      if (postHit?.closest?.('.days-bar, .drag-handle, .day-photo-ribbon-wrap, .day-photo-ribbon, button, a, input, textarea, select')) {
        tracking = false;
        return;
      }
    }
    tracking = true;
    lockedAxis = null;
    startX = t.clientX;
    startY = t.clientY;
    lastDx = 0;
    lastDy = 0;
    startTime = Date.now();
  }, { passive: true });

  pageHw.addEventListener('touchmove', (e) => {
    if (!tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    lastDx = dx;
    lastDy = dy;

    if (!lockedAxis) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.1) {
        lockedAxis = 'y';
        tracking = false;
        return;
      }
      lockedAxis = 'x';
      suppressNextClick = true;
    }

    if (lockedAxis === 'x') {
      const list = document.getElementById('lessonsList');
      const wrap = document.getElementById('lessonsSwipeWrap');
      if (!list) return;
      const wrapW = Math.max(260, wrap?.getBoundingClientRect?.().width || window.innerWidth || 360);
      const dragX = Math.max(-wrapW, Math.min(wrapW, dx));
      const dir = dx < 0 ? 1 : -1;
      const depthOn = isSwipeDepthEnabled();
      const gap = getSwipeGap();

      if (wrap && (previewDir !== dir || !previewEl)) {
        createPreviewForDir(dir, wrap, list, dragX, wrapW);
      }

      list.classList.add('swipe-active');
      list.style.transition = 'none';
      if (depthOn) {
        const p = Math.min(1, Math.abs(dragX) / Math.max(180, wrapW * 0.85));
        const outScale = 1 - p * 0.11;
        const outBlur = p * 7.5;
        const outOpacity = 1 - p * 0.38;
        list.style.transform = `translate3d(${dragX}px, 0, 0) scale(${outScale.toFixed(3)})`;
        list.style.filter = outBlur > 0.05 ? `blur(${outBlur.toFixed(2)}px)` : '';
        list.style.opacity = outOpacity.toFixed(3);
        if (previewEl) {
          const baseOff = dir > 0 ? (wrapW + gap) : -(wrapW + gap);
          const inScale = 0.86 + p * 0.14;
          const inBlur = (1 - p) * 8;
          const inOpacity = 0.55 + p * 0.45;
          previewEl.style.transition = 'none';
          previewEl.style.transform = `translate3d(${baseOff + dragX}px, 0, 0) scale(${inScale.toFixed(3)})`;
          previewEl.style.filter = inBlur > 0.05 ? `blur(${inBlur.toFixed(2)}px)` : '';
          previewEl.style.opacity = inOpacity.toFixed(3);
        }
      } else {
        list.style.transform = `translate3d(${dragX}px, 0, 0)`;
        list.style.filter = '';
        list.style.opacity = '';
        if (previewEl) {
          const baseOff = dir > 0 ? (wrapW + gap) : -(wrapW + gap);
          previewEl.style.transition = 'none';
          previewEl.style.transform = `translate3d(${baseOff + dragX}px, 0, 0)`;
          previewEl.style.filter = '';
          previewEl.style.opacity = '';
        }
      }
      positionSwipeBadge(dragX, wrapW, dir);
    }
  }, { passive: true });

  const finishSwipe = (cancelled) => {
    if (!tracking && lockedAxis !== 'x') return;
    const wasHorizontal = lockedAxis === 'x';
    const dx = lastDx;
    const dy = lastDy;
    const elapsed = Date.now() - startTime;

    tracking = false;
    lockedAxis = null;

    if (!wasHorizontal) return;

    const triggered = !cancelled
      && (Math.abs(dx) >= 48 || (Math.abs(dx) >= 28 && elapsed < 260))
      && Math.abs(dx) > Math.abs(dy) * 1.25;

    if (triggered) {
      const list = document.getElementById('lessonsList');
      const wrap = document.getElementById('lessonsSwipeWrap');
      const wrapW = Math.max(260, wrap?.getBoundingClientRect?.().width || window.innerWidth || 360);
      const dir = previewDir || (dx < 0 ? 1 : -1);
      if (!previewEl && wrap) {
        const dragX = Math.max(-wrapW, Math.min(wrapW, dx));
        createPreviewForDir(dir, wrap, list, dragX, wrapW);
      }
      if (previewEl && previewDayId) {
        const depthOn = isSwipeDepthEnabled();
        const gap = getSwipeGap();
        const outX = dir > 0 ? -(wrapW + gap) : (wrapW + gap);
        const baseEase = 'transform 0.36s cubic-bezier(0.22, 1, 0.36, 1)';
        const ease = depthOn
          ? `${baseEase}, filter 0.36s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.32s ease`
          : baseEase;
        void previewEl.offsetWidth;

        // Если после перехода день короче текущего scrollY, плавно подтягиваем скролл вверх сразу
        // во время свайпа, чтобы дни недели и кнопка сверху не появлялись скачком в конце анимации
        const topOff = parseInt(previewEl.style.top || '0', 10) || 0;
        const curScrollY = typeof window !== 'undefined' ? (window.scrollY || 0) : 0;
        if (topOff > 0 && curScrollY > 0 && typeof window.scrollTo === 'function') {
          const targetScrollY = Math.max(0, curScrollY - topOff);
          previewEl.style.transition = `${ease}, top 0.34s cubic-bezier(0.22, 1, 0.36, 1)`;
          previewEl.style.top = '0px';
          try {
            window.scrollTo({ top: targetScrollY, behavior: 'smooth' });
          } catch {
            window.scrollTo(0, targetScrollY);
          }
        } else {
          previewEl.style.transition = ease;
        }

        if (list) {
          list.classList.add('swipe-active', 'swipe-exiting');
          list.style.transition = ease;
          if (depthOn) {
            list.style.transform = `translate3d(${outX}px, 0, 0) scale(0.86)`;
            list.style.filter = 'blur(8px)';
            list.style.opacity = '0.42';
          } else {
            list.style.transform = `translate3d(${outX}px, 0, 0)`;
          }
        }
        previewEl.classList.add('is-settling');
        previewEl.removeAttribute?.('aria-hidden');
        if (depthOn) {
          previewEl.style.transform = 'translate3d(0, 0, 0) scale(1)';
          previewEl.style.filter = 'blur(0px)';
          previewEl.style.opacity = '1';
        } else {
          previewEl.style.transform = 'translate3d(0, 0, 0)';
        }
        positionSwipeBadge(outX, wrapW, dir, `${baseEase}, opacity 0.32s ease`, 1.18, 0.9);
        const settlingEl = previewEl;
        settlingEl.addEventListener?.('transitionend', (ev) => {
          if (ev.target === settlingEl && ev.propertyName === 'transform' && pendingSwipeRender && previewEl === settlingEl) {
            finalizePendingSwipe(true);
          }
        });
        const nextId = previewDayId;
        selectedDay = nextId;
        pendingSwipeRender = true;
        updateDaysUI({ wrap: true });
        clearTimeout(swipeFinishTimer);
        swipeFinishTimer = setTimeout(() => {
          finalizePendingSwipe(true);
        }, 390);
      } else {
        resetListDrag(false);
        stepDay(dx < 0 ? 1 : -1);
      }
    } else {
      resetListDrag(true);
    }
    setTimeout(() => { suppressNextClick = false; }, 60);
  };

  const handleTouchFinish = (cancelled) => {
    if (ribbonTouchActive) {
      ribbonTouchActive = false;
      if (deferredSwipeFinalize) scheduleDeferredFinalize();
    }
    finishSwipe(cancelled);
  };

  pageHw.addEventListener('touchend', () => handleTouchFinish(false), { passive: true });
  pageHw.addEventListener('touchcancel', () => handleTouchFinish(true), { passive: true });
}

let lastRenderedDayIdx = null;
let daySliderWrapTimer = null;

function clearDaySliderWrapClasses(el) {
  if (!el) return;
  el.classList.remove('is-teleporting', 'is-wrapping-out', 'is-wrapping-in');
  el.style.removeProperty('transition');
  el.style.opacity = '';
}

function updateDaysUI({ wrap = false } = {}) {
  const nextIdx = Math.max(0, DAYS.findIndex(d => d.id === selectedDay));
  const lastIdx = DAYS.length - 1;
  const slider = document.getElementById('daySlider');
  const isMonToFri = lastRenderedDayIdx === 0 && nextIdx === lastIdx;
  const isFriToMon = lastRenderedDayIdx === lastIdx && nextIdx === 0;
  const shouldWrap = Boolean(wrap && (isMonToFri || isFriToMon));
  const animOn = document.documentElement?.getAttribute('data-anim-master') !== 'off';

  if (!(lastRenderedDayIdx === nextIdx && daySliderWrapTimer)) {
    clearTimeout(daySliderWrapTimer);
    daySliderWrapTimer = null;
    clearDaySliderWrapClasses(slider);

    if (slider && animOn && shouldWrap) {
      const exitIdx = isMonToFri ? -1.15 : (DAYS.length + 0.15);
      const enterFromIdx = isMonToFri ? (DAYS.length + 0.15) : -1.15;
      slider.classList.add('is-wrapping-out');
      slider.style.setProperty('--idx', exitIdx);

      daySliderWrapTimer = setTimeout(() => {
        const curSlider = document.getElementById('daySlider');
        if (!curSlider) {
          daySliderWrapTimer = null;
          return;
        }
        curSlider.classList.remove('is-wrapping-out');
        curSlider.classList.add('is-teleporting');
        curSlider.style.setProperty('--idx', enterFromIdx);
        void curSlider.offsetWidth;

        requestAnimationFrame(() => {
          curSlider.classList.remove('is-teleporting');
          curSlider.classList.add('is-wrapping-in');
          curSlider.style.setProperty('--idx', nextIdx);
          daySliderWrapTimer = setTimeout(() => {
            daySliderWrapTimer = null;
            clearDaySliderWrapClasses(curSlider);
          }, 320);
        });
      }, 205);
    } else if (slider) {
      slider.style.setProperty('--idx', nextIdx);
    }
  }

  lastRenderedDayIdx = nextIdx;
  document.querySelectorAll('#daysBar .day-btn').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.day) === selectedDay);
  });
  if (typeof renderDayIndicators === 'function') renderDayIndicators();
  if (typeof renderDayAnnouncements === 'function') renderDayAnnouncements();
  if (typeof updateInlinePhotosBar === 'function') updateInlinePhotosBar();
  if (typeof updateDayEditMenuUI === 'function') updateDayEditMenuUI();
}

function selectDay(dayId, dirOverride = null, opts = {}) {
  if (selectedDay === dayId) return;
  finalizeDaySwipeRef?.(false);
  const dirClass = dirOverride || (dayId > selectedDay ? 'day-slide-next' : 'day-slide-prev');
  selectedDay = dayId;
  updateDaysUI(opts);
  renderLessons();
  playAnim(document.getElementById('lessonsList'), dirClass);
}

const HW_ARCHIVE_KEY = 'diary_hw_archive_v1';
const INLINE_PHOTOS_PREF_KEY = 'diary_inline_photos_v1';
let inlinePhotosExpanded = (() => {
  try { return localStorage.getItem(INLINE_PHOTOS_PREF_KEY) === '1'; } catch (e) { return false; }
})();
let liveLessonClockTimer = null;
let lastLiveLessonSig = '';
let archiveSearchQuery = '';
let archiveSelectedSubject = 'ALL';
let archiveViewMode = 'current';
let archiveDatePreset = 'all';
let archiveExactDate = '';
let announcementsCache = [];
let announcementsSchemaMissing = false;

function getDayPhotosCount(dayId = selectedDay) {
  let count = 0;
  for (const l of lessonsCache) {
    if (!l || Number(l.day_of_week) !== Number(dayId) || isWindowLesson(l)) continue;
    if (Array.isArray(l.photo_urls) && l.photo_urls.length) count += l.photo_urls.length;
  }
  return count;
}

function updateInlinePhotosBar() {
  const totalPhotos = getDayPhotosCount(selectedDay);
  const collapsed = !totalPhotos;
  const pairs = [
    ['toggleInlinePhotosBtn', 'hwPhotosToggleIcon', 'hwPhotosToggleLabel', 'hwPhotosCountBadge'],
    ['adminToggleInlinePhotosBtn', 'adminHwPhotosToggleIcon', 'adminHwPhotosToggleLabel', 'adminHwPhotosCountBadge']
  ];
  for (const [btnId, iconId, labelId, countId] of pairs) {
    const btn = document.getElementById(btnId);
    if (!btn) continue;
    btn.classList.remove('hidden');
    btn.classList.toggle('is-collapsed', collapsed);
    btn.disabled = collapsed;
    btn.tabIndex = collapsed ? -1 : 0;
    btn.setAttribute('aria-hidden', collapsed ? 'true' : 'false');
    btn.classList.toggle('active', inlinePhotosExpanded && !collapsed);
    btn.setAttribute('aria-pressed', (inlinePhotosExpanded && !collapsed) ? 'true' : 'false');
    const iconEl = document.getElementById(iconId);
    const labelEl = document.getElementById(labelId);
    const countEl = document.getElementById(countId);
    if (iconEl) iconEl.innerHTML = ICON.photo || ICON.photoSm || '';
    if (labelEl) labelEl.textContent = 'Фото';
    if (countEl && totalPhotos > 0) countEl.textContent = String(totalPhotos);
  }
}

const loadedInlinePhotoUrls = new Set();

function bindInlinePhotosInContainer(rootEl) {
  if (document.documentElement?.getAttribute('data-compact-day') === 'on') return;
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return;
  rootEl.querySelectorAll('.lesson-inline-photo-item img').forEach(img => {
    const item = img.closest?.('.lesson-inline-photo-item');
    const urlKey = img.dataset?.src || img.getAttribute?.('src') || img.src || '';
    if (img.dataset?.src && !img.getAttribute('src')) {
      img.src = img.dataset.src;
      delete img.dataset.src;
    }
    if (!item || img.dataset.inlineBound === '1') return;
    img.dataset.inlineBound = '1';

    if (urlKey && loadedInlinePhotoUrls.has(urlKey)) {
      item.classList.remove('is-loading');
      return;
    }

    const finishLoad = () => {
      if (urlKey) loadedInlinePhotoUrls.add(urlKey);
      if (!item.classList.contains('is-loading')) return;
      if (document.documentElement?.getAttribute('data-compact-day') === 'on') {
        item.classList.remove('is-loading');
        return;
      }
      const startH = item.offsetHeight || 150;
      const w = item.clientWidth || item.offsetWidth || 0;
      let targetH = 0;
      if (w > 0 && img.naturalWidth > 0 && img.naturalHeight > 0) {
        targetH = Math.round(w * (img.naturalHeight / img.naturalWidth));
      }
      if (targetH > 0 && Math.abs(targetH - startH) > 4) {
        item.style.height = `${startH}px`;
        item.classList.remove('is-loading');
        void item.offsetHeight;
        item.style.transition = 'height 0.38s cubic-bezier(0.22, 1, 0.36, 1)';
        item.style.height = `${targetH}px`;
        clearTimeout(item._photoHeightTimer);
        item._photoHeightTimer = setTimeout(() => {
          item.style.removeProperty('transition');
          item.style.height = '';
        }, 400);
      } else {
        item.classList.remove('is-loading');
      }
    };

    if (img.complete && img.naturalWidth > 0) {
      if (urlKey) loadedInlinePhotoUrls.add(urlKey);
      item.classList.remove('is-loading');
    } else {
      img.addEventListener?.('load', finishLoad, { once: true });
      img.addEventListener?.('error', () => item.classList.remove('is-loading'), { once: true });
    }
  });
}

function handleLessonCardClick(lessonId) {
  if (suppressNextClick) return;
  openLessonModal(lessonId);
}

let thumbsLayoutAnimTimer = null;
let thumbsLayoutAnimRaf1 = 0;
let thumbsLayoutAnimRaf2 = 0;

function setInlinePhotosExpanded(enabled) {
  finalizeDaySwipeRef?.(true);
  inlinePhotosExpanded = !!enabled;
  try {
    localStorage.setItem(INLINE_PHOTOS_PREF_KEY, inlinePhotosExpanded ? '1' : '0');
  } catch (e) {}
  updateInlinePhotosBar();

  const list = document.getElementById('lessonsList');
  if (!list) return;
  list.classList.toggle('inline-photos-mode', inlinePhotosExpanded);
  const photoCards = list.querySelectorAll('.lesson-card[data-has-photos="1"]');
  const ribbonWrap = list.querySelector?.('.day-photo-ribbon-wrap');
  const isThumbsLayout = document.documentElement?.getAttribute('data-day-layout') === 'thumbs';

  if (isThumbsLayout && photoCards.length > 0) {
    if (thumbsLayoutAnimTimer) {
      clearTimeout(thumbsLayoutAnimTimer);
      thumbsLayoutAnimTimer = null;
    }
    if (thumbsLayoutAnimRaf1) {
      cancelAnimationFrame(thumbsLayoutAnimRaf1);
      thumbsLayoutAnimRaf1 = 0;
    }
    if (thumbsLayoutAnimRaf2) {
      cancelAnimationFrame(thumbsLayoutAnimRaf2);
      thumbsLayoutAnimRaf2 = 0;
    }

    const cards = Array.from(photoCards);
    cards.forEach(card => {
      card.style.height = '';
      card.style.overflow = '';
      card.style.transition = '';
    });

    const prevStates = cards.map(card => card.classList.contains('photos-open'));
    const beforeHeights = cards.map(card => card.getBoundingClientRect().height);

    list.classList.add('thumbs-measuring');
    cards.forEach(card => card.classList.toggle('photos-open', inlinePhotosExpanded));
    const afterHeights = cards.map(card => card.getBoundingClientRect().height);
    cards.forEach((card, idx) => card.classList.toggle('photos-open', prevStates[idx]));

    cards.forEach((card, idx) => {
      if (Math.abs(afterHeights[idx] - beforeHeights[idx]) > 0.5) {
        card.style.height = `${beforeHeights[idx]}px`;
        card.style.overflow = 'hidden';
      }
    });

    // Сбрасываем layout обратно в prevStates пока transition отключён, затем переводим в рабочий режим и фиксируем кадр
    void list.offsetHeight;
    list.classList.remove('thumbs-measuring');
    void list.offsetHeight;

    if (inlinePhotosExpanded) {
      if (typeof logAppActivity === 'function') {
        logAppActivity('toggle_photos', typeof getDayTitleById === 'function' ? getDayTitleById(selectedDay) : '');
      }
      bindInlinePhotosInContainer(list);
    }

    thumbsLayoutAnimRaf1 = requestAnimationFrame(() => {
      thumbsLayoutAnimRaf1 = 0;
      thumbsLayoutAnimRaf2 = requestAnimationFrame(() => {
        thumbsLayoutAnimRaf2 = 0;
        cards.forEach((card, idx) => {
          card.classList.toggle('photos-open', inlinePhotosExpanded);
          if (Math.abs(afterHeights[idx] - beforeHeights[idx]) > 0.5) {
            card.style.transition = 'height 0.36s cubic-bezier(0.22, 1, 0.36, 1)';
            card.style.height = `${afterHeights[idx]}px`;
          }
        });
        ribbonWrap?.classList?.toggle('photos-open', inlinePhotosExpanded);

        thumbsLayoutAnimTimer = setTimeout(() => {
          thumbsLayoutAnimTimer = null;
          cards.forEach(card => {
            card.style.height = '';
            card.style.overflow = '';
            card.style.transition = '';
          });
        }, 400);
      });
    });
    return;
  }

  if (inlinePhotosExpanded) {
    if (typeof logAppActivity === 'function') {
      logAppActivity('toggle_photos', typeof getDayTitleById === 'function' ? getDayTitleById(selectedDay) : '');
    }
    bindInlinePhotosInContainer(list);
    requestAnimationFrame(() => {
      photoCards.forEach(card => card.classList.add('photos-open'));
      ribbonWrap?.classList?.add('photos-open');
    });
  } else {
    photoCards.forEach(card => card.classList.remove('photos-open'));
    ribbonWrap?.classList?.remove('photos-open');
  }
}

function toggleInlinePhotos() {
  setInlinePhotosExpanded(!inlinePhotosExpanded);
}

function isExcludedFromSearch(item) {
  const s = String(item?.subject ?? item ?? '').trim().toLowerCase().replace(/ё/g, 'е');
  return s.includes('разговор о важном') || s.includes('разговоры о важном') || s.includes('мои горизонты');
}

function getActualLessonTimeStr(lesson) {
  if (!lesson) return '';
  const num = Number(lesson.lesson_number);
  if (typeof LESSON_TIMES !== 'undefined' && Number.isFinite(num) && LESSON_TIMES[num]) {
    return LESSON_TIMES[num];
  }
  return lesson.lesson_time || '';
}

function parseLessonTimeRange(timeStr = '') {
  const m = String(timeStr || '').match(/(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const startMin = Number(m[1]) * 60 + Number(m[2]);
  const endMin = Number(m[3]) * 60 + Number(m[4]);
  if (Number.isNaN(startMin) || Number.isNaN(endMin) || endMin <= startMin) return null;
  return { startMin, endMin };
}

function getCurrentLessonLiveInfo(lesson, nowDate = new Date()) {
  if (!lesson || lesson.is_cancelled || isWindowLesson(lesson)) return null;
  const dow = nowDate.getDay();
  if (dow < 1 || dow > 5 || Number(lesson.day_of_week) !== dow) return null;
  const range = parseLessonTimeRange(getActualLessonTimeStr(lesson));
  if (!range) return null;

  const nowSec = nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();
  const startSec = range.startMin * 60;
  const endSec = range.endMin * 60;
  if (nowSec < startSec || nowSec >= endSec) return null;

  const remainingMin = Math.max(1, Math.ceil((endSec - nowSec) / 60));
  return {
    remainingMin,
    signature: `${lesson.id}:${remainingMin}`
  };
}

function getNextLessonBreakInfo(dayLessons = [], nowDate = new Date()) {
  const dow = nowDate.getDay();
  if (dow < 1 || dow > 5) return null;
  if (dayLessons.some(l => getCurrentLessonLiveInfo(l, nowDate))) return null;

  const nowSec = nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();
  let hasFinishedSlot = false;
  let prevEndSec = 0;
  let activeWindow = null;
  let nextCandidate = null;

  for (const l of dayLessons) {
    if (!l) continue;
    const range = parseLessonTimeRange(getActualLessonTimeStr(l));
    if (!range) continue;
    const startSec = range.startMin * 60;
    const endSec = range.endMin * 60;

    if (endSec <= nowSec) {
      if (!l.is_cancelled) {
        hasFinishedSlot = true;
      }
      if (endSec > prevEndSec) prevEndSec = endSec;
      continue;
    }

    if (isWindowLesson(l) || l.is_cancelled) {
      if (startSec <= nowSec && nowSec < endSec) {
        activeWindow = { lesson: l, startSec, endSec, isCancelled: Boolean(l.is_cancelled) };
      }
      continue;
    }

    if (startSec > nowSec && (!nextCandidate || startSec < nextCandidate.startSec)) {
      nextCandidate = { lesson: l, startSec };
    }
  }

  if (!nextCandidate) return null;
  const minutesLeft = Math.max(1, Math.ceil((nextCandidate.startSec - nowSec) / 60));
  if (!hasFinishedSlot && !activeWindow && minutesLeft > 60) return null;

  const isRealBreak = !activeWindow && hasFinishedSlot;
  const breakWindowMin = prevEndSec && !activeWindow
    ? Math.max(5, Math.round((nextCandidate.startSec - prevEndSec) / 60))
    : 15;
  const urgency = activeWindow
    ? 0.16
    : Number(Math.max(0.18, Math.min(1, 1 - (minutesLeft - 1) / Math.max(1, breakWindowMin - 1) * 0.82)).toFixed(2));
  const isSoon = !activeWindow && minutesLeft <= 3;

  const label = activeWindow
    ? (activeWindow.isCancelled ? `Урок отменён · до след. ${minutesLeft} мин` : `Окно · до урока ${minutesLeft} мин`)
    : (isRealBreak ? `Перемена · ${minutesLeft} мин` : `До урока ${minutesLeft} мин`);

  return {
    lessonId: nextCandidate.lesson.id,
    minutesLeft,
    isBreak: isRealBreak,
    isWindowActive: Boolean(activeWindow),
    urgency,
    isSoon,
    label,
    signature: `brk:${nextCandidate.lesson.id}:${minutesLeft}:${activeWindow ? 'w' : (isRealBreak ? 'b' : 'p')}`
  };
}

function getTodayLiveSignature(nowDate = new Date()) {
  const dow = nowDate.getDay();
  if (dow < 1 || dow > 5) return '';
  const todayLessons = lessonsCache
    .filter(l => l.day_of_week === dow)
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);
  for (const l of todayLessons) {
    const info = getCurrentLessonLiveInfo(l, nowDate);
    if (info) return `cur:${info.signature}`;
  }
  const brk = getNextLessonBreakInfo(todayLessons, nowDate);
  return brk ? brk.signature : '';
}

function animateLessonOutlineGlide(list, fromCard, toCard) {
  if (!list || !fromCard || !toCard || fromCard === toCard) return;
  if (document.documentElement?.getAttribute('data-anim-master') === 'off') return;
  if (typeof document.createElement !== 'function' || typeof requestAnimationFrame !== 'function') return;
  const fromTop = fromCard.offsetTop || 0;
  const fromH = fromCard.offsetHeight || 0;
  const toTop = toCard.offsetTop || 0;
  const toH = toCard.offsetHeight || 0;
  if (!fromH || !toH) return;

  list.querySelectorAll?.('.lesson-outline-glide')?.forEach(el => el.remove?.());
  const glide = document.createElement('div');
  glide.className = 'lesson-outline-glide';
  glide.setAttribute?.('aria-hidden', 'true');
  glide.style.top = '0px';
  glide.style.height = `${fromH}px`;
  glide.style.transform = `translate3d(0, ${fromTop}px, 0)`;
  glide.style.opacity = '1';
  list.appendChild?.(glide);
  void glide.offsetHeight;

  requestAnimationFrame(() => {
    glide.style.transform = `translate3d(0, ${toTop}px, 0)`;
    glide.style.height = `${toH}px`;
    setTimeout(() => {
      glide.style.opacity = '0';
      setTimeout(() => glide.remove?.(), 280);
    }, 420);
  });
}

function updateLiveLessonTimersInPlace(nowDate = new Date()) {
  const list = document.getElementById('lessonsList');
  if (!list || selectedDay !== nowDate.getDay()) return;

  const cards = [...(list.querySelectorAll?.('.lesson-card[data-lesson-id]') || [])];
  if (!cards.length) {
    renderLessons();
    return;
  }

  const prevActiveCard = cards.find(c => c.classList?.contains?.('is-current-lesson') || c.classList?.contains?.('is-next-lesson')) || null;

  lastLiveLessonSig = getTodayLiveSignature(nowDate);
  const dayLessons = lessonsCache
    .filter(l => l.day_of_week === selectedDay)
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);
  const breakInfo = getNextLessonBreakInfo(dayLessons, nowDate);
  const byId = new Map(dayLessons.map(l => [String(l.id), l]));

  for (const card of cards) {
    const lessonId = String(card.dataset?.lessonId ?? '');
    const lesson = byId.get(lessonId);
    if (!lesson || isWindowLesson(lesson)) continue;

    const liveInfo = getCurrentLessonLiveInfo(lesson, nowDate);
    const isNextTarget = !liveInfo && Boolean(breakInfo && String(breakInfo.lessonId) === String(lesson.id));

    card.classList.toggle('is-current-lesson', Boolean(liveInfo));
    card.classList.toggle('is-next-lesson', isNextTarget);
    card.classList.toggle('is-soon', Boolean(isNextTarget && breakInfo.isSoon));
    if (isNextTarget) {
      card.style?.setProperty('--break-urgency', breakInfo.urgency.toFixed(2));
    } else {
      card.style?.removeProperty('--break-urgency');
    }

    const infoEl = card.querySelector?.('.lesson-info');
    if (!infoEl || typeof document.createElement !== 'function') continue;

    let row = infoEl.querySelector?.('.lesson-badges-row') || null;
    let nowPill = row?.querySelector?.('.now-countdown-pill') || null;
    let brkPill = row?.querySelector?.('.break-countdown-pill') || null;

    if (liveInfo || isNextTarget) {
      if (!row) {
        row = document.createElement('div');
        row.className = 'lesson-badges-row';
        infoEl.appendChild(row);
      }
      if (liveInfo) {
        if (!nowPill) {
          nowPill = document.createElement('span');
          nowPill.className = 'now-countdown-pill';
          if (typeof row.insertBefore === 'function') row.insertBefore(nowPill, row.firstChild || null);
          else row.appendChild(nowPill);
        }
        nowPill.textContent = `До конца ${liveInfo.remainingMin} мин`;
        brkPill?.remove?.();
      } else {
        nowPill?.remove?.();
        if (!brkPill) {
          brkPill = document.createElement('span');
          if (typeof row.insertBefore === 'function') row.insertBefore(brkPill, row.firstChild || null);
          else row.appendChild(brkPill);
        }
        brkPill.className = `break-countdown-pill${breakInfo.isSoon ? ' is-soon' : ''}`;
        brkPill.style?.setProperty('--break-urgency', breakInfo.urgency.toFixed(2));
        brkPill.textContent = breakInfo.label;
      }
    } else {
      nowPill?.remove?.();
      brkPill?.remove?.();
      if (row && row.children && row.children.length === 0) {
        row.remove?.();
      }
    }
  }

  const nextActiveCard = cards.find(c => c.classList?.contains?.('is-current-lesson') || c.classList?.contains?.('is-next-lesson')) || null;
  if (prevActiveCard && nextActiveCard && prevActiveCard !== nextActiveCard) {
    animateLessonOutlineGlide(list, prevActiveCard, nextActiveCard);
  }
}

function startLiveLessonClock() {
  if (liveLessonClockTimer) return;
  liveLessonClockTimer = setInterval(() => {
    if (typeof currentPage !== 'undefined' && currentPage !== 'hw') return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const now = new Date();
    if (selectedDay !== now.getDay()) return;
    const sig = getTodayLiveSignature(now);
    if (sig !== lastLiveLessonSig) {
      updateLiveLessonTimersInPlace(now);
    }
  }, 2000);
}

function loadHomeworkArchive() {
  try {
    const raw = localStorage.getItem(HW_ARCHIVE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function recordHomeworkToArchive(lessons = []) {
  if (!Array.isArray(lessons) || !lessons.length) return;
  try {
    const archive = loadHomeworkArchive();
    const seen = new Set(archive.map(x => x.sig));
    let added = false;

    for (const l of lessons) {
      if (!l || isWindowLesson(l) || isExcludedFromSearch(l)) continue;
      const hw = String(l.homework || '').trim();
      const photos = Array.isArray(l.photo_urls) ? l.photo_urls : [];
      const attach = Array.isArray(l.attachments) ? l.attachments : [];
      if (!hw && !photos.length && !attach.length) continue;

      const sig = `${l.day_of_week}|${String(l.subject || '').trim()}|${hw}|${photos.join(',')}|${attach.map(a => a.url || a.name).join(',')}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      archive.unshift({
        id: 'arch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        sig,
        day_of_week: l.day_of_week,
        lesson_number: l.lesson_number,
        subject: l.subject,
        teacher: l.teacher || '',
        lesson_time: l.lesson_time || '',
        homework: hw,
        photo_urls: photos,
        attachments: attach,
        archived_at: new Date().toISOString()
      });
      added = true;
    }

    if (added) {
      localStorage.setItem(HW_ARCHIVE_KEY, JSON.stringify(archive.slice(0, 160)));
    }
  } catch (e) {}
}

async function normalizeDayLessonNumbers(dayId, priorityLessonId = null, desiredNum = null, persistToDb = true) {
  const dayLessons = lessonsCache
    .filter(l => l && Number(l.day_of_week) === Number(dayId))
    .sort((a, b) => Number(a.lesson_number) - Number(b.lesson_number) || Number(a.id) - Number(b.id));

  if (!dayLessons.length) return;

  if (priorityLessonId !== null && desiredNum !== null) {
    const curIdx = dayLessons.findIndex(l => String(l.id) === String(priorityLessonId));
    if (curIdx >= 0) {
      const [moved] = dayLessons.splice(curIdx, 1);
      const targetIdx = Math.max(0, Math.min(dayLessons.length, Math.round(Number(desiredNum)) - 1));
      dayLessons.splice(targetIdx, 0, moved);
    }
  }

  const updates = [];
  dayLessons.forEach((lesson, idx) => {
    const newNum = idx + 1;
    const newTime = (typeof LESSON_TIMES !== 'undefined' && LESSON_TIMES[newNum])
      ? LESSON_TIMES[newNum]
      : (lesson.lesson_time || '');
    if (Number(lesson.lesson_number) !== newNum || (newTime && lesson.lesson_time !== newTime)) {
      lesson.lesson_number = newNum;
      if (newTime) lesson.lesson_time = newTime;
      updates.push({ id: lesson.id, lesson_number: newNum, lesson_time: lesson.lesson_time });
    }
  });

  if (updates.length && persistToDb && typeof isAdmin === 'function' && isAdmin() && db && typeof db.from === 'function') {
    await Promise.allSettled(
      updates.map(u => db.from('lessons').update({
        lesson_number: u.lesson_number,
        lesson_time: u.lesson_time
      }).eq('id', u.id))
    );
  }
}

async function loadHwData(silent = false) {
  try {
    const [lessonsRes, compRes] = await Promise.all([
      db.from('lessons').select('*').order('lesson_number', { ascending: true }).order('id', { ascending: true }),
      db.from('user_completions').select('lesson_id').eq('user_id', currentUser.id).eq('completed', true)
    ]);
    if (lessonsRes?.error && typeof loadOfflineSnapshot === 'function') {
      const snap = loadOfflineSnapshot(currentUser?.id);
      if (Array.isArray(snap?.lessons)) {
        lessonsCache = snap.lessons;
        completedSet = new Set(snap.completions || []);
        renderLessons();
        return;
      }
    }
    const newLessons = lessonsRes.data || [];
    const newCompArr = (compRes.data || []).map(r => r.lesson_id);

    const changed = !silent
      || JSON.stringify(newLessons) !== JSON.stringify(lessonsCache)
      || JSON.stringify(newCompArr) !== JSON.stringify([...completedSet]);

    lessonsCache = newLessons;
    completedSet = new Set(newCompArr);
    for (let d = 1; d <= 5; d++) {
      await normalizeDayLessonNumbers(d, null, null, true);
    }

    if (changed) {
      if (typeof saveOfflineSnapshot === 'function' && currentUser?.id) {
        saveOfflineSnapshot(currentUser.id, { lessons: newLessons, completions: newCompArr });
      }
      recordHomeworkToArchive(newLessons);
      renderLessons();
    }
  } catch (e) {
    const snap = typeof loadOfflineSnapshot === 'function' ? loadOfflineSnapshot(currentUser?.id) : null;
    if (Array.isArray(snap?.lessons)) {
      lessonsCache = snap.lessons;
      completedSet = new Set(snap.completions || []);
      renderLessons();
    }
  }
}

function openLessonPhotoLightbox(lessonId, index = 0) {
  const l = lessonsCache.find(x => x && x.id === lessonId);
  const photos = Array.isArray(l?.photo_urls) ? l.photo_urls : [];
  if (!photos.length) return;
  const safeIdx = Math.max(0, Math.min(photos.length - 1, Number(index) || 0));
  openLightbox(photos[safeIdx], photos);
}

function openDayGalleryLightbox(dayId, flatIndex = 0) {
  const dayLessons = lessonsCache
    .filter(l => l && l.day_of_week === dayId && !isWindowLesson(l))
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);
  const allPhotos = [];
  for (const l of dayLessons) {
    if (Array.isArray(l.photo_urls) && l.photo_urls.length) {
      allPhotos.push(...l.photo_urls);
    }
  }
  if (!allPhotos.length) return;
  const safeIdx = Math.max(0, Math.min(allPhotos.length - 1, Number(flatIndex) || 0));
  openLightbox(allPhotos[safeIdx], allPhotos);
}

function renderLessonsHtmlForDay(dayId, nowDate = new Date(), allowEmptyAction = true) {
  const dayLessons = lessonsCache
    .filter(l => l.day_of_week === dayId)
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);

  if (!dayLessons.length) {
    return `
      <div class="empty">
        <div>На этот день уроков пока нет</div>
        ${allowEmptyAction && isAdmin() ? `<button class="btn sm" onclick="openLessonModal(null)">${ICON.plus}<span>Добавить урок</span></button>` : ''}
      </div>
    `;
  }

  const adminMode = allowEmptyAction && isAdmin();
  const breakInfo = dayId === nowDate.getDay() ? getNextLessonBreakInfo(dayLessons, nowDate) : null;
  const dayGalleryEntries = [];
  for (const item of dayLessons) {
    if (isWindowLesson(item) || !Array.isArray(item.photo_urls) || !item.photo_urls.length) continue;
    for (const url of item.photo_urls) {
      dayGalleryEntries.push({
        url,
        lessonNum: item.lesson_number,
        subject: item.subject || 'Урок'
      });
    }
  }
  const dayGalleryHtml = dayGalleryEntries.length ? `
    <div class="day-photo-ribbon-wrap ${inlinePhotosExpanded ? 'photos-open' : ''}">
      <div class="day-photo-ribbon-inner">
        <div class="day-photo-ribbon">
          ${dayGalleryEntries.map((item, gIdx) => `
            <button type="button" class="day-photo-ribbon-card" onclick="event.stopPropagation(); openDayGalleryLightbox(${dayId}, ${gIdx})" aria-label="${esc(item.subject)} — фото ${gIdx + 1}">
              <img src="${esc(item.url)}" alt="${esc(item.subject)}" loading="lazy" decoding="async" />
              <span class="day-photo-ribbon-label">${item.lessonNum} · ${esc(item.subject)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    </div>
  ` : '';

  return dayGalleryHtml + dayLessons.map(l => {
    if (isWindowLesson(l)) {
      const canOpen = adminMode;
      return `
        <div class="lesson-card window ${canOpen ? '' : 'static-card'}"
             data-lesson-id="${l.id}"
             ${canOpen ? `onclick="handleLessonCardClick(${l.id})"` : ''}>
          <div class="lesson-card-main">
            <div class="window-mark">${ICON.dash}</div>
            <div class="lesson-num">${l.lesson_number}</div>
            <div class="lesson-info">
              <div class="lesson-title"><span>Нет урока</span></div>
              ${getActualLessonTimeStr(l) ? `<div class="lesson-time">${esc(getActualLessonTimeStr(l))}</div>` : ''}
            </div>
            ${adminMode ? `<div class="drag-handle" title="Потяните, чтобы поменять номер">${ICON.grip}</div>` : ''}
          </div>
        </div>
      `;
    }

    const done = completedSet.has(l.id);
    const liveInfo = getCurrentLessonLiveInfo(l, nowDate);
    const isNextTarget = !liveInfo && Boolean(breakInfo && String(breakInfo.lessonId) === String(l.id));
    const photos = Array.isArray(l.photo_urls) ? l.photo_urls : [];
    const photosCount = photos.length;
    const filesCount = Array.isArray(l.attachments) ? l.attachments.length : 0;
    const hasBadges = Boolean(liveInfo || isNextTarget || l.is_cancelled || photosCount || filesCount);
    const showPhotosOpen = photosCount > 0 && inlinePhotosExpanded;
    const isCompactDay = document.documentElement?.getAttribute('data-compact-day') === 'on';
    const eagerInlinePhoto = showPhotosOpen && !isCompactDay;

    const inlinePhotosHtml = photosCount ? `
      <div class="lesson-inline-photos-wrap">
        <div class="lesson-inline-photos-inner">
          <div class="lesson-inline-photos" data-photo-count="${photosCount === 1 ? '1' : (photosCount === 2 ? '2' : 'many')}">
            ${photos.map((url, idx) => `
              <div class="lesson-inline-photo-item${loadedInlinePhotoUrls.has(url) ? '' : ' is-loading'}" onclick="event.stopPropagation(); openLessonPhotoLightbox(${l.id}, ${idx})">
                <img ${eagerInlinePhoto ? `src="${esc(url)}"` : `data-src="${esc(url)}"`} alt="Фото ДЗ" ${eagerInlinePhoto ? 'loading="eager" decoding="sync"' : 'loading="lazy" decoding="async"'} />
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    ` : '';

    return `
      <div class="lesson-card ${l.is_cancelled ? 'cancelled' : ''} ${done ? 'done' : ''} ${liveInfo ? 'is-current-lesson' : ''} ${isNextTarget ? `is-next-lesson${breakInfo.isSoon ? ' is-soon' : ''}` : ''} ${showPhotosOpen ? 'photos-open' : ''}"
           data-lesson-id="${l.id}" ${photosCount ? 'data-has-photos="1"' : ''} ${isNextTarget ? `style="--break-urgency:${breakInfo.urgency.toFixed(2)}"` : ''} onclick="handleLessonCardClick(${l.id})">
        <div class="lesson-card-main">
          <button class="check-btn ${done ? 'checked' : ''}" onclick="event.stopPropagation(); toggleDone(${l.id})">
            ${done ? ICON.check : ''}
          </button>
          <div class="lesson-num">${l.lesson_number}</div>
          <div class="lesson-info">
            <div class="lesson-title">
              <span class="lesson-subject">${esc(l.subject)}</span>
            </div>
            ${getActualLessonTimeStr(l) ? `<div class="lesson-time">${esc(getActualLessonTimeStr(l))}</div>` : ''}
            ${l.homework ? `<div class="lesson-preview">${esc(l.homework)}</div>` : ''}
            ${hasBadges ? `
              <div class="lesson-badges-row">
                ${liveInfo ? `<span class="now-countdown-pill">До конца ${liveInfo.remainingMin} мин</span>` : ''}
                ${isNextTarget ? `<span class="break-countdown-pill${breakInfo.isSoon ? ' is-soon' : ''}" style="--break-urgency:${breakInfo.urgency.toFixed(2)}">${esc(breakInfo.label)}</span>` : ''}
                ${l.is_cancelled ? '<span class="badge red">Отменён</span>' : ''}
                ${photosCount ? `<span class="lesson-count-chip lesson-photo-chip">${ICON.photoSm} ${photosCount}</span>` : ''}
                ${filesCount ? `<span class="lesson-count-chip">📎 ${filesCount}</span>` : ''}
              </div>
            ` : ''}
          </div>
          ${photosCount ? `
            <button type="button" class="lesson-compact-thumb${photosCount > 1 ? ' is-stack' : ''}"
                    onclick="event.stopPropagation(); openLessonPhotoLightbox(${l.id}, 0)"
                    aria-label="Открыть фото (${photosCount})">
              <img src="${esc(photos[0])}" alt="Фото ДЗ" loading="lazy" decoding="async" />
              ${photosCount > 1 ? `<span class="lesson-compact-thumb-badge">+${photosCount - 1}</span>` : ''}
            </button>
          ` : ''}
          ${adminMode ? `<div class="drag-handle" title="Потяните, чтобы поменять номер урока">${ICON.grip}</div>` : ''}
        </div>
        ${inlinePhotosHtml}
      </div>
    `;
  }).join('');
}

function renderLessons() {
  startLiveLessonClock();
  updateInlinePhotosBar();
  const list = document.getElementById('lessonsList');
  if (!list) return;
  list.classList.toggle('inline-photos-mode', inlinePhotosExpanded);
  const nowDate = new Date();
  lastLiveLessonSig = getTodayLiveSignature(nowDate);
  list.innerHTML = renderLessonsHtmlForDay(selectedDay, nowDate, true);
  if (inlinePhotosExpanded) bindInlinePhotosInContainer(list);
  if (isAdmin()) attachDragHandlers();
}

// --- Перетаскивание уроков ---
function attachDragHandlers() {
  document.querySelectorAll('#lessonsList .drag-handle').forEach(handle => {
    if (handle.dataset?.dragBound === '1') return;
    if (handle.dataset) handle.dataset.dragBound = '1';
    handle.addEventListener('pointerdown', startLessonDrag);
  });
}

function startLessonDrag(e) {
  e.preventDefault();
  e.stopPropagation();

  clearAnimClasses(document.getElementById('pageHw'));
  clearAnimClasses(document.getElementById('lessonsList'));

  const list = document.getElementById('lessonsList');
  const card = e.currentTarget.closest('.lesson-card');
  if (!card) return;

  const rect = card.getBoundingClientRect();
  const offsetY = e.clientY - rect.top;

  const placeholder = document.createElement('div');
  placeholder.className = 'drag-placeholder';
  placeholder.style.height = rect.height + 'px';

  card.style.width = rect.width + 'px';
  card.style.left = rect.left + 'px';
  card.style.top = rect.top + 'px';
  card.parentNode.insertBefore(placeholder, card);
  card.classList.add('dragging');

  const pointerId = e.pointerId;
  e.currentTarget.setPointerCapture?.(pointerId);

  function swapWithFlip(targetCard, insertBefore) {
    const siblings = [...list.querySelectorAll('.lesson-card:not(.dragging)')];
    const beforeTops = new Map(siblings.map(el => [el, el.getBoundingClientRect().top]));

    if (insertBefore) list.insertBefore(placeholder, targetCard);
    else list.insertBefore(placeholder, targetCard.nextSibling);

    siblings.forEach(el => {
      const dy = beforeTops.get(el) - el.getBoundingClientRect().top;
      if (!dy) return;
      el.style.transition = 'none';
      el.style.transform = `translate3d(0, ${dy}px, 0)`;
      el.offsetHeight;
      el.style.transition = 'transform 0.2s var(--ease-ios)';
      el.style.transform = 'translate3d(0, 0, 0)';
    });
  }

  function onMove(ev) {
    const newTop = ev.clientY - offsetY;
    card.style.top = newTop + 'px';
    const cardCenter = newTop + rect.height / 2;

    const siblings = [...list.querySelectorAll('.lesson-card:not(.dragging)')];
    for (const sib of siblings) {
      const r = sib.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      const isBefore = placeholder.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_FOLLOWING;

      if (isBefore && cardCenter > mid) {
        swapWithFlip(sib, false);
        break;
      } else if (!isBefore && cardCenter < mid) {
        swapWithFlip(sib, true);
        break;
      }
    }
  }

  async function onUp() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);

    suppressNextClick = true;
    setTimeout(() => { suppressNextClick = false; }, 120);

    list.insertBefore(card, placeholder);
    placeholder.remove();

    card.classList.remove('dragging');
    card.style.width = '';
    card.style.left = '';
    card.style.top = '';

    list.querySelectorAll('.lesson-card').forEach(el => {
      el.style.transition = '';
      el.style.transform = '';
    });

    await applyDraggedOrder();
  }

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

async function applyDraggedOrder() {
  const list = document.getElementById('lessonsList');
  const orderedIds = [...list.querySelectorAll('.lesson-card')].map(el => Number(el.dataset.lessonId));
  const dayLessons = lessonsCache
    .filter(l => l.day_of_week === selectedDay)
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);

  const originalIds = dayLessons.map(l => l.id);
  if (JSON.stringify(orderedIds) === JSON.stringify(originalIds)) return;

  const updates = [];

  orderedIds.forEach((id, idx) => {
    const lesson = lessonsCache.find(l => l.id === id);
    const newNum = idx + 1;
    const newTime = LESSON_TIMES[newNum] || lesson?.lesson_time || '';
    if (!lesson || (lesson.lesson_number === newNum && lesson.lesson_time === newTime)) return;

    lesson.lesson_number = newNum;
    lesson.lesson_time = newTime;
    updates.push({ id, lesson_number: newNum, lesson_time: newTime });
  });

  if (!updates.length) return;
  renderLessons();

  const results = await Promise.all(
    updates.map(u => db.from('lessons').update({
      lesson_number: u.lesson_number,
      lesson_time: u.lesson_time
    }).eq('id', u.id))
  );

  const err = results.find(r => r.error)?.error;
  if (err) {
    await showIosAlert('Не удалось сохранить новый порядок: ' + err.message, 'Ошибка');
    await loadHwData();
  }
}

async function toggleDone(lessonId) {
  const wasDone = completedSet.has(lessonId);
  const card = document.querySelector(`.lesson-card[data-lesson-id="${lessonId}"]`);
  const checkBtn = card?.querySelector('.check-btn');
  const lessonObj = lessonsCache.find(x => x && x.id === lessonId);

  if (wasDone) {
    completedSet.delete(lessonId);
    card?.classList.remove('done');
    if (checkBtn) { checkBtn.classList.remove('checked'); checkBtn.innerHTML = ''; }
    await db.from('user_completions').delete().eq('user_id', currentUser.id).eq('lesson_id', lessonId);
  } else {
    completedSet.add(lessonId);
    card?.classList.add('done');
    if (checkBtn) { checkBtn.classList.add('checked'); checkBtn.innerHTML = ICON.check; }
    await db.from('user_completions').upsert({ user_id: currentUser.id, lesson_id: lessonId, completed: true });
  }
  if (typeof logAppActivity === 'function') {
    logAppActivity('toggle_done', `${wasDone ? 'Снял' : 'Выполнил'}: ${lessonObj?.subject || 'Урок'}`);
  }
}

// --- Автоподбор учителя ---
function normSubj(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,—–\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findTeacherForSubject(rawSubject) {
  const q = normSubj(rawSubject);
  if (q.length < 2) return null;

  for (const rule of TEACHER_RULES) {
    if (rule.keys.includes(q)) return rule.teacher;
  }
  for (const rule of TEACHER_RULES) {
    if (rule.keys.some(k => k.startsWith(q) || q.startsWith(k))) {
      return rule.teacher;
    }
  }

  for (const l of lessonsCache) {
    if (!l.subject || !l.teacher || isWindowLesson(l)) continue;
    const s = normSubj(l.subject);
    if (s === q || (q.length >= 3 && s.startsWith(q))) {
      return l.teacher.trim();
    }
  }

  return null;
}

// --- Основное расписание и очистка ДЗ дня ---
async function clearCurrentDayHomework() {
  const dayName = DAYS.find(d => d.id === selectedDay)?.full || 'этот день';
  const dayLessons = lessonsCache.filter(l => l.day_of_week === selectedDay);
  const withHw = dayLessons.filter(l =>
    String(l.homework || '').trim()
    || (l.photo_urls || []).length
    || (Array.isArray(l.attachments) && l.attachments.length)
  );

  if (!withHw.length) {
    showToast(`За этот день (${dayName}) ДЗ и так нет`);
    return;
  }

  const ok = await showIosConfirm(`Удалить всё домашнее задание, фото и файлы (${dayName})? Уроки в расписании сохранятся.`, {
    title: 'Удаление ДЗ',
    danger: true
  });
  if (!ok) return;

  const btn = document.getElementById('clearDayHwBtn');
  if (btn) btn.disabled = true;

  try {
    const { error } = await db
      .from('lessons')
      .update({ homework: '', photo_urls: [], attachments: [] })
      .eq('day_of_week', selectedDay);

    if (error) throw error;

    await loadHwData();
    showToast(`Всё ДЗ (${dayName}) удалено`);
  } catch (err) {
    await showIosAlert('Ошибка удаления ДЗ: ' + err.message, 'Ошибка');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function saveCurrentDayAsBase() {
  const dayName = DAYS.find(d => d.id === selectedDay)?.full || 'этот день';
  const dayLessons = lessonsCache
    .filter(l => l.day_of_week === selectedDay)
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);

  if (!dayLessons.length) {
    showToast('На этот день нет уроков для сохранения');
    return;
  }
  const ok = await showIosConfirm(`Сделать текущее расписание (${dayName}) основным?`, {
    title: 'Основное расписание'
  });
  if (!ok) return;

  const btn = document.getElementById('menuSaveBaseBtn');
  if (btn) btn.disabled = true;

  try {
    const { error: delErr } = await db.from('base_lessons').delete().eq('day_of_week', selectedDay);
    if (delErr) throw delErr;

    const rows = dayLessons.map(l => ({
      day_of_week: selectedDay,
      lesson_number: l.lesson_number,
      subject: l.subject,
      teacher: isWindowLesson(l) ? '' : (l.teacher || findTeacherForSubject(l.subject) || ''),
      lesson_time: LESSON_TIMES[l.lesson_number] || l.lesson_time || ''
    }));

    const { error: insErr } = await db.from('base_lessons').insert(rows);
    if (insErr) throw insErr;

    showToast(`Основное расписание (${dayName}) сохранено`);
  } catch (err) {
    await showIosAlert('Ошибка сохранения основного расписания: ' + err.message, 'Ошибка');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function fetchBaseScheduleForDay(dayId = selectedDay) {
  try {
    const { data, error } = await db
      .from('base_lessons')
      .select('*')
      .eq('day_of_week', dayId)
      .order('lesson_number', { ascending: true });
    if (!error && Array.isArray(data) && data.length) {
      return { rows: data, fromDb: true };
    }
  } catch (e) {}
  return {
    rows: (DEFAULT_BASE_SCHEDULE[dayId] || []).map(item => ({ ...item, day_of_week: dayId })),
    fromDb: false
  };
}

async function restoreDayFromBase() {
  const dayName = DAYS.find(d => d.id === selectedDay)?.full || 'этот день';
  const ok = await showIosConfirm(`Загрузить основное расписание на ${dayName}? Текущие уроки и ДЗ за этот день будут заменены.`, {
    title: 'Загрузка расписания',
    danger: true
  });
  if (!ok) return;

  const btn = document.getElementById('menuLoadBaseBtn');
  if (btn) btn.disabled = true;

  try {
    const { rows: baseRows } = await fetchBaseScheduleForDay(selectedDay);

    const { error: delErr } = await db.from('lessons').delete().eq('day_of_week', selectedDay);
    if (delErr) throw delErr;

    if (baseRows.length) {
      const payload = baseRows.map(r => ({
        day_of_week: selectedDay,
        lesson_number: r.lesson_number,
        subject: r.subject,
        teacher: r.teacher || '',
        lesson_time: r.lesson_time || LESSON_TIMES[r.lesson_number] || '',
        homework: '',
        is_cancelled: false,
        photo_urls: [],
        attachments: []
      }));
      const { error: insErr } = await db.from('lessons').insert(payload);
      if (insErr) throw insErr;
    }

    await loadHwData();
    showToast(`Основное расписание (${dayName}) загружено`);
  } catch (err) {
    await showIosAlert('Ошибка загрузки: ' + err.message, 'Ошибка');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function showBaseScheduleModal() {
  const dayId = selectedDay;
  const dayName = DAYS.find(d => d.id === dayId)?.full || 'День';
  const modal = document.getElementById('modalContent');
  if (!modal) return;

  modal.innerHTML = `
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" class="close-x" onclick="closeModal()" aria-label="Закрыть">${ICON.close}</button>
      </div>
      <h3>Основное · ${esc(dayName)}</h3>
      <span class="modal-head-spacer"></span>
    </div>
    <div class="empty">Загрузка основного расписания...</div>
  `;
  openModal();

  const { rows, fromDb } = await fetchBaseScheduleForDay(dayId);
  const bodyHtml = rows.length ? `
    <div class="base-preview-list">
      ${rows.map(r => {
        const win = isWindowLesson(r);
        const timeStr = r.lesson_time || LESSON_TIMES[r.lesson_number] || '';
        return `
          <div class="base-preview-row ${win ? 'is-window' : ''}">
            <span class="base-preview-num">${esc(r.lesson_number)}</span>
            <span class="base-preview-subj">${esc(win ? 'Нет урока' : r.subject)}</span>
            ${timeStr ? `<span class="base-preview-time">${esc(timeStr)}</span>` : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '<div class="empty">Основное расписание для этого дня пустое</div>';

  modal.innerHTML = `
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" class="close-x" onclick="closeModal()" aria-label="Закрыть">${ICON.close}</button>
      </div>
      <h3>Основное · ${esc(dayName)}</h3>
      ${rows.length
        ? `<div class="modal-head-right"><button type="button" class="btn modal-head-save" onclick="closeModal(); restoreDayFromBase();">Загрузить</button></div>`
        : '<span class="modal-head-spacer"></span>'}
    </div>
    <div class="stack">
      <div style="font-size:12px; color:var(--muted);">${fromDb ? 'Сохранённый шаблон класса' : 'Стандартное расписание по умолчанию'}</div>
      ${bodyHtml}
    </div>
  `;
}

function runDayEditAction(action) {
  if (typeof closeDayEditMenu === 'function') closeDayEditMenu();
  if (action === 'save') saveCurrentDayAsBase();
  else if (action === 'load') restoreDayFromBase();
  else if (action === 'show') showBaseScheduleModal();
}

// --- Вложения (файлы к ДЗ) ---
async function uploadLessonFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const statusEl = document.getElementById('lessonFilesStatus');
  if (statusEl) statusEl.textContent = 'Загрузка файлов...';

  for (const file of files) {
    if (file.size > MAX_LESSON_FILE_MB * 1024 * 1024) {
      showToast(`Файл «${file.name}» больше ${MAX_LESSON_FILE_MB} МБ`);
      continue;
    }

    const safeExt = (file.name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '');
    const storagePath = `${selectedDay}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${safeExt}`;

    const { error } = await db.storage
      .from(LESSON_FILES_BUCKET)
      .upload(storagePath, file, { contentType: file.type || 'application/octet-stream' });

    if (error) {
      showToast('Ошибка загрузки: ' + error.message);
      continue;
    }

    const { data: pub } = db.storage
      .from(LESSON_FILES_BUCKET)
      .getPublicUrl(storagePath);

    editingAttachments.push({
      type: 'file',
      name: file.name,
      url: pub.publicUrl,
      path: storagePath,
      ext: getFileExtLabel(file.name),
      size: file.size
    });
  }

  if (statusEl) statusEl.textContent = '';
  renderEditorAttachments();
}

async function removeEditingAttachment(index) {
  const item = editingAttachments[index];
  if (!item) return;

  if (item.type === 'file' && item.path) {
    await db.storage.from(LESSON_FILES_BUCKET).remove([item.path]).catch(() => {});
  }
  editingAttachments.splice(index, 1);
  renderEditorAttachments();
}

function renderEditorAttachments() {
  const listEl = document.getElementById('editorAttachList');
  if (!listEl) return;

  if (!editingAttachments.length) {
    listEl.innerHTML = '';
    return;
  }

  listEl.innerHTML = editingAttachments.map((item, idx) => {
    const isLink = item.type === 'link';
    const sub = isLink ? item.url : (formatFileSize(item.size) || 'Файл');
    return `
      <div class="attach-item editor-item">
        <div class="attach-badge ${isLink ? 'link' : ''}">${esc(item.ext || (isLink ? 'URL' : 'FILE'))}</div>
        <div class="attach-info">
          <div class="attach-title">${esc(item.name)}</div>
          <div class="attach-sub">${esc(sub)}</div>
        </div>
        <button type="button" class="attach-del" onclick="removeEditingAttachment(${idx})" title="Удалить">
          ${ICON.close}
        </button>
      </div>
    `;
  }).join('');
}

function renderLessonAttachmentsHTML(attachments = []) {
  if (!Array.isArray(attachments) || !attachments.length) return '';

  const rows = attachments.map(item => {
    const isLink = item.type === 'link';
    const sub = isLink ? item.url : (formatFileSize(item.size) || 'Нажмите, чтобы открыть или скачать');
    return `
      <a class="attach-item" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer" ${isLink ? '' : `download="${esc(item.name)}"`}>
        <div class="attach-badge ${isLink ? 'link' : ''}">${esc(item.ext || (isLink ? 'URL' : 'FILE'))}</div>
        <div class="attach-info">
          <div class="attach-title">${esc(item.name)}</div>
          <div class="attach-sub">${esc(sub)}</div>
        </div>
        <span class="about-chevron">›</span>
      </a>
    `;
  }).join('');

  return `
    <div style="margin-top:12px;">
      <div class="lesson-full-section-label" style="margin-bottom:8px;">Файлы и материалы</div>
      <div class="attach-list">${rows}</div>
    </div>
  `;
}

// --- Модалка урока / окна ---
function updateAutoMetaPreview() {
  const box = document.getElementById('autoMetaPreview');
  if (!box) return;
  const num = parseInt(document.getElementById('edNum')?.value, 10) || 1;
  const timeStr = LESSON_TIMES[num] || 'время не задано';
  const dayName = DAYS.find(d => d.id === selectedDay)?.full || '';

  if (editorType === 'window') {
    box.innerHTML = `${ICON.clock}<span>${esc(dayName)} · ${esc(timeStr)}</span>`;
    return;
  }

  const subj = document.getElementById('edSubj')?.value || '';
  const teacher = findTeacherForSubject(subj);
  const parts = [dayName, timeStr];
  if (teacher) parts.push(teacher);
  box.innerHTML = `${ICON.clock}<span>${parts.map(esc).join(' · ')}</span>`;
}

function switchEditorType(type) {
  editorType = type;
  const isWin = type === 'window';

  const slider = document.getElementById('editorTypeSlider');
  if (slider) slider.style.setProperty('--idx', isWin ? 1 : 0);
  document.getElementById('edTypeLesson')?.classList.toggle('active', !isWin);
  document.getElementById('edTypeWindow')?.classList.toggle('active', isWin);

  document.getElementById('subjFieldWrap')?.classList.toggle('hidden', isWin);
  document.getElementById('hwFieldWrap')?.classList.toggle('hidden', isWin);
  document.getElementById('cancelFieldWrap')?.classList.toggle('hidden', isWin);
  document.getElementById('silentHwWrap')?.classList.toggle('hidden', isWin);
  document.getElementById('photosFieldWrap')?.classList.toggle('hidden', isWin);
  document.getElementById('filesFieldWrap')?.classList.toggle('hidden', isWin);

  const hwLabel = document.getElementById('hwLabel');
  const hwInput = document.getElementById('edHw');
  if (hwLabel) hwLabel.textContent = 'Домашнее задание';
  if (hwInput) hwInput.placeholder = 'Что задали...';

  if (!isWin) {
    const subjInput = document.getElementById('edSubj');
    if (subjInput && normSubj(subjInput.value) === 'нет урока') {
      subjInput.value = '';
    }
  }
  updateAutoMetaPreview();
}

const TELEGRAM_SHARE_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.6c.3-1.2-.9-2.1-2-1.6L2.7 10.1c-1.2.5-1.1 2.2.1 2.6l4.4 1.4 1.7 5.3c.3.9 1.5 1.1 2.1.4l2.5-2.7 4.7 3.5c.9.7 2.2.2 2.4-.9L21.9 4.6zM9.2 13.7l8.9-5.8-6.9 7.4-.3 3.2-1.4-4.2-.3-.6z"/></svg>`;

function getDayTitleById(dayId) {
  const found = (typeof DAYS !== 'undefined' ? DAYS : []).find(d => d.id === Number(dayId));
  return found ? found.full : '';
}

function getShareDateForLesson(lesson, now = new Date()) {
  if (lesson?.archived_at) {
    const dt = new Date(lesson.archived_at);
    if (!Number.isNaN(dt.getTime())) return dt;
  }
  const ref = (now instanceof Date && !Number.isNaN(now.getTime())) ? new Date(now.getTime()) : new Date();
  ref.setHours(12, 0, 0, 0);
  const dow = ref.getDay(); // 0=Sun..6=Sat
  const monday = new Date(ref);
  if (dow === 6) monday.setDate(ref.getDate() + 2);
  else if (dow === 0) monday.setDate(ref.getDate() + 1);
  else monday.setDate(ref.getDate() - (dow - 1));
  const targetDow = Math.min(6, Math.max(1, Number(lesson?.day_of_week) || (dow === 0 ? 1 : dow)));
  monday.setDate(monday.getDate() + (targetDow - 1));
  return monday;
}

function formatShareDateRu(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  } catch (e) {
    return '';
  }
}

function buildHomeworkShareText(lesson, opts) {
  if (!lesson) return '';
  const options = opts || {};
  const includePhotoCount = options.includePhotoCount !== false;
  const includePhotoUrls = Boolean(options.includePhotoUrls);
  const dayTitle = getDayTitleById(lesson.day_of_week);
  const shareDate = formatShareDateRu(getShareDateForLesson(lesson, options.now));
  const dateLine = [dayTitle, shareDate].filter(Boolean).join(', ');
  const subject = lesson.subject || 'Урок';

  let text = `📚 ${subject}`;
  if (dateLine) text += `\n📅 ${dateLine}`;
  if (lesson.is_cancelled) text += '\n⚠️ Урок отменён';
  const hw = String(lesson.homework || '').trim();
  text += hw ? `\nДЗ: ${hw}` : '\nДЗ: не задано';

  const photoUrls = Array.isArray(lesson.photo_urls) ? lesson.photo_urls.filter(Boolean) : [];
  const attach = Array.isArray(lesson.attachments) ? lesson.attachments : [];
  if (includePhotoUrls && photoUrls.length > 1) {
    text += `\n🖼 Ещё фото:\n${photoUrls.slice(1).join('\n')}`;
  } else if (includePhotoCount && !includePhotoUrls && photoUrls.length) {
    text += `\n🖼 Фото: ${photoUrls.length} шт.`;
  }
  if (attach.length) text += `\n📎 Материалы: ${attach.map(a => a.name).join(', ')}`;
  return text;
}

function canWebShareFiles(sampleText) {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function' || typeof File !== 'function') {
    return false;
  }
  try {
    const probe = new File([new Uint8Array([1])], 'probe.jpg', { type: 'image/jpeg' });
    return navigator.canShare({ files: [probe], text: sampleText || 'ДЗ' });
  } catch (e) {
    return false;
  }
}

async function fetchSharePhotoFiles(urls) {
  if (!Array.isArray(urls) || !urls.length || typeof fetch !== 'function' || typeof File !== 'function') return [];
  const settled = await Promise.allSettled(
    urls.slice(0, 10).map(async (url, idx) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
      const ext = mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg');
      return new File([blob], `hw-photo-${idx + 1}.${ext}`, { type: mime });
    })
  );
  return settled.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
}

async function openTelegramShareForLesson(lesson) {
  if (!lesson) return;
  const photoUrls = Array.isArray(lesson.photo_urls) ? lesson.photo_urls.filter(Boolean) : [];
  const fallbackText = buildHomeworkShareText(lesson, { includePhotoCount: true });

  if (photoUrls.length && canWebShareFiles(fallbackText)) {
    try {
      const files = await fetchSharePhotoFiles(photoUrls);
      if (files.length) {
        const shareText = buildHomeworkShareText(lesson, { includePhotoCount: false });
        const payload = { files, text: shareText };
        if (navigator.canShare(payload)) {
          await navigator.share(payload);
          return;
        }
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }

  const tgUrl = photoUrls.length
    ? `https://t.me/share/url?url=${encodeURIComponent(photoUrls[0])}&text=${encodeURIComponent(buildHomeworkShareText(lesson, { includePhotoCount: false, includePhotoUrls: true }))}`
    : `https://t.me/share/url?url=%20&text=${encodeURIComponent(fallbackText)}`;
  try {
    const win = window.open(tgUrl, '_blank');
    if (win) {
      try { win.opener = null; } catch (e) {}
      return;
    }
  } catch (e) {}

  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const a = document.createElement('a');
    a.href = tgUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body?.appendChild?.(a);
    a.click?.();
    a.remove?.();
  }
}

function shareHomeworkToTelegram(lessonId) {
  const l = lessonsCache.find(x => x.id === lessonId);
  if (l) openTelegramShareForLesson(l);
}

function shareArchivedHwToTelegram(entryId) {
  const entry = loadHomeworkArchive().find(x => x.id === entryId);
  if (entry) openTelegramShareForLesson(entry);
}

function openLessonModal(lessonId) {
  const l = lessonId ? lessonsCache.find(x => x.id === lessonId) : null;

  if (!isAdmin()) {
    if (!l) return;
    const isWinStudent = isWindowLesson(l);
    const liveInfo = getCurrentLessonLiveInfo(l);
    const photos = (l.photo_urls || []).map((url, idx) => `
      <div class="photo-item">
        <img src="${esc(url)}" onclick="openLessonPhotoLightbox(${l.id}, ${idx})" alt="" />
      </div>
    `).join('');
    const attachmentsHtml = renderLessonAttachmentsHTML(l.attachments);
    const meta = getActualLessonTimeStr(l) ? esc(getActualLessonTimeStr(l)) : '';

    const studentPhotosCount = (l.photo_urls || []).length;
    document.getElementById('modalContent').innerHTML = `
      <div class="modal-head">
        <div class="modal-head-left">
          <button type="button" class="close-x" onclick="closeModal()" aria-label="Закрыть">${ICON.close}</button>
        </div>
        <div class="modal-head-center">
          <h3>${l.lesson_number}. ${esc(isWinStudent ? 'Нет урока' : l.subject)}</h3>
          ${meta ? `<div style="font-size:13px; color:var(--muted); margin-top:4px;">${meta}</div>` : ''}
          ${liveInfo ? `<span class="now-countdown-pill" style="margin-top:6px;">До конца ${liveInfo.remainingMin} мин</span>` : ''}
          ${l.is_cancelled ? '<span class="badge red" style="margin-top:6px;">Урока не будет</span>' : ''}
        </div>
        <span class="modal-head-spacer"></span>
      </div>
      <div class="hw-box">${l.homework ? linkifyText(l.homework) : '<span style="color:var(--muted)">Домашнее задание не задано</span>'}</div>
      ${photos ? `<div class="photo-grid view-photo-grid" data-photo-count="${studentPhotosCount === 1 ? '1' : (studentPhotosCount === 2 ? '2' : 'many')}">${photos}</div>` : ''}
      ${attachmentsHtml}
      ${!isWinStudent ? `
        <button type="button" class="btn tg-share-btn" style="width:100%; margin-top:12px;" onclick="shareHomeworkToTelegram(${l.id})">
          ${TELEGRAM_SHARE_ICON}
          <span>Поделиться в Telegram</span>
        </button>
      ` : ''}
    `;
    openModal();
    if (typeof logAppActivity === 'function') logAppActivity('view_lesson', l.subject || 'Урок');
    return;
  }

  const isWin = l ? isWindowLesson(l) : false;
  editorType = isWin ? 'window' : 'lesson';
  editingPhotos = l ? [...(l.photo_urls || [])] : [];
  editingAttachments = Array.isArray(l?.attachments)
    ? JSON.parse(JSON.stringify(l.attachments))
    : [];
  pendingFiles = [];

  const dayLessons = lessonsCache.filter(x => x.day_of_week === selectedDay);
  const numVal = l ? l.lesson_number : dayLessons.length + 1;
  const idArg = l ? l.id : 'null';

  document.getElementById('modalContent').innerHTML = `
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" class="close-x" onclick="closeModal()" aria-label="Отмена">${ICON.close}</button>
        ${l ? `<button type="button" class="modal-head-del" onclick="deleteLesson(${l.id})" title="Удалить" aria-label="Удалить">${ICON.trash}</button>` : ''}
      </div>
      <h3>${l ? (isWin ? 'Окно' : 'Урок и ДЗ') : 'Новый урок'}</h3>
      <div class="modal-head-right">
        <button type="button" id="saveLessonBtn" class="btn modal-head-save" onclick="saveLesson(${idArg})">Сохранить</button>
      </div>
    </div>
    <div class="stack">
      <div class="segmented" style="--cols:2;">
        <div class="seg-slider" id="editorTypeSlider" style="--idx:${isWin ? 1 : 0};"></div>
        <button type="button" id="edTypeLesson" class="${!isWin ? 'active' : ''}" onclick="switchEditorType('lesson')">Урок</button>
        <button type="button" id="edTypeWindow" class="${isWin ? 'active' : ''}" onclick="switchEditorType('window')">Окно (нет урока)</button>
      </div>

      <div class="row">
        <div class="field" style="width:92px;">
          <label>Урок №</label>
          <input id="edNum" type="number" min="1" max="12" value="${numVal}" oninput="updateAutoMetaPreview()" />
        </div>
        <div id="subjFieldWrap" class="field" style="flex:1;">
          <label>Предмет</label>
          <input id="edSubj" list="subjectSuggestions" type="text"
            value="${l && !isWin ? esc(l.subject) : ''}"
            placeholder="Введите предмет..." />
        </div>
      </div>

      <div id="autoMetaPreview" class="auto-meta"></div>

      <div id="hwFieldWrap" class="field">
        <label id="hwLabel">Домашнее задание</label>
        <textarea id="edHw" placeholder="Что задали...">${l ? esc(l.homework) : ''}</textarea>
      </div>

      <label id="cancelFieldWrap" class="toggle-row">
        <input id="edCancel" type="checkbox" ${l?.is_cancelled ? 'checked' : ''} />
        <span>Урока не будет (отменён)</span>
      </label>

      ${isSuperAdmin() ? `
        <label id="silentHwWrap" class="toggle-row silent-toggle">
          <input id="edSilentHw" type="checkbox" />
          <span>Бесшумно (не отправлять уведомление)</span>
        </label>
      ` : ''}

      <div id="photosFieldWrap" class="field">
        <label>Фотографии к ДЗ</label>
        <div id="edPhotoGrid" class="photo-grid"></div>
        <label class="upload-zone">
          ${ICON.photoSm}
          <span>Добавить фотографии</span>
          <input id="edPhotoFile" type="file" accept="image/*" multiple class="hidden" onchange="handleNewPhotos(this.files)" />
        </label>
      </div>

      <div id="filesFieldWrap" class="field">
        <label>Файлы к ДЗ (PDF, Word, презентации, архивы)</label>
        <div id="editorAttachList" class="attach-list"></div>
        <label class="upload-zone">
          ${ICON.plus}
          <span>Прикрепить файлы</span>
          <input type="file" multiple class="hidden"
                 accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.rtf,.csv,.zip,.rar,.7z"
                 onchange="uploadLessonFiles(this.files); this.value='';" />
        </label>
        <div id="lessonFilesStatus" class="msg"></div>
      </div>

      <div id="edMsg" class="msg"></div>

      ${l && !isWin ? `
        <button type="button" class="btn tg-share-btn sm" style="width:100%;" onclick="shareHomeworkToTelegram(${l.id})">
          ${TELEGRAM_SHARE_ICON}
          <span>Поделиться в Telegram</span>
        </button>
      ` : ''}
    </div>
  `;

  const subjInput = document.getElementById('edSubj');
  subjInput?.addEventListener('input', updateAutoMetaPreview);
  subjInput?.addEventListener('change', updateAutoMetaPreview);

  switchEditorType(editorType);
  renderEditingPhotos();
  renderEditorAttachments();
  openModal();
}

function handleNewPhotos(fileList) {
  for (const file of fileList) {
    pendingFiles.push({ file, preview: URL.createObjectURL(file) });
  }
  renderEditingPhotos();
}

function renderEditingPhotos() {
  const grid = document.getElementById('edPhotoGrid');
  if (!grid) return;
  const backdrop = document.getElementById('modalBackdrop');
  const modal = document.getElementById('modalContent');
  const isOpen = Boolean(backdrop?.classList.contains('open') && modal);
  const prevH = isOpen ? (modal.offsetHeight || 0) : 0;

  const savedHtml = editingPhotos.map((url, idx) => `
    <div class="photo-item">
      <img src="${esc(url)}" onclick="openLightbox('${esc(url)}')" />
      <button type="button" class="photo-del" onclick="editingPhotos.splice(${idx},1); renderEditingPhotos();">${ICON.close}</button>
    </div>
  `).join('');
  const pendingHtml = pendingFiles.map((item, idx) => `
    <div class="photo-item">
      <img src="${item.preview}" onclick="openLightbox('${item.preview}')" />
      <button type="button" class="photo-crop-btn" onclick="cropPendingHwPhoto(${idx})">Обрезать</button>
      <button type="button" class="photo-del" onclick="pendingFiles.splice(${idx},1); renderEditingPhotos();">${ICON.close}</button>
    </div>
  `).join('');
  grid.innerHTML = savedHtml + pendingHtml;

  if (modal && typeof bindModalPhotoExpand === 'function') {
    bindModalPhotoExpand(modal);
  }
  if (isOpen && prevH > 0 && typeof animateModalHeight === 'function') {
    animateModalHeight(modal, prevH);
  }
}

async function cropPendingHwPhoto(idx) {
  const item = pendingFiles[idx];
  if (!item) return;

  const draft = {
    num: document.getElementById('edNum')?.value,
    subj: document.getElementById('edSubj')?.value,
    hw: document.getElementById('edHw')?.value,
    cancel: document.getElementById('edCancel')?.checked,
    silent: document.getElementById('edSilentHw')?.checked,
    attachments: JSON.parse(JSON.stringify(editingAttachments)),
    saveBtnAttr: document.getElementById('saveLessonBtn')?.getAttribute('onclick')
  };
  const lessonIdMatch = draft.saveBtnAttr?.match(/saveLesson\((null|\d+)\)/);
  const currentLessonId = lessonIdMatch && lessonIdMatch[1] !== 'null' ? Number(lessonIdMatch[1]) : null;

  const cropped = await openImageCropper(item.file, { circle: false, free: true, maxSize: 1440 });

  openLessonModal(currentLessonId);
  if (draft.num) document.getElementById('edNum').value = draft.num;
  if (draft.subj && document.getElementById('edSubj')) document.getElementById('edSubj').value = draft.subj;
  if (draft.hw) document.getElementById('edHw').value = draft.hw;
  if (document.getElementById('edCancel')) document.getElementById('edCancel').checked = Boolean(draft.cancel);
  if (document.getElementById('edSilentHw')) document.getElementById('edSilentHw').checked = Boolean(draft.silent);
  editingAttachments = draft.attachments;
  renderEditorAttachments();
  updateAutoMetaPreview();

  if (cropped) {
    URL.revokeObjectURL(item.preview);
    const newFile = new File([cropped], 'cropped.jpg', { type: 'image/jpeg' });
    pendingFiles[idx] = { file: newFile, preview: URL.createObjectURL(newFile) };
  }
  renderEditingPhotos();
}

async function saveLesson(lessonId) {
  const btn = document.getElementById('saveLessonBtn');
  const msg = document.getElementById('edMsg');
  msg.textContent = '';

  const existing = lessonId ? lessonsCache.find(x => x.id === lessonId) : null;
  const silentHw = isSuperAdmin() && Boolean(document.getElementById('edSilentHw')?.checked);
  const day_of_week = existing ? existing.day_of_week : selectedDay;
  const lesson_number = parseInt(document.getElementById('edNum').value, 10) || 1;
  const lesson_time = LESSON_TIMES[lesson_number] || '';
  const homework = document.getElementById('edHw').value.trim();

  let payload;

  if (editorType === 'window') {
    payload = {
      day_of_week,
      lesson_number,
      subject: 'Нет урока',
      teacher: '',
      lesson_time,
      homework: '',
      is_cancelled: false,
      photo_urls: [],
      attachments: []
    };
  } else {
    const subject = document.getElementById('edSubj').value.trim();
    const is_cancelled = document.getElementById('edCancel').checked;

    if (!subject) { msg.textContent = 'Введите название предмета'; return; }

    const teacher = findTeacherForSubject(subject)
      || (existing && normSubj(existing.subject) === normSubj(subject) ? existing.teacher : '')
      || '';

    btn.disabled = true;
    btn.textContent = 'Сохранение...';

    try {
      for (const item of pendingFiles) {
        const compressed = await compressImage(item.file, 2560, 0.92);
        const path = `${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`;
        const { error: upErr } = await db.storage.from('diary-photos').upload(path, compressed, {
          contentType: 'image/jpeg'
        });
        if (upErr) throw upErr;
        const { data: pub } = db.storage.from('diary-photos').getPublicUrl(path);
        editingPhotos.push(pub.publicUrl);
      }
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false;
      btn.textContent = 'Сохранить';
      return;
    }

    payload = {
      day_of_week,
      lesson_number,
      subject,
      teacher,
      lesson_time,
      homework,
      is_cancelled,
      photo_urls: editingPhotos,
      attachments: editingAttachments
    };
  }

  btn.disabled = true;
  btn.textContent = 'Сохранение...';

  try {
    const prevHw = String(existing?.homework || '').trim();
    const prevPhotos = existing?.photo_urls || [];
    const prevAttach = Array.isArray(existing?.attachments) ? existing.attachments : [];
    const hadHwBefore = Boolean(prevHw || prevPhotos.length || prevAttach.length);

    const newHw = String(payload.homework || '').trim();
    const newPhotos = payload.photo_urls || [];
    const newAttach = payload.attachments || [];
    const hasNewContent = !isWindowLesson(payload) && Boolean(newHw || newPhotos.length || newAttach.length);
    const hwChanged = newHw !== prevHw
      || JSON.stringify(newPhotos) !== JSON.stringify(prevPhotos)
      || JSON.stringify(newAttach) !== JSON.stringify(prevAttach);

    const cancelChanged = Boolean(existing?.is_cancelled) !== Boolean(payload.is_cancelled);

    let savedLessonId = lessonId;
    let savedRow = null;
    if (lessonId) {
      const { data: updatedRows, error } = await db.from('lessons').update(payload).eq('id', lessonId).select('*');
      if (error) throw error;
      savedRow = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows;
      if (!savedRow) {
        // Фолбэк на случай если select после update ограничен политикой, но строка обновилась
        savedRow = { ...(existing || {}), ...payload, id: lessonId };
      }
    } else {
      const { data: inserted, error } = await db.from('lessons').insert([payload]).select('*').single();
      if (error) throw error;
      savedRow = inserted || { ...payload };
      savedLessonId = inserted?.id || null;
    }

    if (savedRow) {
      const idx = lessonsCache.findIndex(x => x.id === savedRow.id);
      if (idx >= 0) lessonsCache[idx] = { ...lessonsCache[idx], ...savedRow };
      else lessonsCache.push(savedRow);
      await normalizeDayLessonNumbers(day_of_week, savedRow.id, lesson_number, true);
      renderLessons();
    }

    closeModal();
    await loadHwData();
    if (typeof logAppActivity === 'function') {
      logAppActivity('save_lesson', `${lessonId ? 'Изменил' : 'Добавил'}: ${subject || 'Урок'}`);
    }
    if (isWindowLesson(payload)) {
      showToast('Окно сохранено');
    } else if (savedLessonId) {
      if (hasNewContent && hwChanged) {
        if (silentHw) {
          showToast('ДЗ сохранено бесшумно');
        } else if (typeof triggerLessonHwPush === 'function') {
          triggerLessonHwPush(savedLessonId, hadHwBefore);
        }
      } else if (!hasNewContent || !hwChanged) {
        showToast('Сохранено');
      }
      if (cancelChanged && !silentHw && typeof triggerLessonCancelPush === 'function') {
        triggerLessonCancelPush(savedLessonId);
      }
    }
  } catch (err) {
    if (msg) msg.textContent = err.message;
    if (typeof showToast === 'function') showToast('Ошибка: ' + (err?.message || 'не удалось сохранить'));
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Сохранить';
    }
  }
}

async function deleteLesson(lessonId) {
  const ok = await showIosConfirm('Удалить эту запись из расписания?', { title: 'Удаление записи', danger: true });
  if (!ok) return;
  const delObj = lessonsCache.find(x => x && x.id === lessonId);
  const delDay = delObj?.day_of_week ?? selectedDay;
  const { error } = await db.from('lessons').delete().eq('id', lessonId);
  if (error) { await showIosAlert('Не удалось удалить: ' + error.message, 'Ошибка'); return; }
  lessonsCache = lessonsCache.filter(x => x && x.id !== lessonId);
  await normalizeDayLessonNumbers(delDay, null, null, true);
  if (typeof logAppActivity === 'function') logAppActivity('delete_lesson', delObj?.subject || `#${lessonId}`);
  closeModal();
  await loadHwData();
}

// --- Поиск и архив по предметам ---
function getLocalIsoDate(dateOrIso = new Date()) {
  const d = dateOrIso instanceof Date ? dateOrIso : new Date(dateOrIso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatArchiveGroupDate(isoDateStr) {
  if (!isoDateStr) return 'Без даты';
  const todayStr = getLocalIsoDate(new Date());
  const yestDate = new Date();
  yestDate.setDate(yestDate.getDate() - 1);
  const yestStr = getLocalIsoDate(yestDate);

  const [y, m, d] = isoDateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const pretty = dt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  if (isoDateStr === todayStr) return `Сегодня · ${pretty}`;
  if (isoDateStr === yestStr) return `Вчера · ${pretty}`;
  return pretty;
}

function formatArchiveShortDdMm(dateOrIso) {
  const d = dateOrIso instanceof Date ? dateOrIso : new Date(dateOrIso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getArchiveSubjectList() {
  const set = new Set();
  lessonsCache.forEach(l => {
    if (l && !isWindowLesson(l) && !isExcludedFromSearch(l) && l.subject) set.add(String(l.subject).trim());
  });
  loadHomeworkArchive().forEach(a => {
    if (a?.subject && !isExcludedFromSearch(a)) set.add(String(a.subject).trim());
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'));
}

function setArchiveViewMode(mode) {
  archiveViewMode = mode === 'archive' ? 'archive' : 'current';
  const slider = document.getElementById('archiveModeSlider');
  if (slider) slider.style.setProperty('--idx', archiveViewMode === 'archive' ? 1 : 0);
  document.getElementById('archModeCurBtn')?.classList.toggle('active', archiveViewMode === 'current');
  document.getElementById('archModeHistBtn')?.classList.toggle('active', archiveViewMode === 'archive');
  document.getElementById('archiveDateBar')?.classList.toggle('hidden', archiveViewMode !== 'archive');
  renderSearchArchiveResults();
}

function updateArchiveDatePickerUI() {
  const pickerBtn = document.getElementById('archiveDatePickerBtn');
  const pickerLabel = document.getElementById('archiveDatePickerLabel');
  const isExact = archiveDatePreset === 'exact' && Boolean(archiveExactDate);
  if (pickerBtn) pickerBtn.classList.toggle('active', isExact);
  if (pickerLabel) {
    if (isExact) {
      const [y, m, d] = archiveExactDate.split('-').map(Number);
      const dt = new Date(y, (m || 1) - 1, d || 1);
      pickerLabel.textContent = Number.isNaN(dt.getTime())
        ? archiveExactDate
        : dt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
    } else {
      pickerLabel.textContent = 'Дата';
    }
  }
}

function setArchiveDatePreset(preset) {
  archiveDatePreset = preset || 'all';
  if (archiveDatePreset !== 'exact') {
    archiveExactDate = '';
    const inp = document.getElementById('archiveDateInput');
    if (inp) inp.value = '';
  }
  document.querySelectorAll('#archiveDateBar .req-chip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.preset === archiveDatePreset);
  });
  updateArchiveDatePickerUI();
  renderSearchArchiveResults();
}

function setArchiveExactDate(val) {
  archiveExactDate = val || '';
  archiveDatePreset = archiveExactDate ? 'exact' : 'all';
  document.querySelectorAll('#archiveDateBar .req-chip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.preset === archiveDatePreset);
  });
  updateArchiveDatePickerUI();
  renderSearchArchiveResults();
}

let archiveSubjectMenuOpen = false;

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', (e) => {
    if (archiveSubjectMenuOpen && !e.target?.closest?.('#archiveSubjectDropdown')) {
      archiveSubjectMenuOpen = false;
      document.getElementById('archiveSubjectDropdown')?.classList.remove('open');
      document.getElementById('archiveSubjectBtn')?.setAttribute?.('aria-expanded', 'false');
    }
  });
}

function toggleArchiveSubjectMenu() {
  archiveSubjectMenuOpen = !archiveSubjectMenuOpen;
  document.getElementById('archiveSubjectDropdown')?.classList.toggle('open', archiveSubjectMenuOpen);
  document.getElementById('archiveSubjectBtn')?.setAttribute?.('aria-expanded', archiveSubjectMenuOpen ? 'true' : 'false');
}

function setArchiveSubject(subj) {
  archiveSelectedSubject = subj || 'ALL';
  archiveSubjectMenuOpen = false;
  const dd = document.getElementById('archiveSubjectDropdown');
  if (dd) dd.classList.remove('open');
  const btn = document.getElementById('archiveSubjectBtn');
  if (btn) btn.setAttribute?.('aria-expanded', 'false');
  const valEl = document.getElementById('archiveSubjectBtnVal');
  if (valEl) valEl.textContent = archiveSelectedSubject === 'ALL' ? 'Все предметы' : archiveSelectedSubject;
  document.querySelectorAll('#archiveSubjectDropdown .calc-dropdown-item').forEach(item => {
    const active = item.dataset.subject === archiveSelectedSubject;
    item.classList.toggle('active', active);
    const chk = item.querySelector?.('.calc-dropdown-check');
    if (chk) chk.classList.toggle('hidden', !active);
  });
  renderSearchArchiveResults();
}

function clearArchiveSearchQuery() {
  archiveSearchQuery = '';
  const inp = document.getElementById('archiveSearchInput');
  if (inp) {
    inp.value = '';
    inp.focus();
  }
  renderSearchArchiveResults();
}

function formatArchiveDate(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  } catch (e) {
    return '';
  }
}

function openFromArchiveLesson(lessonId, dayOfWeek) {
  closeSlideScreen();
  if (dayOfWeek && selectedDay !== Number(dayOfWeek)) {
    selectDay(Number(dayOfWeek));
  }
  openLessonModal(lessonId);
}

function openArchivedHomeworkModal(entryId) {
  const entry = loadHomeworkArchive().find(x => x.id === entryId);
  if (!entry) return;
  const photos = (entry.photo_urls || []).map(url => `
    <div class="photo-item">
      <img src="${esc(url)}" onclick="openLightbox('${esc(url)}')" alt="" />
    </div>
  `).join('');
  const attachmentsHtml = renderLessonAttachmentsHTML(entry.attachments);
  const dayFull = getDayTitleById(entry.day_of_week);
  const meta = [dayFull, entry.lesson_time, entry.teacher].filter(Boolean).map(esc).join(' · ');

  const archPhotosCount = (entry.photo_urls || []).length;
  document.getElementById('modalContent').innerHTML = `
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" class="close-x" onclick="closeModal()" aria-label="Закрыть">${ICON.close}</button>
      </div>
      <div class="modal-head-center">
        <h3>${esc(entry.subject)}</h3>
        ${meta ? `<div style="font-size:13px; color:var(--muted); margin-top:4px;">${meta}</div>` : ''}
        <span class="badge gray" style="margin-top:6px;">Архив · ${esc(formatArchiveDate(entry.archived_at))}</span>
      </div>
      <span class="modal-head-spacer"></span>
    </div>
    <div class="hw-box">${entry.homework ? linkifyText(entry.homework) : '<span style="color:var(--muted)">Текстового задания нет</span>'}</div>
    ${photos ? `<div class="photo-grid view-photo-grid" data-photo-count="${archPhotosCount === 1 ? '1' : (archPhotosCount === 2 ? '2' : 'many')}">${photos}</div>` : ''}
    ${attachmentsHtml}
    <button type="button" class="btn tg-share-btn" style="width:100%; margin-top:12px;" onclick="shareArchivedHwToTelegram('${esc(entry.id)}')">
      ${TELEGRAM_SHARE_ICON}
      <span>Поделиться в Telegram</span>
    </button>
  `;
  openModal();
}

function openArchiveDatePicker() {
  const inp = document.getElementById('archiveDateInput');
  if (!inp) return;
  try {
    if (typeof inp.showPicker === 'function') {
      inp.showPicker();
    } else {
      inp.focus();
      inp.click();
    }
  } catch (e) {
    inp.focus();
    inp.click();
  }
}

function openSearchArchive() {
  const container = document.getElementById('slideScreenContent');
  if (!container) return;
  archiveSearchQuery = '';
  archiveSelectedSubject = 'ALL';
  archiveSubjectMenuOpen = false;
  archiveDatePreset = 'all';
  archiveExactDate = '';

  const subjects = getArchiveSubjectList();
  container.innerHTML = `
    <div class="slide-topbar">
      <div class="slide-topbar-inner">
        <button type="button" class="slide-back-btn" onclick="closeSlideScreen()">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
          <span>Назад</span>
        </button>
        <div class="slide-title">Поиск и архив</div>
        <span></span>
      </div>
    </div>
    <div class="slide-body">
      <div class="search-bar-box">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="7"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <input id="archiveSearchInput" type="search" placeholder="Предмет, ДЗ, дата или файл..."
          oninput="archiveSearchQuery = this.value; renderSearchArchiveResults();" />
        <button type="button" id="archiveSearchClearBtn" class="search-clear-btn hidden" onclick="clearArchiveSearchQuery()" aria-label="Очистить">×</button>
      </div>

      <div id="archiveSubjectDropdown" class="calc-dropdown">
        <button type="button" id="archiveSubjectBtn" class="calc-dropdown-btn" onclick="toggleArchiveSubjectMenu()" aria-expanded="false">
          <span class="calc-dropdown-kicker">Предмет</span>
          <span class="calc-dropdown-val">
            <span id="archiveSubjectBtnVal">Все предметы</span>
            <span class="calc-dropdown-chev" aria-hidden="true">⌄</span>
          </span>
        </button>
        <div class="calc-dropdown-menu" role="listbox" aria-label="Выбор предмета для поиска">
          <button type="button" class="calc-dropdown-item active" data-subject="ALL" onclick="setArchiveSubject('ALL')">
            <span class="calc-dropdown-item-name">Все предметы</span>
            <span class="calc-dropdown-item-right">
              <span class="calc-dropdown-check">✓</span>
            </span>
          </button>
          ${subjects.length ? '<div class="calc-dropdown-divider"></div>' : ''}
          ${subjects.map(s => `
            <button type="button" class="calc-dropdown-item" data-subject="${esc(s)}" onclick="setArchiveSubject(this.dataset.subject)">
              <span class="calc-dropdown-item-name">${esc(s)}</span>
              <span class="calc-dropdown-item-right">
                <span class="calc-dropdown-check hidden">✓</span>
              </span>
            </button>
          `).join('')}
        </div>
      </div>

      <div class="segmented" style="--cols:2;">
        <div class="seg-slider" id="archiveModeSlider" style="--idx:${archiveViewMode === 'archive' ? 1 : 0};"></div>
        <button type="button" id="archModeCurBtn" class="${archiveViewMode === 'current' ? 'active' : ''}" onclick="setArchiveViewMode('current')">Текущая неделя</button>
        <button type="button" id="archModeHistBtn" class="${archiveViewMode === 'archive' ? 'active' : ''}" onclick="setArchiveViewMode('archive')">Архив ДЗ</button>
      </div>

      <div id="archiveDateBar" class="archive-date-bar ${archiveViewMode === 'archive' ? '' : 'hidden'}">
        <div class="archive-date-chips">
          <button type="button" class="req-chip active" data-preset="all" onclick="setArchiveDatePreset('all')">Все даты</button>
          <button type="button" class="req-chip" data-preset="today" onclick="setArchiveDatePreset('today')">Сегодня</button>
          <button type="button" class="req-chip" data-preset="yesterday" onclick="setArchiveDatePreset('yesterday')">Вчера</button>
          <button type="button" class="req-chip" data-preset="week" onclick="setArchiveDatePreset('week')">7 дней</button>
        </div>
        <button type="button" id="archiveDatePickerBtn" class="req-chip archive-date-picker" onclick="openArchiveDatePicker()" title="Выбрать конкретную дату">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="17" rx="3"></rect>
            <line x1="16" y1="2" x2="16" y2="6"></line>
            <line x1="8" y1="2" x2="8" y2="6"></line>
            <line x1="3" y1="10" x2="21" y2="10"></line>
          </svg>
          <span id="archiveDatePickerLabel">Дата</span>
          <input id="archiveDateInput" type="date" value="" onchange="setArchiveExactDate(this.value)" tabindex="-1" aria-label="Выбрать дату" />
        </button>
      </div>

      <div id="archiveResultsList" class="stack"></div>
    </div>
  `;

  openSlideScreen();
  renderSearchArchiveResults();
  setTimeout(() => document.getElementById('archiveSearchInput')?.focus(), 180);
}

function matchesArchiveDateFilter(item) {
  if (archiveDatePreset === 'all') return true;
  const iso = getLocalIsoDate(item.archived_at);
  if (!iso) return false;
  if (archiveDatePreset === 'exact') return iso === archiveExactDate;
  const today = new Date();
  const todayIso = getLocalIsoDate(today);
  if (archiveDatePreset === 'today') return iso === todayIso;
  if (archiveDatePreset === 'yesterday') {
    const yest = new Date(today);
    yest.setDate(yest.getDate() - 1);
    return iso === getLocalIsoDate(yest);
  }
  if (archiveDatePreset === 'week') {
    const itemMs = new Date(item.archived_at).getTime();
    return (Date.now() - itemMs) <= 7 * 24 * 3600 * 1000;
  }
  return true;
}

function renderSearchArchiveResults() {
  const list = document.getElementById('archiveResultsList');
  if (!list) return;

  const clearBtn = document.getElementById('archiveSearchClearBtn');
  if (clearBtn) clearBtn.classList.toggle('hidden', !archiveSearchQuery.trim());

  const q = archiveSearchQuery.trim().toLowerCase();
  const isArch = archiveViewMode === 'archive';
  const source = isArch
    ? loadHomeworkArchive().slice().sort((a, b) => new Date(b.archived_at || 0) - new Date(a.archived_at || 0))
    : lessonsCache.filter(l => !isWindowLesson(l)).sort((a, b) => a.day_of_week - b.day_of_week || a.lesson_number - b.lesson_number);

  const filtered = source.filter(item => {
    if (isExcludedFromSearch(item)) return false;
    const subj = String(item.subject || '').trim();
    if (archiveSelectedSubject !== 'ALL' && subj !== archiveSelectedSubject) return false;
    if (isArch && !matchesArchiveDateFilter(item)) return false;
    if (!q) return true;
    const attachNames = Array.isArray(item.attachments) ? item.attachments.map(a => `${a.name || ''} ${a.url || ''}`).join(' ') : '';
    const dateWords = isArch
      ? `${formatArchiveDate(item.archived_at)} ${formatArchiveGroupDate(getLocalIsoDate(item.archived_at))} ${formatArchiveShortDdMm(item.archived_at)}`
      : '';
    const hay = `${subj} ${item.homework || ''} ${item.teacher || ''} ${getDayTitleById(item.day_of_week)} ${dateWords} ${attachNames}`.toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    list.innerHTML = `
      <div class="empty">
        <div>${isArch
          ? 'В архиве за выбранный период ничего не найдено'
          : 'Подходящих уроков и ДЗ не найдено'}</div>
      </div>
    `;
    return;
  }

  const renderCard = item => {
    const dayFull = getDayTitleById(item.day_of_week);
    const photosCount = Array.isArray(item.photo_urls) ? item.photo_urls.length : 0;
    const filesCount = Array.isArray(item.attachments) ? item.attachments.length : 0;
    const dateBadge = isArch ? formatArchiveDate(item.archived_at) : `${item.lesson_number} урок`;
    const openCall = isArch
      ? `openArchivedHomeworkModal('${esc(item.id)}')`
      : `openFromArchiveLesson(${item.id}, ${item.day_of_week})`;
    const shareCall = isArch
      ? `shareArchivedHwToTelegram('${esc(item.id)}')`
      : `shareHomeworkToTelegram(${item.id})`;

    return `
      <div class="archive-card" onclick="${openCall}">
        <div class="archive-card-head">
          <div class="archive-card-title">${esc(item.subject)}</div>
          <span class="badge blue">${esc(dayFull)}${dateBadge ? ` · ${esc(dateBadge)}` : ''}</span>
        </div>
        ${item.teacher ? `<div class="archive-card-meta">${esc(item.teacher)}${item.lesson_time ? ` · ${esc(item.lesson_time)}` : ''}</div>` : ''}
        <div class="archive-card-hw">${item.homework ? esc(item.homework) : '<span style="color:var(--muted)">Без текстового ДЗ</span>'}</div>
        <div class="archive-card-foot">
          <div class="row" style="gap:6px;">
            ${photosCount ? `<span class="badge blue">${ICON.photoSm} ${photosCount}</span>` : ''}
            ${filesCount ? `<span class="badge gray">📎 ${filesCount}</span>` : ''}
          </div>
          <button type="button" class="archive-tg-mini" onclick="event.stopPropagation(); ${shareCall}" title="Поделиться в Telegram" aria-label="Поделиться в Telegram">
            ${TELEGRAM_SHARE_ICON}
          </button>
        </div>
      </div>
    `;
  };

  if (isArch) {
    let lastGroup = null;
    list.innerHTML = filtered.map(item => {
      const grp = getLocalIsoDate(item.archived_at);
      let head = '';
      if (grp !== lastGroup) {
        lastGroup = grp;
        head = `<div class="archive-date-heading">${esc(formatArchiveGroupDate(grp))}</div>`;
      }
      return head + renderCard(item);
    }).join('');
    return;
  }

  list.innerHTML = filtered.map(renderCard).join('');
}

// --- Заметки админов / Объявления сверху над уроками ---
function isMissingAnnouncementsTableError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return code === 'PGRST205' || code === '42P01' || msg.includes('announcements');
}

let announcementsLoaded = false;
let announcementsChannel = null;
const notifiedAnnouncementIds = new Set();

function startAnnouncementsRealtime() {
  if (announcementsChannel || !db || typeof db.channel !== 'function' || !currentUser || announcementsSchemaMissing) return;
  try {
    announcementsChannel = db
      .channel('announcements-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, () => {
        loadAnnouncements(true);
      })
      .subscribe();
  } catch (e) {
    announcementsChannel = null;
  }
}

async function loadAnnouncements(silent = false) {
  try {
    const { data, error } = await db
      .from('announcements')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      if (isMissingAnnouncementsTableError(error)) {
        announcementsSchemaMissing = true;
        renderDayAnnouncements();
        return;
      }
      const snap = typeof loadOfflineSnapshot === 'function' ? loadOfflineSnapshot(currentUser?.id) : null;
      if (Array.isArray(snap?.announcements)) {
        announcementsCache = snap.announcements;
        renderDayAnnouncements();
      }
      return;
    }

    announcementsSchemaMissing = false;
    const rows = data || [];
    const prevIds = new Set(announcementsCache.map(a => a.id));

    if (announcementsLoaded) {
      const newlyAdded = rows.filter(a =>
        !prevIds.has(a.id)
        && a.user_id !== currentUser?.id
        && !notifiedAnnouncementIds.has(a.id)
      );
      if (newlyAdded.length) {
        newlyAdded.forEach(a => notifiedAnnouncementIds.add(a.id));
        const first = newlyAdded[0];
        const title = first.subject ? first.subject : 'Новое объявление';
        const shortBody = String(first.body || '').slice(0, 60);
        showToast(`${title}: ${shortBody}`);
        if (typeof fireBrowserNotification === 'function') {
          fireBrowserNotification(title, first.subject ? `Объявление: ${first.body || ''}` : (first.body || ''), 'hw', `diary-ann-${first.id}`);
        }
      }
    }

    const changed = !announcementsLoaded
      || !silent
      || JSON.stringify(rows) !== JSON.stringify(announcementsCache);
    announcementsCache = rows;
    announcementsLoaded = true;
    startAnnouncementsRealtime();
    if (changed) {
      if (typeof saveOfflineSnapshot === 'function' && currentUser?.id) {
        saveOfflineSnapshot(currentUser.id, { announcements: announcementsCache });
      }
      renderDayAnnouncements();
    }
  } catch (e) {
    const snap = typeof loadOfflineSnapshot === 'function' ? loadOfflineSnapshot(currentUser?.id) : null;
    if (Array.isArray(snap?.announcements)) {
      announcementsCache = snap.announcements;
      renderDayAnnouncements();
    }
  }
}

function renderDayAnnouncements() {
  const slot = document.getElementById('dayAnnouncementsSlot');
  if (!slot) return;

  const visible = announcementsCache.filter(a => Number(a.day_of_week) === 0 || Number(a.day_of_week) === selectedDay);
  if (!visible.length) {
    slot.innerHTML = '';
    slot.classList.add('hidden');
    return;
  }

  const adminMode = isAdmin();
  slot.classList.remove('hidden');
  slot.innerHTML = visible.map(a => {
    const dayTag = Number(a.day_of_week) === 0 ? 'Для всех дней' : getDayTitleById(a.day_of_week);
    return `
      <div class="announcement-card">
        <div class="announcement-top">
          <div class="announcement-badge-row">
            <span class="announcement-label">Объявление</span>
            ${a.subject ? `<span class="badge blue">${esc(a.subject)}</span>` : ''}
            ${Number(a.day_of_week) === 0 ? `<span class="badge gray">${esc(dayTag)}</span>` : ''}
          </div>
          ${adminMode ? `
            <div class="announcement-admin-actions">
              <button type="button" class="ann-icon-btn" onclick="openAnnouncementModal(${a.id})" title="Изменить" aria-label="Изменить">
                ${ICON.edit}
              </button>
              <button type="button" class="ann-icon-btn del" onclick="deleteAnnouncement(${a.id})" title="Удалить" aria-label="Удалить">
                ${ICON.trash}
              </button>
            </div>
          ` : ''}
        </div>
        <div class="announcement-body">${linkifyText(a.body)}</div>
      </div>
    `;
  }).join('');
}

function fillAnnouncementTemplate(prefix) {
  const ta = document.getElementById('annBodyInput');
  if (!ta) return;
  ta.value = prefix + ' ';
  ta.focus();
}

function openAnnouncementModal(annId = null) {
  if (!isAdmin()) return;
  const item = annId ? announcementsCache.find(a => a.id === annId) : null;
  const targetDay = item ? Number(item.day_of_week) : selectedDay;

  document.getElementById('modalContent').innerHTML = `
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" class="close-x" onclick="closeModal()" aria-label="Отмена">${ICON.close}</button>
        ${item ? `<button type="button" class="modal-head-del" onclick="deleteAnnouncement(${item.id})" title="Удалить" aria-label="Удалить">${ICON.trash}</button>` : ''}
      </div>
      <h3>${item ? 'Заметка' : 'Новая заметка'}</h3>
      <div class="modal-head-right">
        <button type="button" id="saveAnnBtn" class="btn modal-head-save" onclick="saveAnnouncement(${item ? item.id : 'null'})">${item ? 'Сохранить' : 'Создать'}</button>
      </div>
    </div>
    <div class="stack">
      ${announcementsSchemaMissing ? `
        <div class="req-sql-hint">
          Чтобы заметки сохранялись для всех учеников, выполните SQL из файла <code>sql/announcements.sql</code> в Supabase SQL Editor.
        </div>
      ` : ''}
      <div class="field">
        <label>Когда показывать</label>
        <select id="annDaySelect">
          <option value="0" ${targetDay === 0 ? 'selected' : ''}>На всех днях (главное)</option>
          ${DAYS.map(d => `<option value="${d.id}" ${d.id === targetDay ? 'selected' : ''}>${d.full}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>Предмет (необязательно)</label>
        <input id="annSubjInput" list="subjectSuggestions" type="text" value="${item ? esc(item.subject) : ''}" placeholder="Например: Физика или Алгебра" />
      </div>
      <div class="field">
        <label>Текст заметки (ученики увидят как объявление сверху)</label>
        <div class="req-chips">
          <button type="button" class="req-chip" onclick="fillAnnouncementTemplate('Завтра нужно сдать:')">Сдать завтра</button>
          <button type="button" class="req-chip" onclick="fillAnnouncementTemplate('Не забудьте принести:')">Принести</button>
          <button type="button" class="req-chip" onclick="fillAnnouncementTemplate('Важно:')">Важно</button>
        </div>
        <textarea id="annBodyInput" placeholder="Например: Завтра на физику принести циркуль и сдать тетради">${item ? esc(item.body) : ''}</textarea>
      </div>
      <div id="annMsg" class="msg"></div>
      ${isSuperAdmin() ? `
        <label class="toggle-row silent-toggle">
          <input id="annSilentToggle" type="checkbox" />
          <span>Бесшумно (не отправлять уведомление)</span>
        </label>
      ` : ''}
    </div>
  `;
  openModal();
}

async function saveAnnouncement(annId = null) {
  const msg = document.getElementById('annMsg');
  const btn = document.getElementById('saveAnnBtn');
  if (msg) msg.textContent = '';

  const day_of_week = Number(document.getElementById('annDaySelect')?.value ?? selectedDay);
  const subject = (document.getElementById('annSubjInput')?.value || '').trim();
  const body = (document.getElementById('annBodyInput')?.value || '').trim();

  if (!body) {
    if (msg) msg.textContent = 'Введите текст объявления';
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Сохранение...';
  }

  try {
    const silentAnn = isSuperAdmin() && Boolean(document.getElementById('annSilentToggle')?.checked);
    let savedAnnId = annId;
    if (annId) {
      const { error } = await db.from('announcements').update({ day_of_week, subject, body }).eq('id', annId);
      if (error) throw error;
    } else {
      const { data: inserted, error } = await db
        .from('announcements')
        .insert([{ user_id: currentUser.id, day_of_week, subject, body }])
        .select('id')
        .single();
      if (error) throw error;
      savedAnnId = inserted?.id || null;
    }
    closeModal();
    await loadAnnouncements();
    if (typeof logAppActivity === 'function') logAppActivity('save_announcement', subject || 'Объявление');
    showToast(silentAnn ? 'Объявление сохранено бесшумно' : (annId ? 'Объявление обновлено' : 'Объявление добавлено'));
    if (!silentAnn && savedAnnId && typeof triggerAnnouncementPush === 'function') {
      triggerAnnouncementPush(savedAnnId);
    }
  } catch (err) {
    if (isMissingAnnouncementsTableError(err)) {
      announcementsSchemaMissing = true;
      if (msg) msg.textContent = 'Сначала выполните sql/announcements.sql в Supabase';
    } else if (msg) {
      msg.textContent = err.message;
    }
    if (btn) {
      btn.disabled = false;
      btn.textContent = annId ? 'Сохранить' : 'Создать';
    }
  }
}

async function deleteAnnouncement(annId) {
  const ok = await showIosConfirm('Удалить это объявление?', { title: 'Удаление заметки', danger: true });
  if (!ok) return;
  const { error } = await db.from('announcements').delete().eq('id', annId);
  if (error) {
    showToast('Не удалось удалить: ' + error.message);
    return;
  }
  if (document.getElementById('modalBackdrop')?.classList.contains('open')) closeModal();
  await loadAnnouncements();
  showToast('Объявление удалено');
}

// --- Расписание звонков и перемен (единое на все дни, для super_admin) ---
let bellScheduleDraft = null;

async function loadBellScheduleFromServer() {
  if (!db || typeof db.from !== 'function') return;
  try {
    const { data, error } = await db
      .from('app_settings')
      .select('value')
      .eq('key', 'bell_schedule')
      .maybeSingle();
    if (error || !data?.value) return;
    applyBellScheduleConfig(data.value, { persist: true });
    if (lessonsCache.length && typeof renderLessons === 'function') {
      renderLessons();
    }
  } catch (e) {}
}

function buildBellScheduleRowsHtml(cfg) {
  const times = computeLessonTimesFromBellSchedule(cfg);
  const rows = [];
  for (let i = 1; i <= cfg.lessonCount; i++) {
    rows.push(`
      <div class="bell-lesson-row">
        <span class="bell-lesson-num">${i} урок</span>
        <span class="bell-lesson-time" id="bellPreviewTime_${i}">${esc(times[i] || '')}</span>
      </div>
    `);
    if (i < cfg.lessonCount) {
      const br = cfg.breaks[i - 1] ?? 10;
      rows.push(`
        <div class="bell-break-row">
          <span class="bell-break-label">Перемена после ${i}-го</span>
          <div class="bell-break-input-wrap">
            <input type="number" class="bell-break-input" min="0" max="60" value="${br}"
              oninput="updateBellScheduleDraft('break', this.value, ${i - 1})"
              aria-label="Перемена после ${i}-го урока (мин)" />
            <span class="bell-break-unit">мин</span>
          </div>
        </div>
      `);
    }
  }
  return rows.join('');
}

function refreshBellSchedulePreviewTimes() {
  if (!bellScheduleDraft) return;
  const times = computeLessonTimesFromBellSchedule(bellScheduleDraft);
  for (let i = 1; i <= bellScheduleDraft.lessonCount; i++) {
    const el = document.getElementById(`bellPreviewTime_${i}`);
    if (el) el.textContent = times[i] || '';
  }
}

function updateBellScheduleDraft(field, value, breakIndex = -1) {
  if (!bellScheduleDraft) bellScheduleDraft = getBellScheduleConfig();
  if (field === 'firstStart') {
    if (!/^\d{1,2}:\d{2}$/.test(String(value || '').trim())) return;
    bellScheduleDraft = normalizeBellSchedule({ ...bellScheduleDraft, firstStart: value });
    refreshBellSchedulePreviewTimes();
  } else if (field === 'lessonDuration') {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 10 || num > 120) return;
    bellScheduleDraft = normalizeBellSchedule({ ...bellScheduleDraft, lessonDuration: num });
    refreshBellSchedulePreviewTimes();
  } else if (field === 'lessonCount') {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 4 || num > 12) return;
    const prevCount = bellScheduleDraft.lessonCount;
    bellScheduleDraft = normalizeBellSchedule({ ...bellScheduleDraft, lessonCount: num });
    if (bellScheduleDraft.lessonCount !== prevCount) {
      const listEl = document.getElementById('bellScheduleList');
      if (listEl) listEl.innerHTML = buildBellScheduleRowsHtml(bellScheduleDraft);
    }
  } else if (field === 'break' && breakIndex >= 0) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0 || num > 120) return;
    const nextBreaks = [...bellScheduleDraft.breaks];
    nextBreaks[breakIndex] = Math.min(60, Math.max(0, Math.round(num)));
    bellScheduleDraft = normalizeBellSchedule({ ...bellScheduleDraft, breaks: nextBreaks });
    refreshBellSchedulePreviewTimes();
  }
}

function renderBellScheduleModal() {
  const modal = document.getElementById('modalContent');
  if (!modal) return;
  if (!bellScheduleDraft) bellScheduleDraft = getBellScheduleConfig();
  const cfg = bellScheduleDraft;

  modal.innerHTML = `
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" class="close-x" onclick="closeModal()" aria-label="Закрыть">${ICON.close}</button>
      </div>
      <h3>Расписание звонков</h3>
      <div class="modal-head-right">
        <button type="button" class="btn sm secondary" style="border-radius:999px;" onclick="resetBellScheduleDraft()">Сбросить</button>
      </div>
    </div>
    <div class="stack" style="gap:12px;">
      <div class="bell-hint">Одно расписание времени уроков и перемен применяется ко всем дням недели.</div>
      <div class="bell-schedule-grid">
        <div class="field">
          <label>Начало 1-го</label>
          <input id="bellFirstStart" type="time" value="${esc(cfg.firstStart)}"
            oninput="updateBellScheduleDraft('firstStart', this.value)"
            onchange="updateBellScheduleDraft('firstStart', this.value)" />
        </div>
        <div class="field">
          <label>Урок (мин)</label>
          <input id="bellLessonDur" type="number" min="15" max="90" value="${cfg.lessonDuration}"
            oninput="updateBellScheduleDraft('lessonDuration', this.value)" />
        </div>
        <div class="field">
          <label>Уроков</label>
          <input id="bellLessonCount" type="number" min="4" max="12" value="${cfg.lessonCount}"
            oninput="updateBellScheduleDraft('lessonCount', this.value)"
            onchange="updateBellScheduleDraft('lessonCount', this.value)" />
        </div>
      </div>
      <div id="bellScheduleList" class="bell-schedule-list">
        ${buildBellScheduleRowsHtml(cfg)}
      </div>
      <div id="bellScheduleMsg" class="msg"></div>
      <button type="button" id="bellSaveBtn" class="btn" style="width:100%;" onclick="saveBellScheduleFromModal()">Сохранить на все дни</button>
    </div>
  `;
}

function resetBellScheduleDraft() {
  bellScheduleDraft = normalizeBellSchedule(DEFAULT_BELL_SCHEDULE);
  renderBellScheduleModal();
}

function openBellScheduleModal() {
  if (typeof isSuperAdmin !== 'function' || !isSuperAdmin()) return;
  if (typeof closeTopMenu === 'function') closeTopMenu();
  bellScheduleDraft = getBellScheduleConfig();
  renderBellScheduleModal();
  openModal();
}

async function saveBellScheduleFromModal() {
  if (typeof isSuperAdmin !== 'function' || !isSuperAdmin()) return;
  const saveBtn = document.getElementById('bellSaveBtn');
  const msgEl = document.getElementById('bellScheduleMsg');
  if (msgEl) msgEl.textContent = '';

  const startEl = document.getElementById('bellFirstStart');
  const durEl = document.getElementById('bellLessonDur');
  const countEl = document.getElementById('bellLessonCount');
  const breakEls = document.querySelectorAll('#bellScheduleList .bell-break-input');
  const draftInput = {
    firstStart: startEl?.value || bellScheduleDraft?.firstStart || DEFAULT_BELL_SCHEDULE.firstStart,
    lessonDuration: durEl?.value ?? bellScheduleDraft?.lessonDuration ?? DEFAULT_BELL_SCHEDULE.lessonDuration,
    lessonCount: countEl?.value ?? bellScheduleDraft?.lessonCount ?? DEFAULT_BELL_SCHEDULE.lessonCount,
    breaks: breakEls && breakEls.length
      ? Array.from(breakEls).map(el => Number(el.value))
      : (bellScheduleDraft?.breaks || DEFAULT_BELL_SCHEDULE.breaks)
  };

  const normalized = applyBellScheduleConfig(draftInput, { persist: true });
  bellScheduleDraft = normalized;

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Сохранение...';
  }

  try {
    if (db && typeof db.from === 'function') {
      try {
        await db.from('app_settings').upsert({
          key: 'bell_schedule',
          value: normalized,
          updated_at: new Date().toISOString(),
          updated_by: currentUser?.id || null
        });
      } catch (e) {}

      const lessonUpdates = [];
      lessonsCache.forEach(l => {
        const nextTime = LESSON_TIMES[l.lesson_number];
        if (nextTime && l.lesson_time !== nextTime) {
          l.lesson_time = nextTime;
          lessonUpdates.push(db.from('lessons').update({ lesson_time: nextTime }).eq('id', l.id));
        }
      });
      if (lessonUpdates.length) {
        await Promise.allSettled(lessonUpdates);
      }

      const baseUpdates = [];
      for (let num = 1; num <= normalized.lessonCount; num++) {
        const nextTime = LESSON_TIMES[num];
        if (nextTime) {
          baseUpdates.push(db.from('base_lessons').update({ lesson_time: nextTime }).eq('lesson_number', num));
        }
      }
      if (baseUpdates.length) {
        await Promise.allSettled(baseUpdates);
      }
    }

    if (typeof updateAutoMetaPreview === 'function') updateAutoMetaPreview();
    if (typeof renderLessons === 'function') renderLessons();
    closeModal();
    if (typeof showToast === 'function') showToast('Расписание звонков обновлено');
  } catch (err) {
    if (msgEl) msgEl.textContent = err?.message || 'Ошибка сохранения';
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Сохранить на все дни';
    }
  }
}