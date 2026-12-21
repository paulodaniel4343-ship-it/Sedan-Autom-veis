import { useEffect, useState, type ReactNode } from 'react'
import { onIdTokenChanged, signOut, type User } from 'firebase/auth'
import { doc, onSnapshot } from 'firebase/firestore'
import { CarFront, LogOut, MessageCircle, Settings2 } from 'lucide-react'
import { auth, db } from './firebase'
import type { TeamRole } from './types'
import HomePage from './components/HomePage'
import ChatPage from './components/ChatPage'
import LoginPage from './components/LoginPage'
import LeadsPage from './components/LeadsPage'
import AdminPage from './components/AdminPage'
import VehicleDetailPage from './components/VehicleDetailPage'

const currentYear = new Date().getFullYear()
type AdminAccess = 'checking' | 'allowed' | 'activation-required' | 'email-unverified' | 'denied' | 'error'

function isTeamRole(value: unknown): value is TeamRole {
  return value === 'owner' || value === 'manager' || value === 'staff'
}

function usePathname() {
  const route = () => `${window.location.pathname}${window.location.search}`
  const [currentRoute, setCurrentRoute] = useState(route)

  useEffect(() => {
    const onPopState = () => setCurrentRoute(route())
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  return {
    pathname: currentRoute.split('?')[0],
    navigate(path: string) {
      if (path === route()) return
      window.history.pushState(null, '', path)
      setCurrentRoute(path)
      window.scrollTo({ top: 0, behavior: 'auto' })
    },
  }
}

export default function App() {
  const { pathname, navigate } = usePathname()
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(!auth)
  const [adminAccess, setAdminAccess] = useState<AdminAccess>(auth ? 'checking' : 'denied')
  const [adminAccessError, setAdminAccessError] = useState('')
  const [teamRole, setTeamRole] = useState<TeamRole | null>(null)

  useEffect(() => {
    if (!auth) return
    let active = true
    let lookup = 0
    let unsubscribeProfile: (() => void) | undefined
    let unsubscribeDevice: (() => void) | undefined
    const unsubscribe = onIdTokenChanged(auth, (nextUser) => {
      const currentLookup = ++lookup
      unsubscribeProfile?.()
      unsubscribeDevice?.()
      unsubscribeProfile = undefined
      unsubscribeDevice = undefined
      setUser(nextUser)
      setTeamRole(null)
      setAuthReady(true)
      setAdminAccessError('')
      if (!nextUser || nextUser.isAnonymous || !db) {
        setAdminAccess('denied')
        return
      }
      const database = db
      if (!nextUser.emailVerified) {
        setAdminAccess('email-unverified')
        return
      }

      setAdminAccess('checking')
      void nextUser.getIdTokenResult().then((token) => {
        if (!active || currentLookup !== lookup) return
        const role = token.claims.teamRole
        const deviceHash = token.claims.teamDevice
        if (!isTeamRole(role) || typeof deviceHash !== 'string') {
          setAdminAccess('activation-required')
          return
        }

        setTeamRole(role)
        unsubscribeProfile = onSnapshot(doc(database, 'users', nextUser.uid), (profile) => {
          if (!active || currentLookup !== lookup) return
          if (profile.data()?.role !== role) {
            unsubscribeDevice?.()
            unsubscribeDevice = undefined
            setAdminAccess('denied')
            setAdminAccessError('O papel desta conta mudou. Entre novamente para atualizar a sessão.')
            return
          }
          if (unsubscribeDevice) return
          unsubscribeDevice = onSnapshot(doc(database, 'users', nextUser.uid, 'devices', deviceHash), (device) => {
            if (!active || currentLookup !== lookup) return
            const data = device.data()
            if (data?.active === true && data.role === role) {
              setAdminAccess('allowed')
              setAdminAccessError('')
            } else {
              setAdminAccess('denied')
              setAdminAccessError('A ativação deste dispositivo foi revogada.')
            }
          }, (reason: Error) => {
            if (!active || currentLookup !== lookup) return
            setAdminAccess('error')
            setAdminAccessError(reason.message || 'Não foi possível verificar este dispositivo.')
          })
        }, (reason: Error) => {
          if (!active || currentLookup !== lookup) return
          setAdminAccess('error')
          setAdminAccessError(reason.message || 'Não foi possível verificar o papel desta conta.')
        })
      }).catch((reason: unknown) => {
        if (!active || currentLookup !== lookup) return
        setAdminAccess('error')
        setAdminAccessError(reason instanceof Error ? reason.message : 'Não foi possível validar a sessão da equipe.')
      })
    })
    return () => {
      active = false
      unsubscribeProfile?.()
      unsubscribeDevice?.()
      unsubscribe()
    }
  }, [])

  function link(path: string, label: ReactNode, className = '') {
    return (
      <a
        className={className}
        href={path}
        onClick={(event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return
          event.preventDefault()
          navigate(path)
        }}
      >
        {label}
      </a>
    )
  }

  const navigateTo = navigate
  const detailMatch = pathname.match(/^\/veiculo\/([^/]+)$/)
  const isAdminRoute = pathname === '/admin' || pathname === '/leads'
  function signOutUnauthorizedUser() {
    if (!auth) return
    void signOut(auth).catch((reason: unknown) => {
      setAdminAccessError(reason instanceof Error ? reason.message : 'Não foi possível encerrar a sessão.')
    })
  }

  const protectedPage = () => {
    if (!authReady || adminAccess === 'checking') {
      return <div className="page-loading" aria-label="Verificando acesso administrativo" />
    }
    if (adminAccess === 'allowed') {
      return pathname === '/leads'
        ? teamRole === 'staff'
          ? <AdminPage key={teamRole} onNavigate={navigateTo} role="staff" />
          : <LeadsPage onNavigate={navigateTo} />
        : <AdminPage key={teamRole} onNavigate={navigateTo} role={teamRole ?? 'staff'} />
    }
    if (!user || user.isAnonymous || adminAccess === 'activation-required' || adminAccess === 'email-unverified') {
      return <LoginPage onNavigate={navigateTo} protectedRoute />
    }
    return (
      <main className="admin-access-denied">
        <section>
          <span className="section-kicker">ACESSO RESTRITO</span>
          <h1>Esta conta não tem acesso ao painel.</h1>
          <p>{adminAccessError || 'Esta conta ou dispositivo não tem autorização para acessar o painel.'}</p>
          <button className="primary-button" type="button" onClick={signOutUnauthorizedUser}><LogOut size={17} /> Sair da conta</button>
        </section>
      </main>
    )
  }

  let page
  if (detailMatch) {
    page = <VehicleDetailPage vehicleId={decodeURIComponent(detailMatch[1])} onNavigate={navigateTo} />
  } else if (pathname === '/chat') {
    page = authReady
      ? <ChatPage user={user} onNavigate={navigateTo} />
      : <div className="page-loading" aria-label="Carregando atendimento" />
  } else if (pathname === '/login') {
    page = <LoginPage onNavigate={navigateTo} />
  } else if (isAdminRoute) {
    page = protectedPage()
  } else {
    page = <HomePage onNavigate={navigateTo} />
  }

  return (
    <>
      {page}
      <footer className="site-footer">
        <div className="footer-inner">
          <div className="footer-brand">
            <img src="/assets/sedan-logo.gif" alt="Sedan Automóveis" />
            <span>Seu próximo carro começa aqui.</span>
          </div>
          <div className="footer-links">
            {link('/', <><CarFront size={16} /> Estoque</>, 'footer-link')}
            {link('/chat', <><MessageCircle size={16} /> Atendimento</>, 'footer-link')}
            {link('/admin', <><Settings2 size={16} /> Painel do lojista</>, 'footer-link')}
          </div>
          <p>© {currentYear} Sedan Automóveis</p>
        </div>
      </footer>
    </>
  )
}
