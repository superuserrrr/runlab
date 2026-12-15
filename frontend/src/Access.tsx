import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { KeyRound } from 'lucide-react'
import { Notice } from './Dashboard'
import { api } from './types'

interface Session {
  enabled: boolean
  authenticated: boolean
}

export function AccessGate({ dark, children }: { dark: boolean; children: (logout?: () => void) => ReactNode }) {
  const [session, setSession] = useState<Session>()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    let active = true
    api<Session>('/auth').then(state => { if (active) setSession(state) })
      .catch(error => { if (active) setError(error.message) })
    const expire = () => {
      setSession({ enabled: true, authenticated: false })
      setError('La sesión ha caducado. Introduce de nuevo la contraseña.')
    }
    window.addEventListener('runlab-session-expired', expire)
    return () => { active = false; window.removeEventListener('runlab-session-expired', expire) }
  }, [dark])

  async function login(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const state = await api<Session>('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }) })
      setPassword('')
      setSession(state)
    } catch (error) {
      setError((error as Error).message)
    } finally { setBusy(false) }
  }

  async function logout() {
    setError('')
    try { setSession(await api<Session>('/auth/logout', { method: 'POST' })) }
    catch (error) { setError((error as Error).message) }
  }

  if (session?.authenticated) return <>
    {error && <div className="access-error"><Notice message={error} error /></div>}
    {children(session.enabled ? logout : undefined)}
  </>

  return <main className="access-page">
    <section className="card access-card">
      <div className="brand"><img src="/runlab.svg" alt="" width="38" height="38" /><span>run<span>lab</span></span></div>
      <h1>Tu espacio de carrera</h1>
      {session ? <form className="stack" onSubmit={login}>
        <label>Contraseña<input type="password" autoComplete="current-password" required autoFocus
          value={password} onChange={event => setPassword(event.target.value)} /></label>
        {error && <Notice message={error} error />}
        <button type="submit" className="btn primary" disabled={busy}><KeyRound size={15} />{busy ? 'Comprobando…' : 'Entrar'}</button>
      </form> : error ? <><Notice message={error} error /><button className="btn" onClick={() => location.reload()}>Volver a intentar</button></>
        : <p className="muted" role="status">Conectando con RunLab…</p>}
    </section>
  </main>
}
