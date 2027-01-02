import React, { useEffect, useState } from 'react';
import { BellRing, Info, Moon } from 'lucide-react';
import BottomSheet from './BottomSheet';
import { triggerHaptic } from '../lib/haptics';
import {
  DEFAULT_REMIND_TIME,
  EVENING_REMINDER_PRESETS,
  normalizeRemindTime
} from '../services/eveningReminder';
import {
  getPushStatus,
  isIosDevice,
  isStandalonePwa,
  subscribeDeviceToPush
} from '../services/push';

export default function EveningReminderPromptSheet({
  open,
  userId,
  initialTime = DEFAULT_REMIND_TIME,
  onSave,
  onPushStateChange,
  onShowToast,
  onClose
}) {
  const [selectedTime, setSelectedTime] = useState(() => normalizeRemindTime(initialTime));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setSelectedTime(normalizeRemindTime(initialTime));
    }
  }, [open, initialTime]);

  const finishWithSave = async enabled => {
    if (busy) return;
    setBusy(true);
    try {
      let pushNote = '';
      if (enabled && userId) {
        try {
          const st = await getPushStatus();
          if (st.supported && !st.subscribed) {
            if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
              pushNote = ' (разрешите уведомления в настройках браузера)';
            } else {
              const ok = await subscribeDeviceToPush(userId);
              if (!ok) {
                pushNote = ' (разрешите Push в настройках)';
              }
            }
            onPushStateChange?.(await getPushStatus());
          }
        } catch (e) {
          pushNote = ' (включите Push в настройках)';
        }
      }

      const res = await onSave?.({
        enabled: Boolean(enabled),
        remindTime: selectedTime,
        configured: true
      });

      triggerHaptic('light');
      if (enabled) {
        const tableWarn = res?.missingTable ? ' (применится после SQL-миграции)' : '';
        onShowToast?.(`Напоминания включены в ${selectedTime}${pushNote || tableWarn}`);
      } else {
        onShowToast?.('Можно включить позже в Настройках');
      }
      onClose?.();
    } catch (err) {
      onShowToast?.('Ошибка: ' + (err?.message || 'не удалось сохранить'));
    } finally {
      setBusy(false);
    }
  };

  const iosBrowserOnly = isIosDevice() && !isStandalonePwa();

  return (
    <BottomSheet
      open={open}
      onClose={() => {
        if (!busy) finishWithSave(false);
      }}
      title="Вечерние напоминания"
    >
      <div className="stack" style={{ gap: 14 }}>
        <div className="reminder-prompt-hero">
          <div className="reminder-prompt-icon" aria-hidden="true">
            <Moon size={22} />
          </div>
          <div>
            <div className="reminder-prompt-title">Напоминать о ДЗ на завтра?</div>
            <div className="reminder-prompt-sub">
              Пришлём push с вс по чт, только если на завтра осталось несделанное задание или контрольная.
            </div>
          </div>
        </div>

        <div className="stack" style={{ gap: 8 }}>
          <div className="reminder-section-label">Выберите удобное время</div>
          <div className="reminder-presets" role="group" aria-label="Время вечернего напоминания">
            {EVENING_REMINDER_PRESETS.map(preset => (
              <button
                key={preset}
                type="button"
                className={`reminder-preset-btn ${selectedTime === preset ? 'active' : ''}`}
                onClick={() => {
                  triggerHaptic('light');
                  setSelectedTime(preset);
                }}
              >
                {preset}
              </button>
            ))}
          </div>

          <label className="reminder-time-row">
            <span>Своё время</span>
            <input
              type="time"
              className="input reminder-time-input"
              value={selectedTime}
              onChange={e => {
                if (e.target.value) setSelectedTime(e.target.value);
              }}
            />
          </label>
        </div>

        {iosBrowserOnly && (
          <div className="reminder-hint">
            <Info size={15} />
            <span>
              На iPhone уведомления приходят, когда сайт добавлен на экран «Домой» из меню Safari «Поделиться».
            </span>
          </div>
        )}

        <div className="stack" style={{ gap: 8, paddingTop: 2 }}>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => finishWithSave(true)}
          >
            <BellRing size={16} />
            <span>{busy ? 'Сохранение...' : `Включить в ${selectedTime}`}</span>
          </button>
          <button
            type="button"
            className="btn soft"
            disabled={busy}
            onClick={() => finishWithSave(false)}
          >
            Не напоминать
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
