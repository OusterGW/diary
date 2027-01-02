import React, { useMemo, useState } from 'react';
import {
  Check,
  Database,
  Edit3,
  EyeOff,
  GraduationCap,
  MapPin,
  MessageSquarePlus,
  Plus,
  Search,
  Star,
  Trash2,
  X
} from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import IosSwitch from '../components/IosSwitch';
import PageHeader from '../components/PageHeader';
import { triggerHaptic } from '../lib/haptics';
import {
  AVATAR_COLORS,
  pickAvatarColor,
  safeFullName,
  SUBJECT_SUGGESTIONS,
  supabase
} from '../lib/supabase';
import { logAppActivity } from '../services/analytics';
import '../styles/teachers.css';

const REVIEW_TAGS = [
  'Хорошо объясняет',
  'Справедливые оценки',
  'С юмором',
  'Помогает разобраться',
  'Интересные уроки',
  'Строгий',
  'Много ДЗ',
  'Требовательный'
];

const RATING_LABELS = {
  1: 'Очень тяжело',
  2: 'Сложно',
  3: 'Нормально',
  4: 'Хорошо',
  5: 'Отлично!'
};

const SCHOOL_16_TEACHERS = [
  { full_name: 'Авдеева Татьяна Дмитриевна', subject: 'Биология, Химия, Музыка', bio: 'Высшая категория · стаж 37 лет' },
  { full_name: 'Азарова Марина Николаевна', subject: 'Литература, Математика, Логопед', bio: 'Высшая категория' },
  { full_name: 'Белокопытова Марина Робертовна', subject: 'Физическая культура', bio: 'Высшая категория · стаж 34 года' },
  { full_name: 'Бурнашова Наталья Геннадьевна', subject: 'История, Обществознание', bio: '' },
  { full_name: 'Ведерникова Юлия Николаевна', subject: 'История, Обществознание', bio: '1 категория · стаж 9 лет' },
  { full_name: 'Ветрова Елена Владимировна', subject: 'Биология, География', bio: 'Высшая категория · стаж 30 лет' },
  { full_name: 'Гаврилова Лариса Викторовна', subject: 'Иностранный язык', bio: '' },
  { full_name: 'Гапич Александра Владимировна', subject: 'Начальные классы, Естествознание', bio: 'Стаж 1 год' },
  { full_name: 'Григорьева Надежда Владимировна', subject: 'Информатика, Математика', bio: 'Высшая категория · стаж 32 года' },
  { full_name: 'Ежова Татьяна Михайловна', subject: 'Мир природы', bio: 'Высшая категория' },
  { full_name: 'Захарова Ирина Борисовна', subject: 'Физическая культура', bio: 'Высшая категория · стаж 31 год' },
  { full_name: 'Иванова Анастасия Николаевна', subject: 'Основы социальной жизни', bio: 'Стаж 18 лет' },
  { full_name: 'Илютченко Нина Афанасьевна', subject: 'Начальные классы', bio: '1 категория · стаж 41 год' },
  { full_name: 'Колодинская Ольга Юрьевна', subject: 'Русский язык, Литература', bio: '1 категория · стаж 5 лет' },
  { full_name: 'Корниенко Анастасия Владимировна', subject: 'Математика', bio: 'Занимательная математика' },
  { full_name: 'Кузнецова Антонина Леонидовна', subject: 'Начальные классы', bio: 'Соответствие должности · стаж 52 года' },
  { full_name: 'Кушнир Диана Ивановна', subject: 'Начальные классы', bio: 'Высшая категория · стаж 8 лет' },
  { full_name: 'Махорина Людмила Сергеевна', subject: 'Алгебра, Математика', bio: '1 категория · стаж 16 лет' },
  { full_name: 'Милова Валентина Владимировна', subject: 'Иностранный язык', bio: '1 категория · стаж 2 года' },
  { full_name: 'Некратова Елена Федоровна', subject: 'Алгебра, Физика', bio: 'Высшая категория · стаж 39 лет' },
  { full_name: 'Николаева Ирина Леонидовна', subject: 'Начальные классы', bio: 'Высшая категория · стаж 10 лет' },
  { full_name: 'Реутова Елена Витальевна', subject: 'Технология, Труд', bio: '1 категория · стаж 25 лет' },
  { full_name: 'Рязанова Любовь Анатольевна', subject: 'Начальные классы', bio: 'Высшая категория · стаж 42 года' },
  { full_name: 'Семенова Эльвира Андреевна', subject: 'Математика', bio: '' },
  { full_name: 'Сташкевич Надежда Алексеевна', subject: 'Изобразительное искусство', bio: 'Высшая категория · стаж 20 лет' },
  { full_name: 'Тихонькова Татьяна Никифоровна', subject: 'Русский язык, Литература', bio: 'Соответствие должности · стаж 35 лет' },
  { full_name: 'Тришина Светлана Васильевна', subject: 'Математика', bio: 'Высшая категория · стаж 39 лет' },
  { full_name: 'Тун-куй-сю Нелли Владимировна', subject: 'Начальные классы', bio: 'Орлята России · высшая категория · стаж 18 лет' },
  { full_name: 'Урыкина Анна Владимировна', subject: 'Начальные классы', bio: 'Стаж 26 лет' },
  { full_name: 'Шорникова Анна Николаевна', subject: 'Экономика', bio: 'Стаж 2 года' }
];

const PATRONYMIC_RE = /(?:овна|евна|ична|инична|ович|евич)$/i;

function splitTeacherName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 3) {
    return { given: parts.slice(1).join(' '), surname: parts[0] };
  }
  if (parts.length === 2) {
    if (PATRONYMIC_RE.test(parts[1])) {
      return { given: parts.join(' '), surname: '' };
    }
    return { given: parts[1], surname: parts[0] };
  }
  return { given: parts[0] || '', surname: '' };
}

function formatTeacherNameText(fullName) {
  const { given, surname } = splitTeacherName(fullName);
  return surname ? `${given} ${surname}` : given;
}

function TeacherName({ fullName }) {
  const { given, surname } = splitTeacherName(fullName);
  if (!surname) return <>{given}</>;
  return (
    <>
      <span className="teacher-name-given">{given}</span>{' '}
      <span className="teacher-name-surname">{surname}</span>
    </>
  );
}

function getTeacherInitials(name) {
  const { given, surname } = splitTeacherName(name);
  const gParts = given.split(/\s+/).filter(Boolean);
  if (gParts.length >= 2) {
    return `${gParts[0][0] || ''}${gParts[1][0] || ''}`.toUpperCase();
  }
  if (gParts.length === 1 && surname) {
    return `${gParts[0][0] || ''}${surname[0] || ''}`.toUpperCase();
  }
  if (gParts.length === 1) return gParts[0].slice(0, 2).toUpperCase();
  return 'У';
}

function pluralReviews(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 19) return `${n} отзывов`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n} отзыв`;
  if (mod10 >= 2 && mod10 <= 4) return `${n} отзыва`;
  return `${n} отзывов`;
}

function formatReviewDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function StarRow({ rating, size = 14 }) {
  const filled = Math.round(Number(rating) || 0);
  return (
    <span className="teacher-stars-inline" aria-label={`Оценка ${rating} из 5`}>
      {[1, 2, 3, 4, 5].map(v => (
        <Star
          key={v}
          size={size}
          fill={v <= filled ? 'currentColor' : 'none'}
          style={{ color: v <= filled ? 'var(--orange)' : 'var(--muted)', opacity: v <= filled ? 1 : 0.4 }}
        />
      ))}
    </span>
  );
}

export default function TeachersPage({
  currentUser,
  currentProfile,
  members = [],
  teachers = [],
  teacherReviews = [],
  teachersLoaded = false,
  teachersMissingTable = false,
  onReloadTeachers,
  onShowToast,
  isOffline = false,
  isSyncing = false
}) {
  const isAdmin = currentProfile?.role === 'admin' || currentProfile?.role === 'super_admin';

  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('rating'); // 'rating' | 'reviews' | 'name'
  const [detailTeacherId, setDetailTeacherId] = useState(null);

  // Review editor state
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewTeacherId, setReviewTeacherId] = useState(null);
  const [revRating, setRevRating] = useState(5);
  const [revTags, setRevTags] = useState([]);
  const [revComment, setRevComment] = useState('');
  const [revAnon, setRevAnon] = useState(false);
  const [revSaving, setRevSaving] = useState(false);

  // Teacher editor state (admins)
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState(null);
  const [edName, setEdName] = useState('');
  const [edSubject, setEdSubject] = useState('');
  const [edRoom, setEdRoom] = useState('');
  const [edBio, setEdBio] = useState('');
  const [edColor, setEdColor] = useState('');
  const [edSaving, setEdSaving] = useState(false);

  // Confirm delete sheet
  const [confirmDelete, setConfirmDelete] = useState(null); // { type: 'teacher'|'review', item }
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [importingSchool, setImportingSchool] = useState(false);

  const missingSchoolTeachers = useMemo(() => {
    const existing = new Set(teachers.map(t => String(t.full_name || '').trim().toLowerCase()));
    return SCHOOL_16_TEACHERS.filter(t => !existing.has(t.full_name.trim().toLowerCase()));
  }, [teachers]);

  const membersMap = useMemo(() => new Map(members.map(m => [m.id, m])), [members]);

  const enrichedTeachers = useMemo(() => {
    const reviewsByTeacher = new Map();
    for (const r of teacherReviews) {
      if (!reviewsByTeacher.has(r.teacher_id)) reviewsByTeacher.set(r.teacher_id, []);
      reviewsByTeacher.get(r.teacher_id).push(r);
    }

    return teachers.map(t => {
      const list = [...(reviewsByTeacher.get(t.id) || [])].sort(
        (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
      );
      const count = list.length;
      const sum = list.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
      const avgRating = count > 0 ? Math.round((sum / count) * 10) / 10 : 0;

      const ratingCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      const tagMap = new Map();
      for (const r of list) {
        const star = Math.min(5, Math.max(1, Math.round(Number(r.rating) || 5)));
        ratingCounts[star] = (ratingCounts[star] || 0) + 1;
        if (Array.isArray(r.tags)) {
          for (const tag of r.tags) {
            if (!tag) continue;
            tagMap.set(tag, (tagMap.get(tag) || 0) + 1);
          }
        }
      }

      const topTags = Array.from(tagMap.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([tag, n]) => ({ tag, count: n }));

      const myReview = currentUser?.id ? list.find(r => r.user_id === currentUser.id) || null : null;
      const latestQuote = list.find(r => String(r.comment || '').trim())?.comment?.trim() || '';

      return {
        ...t,
        reviews: list,
        reviewCount: count,
        avgRating,
        ratingCounts,
        topTags,
        myReview,
        latestQuote
      };
    });
  }, [teachers, teacherReviews, currentUser?.id]);

  const filteredTeachers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? enrichedTeachers.filter(t => {
          const hay = `${t.full_name || ''} ${formatTeacherNameText(t.full_name)} ${t.subject || ''} ${t.room || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : [...enrichedTeachers];

    list.sort((a, b) => {
      if (sortBy === 'rating') {
        if (b.avgRating !== a.avgRating) return b.avgRating - a.avgRating;
        if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
      } else if (sortBy === 'reviews') {
        if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
        if (b.avgRating !== a.avgRating) return b.avgRating - a.avgRating;
      }
      return formatTeacherNameText(a.full_name).localeCompare(formatTeacherNameText(b.full_name), 'ru');
    });

    return list;
  }, [enrichedTeachers, query, sortBy]);

  const detailTeacher = useMemo(
    () => enrichedTeachers.find(t => t.id === detailTeacherId) || null,
    [enrichedTeachers, detailTeacherId]
  );

  const reviewTargetTeacher = useMemo(
    () => enrichedTeachers.find(t => t.id === reviewTeacherId) || null,
    [enrichedTeachers, reviewTeacherId]
  );

  const openTeacherEditor = (teacher = null) => {
    if (!isAdmin) return;
    setEditingTeacher(teacher);
    setEdName(teacher?.full_name || '');
    setEdSubject(teacher?.subject || '');
    setEdRoom(teacher?.room || '');
    setEdBio(teacher?.bio || '');
    setEdColor(teacher?.avatar_color || AVATAR_COLORS[0]);
    setEditorOpen(true);
  };

  const handleSaveTeacher = async () => {
    if (!isAdmin || edSaving) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }
    const fullName = edName.trim();
    const subject = edSubject.trim();
    if (!fullName || !subject) {
      onShowToast?.('Укажите ФИО и предмет преподавателя');
      return;
    }

    setEdSaving(true);
    try {
      const payload = {
        full_name: fullName,
        subject,
        room: edRoom.trim(),
        bio: edBio.trim(),
        avatar_color: edColor || AVATAR_COLORS[0]
      };

      if (editingTeacher?.id) {
        const { error } = await supabase.from('teachers').update(payload).eq('id', editingTeacher.id);
        if (error) throw error;
        onShowToast?.('Преподаватель обновлён');
      } else {
        const { error } = await supabase.from('teachers').insert({
          ...payload,
          created_by: currentUser?.id || null
        });
        if (error) throw error;
        onShowToast?.('Преподаватель добавлен');
      }
      triggerHaptic('light');
      setEditorOpen(false);
      await onReloadTeachers?.();
    } catch (err) {
      onShowToast?.('Ошибка: ' + (err?.message || 'не удалось сохранить'));
    } finally {
      setEdSaving(false);
    }
  };

  const openReviewSheet = teacher => {
    if (!teacher) return;
    const existing = teacher.myReview;
    setReviewTeacherId(teacher.id);
    setRevRating(existing ? Number(existing.rating) || 5 : 5);
    setRevTags(Array.isArray(existing?.tags) ? [...existing.tags] : []);
    setRevComment(existing?.comment || '');
    setRevAnon(Boolean(existing?.is_anonymous));
    setReviewOpen(true);
  };

  const toggleReviewTag = tag => {
    triggerHaptic('light');
    setRevTags(prev => {
      if (prev.includes(tag)) return prev.filter(t => t !== tag);
      if (prev.length >= 4) {
        onShowToast?.('Можно выбрать не более 4 тегов');
        return prev;
      }
      return [...prev, tag];
    });
  };

  const handleSaveReview = async () => {
    if (!reviewTargetTeacher || !currentUser?.id || revSaving) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }

    setRevSaving(true);
    try {
      const payload = {
        teacher_id: reviewTargetTeacher.id,
        user_id: currentUser.id,
        rating: Math.min(5, Math.max(1, Number(revRating) || 5)),
        comment: revComment.trim(),
        tags: revTags,
        is_anonymous: Boolean(revAnon),
        updated_at: new Date().toISOString()
      };

      const { error } = await supabase
        .from('teacher_reviews')
        .upsert(payload, { onConflict: 'teacher_id,user_id' });
      if (error) throw error;

      logAppActivity(
        currentUser.id,
        'teacher_review',
        `${reviewTargetTeacher.full_name} · ${payload.rating}/5`
      );
      triggerHaptic('light');
      onShowToast?.(reviewTargetTeacher.myReview ? 'Отзыв обновлён' : 'Отзыв опубликован');
      setReviewOpen(false);
      await onReloadTeachers?.();
    } catch (err) {
      onShowToast?.('Ошибка: ' + (err?.message || 'не удалось сохранить отзыв'));
    } finally {
      setRevSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete || deletingBusy) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }
    setDeletingBusy(true);
    try {
      if (confirmDelete.type === 'teacher') {
        const { error } = await supabase.from('teachers').delete().eq('id', confirmDelete.item.id);
        if (error) throw error;
        if (detailTeacherId === confirmDelete.item.id) setDetailTeacherId(null);
        setEditorOpen(false);
        onShowToast?.('Преподаватель удалён');
      } else if (confirmDelete.type === 'review') {
        const { error } = await supabase.from('teacher_reviews').delete().eq('id', confirmDelete.item.id);
        if (error) throw error;
        setReviewOpen(false);
        onShowToast?.('Отзыв удалён');
      }
      triggerHaptic('light');
      setConfirmDelete(null);
      await onReloadTeachers?.();
    } catch (err) {
      onShowToast?.('Ошибка: ' + (err?.message || 'не удалось удалить'));
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleImportSchoolTeachers = async () => {
    if (!isAdmin || importingSchool || missingSchoolTeachers.length === 0) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }
    setImportingSchool(true);
    try {
      const rows = missingSchoolTeachers.map((t, idx) => ({
        full_name: t.full_name,
        subject: t.subject,
        room: '',
        bio: t.bio || '',
        avatar_color: AVATAR_COLORS[idx % AVATAR_COLORS.length],
        created_by: currentUser?.id || null
      }));
      const { error } = await supabase.from('teachers').insert(rows);
      if (error) throw error;
      triggerHaptic('light');
      setEditorOpen(false);
      onShowToast?.(`Добавлено учителей: ${rows.length}`);
      await onReloadTeachers?.();
    } catch (err) {
      onShowToast?.('Ошибка: ' + (err?.message || 'не удалось загрузить состав'));
    } finally {
      setImportingSchool(false);
    }
  };

  const totalReviewsCount = teacherReviews.length;

  return (
    <div className="page-wrap teachers-page">
      <PageHeader
        eyebrow={`${teachers.length} преп. · ${pluralReviews(totalReviewsCount)}`}
        title="Учителя"
        actions={
          isAdmin ? (
            <button
              type="button"
              className="icon-pill-btn"
              onClick={() => {
                triggerHaptic('light');
                openTeacherEditor(null);
              }}
            >
              <Plus size={15} />
              <span>Добавить</span>
            </button>
          ) : null
        }
        isOffline={isOffline}
        isSyncing={isSyncing}
        onRetrySync={onReloadTeachers}
      />

      {teachersMissingTable ? (
        <div className="teachers-empty fade-in-soft">
          <div className="teachers-empty-icon">
            <Database size={24} />
          </div>
          <div className="teachers-empty-title">Раздел почти готов</div>
          <div className="teachers-empty-sub">
            Выполните миграцию <code>sql/teachers_reviews.sql</code> в Supabase SQL Editor, чтобы включить карточки и отзывы о преподавателях.
          </div>
        </div>
      ) : (
        <>
          <div className="teachers-controls">
            <div className="teachers-search">
              <Search size={17} className="teachers-search-icon" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Поиск по ФИО, предмету или кабинету"
                aria-label="Поиск преподавателей"
              />
              {query && (
                <button
                  type="button"
                  className="teachers-search-clear"
                  onClick={() => setQuery('')}
                  aria-label="Очистить поиск"
                >
                  <X size={13} strokeWidth={2.4} />
                </button>
              )}
            </div>

            {teachers.length > 0 && (
              <div className="teachers-sort-bar" role="tablist" aria-label="Сортировка преподавателей">
                {[
                  { id: 'rating', label: 'По рейтингу' },
                  { id: 'reviews', label: 'По отзывам' },
                  { id: 'name', label: 'По алфавиту' }
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={sortBy === opt.id}
                    className={`teachers-sort-chip ${sortBy === opt.id ? 'active' : ''}`}
                    onClick={() => {
                      triggerHaptic('light');
                      setSortBy(opt.id);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {!teachersLoaded && teachers.length === 0 ? (
            <div className="stack">
              <div className="skeleton-block" style={{ height: 108, borderRadius: 22 }} />
              <div className="skeleton-block" style={{ height: 108, borderRadius: 22 }} />
              <div className="skeleton-block" style={{ height: 108, borderRadius: 22 }} />
            </div>
          ) : filteredTeachers.length === 0 ? (
            <div className="teachers-empty fade-in-soft">
              <div className="teachers-empty-icon">
                <GraduationCap size={24} />
              </div>
              <div className="teachers-empty-title">
                {teachers.length === 0 ? 'Преподаватели ещё не добавлены' : 'Ничего не найдено'}
              </div>
              <div className="teachers-empty-sub">
                {teachers.length === 0
                  ? isAdmin
                    ? 'Нажмите «Добавить» сверху, чтобы создать карточки учителей для отзывов класса.'
                    : 'Администраторы скоро добавят преподавателей вашего класса.'
                  : 'Попробуйте изменить поисковый запрос.'}
              </div>
              {query ? (
                <button type="button" className="btn sm soft" onClick={() => setQuery('')}>
                  Сбросить поиск
                </button>
              ) : isAdmin ? (
                <div className="stack" style={{ gap: 8, width: '100%', maxWidth: 290 }}>
                  {missingSchoolTeachers.length > 0 && (
                    <button
                      type="button"
                      className="btn sm"
                      disabled={importingSchool}
                      onClick={handleImportSchoolTeachers}
                    >
                      <GraduationCap size={15} />
                      <span>
                        {importingSchool
                          ? 'Загрузка...'
                          : `Загрузить учителей СОШ №16 (${missingSchoolTeachers.length})`}
                      </span>
                    </button>
                  )}
                  <button type="button" className="btn sm soft" onClick={() => openTeacherEditor(null)}>
                    <Plus size={15} />
                    <span>Добавить вручную</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="teachers-list fade-in-soft">
              {filteredTeachers.map(t => {
                const bg = pickAvatarColor(t.id, t.avatar_color);
                return (
                  <button
                    key={t.id}
                    type="button"
                    className="teacher-card"
                    onClick={() => {
                      triggerHaptic('light');
                      setDetailTeacherId(t.id);
                    }}
                  >
                    <div className="teacher-card-top">
                      <div className="teacher-avatar" style={{ background: bg }} aria-hidden="true">
                        {getTeacherInitials(t.full_name)}
                      </div>
                      <div className="teacher-card-main">
                        <div className="teacher-card-name"><TeacherName fullName={t.full_name} /></div>
                        <div className="teacher-card-meta">
                          <span className="badge blue">{t.subject}</span>
                          {t.room && (
                            <span className="teacher-room-pill">
                              <MapPin size={11} />
                              <span>каб. {t.room}</span>
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="teacher-rating-col">
                        {t.reviewCount > 0 ? (
                          <span className="teacher-rating-pill">
                            <Star size={13} fill="currentColor" />
                            <span>{t.avgRating.toFixed(1)}</span>
                          </span>
                        ) : (
                          <span className="teacher-rating-pill is-empty">Нет оценок</span>
                        )}
                        <span className="teacher-review-count">
                          {t.reviewCount > 0 ? pluralReviews(t.reviewCount) : 'Оценить'}
                        </span>
                      </div>
                    </div>

                    {(t.topTags.length > 0 || t.myReview) && (
                      <div className="teacher-tags-row">
                        {t.myReview && <span className="teacher-tag-pill is-mine">Ваш отзыв: {t.myReview.rating}★</span>}
                        {t.topTags.slice(0, 3).map(item => (
                          <span key={item.tag} className="teacher-tag-pill">
                            {item.tag}
                          </span>
                        ))}
                      </div>
                    )}

                    {t.latestQuote && <div className="teacher-last-quote">«{t.latestQuote}»</div>}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Teacher Detail Sheet */}
      <BottomSheet
        open={Boolean(detailTeacher)}
        onClose={() => setDetailTeacherId(null)}
        expandable
        title={detailTeacher ? formatTeacherNameText(detailTeacher.full_name) : 'Преподаватель'}
        rightExtra={
          detailTeacher && isAdmin ? (
            <button type="button" className="sheet-save-btn" onClick={() => openTeacherEditor(detailTeacher)}>
              Изменить
            </button>
          ) : null
        }
      >
        {detailTeacher && (
          <div className="stack">
            <div className="teacher-detail-hero">
              <div className="teacher-detail-head">
                <div
                  className="teacher-avatar is-lg"
                  style={{ background: pickAvatarColor(detailTeacher.id, detailTeacher.avatar_color) }}
                >
                  {getTeacherInitials(detailTeacher.full_name)}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--text)', lineHeight: 1.25 }}>
                    <TeacherName fullName={detailTeacher.full_name} />
                  </div>
                  <div className="teacher-card-meta" style={{ marginTop: 6 }}>
                    <span className="badge blue">{detailTeacher.subject}</span>
                    {detailTeacher.room && (
                      <span className="teacher-room-pill">
                        <MapPin size={11} />
                        <span>каб. {detailTeacher.room}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {detailTeacher.bio && <div className="teacher-detail-bio">{detailTeacher.bio}</div>}

              {detailTeacher.reviewCount > 0 ? (
                <div className="teacher-score-row">
                  <div className="teacher-score-big">
                    <div className="teacher-score-num">{detailTeacher.avgRating.toFixed(1)}</div>
                    <StarRow rating={detailTeacher.avgRating} size={13} />
                    <div className="teacher-review-count" style={{ marginTop: 4 }}>
                      {pluralReviews(detailTeacher.reviewCount)}
                    </div>
                  </div>
                  <div className="teacher-bars">
                    {[5, 4, 3, 2, 1].map(star => {
                      const cnt = detailTeacher.ratingCounts[star] || 0;
                      const pct = detailTeacher.reviewCount > 0 ? Math.round((cnt / detailTeacher.reviewCount) * 100) : 0;
                      return (
                        <div key={star} className="teacher-bar-line">
                          <span style={{ width: 10 }}>{star}</span>
                          <div className="teacher-bar-track">
                            <div className="teacher-bar-fill" style={{ width: `${pct}%` }} />
                          </div>
                          <span style={{ width: 18, textAlign: 'right' }}>{cnt}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 13.5, color: 'var(--muted)' }}>
                  Пока нет отзывов — будьте первым, кто поделится впечатлением.
                </div>
              )}

              {detailTeacher.topTags.length > 0 && (
                <div className="teacher-tags-row">
                  {detailTeacher.topTags.map(item => (
                    <span key={item.tag} className="teacher-tag-pill">
                      {item.tag} · {item.count}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <button type="button" className="btn" onClick={() => openReviewSheet(detailTeacher)}>
              {detailTeacher.myReview ? <Edit3 size={16} /> : <MessageSquarePlus size={16} />}
              <span>{detailTeacher.myReview ? 'Изменить мой отзыв' : 'Оставить отзыв'}</span>
            </button>

            <div className="ios-section-label" style={{ paddingBottom: 0 }}>
              Отзывы ({detailTeacher.reviewCount})
            </div>

            {detailTeacher.reviews.length === 0 ? (
              <div className="empty-state" style={{ padding: 20 }}>
                Отзывов пока нет
              </div>
            ) : (
              <div className="teacher-reviews-list">
                {detailTeacher.reviews.map(r => {
                  const isMine = Boolean(currentUser?.id && r.user_id === currentUser.id);
                  const canDelete = isMine || isAdmin;
                  const authorProfile = !r.is_anonymous ? membersMap.get(r.user_id) || null : null;
                  const authorLabel = r.is_anonymous
                    ? isMine
                      ? 'Анонимно (ваш отзыв)'
                      : 'Анонимно'
                    : safeFullName(authorProfile || { id: r.user_id, full_name: 'Ученик' });

                  return (
                    <div key={r.id} className={`teacher-review-card ${isMine ? 'is-mine' : ''}`}>
                      <div className="teacher-review-head">
                        <div className="teacher-review-author">
                          {r.is_anonymous ? (
                            <div className="teacher-anon-avatar" aria-hidden="true">
                              <EyeOff size={15} />
                            </div>
                          ) : (
                            <Avatar profile={authorProfile || { id: r.user_id, full_name: authorLabel }} size={32} />
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="teacher-review-name">{authorLabel}</div>
                            <div className="teacher-review-date">{formatReviewDate(r.updated_at || r.created_at)}</div>
                          </div>
                        </div>

                        <div className="teacher-review-actions">
                          <StarRow rating={r.rating} size={13} />
                          {canDelete && (
                            <button
                              type="button"
                              className="teacher-review-del"
                              onClick={() => setConfirmDelete({ type: 'review', item: r })}
                              aria-label="Удалить отзыв"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      {Array.isArray(r.tags) && r.tags.length > 0 && (
                        <div className="teacher-tags-row">
                          {r.tags.map(tag => (
                            <span key={tag} className="teacher-tag-pill">
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}

                      {r.comment && <div className="teacher-review-comment">{r.comment}</div>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </BottomSheet>

      {/* Write / Edit Review Sheet */}
      <BottomSheet
        open={reviewOpen}
        onClose={() => {
          if (!revSaving) setReviewOpen(false);
        }}
        title={reviewTargetTeacher?.myReview ? 'Мой отзыв' : 'Новый отзыв'}
        rightExtra={
          <button
            type="button"
            className="sheet-save-btn"
            disabled={revSaving}
            onClick={handleSaveReview}
          >
            {revSaving ? '...' : 'Сохранить'}
          </button>
        }
      >
        <div className="stack">
          {reviewTargetTeacher && (
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--muted)' }}>
              {formatTeacherNameText(reviewTargetTeacher.full_name)} · {reviewTargetTeacher.subject}
            </div>
          )}

          <div className="teacher-star-picker-wrap">
            <div className="teacher-star-picker" role="radiogroup" aria-label="Оценка преподавателю">
              {[1, 2, 3, 4, 5].map(v => {
                const active = v <= revRating;
                return (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={revRating === v}
                    aria-label={`${v} из 5`}
                    className={`teacher-star-btn ${active ? 'is-on' : ''}`}
                    onClick={() => {
                      triggerHaptic('light');
                      setRevRating(v);
                    }}
                  >
                    <Star size={30} fill={active ? 'currentColor' : 'none'} strokeWidth={1.9} />
                  </button>
                );
              })}
            </div>
            <div className="teacher-star-caption">
              {revRating} из 5 · {RATING_LABELS[revRating] || ''}
            </div>
          </div>

          <div className="field">
            <label>Особенности (до 4)</label>
            <div className="teacher-tag-grid">
              {REVIEW_TAGS.map(tag => {
                const active = revTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    className={`teacher-tag-btn ${active ? 'active' : ''}`}
                    onClick={() => toggleReviewTag(tag)}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field">
            <label htmlFor="teacher-review-comment">Комментарий</label>
            <textarea
              id="teacher-review-comment"
              className="textarea"
              rows={3}
              maxLength={800}
              style={{ fontSize: 16 }}
              placeholder="Как проходят уроки, на что обратить внимание..."
              value={revComment}
              onChange={e => setRevComment(e.target.value)}
            />
          </div>

          <div className="teacher-anon-row">
            <div>
              <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--text)' }}>Опубликовать анонимно</div>
              <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Имя и аватар не будут показаны</div>
            </div>
            <IosSwitch checked={revAnon} onChange={next => setRevAnon(Boolean(next))} label="Анонимный отзыв" />
          </div>

          {reviewTargetTeacher?.myReview && (
            <button
              type="button"
              className="btn danger-soft"
              disabled={revSaving}
              onClick={() => setConfirmDelete({ type: 'review', item: reviewTargetTeacher.myReview })}
            >
              <Trash2 size={16} />
              <span>Удалить отзыв</span>
            </button>
          )}
        </div>
      </BottomSheet>

      {/* Admin Add / Edit Teacher Sheet */}
      <BottomSheet
        open={editorOpen}
        onClose={() => {
          if (!edSaving) setEditorOpen(false);
        }}
        title={editingTeacher ? 'Редактировать учителя' : 'Новый преподаватель'}
        rightExtra={
          <button
            type="button"
            className="sheet-save-btn"
            disabled={edSaving}
            onClick={handleSaveTeacher}
          >
            {edSaving ? '...' : 'Сохранить'}
          </button>
        }
      >
        <div className="stack">
          <div className="field">
            <label htmlFor="teacher-ed-name">ФИО преподавателя</label>
            <input
              id="teacher-ed-name"
              className="input"
              style={{ fontSize: 16 }}
              maxLength={120}
              placeholder="Например: Иванова Мария Петровна"
              value={edName}
              onChange={e => setEdName(e.target.value)}
            />
          </div>

          <div className="row">
            <div className="field" style={{ flex: 2 }}>
              <label htmlFor="teacher-ed-subject">Предмет</label>
              <input
                id="teacher-ed-subject"
                className="input"
                style={{ fontSize: 16 }}
                maxLength={80}
                list="teacher-subject-suggestions"
                placeholder="Например: Физика"
                value={edSubject}
                onChange={e => setEdSubject(e.target.value)}
              />
              <datalist id="teacher-subject-suggestions">
                {SUBJECT_SUGGESTIONS.map(s => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="teacher-ed-room">Кабинет</label>
              <input
                id="teacher-ed-room"
                className="input"
                style={{ fontSize: 16 }}
                maxLength={24}
                placeholder="305"
                value={edRoom}
                onChange={e => setEdRoom(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="teacher-ed-bio">Заметка (необязательно)</label>
            <textarea
              id="teacher-ed-bio"
              className="textarea"
              rows={2}
              maxLength={400}
              style={{ fontSize: 16 }}
              placeholder="Дополнительная информация для класса..."
              value={edBio}
              onChange={e => setEdBio(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Цвет карточки</label>
            <div className="teacher-color-grid">
              {AVATAR_COLORS.map(color => {
                const selected = (edColor || AVATAR_COLORS[0]) === color;
                return (
                  <button
                    key={color}
                    type="button"
                    className={`teacher-color-swatch ${selected ? 'is-selected' : ''}`}
                    style={{ background: color }}
                    onClick={() => {
                      triggerHaptic('light');
                      setEdColor(color);
                    }}
                    aria-label={`Цвет ${color}`}
                  >
                    {selected && <Check size={16} strokeWidth={2.6} />}
                  </button>
                );
              })}
            </div>
          </div>

          {!editingTeacher && missingSchoolTeachers.length > 0 && (
            <button
              type="button"
              className="btn soft"
              disabled={edSaving || importingSchool}
              onClick={handleImportSchoolTeachers}
            >
              <GraduationCap size={16} />
              <span>
                {importingSchool
                  ? 'Загрузка...'
                  : `Загрузить состав СОШ №16 (+${missingSchoolTeachers.length})`}
              </span>
            </button>
          )}

          {editingTeacher && (
            <button
              type="button"
              className="btn danger-soft"
              disabled={edSaving}
              onClick={() => setConfirmDelete({ type: 'teacher', item: editingTeacher })}
            >
              <Trash2 size={16} />
              <span>Удалить преподавателя</span>
            </button>
          )}
        </div>
      </BottomSheet>

      {/* Confirm Delete Sheet */}
      <BottomSheet
        open={Boolean(confirmDelete)}
        onClose={() => {
          if (!deletingBusy) setConfirmDelete(null);
        }}
        title={confirmDelete?.type === 'teacher' ? 'Удалить преподавателя?' : 'Удалить отзыв?'}
      >
        <div className="stack">
          <div style={{ fontSize: 14.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            {confirmDelete?.type === 'teacher'
              ? `Карточка «${formatTeacherNameText(confirmDelete?.item?.full_name)}» и все её отзывы будут удалены.`
              : 'Этот отзыв будет удалён без возможности восстановления.'}
          </div>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn soft"
              style={{ flex: 1 }}
              disabled={deletingBusy}
              onClick={() => setConfirmDelete(null)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn danger"
              style={{ flex: 1 }}
              disabled={deletingBusy}
              onClick={handleConfirmDelete}
            >
              {deletingBusy ? 'Удаление...' : 'Удалить'}
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
