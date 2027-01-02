import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, BellRing, CalendarDays, CheckCircle2, Moon, Palette, Sparkles } from 'lucide-react';
import { acquireSheetLock, releaseSheetLock } from './BottomSheet';
import { triggerHaptic } from '../lib/haptics';
import {
  DEFAULT_REMIND_TIME,
  EVENING_REMINDER_PRESETS,
  normalizeRemindTime
} from '../services/eveningReminder';
import { isIosDevice, isStandalonePwa, subscribeDeviceToPush } from '../services/push';

export default function OnboardingOverlay({
  open,
  userId,
  eveningReminder = null,
  onSaveEveningReminder = null,
  onClose,
  onShowToast
}) {
  const [step, setStep] = useState(0);
  const [pushBusy, setPushBusy] = useState(false);
  const [remindTime, setRemindTime] = useState(() =>
    normalizeRemindTime(eveningReminder?.remindTime || DEFAULT_REMIND_TIME)
  );
  const lockTokenRef = useRef(Symbol('onboarding'));

  useEffect(() => {
    const token = lockTokenRef.current;
    if (open) {
      acquireSheetLock(token);
      setRemindTime(normalizeRemindTime(eveningReminder?.remindTime || DEFAULT_REMIND_TIME));
    } else {
      releaseSheetLock(token);
    }
    return () => releaseSheetLock(token);
  }, [open]);

  if (!open) return null;

  const finish = () => {
    try {
      localStorage.setItem('diary_onboarding_done', '2');
    } catch (e) {}
    setStep(0);
    onClose?.();
  };

  const canPromptPushDirectly = Boolean(userId) && (!isIosDevice() || isStandalonePwa());

  const handleEnablePush = async () => {
    if (!userId || pushBusy) return;
    setPushBusy(true);
    try {
      const ok = await subscribeDeviceToPush(userId);
      onShowToast?.(ok ? 'Push-уведомления включены' : 'Не удалось включить уведомления');
    } catch (err) {
      onShowToast?.('Ошибка: ' + (err?.message || 'не удалось подключить'));
    } finally {
      setPushBusy(false);
    }
  };

  const handleCompleteReminder = async enabled => {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      let note = '';
      if (enabled && canPromptPushDirectly && typeof Notification !== 'undefined') {
        if (Notification.permission === 'default') {
          try {
            const ok = await subscribeDeviceToPush(userId);
            if (!ok) note = ' (разрешите уведомления в настройках)';
          } catch (err) {
            note = ' (не удалось подключить Push)';
          }
        } else if (Notification.permission === 'denied') {
          note = ' (разрешите уведомления в настройках браузера)';
        }
      }

      if (onSaveEveningReminder) {
        await onSaveEveningReminder({
          enabled: Boolean(enabled),
          remindTime,
          configured: true
        });
      }

      triggerHaptic('light');
      if (enabled) {
        onShowToast?.(`Напоминания включены в ${remindTime}${note}`);
      }
    } catch (err) {
      onShowToast?.('Ошибка: ' + (err?.message || 'не удалось сохранить'));
    } finally {
      setPushBusy(false);
    }
    finish();
  };

  return createPortal(
    <div
      className="sheet-backdrop open"
      style={{ alignItems: 'center', padding: '20px 16px' }}
      onClick={e => {
        if (e.target === e.currentTarget && !pushBusy) {
          if (step === 2 && !eveningReminder?.configured) {
            handleCompleteReminder(false);
          } else {
            finish();
          }
        }
      }}
    >
      <div
        className="auth-card"
        style={{
          maxWidth: 420,
          animation: 'popMenu 0.28s var(--ease-spring)'
        }}
        role="dialog"
        aria-modal="true"
      >
        <img src="./icon.png" alt="Diary" className="onboarding-logo" />

        {step === 0 && (
          <div className="stack" style={{ gap: 14 }}>
            <div style={{ textAlign: 'center' }}>
              <h2 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }}>
                Добро пожаловать в Diary
              </h2>
              <div style={{ fontSize: 14, color: 'var(--muted)' }}>
                Обновлённый минималистичный дневник вашего класса
              </div>
            </div>

            <div className="ios-group" style={{ marginBottom: 0 }}>
              <div className="ios-row">
                <div className="ios-row-left">
                  <div className="ios-row-icon" style={{ background: '#007aff' }}>
                    <CalendarDays size={16} />
                  </div>
                  <div className="ios-row-text">
                    <div className="ios-row-title">Удобное расписание</div>
                    <div className="ios-row-sub">Свайпайте дни недели, следите за временем до звонка</div>
                  </div>
                </div>
              </div>

              <div className="ios-row">
                <div className="ios-row-left">
                  <div className="ios-row-icon" style={{ background: '#34c759' }}>
                    <CheckCircle2 size={16} />
                  </div>
                  <div className="ios-row-text">
                    <div className="ios-row-title">Домашние задания</div>
                    <div className="ios-row-sub">Фото, файлы и отметка выполнения в одно касание</div>
                  </div>
                </div>
              </div>

              <div className="ios-row">
                <div className="ios-row-left">
                  <div className="ios-row-icon" style={{ background: '#af52de' }}>
                    <Sparkles size={16} />
                  </div>
                  <div className="ios-row-text">
                    <div className="ios-row-title">ИИ для решения заданий</div>
                    <div className="ios-row-sub">Пошаговый разбор ДЗ, решение задач по фото и ответы на вопросы по учёбе</div>
                  </div>
                </div>
              </div>

              <div className="ios-row">
                <div className="ios-row-left">
                  <div className="ios-row-icon" style={{ background: '#5856d6' }}>
                    <Palette size={16} />
                  </div>
                  <div className="ios-row-text">
                    <div className="ios-row-title">Свой стиль и темы</div>
                    <div className="ios-row-sub">Светлая, тёмная и Material темы оформления</div>
                  </div>
                </div>
              </div>
            </div>

            <button type="button" className="btn" onClick={() => setStep(1)}>
              Далее
            </button>
          </div>
        )}

        {step === 1 && (
          <div className="stack" style={{ gap: 14 }}>
            <div style={{ textAlign: 'center' }}>
              <h2 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }}>
                Уведомления о ДЗ
              </h2>
              <div style={{ fontSize: 14, color: 'var(--muted)' }}>
                Получайте мгновенные уведомления о новом ДЗ, отменах уроков и объявлениях
              </div>
            </div>

            <div className="ios-group" style={{ marginBottom: 0, padding: 14 }}>
              <div className="row" style={{ gap: 12 }}>
                <div className="ios-row-icon" style={{ background: '#ff3b30', width: 38, height: 38, borderRadius: 11 }}>
                  <Bell size={19} />
                </div>
                <div style={{ flex: 1, fontSize: 13.5, color: 'var(--text-secondary)' }}>
                  {isIosDevice() && !isStandalonePwa()
                    ? 'На iPhone откройте меню «Поделиться» и выберите «На экран «Домой»», чтобы включить Push.'
                    : 'Разрешите уведомления сейчас или настройте позже в разделе «Настройки».'}
                </div>
              </div>
            </div>

            {canPromptPushDirectly && (
              <button type="button" className="btn accent-soft" onClick={handleEnablePush} disabled={pushBusy}>
                <Bell size={16} />
                <span>{pushBusy ? 'Подключение...' : 'Включить уведомления'}</span>
              </button>
            )}

            <div className="row" style={{ gap: 10 }}>
              <button type="button" className="btn soft" style={{ flex: 1 }} onClick={() => setStep(0)} disabled={pushBusy}>
                Назад
              </button>
              <button type="button" className="btn" style={{ flex: 2 }} onClick={() => setStep(2)} disabled={pushBusy}>
                Далее
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="stack" style={{ gap: 14 }}>
            <div style={{ textAlign: 'center' }}>
              <h2 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }}>
                Вечерние напоминания
              </h2>
              <div style={{ fontSize: 14, color: 'var(--muted)' }}>
                Придут с вс по чт, только если на завтра осталось невыполненное ДЗ или контрольная
              </div>
            </div>

            <div className="ios-group" style={{ marginBottom: 0, padding: 14 }}>
              <div className="stack" style={{ gap: 10 }}>
                <div className="row" style={{ gap: 10 }}>
                  <div className="ios-row-icon" style={{ background: '#5856d6', width: 34, height: 34, borderRadius: 10 }}>
                    <Moon size={17} />
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>
                    Во сколько напоминать?
                  </div>
                </div>

                <div className="reminder-presets" role="group" aria-label="Время вечернего напоминания">
                  {EVENING_REMINDER_PRESETS.map(preset => (
                    <button
                      key={preset}
                      type="button"
                      className={`reminder-preset-btn ${remindTime === preset ? 'active' : ''}`}
                      onClick={() => {
                        triggerHaptic('light');
                        setRemindTime(preset);
                      }}
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <label className="reminder-time-row is-compact">
                  <span>Своё время</span>
                  <input
                    type="time"
                    className="input reminder-time-input"
                    value={remindTime}
                    onChange={e => {
                      if (e.target.value) setRemindTime(e.target.value);
                    }}
                  />
                </label>
              </div>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn"
                onClick={() => handleCompleteReminder(true)}
                disabled={pushBusy}
              >
                <BellRing size={16} />
                <span>
                  {pushBusy
                    ? 'Сохранение...'
                    : eveningReminder?.configured && eveningReminder?.enabled
                      ? `Сохранить (${remindTime})`
                      : `Включить в ${remindTime}`}
                </span>
              </button>
              <div className="row" style={{ gap: 10 }}>
                <button
                  type="button"
                  className="btn soft"
                  style={{ flex: 1, whiteSpace: 'nowrap' }}
                  onClick={() => setStep(1)}
                  disabled={pushBusy}
                >
                  Назад
                </button>
                <button
                  type="button"
                  className="btn soft"
                  style={{ flex: 1, whiteSpace: 'nowrap' }}
                  onClick={() => (eveningReminder?.configured ? finish() : handleCompleteReminder(false))}
                  disabled={pushBusy}
                >
                  {eveningReminder?.configured ? 'Пропустить' : 'Позже'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
