-- Удаление колонки teacher (имена учителей) из таблиц расписания
ALTER TABLE public.lessons DROP COLUMN IF EXISTS teacher;
ALTER TABLE public.base_lessons DROP COLUMN IF EXISTS teacher;
