import { getDb, withTimeout } from './supabase.js';
import { setState, clearDiaryCache } from '../state/store.js';

export function translateAuthError(raw) {
  const msg = String(raw || '').toLowerCase();
  if (msg.includes('invalid login credentials')) return 'Неверный email или пароль';
  if (msg.includes('email not confirmed')) return 'Почта ещё не подтверждена';
  if (msg.includes('user already registered')) return 'Аккаунт с этим email уже существует';
  if (msg.includes('at least 6 characters')) return 'Пароль должен содержать минимум 6 символов';
  if (msg.includes('invalid email')) return 'Введите корректный email';
  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Слишком много попыток. Подождите минуту и попробуйте снова';
  }
  return String(raw || 'Ошибка авторизации');
}

export function getAuthRedirectUrl() {
  try {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch (e) {
    return undefined;
  }
}

export async function loadOrCreateProfile(user) {
  if (!user) return null;
  const db = await getDb();
  const { data, error } = await db
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (error) throw error;
  if (data) return data;

  const fallbackName =
    user.user_metadata?.full_name ||
    (user.email ? user.email.split('@')[0] : 'Ученик');

  const { data: created, error: insErr } = await db
    .from('profiles')
    .insert([{ id: user.id, full_name: fallbackName, role: 'user' }])
    .select('*')
    .single();

  if (insErr) throw insErr;
  return created;
}

export async function signInWithPassword(email, password) {
  const db = await getDb();
  const { data, error } = await withTimeout(
    db.auth.signInWithPassword({ email: email.trim(), password }),
    15000,
    'Таймаут входа. Проверьте подключение'
  );
  if (error) throw error;
  return data;
}

export async function signUpWithPassword(email, password, fullName) {
  const db = await getDb();
  const redirectTo = getAuthRedirectUrl();
  const { data, error } = await withTimeout(
    db.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { full_name: fullName.trim() },
        ...(redirectTo ? { emailRedirectTo: redirectTo } : {})
      }
    }),
    15000,
    'Таймаут регистрации'
  );
  if (error) throw error;
  return data;
}

export async function verifySignupCode(email, token) {
  const db = await getDb();
  const { data, error } = await withTimeout(
    db.auth.verifyOtp({
      email: email.trim(),
      token: token.trim(),
      type: 'signup'
    }),
    15000
  );
  if (error) throw error;
  return data;
}

export async function resendConfirmation(email) {
  const db = await getDb();
  const redirectTo = getAuthRedirectUrl();
  const { error } = await withTimeout(
    db.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: redirectTo ? { emailRedirectTo: redirectTo } : undefined
    }),
    15000
  );
  if (error) throw error;
}

export async function sendPasswordReset(email) {
  const db = await getDb();
  const redirectTo = getAuthRedirectUrl();
  const { error } = await withTimeout(
    db.auth.resetPasswordForEmail(
      email.trim(),
      redirectTo ? { redirectTo } : undefined
    ),
    15000
  );
  if (error) throw error;
}

export async function updatePassword(newPassword) {
  const db = await getDb();
  const { error } = await withTimeout(
    db.auth.updateUser({ password: newPassword }),
    15000
  );
  if (error) throw error;
}

export async function signOutAccount(beforeSignOut) {
  try {
    if (typeof beforeSignOut === 'function') {
      await beforeSignOut();
    }
  } catch (e) {}

  clearDiaryCache();
  try {
    const db = await getDb();
    await db.auth.signOut();
  } catch (e) {}

  setState({
    user: null,
    profile: null,
    studentPreview: false,
    lessons: [],
    completions: new Set(),
    announcements: [],
    requests: [],
    members: [],
    pushEnabled: false
  });
}
