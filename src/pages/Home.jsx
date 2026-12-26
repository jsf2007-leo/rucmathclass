import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/useAuth'
import { signIn, authErrorMessage } from '../lib/authBackend'
import AuthStatus from '../components/AuthStatus'
import PageControls from '../components/PageControls'
import { useDailyContent } from '../hooks/useDailyContent'
import PortraitWall from '../components/PortraitWall'
import { prefetchPage } from '../routes/pageLoaders'
import { resourceCategories } from '../data/resourceCatalog'
import { usePageFlip } from '../hooks/usePageFlip'
import { weatherInkFor } from '../lib/weatherCanvas'
import { useHomeWeather } from '../hooks/useHomeWeather'
import { useCoverAtmosphere } from '../hooks/useCoverAtmosphere'
import { useConnexionTransition } from '../hooks/useConnexionTransition'
import { flipNavigation } from '../lib/flipNav'
import { normalizeRoutePath } from '../lib/routePath'

// 未登录时共五页。登录后在书架和引语之间增加答疑页。
// 末页展开的登录表单不另占页码。排版见 styles/magazine.css。
const SIDES_BASE = ['none', 'right', 'left', 'top', 'bottom']
const SIDES_FULL = ['none', 'right', 'left', 'top', 'left', 'bottom']
// 从栏目返回首页时，留在刚才翻开的那一页。
const returnPageFor = (from, hasAssistant) => ({
  '/lecture': 1,
  '/resources': 3,
  '/assistant': hasAssistant ? 4 : 1,
  '/login': hasAssistant ? 5 : 4,
}[from] ?? 0)
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII']

function getEditionDateLabel() {
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Asia/Shanghai',
    month: 'long',
    day: 'numeric',
  }).format(new Date())
}

export default function Home({ visit }) {
  const navigate = useNavigate()
  const { user, signOut, isAuthEnabled, loading: sessionLoading, error: sessionError, signingOut, signOutError } = useAuth()
  const weather = useHomeWeather()
  const hasAssistant = Boolean(user)
  // 站内返回:按来路直落对应页,整册从左侧翻入(反向对称)。
  const [entry] = useState(() => {
    const previous = visit.previous
    const connexion = previous && normalizeRoutePath(previous.pathname) === '/login' &&
      new URLSearchParams(previous.search).get('aux') === '1' && !user
    const from = connexion ? '/login' : visit.flip?.from
    return { connexion, from, page: from ? returnPageFor(from, Boolean(user)) : 0 }
  })

  const [fromPublicHeader] = useState(() => visit.previous && normalizeRoutePath(visit.previous.pathname) === '/404')
  const [coverReady, setCoverReady] = useState(!fromPublicHeader)
  const revealCover = useCallback(() => setCoverReady(true), [])

  // 登录表单在末页原地展开。
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const [authError, setAuthError] = useState('')
  const authAttempt = useRef(0)
  const authPending = useRef(false)
  useEffect(() => {
    authAttempt.current += 1
    authPending.current = false
    setEmail('')
    setPassword('')
    setAuthError('')
    setAuthLoading(false)
    return () => { authAttempt.current += 1 }
  }, [user?.id])

  const canvasRef = useRef(null)
  const coverContentRef = useRef(null)
  const paroleRef = useRef(null)
  const loginRef = useRef(null)
  const { connexionOpen, splitParole } = useConnexionTransition({ paroleRef, loginRef, userId: user?.id, initialOpen: entry.connexion })

  const corIdx = 4
  const paroleIdx = hasAssistant ? 5 : 4
  const pageCount = hasAssistant ? 6 : 5
  const { page, next, prev, jumpTo, setPageEl } = usePageFlip({
    count: pageCount,
    sides: hasAssistant ? SIDES_FULL : SIDES_BASE,
    durationMs: 900,
    enabled: !connexionOpen,
    initialPage: entry.page,
  })

  // 登录态迁移时页序移位:登录(auth 迟到水合)→ Correspondance 插入 04 之后,
  // 当前页与来路直跳校正;登出 → 收回一页,越界收敛到 Parole。全部无动画直跳。
  const hasAssistantRef = useRef(hasAssistant)
  useEffect(() => {
    const had = hasAssistantRef.current
    hasAssistantRef.current = hasAssistant
    if (hasAssistant && !had) {
      if (entry.from === '/assistant' && page < corIdx) jumpTo(corIdx)
      else if (page >= corIdx) jumpTo(page + 1)
    } else if (!hasAssistant && had && page > 4) {
      jumpTo(4)
    }
  }, [hasAssistant, page, entry.from, jumpTo])

  const { theorem: dailyTheorem, parole } = useDailyContent()
  const editionDateLabel = getEditionDateLabel()
  const coverInk = weatherInkFor(weather)

  useCoverAtmosphere({ weather, page, canvasRef, contentRef: coverContentRef })

  // 站内衔接:立即跳转,由目标页翻入盖上来——不翻出当前页,
  // 否则会先露出底下的肖像墙再切换(用户:不利落)。
  const flipNavigate = useCallback((to) => {
    flipNavigation.mark('/', to)
    navigate(to)
  }, [navigate])

  const handleConnexion = useCallback(async (event) => {
    event.preventDefault()
    if (authPending.current || sessionLoading) return
    if (!isAuthEnabled) {
      setAuthError('站点尚未配置登录服务。')
      return
    }
    const attempt = ++authAttempt.current
    authPending.current = true
    setAuthLoading(true)
    setAuthError('')
    try {
      await signIn(email, password)
      if (attempt === authAttempt.current) setPassword('')
    } catch (error) {
      if (attempt === authAttempt.current) setAuthError(authErrorMessage(error))
    } finally {
      if (attempt === authAttempt.current) {
        authPending.current = false
        setAuthLoading(false)
      }
    }
  }, [email, password, sessionLoading, isAuthEnabled])

  const folio = `0${page + 1} — 0${pageCount}`

  return (
    <div className="mag" data-page-ready={coverReady || page !== 0}>
      {/* ── 01 封面:肖像长墙 ── */}
      <section ref={setPageEl(0)} className="mag-page mag-cover" style={{ zIndex: 10 }} aria-label="封面">
        <canvas ref={canvasRef} className="mag-weather" />
        <PortraitWall active={page === 0} onReady={fromPublicHeader ? revealCover : undefined} />
        <div className="mag-fade mag-fade-top" aria-hidden="true" />
        <div className="mag-fade mag-fade-bottom" aria-hidden="true" />
        {weather && (
          <div className="mag-cover-nav">
            <span className="mag-cover-weather" style={{ color: coverInk }}>
              {`Suzhou\u00A0${weather.temp}℃`}
            </span>
          </div>
        )}
        <div ref={coverContentRef} className="mag-cover-content" style={fromPublicHeader ? { opacity: 1 } : undefined}>
          <h1 className="mag-masthead">Math</h1>
          <div className="mag-edition">
            <span className="mag-edition-rule" aria-hidden="true" />
            <p lang="fr" style={{ color: 'rgba(111,103,94,0.75)' }}>{`Édition du ${editionDateLabel}`}</p>
            <span className="mag-edition-rule" aria-hidden="true" />
          </div>
        </div>
      </section>

      {/* ── 02 Lecture(引导页,全页无汉字) ── */}
      <section ref={setPageEl(1)} className="mag-page mag-vocab" style={{ zIndex: 11, transform: entry.page >= 1 ? 'none' : 'translateX(105%) rotate(2.2deg)' }} aria-label="Lecture">
        <div className="mag-vocab-inner">
          <div className="mag-rule" data-animate="" />
          <h2 className="mag-giant" lang="fr" data-animate="">Lecture</h2>
          <div className="mag-vocab-foot" data-animate="">
            <p className="mag-vocab-quote" lang="fr">Un texte par jour, lu jusqu’au bout.</p>
            <button
              type="button"
              className="text-action"
              lang="fr"
              onPointerEnter={() => prefetchPage('/lecture')}
              onFocus={() => prefetchPage('/lecture')}
              onClick={() => flipNavigate('/lecture')}
            >
              Entrer&nbsp;&nbsp;→
            </button>
          </div>
        </div>
      </section>

      {/* ── 03 Théorème：定理标题与公式 ── */}
      <section ref={setPageEl(2)} className="mag-page mag-theorem" style={{ zIndex: 12, transform: entry.page >= 2 ? 'none' : 'translateX(-105%) rotate(-2.2deg)' }} aria-label="每日定理">
        <div className="mag-scroll" data-flip-scroll="">
          <div className="mag-theorem-inner">
            <p className="mag-kicker" lang="fr" data-animate="">Rappel mathématique</p>
            <h2 className="mag-theorem-title" data-animate="">{dailyTheorem.title}</h2>
            <div
              className="mag-theorem-formula" data-horizontal-scroll=""
              data-animate=""
              dangerouslySetInnerHTML={{ __html: dailyTheorem.displayHtml }}
            />
          </div>
        </div>
      </section>

      {/* ── 04 Bibliothèque(六架书目) ── */}
      <section ref={setPageEl(3)} className="mag-page mag-biblio" style={{ zIndex: 13, transform: entry.page >= 3 ? 'none' : 'translateY(-105%) rotate(1.2deg)' }} aria-label="Bibliothèque">
        <div className="mag-biblio-inner">
          <p className="mag-kicker" lang="fr" data-animate="">Bibliothèque</p>
          <p className="mag-biblio-zh" data-animate="">资源与书目</p>
          <div className="mag-biblio-grid" data-animate="">
            {resourceCategories.map((category, index) => (
              <button
                key={category.label}
                type="button"
                className="mag-biblio-row"
                onPointerEnter={() => prefetchPage('/resources')}
                onFocus={() => prefetchPage('/resources')}
                onClick={() => flipNavigate(`/resources#shelf-${index + 1}`)}
              >
                <span className="mag-biblio-roman">{ROMAN[index]}</span>
                <span className="mag-biblio-label">{category.label}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ── 05 Correspondance(登录后才存在的一页;AI 答疑之门,镜像 02) ── */}
      {hasAssistant ? (
        <section
          ref={setPageEl(corIdx)}
          className="mag-page mag-cor"
          style={{ zIndex: 10 + corIdx, transform: entry.page >= corIdx ? 'none' : 'translateX(-105%) rotate(-2.2deg)' }}
          aria-label="Correspondance"
        >
          <div className="mag-vocab-inner mag-cor-inner">
            <div className="mag-rule" data-animate="" />
            <h2 className="mag-giant" lang="fr" data-animate="">Correspondance</h2>
            <div className="mag-vocab-foot" data-animate="">
              <button type="button" className="text-action" lang="fr" onPointerEnter={() => prefetchPage('/assistant')} onFocus={() => prefetchPage('/assistant')} onClick={() => flipNavigate('/assistant')}>
                Entrer&nbsp;&nbsp;→
              </button>
              <p className="mag-vocab-quote" lang="fr">Pose une question de maths ou de français — en chinois ou en français.</p>
            </div>
          </div>
        </section>
      ) : null}

      {/* ── 压卷 Parole(木色卡片页;登录后为 06) ── */}
      <section
        ref={(el) => { setPageEl(paroleIdx)(el); paroleRef.current = el }}
        className="mag-page mag-parole"
        style={{ zIndex: 10 + paroleIdx, transform: entry.page >= paroleIdx ? 'none' : 'translateY(105%) rotate(-1.2deg)' }}
        aria-label="Parole du jour"
      >
        <aside className="mag-parole-card" aria-label="Parole du jour">
          <p className="mag-parole-kicker" lang="fr" data-animate="">Parole du jour</p>
          <p className="mag-parole-text" lang="fr" data-animate="">{parole.text}</p>
          <p className="mag-parole-note" data-animate="">{parole.note}</p>
          <div className="mag-parole-rule" aria-hidden="true" />
          <p className="mag-parole-author" data-animate="">
            {parole.author}
            {parole.src ? ` · ${parole.src}` : ''}
          </p>
        </aside>
        <footer className="mag-parole-foot">
          {sessionLoading || sessionError ? <AuthStatus /> : user ? (
            <p>
              <button type="button" className="mag-parole-link" onClick={signOut} disabled={signingOut}>{signingOut ? '退出中…' : '退出登录'}</button>
            </p>
          ) : isAuthEnabled ? (
            <p>
              <button type="button" className="mag-parole-link" onClick={() => splitParole(true)}>
                Connexion · 登录
              </button>
            </p>
          ) : (
            <p><span>登录未启用</span></p>
          )}
          {signOutError ? <p className="mag-connexion-error" role="status">{signOutError}</p> : null}
        </footer>
      </section>

      {/* ── 末页内的登录表单 ── */}
      <section ref={loginRef} className="mag-page mag-connexion" aria-label="Connexion">
        <form className="mag-connexion-box" onSubmit={handleConnexion}>
          <h2 className="mag-connexion-title" lang="fr">Connexion</h2>
          {user ? (
            <>
              <p className="mag-connexion-done">Connecté · 已登录</p>
              <button type="button" className="text-action" onClick={() => splitParole(false)} lang="fr">
                Retour&nbsp;→
              </button>
            </>
          ) : (
            <>
              <input
                type="email"
                aria-label="邮箱"
                disabled={authLoading}
                className="mag-connexion-input"
                placeholder="Adresse e-mail"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
              <input
                type="password"
                aria-label="密码"
                disabled={authLoading}
                className="mag-connexion-input"
                placeholder="Mot de passe"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              {authError ? <p className="mag-connexion-error">{authError}</p> : null}
              <button type="submit" className="text-action mag-connexion-submit" disabled={authLoading || sessionLoading} lang="fr">
                {authLoading ? 'Connexion…' : 'Entrer'}
              </button>
              <button
                type="button"
                className="mag-connexion-more"
                disabled={authLoading}
                onClick={() => flipNavigate('/login?aux=1')}
              >
                注册 / 验证码 / 找回密码 →
              </button>
            </>
          )}
          {!user ? (
            <button type="button" className="mag-connexion-back" onClick={() => splitParole(false)} lang="fr">
              ← Retour
            </button>
          ) : null}
        </form>
      </section>

      {/* ── folio 与翻页钮(不翻的常驻层) ── */}
      <PageControls
        folio={folio} onPrevious={prev} onNext={next}
        previousDisabled={connexionOpen || page === 0}
        nextDisabled={connexionOpen || page === pageCount - 1}
      />
    </div>
  )
}
