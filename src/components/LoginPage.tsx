import { useState, type FormEvent } from 'react'
import {
  createUserWithEmailAndPassword,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth'
import { ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, LockKeyhole, Mail, ShieldCheck } from 'lucide-react'
import { auth, firebaseConfigured } from '../firebase'
import { getTeamDeviceId, requestTeamSession } from '../lib/teamAccess'
import { ErrorMessage, FirebaseSetupNotice } from './StatusMessage'

export default function LoginPage({
  onNavigate,
  protectedRoute = false,
}: {
  onNavigate: (path: string) => void
  protectedRoute?: boolean
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [activationCode, setActivationCode] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!auth) {
      setError('Configure o Firebase antes de autenticar usuários.')
      return
    }

    setLoading(true)
    setError('')
    setMessage('')
    try {
      if (mode === 'register') {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password)
        if (name.trim()) await updateProfile(credential.user, { displayName: name.trim() })
        await sendEmailVerification(credential.user)
        setPassword('')
        setMode('login')
        setMessage('Conta criada. Confirme seu e-mail pelo link enviado e depois entre com seu código de ativação.')
      } else {
        const credential = await signInWithEmailAndPassword(auth, email.trim(), password)
        await reload(credential.user)
        if (!credential.user.emailVerified) {
          await sendEmailVerification(credential.user)
          setError('Confirme seu e-mail pelo link enviado antes de ativar este dispositivo.')
          return
        }

        const deviceId = getTeamDeviceId()
        let customToken = await requestTeamSession(credential.user, deviceId, '/api/team/restore')
        if (!customToken) {
          if (!activationCode.trim()) {
            setError('Este dispositivo ainda não foi ativado. Informe o código de ativação para continuar.')
            return
          }
          customToken = await requestTeamSession(credential.user, deviceId, '/api/team/activate', activationCode.trim())
        }
        if (!customToken) throw new Error('Não foi possível ativar este dispositivo.')
        await signInWithCustomToken(auth, customToken)
        setActivationCode('')
        onNavigate('/admin')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível concluir o acesso.')
    } finally {
      setLoading(false)
    }
  }

  async function resetPassword() {
    if (!auth || !email.trim()) {
      setError('Informe seu e-mail para receber o link de redefinição.')
      return
    }
    setLoading(true)
    setError('')
    try {
      await sendPasswordResetEmail(auth, email.trim())
      setMessage('Enviamos um link de redefinição para o seu e-mail.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível enviar o e-mail.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-aside">
        <button className="auth-back" type="button" onClick={() => onNavigate('/')}><ArrowLeft size={17} /> Voltar à vitrine</button>
        <img className="auth-logo" src="/assets/sedan-logo.gif" alt="Sedan Automóveis" />
        <div className="auth-aside-copy">
          <span className="section-kicker">ÁREA DO LOJISTA</span>
          <h1>Seu estoque e seus clientes <span>em um só lugar.</span></h1>
          <p>Acesso por conta verificada e código de ativação protegido pelo servidor.</p>
        </div>
        <div className="auth-aside-foot"><ShieldCheck size={18} /> Seus dados protegidos com Firebase Authentication</div>
      </section>
      <section className="auth-main">
        <div className="auth-card">
          <div className="auth-mobile-logo"><img src="/assets/sedan-logo.gif" alt="Sedan Automóveis" /><button className="icon-button" type="button" onClick={() => onNavigate('/')} aria-label="Voltar à vitrine"><ArrowLeft /></button></div>
          <span className="section-kicker">{protectedRoute ? 'ACESSO RESTRITO' : 'BEM-VINDO DE VOLTA'}</span>
          <h2>{protectedRoute ? 'Entre para continuar' : mode === 'login' ? 'Acesse sua conta' : 'Crie seu acesso'}</h2>
          <p className="auth-description">{protectedRoute ? 'O estoque, os leads e as conversas são exclusivos para a equipe autorizada da loja.' : 'Acesso da equipe protegido por e-mail confirmado e código de ativação.'}</p>
          {protectedRoute && <div className="protected-notice"><LockKeyhole size={17} /> O código é solicitado uma vez em cada dispositivo.</div>}
          {!firebaseConfigured && <FirebaseSetupNotice />}
          {error && <ErrorMessage message={error} />}
          {message && <div className="success-message" role="status">{message}</div>}
          <div className="auth-tabs" role="tablist" aria-label="Tipo de acesso">
            <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError('') }}>Entrar</button>
            <button type="button" role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setError('') }}>Criar conta</button>
          </div>
          <form className="auth-form" onSubmit={submit}>
            {mode === 'register' && <label>Nome completo<div className="field-wrap"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Como podemos chamar você?" autoComplete="name" required /><KeyRound size={17} /></div></label>}
            <label>E-mail<div className="field-wrap"><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="voce@loja.com.br" autoComplete="email" required /><Mail size={17} /></div></label>
            <label>Senha<div className="field-wrap"><input type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Mínimo de 6 caracteres" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={6} required /><button className="field-action" type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
            {mode === 'login' && <label>Código de ativação <span className="activation-hint">(somente neste dispositivo na primeira entrada)</span><div className="field-wrap"><input value={activationCode} onChange={(event) => setActivationCode(event.target.value)} placeholder="Informe o código se este dispositivo for novo" autoComplete="off" /><LockKeyhole size={17} /></div></label>}
            {mode === 'login' && <button className="forgot-password" type="button" onClick={resetPassword}>Esqueci minha senha</button>}
            <button className="primary-button auth-submit" type="submit" disabled={loading || !firebaseConfigured}>{loading ? 'Aguarde...' : mode === 'login' ? 'Entrar no painel' : 'Criar conta'} <ArrowRight size={17} /></button>
          </form>
          <p className="auth-footnote">Ao continuar, você concorda com os termos e a política de privacidade da Sedan Automóveis.</p>
        </div>
      </section>
    </main>
  )
}
