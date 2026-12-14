import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  FileText,
  GripVertical,
  ImagePlus,
  Megaphone,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import BottomSheet from '../components/BottomSheet';
import IosSwitch from '../components/IosSwitch';
import {
  compressImage,
  DAYS,
  DEFAULT_BASE_SCHEDULE,
  findTeacherForSubject,
  formatFileSize,
  getFileExtLabel,
  isWindowLesson,
  LESSON_FILES_BUCKET,
  MAX_LESSON_FILE_MB,
  SUBJECT_SUGGESTIONS,
  supabase
} from '../lib/supabase';
import { logAppActivity } from '../services/analytics';
import {
  triggerAnnouncementPush,
  triggerHwPushNotification,
  triggerLessonCancelPush,
  triggerLessonHwPush
} from '../services/push';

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
  lessons,
  announcements,
  completedIds,
  lessonTimes,
  hwRequests = [],
  requestsSheetOpen = false,
  onCloseRequestsSheet,
  onReloadAll,
  onOpenLightbox,
  onShowToast
}) {
  const isAdmin = currentProfile?.role === 'admin' || currentProfile?.role === 'super_admin';

  const [editMode, setEditMode] = useState(false);
  const [detailLesson, setDetailLesson] = useState(null);

  // Lesson Editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingLesson, setEditingLesson] = useState(null);
  const [edType, setEdType] = useState('lesson'); // 'lesson' | 'window'
  const [edNum, setEdNum] = useState(1);
  const [edSubject, setEdSubject] = useState('');
  const [edHw, setEdHw] = useState('');
  const [edCancelled, setEdCancelled] = useState(false);
  const [edSilent, setEdSilent] = useState(false);
  const [edPhotos, setEdPhotos] = useState([]); // saved URLs
  const [pendingPhotos, setPendingPhotos] = useState([]); // { file, preview }
  const [edAttachments, setEdAttachments] = useState([]);
  const [edSaving, setEdSaving] = useState(false);
  const [edFilesUploading, setEdFilesUploading] = useState(false);
  const [edMsg, setEdMsg] = useState('');

  // Announcements state
  const [annEditorOpen, setAnnEditorOpen] = useState(false);
  const [editingAnn, setEditingAnn] = useState(null);
  const [annDay, setAnnDay] = useState(0);
  const [annSubject, setAnnSubject] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annSaving, setAnnSaving] = useState(false);

  // Base schedule sheet
  const [baseSheetOpen, setBaseSheetOpen] = useState(false);
  const [baseRows, setBaseRows] = useState([]);
  const [baseFromDb, setBaseFromDb] = useState(false);
  const [baseLoading, setBaseLoading] = useState(false);

  // Clear homework confirmation sheet
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmDeleteLesson, setConfirmDeleteLesson] = useState(null);

  // Homework request sheet
  const [reqComment, setReqComment] = useState('');
  const [reqTargetLesson, setReqTargetLesson] = useState(null);
  const [reqSending, setReqSending] = useState(false);

  // Drag-and-drop reordering state
  const [dragOrderIds, setDragOrderIds] = useState(null);
  const [draggingId, setDraggingId] = useState(null);
  const dragSessionRef = useRef({ active: false, draggedId: null, latestIds: null });

  const dayInfo = DAYS.find(d => d.id === selectedDay) || DAYS[0];

  const baseDayLessons = useMemo(() => {
    return lessons
      .filter(l => Number(l.day_of_week) === Number(selectedDay))
      .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);
  }, [lessons, selectedDay]);

  const displayedLessons = useMemo(() => {
    if (!dragOrderIds) return baseDayLessons;
    const map = new Map(baseDayLessons.map(l => [l.id, l]));
    const ordered = dragOrderIds.map(id => map.get(id)).filter(Boolean);
    for (const l of baseDayLessons) {
      if (!ordered.some(o => o.id === l.id)) ordered.push(l);
    }
    return ordered;
  }, [baseDayLessons, dragOrderIds]);

  const visibleAnnouncements = useMemo(() => {
    return announcements.filter(a => Number(a.day_of_week) === 0 || Number(a.day_of_week) === Number(selectedDay));
  }, [announcements, selectedDay]);

  useEffect(() => {
    if (!isAdmin && editMode) setEditMode(false);
  }, [isAdmin, editMode]);

  // Drag-and-drop global listeners
  useEffect(() => {
    const onPointerMove = e => {
      if (!dragSessionRef.current.active) return;
      const cards = Array.from(document.querySelectorAll('.lesson-card[data-lesson-id]'));
      if (!cards.length) return;
      const draggedId = dragSessionRef.current.draggedId;
      const pointerY = e.clientY;

      let targetId = null;
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        const id = Number(card.dataset.lessonId);
        if (pointerY < midY) {
          targetId = id;
          break;
        }
      }

      setDragOrderIds(prev => {
        const list = prev ? [...prev] : baseDayLessons.map(l => l.id);
        const fromIdx = list.indexOf(draggedId);
        if (fromIdx < 0) return list;
        const next = [...list];
        next.splice(fromIdx, 1);
        if (targetId === null) {
          next.push(draggedId);
        } else {
          const toIdx = next.indexOf(targetId);
          next.splice(toIdx < 0 ? next.length : toIdx, 0, draggedId);
        }
        if (JSON.stringify(next) === JSON.stringify(list)) return prev;
        dragSessionRef.current.latestIds = next;
        return next;
      });
    };

    const onPointerUp = async () => {
      if (!dragSessionRef.current.active) return;
      const finalIds = dragSessionRef.current.latestIds;
      dragSessionRef.current = { active: false, draggedId: null, latestIds: null };
      setDraggingId(null);

      if (!finalIds || !finalIds.length) {
        setDragOrderIds(null);
        return;
      }

      const originalIds = baseDayLessons.map(l => l.id);
      if (JSON.stringify(finalIds) === JSON.stringify(originalIds)) {
        setDragOrderIds(null);
        return;
      }

      const updates = finalIds
        .map((id, idx) => {
          const lesson = baseDayLessons.find(l => l.id === id);
          const newNum = idx + 1;
          const newTime = lessonTimes[newNum] || lesson?.lesson_time || '';
          if (!lesson || (lesson.lesson_number === newNum && lesson.lesson_time === newTime)) return null;
          return { id, lesson_number: newNum, lesson_time: newTime };
        })
        .filter(Boolean);

      if (!updates.length) {
        setDragOrderIds(null);
        return;
      }

      const res = await Promise.all(
        updates.map(u =>
          supabase.from('lessons').update({ lesson_number: u.lesson_number, lesson_time: u.lesson_time }).eq('id', u.id)
        )
      );
      setDragOrderIds(null);
      const err = res.find(r => r.error)?.error;
      if (err) {
        onShowToast('Не удалось сохранить порядок: ' + err.message);
      } else {
        onShowToast('Порядок уроков обновлён');
      }
      await onReloadAll();
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [baseDayLessons, lessonTimes, onReloadAll, onShowToast]);

  const startDragLesson = (e, lessonId) => {
    e.preventDefault();
    e.stopPropagation();
    const initialIds = baseDayLessons.map(l => l.id);
    dragSessionRef.current = { active: true, draggedId: lessonId, latestIds: initialIds };
    setDragOrderIds(initialIds);
    setDraggingId(lessonId);
  };

  const toggleDone = async (e, lesson) => {
    e.stopPropagation();
    if (!currentUser?.id || isWindowLesson(lesson)) return;
    const wasDone = completedIds.has(lesson.id);
    if (wasDone) {
      await supabase.from('user_completions').delete().eq('user_id', currentUser.id).eq('lesson_id', lesson.id);
    } else {
      await supabase.from('user_completions').upsert({ user_id: currentUser.id, lesson_id: lesson.id, completed: true });
    }
    logAppActivity(currentUser.id, 'toggle_done', `${wasDone ? 'Снял' : 'Выполнил'}: ${lesson.subject || 'Урок'}`);
    await onReloadAll();
  };

  const openEditor = (lesson = null) => {
    pendingPhotos.forEach(p => p.preview && URL.revokeObjectURL(p.preview));
    setPendingPhotos([]);
    setEditingLesson(lesson);
    const win = lesson ? isWindowLesson(lesson) : false;
    setEdType(win ? 'window' : 'lesson');
    setEdNum(lesson ? lesson.lesson_number : baseDayLessons.length + 1);
    setEdSubject(lesson && !win ? lesson.subject || '' : '');
    setEdHw(lesson ? lesson.homework || '' : '');
    setEdCancelled(Boolean(lesson?.is_cancelled));
    setEdSilent(false);
    setEdPhotos(Array.isArray(lesson?.photo_urls) ? [...lesson.photo_urls] : []);
    setEdAttachments(Array.isArray(lesson?.attachments) ? [...lesson.attachments] : []);
    setEdMsg('');
    setDetailLesson(null);
    setEditorOpen(true);
  };

  const closeEditor = () => {
    pendingPhotos.forEach(p => p.preview && URL.revokeObjectURL(p.preview));
    setPendingPhotos([]);
    setEditorOpen(false);
  };

  const handlePickPhotos = fileList => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const next = files.map(file => ({ file, preview: URL.createObjectURL(file) }));
    setPendingPhotos(prev => [...prev, ...next]);
  };

  const handlePickFiles = async fileList => {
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
    } finally {
      setEdFilesUploading(false);
    }
  };

  const removeAttachment = async idx => {
    const item = edAttachments[idx];
    if (item?.type === 'file' && item?.path) {
      await supabase.storage.from(LESSON_FILES_BUCKET).remove([item.path]).catch(() => {});
    }
    setEdAttachments(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSaveLesson = async () => {
    if (edSaving) return;
    setEdMsg('');

    const numVal = Math.max(1, Math.min(12, Number(edNum) || 1));
    const lessonTime = lessonTimes[numVal] || '';
    const dayOfWeek = editingLesson ? editingLesson.day_of_week : selectedDay;

    let payload;
    if (edType === 'window') {
      payload = {
        day_of_week: dayOfWeek,
        lesson_number: numVal,
        subject: 'Нет урока',
        teacher: '',
        lesson_time: lessonTime,
        homework: '',
        is_cancelled: false,
        photo_urls: [],
        attachments: []
      };
    } else {
      const cleanSubj = edSubject.trim();
      if (!cleanSubj) {
        setEdMsg('Введите название предмета');
        return;
      }
      setEdSaving(true);
      try {
        const uploadedUrls = [...edPhotos];
        for (const item of pendingPhotos) {
          const compressed = await compressImage(item.file, 1280, 0.8);
          const path = `${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`;
          const { error: upErr } = await supabase.storage.from('diary-photos').upload(path, compressed, {
            contentType: 'image/jpeg'
          });
          if (upErr) throw upErr;
          const { data: pub } = supabase.storage.from('diary-photos').getPublicUrl(path);
          uploadedUrls.push(pub.publicUrl);
        }

        const teacher =
          findTeacherForSubject(cleanSubj, lessons) ||
          (editingLesson && editingLesson.subject === cleanSubj ? editingLesson.teacher : '') ||
          '';

        payload = {
          day_of_week: dayOfWeek,
          lesson_number: numVal,
          subject: cleanSubj,
          teacher,
          lesson_time: lessonTime,
          homework: edHw.trim(),
          is_cancelled: Boolean(edCancelled),
          photo_urls: uploadedUrls,
          attachments: edAttachments
        };
      } catch (err) {
        setEdMsg(err?.message || 'Не удалось загрузить фотографии');
        setEdSaving(false);
        return;
      }
    }

    setEdSaving(true);
    try {
      const prevHw = String(editingLesson?.homework || '').trim();
      const prevPhotos = editingLesson?.photo_urls || [];
      const prevAttach = Array.isArray(editingLesson?.attachments) ? editingLesson.attachments : [];
      const hadHwBefore = Boolean(prevHw || prevPhotos.length || prevAttach.length);

      const hwChanged =
        payload.homework !== prevHw ||
        JSON.stringify(payload.photo_urls) !== JSON.stringify(prevPhotos) ||
        JSON.stringify(payload.attachments) !== JSON.stringify(prevAttach);
      const hasNewContent = !isWindowLesson(payload) && Boolean(payload.homework || payload.photo_urls.length || payload.attachments.length);
      const cancelChanged = Boolean(editingLesson?.is_cancelled) !== Boolean(payload.is_cancelled);

      let savedId = editingLesson?.id || null;
      if (savedId) {
        const { error } = await supabase.from('lessons').update(payload).eq('id', savedId);
        if (error) throw error;
      } else {
        const { data: inserted, error } = await supabase.from('lessons').insert([payload]).select('id').single();
        if (error) throw error;
        savedId = inserted?.id || null;
      }

      logAppActivity(currentUser?.id, 'save_lesson', `${editingLesson ? 'Изменил' : 'Добавил'}: ${payload.subject || 'Урок'}`);
      closeEditor();
      await onReloadAll();

      if (isWindowLesson(payload)) {
        onShowToast('Окно сохранено');
      } else if (savedId) {
        if (hasNewContent && hwChanged) {
          if (edSilent) {
            onShowToast('ДЗ сохранено бесшумно');
          } else {
            onShowToast('Сохранено');
            triggerLessonHwPush(savedId, hadHwBefore);
          }
        } else {
          onShowToast('Сохранено');
        }
        if (cancelChanged && !edSilent) {
          triggerLessonCancelPush(savedId);
        }
      }
    } catch (err) {
      setEdMsg(err?.message || 'Ошибка сохранения');
    } finally {
      setEdSaving(false);
    }
  };

  const handleDeleteLesson = async lesson => {
    if (!lesson?.id) return;
    const { error } = await supabase.from('lessons').delete().eq('id', lesson.id);
    if (error) {
      onShowToast('Ошибка удаления: ' + error.message);
      return;
    }
    logAppActivity(currentUser?.id, 'delete_lesson', lesson.subject || `#${lesson.id}`);
    setConfirmDeleteLesson(null);
    closeEditor();
    onShowToast('Урок удалён');
    await onReloadAll();
  };

  const handleClearDayHomework = async () => {
    setConfirmClearOpen(false);
    const { error } = await supabase
      .from('lessons')
      .update({ homework: '', photo_urls: [], attachments: [] })
      .eq('day_of_week', selectedDay);
    if (error) {
      onShowToast('Ошибка очистки ДЗ: ' + error.message);
      return;
    }
    onShowToast(`ДЗ за ${dayInfo.full.toLowerCase()} очищено`);
    await onReloadAll();
  };

  const openBaseSchedule = async () => {
    setBaseSheetOpen(true);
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
    } finally {
      setBaseLoading(false);
    }
  };

  const saveCurrentDayAsBase = async () => {
    if (!baseDayLessons.length) {
      onShowToast('На этот день нет уроков');
      return;
    }
    const { error: delErr } = await supabase.from('base_lessons').delete().eq('day_of_week', selectedDay);
    if (delErr) {
      onShowToast('Ошибка: ' + delErr.message);
      return;
    }
    const rows = baseDayLessons.map(l => ({
      day_of_week: selectedDay,
      lesson_number: l.lesson_number,
      subject: l.subject,
      teacher: isWindowLesson(l) ? '' : l.teacher || findTeacherForSubject(l.subject, lessons) || '',
      lesson_time: lessonTimes[l.lesson_number] || l.lesson_time || ''
    }));
    const { error: insErr } = await supabase.from('base_lessons').insert(rows);
    if (insErr) {
      onShowToast('Ошибка: ' + insErr.message);
      return;
    }
    setBaseSheetOpen(false);
    onShowToast('Основное расписание сохранено');
  };

  const loadBaseIntoDay = async () => {
    const { error: delErr } = await supabase.from('lessons').delete().eq('day_of_week', selectedDay);
    if (delErr) {
      onShowToast('Ошибка: ' + delErr.message);
      return;
    }
    if (baseRows.length) {
      const payload = baseRows.map(r => ({
        day_of_week: selectedDay,
        lesson_number: r.lesson_number,
        subject: r.subject,
        teacher: r.teacher || '',
        lesson_time: lessonTimes[r.lesson_number] || r.lesson_time || '',
        homework: '',
        is_cancelled: false,
        photo_urls: [],
        attachments: []
      }));
      const { error: insErr } = await supabase.from('lessons').insert(payload);
      if (insErr) {
        onShowToast('Ошибка: ' + insErr.message);
        return;
      }
    }
    setBaseSheetOpen(false);
    onShowToast(`Основное расписание загружено (${dayInfo.short})`);
    await onReloadAll();
  };

  const openAnnEditor = (ann = null) => {
    setEditingAnn(ann);
    setAnnDay(ann ? Number(ann.day_of_week) : selectedDay);
    setAnnSubject(ann?.subject || '');
    setAnnBody(ann?.body || '');
    setAnnEditorOpen(true);
  };

  const handleSaveAnn = async () => {
    if (annSaving || !annBody.trim()) return;
    setAnnSaving(true);
    try {
      let annId = editingAnn?.id || null;
      const payload = {
        day_of_week: Number(annDay),
        subject: annSubject.trim(),
        body: annBody.trim()
      };
      if (annId) {
        const { error } = await supabase.from('announcements').update(payload).eq('id', annId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from('announcements')
          .insert([{ ...payload, user_id: currentUser.id }])
          .select('id')
          .single();
        if (error) throw error;
        annId = data?.id || null;
        if (annId) triggerAnnouncementPush(annId);
      }
      logAppActivity(currentUser?.id, 'save_announcement', payload.subject || payload.body.slice(0, 60));
      setAnnEditorOpen(false);
      onShowToast('Объявление сохранено');
      await onReloadAll();
    } catch (err) {
      onShowToast('Ошибка: ' + err.message);
    } finally {
      setAnnSaving(false);
    }
  };

  const handleDeleteAnn = async ann => {
    if (!ann?.id) return;
    const { error } = await supabase.from('announcements').delete().eq('id', ann.id);
    if (error) {
      onShowToast('Ошибка удаления: ' + error.message);
      return;
    }
    setAnnEditorOpen(false);
    onShowToast('Объявление удалено');
    await onReloadAll();
  };

  const shareLessonTelegram = lesson => {
    const lines = [`📚 ${lesson.subject || 'Урок'} (${dayInfo.full})`];
    if (lesson.is_cancelled) lines.push('⚠️ Урока не будет');
    if (lesson.homework) lines.push('', lesson.homework);
    const url = `https://t.me/share/url?url=${encodeURIComponent('https://oustergw.github.io/diary/')}&text=${encodeURIComponent(lines.join('\n'))}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const submitHwRequest = async () => {
    if (!reqTargetLesson || reqSending) return;
    setReqSending(true);
    try {
      const { data, error } = await supabase
        .from('homework_requests')
        .insert([
          {
            lesson_id: reqTargetLesson.id,
            user_id: currentUser.id,
            day_of_week: reqTargetLesson.day_of_week,
            lesson_number: reqTargetLesson.lesson_number,
            subject: reqTargetLesson.subject,
            comment: reqComment.trim(),
            status: 'pending'
          }
        ])
        .select('id')
        .single();
      if (error) throw error;
      if (data?.id) triggerHwPushNotification(data.id);
      logAppActivity(currentUser.id, 'hw_request', reqTargetLesson.subject);
      setReqTargetLesson(null);
      setReqComment('');
      onShowToast('Запрос отправлен админам');
      await onReloadAll();
    } catch (err) {
      onShowToast('Ошибка: ' + err.message);
    } finally {
      setReqSending(false);
    }
  };

  const updateRequestStatus = async (reqId, status) => {
    const { error } = await supabase
      .from('homework_requests')
      .update({ status, handled_by: currentUser.id })
      .eq('id', reqId);
    if (error) {
      onShowToast('Ошибка: ' + error.message);
      return;
    }
    triggerHwPushNotification(reqId);
    await onReloadAll();
  };

  const activeDayIdx = Math.max(0, DAYS.findIndex(d => d.id === selectedDay));
  const autoPreviewTeacher =
    findTeacherForSubject(edSubject, lessons) ||
    (editingLesson && editingLesson.subject === edSubject.trim() ? editingLesson.teacher : '');
  const autoPreviewTime = lessonTimes[Number(edNum)] || '';

  return (
    <div className="page-wrap">
      <div className="page-header">
        <div className="page-title-block">
          <div className="page-eyebrow">{dayInfo.full}</div>
          <h1 className="page-title">Расписание</h1>
        </div>
        <div className="header-actions">
          <button type="button" className="icon-pill-btn" onClick={onReloadAll} aria-label="Обновить">
            <RefreshCw size={16} />
          </button>
          {isAdmin && (
            <button
              type="button"
              className={`icon-pill-btn ${editMode ? 'active' : ''}`}
              onClick={() => setEditMode(v => !v)}
            >
              <Edit3 size={15} />
              <span>{editMode ? 'Готово' : 'Править'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Days Navigation */}
      <div className="days-bar" role="tablist" aria-label="Дни недели">
        <div className="days-bar-slider" style={{ transform: `translateX(${activeDayIdx * 100}%)` }} />
        {DAYS.map(d => (
          <button
            key={d.id}
            type="button"
            role="tab"
            aria-selected={d.id === selectedDay}
            className={`days-bar-btn ${d.id === selectedDay ? 'active' : ''}`}
            onClick={() => onSelectDay(d.id)}
          >
            {d.short}
          </button>
        ))}
      </div>

      {/* In-context Admin Edit Toolbar */}
      {isAdmin && editMode && (
        <div className="edit-toolbar">
          <button type="button" className="btn sm" onClick={() => openEditor(null)}>
            <Plus size={15} />
            <span>Урок</span>
          </button>
          <button type="button" className="btn sm soft" onClick={() => openAnnEditor(null)}>
            <Megaphone size={15} />
            <span>Объявление</span>
          </button>
          <button type="button" className="btn sm soft" onClick={openBaseSchedule}>
            <Sparkles size={15} />
            <span>Основное</span>
          </button>
          <button type="button" className="btn sm danger-soft" onClick={() => setConfirmClearOpen(true)}>
            <Trash2 size={15} />
            <span>Очистить ДЗ</span>
          </button>
        </div>
      )}

      {/* Announcements Banner */}
      {visibleAnnouncements.length > 0 && (
        <div className="ann-banner">
          {visibleAnnouncements.map(ann => (
            <div key={ann.id} className="ann-row">
              <div className="ann-content">
                <div className="ann-tag">
                  <Megaphone size={13} />
                  <span>{ann.subject ? `Объявление · ${ann.subject}` : 'Объявление'}</span>
                  {Number(ann.day_of_week) === 0 && <span className="badge blue">Все дни</span>}
                </div>
                <div className="ann-text">{renderLinkedText(ann.body)}</div>
              </div>
              {isAdmin && editMode && (
                <button type="button" className="sheet-circle-btn" onClick={() => openAnnEditor(ann)} aria-label="Редактировать объявление">
                  <Edit3 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Lessons List */}
      {displayedLessons.length === 0 ? (
        <div className="empty-state">
          На {dayInfo.full.toLowerCase()} уроки пока не добавлены.
          {isAdmin && !editMode && ' Нажмите «Править», чтобы заполнить день.'}
        </div>
      ) : (
        <div className="lesson-list">
          {displayedLessons.map(l => {
            const win = isWindowLesson(l);
            const done = !win && completedIds.has(l.id);
            const photos = Array.isArray(l.photo_urls) ? l.photo_urls : [];
            const attach = Array.isArray(l.attachments) ? l.attachments : [];
            const timeLabel = lessonTimes[l.lesson_number] || l.lesson_time || '';

            return (
              <div
                key={l.id}
                data-lesson-id={l.id}
                className={[
                  'lesson-card',
                  win ? 'is-window' : '',
                  l.is_cancelled ? 'is-cancelled' : '',
                  done ? 'is-done' : '',
                  draggingId === l.id ? 'is-dragging' : ''
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => {
                  if (editMode && isAdmin) {
                    openEditor(l);
                  } else if (!win) {
                    logAppActivity(currentUser?.id, 'view_lesson', l.subject || 'Урок');
                    setDetailLesson(l);
                  }
                }}
              >
                {!win && !editMode && (
                  <button
                    type="button"
                    className={`check-circle ${done ? 'checked' : ''}`}
                    onClick={e => toggleDone(e, l)}
                    aria-label={done ? 'Снять отметку' : 'Отметить выполненным'}
                  >
                    {done && <Check size={14} strokeWidth={3} />}
                  </button>
                )}

                <div className="lesson-num">{l.lesson_number}</div>

                <div className="lesson-main">
                  <div className="lesson-top-row">
                    <span className="lesson-subject">{win ? 'Нет урока' : l.subject}</span>
                    {l.is_cancelled && <span className="badge red">Отменён</span>}
                  </div>

                  {!win && (timeLabel || l.teacher) && (
                    <div className="lesson-meta">
                      {timeLabel && <span>{timeLabel}</span>}
                      {l.teacher && <span>{l.teacher}</span>}
                    </div>
                  )}

                  {!win && l.homework && <div className="lesson-hw">{renderLinkedText(l.homework)}</div>}

                  {!win && photos.length > 0 && (
                    <div className="lesson-media-strip">
                      {photos.map((url, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className="lesson-thumb-btn"
                          onClick={e => {
                            e.stopPropagation();
                            onOpenLightbox(photos, idx);
                          }}
                          aria-label={`Фото ${idx + 1}`}
                        >
                          <img src={url} alt="" loading="lazy" />
                        </button>
                      ))}
                    </div>
                  )}

                  {!win && attach.length > 0 && (
                    <div className="lesson-files-row">
                      {attach.map((att, idx) => (
                        <a
                          key={idx}
                          href={att.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="file-chip"
                          onClick={e => e.stopPropagation()}
                        >
                          <Paperclip size={13} />
                          <span>{att.name}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>

                {editMode && isAdmin && (
                  <div
                    className="drag-handle"
                    onPointerDown={e => startDragLesson(e, l.id)}
                    onClick={e => e.stopPropagation()}
                    aria-label="Перетащить урок"
                  >
                    <GripVertical size={18} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Lesson Detail Sheet */}
      <BottomSheet
        open={Boolean(detailLesson)}
        onClose={() => setDetailLesson(null)}
        title={detailLesson ? `${detailLesson.lesson_number}. ${detailLesson.subject}` : ''}
        rightExtra={
          isAdmin && detailLesson ? (
            <button type="button" className="sheet-save-btn" onClick={() => openEditor(detailLesson)}>
              Изменить
            </button>
          ) : null
        }
      >
        {detailLesson && (
          <div className="stack">
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="badge gray">
                {dayInfo.full} · {lessonTimes[detailLesson.lesson_number] || detailLesson.lesson_time || '—'}
              </span>
              {detailLesson.teacher && <span className="badge gray">{detailLesson.teacher}</span>}
              {detailLesson.is_cancelled && <span className="badge red">Урока не будет</span>}
            </div>

            {detailLesson.homework ? (
              <div
                style={{
                  padding: 14,
                  borderRadius: 16,
                  background: 'var(--bg)',
                  fontSize: 15,
                  lineHeight: 1.48,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word'
                }}
              >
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

            {Array.isArray(detailLesson.attachments) && detailLesson.attachments.length > 0 && (
              <div className="attach-list">
                {detailLesson.attachments.map((att, idx) => (
                  <a
                    key={idx}
                    href={att.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="attach-row"
                    style={{ textDecoration: 'none', color: 'var(--text)' }}
                  >
                    <div className="row" style={{ minWidth: 0 }}>
                      <FileText size={18} color="var(--accent)" />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {att.name}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                          {att.ext || 'FILE'} {att.size ? `· ${formatFileSize(att.size)}` : ''}
                        </div>
                      </div>
                    </div>
                  </a>
                ))}
              </div>
            )}

            <div className="row" style={{ gap: 10, marginTop: 4 }}>
              <button type="button" className="btn tg-btn sm" style={{ flex: 1 }} onClick={() => shareLessonTelegram(detailLesson)}>
                <Send size={15} />
                <span>Поделиться в Telegram</span>
              </button>
              {!detailLesson.homework && (
                <button
                  type="button"
                  className="btn accent-soft sm"
                  onClick={() => {
                    setReqTargetLesson(detailLesson);
                    setDetailLesson(null);
                  }}
                >
                  Запросить ДЗ
                </button>
              )}
            </div>
          </div>
        )}
      </BottomSheet>

      {/* Lesson Editor Sheet */}
      <BottomSheet
        open={editorOpen}
        onClose={closeEditor}
        title={editingLesson ? (edType === 'window' ? 'Окно' : 'Урок и ДЗ') : 'Новый урок'}
        leftExtra={
          editingLesson ? (
            <button
              type="button"
              className="sheet-circle-btn danger"
              onClick={() => setConfirmDeleteLesson(editingLesson)}
              aria-label="Удалить урок"
            >
              <Trash2 size={16} />
            </button>
          ) : null
        }
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSaveLesson} disabled={edSaving || edFilesUploading}>
            {edSaving ? '...' : 'Сохранить'}
          </button>
        }
      >
        <div className="stack">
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
            <div className="field" style={{ width: 92 }}>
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
              <div className="field" style={{ flex: 1 }}>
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

          <div style={{ fontSize: 12.5, color: 'var(--muted)', paddingLeft: 4 }}>
            {dayInfo.full}
            {autoPreviewTime ? ` · ${autoPreviewTime}` : ''}
            {edType === 'lesson' && autoPreviewTeacher ? ` · ${autoPreviewTeacher}` : ''}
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
                <div className="ios-row" onClick={() => setEdCancelled(v => !v)}>
                  <span className="ios-row-title">Урока не будет (отменён)</span>
                  <IosSwitch checked={edCancelled} onChange={setEdCancelled} label="Урока не будет" />
                </div>
                <div className="ios-row" onClick={() => setEdSilent(v => !v)}>
                  <div className="ios-row-text">
                    <div className="ios-row-title">Бесшумно</div>
                    <div className="ios-row-sub">Не отправлять push-уведомление</div>
                  </div>
                  <IosSwitch checked={edSilent} onChange={setEdSilent} label="Бесшумно" />
                </div>
              </div>

              <div className="field">
                <label>Фотографии к ДЗ</label>
                <div className="photo-grid">
                  {edPhotos.map((url, idx) => (
                    <div key={`saved-${idx}`} className="photo-item">
                      <img src={url} alt="" onClick={() => onOpenLightbox(edPhotos, idx)} />
                      <button
                        type="button"
                        className="photo-del-btn"
                        onClick={() => setEdPhotos(prev => prev.filter((_, i) => i !== idx))}
                        aria-label="Удалить фото"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  ))}
                  {pendingPhotos.map((item, idx) => (
                    <div key={`pending-${idx}`} className="photo-item">
                      <img src={item.preview} alt="" onClick={() => onOpenLightbox([item.preview], 0)} />
                      <button
                        type="button"
                        className="photo-del-btn"
                        onClick={() => {
                          URL.revokeObjectURL(item.preview);
                          setPendingPhotos(prev => prev.filter((_, i) => i !== idx));
                        }}
                        aria-label="Убрать фото"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  ))}
                </div>
                <label className="upload-zone">
                  <ImagePlus size={16} />
                  <span>Добавить фотографии</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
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
                      <button type="button" className="sheet-circle-btn danger" onClick={() => removeAttachment(idx)}>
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
        onClose={() => setConfirmDeleteLesson(null)}
        title="Удаление урока"
      >
        <div className="stack">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Удалить «{confirmDeleteLesson?.subject}» из расписания?
          </p>
          <div className="row">
            <button type="button" className="btn soft" style={{ flex: 1 }} onClick={() => setConfirmDeleteLesson(null)}>
              Отмена
            </button>
            <button
              type="button"
              className="btn danger-soft"
              style={{ flex: 1 }}
              onClick={() => handleDeleteLesson(confirmDeleteLesson)}
            >
              Удалить
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Clear Day Homework Confirm Sheet */}
      <BottomSheet open={confirmClearOpen} onClose={() => setConfirmClearOpen(false)} title="Очистка дня">
        <div className="stack">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Удалить всё ДЗ, фотографии и прикреплённые файлы за {dayInfo.full.toLowerCase()}? Сами уроки в расписании сохранятся.
          </p>
          <div className="row">
            <button type="button" className="btn soft" style={{ flex: 1 }} onClick={() => setConfirmClearOpen(false)}>
              Отмена
            </button>
            <button type="button" className="btn danger-soft" style={{ flex: 1 }} onClick={handleClearDayHomework}>
              Удалить всё ДЗ
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Base Schedule Sheet */}
      <BottomSheet
        open={baseSheetOpen}
        onClose={() => setBaseSheetOpen(false)}
        title={`Основное · ${dayInfo.short}`}
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={loadBaseIntoDay} disabled={baseLoading || !baseRows.length}>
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
          <button type="button" className="btn accent-soft" onClick={saveCurrentDayAsBase}>
            Сохранить текущие уроки как основное
          </button>
        </div>
      </BottomSheet>

      {/* Announcement Editor Sheet */}
      <BottomSheet
        open={annEditorOpen}
        onClose={() => setAnnEditorOpen(false)}
        title={editingAnn ? 'Объявление' : 'Новое объявление'}
        leftExtra={
          editingAnn ? (
            <button type="button" className="sheet-circle-btn danger" onClick={() => handleDeleteAnn(editingAnn)}>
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
        <div className="stack">
          {hwRequests.length === 0 ? (
            <div className="empty-state">Запросов пока нет</div>
          ) : (
            hwRequests.map(req => {
              const reqDay = DAYS.find(d => d.id === Number(req.day_of_week))?.short || '';
              return (
                <div key={req.id} className="ios-group" style={{ marginBottom: 0, padding: 14 }}>
                  <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                    <strong>
                      {req.subject} · {reqDay}
                    </strong>
                    <span className={`badge ${req.status === 'done' ? 'green' : req.status === 'in_progress' ? 'blue' : 'orange'}`}>
                      {req.status === 'done' ? 'Добавлено' : req.status === 'in_progress' ? 'В работе' : 'Ожидает'}
                    </span>
                  </div>
                  {req.comment && <div style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{req.comment}</div>}
                  {isAdmin && req.status !== 'done' && (
                    <div className="row" style={{ marginTop: 10 }}>
                      {req.status === 'pending' && (
                        <button type="button" className="btn sm soft" onClick={() => updateRequestStatus(req.id, 'in_progress')}>
                          Взять в работу
                        </button>
                      )}
                      <button type="button" className="btn sm" onClick={() => updateRequestStatus(req.id, 'done')}>
                        Отметить выполненным
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </BottomSheet>
    </div>
  );
}
