import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Copy, Send, Sparkles, Trash2 } from 'lucide-react';
import BottomSheet from './BottomSheet';
import { triggerHaptic } from '../lib/haptics';
import {
  askAiQuestion,
  getAiAskStatus,
  getLocalBlockedUntilMs
} from '../services/aiSolver';

const AiSolutionContent = lazy(() => import('./AiSolutionContent'));

function formatCountdown(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = n => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad(m)}:${pad(sec)}`;
  return `${pad(m)}:${pad(sec)}`;
}

export default function AiAskSheet({
  open,
  onClose,
  lesson = null,
  cachedSolution = '',
  isOffline = false,
  onShowToast
}) {
  const ctxKey = lesson?.id ? `lesson:${lesson.id}` : 'general';
  const [chatsByCtx, setChatsByCtx] = useState({});
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [blockedUntilMs, setBlockedUntilMs] = useState(() => getLocalBlockedUntilMs());
  const [nowMs, setNowMs] = useState(() => Date.now());

  const listRef = useRef(null);
  const inputRef = useRef(null);
  const activeCtxRef = useRef(ctxKey);
  activeCtxRef.current = ctxKey;

  const messages = chatsByCtx[ctxKey] || [];
  const remainingSec = blockedUntilMs > nowMs ? Math.ceil((blockedUntilMs - nowMs) / 1000) : 0;
  const isBlocked = remainingSec > 0;

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setBlockedUntilMs(getLocalBlockedUntilMs());
    setNowMs(Date.now());
    if (!isOffline) {
      getAiAskStatus()
        .then(status => {
          setBlockedUntilMs(status.blockedUntilMs || 0);
          setNowMs(Date.now());
        })
        .catch(() => {});
    }
  }, [open, ctxKey, isOffline]);

  useEffect(() => {
    if (!open || blockedUntilMs <= Date.now()) return undefined;
    const timer = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (now >= blockedUntilMs) {
        setBlockedUntilMs(0);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [open, blockedUntilMs]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [open, messages.length, sending]);

  const lessonPreview = useMemo(() => {
    if (!lesson) return '';
    const hw = String(lesson.homework || '').trim().replace(/\s+/g, ' ');
    if (hw) return hw.length > 90 ? hw.slice(0, 87) + '...' : hw;
    const photos = Array.isArray(lesson.photo_urls) ? lesson.photo_urls.length : 0;
    return photos ? `Прикреплено фото: ${photos}` : 'Без текста задания';
  }, [lesson]);

  const submitQuestion = async rawText => {
    const q = String(rawText ?? draft).trim();
    if (!q || sending) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }
    if (isBlocked) {
      onShowToast?.(`Доступ ограничен. Осталось ${formatCountdown(remainingSec)}`);
      return;
    }

    const requestCtx = ctxKey;
    const prevMessages = chatsByCtx[requestCtx] || [];
    const history = prevMessages.slice(-6).map(m => ({ role: m.role, text: m.text }));

    triggerHaptic('light');
    setErrorMsg('');
    setDraft('');
    setSending(true);
    setChatsByCtx(prev => ({
      ...prev,
      [requestCtx]: [...(prev[requestCtx] || []), { role: 'user', text: q }]
    }));

    try {
      const answer = await askAiQuestion({
        question: q,
        lessonId: lesson?.id || null,
        history
      });
      setChatsByCtx(prev => ({
        ...prev,
        [requestCtx]: [...(prev[requestCtx] || []), { role: 'model', text: answer }]
      }));
    } catch (err) {
      const details = err?.details;
      const msg = err?.message || 'Не удалось получить ответ от ИИ';
      if (details?.offtopicBlocked || details?.blockedUntil) {
        if (details.blockedUntil) {
          const ms = new Date(details.blockedUntil).getTime();
          if (Number.isFinite(ms)) {
            setBlockedUntilMs(ms);
            setNowMs(Date.now());
          }
        }
        // Убираем отклонённое оффтоп-сообщение из ленты диалога
        setChatsByCtx(prev => {
          const list = prev[requestCtx] || [];
          const last = list[list.length - 1];
          if (last && last.role === 'user' && last.text === q) {
            return { ...prev, [requestCtx]: list.slice(0, -1) };
          }
          return prev;
        });
      } else {
        setChatsByCtx(prev => {
          const list = prev[requestCtx] || [];
          const last = list[list.length - 1];
          if (last && last.role === 'user' && last.text === q) {
            return { ...prev, [requestCtx]: list.slice(0, -1) };
          }
          return prev;
        });
        setDraft(q);
      }
      if (activeCtxRef.current === requestCtx) {
        setErrorMsg(msg);
      }
      onShowToast?.(msg);
    } finally {
      setSending(false);
    }
  };

  const handleCopy = async text => {
    try {
      await navigator.clipboard?.writeText(String(text || '').trim());
      triggerHaptic('light');
      onShowToast?.('Ответ скопирован');
    } catch (e) {
      onShowToast?.('Не удалось скопировать ответ');
    }
  };

  const handleClear = () => {
    triggerHaptic('light');
    setChatsByCtx(prev => ({ ...prev, [ctxKey]: [] }));
    setErrorMsg('');
  };

  const lessonPrompts = useMemo(() => {
    if (!lesson) return [];
    const base = ['Объясни решение проще', 'Как записать в тетрадь?'];
    if (cachedSolution) base.push('Проверь и разбери формулы');
    else base.push('На что обратить внимание в задании?');
    return base;
  }, [lesson, cachedSolution]);

  const generalPrompts = [
    'Объясни тему по физике: ',
    'Помоги составить сообщение по ',
    'Реши задачу и оформи для тетради: '
  ];

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={lesson ? `ИИ · ${lesson.subject}` : 'Вопрос ИИ'}
      rightExtra={
        messages.length > 0 ? (
          <button
            type="button"
            className="sheet-circle-btn"
            onClick={handleClear}
            aria-label="Очистить диалог"
            title="Очистить диалог"
          >
            <Trash2 size={15} />
          </button>
        ) : null
      }
    >
      <div className="ai-ask-root">
        {lesson && (
          <div className="ai-ask-context">
            <div className="ai-ask-context-title">
              <Sparkles size={13} />
              <span>Контекст урока · {lesson.subject}</span>
            </div>
            <div className="ai-ask-context-sub">{lessonPreview}</div>
          </div>
        )}

        {isBlocked && (
          <div className="ai-ask-ban-banner">
            <Clock size={16} style={{ flexShrink: 0 }} />
            <div>
              Доступ к вопросам ИИ временно ограничен за вопрос не по учёбе. Осталось:{' '}
              <strong>{formatCountdown(remainingSec)}</strong>
            </div>
          </div>
        )}

        {errorMsg && !isBlocked && <div className="sched-ai-error">{errorMsg}</div>}

        <div ref={listRef} className="ai-ask-messages">
          {messages.length === 0 ? (
            <div className="ai-ask-empty">
              <div className="ai-ask-empty-title">
                {lesson ? 'Спросите про это задание' : 'Задайте вопрос по учёбе или ДЗ'}
              </div>
              <div className="ai-ask-empty-sub">
                Поможет разобрать тему, переписать задачу в тетрадь или подготовить сообщение. За вопросы не по учёбе доступ ограничивается.
              </div>
              <div className="ai-ask-chips">
                {lesson
                  ? lessonPrompts.map(prompt => (
                      <button
                        key={prompt}
                        type="button"
                        className="ai-ask-chip"
                        disabled={sending || isBlocked}
                        onClick={() => submitQuestion(prompt)}
                      >
                        {prompt}
                      </button>
                    ))
                  : generalPrompts.map(prefix => (
                      <button
                        key={prefix}
                        type="button"
                        className="ai-ask-chip"
                        disabled={sending || isBlocked}
                        onClick={() => {
                          setDraft(prefix);
                          inputRef.current?.focus();
                        }}
                      >
                        {prefix.trim()}...
                      </button>
                    ))}
              </div>
            </div>
          ) : (
            messages.map((m, idx) =>
              m.role === 'user' ? (
                <div key={idx} className="ai-ask-msg is-user">
                  {m.text}
                </div>
              ) : (
                <div key={idx} className="ai-ask-msg is-model">
                  <div className="ai-ask-msg-head">
                    <span className="ai-ask-msg-label">
                      <Sparkles size={13} />
                      <span>ИИ</span>
                    </span>
                    <button
                      type="button"
                      className="sched-ai-icon-btn"
                      onClick={() => handleCopy(m.text)}
                      aria-label="Скопировать ответ"
                      title="Скопировать ответ"
                    >
                      <Copy size={13} />
                    </button>
                  </div>
                  <Suspense fallback={<div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>}>
                    <AiSolutionContent text={m.text} />
                  </Suspense>
                </div>
              )
            )
          )}

          {sending && (
            <div className="ai-ask-msg is-model is-loading">
              <span className="spinner xs" />
              <span>Думаю...</span>
            </div>
          )}
        </div>

        <form
          className="ai-ask-composer"
          onSubmit={e => {
            e.preventDefault();
            submitQuestion();
          }}
        >
          <textarea
            ref={inputRef}
            className="ai-ask-input"
            rows={2}
            maxLength={1500}
            disabled={sending || isBlocked}
            placeholder={
              isBlocked
                ? `Ограничение: ${formatCountdown(remainingSec)}`
                : 'Спросите по ДЗ или предмету...'
            }
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitQuestion();
              }
            }}
          />
          <button
            type="submit"
            className="ai-ask-send-btn"
            disabled={sending || isBlocked || draft.trim().length < 2}
            aria-label="Отправить вопрос"
          >
            {sending ? <span className="spinner xs on-accent" /> : <Send size={16} />}
          </button>
        </form>
      </div>
    </BottomSheet>
  );
}
