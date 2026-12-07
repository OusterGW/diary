-- Акцентный цвет аватарки (когда не загружено фото)
alter table public.profiles
  add column if not exists avatar_color text;
