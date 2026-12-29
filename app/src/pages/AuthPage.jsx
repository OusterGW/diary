import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  Smartphone,
  User,
  WifiOff
} from 'lucide-react';
import BottomSheet from '../components/BottomSheet';
import { isNetworkFetchError, supabase, translateAuthError, withTimeout } from '../lib/supabase';
import { isIosDevice, isStandalonePwa } from '../services/push';
import '../styles/auth.css';

const COOLDOWN_KEY = 'diary_auth_resend_until';
const COOLDOWN_SEC = 60;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getRedirectUrl() {
  try {
    const { origin, pathname, protocol } = window.location;
    if (protocol !== 'http:' && protocol !== 'https:') return undefined;
    if (/\.html?$/i.test(pathname)) {
      return `${origin}${pathname}`;
    }
    const base = pathname.endsWith('/') ? pathname : `${pathname}/`;
    return `${origin}${base}index.html`;
  } catch (e) {
    return undefined;
  }
}

function readCooldownUntil(targetEmail) {
  const norm = String(targetEmail || '').trim().toLowerCase();
  if (!norm) return 0;
  try {
    const raw = localStorage.getItem(COOLDOWN_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    if (parsed?.email !== norm || !parsed?.until) return 0;
    const until = Number(parsed.until);
    return Number.isFinite(until) && until > Date.now() ? until : 0;
  } catch (e) {
    return 0;
  }
}

function writeCooldownUntil(targetEmail, sec = COOLDOWN_SEC) {
  const norm = String(targetEmail || '').trim().toLowerCase();
  if (!norm) return 0;
  const safeSec = Math.max(1, Math.ceil(sec));
  const until = Date.now() + safeSec * 1000;
  try {
    localStorage.setItem(COOLDOWN_KEY, JSON.stringify({ email: norm, until }));
  } catch (e) {}
  return until;
}

export default function AuthPage({ onShowToast }) {
  const [mode, setMode] = useState('login'); // 'login' | 'signup' | 'reset'
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [otpLoading, setOtpLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);

  const [notice, setNotice] = useState(null); // { email, title, body, showOtp, showResend, variant? }
  const [otpCode, setOtpCode] = useState('');
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [a2hsOpen, setA2hsOpen] = useState(false);

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);

  const nameId = useId();
  const emailId = useId();
  const passwordId = useId();
  const otpId = useId();

  const busy = loading || otpLoading || resending;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const syncOnline = () => {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      setIsOffline(offline);
    };
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    return () => {
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('offline', syncOnline);
    };
  }, []);

  useEffect(() => {
    if (!cooldownUntil || cooldownUntil <= Date.now()) {
      setCooldownLeft(0);
      return;
    }

    const updateRemaining = () => {
      const sec = Math.ceil((cooldownUntil - Date.now()) / 1000);
      if (sec <= 0) {
        setCooldownLeft(0);
        setCooldownUntil(0);
      } else {
        setCooldownLeft(sec);
      }
    };

    updateRemaining();
    const id = setInterval(updateRemaining, 500);
    window.addEventListener('focus', updateRemaining);
    document.addEventListener('visibilitychange', updateRemaining);

    return () => {
      clearInterval(id);
      window.removeEventListener('focus', updateRemaining);
      document.removeEventListener('visibilitychange', updateRemaining);
    };
  }, [cooldownUntil]);

  const startCooldown = (targetEmail, sec = COOLDOWN_SEC) => {
    const until = writeCooldownUntil(targetEmail, sec);
    if (until > Date.now()) {
      setCooldownUntil(until);
      setCooldownLeft(Math.max(1, Math.ceil((until - Date.now()) / 1000)));
    }
  };

  const syncCooldownFromStorage = targetEmail => {
    const until = readCooldownUntil(targetEmail);
    setCooldownUntil(until);
    setCooldownLeft(until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0);
  };

  const switchMode = nextMode => {
    if (busy || inFlightRef.current) return;
    setMode(nextMode);
    setErrorMsg('');
    setNotice(null);
    setOtpCode('');
    setShowPassword(false);
  };

  const handleSubmit = async e => {
    e.preventDefault();
    if (inFlightRef.current || busy) return;

    setErrorMsg('');
    setNotice(null);

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsOffline(true);
      setErrorMsg('Нет подключения к интернету. Проверьте сеть и попробуйте снова');
      return;
    }

    const cleanEmail = email.trim();
    const cleanName = name.trim();

    if (mode === 'signup' && !cleanName) {
      setErrorMsg('Введите имя и фамилию');
      return;
    }
    if (!cleanEmail) {
      setErrorMsg('Введите email');
      return;
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      setErrorMsg('Введите корректный адрес электронной почты');
      return;
    }
    if (mode !== 'reset' && !password) {
      setErrorMsg('Введите пароль');
      return;
    }
    if (mode === 'signup' && password.length < 6) {
      setErrorMsg('Пароль должен содержать минимум 6 символов');
      return;
    }

    inFlightRef.current = true;
    setLoading(true);
    try {
      const redirectTo = getRedirectUrl();

      if (mode === 'reset') {
        const { error } = await withTimeout(
          supabase.auth.resetPasswordForEmail(cleanEmail, redirectTo ? { redirectTo } : undefined)
        );
        if (!mountedRef.current) return;
        if (error) {
          setErrorMsg(translateAuthError(error.message));
        } else {
          setNotice({
            email: cleanEmail,
            title: 'Проверьте почту',
            body: `Если аккаунт с адресом ${cleanEmail} существует, мы отправили ссылку для сброса пароля.`,
            showOtp: false,
            showResend: false,
            variant: 'success'
          });
        }
        return;
      }

      if (mode === 'login') {
        const { error } = await withTimeout(supabase.auth.signInWithPassword({ email: cleanEmail, password }));
        if (!mountedRef.current) return;
        if (error) {
          setErrorMsg(translateAuthError(error.message));
          if (String(error.message || '').toLowerCase().includes('email not confirmed')) {
            syncCooldownFromStorage(cleanEmail);
            setNotice({
              email: cleanEmail,
              title: 'Почта не подтверждена',
              body: `Введите 8-значный код из письма для ${cleanEmail} или запросите код повторно.`,
              showOtp: true,
              showResend: true
            });
          }
        }
        return;
      }

      // Sign Up
      const { data, error } = await withTimeout(
        supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: { full_name: cleanName },
            ...(redirectTo ? { emailRedirectTo: redirectTo } : {})
          }
        })
      );
      if (!mountedRef.current) return;

      if (error) {
        const errText = String(error.message || '');
        const waitMatch = errText.match(/after\s+(\d+)\s+seconds?/i);
        if (waitMatch) {
          startCooldown(cleanEmail, Number(waitMatch[1]));
          setNotice({
            email: cleanEmail,
            title: 'Подтвердите почту',
            body: `Код для ${cleanEmail} уже отправлен. Проверьте «Входящие» и «Спам».`,
            showOtp: true,
            showResend: true
          });
        } else if (/smtp|rate limit|too many requests|error sending confirmation/i.test(errText)) {
          startCooldown(cleanEmail, COOLDOWN_SEC);
          setNotice({
            email: cleanEmail,
            title: 'Проверьте почту',
            body: `Не удалось сразу получить подтверждение доставки для ${cleanEmail}. Подождите минуту и при необходимости нажмите «Отправить код повторно».`,
            showOtp: true,
            showResend: true
          });
        }
        setErrorMsg(translateAuthError(errText));
      } else if (data?.user && !data?.session) {
        if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setErrorMsg('Аккаунт с этим email уже существует. Попробуйте войти');
        } else {
          startCooldown(cleanEmail, COOLDOWN_SEC);
          setNotice({
            email: cleanEmail,
            title: 'Введите код из письма',
            body: `Мы отправили 8-значный код на ${cleanEmail}. Введите его ниже (проверьте также папку «Спам»).`,
            showOtp: true,
            showResend: true
          });
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const errMsg = err?.message || String(err);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIsOffline(true);
      }
      setErrorMsg(translateAuthError(errMsg));

      const isTimeout = errMsg === 'AUTH_TIMEOUT';
      const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (mode === 'signup' && cleanEmail && isTimeout && !isOfflineNow) {
        const existingUntil = readCooldownUntil(cleanEmail);
        const left = existingUntil > Date.now() ? Math.ceil((existingUntil - Date.now()) / 1000) : 15;
        startCooldown(cleanEmail, left);
        setNotice({
          email: cleanEmail,
          title: 'Не удалось получить ответ от сервера',
          body: `Проверьте почту (включая «Спам») для ${cleanEmail}. Если письмо не пришло, нажмите «Отправить код повторно».`,
          showOtp: true,
          showResend: true
        });
      } else if (isNetworkFetchError(err) && !isTimeout) {
        setIsOffline(typeof navigator !== 'undefined' && navigator.onLine === false);
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  };

  const handleVerifyOtp = async e => {
    if (e?.preventDefault) e.preventDefault();
    if (!notice?.email || inFlightRef.current || busy) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsOffline(true);
      setErrorMsg('Нет подключения к интернету. Проверьте сеть и попробуйте снова');
      return;
    }

    const digits = otpCode.replace(/\D/g, '').slice(0, 8);
    if (digits.length !== 8) {
      setErrorMsg('Введите 8-значный код из письма');
      return;
    }

    setErrorMsg('');
    inFlightRef.current = true;
    setOtpLoading(true);
    try {
      const { error } = await withTimeout(
        supabase.auth.verifyOtp({
          email: notice.email,
          token: digits,
          type: 'signup'
        })
      );
      if (!mountedRef.current) return;
      if (error) {
        setErrorMsg(translateAuthError(error.message));
      } else {
        onShowToast?.('Почта подтверждена');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(translateAuthError(err?.message || String(err)));
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setOtpLoading(false);
    }
  };

  const handleResend = async () => {
    if (!notice?.email || cooldownLeft > 0 || inFlightRef.current || busy) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsOffline(true);
      setErrorMsg('Нет подключения к интернету. Проверьте сеть и попробуйте снова');
      return;
    }

    setErrorMsg('');
    inFlightRef.current = true;
    setResending(true);
    try {
      const redirectTo = getRedirectUrl();
      const payload = { type: 'signup', email: notice.email };
      if (redirectTo) payload.options = { emailRedirectTo: redirectTo };
      const { error } = await withTimeout(supabase.auth.resend(payload));
      if (!mountedRef.current) return;
      if (error) {
        const waitMatch = String(error.message || '').match(/after\s+(\d+)\s+seconds?/i);
        if (waitMatch) startCooldown(notice.email, Number(waitMatch[1]));
        setErrorMsg(translateAuthError(error.message));
      } else {
        startCooldown(notice.email, COOLDOWN_SEC);
        onShowToast?.('Код отправлен повторно');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(translateAuthError(err?.message || String(err)));
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setResending(false);
    }
  };

  const segIndex = mode === 'signup' ? 1 : 0;
  const subtitle =
    mode === 'reset'
      ? 'Восстановление доступа к аккаунту'
      : mode === 'signup'
        ? 'Создайте аккаунт ученика вашего класса'
        : 'Школьный дневник и расписание класса';

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-hero">
          <div className="auth-logo-badge">
            <img src="./icon.png" alt="Diary" className="auth-logo" />
          </div>
          <h1 className="auth-title">Diary</h1>
          <p className="auth-subtitle">{subtitle}</p>
        </div>

        {isOffline && (
          <div className="auth-banner is-offline" role="status">
            <WifiOff size={16} aria-hidden="true" />
            <span>Нет подключения к интернету. Вход и регистрация требуют сеть.</span>
          </div>
        )}

        <div className={`auth-mode-collapse ${mode === 'reset' ? 'is-collapsed' : ''}`}>
          <div className="auth-mode-collapse-inner">
            <div className="segmented auth-segmented" style={{ '--cols': 2 }} role="tablist" aria-label="Режим входа">
              <div className="seg-slider" style={{ '--idx': segIndex }} aria-hidden="true" />
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={`seg-btn ${mode !== 'signup' ? 'active' : ''}`}
                disabled={busy}
                onClick={() => switchMode('login')}
              >
                Вход
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                className={`seg-btn ${mode === 'signup' ? 'active' : ''}`}
                disabled={busy}
                onClick={() => switchMode('signup')}
              >
                Регистрация
              </button>
            </div>
          </div>
        </div>

        {mode === 'reset' && (
          <div className="auth-reset-bar">
            <div className="auth-reset-icon" aria-hidden="true">
              <KeyRound size={16} />
            </div>
            <div className="auth-reset-copy">
              <div className="auth-reset-title">Сброс пароля</div>
              <div className="auth-reset-desc">Укажите email — мы отправим ссылку для нового пароля</div>
            </div>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {mode === 'signup' && (
            <div className="auth-field auth-field-anim">
              <label className="auth-label" htmlFor={nameId}>Имя и фамилия</label>
              <div className="auth-input-wrap">
                <span className="auth-input-icon" aria-hidden="true">
                  <User size={17} />
                </span>
                <input
                  id={nameId}
                  className="auth-input"
                  type="text"
                  autoComplete="name"
                  autoCapitalize="words"
                  enterKeyHint="next"
                  placeholder="Иван Иванов"
                  value={name}
                  disabled={loading}
                  onChange={e => {
                    setName(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  required
                />
              </div>
            </div>
          )}

          <div className="auth-field">
            <label className="auth-label" htmlFor={emailId}>Email</label>
            <div className="auth-input-wrap">
              <span className="auth-input-icon" aria-hidden="true">
                <Mail size={17} />
              </span>
              <input
                id={emailId}
                className="auth-input"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint={mode === 'reset' ? 'send' : 'next'}
                placeholder="name@example.com"
                value={email}
                disabled={loading}
                onChange={e => {
                  setEmail(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                required
              />
            </div>
          </div>

          {mode !== 'reset' && (
            <div className="auth-field auth-field-anim">
              <label className="auth-label" htmlFor={passwordId}>Пароль</label>
              <div className="auth-input-wrap">
                <span className="auth-input-icon" aria-hidden="true">
                  <Lock size={17} />
                </span>
                <input
                  id={passwordId}
                  className="auth-input has-trailing"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  enterKeyHint={mode === 'signup' ? 'done' : 'go'}
                  placeholder="Минимум 6 символов"
                  value={password}
                  disabled={loading}
                  onChange={e => {
                    setPassword(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  required
                />
                <button
                  type="button"
                  className="auth-eye-btn"
                  aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword(prev => !prev)}
                >
                  {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
              </div>
            </div>
          )}

          <div className={`auth-banner-wrap ${errorMsg ? 'is-open' : ''}`} aria-live="polite">
            <div className="auth-banner-inner">
              {errorMsg && (
                <div className="auth-banner is-error" role="alert">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>
          </div>

          <button type="submit" className="btn auth-submit-btn" disabled={busy}>
            {loading && <span className="spinner xs on-accent" aria-hidden="true" />}
            <span>
              {loading
                ? mode === 'signup'
                  ? 'Создание...'
                  : mode === 'reset'
                    ? 'Отправка...'
                    : 'Вход...'
                : mode === 'signup'
                  ? 'Создать аккаунт'
                  : mode === 'reset'
                    ? 'Отправить ссылку для сброса'
                    : 'Войти'}
            </span>
          </button>

          {mode === 'login' && (
            <div className="auth-secondary-row">
              <button
                type="button"
                className="auth-link-btn"
                disabled={busy}
                onClick={() => switchMode('reset')}
              >
                Забыли пароль?
              </button>
            </div>
          )}

          {mode === 'reset' && (
            <div className="auth-secondary-row">
              <button
                type="button"
                className="auth-link-btn is-muted"
                disabled={busy}
                onClick={() => switchMode('login')}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Вернуться ко входу</span>
              </button>
            </div>
          )}
        </form>

        {notice && (
          <div
            className={`auth-notice ${notice.variant === 'success' ? 'is-success' : ''}`}
            role="status"
            aria-live="polite"
          >
            <div className="auth-notice-head">
              <span className="auth-notice-icon" aria-hidden="true">
                {notice.variant === 'success' ? <CheckCircle2 size={16} /> : <Mail size={16} />}
              </span>
              <strong className="auth-notice-title">{notice.title}</strong>
            </div>
            <div className="auth-notice-body">{notice.body}</div>

            {notice.showOtp && (
              <form className="auth-otp-row" onSubmit={handleVerifyOtp} noValidate>
                <input
                  id={otpId}
                  className="auth-otp-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  enterKeyHint="done"
                  maxLength={12}
                  aria-label="8-значный код подтверждения"
                  placeholder="00000000"
                  value={otpCode}
                  disabled={otpLoading}
                  onChange={e => {
                    setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 8));
                    if (errorMsg) setErrorMsg('');
                  }}
                />
                <button type="submit" className="btn sm auth-otp-btn" disabled={busy}>
                  {otpLoading ? <span className="spinner xs on-accent" aria-hidden="true" /> : 'Ок'}
                </button>
              </form>
            )}

            {notice.showResend && (
              <button
                type="button"
                className="btn sm soft auth-resend-btn"
                disabled={cooldownLeft > 0 || busy}
                onClick={handleResend}
              >
                {resending ? (
                  <>
                    <span className="spinner xs" aria-hidden="true" />
                    <span>Отправка...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>
                      {cooldownLeft > 0
                        ? `Отправить код через ${cooldownLeft} с`
                        : 'Отправить код повторно'}
                    </span>
                  </>
                )}
              </button>
            )}
          </div>
        )}

        {!isStandalonePwa() && (
          <div className="auth-footer">
            <button
              type="button"
              className="auth-a2hs-btn"
              onClick={() => setA2hsOpen(true)}
            >
              <Smartphone size={15} aria-hidden="true" />
              <span>Как добавить на экран «Домой»</span>
            </button>
          </div>
        )}
      </div>

      <BottomSheet open={a2hsOpen} onClose={() => setA2hsOpen(false)} title="Добавить на экран «Домой»">
        <div className="stack" style={{ paddingBottom: 8 }}>
          <p className="auth-a2hs-lead">
            {isIosDevice()
              ? 'На iPhone и iPad push-уведомления работают только когда приложение установлено на экран «Домой».'
              : 'Установите Diary как приложение на главный экран для быстрого запуска и уведомлений.'}
          </p>
          <div className="ios-group" style={{ marginBottom: 0 }}>
            {isIosDevice() ? (
              <>
                <div className="ios-row"><span className="ios-row-title">1. Откройте сайт в Safari</span></div>
                <div className="ios-row"><span className="ios-row-title">2. Нажмите «Поделиться» (квадрат со стрелкой)</span></div>
                <div className="ios-row"><span className="ios-row-title">3. Выберите «На экран «Домой»</span></div>
              </>
            ) : (
              <>
                <div className="ios-row"><span className="ios-row-title">1. Откройте сайт в Chrome</span></div>
                <div className="ios-row"><span className="ios-row-title">2. Нажмите ⋮ в правом верхнем углу</span></div>
                <div className="ios-row"><span className="ios-row-title">3. Нажмите «Добавить на гл. экран» / «Установить»</span></div>
              </>
            )}
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
