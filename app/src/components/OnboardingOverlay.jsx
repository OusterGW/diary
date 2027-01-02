import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, CalendarDays, CheckCircle2, Sparkles } from 'lucide-react';
import { acquireSheetLock, releaseSheetLock } from './BottomSheet';
import { isIosDevice, isStandalonePwa, subscribeDeviceToPush } from '../services/push';

export default function OnboardingOverlay({ open, userId, onClose, onShowToast }) {
  const [step, setStep] = useState(0);
  const [pushBusy, setPushBusy] = useState(false);
  const lockTokenRef = useRef(Symbol('onboarding'));

  useEffect(() => {
    const token = lockTokenRef.current;
    if (open) acquireSheetLock(token);
    else releaseSheetLock(token);
    return () => releaseSheetLock(token);
  }, [open]);

  if (!open) return null;

  const finish = () => {
    try {
      localStorage.setItem('diary_onboarding_done', '1');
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

  const handleStart = async () => {
    if (pushBusy) return;
    if (canPromptPushDirectly && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      setPushBusy(true);
      try {
        const ok = await subscribeDeviceToPush(userId);
        if (ok) onShowToast?.('Push-уведомления включены');
      } catch (err) {
        onShowToast?.('Ошибка: ' + (err?.message || 'не удалось подключить'));
      } finally {
        setPushBusy(false);
      }
    }
    finish();
  };

  return createPortal(
    <div
      className="sheet-backdrop open"
      style={{ alignItems: 'center', padding: '20px 16px' }}
      onClick={e => {
        if (e.target === e.currentTarget) finish();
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

        {step === 0 ? (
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
                  <div className="ios-row-icon" style={{ background: '#5856d6' }}>
                    <Sparkles size={16} />
                  </div>
                  <div className="ios-row-text">
                    <div className="ios-row-title">Светлая и тёмная тема</div>
                    <div className="ios-row-sub">Автоматически подстраивается под ваше устройство</div>
                  </div>
                </div>
              </div>
            </div>

            <button type="button" className="btn" onClick={() => setStep(1)}>
              Далее
            </button>
          </div>
        ) : (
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
                    : 'Нажмите «Начать», чтобы разрешить уведомления, или настройте позже в разделе «Настройки».'}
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
              <button type="button" className="btn" style={{ flex: 2 }} onClick={handleStart} disabled={pushBusy}>
                {pushBusy ? 'Подключение...' : 'Начать'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
