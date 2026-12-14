import React from 'react';
import { createPortal } from 'react-dom';

export default function Toast({ message }) {
  return createPortal(
    <div className={`toast ${message ? 'open' : ''}`} role="status" aria-live="polite">
      {message}
    </div>,
    document.body
  );
}
