import React from 'react';
import { triggerHaptic } from '../lib/haptics';

export default function IosSwitch({ checked, onChange, disabled = false, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      disabled={disabled}
      className={`ios-switch ${checked ? 'on' : ''}`}
      onClick={e => {
        e.stopPropagation();
        if (!disabled) {
          triggerHaptic('light');
          onChange?.(!checked);
        }
      }}
    >
      <div className="ios-switch-thumb" />
    </button>
  );
}
