import React from 'react';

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
        if (!disabled) onChange?.(!checked);
      }}
    >
      <div className="ios-switch-thumb" />
    </button>
  );
}
