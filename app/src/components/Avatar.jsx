import React from 'react';
import { pickAvatarColor, safeFullName } from '../lib/supabase';

export default function Avatar({ profile, size = 42, onClick }) {
  const name = safeFullName(profile);
  const bg = pickAvatarColor(profile?.id, profile?.avatar_color);
  const letter = (name[0] || 'У').toUpperCase();

  return (
    <div
      className="avatar"
      onClick={onClick}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(13, Math.round(size * 0.42)),
        background: profile?.avatar_url ? 'var(--subtle)' : bg,
        cursor: onClick && profile?.avatar_url ? 'zoom-in' : undefined
      }}
    >
      {profile?.avatar_url ? <img src={profile.avatar_url} alt={name} loading="lazy" /> : letter}
    </div>
  );
}
