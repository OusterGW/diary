import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Copy, ImagePlus, Maximize2, Minimize2, Send, Sparkles, Trash2, X } from 'lucide-react';
import AiSolutionContent from './AiSolutionContent';
import BottomSheet from './BottomSheet';
import { triggerHaptic } from '../lib/haptics';
import { compressImage } from '../lib/supabase';
import {
  askAiQuestion,
  getAiAskStatus,
  getLocalBlockedUntilMs
} from '../services/aiSolver';

const MAX_CHAT_IMAGES = 4;

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать фото'));
    reader.readAsDataURL(blob);
  });
}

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
  onShowToast,
  onOpenLightbox = null
}) {
  const ctxKey = lesson?.id ? `lesson:${lesson.id}` : 'general';
  const [chatsByCtx, setChatsByCtx] = useState({});
  const [draft, setDraft] = useState('');
  const [pendingImages, setPendingImages] = useState([]);
  const [processingImages, setProcessingImages] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [blockedUntilMs, setBlockedUntilMs] = useState(() => getLocalBlockedUntilMs());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [fullScreen, setFullScreen] = useState(false);

  const listRef = useRef(null);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const wasOpenRef = useRef(false);
  const activeCtxRef = useRef(ctxKey);
  activeCtxRef.current = ctxKey;

  const messages = chatsByCtx[ctxKey] || [];
  const remainingSec = blockedUntilMs > nowMs ? Math.ceil((blockedUntilMs - nowMs) / 1000) : 0;
  const isBlocked = remainingSec > 0;

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open) return;

    if (justOpened) {
      setFullScreen(false);
    }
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
  }, [open, messages.length, sending, fullScreen, pendingImages.length]);

  const addImageFiles = async fileList => {
    const rawFiles = Array.from(fileList || []).filter(
      f => f && (String(f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(f.name || ''))
    );
    if (!rawFiles.length) return;

    const freeSlots = MAX_CHAT_IMAGES - pendingImages.length;
    if (freeSlots <= 0) {
      onShowToast?.(`Можно прикрепить не более ${MAX_CHAT_IMAGES} фото`);
      return;
    }

    const toProcess = rawFiles.slice(0, freeSlots);
    if (rawFiles.length > freeSlots) {
      onShowToast?.(`Добавлено ${freeSlots} фото (максимум ${MAX_CHAT_IMAGES})`);
    }

    setProcessingImages(true);
    try {
      const prepared = [];
      for (const file of toProcess) {
        const blob = await compressImage(file, 1280, 0.82);
        const dataUrl = await readBlobAsDataUrl(blob);
        const commaIdx = dataUrl.indexOf(',');
        const data = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : '';
        if (!data) continue;
        prepared.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          dataUrl,
          mimeType: blob.type || 'image/jpeg',
          data
        });
      }
      if (prepared.length) {
        triggerHaptic('light');
        setPendingImages(prev => [...prev, ...prepared].slice(0, MAX_CHAT_IMAGES));
      }
    } catch (err) {
      onShowToast?.(err?.message || 'Не удалось обработать фото');
    } finally {
      setProcessingImages(false);
    }
  };

  const removePendingImage = id => {
    triggerHaptic('light');
    setPendingImages(prev => prev.filter(img => img.id !== id));
  };

  const submitQuestion = async rawText => {
    const isChipSubmit = rawText !== undefined;
    const q = String(isChipSubmit ? rawText : draft).trim();
    const attached = isChipSubmit ? [] : pendingImages;

    if ((q.length < 2 && attached.length === 0) || sending || processingImages) return;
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
    const history = prevMessages.slice(-6).map(m => ({
      role: m.role,
      text: m.text || (m.images?.length ? '[прикреплено фото]' : '')
    }));

    const userMsg = {
      role: 'user',
      text: q,
      images: attached.map(img => img.dataUrl)
    };

    triggerHaptic('light');
    setErrorMsg('');
    if (!isChipSubmit) {
      setDraft('');
      setPendingImages([]);
    }
    setSending(true);
    setChatsByCtx(prev => ({
      ...prev,
      [requestCtx]: [...(prev[requestCtx] || []), userMsg]
    }));

    try {
      const answer = await askAiQuestion({
        question: q,
        lessonId: lesson?.id || null,
        history,
        images: attached
      });
      setChatsByCtx(prev => ({
        ...prev,
        [requestCtx]: [...(prev[requestCtx] || []), { role: 'model', text: answer, animate: true }]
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
          if (last === userMsg || (last && last.role === 'user' && last.text === q)) {
            return { ...prev, [requestCtx]: list.slice(0, -1) };
          }
          return prev;
        });
      } else {
        setChatsByCtx(prev => {
          const list = prev[requestCtx] || [];
          const last = list[list.length - 1];
          if (last === userMsg || (last && last.role === 'user' && last.text === q)) {
            return { ...prev, [requestCtx]: list.slice(0, -1) };
          }
          return prev;
        });
        if (!isChipSubmit) {
          setDraft(q);
          if (attached.length) setPendingImages(attached);
        }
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
    setPendingImages([]);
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

  const canSend =
    !sending &&
    !processingImages &&
    !isBlocked &&
    (draft.trim().length >= 2 || pendingImages.length > 0);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      expandable
      fullScreen={fullScreen}
      onFullScreenChange={setFullScreen}
      title={lesson ? `AI · ${lesson.subject}` : 'Вопрос AI'}
      rightExtra={
        <div className="ai-ask-head-actions">
          {messages.length > 0 && (
            <button
              type="button"
              className="sheet-circle-btn"
              onClick={handleClear}
              aria-label="Очистить диалог"
              title="Очистить диалог"
            >
              <Trash2 size={15} />
            </button>
          )}
          <button
            type="button"
            className="sheet-circle-btn"
            onClick={() => {
              triggerHaptic('light');
              setFullScreen(v => !v);
            }}
            aria-label={fullScreen ? 'Свернуть окно' : 'На весь экран'}
            title={fullScreen ? 'Свернуть окно' : 'На весь экран'}
          >
            {fullScreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      }
    >
      <div className={`ai-ask-root ${fullScreen ? 'is-fullscreen' : ''}`}>
        {isBlocked && (
          <div className="ai-ask-ban-banner">
            <Clock size={16} style={{ flexShrink: 0 }} />
            <div>
              Доступ к вопросам AI временно ограничен за вопрос не по учёбе. Осталось:{' '}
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
                Поможет разобрать тему, решить задачу по фото или переписать в тетрадь. За вопросы не по учёбе доступ ограничивается.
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
                  {Array.isArray(m.images) && m.images.length > 0 && (
                    <div className="ai-ask-msg-photos">
                      {m.images.map((src, pIdx) => (
                        <img
                          key={pIdx}
                          src={src}
                          alt={`Фото ${pIdx + 1}`}
                          className="ai-ask-msg-photo"
                          onClick={() => onOpenLightbox?.(m.images, pIdx)}
                        />
                      ))}
                    </div>
                  )}
                  {m.text ? <div>{m.text}</div> : null}
                </div>
              ) : (
                <div key={idx} className="ai-ask-msg is-model">
                  <div className="ai-ask-msg-head">
                    <span className="ai-ask-msg-label">
                      <Sparkles size={13} />
                      <span>AI</span>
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
                  <AiSolutionContent
                    text={m.text}
                    animate={Boolean(m.animate)}
                    onProgress={() => {
                      if (listRef.current) {
                        listRef.current.scrollTop = listRef.current.scrollHeight;
                      }
                    }}
                  />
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

        {pendingImages.length > 0 && (
          <div className="ai-ask-attachments">
            {pendingImages.map(img => (
              <div key={img.id} className="ai-ask-thumb">
                <img src={img.dataUrl} alt="Прикреплённое фото" />
                <button
                  type="button"
                  className="ai-ask-thumb-remove"
                  onClick={() => removePendingImage(img.id)}
                  aria-label="Убрать фото"
                >
                  <X size={12} strokeWidth={2.5} />
                </button>
              </div>
            ))}
          </div>
        )}

        <form
          className="ai-ask-composer"
          onSubmit={e => {
            e.preventDefault();
            submitQuestion();
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: 'none' }}
            onChange={e => {
              addImageFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="ai-ask-attach-btn"
            disabled={sending || processingImages || isBlocked || pendingImages.length >= MAX_CHAT_IMAGES}
            onClick={() => {
              triggerHaptic('light');
              fileInputRef.current?.click();
            }}
            aria-label="Прикрепить фото"
            title="Прикрепить фото"
          >
            {processingImages ? <span className="spinner xs" /> : <ImagePlus size={19} />}
          </button>
          <textarea
            ref={inputRef}
            className="ai-ask-input"
            rows={2}
            maxLength={1500}
            disabled={sending || isBlocked}
            placeholder={
              isBlocked
                ? 'Ввод временно недоступен'
                : pendingImages.length > 0
                  ? 'Добавьте вопрос или отправьте фото...'
                  : 'Спросите по ДЗ или прикрепите фото...'
            }
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onPaste={e => {
              const items = Array.from(e.clipboardData?.items || []);
              const imgFiles = items
                .filter(item => item.kind === 'file' && String(item.type || '').startsWith('image/'))
                .map(item => item.getAsFile())
                .filter(Boolean);
              if (imgFiles.length > 0) {
                e.preventDefault();
                addImageFiles(imgFiles);
              }
            }}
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
            disabled={!canSend}
            aria-label="Отправить вопрос"
          >
            {sending ? <span className="spinner xs on-accent" /> : <Send size={16} />}
          </button>
        </form>
      </div>
    </BottomSheet>
  );
}
