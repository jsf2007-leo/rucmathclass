import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import PasswordField from '../components/PasswordField'
import LoginTabs from '../components/LoginTabs'
import { useLoginFieldMotion } from '../hooks/useLoginFieldMotion'
import PageNav from '../components/PageNav'
import { useAuth } from '../context/useAuth'
import AuthStatus from '../components/AuthStatus'
import { UserFacingError } from '../lib/userFacingError'
import { signIn, signUp, requestEmailCode, verifyEmailCode, requestPasswordReset, authErrorMessage } from '../lib/authBackend'
import { loginReturnPath } from '../lib/loginReturn'
import { flipNavigation, locationPath } from '../lib/flipNav'

const OTP_RESEND_SECONDS = 60

// 标题随当前登录方式变化。
const TITLES = {
  login: 'Connexion',
  signup: 'Inscription',
  otp: 'Code',
  forgot: 'Réinitialisation',
}

const COPY = {
  login: {
    title: '登录 · Connexion',
    summary: '登录后，换台设备也能看到自己答过的题。',
    submit: 'Entrer',
    submitting: '登录中…',
  },
  signup: {
    title: '注册 · Créer un compte',
    summary: '注册账号，保存你答过的题。',
    submit: '注册 · Créer un compte',
    submitting: '注册中…',
  },
  forgot: {
    title: '找回密码 · Mot de passe oublié',
    submit: '发送重置链接 · Envoyer le lien',
    submitting: '发送中…',
  },
  otp: {
    title: '验证码登录 · Code',
    summary: '用邮箱验证码登录已有账号。',
    submit: '发送验证码 · Envoyer le code',
    submitting: '发送中…',
    verify: '验证并登录 · Vérifier',
    verifying: '验证中…',
  },
}

const ERRORS = {
  realNameRequired: '请填写真实姓名。',
  nicknameRequired: '请填写昵称。',
  passwordTooShort: '密码至少要有 6 个字符。',
  passwordMismatch: '两次输入的密码不一致。',
  emailRequired: '请输入邮箱地址。',
  otpCodeRequired: '请输入邮箱收到的 6 位验证码。',
}

export default function Login({ visit }) {
  const { user, loading, error } = useAuth()
  const navigate = useNavigate()
  const { location, previous, action } = visit
  const returnTo = loginReturnPath(location.state?.returnTo)
  const fromGate = returnTo && action === 'PUSH' && previous &&
    previous.key === location.state?.gateKey && locationPath(previous) === returnTo
  const params = new URLSearchParams(location.search)
  const aux = params.get('aux') === '1'
  const forgot = params.get('mode') === 'forgot'
  const returned = useRef(null)
  useLayoutEffect(() => {
    if (!returnTo || !user || loading || error || returned.current === location) return
    returned.current = location
    if (fromGate) navigate(-1)
    else navigate(returnTo, { replace: true })
  }, [returnTo, user, loading, error, fromGate, location, navigate])

  const back = (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (fromGate || (previous?.pathname === '/' && action === 'PUSH' && !returnTo)) {
      event.preventDefault()
      navigate(-1)
    } else if (!returnTo) flipNavigation.mark('/login', '/')
  }
  const formKey = (forgot ? 'forgot-' : aux ? 'aux-' : '') + (returnTo ? 'gate' : user?.id || 'guest')
  return <LoginForm key={formKey} aux={aux} forgot={forgot} returnTo={returnTo} onBack={back} />
}

function LoginForm({ aux, forgot, returnTo, onBack }) {
  const { user, loading: sessionLoading, error: sessionError, isAuthEnabled, signOut, signingOut, signOutError } = useAuth()
  const requestRef = useRef(false)
  // 从首页的登录表单进来时，只列注册、验证码和找回密码。失效链接直接进入找回密码。
  const [mode, setMode] = useState(forgot ? 'forgot' : aux ? 'signup' : 'login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [nickname, setNickname] = useState('')
  const [realName, setRealName] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState(null)
  // 发出验证码后保留已填的邮箱，直到切换登录方式。
  const [otpSent, setOtpSent] = useState(false)
  const [otpCode, setOtpCode] = useState('')
  const [resendCountdown, setResendCountdown] = useState(0)

  const { form, measure } = useLoginFieldMotion(mode)
  const copy = COPY[mode]

  useEffect(() => {
    if (resendCountdown <= 0) {
      return undefined
    }
    const id = setTimeout(() => setResendCountdown((seconds) => seconds - 1), 1000)
    return () => clearTimeout(id)
  }, [resendCountdown])

  // 再点当前页签时，保留已填的验证码和倒计时。
  const switchMode = (next) => {
    if (requestRef.current || mode === next) return
    measure()
    setMode(next)
    setMessage(null)
    setOtpSent(false)
    setOtpCode('')
    setResendCountdown(0)
  }

  const requestOtp = async () => {
    if (!email.trim()) {
      throw new UserFacingError(ERRORS.emailRequired)
    }
    await requestEmailCode(email)
  }

  const handleResendOtp = async () => {
    if (resendCountdown > 0 || requestRef.current) {
      return
    }
    requestRef.current = true
    setLoading(true)
    setMessage(null)
    try {
      await requestOtp()
      setResendCountdown(OTP_RESEND_SECONDS)
      setMessage({ type: 'success', text: '验证码已重新发送。' })
    } catch (error) {
      setMessage({ type: 'error', text: authErrorMessage(error) })
    } finally {
      requestRef.current = false
      setLoading(false)
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (requestRef.current || sessionLoading || !isAuthEnabled) return

    requestRef.current = true
    setLoading(true)
    setMessage(null)

    try {
      if (mode === 'login') {
        await signIn(email, password)
        setPassword('')
        return
      }

      if (mode === 'signup') {
        if (!realName.trim()) throw new UserFacingError(ERRORS.realNameRequired)
        if (!nickname.trim()) throw new UserFacingError(ERRORS.nicknameRequired)
        if (password.length < 6) throw new UserFacingError(ERRORS.passwordTooShort)
        if (password !== confirmPassword) throw new UserFacingError(ERRORS.passwordMismatch)

        const data = await signUp(email, password, nickname, realName)
        setPassword('')
        setConfirmPassword('')
        if (data.session) return
        setMessage({
          type: 'success',
          text: '注册请求已提交。请查看邮箱，按邮件提示完成注册。',
        })
        return
      }

      if (mode === 'otp') {
        if (!otpSent) {
          await requestOtp()
          setOtpSent(true)
          setResendCountdown(OTP_RESEND_SECONDS)
          setMessage({
            type: 'success',
            text: '请填写邮件里的 6 位验证码。',
          })
          return
        }
        if (!otpCode.trim()) {
          throw new UserFacingError(ERRORS.otpCodeRequired)
        }
        await verifyEmailCode(email, otpCode)
        setOtpCode('')
        return
      }

      // mode === 'forgot'
      if (!email.trim()) {
        throw new UserFacingError(ERRORS.emailRequired)
      }

      await requestPasswordReset(email, window.location.origin)
      setMessage({
        type: 'success',
        text: '请打开邮件里的链接，重新设置密码。',
      })
    } catch (error) {
      setMessage({ type: 'error', text: authErrorMessage(error) })
    } finally {
      requestRef.current = false
      setLoading(false)
    }
  }

  const submitLabel = mode === 'otp'
    ? (otpSent
        ? (loading ? copy.verifying : copy.verify)
        : (loading ? copy.submitting : copy.submit))
    : (loading ? copy.submitting : copy.submit)

  if (!returnTo && !(forgot && mode === 'forgot') && user && !sessionLoading && !sessionError) {
    return (
      <article className="page-column login-page lgn" data-page-ready={!sessionLoading}>
        <header className="lgn-masthead">
          <p className="page-kicker" lang="fr">Connecté · 已登录</p>
          <h1 className="lgn-title" lang="fr">Bienvenue</h1>
        </header>
        <div className="lgn-dest">
          <Link to="/lecture" className="text-action" lang="fr">Lecture&nbsp;&nbsp;→</Link>
          <Link to="/" className="text-action" lang="fr">Accueil&nbsp;&nbsp;→</Link>
        </div>
        <p className="status-line">
          <button type="button" className="text-button" onClick={signOut} disabled={signingOut}>{signingOut ? '退出中…' : '退出并重新登录'}</button>
        </p>
        {signOutError ? <p className="status-line is-error" role="status">{signOutError}</p> : null}
      </article>
    )
  }

  return (
    <article className="page-column login-page lgn lgn-with-nav lgn-modes" data-page-ready={!sessionLoading}>
      <PageNav to={returnTo || '/'} label={returnTo ? '← Correspondance' : '← Accueil'} onBack={onBack} />
      <header className="lgn-masthead">
        <h1 className={mode === 'forgot' ? 'lgn-title lgn-reset-title' : 'lgn-title'} lang="fr">
          {TITLES[mode]}
        </h1>
        <p className="lgn-summary">
          <span aria-hidden="true">{COPY.login.summary}</span>
          {copy.summary && <span>{copy.summary}</span>}
        </p>
      </header>

      <AuthStatus />
      {!isAuthEnabled ? <p className="status-line">登录服务尚未启用。</p> : null}
      <section className="login-section">
        <LoginTabs mode={mode} aux={aux} disabled={loading || sessionLoading} onChange={switchMode} />

        <form ref={form} className="editorial-form login-form login-mode-form" onSubmit={handleSubmit}>
          <div className="login-fields">
            {mode === 'signup' && <div className="login-field-stack">
              <input
                disabled={loading}
                value={realName}
                onChange={(event) => setRealName(event.target.value)}
                required
                placeholder="真实姓名 · Nom"
                aria-label="真实姓名"
              />
              <input
                disabled={loading}
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                required
                placeholder="昵称 · Pseudo"
                aria-label="昵称"
              />
            </div>}
          </div>

          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            disabled={loading || (mode === 'otp' && otpSent)}
            autoComplete="email"
            placeholder="Adresse e-mail"
            aria-label="邮箱"
          />

          <div className="login-fields">
            {(mode === 'login' || mode === 'signup') && <div className="login-field-stack">
              <PasswordField
                label=""
                placeholder="Mot de passe"
                disabled={loading}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </div>}
          </div>

          <div className="login-fields">
            {mode === 'signup' && <div className="login-field-stack">
              <PasswordField
                label=""
                placeholder="确认密码 · Confirmer"
                disabled={loading}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                autoComplete="new-password"
              />
            </div>}
          </div>

          <div className="login-fields">
            {mode === 'otp' && otpSent && <div className="login-field-stack">
              <input
                disabled={loading}
                value={otpCode}
                onChange={(event) => setOtpCode(event.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                placeholder="验证码 · Code"
                aria-label="验证码"
              />
              <div className="editorial-actions">
                <button type="button" className="text-button" onClick={handleResendOtp} disabled={loading || resendCountdown > 0}>
                  {resendCountdown > 0
                    ? `${resendCountdown} 秒后可重新发送`
                    : '重新发送 · Renvoyer'}
                </button>
              </div>
            </div>}
          </div>

          <div className="editorial-actions login-submit">
            <button type="submit" className="text-action lgn-submit" disabled={loading || sessionLoading || !isAuthEnabled}>
              {submitLabel}
            </button>
          </div>
          {message ? <p className={`status-line ${message.type === 'error' ? 'is-error' : 'is-success'}`}>{message.text}</p> : null}
        </form>
      </section>
    </article>
  )
}
