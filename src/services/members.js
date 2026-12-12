import { AVATAR_COLORS } from '../config.js';
import { getState, setState } from '../state/store.js';
import { compressImage, getDb } from './supabase.js';
import { triggerRoleChangedPush } from './push.js';

function getLocalAvatarColor(userId) {
  if (!userId) return '';
  try {
    return localStorage.getItem(`diary_avatar_color_${userId}`) || '';
  } catch (e) {
    return '';
  }
}

function setLocalAvatarColor(userId, color) {
  if (!userId || !color) return;
  try {
    localStorage.setItem(`diary_avatar_color_${userId}`, color);
  } catch (e) {}
}

export function getMemberName(userId) {
  const member = getState().members.find(m => m.id === userId);
  return member?.full_name || 'Ученик';
}

export function getAvatarColor(profile) {
  if (profile?.avatar_color) return profile.avatar_color;
  const local = getLocalAvatarColor(profile?.id);
  if (local) return local;
  const seed = String(profile?.id || profile?.full_name || '0');
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export async function loadMembers() {
  try {
    const db = await getDb();
    const { data, error } = await db
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: true });
    if (!error && Array.isArray(data)) {
      const me = getState().user;
      const myProfile = me ? data.find(p => p.id === me.id) : null;
      setState({
        members: data,
        ...(myProfile ? { profile: myProfile } : {})
      });
    }
  } catch (e) {}
}

export async function updateMyProfile({ full_name, avatar_color, avatarFile = null, removeAvatar = false }) {
  const { user, profile } = getState();
  if (!user || !profile) throw new Error('Нет активного профиля');

  const db = await getDb();
  let nextAvatarUrl = removeAvatar ? null : profile.avatar_url;

  if (avatarFile) {
    const compressed = await compressImage(avatarFile, 512, 0.85);
    const path = `${user.id}/${Date.now()}.jpg`;
    const { error: upErr } = await db.storage
      .from('avatars')
      .upload(path, compressed, { contentType: 'image/jpeg', upsert: true });
    if (upErr) throw upErr;
    const { data: pub } = db.storage.from('avatars').getPublicUrl(path);
    nextAvatarUrl = pub?.publicUrl || nextAvatarUrl;
  }

  const cleanName = String(full_name || '').trim();
  if (!cleanName) throw new Error('Введите имя');

  const nextColor = avatar_color || profile.avatar_color || getLocalAvatarColor(user.id) || null;
  if (nextColor) setLocalAvatarColor(user.id, nextColor);

  const patch = {
    full_name: cleanName,
    avatar_url: nextAvatarUrl,
    ...(nextColor ? { avatar_color: nextColor } : {})
  };

  let { data, error } = await db
    .from('profiles')
    .update(patch)
    .eq('id', user.id)
    .select('*')
    .single();

  if (error && String(error.message || '').toLowerCase().includes('avatar_color')) {
    const fallbackRes = await db
      .from('profiles')
      .update({ full_name: cleanName, avatar_url: nextAvatarUrl })
      .eq('id', user.id)
      .select('*')
      .single();
    data = fallbackRes.data;
    error = fallbackRes.error;
  }

  if (error) throw error;

  const updated = { ...(data || profile), full_name: cleanName, avatar_url: nextAvatarUrl, avatar_color: nextColor };
  setState({ profile: updated });
  await loadMembers();
  return updated;
}

export async function updateMemberRole(targetUserId, newRole) {
  const db = await getDb();
  const { error } = await db
    .from('profiles')
    .update({ role: newRole })
    .eq('id', targetUserId);
  if (error) throw error;

  triggerRoleChangedPush(targetUserId, newRole);
  await loadMembers();
}
