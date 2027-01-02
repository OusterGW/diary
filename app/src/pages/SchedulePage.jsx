import React, { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Crop,
  Edit3,
  FileText,
  GripVertical,
  ImagePlus,
  Megaphone,
  MessageCircle,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import '../styles/schedule.css';
import BottomSheet from '../components/BottomSheet';
function isMobileSharePlatform() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

const HwRequestsList = lazy(() => import('../components/HwRequestsList'));
const ImageCropModal = lazy(() => import('../components/ImageCropModal'));
const AiSolutionContent = lazy(() => import('../components/AiSolutionContent'));
const AiAskSheet = lazy(() => import('../components/AiAskSheet'));
import IosSwitch from '../components/IosSwitch';
import PageHeader from '../components/PageHeader';
import { triggerHaptic } from '../lib/haptics';
import {
  compressImage,
  DAYS,
  DEFAULT_BASE_SCHEDULE,
  formatDayDateRu,
  formatDayDateShort,
  formatFileSize,
  getCurrentLessonLiveInfo,
  getDateForWeekday,
  getFileExtLabel,
  getNextLessonBreakInfo,
  isFridayAfterSchool,
  isSafeHttpUrl,
  isWindowLesson,
  LESSON_FILES_BUCKET,
  MAX_LESSON_FILE_MB,
  removeStoragePaths,
  removeStorageUrls,
  SUBJECT_SUGGESTIONS,
  supabase
} from '../lib/supabase';
import { logAppActivity } from '../services/analytics';
import { buildLessonAiKey, getMemoryAiSolution, solveLessonHomework } from '../services/aiSolver';
import {
  triggerAnnouncementPush,
  triggerHwPushNotification,
  triggerLessonCancelPush,
  triggerLessonHwPush
} from '../services/push';

let initialLessonsAnimated = false;
const SILENT_STORAGE_KEY = 'diary_silent_mode';

function getLessonExam(lesson) {
  if (!Array.isArray(lesson?.attachments)) return null;
  return lesson.attachments.find(a => a && a.type === 'exam') || null;
}

function getLessonFiles(lesson) {
  if (!Array.isArray(lesson?.attachments)) return [];
  return lesson.attachments.filter(a => a && a.type !== 'exam');
}

function hasLessonHomework(lesson) {
  if (!lesson || isWindowLesson(lesson)) return false;
  return Boolean(
    String(lesson.homework || '').trim() ||
      (Array.isArray(lesson.photo_urls) && lesson.photo_urls.length > 0) ||
      getLessonFiles(lesson).length > 0
  );
}

function pluralLessons(count) {
  const n = Math.abs(Number(count) || 0);
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'урок';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 'урока';
  return 'уроков';
}

function getDayTimeSpan(lessonsList = [], lessonTimes = {}) {
  let firstStart = '';
  let lastEnd = '';
  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const l of lessonsList) {
    if (!l || l.is_cancelled || isWindowLesson(l)) continue;
    const raw = String(lessonTimes[l.lesson_number] || l.lesson_time || '').trim();
    const m = raw.match(/(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})/);
    if (!m) continue;
    const sMin = Number(m[1]) * 60 + Number(m[2]);
    const eMin = Number(m[3]) * 60 + Number(m[4]);
    const sStr = `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`;
    const eStr = `${String(Number(m[3])).padStart(2, '0')}:${m[4]}`;
    if (sMin < minStart) {
      minStart = sMin;
      firstStart = sStr;
    }
    if (eMin > maxEnd) {
      maxEnd = eMin;
      lastEnd = eStr;
    }
  }
  return firstStart && lastEnd ? `${firstStart}–${lastEnd}` : '';
}

function renderLinkedText(text) {
  const str = String(text || '');
  const parts = str.split(/(https?:\/\/[^\s]+)/gi);
  return parts.map((part, i) =>
    /^https?:\/\//i.test(part) ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        onClick={e => e.stopPropagation()}
      >
        {part}
      </a>
    ) : (
      part
    )
  );
}

export default function SchedulePage({
  currentUser,
  currentProfile,
  selectedDay,
  onSelectDay,
  onSetCompletedLocal,
  lessons,
  scheduleLoaded = true,
  announcements,
  completedIds,
  lessonTimes,
  members = [],
  hwRequests = [],
  requestsSheetOpen = false,
  onCloseRequestsSheet,
  onReloadAll,
  onOpenLightbox,
  onShowToast,
  isOffline = false,
  isSyncing = false
}) {
  const isAdmin = currentProfile?.role === 'admin' || currentProfile?.role === 'super_admin';

  const [editMode, setEditMode] = useState(false);
  const [contextMenu, setContextMenu] = useState(null); // { lesson, x, y }
  const [detailLessonId, setDetailLessonId] = useState(null);
  const detailLesson = useMemo(() => lessons.find(l => l.id === detailLessonId) || null, [lessons, detailLessonId]);
  const [aiState, setAiState] = useState({ lessonKey: '', loading: false, solution: '', cached: false, animate: false, error: '' });
  const [aiAskState, setAiAskState] = useState({ open: false, lesson: null });
  const detailAiKeyRef = useRef('');
  const [animateEnter, setAnimateEnter] = useState(!initialLessonsAnimated);
  const [enterAnimKey, setEnterAnimKey] = useState(0);
  const [requestsSheetEverOpened, setRequestsSheetEverOpened] = useState(() => Boolean(requestsSheetOpen));

  useEffect(() => {
    if (requestsSheetOpen) setRequestsSheetEverOpened(true);
  }, [requestsSheetOpen]);

  // Lesson Editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingLesson, setEditingLesson] = useState(null);
  const [edType, setEdType] = useState('lesson'); // 'lesson' | 'window'
  const [edNum, setEdNum] = useState(1);
  const [edSubject, setEdSubject] = useState('');
  const [edHw, setEdHw] = useState('');
  const [edIsExam, setEdIsExam] = useState(false);
  const [edExamNote, setEdExamNote] = useState('');
  const [edCancelled, setEdCancelled] = useState(false);
  const [silentMode, setSilentMode] = useState(() => {
    try {
      return localStorage.getItem(SILENT_STORAGE_KEY) === '1';
    } catch (e) {
      return false;
    }
  });
  const updateSilentMode = next => {
    const val = Boolean(next);
    setSilentMode(val);
    try {
      localStorage.setItem(SILENT_STORAGE_KEY, val ? '1' : '0');
    } catch (e) {}
  };
  const [edPhotoItems, setEdPhotoItems] = useState([]); // { kind: 'saved', url } | { kind: 'pending', file, preview }
  const edPhotoItemsRef = useRef([]);
  edPhotoItemsRef.current = edPhotoItems;
  const [edAttachments, setEdAttachments] = useState([]);
  const [edSaving, setEdSaving] = useState(false);
  const edSavingRef = useRef(false);
  const [edSaveStatus, setEdSaveStatus] = useState('');
  const [edUploadPct, setEdUploadPct] = useState(0);
  const [edFilesUploading, setEdFilesUploading] = useState(false);
  const [edMsg, setEdMsg] = useState('');
  const [cropTarget, setCropTarget] = useState(null); // { index, src }
  const pendingRemovedFilesRef = useRef([]);
  const sessionUploadedFilesRef = useRef([]);
  const doneInFlightRef = useRef(new Set());
  const reorderingRef = useRef(false);
  const dragRafRef = useRef(0);
  const prefetchedShareRef = useRef({ key: '', files: [] });
  const prefetchedDayShareRef = useRef({ key: '', files: [] });
  const longPressTimerRef = useRef(0);
  const longPressStartRef = useRef({ x: 0, y: 0 });
  const suppressNextClickRef = useRef(false);

  // Announcements state
  const [annEditorOpen, setAnnEditorOpen] = useState(false);
  const [editingAnn, setEditingAnn] = useState(null);
  const [annDay, setAnnDay] = useState(0);
  const [annSubject, setAnnSubject] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annSaving, setAnnSaving] = useState(false);
  const annSavingRef = useRef(false);

  // Base schedule sheet
  const [baseSheetOpen, setBaseSheetOpen] = useState(false);
  const [baseRows, setBaseRows] = useState([]);
  const [baseFromDb, setBaseFromDb] = useState(false);
  const [baseLoading, setBaseLoading] = useState(false);

  // Clear homework confirmation sheet
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearingHw, setClearingHw] = useState(false);
  const clearingHwRef = useRef(false);
  const [confirmDeleteLesson, setConfirmDeleteLesson] = useState(null);
  const [deletingLesson, setDeletingLesson] = useState(false);
  const deletingLessonRef = useRef(false);
  const [confirmLoadBaseOpen, setConfirmLoadBaseOpen] = useState(false);
  const [baseActionLoading, setBaseActionLoading] = useState(false);
  const baseActionRef = useRef(false);

  // Homework request sheet
  const [reqComment, setReqComment] = useState('');
  const [reqTargetLesson, setReqTargetLesson] = useState(null);
  const [reqSending, setReqSending] = useState(false);
  const reqSendingRef = useRef(false);
  const [cancellingReq, setCancellingReq] = useState(false);
  const cancellingReqRef = useRef(false);

  // Drag-and-drop reordering state
  const [draggingId, setDraggingId] = useState(null);
  const [dragVisual, setDragVisual] = useState(null); // { draggedId, originIndex, overIndex, deltaY, stepSize }
  const [pendingReorder, setPendingReorder] = useState(null); // { day, ids }
  const activeListRef = useRef(null);
  const dragSessionRef = useRef({
    active: false,
    draggedId: null,
    originIndex: 0,
    overIndex: 0,
    startY: 0,
    draggedMidY: 0,
    stepSize: 70,
    items: [],
    deltaY: 0
  });

  // Live lesson & break countdown + interactive 3-pane day swipe state
  const [nowTick, setNowTick] = useState(() => Date.now());
  const lastMinuteRef = useRef(Math.floor(Date.now() / 60000));
  const [visualBarDay, setVisualBarDay] = useState(null);
  const pageRef = useRef(null);
  const viewportRef = useRef(null);
  const trackRef = useRef(null);
  const swipeTimerRef = useRef(null);
  const swipeLockRef = useRef(false);
  const pendingSwipeTargetRef = useRef(null);
  const prevSelectedDayRef = useRef(selectedDay);
  const swipeScrolledTopRef = useRef(false);
  const swipeRef = useRef({ active: false, axis: null, startX: 0, startY: 0, startTime: 0, width: 375, lastDx: 0 });
  const latestSwipeMetaRef = useRef({ prevDayId: 1, nextDayId: 2, onSelectDay });

  useEffect(() => {
    const id = setInterval(() => {
      const now = Date.now();
      const curMin = Math.floor(now / 60000);
      if (curMin !== lastMinuteRef.current) {
        lastMinuteRef.current = curMin;
        setNowTick(now);
      }
    }, 15000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => () => {
    clearTimeout(longPressTimerRef.current);
    if (dragRafRef.current) cancelAnimationFrame(dragRafRef.current);
    edPhotoItemsRef.current.forEach(item => {
      if (item.kind === 'pending' && item.preview) URL.revokeObjectURL(item.preview);
    });
    if (sessionUploadedFilesRef.current.length > 0) {
      removeStoragePaths(LESSON_FILES_BUCKET, sessionUploadedFilesRef.current);
    }
  }, []);

  useEffect(() => {
    if (editMode || draggingId) setContextMenu(null);
  }, [editMode, draggingId]);

  useEffect(() => {
    if (!contextMenu) return;
    const onKey = e => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onScrollOrResize = () => setContextMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScrollOrResize);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!detailLesson) {
      prefetchedShareRef.current = { key: '', files: [] };
      return;
    }
    const photoUrls = Array.isArray(detailLesson.photo_urls) ? detailLesson.photo_urls.filter(Boolean) : [];
    const key = `${detailLesson.id}:${photoUrls.join('|')}`;
    if (!photoUrls.length || typeof File !== 'function' || prefetchedShareRef.current.key === key) return;
    let active = true;
    Promise.allSettled(
      photoUrls.map(async (url, idx) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const blob = await res.blob();
        const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
        const ext = mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg');
        return new File([blob], `hw-photo-${idx + 1}.${ext}`, { type: mime });
      })
    ).then(settled => {
      if (!active) return;
      const files = settled.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
      if (files.length) {
        prefetchedShareRef.current = { key, files };
      }
    });
    return () => {
      active = false;
    };
  }, [detailLesson]);

  useEffect(() => {
    const key = buildLessonAiKey(detailLesson);
    detailAiKeyRef.current = key;
    if (!key) {
      setAiState({ lessonKey: '', loading: false, solution: '', cached: false, animate: false, error: '' });
      return;
    }
    const mem = getMemoryAiSolution(detailLesson);
    setAiState({
      lessonKey: key,
      loading: false,
      solution: mem?.solution || '',
      cached: Boolean(mem?.cached),
      animate: false,
      error: ''
    });
  }, [detailLesson]);

  useEffect(() => {
    if (!scheduleLoaded || !animateEnter) return;
    if (lessons.length > 0) initialLessonsAnimated = true;
    const t = setTimeout(() => setAnimateEnter(false), 650);
    return () => clearTimeout(t);
  }, [scheduleLoaded, lessons.length, animateEnter, enterAnimKey]);

  const triggerEnterAnim = () => {
    setEnterAnimKey(k => k + 1);
    setAnimateEnter(true);
  };

  const nowDate = useMemo(() => new Date(nowTick), [nowTick]);
  const afterFriSchool = useMemo(() => isFridayAfterSchool(lessons, lessonTimes, nowDate), [lessons, lessonTimes, nowDate]);
  const dayInfo = DAYS.find(d => d.id === selectedDay) || DAYS[0];
  const dayDateStr = useMemo(
    () => formatDayDateShort(getDateForWeekday(selectedDay, nowDate, { afterFriSchool })),
    [selectedDay, nowDate, afterFriSchool]
  );

  const barSelectedDay = visualBarDay ?? selectedDay;
  const eyebrowTrackRef = useRef({ cur: barSelectedDay, dir: 1 });
  if (eyebrowTrackRef.current.cur !== barSelectedDay) {
    const prev = eyebrowTrackRef.current.cur;
    let dir = barSelectedDay > prev ? 1 : -1;
    if (prev === 5 && barSelectedDay === 1) dir = 1;
    else if (prev === 1 && barSelectedDay === 5) dir = -1;
    eyebrowTrackRef.current = { cur: barSelectedDay, dir };
  }
  const eyebrowDir = eyebrowTrackRef.current.dir;
  const eyebrowDayInfo = DAYS.find(d => d.id === barSelectedDay) || DAYS[0];
  const eyebrowDateStr = useMemo(
    () => formatDayDateRu(getDateForWeekday(barSelectedDay, nowDate, { afterFriSchool })),
    [barSelectedDay, nowDate, afterFriSchool]
  );

  const lessonsByDay = useMemo(() => {
    const map = new Map();
    for (const d of DAYS) map.set(d.id, []);
    for (const l of lessons) {
      const d = Number(l.day_of_week);
      if (!map.has(d)) map.set(d, []);
      map.get(d).push(l);
    }
    for (const [d, list] of map) {
      list.sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);
      if (pendingReorder && pendingReorder.day === d) {
        const lMap = new Map(list.map(x => [x.id, x]));
        const ordered = pendingReorder.ids.map(id => lMap.get(id)).filter(Boolean);
        for (const x of list) {
          if (!ordered.some(o => o.id === x.id)) ordered.push(x);
        }
        map.set(d, ordered);
      }
    }
    return map;
  }, [lessons, pendingReorder]);

  const baseDayLessons = useMemo(() => lessonsByDay.get(Number(selectedDay)) || [], [lessonsByDay, selectedDay]);

  useEffect(() => {
    const activeList = baseDayLessons.filter(l => !isWindowLesson(l));
    const entries = [];
    for (const l of activeList) {
      const urls = Array.isArray(l.photo_urls) ? l.photo_urls.filter(Boolean) : [];
      for (const url of urls) {
        if (entries.length >= 10) break;
        entries.push({ lesson: l, url });
      }
      if (entries.length >= 10) break;
    }
    if (!entries.length || typeof File !== 'function') {
      prefetchedDayShareRef.current = { key: '', files: [] };
      return undefined;
    }
    const key = `${selectedDay}:${entries.map(e => e.url).join('|')}`;
    if (prefetchedDayShareRef.current.key === key && prefetchedDayShareRef.current.files.length) {
      return undefined;
    }
    let active = true;
    Promise.allSettled(
      entries.map(async (entry, idx) => {
        const res = await fetch(entry.url, { mode: 'cors' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const blob = await res.blob();
        if (!blob || blob.size === 0) throw new Error('Empty blob');
        const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
        const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
        const num = entry.lesson?.lesson_number ?? idx + 1;
        return new File([blob], `day-${selectedDay}-lesson-${num}-photo-${idx + 1}.${ext}`, { type: mime });
      })
    ).then(settled => {
      if (!active) return;
      const files = settled.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
      if (files.length) {
        prefetchedDayShareRef.current = { key, files };
      }
    });
    return () => {
      active = false;
    };
  }, [baseDayLessons, selectedDay]);

  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;
  const modalOpenRef = useRef(false);
  modalOpenRef.current = Boolean(
    contextMenu ||
      editorOpen ||
      detailLessonId ||
      annEditorOpen ||
      baseSheetOpen ||
      confirmClearOpen ||
      confirmDeleteLesson ||
      confirmLoadBaseOpen ||
      reqTargetLesson ||
      requestsSheetOpen ||
      cropTarget
  );

  useEffect(() => {
    if (!isAdmin && editMode) setEditMode(false);
  }, [isAdmin, editMode]);

  useEffect(() => {
    if (!editMode && dragSessionRef.current.active) {
      dragSessionRef.current.active = false;
      setDraggingId(null);
      setDragVisual(null);
    }
  }, [editMode, selectedDay]);

  // Snapshot-rect transform-based Drag-and-Drop reordering (handles variable card heights)
  useEffect(() => {
    const onPointerMove = e => {
      const s = dragSessionRef.current;
      if (!s.active) return;
      const deltaY = e.clientY - s.startY;
      let overIndex = s.originIndex;

      if (deltaY > 0) {
        let acc = 0;
        for (let i = s.originIndex + 1; i < s.items.length; i++) {
          const step = s.items[i].step;
          if (deltaY > acc + step * 0.5) {
            overIndex = i;
            acc += step;
          } else {
            break;
          }
        }
      } else if (deltaY < 0) {
        let acc = 0;
        for (let i = s.originIndex - 1; i >= 0; i--) {
          const step = s.items[i].step;
          if (-deltaY > acc + step * 0.5) {
            overIndex = i;
            acc += step;
          } else {
            break;
          }
        }
      }

      if (overIndex !== s.overIndex) {
        triggerHaptic('light');
      }
      s.deltaY = deltaY;
      s.overIndex = overIndex;
      if (!dragRafRef.current) {
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = 0;
          const cur = dragSessionRef.current;
          if (!cur.active) return;
          setDragVisual({
            draggedId: cur.draggedId,
            originIndex: cur.originIndex,
            overIndex: cur.overIndex,
            deltaY: cur.deltaY,
            stepSize: cur.stepSize
          });
        });
      }
    };

    const onTouchMoveLock = e => {
      if (dragSessionRef.current.active && e.cancelable) {
        e.preventDefault();
      }
    };

    const finishDrag = async () => {
      const s = dragSessionRef.current;
      if (!s.active) return;
      if (dragRafRef.current) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = 0;
      }
      const { draggedId, originIndex, overIndex, items } = s;
      dragSessionRef.current.active = false;
      setDraggingId(null);
      setDragVisual(null);

      if (overIndex === originIndex || !items.length) return;

      const finalIds = items.map(x => x.id);
      const [moved] = finalIds.splice(originIndex, 1);
      finalIds.splice(overIndex, 0, moved);

      const originalIds = items.map(x => x.id);
      if (JSON.stringify(finalIds) === JSON.stringify(originalIds)) return;

      const currentList = lessonsByDay.get(Number(selectedDay)) || [];
      const updates = finalIds
        .map((id, idx) => {
          const lesson = currentList.find(l => l.id === id);
          const newNum = idx + 1;
          const newTime = lessonTimes[newNum] || '';
          if (!lesson || (lesson.lesson_number === newNum && lesson.lesson_time === newTime)) return null;
          return { id, lesson_number: newNum, lesson_time: newTime };
        })
        .filter(Boolean);

      if (!updates.length) return;
      if (isOfflineRef.current) {
        onShowToast?.('Нет подключения к сети. Порядок уроков не сохранён');
        return;
      }

      reorderingRef.current = true;
      setPendingReorder({ day: Number(selectedDay), ids: finalIds });
      try {
        const res = await Promise.all(
          updates.map(u =>
            supabase.from('lessons').update({ lesson_number: u.lesson_number, lesson_time: u.lesson_time }).eq('id', u.id)
          )
        );
        const err = res.find(r => r.error)?.error;
        if (err) {
          onShowToast('Не удалось сохранить порядок: ' + err.message);
        } else {
          onShowToast('Порядок уроков обновлён');
        }
        await onReloadAll();
      } catch (err) {
        onShowToast('Не удалось сохранить порядок: ' + (err?.message || 'ошибка сети'));
      } finally {
        reorderingRef.current = false;
        setPendingReorder(null);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('touchmove', onTouchMoveLock, { passive: false });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      if (dragRafRef.current) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = 0;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('touchmove', onTouchMoveLock);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [lessonsByDay, selectedDay, lessonTimes, onReloadAll, onShowToast]);

  const startDragLesson = (e, lessonId) => {
    if (reorderingRef.current) return;
    if (isOfflineRef.current) {
      onShowToast?.('Нет подключения к сети. Изменение порядка недоступно офлайн');
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const container = activeListRef.current;
    if (!container) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch (err) {}

    const cards = Array.from(container.querySelectorAll('.lesson-card[data-lesson-id]'));
    if (cards.length < 2) return;

    const rects = cards.map(c => c.getBoundingClientRect());
    const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 10;
    const items = cards.map((c, idx) => ({
      id: Number(c.dataset.lessonId),
      rect: rects[idx],
      height: rects[idx].height,
      step: rects[idx].height + gap,
      midY: rects[idx].top + rects[idx].height / 2
    }));

    const originIndex = items.findIndex(x => x.id === lessonId);
    if (originIndex < 0) return;

    const draggedRect = items[originIndex].rect;
    const stepSize = draggedRect.height + gap;

    triggerHaptic('medium');
    dragSessionRef.current = {
      active: true,
      draggedId: lessonId,
      originIndex,
      overIndex: originIndex,
      startY: e.clientY,
      draggedMidY: items[originIndex].midY,
      stepSize,
      items,
      deltaY: 0
    };
    setDraggingId(lessonId);
    setDragVisual({
      draggedId: lessonId,
      originIndex,
      overIndex: originIndex,
      deltaY: 0,
      stepSize
    });
  };

  const toggleDone = async (e, lesson) => {
    e?.stopPropagation?.();
    if (!currentUser?.id || isWindowLesson(lesson)) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Отметка недоступна офлайн');
      return;
    }
    if (doneInFlightRef.current.has(lesson.id)) return;
    doneInFlightRef.current.add(lesson.id);
    const wasDone = completedIds.has(lesson.id);
    triggerHaptic(wasDone ? 'light' : 'success');
    onSetCompletedLocal?.(lesson.id, !wasDone);
    logAppActivity(currentUser.id, 'toggle_done', `${wasDone ? 'Снял' : 'Выполнил'}: ${lesson.subject || 'Урок'}`);

    try {
      let error = null;
      if (wasDone) {
        const res = await supabase.from('user_completions').delete().eq('user_id', currentUser.id).eq('lesson_id', lesson.id);
        error = res.error;
      } else {
        let res = await supabase
          .from('user_completions')
          .upsert({ user_id: currentUser.id, lesson_id: lesson.id, completed: true, updated_at: new Date().toISOString() });
        if (res.error && /updated_at|column/i.test(res.error.message || '')) {
          res = await supabase.from('user_completions').upsert({ user_id: currentUser.id, lesson_id: lesson.id, completed: true });
        }
        error = res.error;
      }

      if (error) {
        onSetCompletedLocal?.(lesson.id, wasDone);
        onShowToast('Не удалось сохранить отметку: ' + error.message);
      }
    } catch (err) {
      onSetCompletedLocal?.(lesson.id, wasDone);
      onShowToast('Не удалось сохранить отметку: ' + (err?.message || 'ошибка сети'));
    } finally {
      doneInFlightRef.current.delete(lesson.id);
    }
  };

  const openEditor = (lesson = null) => {
    edPhotoItemsRef.current.forEach(item => {
      if (item.kind === 'pending' && item.preview) URL.revokeObjectURL(item.preview);
    });
    if (sessionUploadedFilesRef.current.length > 0) {
      removeStoragePaths(LESSON_FILES_BUCKET, sessionUploadedFilesRef.current);
    }
    sessionUploadedFilesRef.current = [];
    pendingRemovedFilesRef.current = [];
    setEditingLesson(lesson);
    const win = lesson ? isWindowLesson(lesson) : false;
    const exam = lesson && !win ? getLessonExam(lesson) : null;
    setEdType(win ? 'window' : 'lesson');
    setEdNum(lesson ? lesson.lesson_number : baseDayLessons.length + 1);
    setEdSubject(lesson && !win ? lesson.subject || '' : '');
    setEdHw(lesson ? lesson.homework || '' : '');
    setEdIsExam(Boolean(exam));
    setEdExamNote(exam?.label && exam.label !== 'Контрольная' ? exam.label : '');
    setEdCancelled(Boolean(lesson?.is_cancelled));
    setEdPhotoItems(Array.isArray(lesson?.photo_urls) ? lesson.photo_urls.filter(Boolean).map(url => ({ kind: 'saved', url })) : []);
    setEdAttachments(getLessonFiles(lesson));
    setEdMsg('');
    setDetailLessonId(null);
    setEditorOpen(true);
  };

  const closeEditor = (saved = false) => {
    edPhotoItemsRef.current.forEach(item => {
      if (item.kind === 'pending' && item.preview) URL.revokeObjectURL(item.preview);
    });
    if (!saved && sessionUploadedFilesRef.current.length > 0) {
      removeStoragePaths(LESSON_FILES_BUCKET, sessionUploadedFilesRef.current);
    }
    sessionUploadedFilesRef.current = [];
    pendingRemovedFilesRef.current = [];
    setEdPhotoItems([]);
    setCropTarget(null);
    setEditorOpen(false);
  };

  const handleConfirmHwCrop = blob => {
    if (!cropTarget || !blob) {
      setCropTarget(null);
      return;
    }
    const file = new File([blob], `hw-crop-${Date.now()}.jpg`, { type: 'image/jpeg' });
    const preview = URL.createObjectURL(blob);
    setEdPhotoItems(prev =>
      prev.map((item, idx) => {
        if (idx !== cropTarget.index) return item;
        if (item.kind === 'pending' && item.preview) URL.revokeObjectURL(item.preview);
        return { kind: 'pending', file, preview };
      })
    );
    setCropTarget(null);
  };

  const handlePickPhotos = fileList => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const next = files.map(file => ({ kind: 'pending', file, preview: URL.createObjectURL(file) }));
    setEdPhotoItems(prev => [...prev, ...next]);
  };

  const handlePickFiles = async fileList => {
    if (edFilesUploading || edSavingRef.current) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Загрузка файлов недоступна офлайн');
      return;
    }
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setEdFilesUploading(true);
    try {
      for (const file of files) {
        if (file.size > MAX_LESSON_FILE_MB * 1024 * 1024) {
          onShowToast(`Файл «${file.name}» больше ${MAX_LESSON_FILE_MB} МБ`);
          continue;
        }
        const ext = (file.name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '');
        const storagePath = `${selectedDay}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error } = await supabase.storage
          .from(LESSON_FILES_BUCKET)
          .upload(storagePath, file, { contentType: file.type || 'application/octet-stream' });
        if (error) {
          onShowToast('Ошибка загрузки: ' + error.message);
          continue;
        }
        sessionUploadedFilesRef.current.push(storagePath);
        const { data: pub } = supabase.storage.from(LESSON_FILES_BUCKET).getPublicUrl(storagePath);
        setEdAttachments(prev => [
          ...prev,
          {
            type: 'file',
            name: file.name,
            url: pub.publicUrl,
            path: storagePath,
            ext: getFileExtLabel(file.name),
            size: file.size
          }
        ]);
      }
    } catch (err) {
      onShowToast?.('Ошибка загрузки файлов: ' + (err?.message || 'ошибка сети'));
    } finally {
      setEdFilesUploading(false);
    }
  };

  const removeAttachment = idx => {
    if (edSavingRef.current || edFilesUploading) return;
    const item = edAttachments[idx];
    if (item?.type === 'file' && item?.path) {
      if (sessionUploadedFilesRef.current.includes(item.path)) {
        sessionUploadedFilesRef.current = sessionUploadedFilesRef.current.filter(p => p !== item.path);
        removeStoragePaths(LESSON_FILES_BUCKET, [item.path]);
      } else {
        pendingRemovedFilesRef.current.push(item.path);
      }
    }
    setEdAttachments(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSaveLesson = async () => {
    if (edSavingRef.current || edSaving || edFilesUploading) return;
    setEdMsg('');
    if (isOffline) {
      const msg = 'Нет подключения к сети. Сохранение недоступно офлайн';
      setEdMsg(msg);
      onShowToast?.(msg);
      return;
    }

    const numVal = Math.max(1, Math.min(12, Number(edNum) || 1));
    const lessonTime = lessonTimes[numVal] || '';
    const dayOfWeek = editingLesson ? editingLesson.day_of_week : selectedDay;

    let cleanSubj = '';
    if (edType !== 'window') {
      cleanSubj = edSubject.trim();
      if (!cleanSubj) {
        setEdMsg('Введите название предмета');
        return;
      }
    }

    edSavingRef.current = true;
    setEdSaving(true);
    const uploadedNewPhotoPaths = [];

    try {
      let payload;
      if (edType === 'window') {
        payload = {
          day_of_week: dayOfWeek,
          lesson_number: numVal,
          subject: 'Нет урока',
          lesson_time: lessonTime,
          homework: '',
          is_cancelled: false,
          photo_urls: [],
          attachments: []
        };
      } else {
        const curItems = edPhotoItemsRef.current;
        const pendingEntries = curItems
          .map((item, idx) => (item.kind === 'pending' ? { item, idx } : null))
          .filter(Boolean);

        let uploadedUrls = [];
        if (pendingEntries.length > 0) {
          const total = pendingEntries.length;
          let doneCount = 0;
          setEdSaveStatus(`Загрузка фото (0/${total})...`);
          setEdUploadPct(10);
          const uploadedByIdx = new Map();

          await Promise.all(
            pendingEntries.map(async ({ item, idx }) => {
              const compressed = await compressImage(item.file, 1280, 0.78);
              const path = `${Date.now()}_${idx}_${Math.random().toString(36).slice(2)}.jpg`;
              const { error: upErr } = await supabase.storage.from('diary-photos').upload(path, compressed, {
                contentType: 'image/jpeg',
                cacheControl: '31536000'
              });
              if (upErr) throw upErr;
              uploadedNewPhotoPaths.push(path);
              const { data: pub } = supabase.storage.from('diary-photos').getPublicUrl(path);
              doneCount += 1;
              setEdSaveStatus(`Загрузка фото (${doneCount}/${total})...`);
              setEdUploadPct(Math.round(15 + (doneCount / total) * 70));
              uploadedByIdx.set(idx, pub.publicUrl);
            })
          );
          uploadedUrls = curItems
            .map((item, idx) => (item.kind === 'saved' ? item.url : uploadedByIdx.get(idx)))
            .filter(Boolean);
        } else {
          uploadedUrls = curItems.filter(item => item.kind === 'saved').map(item => item.url);
        }

        const finalAttachments = edIsExam
          ? [{ type: 'exam', label: edExamNote.trim() || 'Контрольная' }, ...edAttachments]
          : edAttachments;

        payload = {
          day_of_week: dayOfWeek,
          lesson_number: numVal,
          subject: cleanSubj,
          lesson_time: lessonTime,
          homework: edHw.trim(),
          is_cancelled: Boolean(edCancelled),
          photo_urls: uploadedUrls,
          attachments: finalAttachments
        };
      }

      setEdSaveStatus('Сохранение урока...');
      setEdUploadPct(92);

      const prevHw = String(editingLesson?.homework || '').trim();
      const prevPhotos = Array.isArray(editingLesson?.photo_urls) ? editingLesson.photo_urls : [];
      const prevAttach = getLessonFiles(editingLesson);
      const hadHwBefore = Boolean(prevHw || prevPhotos.length || prevAttach.length);

      const hwChanged =
        payload.homework !== prevHw ||
        JSON.stringify(payload.photo_urls) !== JSON.stringify(prevPhotos) ||
        JSON.stringify(edAttachments) !== JSON.stringify(prevAttach);
      const hasNewContent = !isWindowLesson(payload) && Boolean(payload.homework || payload.photo_urls.length || edAttachments.length);
      const cancelChanged = Boolean(editingLesson?.is_cancelled) !== Boolean(payload.is_cancelled);

      let savedId = editingLesson?.id || null;
      if (savedId) {
        const { data: updatedRows, error } = await supabase.from('lessons').update(payload).eq('id', savedId).select('id');
        if (error) throw error;
        if (!Array.isArray(updatedRows) || !updatedRows.length) throw new Error('Нет прав на изменение урока');
      } else {
        const { data: inserted, error } = await supabase.from('lessons').insert([payload]).select('id').single();
        if (error) throw error;
        savedId = inserted?.id || null;
      }

      // Clean up replaced/deleted photos and deferred deleted files only after DB succeeds
      const keptPhotoSet = new Set(payload.photo_urls || []);
      const removedPhotos = prevPhotos.filter(u => u && !keptPhotoSet.has(u));
      if (removedPhotos.length) removeStorageUrls('diary-photos', removedPhotos);

      const filesToDelete = [...pendingRemovedFilesRef.current];
      if (edType === 'window') {
        filesToDelete.push(...prevAttach.map(a => a.path).filter(Boolean), ...sessionUploadedFilesRef.current);
      }
      if (filesToDelete.length) removeStoragePaths(LESSON_FILES_BUCKET, filesToDelete);

      // Auto-shift conflicting lesson numbers downwards and recalculate bell times
      if (savedId) {
        const otherDayLessons = lessons
          .filter(l => Number(l.day_of_week) === Number(dayOfWeek) && l.id !== savedId)
          .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);

        const shiftUpdates = [];
        let cursor = numVal;
        for (const other of otherDayLessons) {
          const otherNum = Number(other.lesson_number);
          if (otherNum < cursor) continue;
          if (otherNum === cursor) {
            const nextNum = cursor + 1;
            const nextTime = lessonTimes[nextNum] || other.lesson_time || '';
            shiftUpdates.push({ id: other.id, lesson_number: nextNum, lesson_time: nextTime });
            cursor = nextNum;
          } else {
            break;
          }
        }
        if (shiftUpdates.length > 0) {
          await Promise.all(
            shiftUpdates.map(u =>
              supabase
                .from('lessons')
                .update({ lesson_number: u.lesson_number, lesson_time: u.lesson_time })
                .eq('id', u.id)
            )
          );
        }
      }

      triggerHaptic('success');
      logAppActivity(currentUser?.id, 'save_lesson', `${editingLesson ? 'Изменил' : 'Добавил'}: ${payload.subject || 'Урок'}`);
      closeEditor(true);
      await onReloadAll();

      if (isWindowLesson(payload)) {
        onShowToast('Окно сохранено');
      } else if (savedId) {
        if (hasNewContent && hwChanged) {
          if (silentMode) {
            onShowToast('ДЗ сохранено бесшумно');
          } else {
            onShowToast('Сохранено');
            triggerLessonHwPush(savedId, hadHwBefore);
          }
        } else {
          onShowToast('Сохранено');
        }
        if (cancelChanged && !silentMode) {
          triggerLessonCancelPush(savedId);
        }
      }
    } catch (err) {
      if (uploadedNewPhotoPaths.length > 0) {
        removeStoragePaths('diary-photos', uploadedNewPhotoPaths);
      }
      setEdMsg(err?.message || 'Ошибка сохранения');
    } finally {
      edSavingRef.current = false;
      setEdSaving(false);
      setEdSaveStatus('');
      setEdUploadPct(0);
    }
  };

  const handleDeleteLesson = async lesson => {
    if (!lesson?.id || deletingLessonRef.current || edSavingRef.current) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Удаление недоступно офлайн');
      return;
    }
    deletingLessonRef.current = true;
    setDeletingLesson(true);
    try {
      const { data, error } = await supabase.from('lessons').delete().eq('id', lesson.id).select('id');
      if (error) {
        onShowToast('Ошибка удаления: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onShowToast('Нет прав на удаление урока');
        return;
      }
      const oldPhotos = Array.isArray(lesson.photo_urls) ? lesson.photo_urls : [];
      const oldFilePaths = [
        ...getLessonFiles(lesson).map(a => a.path).filter(Boolean),
        ...pendingRemovedFilesRef.current,
        ...sessionUploadedFilesRef.current
      ];
      if (oldPhotos.length) removeStorageUrls('diary-photos', oldPhotos);
      if (oldFilePaths.length) removeStoragePaths(LESSON_FILES_BUCKET, oldFilePaths);

      logAppActivity(currentUser?.id, 'delete_lesson', lesson.subject || `#${lesson.id}`);
      setConfirmDeleteLesson(null);
      closeEditor(true);
      onShowToast('Урок удалён');
      await onReloadAll();
    } catch (err) {
      onShowToast('Ошибка удаления: ' + (err?.message || 'ошибка сети'));
    } finally {
      deletingLessonRef.current = false;
      setDeletingLesson(false);
    }
  };

  const handleClearDayHomework = async () => {
    if (clearingHwRef.current) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Очистка недоступна офлайн');
      return;
    }
    clearingHwRef.current = true;
    setClearingHw(true);
    try {
      const oldPhotos = baseDayLessons.flatMap(l => (Array.isArray(l.photo_urls) ? l.photo_urls : []));
      const oldFilePaths = baseDayLessons.flatMap(l => getLessonFiles(l).map(a => a.path).filter(Boolean));

      const { data, error } = await supabase
        .from('lessons')
        .update({ homework: '', photo_urls: [], attachments: [] })
        .eq('day_of_week', selectedDay)
        .select('id');
      if (error) {
        onShowToast('Ошибка очистки ДЗ: ' + error.message);
        return;
      }
      if (baseDayLessons.length > 0 && (!Array.isArray(data) || !data.length)) {
        onShowToast('Нет прав на очистку ДЗ');
        return;
      }
      if (oldPhotos.length) removeStorageUrls('diary-photos', oldPhotos);
      if (oldFilePaths.length) removeStoragePaths(LESSON_FILES_BUCKET, oldFilePaths);
      setConfirmClearOpen(false);
      onShowToast(`ДЗ за ${dayInfo.full.toLowerCase()} очищено`);
      await onReloadAll();
    } catch (err) {
      onShowToast('Ошибка очистки ДЗ: ' + (err?.message || 'ошибка сети'));
    } finally {
      clearingHwRef.current = false;
      setClearingHw(false);
    }
  };

  const openBaseSchedule = async () => {
    setBaseSheetOpen(true);
    if (isOffline) {
      setBaseRows((DEFAULT_BASE_SCHEDULE[selectedDay] || []).map(x => ({ ...x, day_of_week: selectedDay })));
      setBaseFromDb(false);
      setBaseLoading(false);
      return;
    }
    setBaseLoading(true);
    try {
      const { data, error } = await supabase
        .from('base_lessons')
        .select('*')
        .eq('day_of_week', selectedDay)
        .order('lesson_number', { ascending: true });
      if (!error && Array.isArray(data) && data.length) {
        setBaseRows(data);
        setBaseFromDb(true);
      } else {
        setBaseRows((DEFAULT_BASE_SCHEDULE[selectedDay] || []).map(x => ({ ...x, day_of_week: selectedDay })));
        setBaseFromDb(false);
      }
    } catch (err) {
      setBaseRows((DEFAULT_BASE_SCHEDULE[selectedDay] || []).map(x => ({ ...x, day_of_week: selectedDay })));
      setBaseFromDb(false);
    } finally {
      setBaseLoading(false);
    }
  };

  const saveCurrentDayAsBase = async () => {
    if (!baseDayLessons.length) {
      onShowToast('На этот день нет уроков');
      return;
    }
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Сохранение недоступно офлайн');
      return;
    }
    if (baseActionRef.current || baseActionLoading) return;
    baseActionRef.current = true;
    setBaseActionLoading(true);
    try {
      const { data: oldBase, error: fetchErr } = await supabase
        .from('base_lessons')
        .select('id')
        .eq('day_of_week', selectedDay);
      if (fetchErr) {
        onShowToast('Ошибка: ' + fetchErr.message);
        return;
      }
      const oldIds = (oldBase || []).map(r => r.id).filter(Boolean);
      const rows = baseDayLessons.map(l => ({
        day_of_week: selectedDay,
        lesson_number: l.lesson_number,
        subject: l.subject,
        lesson_time: lessonTimes[l.lesson_number] || l.lesson_time || ''
      }));
      const { data: insData, error: insErr } = await supabase.from('base_lessons').insert(rows).select('id');
      if (insErr) {
        onShowToast('Ошибка: ' + insErr.message);
        return;
      }
      const insertedIds = (insData || []).map(r => r.id).filter(Boolean);
      if (oldIds.length) {
        const { error: delErr } = await supabase.from('base_lessons').delete().in('id', oldIds);
        if (delErr) {
          if (insertedIds.length) await supabase.from('base_lessons').delete().in('id', insertedIds);
          onShowToast('Ошибка: ' + delErr.message);
          return;
        }
      }
      setBaseSheetOpen(false);
      onShowToast('Основное расписание сохранено');
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'ошибка сети'));
    } finally {
      baseActionRef.current = false;
      setBaseActionLoading(false);
    }
  };

  const loadBaseIntoDay = async () => {
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Загрузка недоступна офлайн');
      return;
    }
    if (baseActionRef.current || baseActionLoading || !baseRows.length) return;
    baseActionRef.current = true;
    setBaseActionLoading(true);
    try {
      const oldDayLessons = baseDayLessons;
      const oldIds = oldDayLessons.map(l => l.id).filter(Boolean);
      const oldPhotos = oldDayLessons.flatMap(l => (Array.isArray(l.photo_urls) ? l.photo_urls : []));
      const oldFilePaths = oldDayLessons.flatMap(l => getLessonFiles(l).map(a => a.path).filter(Boolean));

      const payload = baseRows.map(r => ({
        day_of_week: selectedDay,
        lesson_number: r.lesson_number,
        subject: r.subject,
        lesson_time: lessonTimes[r.lesson_number] || r.lesson_time || '',
        homework: '',
        is_cancelled: false,
        photo_urls: [],
        attachments: []
      }));
      const { data: insData, error: insErr } = await supabase.from('lessons').insert(payload).select('id');
      if (insErr) {
        onShowToast('Ошибка: ' + insErr.message);
        return;
      }
      const insertedIds = (insData || []).map(r => r.id).filter(Boolean);

      if (oldIds.length) {
        const { error: delErr } = await supabase.from('lessons').delete().in('id', oldIds);
        if (delErr) {
          if (insertedIds.length) await supabase.from('lessons').delete().in('id', insertedIds);
          onShowToast('Ошибка: ' + delErr.message);
          return;
        }
      }

      if (oldPhotos.length) removeStorageUrls('diary-photos', oldPhotos);
      if (oldFilePaths.length) removeStoragePaths(LESSON_FILES_BUCKET, oldFilePaths);

      setConfirmLoadBaseOpen(false);
      setBaseSheetOpen(false);
      onShowToast(`Основное расписание загружено (${dayInfo.short})`);
      await onReloadAll();
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'ошибка сети'));
    } finally {
      baseActionRef.current = false;
      setBaseActionLoading(false);
    }
  };

  const openAnnEditor = (ann = null) => {
    setEditingAnn(ann);
    setAnnDay(ann ? Number(ann.day_of_week) : selectedDay);
    setAnnSubject(ann?.subject || '');
    setAnnBody(ann?.body || '');
    setAnnEditorOpen(true);
  };

  const handleSaveAnn = async () => {
    if (annSavingRef.current || annSaving || !annBody.trim()) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Сохранение недоступно офлайн');
      return;
    }
    annSavingRef.current = true;
    setAnnSaving(true);
    try {
      let annId = editingAnn?.id || null;
      const payload = {
        day_of_week: Number(annDay),
        subject: annSubject.trim(),
        body: annBody.trim()
      };
      if (annId) {
        const changed =
          editingAnn.body !== payload.body ||
          (editingAnn.subject || '') !== payload.subject ||
          Number(editingAnn.day_of_week) !== payload.day_of_week;
        const { error } = await supabase.from('announcements').update(payload).eq('id', annId);
        if (error) throw error;
        if (changed && !silentMode) triggerAnnouncementPush(annId, true);
        onShowToast(changed && silentMode ? 'Объявление сохранено бесшумно' : 'Объявление сохранено');
      } else {
        const { data, error } = await supabase
          .from('announcements')
          .insert([{ ...payload, user_id: currentUser.id }])
          .select('id')
          .single();
        if (error) throw error;
        annId = data?.id || null;
        if (annId && !silentMode) triggerAnnouncementPush(annId, false);
        onShowToast(silentMode ? 'Объявление сохранено бесшумно' : 'Объявление сохранено');
      }
      logAppActivity(currentUser?.id, 'save_announcement', payload.subject || payload.body.slice(0, 60));
      setAnnEditorOpen(false);
      await onReloadAll();
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'ошибка сети'));
    } finally {
      annSavingRef.current = false;
      setAnnSaving(false);
    }
  };

  const handleDeleteAnn = async ann => {
    if (!ann?.id || annSavingRef.current || annSaving) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Удаление недоступно офлайн');
      return;
    }
    annSavingRef.current = true;
    setAnnSaving(true);
    try {
      const { error } = await supabase.from('announcements').delete().eq('id', ann.id);
      if (error) {
        onShowToast('Ошибка удаления: ' + error.message);
        return;
      }
      setAnnEditorOpen(false);
      onShowToast('Объявление удалено');
      await onReloadAll();
    } catch (err) {
      onShowToast('Ошибка удаления: ' + (err?.message || 'ошибка сети'));
    } finally {
      annSavingRef.current = false;
      setAnnSaving(false);
    }
  };

  const copyLessonHomework = async lesson => {
    const text = String(lesson?.homework || '').trim();
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      triggerHaptic('success');
      onShowToast?.('ДЗ скопировано');
    } catch (e) {
      onShowToast?.('Не удалось скопировать');
    }
  };

  const shareDayHomework = async () => {
    const activeList = baseDayLessons.filter(l => !isWindowLesson(l));
    if (!activeList.length) {
      onShowToast?.('На этот день уроков нет');
      return;
    }
    triggerHaptic('light');
    const header = `📚 ДЗ · ${dayInfo.full}${dayDateStr ? `, ${dayDateStr}` : ''}`;
    const photoEntries = [];
    const lines = activeList.map(l => {
      const exam = getLessonExam(l);
      const tags = [];
      if (l.is_cancelled) tags.push('отменён');
      if (exam) tags.push(exam.label && exam.label !== 'Контрольная' ? `К/Р: ${exam.label}` : 'К/Р');
      const tagStr = tags.length ? ` (${tags.join(', ')})` : '';
      const hw = String(l.homework || '').trim();
      const urls = Array.isArray(l.photo_urls) ? l.photo_urls.filter(Boolean) : [];
      for (const url of urls) {
        if (photoEntries.length < 10) photoEntries.push({ lesson: l, url });
      }
      const photos = urls.length;
      const files = getLessonFiles(l).length;
      const extras = [photos ? `фото: ${photos}` : '', files ? `файлы: ${files}` : ''].filter(Boolean).join(', ');
      let hwPart = 'не задано';
      if (hw && extras) hwPart = `${hw} (${extras})`;
      else if (hw) hwPart = hw;
      else if (extras) hwPart = `[${extras}]`;
      return `${l.lesson_number}. ${l.subject}${tagStr} — ${hwPart}`;
    });
    const baseText = `${header}\n\n${lines.join('\n')}`;

    const canShareFiles =
      isMobileSharePlatform() &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      typeof File === 'function';

    if (photoEntries.length > 0 && canShareFiles) {
      try {
        const probe = new File([new Uint8Array([1])], 'probe.jpg', { type: 'image/jpeg' });
        if (navigator.canShare({ files: [probe], text: baseText })) {
          const shareKey = `${selectedDay}:${photoEntries.map(e => e.url).join('|')}`;
          let files =
            prefetchedDayShareRef.current.key === shareKey ? prefetchedDayShareRef.current.files : null;
          if (!files || !files.length) {
            const settled = await Promise.allSettled(
              photoEntries.map(async (entry, idx) => {
                const res = await fetch(entry.url, { mode: 'cors' });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const blob = await res.blob();
                if (!blob || blob.size === 0) throw new Error('Empty blob');
                const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
                const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
                const num = entry.lesson?.lesson_number ?? idx + 1;
                return new File([blob], `day-${selectedDay}-lesson-${num}-photo-${idx + 1}.${ext}`, {
                  type: mime
                });
              })
            );
            files = settled.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
            if (files.length) {
              prefetchedDayShareRef.current = { key: shareKey, files };
            }
          }
          if (files.length && navigator.canShare({ files, text: baseText })) {
            await navigator.share({ files, text: baseText });
            return;
          }
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;
        if (err?.name === 'NotAllowedError') {
          onShowToast?.('Фото загружены — нажмите «Поделиться» ещё раз');
          return;
        }
      }
    }

    let textWithLinks = baseText;
    if (photoEntries.length > 0) {
      const photoLinks = photoEntries.map(
        (e, i) => `${i + 1}. ${e.lesson.subject}: ${e.url}`
      );
      textWithLinks += `\n\n🖼 Фото к заданиям:\n${photoLinks.join('\n')}`;
    }

    if (isMobileSharePlatform() && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: header, text: textWithLinks });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }

    let tgUrl = `https://t.me/share/url?url=%20&text=${encodeURIComponent(baseText)}`;
    if (photoEntries.length > 0) {
      const extraPhotoLinks = photoEntries.slice(1).map(
        (e, i) => `${i + 2}. ${e.lesson.subject}: ${e.url}`
      );
      const tgText = extraPhotoLinks.length
        ? `${baseText}\n\n🖼 Ещё фото:\n${extraPhotoLinks.join('\n')}`
        : baseText;
      tgUrl = `https://t.me/share/url?url=${encodeURIComponent(photoEntries[0].url)}&text=${encodeURIComponent(tgText)}`;
    }
    const win = window.open(tgUrl, '_blank', 'noopener,noreferrer');
    if (!win) {
      try {
        await navigator.clipboard?.writeText(textWithLinks);
        onShowToast?.('ДЗ за день скопировано');
      } catch (e) {
        window.location.href = tgUrl;
      }
    }
  };

  const shareLessonTelegram = async lesson => {
    if (!lesson) return;
    const shareDay = DAYS.find(d => d.id === Number(lesson.day_of_week))?.full || dayInfo.full;
    const shareDate = formatDayDateShort(getDateForWeekday(lesson.day_of_week, new Date(), { afterFriSchool }));
    const dateLine = [shareDay, shareDate].filter(Boolean).join(', ');
    const photoUrls = Array.isArray(lesson.photo_urls) ? lesson.photo_urls.filter(Boolean) : [];
    const shareKey = `${lesson.id}:${photoUrls.join('|')}`;
    const exam = getLessonExam(lesson);
    const attach = getLessonFiles(lesson);

    const buildText = includePhotoUrls => {
      let txt = `📚 ${lesson.subject || 'Урок'}`;
      if (dateLine) txt += `\n📅 ${dateLine}`;
      if (exam) txt += `\n📝 ${exam.label && exam.label !== 'Контрольная' ? `Контрольная: ${exam.label}` : 'Контрольная'}`;
      if (lesson.is_cancelled) txt += '\n⚠️ Урок отменён';
      const hw = String(lesson.homework || '').trim();
      txt += hw ? `\nДЗ: ${hw}` : '\nДЗ: не задано';
      if (includePhotoUrls && photoUrls.length > 1) {
        txt += `\n🖼 Ещё фото:\n${photoUrls.slice(1).join('\n')}`;
      }
      if (attach.length) {
        txt += `\n📎 Материалы: ${attach.map(a => a.name).join(', ')}`;
      }
      return txt;
    };

    const baseText = buildText(false);
    const canShare =
      isMobileSharePlatform() &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      typeof File === 'function';
    if (photoUrls.length && canShare) {
      try {
        const probe = new File([new Uint8Array([1])], 'probe.jpg', { type: 'image/jpeg' });
        if (navigator.canShare({ files: [probe], text: baseText })) {
          let files = prefetchedShareRef.current.key === shareKey ? prefetchedShareRef.current.files : null;
          if (!files || !files.length) {
            const settled = await Promise.allSettled(
              photoUrls.map(async (url, idx) => {
                const res = await fetch(url);
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const blob = await res.blob();
                const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
                const ext = mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg');
                return new File([blob], `hw-photo-${idx + 1}.${ext}`, { type: mime });
              })
            );
            files = settled.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
          }
          if (files.length && navigator.canShare({ files, text: baseText })) {
            await navigator.share({ files, text: baseText });
            return;
          }
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    const tgUrl = photoUrls.length
      ? `https://t.me/share/url?url=${encodeURIComponent(photoUrls[0])}&text=${encodeURIComponent(buildText(true))}`
      : `https://t.me/share/url?url=%20&text=${encodeURIComponent(baseText)}`;
    const win = window.open(tgUrl, '_blank', 'noopener,noreferrer');
    if (!win) window.location.href = tgUrl;
  };

  const handleSolveHomework = async (lesson, force = false) => {
    if (!lesson) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }
    const key = buildLessonAiKey(lesson);
    triggerHaptic('light');
    setAiState(prev => ({
      lessonKey: key,
      loading: true,
      solution: force ? prev.solution : '',
      cached: force ? prev.cached : false,
      animate: false,
      error: ''
    }));
    try {
      const res = await solveLessonHomework(lesson, { force });
      if (detailAiKeyRef.current !== key) return;
      setAiState({
        lessonKey: key,
        loading: false,
        solution: res.solution,
        cached: Boolean(res.cached),
        animate: !res.cached,
        error: ''
      });
    } catch (err) {
      if (detailAiKeyRef.current !== key) return;
      const msg = err?.message || 'Не удалось решить задание';
      setAiState(prev => ({
        ...prev,
        lessonKey: key,
        loading: false,
        error: msg
      }));
      onShowToast?.(msg);
    }
  };

  const handleCopyAiSolution = async text => {
    const str = String(text || '').trim();
    if (!str) return;
    try {
      await navigator.clipboard?.writeText(str);
      triggerHaptic('light');
      onShowToast?.('Решение скопировано');
    } catch (e) {
      onShowToast?.('Не удалось скопировать решение');
    }
  };

  const myActiveDayReq = useMemo(
    () =>
      hwRequests.find(
        r =>
          r.user_id === currentUser?.id &&
          Number(r.day_of_week) === Number(selectedDay) &&
          (r.status === 'pending' || r.status === 'in_progress')
      ) || null,
    [hwRequests, currentUser?.id, selectedDay]
  );

  const submitHwRequest = async () => {
    if (!reqTargetLesson || reqSendingRef.current || reqSending) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Запрос недоступен офлайн');
      return;
    }
    reqSendingRef.current = true;
    setReqSending(true);
    try {
      const payload = {
        lesson_id: null,
        user_id: currentUser.id,
        day_of_week: reqTargetLesson.day_of_week,
        lesson_number: null,
        subject: 'Запрос ДЗ',
        comment: reqComment.trim(),
        status: 'pending'
      };
      const { data, error } = await supabase
        .from('homework_requests')
        .insert([payload])
        .select('id')
        .single();
      if (error) throw error;
      if (data?.id) triggerHwPushNotification(data.id);
      logAppActivity(currentUser.id, 'hw_request', payload.subject);
      setReqTargetLesson(null);
      setReqComment('');
      onShowToast('Запрос отправлен админам');
      await onReloadAll();
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'ошибка сети'));
    } finally {
      reqSendingRef.current = false;
      setReqSending(false);
    }
  };

  const cancelMyHwRequest = async reqId => {
    if (cancellingReqRef.current || cancellingReq) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к сети. Отмена недоступна офлайн');
      return;
    }
    cancellingReqRef.current = true;
    setCancellingReq(true);
    try {
      const { error } = await supabase.from('homework_requests').delete().eq('id', reqId);
      if (error) throw error;
      onShowToast('Запрос отменён');
      await onReloadAll();
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'ошибка сети'));
    } finally {
      cancellingReqRef.current = false;
      setCancellingReq(false);
    }
  };

  const curDayIdx = Math.max(0, DAYS.findIndex(d => d.id === selectedDay));
  const prevDayId = DAYS[(curDayIdx - 1 + DAYS.length) % DAYS.length].id;
  const nextDayId = DAYS[(curDayIdx + 1) % DAYS.length].id;
  const activeDayIdx = Math.max(0, DAYS.findIndex(d => d.id === barSelectedDay));

  latestSwipeMetaRef.current = { prevDayId, nextDayId, onSelectDay };

  // Re-center 3-pane track & smoothly return to top when selectedDay commits
  useLayoutEffect(() => {
    if (prevSelectedDayRef.current !== selectedDay) {
      prevSelectedDayRef.current = selectedDay;
      if (swipeScrolledTopRef.current) {
        swipeScrolledTopRef.current = false;
      } else if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
    clearTimeout(swipeTimerRef.current);
    swipeLockRef.current = false;
    pendingSwipeTargetRef.current = null;
    setVisualBarDay(null);
    if (trackRef.current) {
      const activeDx = swipeRef.current.active && swipeRef.current.axis === 'x' ? swipeRef.current.lastDx : 0;
      if (!activeDx) {
        viewportRef.current?.classList.remove('is-swiping');
        viewportRef.current?.style.removeProperty('--swipe-h');
      }
      trackRef.current.style.transition = 'none';
      trackRef.current.style.transform = activeDx
        ? `translate3d(calc(-33.333333% + ${activeDx}px), 0, 0)`
        : 'translate3d(-33.333333%, 0, 0)';
    }
  }, [selectedDay]);

  useEffect(() => () => clearTimeout(swipeTimerRef.current), []);

  // Live 1:1 finger-tracking horizontal swipe across prev/current/next day panes
  useEffect(() => {
    const pageEl = pageRef.current;
    if (!pageEl) return;

    const handleTouchMove = e => {
      const st = swipeRef.current;
      if (!st.active) return;
      const t = e.touches?.[0];
      if (!t) return;
      const dx = t.clientX - st.startX;
      const dy = t.clientY - st.startY;
      if (!st.axis) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        st.axis = Math.abs(dx) > Math.abs(dy) * 1.1 ? 'x' : 'y';
        cancelLongPress();
      }
      if (st.axis === 'x') {
        if (e.cancelable) e.preventDefault();
        const vp = viewportRef.current;
        if (vp && !vp.classList.contains('is-swiping')) {
          vp.style.setProperty('--swipe-h', `${vp.offsetHeight}px`);
          vp.classList.add('is-swiping');
        }
        const clampedDx = Math.max(-st.width, Math.min(st.width, dx));
        st.lastDx = clampedDx;
        if (trackRef.current) {
          trackRef.current.style.transition = 'none';
          trackRef.current.style.transform = `translate3d(calc(-33.333333% + ${clampedDx}px), 0, 0)`;
        }
      }
    };

    pageEl.addEventListener('touchmove', handleTouchMove, { passive: false });
    return () => pageEl.removeEventListener('touchmove', handleTouchMove);
  }, []);

  const handleSwipeStart = e => {
    if (editMode || draggingId || modalOpenRef.current) return;
    if (e.touches.length > 1 || swipeRef.current.active) return;
    if (e.target.closest('input, textarea, select, .sheet-backdrop, .lightbox, .crop-overlay, .ios-context-backdrop')) return;
    const t = e.touches?.[0];
    if (!t) return;

    clearTimeout(swipeTimerRef.current);

    // Allow instant consecutive swipes without waiting for snap animation to finish
    if (swipeLockRef.current && pendingSwipeTargetRef.current) {
      clearTimeout(swipeTimerRef.current);
      const jumpedDay = pendingSwipeTargetRef.current;
      pendingSwipeTargetRef.current = null;
      swipeLockRef.current = false;
      const jIdx = Math.max(0, DAYS.findIndex(d => d.id === jumpedDay));
      latestSwipeMetaRef.current = {
        ...latestSwipeMetaRef.current,
        prevDayId: DAYS[(jIdx - 1 + DAYS.length) % DAYS.length].id,
        nextDayId: DAYS[(jIdx + 1) % DAYS.length].id
      };
      if (trackRef.current) {
        trackRef.current.style.transition = 'none';
        trackRef.current.style.transform = 'translate3d(-33.333333%, 0, 0)';
      }
      latestSwipeMetaRef.current.onSelectDay?.(jumpedDay);
    }

    const width = viewportRef.current?.clientWidth || window.innerWidth || 375;
    swipeRef.current = {
      active: true,
      axis: null,
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      width,
      lastDx: 0
    };
  };

  const handleSwipeEnd = () => {
    const st = swipeRef.current;
    if (!st.active) return;
    const dx = st.lastDx;
    const axis = st.axis;
    const elapsed = Math.max(1, Date.now() - st.startTime);
    const width = st.width;
    swipeRef.current = { active: false, axis: null, startX: 0, startY: 0, startTime: 0, width: 375, lastDx: 0 };

    const track = trackRef.current;
    if (axis !== 'x' || !track) {
      viewportRef.current?.classList.remove('is-swiping');
      viewportRef.current?.style.removeProperty('--swipe-h');
      return;
    }

    const threshold = Math.min(68, width * 0.18);
    const isFlick = Math.abs(dx) > 26 && Math.abs(dx) / elapsed > 0.32;
    const shouldSwitch = Math.abs(dx) >= threshold || isFlick;

    if (!shouldSwitch) {
      track.style.transition = 'transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)';
      track.style.transform = 'translate3d(-33.333333%, 0, 0)';
      clearTimeout(swipeTimerRef.current);
      swipeTimerRef.current = setTimeout(() => {
        viewportRef.current?.classList.remove('is-swiping');
        viewportRef.current?.style.removeProperty('--swipe-h');
      }, 325);
      return;
    }

    const { prevDayId: pId, nextDayId: nId, onSelectDay: pickDay } = latestSwipeMetaRef.current;
    const targetDay = dx < 0 ? nId : pId;
    const targetPct = dx < 0 ? '-66.666667%' : '0%';
    swipeLockRef.current = true;
    pendingSwipeTargetRef.current = targetDay;
    setVisualBarDay(targetDay);
    if (window.scrollY > 0) {
      swipeScrolledTopRef.current = true;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    track.style.transition = 'transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)';
    track.style.transform = `translate3d(${targetPct}, 0, 0)`;

    clearTimeout(swipeTimerRef.current);
    swipeTimerRef.current = setTimeout(() => {
      swipeLockRef.current = false;
      pendingSwipeTargetRef.current = null;
      triggerHaptic('light');
      pickDay(targetDay);
    }, 325);
  };

  const startLongPress = (e, lesson) => {
    if (editMode || draggingId) return;
    if (e.target.closest('button, a')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isWindowLesson(lesson) && !isAdmin) return;
    clearTimeout(longPressTimerRef.current);
    const clientX = e.clientX;
    const clientY = e.clientY;
    longPressStartRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = setTimeout(() => {
      if (swipeRef.current.active && swipeRef.current.axis === 'x') return;
      suppressNextClickRef.current = true;
      triggerHaptic('medium');
      setContextMenu({ lesson, x: clientX, y: clientY });
    }, 420);
  };

  const moveLongPress = e => {
    if (!longPressTimerRef.current) return;
    if (Math.hypot(e.clientX - longPressStartRef.current.x, e.clientY - longPressStartRef.current.y) > 10) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = 0;
    }
  };

  const cancelLongPress = () => {
    clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = 0;
  };

  const renderDayPane = (dayId, isActivePane) => {
    const paneDayInfo = DAYS.find(d => d.id === dayId) || DAYS[0];
    const paneLessons = lessonsByDay.get(Number(dayId)) || [];
    const paneAnnouncements = announcements.filter(a => Number(a.day_of_week) === 0 || Number(a.day_of_week) === Number(dayId));
    const paneBreakInfo = getNextLessonBreakInfo(paneLessons, lessonTimes, nowDate);
    const scheduledLessons = paneLessons.filter(l => !isWindowLesson(l) && !l.is_cancelled);
    const hwLessons = scheduledLessons.filter(hasLessonHomework);
    const doneHwCount = hwLessons.filter(l => completedIds.has(l.id)).length;
    const examCount = scheduledLessons.filter(l => Boolean(getLessonExam(l))).length;
    const timeSpan = getDayTimeSpan(paneLessons, lessonTimes);
    const hwPct = hwLessons.length > 0 ? Math.round((doneHwCount / hwLessons.length) * 100) : 0;
    const hwComplete = hwLessons.length > 0 && doneHwCount === hwLessons.length;

    return (
      <div key={dayId} className={`days-pane ${isActivePane ? '' : 'is-inactive'}`}>
        {paneAnnouncements.length > 0 && (
          <div
            key={`ann-${dayId}-${enterAnimKey}`}
            className={`ann-banner ${isActivePane && animateEnter ? 'page-refresh-anim' : ''}`}
          >
            {paneAnnouncements.map(ann => (
              <div key={ann.id} className="ann-row">
                <div className="ann-content">
                  <div className="ann-tag">
                    <span className="sched-ann-icon" aria-hidden="true">
                      <Megaphone size={12} />
                    </span>
                    <span>{ann.subject ? `Объявление · ${ann.subject}` : 'Объявление'}</span>
                    {Number(ann.day_of_week) === 0 && <span className="badge blue">Все дни</span>}
                  </div>
                  <div className="ann-text">{renderLinkedText(ann.body)}</div>
                </div>
                {isActivePane && isAdmin && (
                  <div className={`inline-expand gap-left ${editMode ? 'is-open' : ''}`}>
                    <button
                      type="button"
                      className="sheet-circle-btn"
                      tabIndex={editMode ? 0 : -1}
                      onClick={() => openAnnEditor(ann)}
                      aria-label="Редактировать объявление"
                    >
                      <Edit3 size={14} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {isActivePane && !scheduleLoaded && paneLessons.length === 0 ? (
          <>
            <div className="skeleton-block sched-summary-skeleton" />
            <div className="lesson-list">
              {[0, 1, 2, 3, 4].map(n => (
                <div key={n} className="sched-skel-card skeleton-block">
                  <div className="sched-skel-circle" />
                  <div className="sched-skel-num" />
                  <div className="sched-skel-lines">
                    <div className="sched-skel-line title" />
                    <div className="sched-skel-line sub" />
                    {n % 2 === 0 && <div className="sched-skel-line hw" />}
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : paneLessons.length === 0 ? (
          <div
            key={`empty-${dayId}-${enterAnimKey}`}
            className={`sched-empty ${isActivePane && animateEnter ? 'page-refresh-anim' : ''}`}
          >
            <div className="sched-empty-icon" aria-hidden="true">
              <CalendarDays size={24} />
            </div>
            <div className="sched-empty-title">На {paneDayInfo.full.toLowerCase()} уроков нет</div>
            <div className="sched-empty-sub">
              {isAdmin && !editMode
                ? 'Нажмите «Править», чтобы добавить уроки или загрузить основное расписание.'
                : 'Можно отдохнуть или переключиться на другой день недели.'}
            </div>
          </div>
        ) : (
          <>
            <div
              key={`summary-${dayId}-${enterAnimKey}`}
              className={`sched-summary ${isActivePane && animateEnter ? 'page-refresh-anim' : ''}`}
            >
              <div className="sched-summary-top">
                <div className="sched-summary-meta">
                  <span className="sched-summary-count">
                    <BookOpen size={14} aria-hidden="true" />
                    <span>
                      {scheduledLessons.length > 0
                        ? `${scheduledLessons.length} ${pluralLessons(scheduledLessons.length)}`
                        : 'Уроков нет'}
                    </span>
                  </span>
                  {timeSpan && <span className="sched-summary-time">· {timeSpan}</span>}
                  {examCount > 0 && (
                    <span className="sched-summary-exam-pill">
                      {examCount} {examCount === 1 ? 'к/р' : 'к/р'}
                    </span>
                  )}
                </div>

                {hwLessons.length > 0 ? (
                  <span
                    className={`sched-summary-hw ${hwComplete ? 'is-complete' : 'is-active'}`}
                    aria-label={`Выполнено домашних заданий: ${doneHwCount} из ${hwLessons.length}`}
                  >
                    {hwComplete && <Check size={12} strokeWidth={3} aria-hidden="true" />}
                    <span>
                      ДЗ: {doneHwCount}/{hwLessons.length}
                    </span>
                  </span>
                ) : scheduledLessons.length > 0 ? (
                  <span className="sched-summary-hw is-none">Без ДЗ</span>
                ) : null}
              </div>

              {hwLessons.length > 0 && (
                <div
                  className="sched-progress-track"
                  role="progressbar"
                  aria-valuenow={doneHwCount}
                  aria-valuemin={0}
                  aria-valuemax={hwLessons.length}
                  aria-label="Прогресс выполнения домашнего задания"
                >
                  <div
                    className={`sched-progress-fill ${hwComplete ? 'is-complete' : ''}`}
                    style={{ width: `${hwPct}%` }}
                  />
                </div>
              )}
            </div>

            <div
              key={`list-${dayId}-${enterAnimKey}`}
              className="lesson-list"
              ref={isActivePane ? activeListRef : undefined}
            >
              {paneLessons.map((l, idx) => {
                const win = isWindowLesson(l);
                const exam = !win ? getLessonExam(l) : null;
                const done = !win && completedIds.has(l.id);
                const photos = Array.isArray(l.photo_urls) ? l.photo_urls : [];
                const attach = getLessonFiles(l);
                const timeLabel = lessonTimes[l.lesson_number] || l.lesson_time || '';
                const liveInfo = getCurrentLessonLiveInfo(l, lessonTimes, nowDate);
                const nextBreak = !liveInfo && paneBreakInfo?.lessonId === l.id ? paneBreakInfo : null;
                const isEntering = isActivePane && animateEnter && !editMode && !draggingId;

                let cardStyle = isEntering ? { '--enter-delay': `${Math.min(idx, 8) * 38}ms` } : undefined;
                if (isActivePane && dragVisual) {
                  const { draggedId: dId, originIndex, overIndex, deltaY, stepSize } = dragVisual;
                  if (l.id === dId) {
                    cardStyle = {
                      transform: `translate3d(0, ${deltaY}px, 0) scale(1.02)`,
                      zIndex: 30,
                      transition: 'none'
                    };
                  } else {
                    let shiftY = 0;
                    if (originIndex < overIndex && idx > originIndex && idx <= overIndex) shiftY = -stepSize;
                    else if (overIndex < originIndex && idx >= overIndex && idx < originIndex) shiftY = stepSize;
                    cardStyle = {
                      transform: `translate3d(0, ${shiftY}px, 0)`,
                      transition: 'transform 0.2s var(--ease-ios)'
                    };
                  }
                }

                return (
                  <div
                    key={l.id}
                    data-lesson-id={l.id}
                    style={cardStyle}
                    className={[
                      'lesson-card',
                      isEntering ? 'is-entering' : '',
                      win ? 'is-window' : '',
                      exam ? 'is-exam' : '',
                      liveInfo ? 'is-live' : '',
                      l.is_cancelled ? 'is-cancelled' : '',
                      done ? 'is-done' : '',
                      isActivePane && draggingId === l.id ? 'is-dragging' : '',
                      contextMenu?.lesson?.id === l.id ? 'is-context-target' : ''
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onPointerDown={isActivePane ? e => startLongPress(e, l) : undefined}
                    onPointerMove={isActivePane ? moveLongPress : undefined}
                    onPointerUp={isActivePane ? cancelLongPress : undefined}
                    onPointerCancel={isActivePane ? cancelLongPress : undefined}
                    onContextMenu={
                      isActivePane && (!win || isAdmin)
                        ? e => {
                            if (editMode || draggingId) return;
                            e.preventDefault();
                            triggerHaptic('medium');
                            setContextMenu({ lesson: l, x: e.clientX, y: e.clientY });
                          }
                        : undefined
                    }
                    onClick={() => {
                      if (suppressNextClickRef.current) {
                        suppressNextClickRef.current = false;
                        return;
                      }
                      if (!isActivePane || draggingId) return;
                      if (editMode && isAdmin) {
                        openEditor(l);
                      } else if (!win) {
                        logAppActivity(currentUser?.id, 'view_lesson', l.subject || 'Урок');
                        setDetailLessonId(l.id);
                      }
                    }}
                  >
                    {!win && (
                      <div className={`inline-expand gap-right ${!editMode ? 'is-open' : ''}`}>
                        <button
                          type="button"
                          className={`check-circle ${done ? 'checked' : ''}`}
                          tabIndex={editMode ? -1 : 0}
                          onClick={e => {
                            if (editMode) return;
                            toggleDone(e, l);
                          }}
                          aria-label={done ? 'Снять отметку' : 'Отметить выполненным'}
                        >
                          {done && <Check size={14} strokeWidth={3} />}
                        </button>
                      </div>
                    )}

                    <div className="lesson-num">{l.lesson_number}</div>

                    <div className="lesson-main">
                      <div className="lesson-top-row">
                        <span className="lesson-subject">{win ? 'Нет урока' : l.subject}</span>
                        {(win || exam || l.is_cancelled) && (
                          <div className="sched-badges-row">
                            {win && <span className="sched-status-pill is-window">Окно</span>}
                            {exam && (
                              <span className="badge orange">
                                {exam.label && exam.label !== 'Контрольная' ? `К/Р · ${exam.label}` : 'Контрольная'}
                              </span>
                            )}
                            {l.is_cancelled && <span className="badge red">Отменён</span>}
                          </div>
                        )}
                      </div>

                      {(!win && (timeLabel || liveInfo || nextBreak)) || (win && timeLabel) ? (
                        <div className="lesson-meta">
                          {timeLabel && (
                            <span className="sched-meta-time">
                              <Clock size={11.5} aria-hidden="true" />
                              <span>{timeLabel}</span>
                            </span>
                          )}
                          {liveInfo && (
                            <span className="sched-status-pill is-live">
                              <span className="sched-live-dot" aria-hidden="true" />
                              Сейчас · {liveInfo.remainingMin} мин
                            </span>
                          )}
                          {nextBreak && (
                            <span
                              className={`sched-status-pill ${
                                nextBreak.isWindowActive
                                  ? 'is-muted'
                                  : nextBreak.isSoon
                                    ? 'is-soon'
                                    : nextBreak.isBreak
                                      ? 'is-break'
                                      : 'is-muted'
                              }`}
                            >
                              {nextBreak.isWindowActive
                                ? nextBreak.label
                                : nextBreak.isSoon
                                  ? `Скоро · ${nextBreak.minutesLeft} мин`
                                  : nextBreak.isBreak
                                    ? `Перемена · ${nextBreak.minutesLeft} мин`
                                    : nextBreak.label}
                            </span>
                          )}
                        </div>
                      ) : null}

                      {!win && l.homework && <div className="sched-hw-box">{renderLinkedText(l.homework)}</div>}

                      {!win && photos.length > 0 && (
                        <div className="lesson-media-strip">
                          {photos.map((url, pIdx) => (
                            <button
                              key={url}
                              type="button"
                              className="lesson-thumb-btn"
                              onClick={e => {
                                e.stopPropagation();
                                onOpenLightbox(photos, pIdx);
                              }}
                              aria-label={`Фото ${pIdx + 1}`}
                            >
                              <img src={url} alt="" loading="lazy" decoding="async" />
                            </button>
                          ))}
                        </div>
                      )}

                      {!win && attach.length > 0 && (
                        <div className="lesson-files-row">
                          {attach.map((att, aIdx) =>
                            isSafeHttpUrl(att.url) ? (
                              <a
                                key={aIdx}
                                href={att.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="file-chip"
                                onClick={e => e.stopPropagation()}
                              >
                                <Paperclip size={13} />
                                <span>{att.name}</span>
                              </a>
                            ) : (
                              <div key={aIdx} className="file-chip">
                                <Paperclip size={13} />
                                <span>{att.name}</span>
                              </div>
                            )
                          )}
                        </div>
                      )}
                    </div>

                    {isActivePane && isAdmin && (
                      <div className={`inline-expand gap-left ${editMode ? 'is-open' : ''}`}>
                        <div
                          className="drag-handle"
                          onPointerDown={e => {
                            if (editMode) startDragLesson(e, l.id);
                          }}
                          onClick={e => e.stopPropagation()}
                          aria-label="Перетащить урок"
                        >
                          <GripVertical size={18} />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    );
  };

  const autoPreviewTime = lessonTimes[Number(edNum)] || '';

  const daysBarNode = (
    <div className="days-bar" role="tablist" aria-label="Дни недели">
      <div className="days-bar-slider" style={{ transform: `translateX(${activeDayIdx * 100}%)` }} />
      {DAYS.map(d => (
        <button
          key={d.id}
          type="button"
          role="tab"
          aria-selected={d.id === barSelectedDay}
          className={`days-bar-btn ${d.id === barSelectedDay ? 'active' : ''}`}
          onClick={() => {
            if (d.id !== barSelectedDay || swipeLockRef.current) {
              triggerHaptic('light');
              clearTimeout(swipeTimerRef.current);
              swipeLockRef.current = false;
              pendingSwipeTargetRef.current = null;
              setVisualBarDay(null);
              viewportRef.current?.classList.remove('is-swiping');
              viewportRef.current?.style.removeProperty('--swipe-h');
              onSelectDay(d.id);
              triggerEnterAnim();
            }
          }}
        >
          {d.short}
        </button>
      ))}
    </div>
  );

  const headerActionsNode = (
    <>
      {!editMode && (
        <button
          type="button"
          className="icon-pill-btn"
          onClick={() => {
            triggerHaptic('light');
            setAiAskState({ open: true, lesson: null });
          }}
          aria-label="Спросить AI"
          title="Спросить AI"
        >
          <Sparkles size={14} />
          <span>AI</span>
        </button>
      )}
      {!editMode && (
        <button
          type="button"
          className="icon-pill-btn icon-only"
          onClick={shareDayHomework}
          aria-label="Поделиться ДЗ на день"
          title="Поделиться ДЗ на день"
        >
          <Share2 size={16} />
        </button>
      )}
      {isAdmin && (
        <button
          type="button"
          className={`icon-pill-btn ${editMode ? 'active' : ''}`}
          onClick={() => {
            triggerHaptic('light');
            setEditMode(v => !v);
          }}
        >
          <Edit3 size={15} />
          <span>{editMode ? 'Готово' : 'Править'}</span>
        </button>
      )}
    </>
  );

  return (
    <div
      ref={pageRef}
      className="page-wrap sched-page"
      style={{ touchAction: 'pan-y' }}
      onTouchStart={handleSwipeStart}
      onTouchEnd={handleSwipeEnd}
      onTouchCancel={handleSwipeEnd}
    >
      <PageHeader
        eyebrow={`${eyebrowDayInfo.full}${eyebrowDateStr ? `, ${eyebrowDateStr}` : ''}`}
        eyebrowKey={barSelectedDay}
        eyebrowDir={eyebrowDir}
        title="Расписание"
        actions={headerActionsNode}
        isOffline={isOffline}
        isSyncing={isSyncing}
        onRetrySync={onReloadAll}
      />

      {daysBarNode}

      {/* Day-level Request Homework button or active request status */}
      <div className={`expand-wrap has-mb ${!editMode ? 'is-open' : ''}`}>
        <div className="expand-inner">
          {myActiveDayReq ? (
            <div className="sched-req-status">
              <div className="sched-req-status-left">
                <span className={`badge ${myActiveDayReq.status === 'in_progress' ? 'blue' : 'orange'}`}>
                  {myActiveDayReq.status === 'in_progress' ? 'В работе' : 'Ожидает'}
                </span>
                <span className="sched-req-status-text">Запрос ДЗ отправлен</span>
              </div>
              {myActiveDayReq.status === 'pending' && (
                <button
                  type="button"
                  className="btn sm danger-soft"
                  disabled={cancellingReq}
                  tabIndex={editMode ? -1 : 0}
                  onClick={() => cancelMyHwRequest(myActiveDayReq.id)}
                >
                  {cancellingReq ? '...' : 'Отменить'}
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="btn sm soft sched-req-cta"
              tabIndex={editMode ? -1 : 0}
              onClick={() => {
                setReqComment('');
                setReqTargetLesson({
                  day_of_week: selectedDay,
                  subject: dayInfo.full
                });
              }}
            >
              <Send size={15} />
              <span>Запросить ДЗ</span>
            </button>
          )}
        </div>
      </div>

      {/* In-context Admin Edit Toolbar */}
      {isAdmin && (
        <div className={`expand-wrap has-mb ${editMode ? 'is-open' : ''}`}>
          <div className="expand-inner">
            <div className="edit-toolbar">
              <button type="button" className="btn sm" tabIndex={editMode ? 0 : -1} onClick={() => openEditor(null)}>
                <Plus size={15} />
                <span>Урок</span>
              </button>
              <button type="button" className="btn sm soft" tabIndex={editMode ? 0 : -1} onClick={() => openAnnEditor(null)}>
                <Megaphone size={15} />
                <span>Объявление</span>
              </button>
              <button type="button" className="btn sm soft" tabIndex={editMode ? 0 : -1} onClick={openBaseSchedule}>
                <Sparkles size={15} />
                <span>Основное</span>
              </button>
              <button type="button" className="btn sm danger-soft" tabIndex={editMode ? 0 : -1} onClick={() => setConfirmClearOpen(true)}>
                <Trash2 size={15} />
                <span>Очистить ДЗ</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live 3-Pane Swipe Pager (Prev / Active / Next Day) */}
      <div
        ref={viewportRef}
        className="days-viewport"
      >
        <div
          ref={trackRef}
          className="days-track"
        >
          {renderDayPane(prevDayId, false)}
          {renderDayPane(selectedDay, true)}
          {renderDayPane(nextDayId, false)}
        </div>
      </div>

      {/* Lesson Detail Sheet */}
      <BottomSheet
        open={Boolean(detailLesson)}
        onClose={() => setDetailLessonId(null)}
        expandable
        title={detailLesson ? `${detailLesson.lesson_number}. ${detailLesson.subject}` : ''}
        rightExtra={
          detailLesson ? (
            <div className="sched-detail-head-actions">
              <button
                type="button"
                className="sheet-circle-btn tg"
                onClick={() => {
                  triggerHaptic('light');
                  shareLessonTelegram(detailLesson);
                }}
                aria-label="Поделиться"
                title="Поделиться"
              >
                <Share2 size={15} />
              </button>
              {isAdmin && (
                <button type="button" className="sheet-save-btn" onClick={() => openEditor(detailLesson)}>
                  Изменить
                </button>
              )}
            </div>
          ) : null
        }
        floatingAction={
          detailLesson && !detailLesson.is_cancelled && !isWindowLesson(detailLesson) ? (
            <button
              type="button"
              className="sheet-fab-ai"
              onClick={() => {
                triggerHaptic('light');
                setAiAskState({ open: true, lesson: detailLesson });
              }}
            >
              <Sparkles size={16} />
              <span>Спросить AI</span>
            </button>
          ) : null
        }
      >
        {detailLesson && (() => {
          const detailLive = getCurrentLessonLiveInfo(detailLesson, lessonTimes, nowDate);
          const detailExam = getLessonExam(detailLesson);
          const detailFiles = getLessonFiles(detailLesson);
          const hasDetailAi = !detailLesson.is_cancelled && !isWindowLesson(detailLesson);
          const detailDayInfo = DAYS.find(d => d.id === Number(detailLesson.day_of_week)) || dayInfo;
          const detailDateRu = formatDayDateRu(
            getDateForWeekday(Number(detailLesson.day_of_week) || selectedDay, nowDate, { afterFriSchool })
          );
          return (
          <div className={`stack sched-detail-stack ${hasDetailAi ? 'has-fab' : ''}`}>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="badge gray">
                {detailDayInfo.full}{detailDateRu ? `, ${detailDateRu}` : ''} · {lessonTimes[detailLesson.lesson_number] || detailLesson.lesson_time || '—'}
              </span>
              {detailLive && <span className="live-pill">До конца {detailLive.remainingMin} мин</span>}
              {detailExam && (
                <span className="badge orange">
                  {detailExam.label && detailExam.label !== 'Контрольная'
                    ? `Контрольная · ${detailExam.label}`
                    : 'Контрольная'}
                </span>
              )}
              {detailLesson.is_cancelled && <span className="badge red">Урока не будет</span>}
            </div>

            {detailLesson.homework ? (
              <div className="sched-detail-hw">
                <div className="sched-detail-hw-head">
                  <div className="sched-detail-hw-label">Домашнее задание</div>
                  <button
                    type="button"
                    className="sched-ai-icon-btn"
                    onClick={() => copyLessonHomework(detailLesson)}
                    aria-label="Скопировать ДЗ"
                    title="Скопировать ДЗ"
                  >
                    <Copy size={14} />
                  </button>
                </div>
                {renderLinkedText(detailLesson.homework)}
              </div>
            ) : (
              <div className="empty-state" style={{ padding: 20 }}>
                Домашнее задание пока не добавлено
              </div>
            )}

            {Array.isArray(detailLesson.photo_urls) && detailLesson.photo_urls.length > 0 && (
              <div className="photo-grid">
                {detailLesson.photo_urls.map((url, idx) => (
                  <div key={idx} className="photo-item">
                    <img src={url} alt="" onClick={() => onOpenLightbox(detailLesson.photo_urls, idx)} />
                  </div>
                ))}
              </div>
            )}

            {detailFiles.length > 0 && (
              <div className="attach-list">
                {detailFiles.map((att, idx) => {
                  const rowBody = (
                    <div className="row" style={{ minWidth: 0, width: '100%', justifyContent: 'space-between' }}>
                      <div className="row" style={{ minWidth: 0, flex: 1 }}>
                        <FileText size={18} color="var(--accent)" style={{ flexShrink: 0 }} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {att.name}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                            {att.size ? formatFileSize(att.size) : 'Файл'}
                          </div>
                        </div>
                      </div>
                      <span className="sched-attach-ext">{att.ext || 'FILE'}</span>
                    </div>
                  );
                  return isSafeHttpUrl(att.url) ? (
                    <a
                      key={idx}
                      href={att.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="attach-row"
                      style={{ textDecoration: 'none', color: 'var(--text)' }}
                    >
                      {rowBody}
                    </a>
                  ) : (
                    <div key={idx} className="attach-row" style={{ color: 'var(--text)' }}>
                      {rowBody}
                    </div>
                  );
                })}
              </div>
            )}

            {(() => {
              if (detailLesson.is_cancelled || isWindowLesson(detailLesson)) return null;
              const canSolveAi =
                Boolean(detailLesson.homework?.trim()) ||
                (Array.isArray(detailLesson.photo_urls) && detailLesson.photo_urls.length > 0);
              const currentKey = buildLessonAiKey(detailLesson);
              const isSameLesson = aiState.lessonKey === currentKey;
              const isLoading = isSameLesson && aiState.loading;
              const solution = isSameLesson ? aiState.solution : '';
              const errorText = isSameLesson ? aiState.error : '';

              return (
                <div className="sched-ai-wrap">
                  {canSolveAi && (!solution || isLoading) && !solution && (
                    <button
                      type="button"
                      className="btn accent-soft sm sched-ai-btn"
                      disabled={isLoading}
                      onClick={() => handleSolveHomework(detailLesson, false)}
                    >
                      {isLoading ? (
                        <>
                          <span className="spinner xs" />
                          <span>Решаем...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles size={15} />
                          <span>Решить с AI</span>
                        </>
                      )}
                    </button>
                  )}

                  {canSolveAi && errorText && <div className="sched-ai-error">{errorText}</div>}

                  {canSolveAi && solution && (
                    <div className="sched-ai-box">
                      <div className="sched-ai-head">
                        <div className="sched-ai-title">
                          <Sparkles size={14} />
                          <span>Решение AI</span>
                          {aiState.cached && <span className="sched-ai-badge">Кэш</span>}
                        </div>
                        <div className="sched-ai-actions">
                          {isAdmin && (
                            <button
                              type="button"
                              className="sched-ai-icon-btn"
                              disabled={isLoading}
                              onClick={() => handleSolveHomework(detailLesson, true)}
                              aria-label="Пересчитать решение"
                              title="Пересчитать решение"
                            >
                              <RefreshCw size={14} className={isLoading ? 'sched-ai-spin' : ''} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="sched-ai-icon-btn"
                            onClick={() => handleCopyAiSolution(solution)}
                            aria-label="Скопировать решение"
                            title="Скопировать решение"
                          >
                            <Copy size={14} />
                          </button>
                        </div>
                      </div>
                      <div className="sched-ai-body">
                        <Suspense fallback={<div style={{ whiteSpace: 'pre-wrap' }}>{solution}</div>}>
                          <AiSolutionContent text={solution} animate={Boolean(aiState.animate)} />
                        </Suspense>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
          );
        })()}
      </BottomSheet>

      {/* Lesson Editor Sheet */}
      <BottomSheet
        open={editorOpen}
        onClose={() => {
          if (!edSavingRef.current) closeEditor(false);
        }}
        title={editingLesson ? (edType === 'window' ? 'Окно' : 'Урок и ДЗ') : 'Новый урок'}
        leftExtra={
          editingLesson ? (
            <button
              type="button"
              className="sheet-circle-btn danger"
              disabled={edSaving || deletingLesson}
              onClick={() => setConfirmDeleteLesson(editingLesson)}
              aria-label="Удалить урок"
            >
              <Trash2 size={16} />
            </button>
          ) : null
        }
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSaveLesson} disabled={edSaving || edFilesUploading}>
            {edSaving ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span className="spinner xs on-accent" />
                <span>Загрузка...</span>
              </span>
            ) : (
              'Сохранить'
            )}
          </button>
        }
      >
        <div className="stack">
          {edSaving && (
            <div className="upload-progress-banner" role="status" aria-live="polite">
              <div className="upload-progress-row">
                <span className="spinner xs" />
                <span>{edSaveStatus || 'Сохранение...'}</span>
              </div>
              <div className="upload-progress-track">
                <div className="upload-progress-fill" style={{ width: `${Math.max(8, edUploadPct)}%` }} />
              </div>
            </div>
          )}

          <div className="segmented" style={{ '--cols': 2 }}>
            <div className="seg-slider" style={{ '--idx': edType === 'window' ? 1 : 0 }} />
            <button type="button" className={`seg-btn ${edType === 'lesson' ? 'active' : ''}`} onClick={() => setEdType('lesson')}>
              Урок
            </button>
            <button type="button" className={`seg-btn ${edType === 'window' ? 'active' : ''}`} onClick={() => setEdType('window')}>
              Окно (нет урока)
            </button>
          </div>

          <div className="row">
            <div className="field sched-editor-num">
              <label>Урок №</label>
              <input
                className="input"
                type="number"
                min={1}
                max={12}
                value={edNum}
                onChange={e => setEdNum(e.target.value)}
              />
            </div>
            {edType === 'lesson' && (
              <div className="field sched-editor-subj">
                <label>Предмет</label>
                <input
                  className="input"
                  list="subjectSuggestions"
                  type="text"
                  value={edSubject}
                  onChange={e => setEdSubject(e.target.value)}
                  placeholder="Введите предмет..."
                />
                <datalist id="subjectSuggestions">
                  {SUBJECT_SUGGESTIONS.map(s => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>
            )}
          </div>

          <div className="sched-editor-meta">
            <Clock size={13} aria-hidden="true" />
            <span>
              {dayInfo.full}
              {autoPreviewTime ? ` · ${autoPreviewTime}` : ''}
            </span>
          </div>

          {edType === 'lesson' && (
            <>
              <div className="field">
                <label>Домашнее задание</label>
                <textarea
                  className="textarea"
                  value={edHw}
                  onChange={e => setEdHw(e.target.value)}
                  placeholder="Что задали..."
                />
              </div>

              <div className="ios-group" style={{ marginBottom: 0 }}>
                <div className="ios-row" onClick={() => setEdIsExam(v => !v)}>
                  <div className="ios-row-text">
                    <div className="ios-row-title">Контрольная</div>
                    <div className="ios-row-sub">Выделить урок оранжевой меткой</div>
                  </div>
                  <IosSwitch checked={edIsExam} onChange={setEdIsExam} label="Контрольная" />
                </div>
                <div className="ios-row" onClick={() => setEdCancelled(v => !v)}>
                  <span className="ios-row-title">Урока не будет (отменён)</span>
                  <IosSwitch checked={edCancelled} onChange={setEdCancelled} label="Урока не будет" />
                </div>
                <div className="ios-row" onClick={() => updateSilentMode(!silentMode)}>
                  <div className="ios-row-text">
                    <div className="ios-row-title">Бесшумно</div>
                    <div className="ios-row-sub">Не отправлять push-уведомление (сохраняется)</div>
                  </div>
                  <IosSwitch checked={silentMode} onChange={updateSilentMode} label="Бесшумно" />
                </div>
              </div>
              <div className={`expand-wrap ${edIsExam ? 'is-open' : ''}`}>
                <div className="expand-inner">
                  <div className="field" style={{ paddingTop: 2 }}>
                    <label>Тема контрольной (необязательно)</label>
                    <input
                      className="input"
                      type="text"
                      value={edExamNote}
                      onChange={e => setEdExamNote(e.target.value)}
                      placeholder="Например: Квадратные уравнения"
                    />
                  </div>
                </div>
              </div>

              <div className="field">
                <label>Фотографии к ДЗ</label>
                <div className="photo-grid">
                  {edPhotoItems.map((item, idx) => {
                    const src = item.kind === 'saved' ? item.url : item.preview;
                    const allSrcs = edPhotoItems.map(p => (p.kind === 'saved' ? p.url : p.preview));
                    return (
                      <div key={item.kind === 'saved' ? `saved-${item.url}-${idx}` : `pending-${item.preview}`} className="photo-item">
                        <img src={src} alt="" onClick={() => onOpenLightbox(allSrcs, idx)} />
                        <button
                          type="button"
                          className="photo-crop-btn"
                          disabled={edSaving}
                          onClick={() => setCropTarget({ index: idx, src })}
                        >
                          <Crop size={13} />
                          <span>Обрезать</span>
                        </button>
                        <button
                          type="button"
                          className="photo-del-btn"
                          disabled={edSaving}
                          onClick={() => {
                            if (item.kind === 'pending' && item.preview) URL.revokeObjectURL(item.preview);
                            setEdPhotoItems(prev => prev.filter((_, i) => i !== idx));
                          }}
                          aria-label="Удалить фото"
                        >
                          <X size={15} />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <label className="upload-zone">
                  <ImagePlus size={16} />
                  <span>Добавить фотографии</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={edSaving}
                    className="hidden"
                    onChange={e => {
                      handlePickPhotos(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              <div className="field">
                <label>Файлы к ДЗ (PDF, Word, презентации, архивы)</label>
                <div className="attach-list">
                  {edAttachments.map((att, idx) => (
                    <div key={idx} className="attach-row">
                      <div className="row" style={{ minWidth: 0 }}>
                        <Paperclip size={15} color="var(--accent)" />
                        <span style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {att.name}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="sheet-circle-btn danger"
                        disabled={edSaving || edFilesUploading}
                        aria-label={`Удалить файл ${att.name}`}
                        onClick={() => removeAttachment(idx)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
                <label className="upload-zone">
                  <Plus size={16} />
                  <span>{edFilesUploading ? 'Загрузка файлов...' : 'Прикрепить файлы'}</span>
                  <input
                    type="file"
                    multiple
                    disabled={edSaving || edFilesUploading}
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.rtf,.csv,.zip,.rar,.7z"
                    className="hidden"
                    onChange={e => {
                      handlePickFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </>
          )}

          <div className="form-msg">{edMsg}</div>
        </div>
      </BottomSheet>

      {/* Delete Lesson Confirm Sheet */}
      <BottomSheet
        open={Boolean(confirmDeleteLesson)}
        onClose={() => !deletingLesson && setConfirmDeleteLesson(null)}
        title="Удаление урока"
      >
        <div className="stack">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Удалить «{confirmDeleteLesson?.subject}» из расписания?
          </p>
          <div className="row">
            <button
              type="button"
              className="btn soft"
              style={{ flex: 1 }}
              disabled={deletingLesson}
              onClick={() => setConfirmDeleteLesson(null)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn danger-soft"
              style={{ flex: 1 }}
              disabled={deletingLesson}
              onClick={() => handleDeleteLesson(confirmDeleteLesson)}
            >
              {deletingLesson ? 'Удаление...' : 'Удалить'}
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Clear Day Homework Confirm Sheet */}
      <BottomSheet
        open={confirmClearOpen}
        onClose={() => !clearingHw && setConfirmClearOpen(false)}
        title="Очистка дня"
      >
        <div className="stack">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Удалить всё ДЗ, фотографии и прикреплённые файлы за {dayInfo.full.toLowerCase()}? Сами уроки в расписании сохранятся.
          </p>
          <div className="row">
            <button
              type="button"
              className="btn soft"
              style={{ flex: 1 }}
              disabled={clearingHw}
              onClick={() => setConfirmClearOpen(false)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn danger-soft"
              style={{ flex: 1 }}
              disabled={clearingHw}
              onClick={handleClearDayHomework}
            >
              {clearingHw ? 'Очистка...' : 'Удалить всё ДЗ'}
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Base Schedule Sheet */}
      <BottomSheet
        open={baseSheetOpen}
        onClose={() => !baseActionLoading && setBaseSheetOpen(false)}
        title={`Основное · ${dayInfo.short}`}
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={() => setConfirmLoadBaseOpen(true)} disabled={baseLoading || baseActionLoading || !baseRows.length}>
            Загрузить
          </button>
        }
      >
        <div className="stack">
          <div style={{ fontSize: 13, color: 'var(--muted)' }}>
            {baseFromDb ? 'Сохранённый шаблон класса' : 'Стандартное расписание по умолчанию'}
          </div>
          {baseLoading ? (
            <div className="empty-state">Загрузка...</div>
          ) : (
            <div className="ios-group" style={{ marginBottom: 0 }}>
              {baseRows.map((r, i) => (
                <div key={i} className="ios-row">
                  <div className="ios-row-left">
                    <div className="lesson-num">{r.lesson_number}</div>
                    <div className="ios-row-text">
                      <div className="ios-row-title">{isWindowLesson(r) ? 'Нет урока' : r.subject}</div>
                      <div className="ios-row-sub">{lessonTimes[r.lesson_number] || r.lesson_time || ''}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <button type="button" className="btn accent-soft" disabled={baseActionLoading} onClick={saveCurrentDayAsBase}>
            {baseActionLoading ? 'Сохранение...' : 'Сохранить текущие уроки как основное'}
          </button>
        </div>
      </BottomSheet>

      {/* Confirm Load Base Schedule Sheet */}
      <BottomSheet
        open={confirmLoadBaseOpen}
        onClose={() => !baseActionLoading && setConfirmLoadBaseOpen(false)}
        title="Загрузить основное расписание?"
      >
        <div className="stack">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Все текущие уроки, ДЗ, фото и файлы за {dayInfo.full.toLowerCase()} будут заменены шаблоном.
          </p>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn soft"
              style={{ flex: 1 }}
              disabled={baseActionLoading}
              onClick={() => setConfirmLoadBaseOpen(false)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn danger-soft"
              style={{ flex: 1 }}
              disabled={baseActionLoading}
              onClick={loadBaseIntoDay}
            >
              {baseActionLoading ? 'Загрузка...' : 'Заменить'}
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Announcement Editor Sheet */}
      <BottomSheet
        open={annEditorOpen}
        onClose={() => !annSaving && setAnnEditorOpen(false)}
        title={editingAnn ? 'Объявление' : 'Новое объявление'}
        leftExtra={
          editingAnn ? (
            <button
              type="button"
              className="sheet-circle-btn danger"
              disabled={annSaving}
              aria-label="Удалить объявление"
              onClick={() => handleDeleteAnn(editingAnn)}
            >
              <Trash2 size={16} />
            </button>
          ) : null
        }
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSaveAnn} disabled={annSaving || !annBody.trim()}>
            {annSaving ? '...' : 'Готово'}
          </button>
        }
      >
        <div className="stack">
          <div className="field">
            <label>Показывать на день</label>
            <select className="select" value={annDay} onChange={e => setAnnDay(Number(e.target.value))}>
              <option value={0}>Все дни</option>
              {DAYS.map(d => (
                <option key={d.id} value={d.id}>
                  {d.full}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Предмет / тема (необязательно)</label>
            <input
              className="input"
              value={annSubject}
              onChange={e => setAnnSubject(e.target.value)}
              placeholder="Например: Алгебра или Классный час"
            />
          </div>
          <div className="field">
            <label>Текст объявления</label>
            <textarea
              className="textarea"
              value={annBody}
              onChange={e => setAnnBody(e.target.value)}
              placeholder="Например: Не забудьте принести циркуль..."
            />
          </div>
          <div className="ios-group" style={{ marginBottom: 0 }}>
            <div className="ios-row" onClick={() => updateSilentMode(!silentMode)}>
              <div className="ios-row-text">
                <div className="ios-row-title">Бесшумно</div>
                <div className="ios-row-sub">Не отправлять push-уведомление (сохраняется)</div>
              </div>
              <IosSwitch checked={silentMode} onChange={updateSilentMode} label="Бесшумно" />
            </div>
          </div>
        </div>
      </BottomSheet>

      {/* Request Homework Sheet */}
      <BottomSheet
        open={Boolean(reqTargetLesson)}
        onClose={() => setReqTargetLesson(null)}
        title={reqTargetLesson ? `Запросить ДЗ · ${reqTargetLesson.subject}` : ''}
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={submitHwRequest} disabled={reqSending}>
            {reqSending ? '...' : 'Отправить'}
          </button>
        }
      >
        <div className="stack">
          <div className="field">
            <label>Комментарий для админов (необязательно)</label>
            <textarea
              className="textarea"
              value={reqComment}
              onChange={e => setReqComment(e.target.value)}
              placeholder="Например: сфоткайте пожалуйста задачу со стенда..."
            />
          </div>
        </div>
      </BottomSheet>

      {/* Requests Inbox Sheet (when opened via push notification) */}
      <BottomSheet
        open={Boolean(requestsSheetOpen)}
        onClose={onCloseRequestsSheet}
        title="Запросы ДЗ"
      >
        {requestsSheetEverOpened && (
          <Suspense
            fallback={
              <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}>
                <div className="spinner" />
              </div>
            }
          >
            <HwRequestsList
              hwRequests={hwRequests}
              members={members}
              currentUser={currentUser}
              isAdmin={isAdmin}
              onReloadAll={onReloadAll}
              onShowToast={onShowToast}
            />
          </Suspense>
        )}
      </BottomSheet>

      {Boolean(cropTarget) && (
        <Suspense fallback={null}>
          <ImageCropModal
            open={true}
            src={cropTarget?.src || ''}
            aspect={null}
            title="Обрезать фото"
            onCancel={() => setCropTarget(null)}
            onConfirm={handleConfirmHwCrop}
          />
        </Suspense>
      )}

      {contextMenu && (() => {
        const l = contextMenu.lesson;
        const win = isWindowLesson(l);
        const done = !win && completedIds.has(l.id);
        const hasHw = !win && Boolean(l.homework?.trim());
        const itemCount = (!win ? 2 : 0) + (hasHw ? 1 : 0) + (isAdmin ? 1 : 0);
        const popW = 232;
        const popH = 44 + itemCount * 42;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 375;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 700;
        const left = Math.max(12, Math.min(vw - popW - 12, contextMenu.x - popW / 2));
        const top = Math.max(16, Math.min(vh - popH - 20, contextMenu.y + 10));

        return createPortal(
          <div
            className="ios-context-backdrop"
            onClick={() => setContextMenu(null)}
            onContextMenu={e => {
              e.preventDefault();
              setContextMenu(null);
            }}
          >
            <div
              className="ios-context-popover"
              style={{ left, top, width: popW }}
              role="menu"
              onClick={e => e.stopPropagation()}
            >
              <div className="ios-context-header">
                {l.lesson_number}. {win ? 'Нет урока' : l.subject}
              </div>
              {!win && (
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item sched-context-item"
                  onClick={() => {
                    setContextMenu(null);
                    toggleDone(null, l);
                  }}
                >
                  {done ? <Circle size={16} /> : <CheckCircle2 size={16} />}
                  <span>{done ? 'Снять отметку' : 'Отметить выполненным'}</span>
                </button>
              )}
              {hasHw && (
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item sched-context-item"
                  onClick={() => {
                    setContextMenu(null);
                    copyLessonHomework(l);
                  }}
                >
                  <Copy size={16} />
                  <span>Скопировать ДЗ</span>
                </button>
              )}
              {!win && (
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item sched-context-item"
                  onClick={() => {
                    setContextMenu(null);
                    shareLessonTelegram(l);
                  }}
                >
                  <Share2 size={16} />
                  <span>Поделиться</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item sched-context-item"
                  onClick={() => {
                    setContextMenu(null);
                    openEditor(l);
                  }}
                >
                  <Edit3 size={16} />
                  <span>Изменить урок</span>
                </button>
              )}
            </div>
          </div>,
          document.body
        );
      })()}

      <Suspense fallback={null}>
        <AiAskSheet
          open={aiAskState.open}
          onClose={() => setAiAskState(prev => ({ ...prev, open: false }))}
          lesson={aiAskState.lesson}
          cachedSolution={
            aiAskState.lesson
              ? (aiState.lessonKey === buildLessonAiKey(aiAskState.lesson) && aiState.solution) ||
                getMemoryAiSolution(aiAskState.lesson)?.solution ||
                ''
              : ''
          }
          isOffline={isOffline}
          onShowToast={onShowToast}
          onOpenLightbox={onOpenLightbox}
        />
      </Suspense>
    </div>
  );
}
