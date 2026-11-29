import { useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, CalendarDays, Check, Eye, EyeOff, Film, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react';
import { bmsApi } from '../services/bmsApi';
import { BASE_URL } from '../services/api/client';
import type { UserSession } from '../context/PreferencesContext';
import { useToast } from '../context/ToastContext';
import '../styles/login.css';

const quickAccounts = [
  { label: 'Administración', description: 'Usuarios y auditoría', username: 'admin', icon: ShieldCheck },
  { label: 'Programación', description: 'Parrilla y pautas', username: 'programador', icon: CalendarDays },
  { label: 'Contenidos', description: 'Archivos y calidad', username: 'contenidos', icon: Film },
] as const;

type QuickAccount = (typeof quickAccounts)[number];
type QuickPasswords = Partial<Record<QuickAccount['username'], string>>;
const quickAccessKey = 'canal11_presentation_access';

function initialQuickPasswords(): QuickPasswords {
  const presentation = new URLSearchParams(window.location.hash.slice(1)).get('acceso');
  if (presentation) {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    try {
      const data = JSON.parse(atob(presentation.replace(/-/g, '+').replace(/_/g, '/')));
      if (quickAccounts.every(({ username }) => typeof data[username] === 'string' && data[username])) {
        try {
          sessionStorage.setItem(quickAccessKey, JSON.stringify(data));
        } catch {
          // The presentation link also works without browser storage.
        }
        return data;
      }
    } catch {
      // Ignore malformed presentation links.
    }
  }
  try {
    const saved = sessionStorage.getItem(quickAccessKey);
    if (saved) return JSON.parse(saved) ?? {};
  } catch {
    // Manual login remains available when browser storage is blocked.
  }
  return import.meta.env.DEV ? { admin: 'admin123', programador: 'prog123', contenidos: 'cont123' } : {};
}

export function LoginModal({ onLoginSuccess }: { onLoginSuccess: (user: UserSession) => void }) {
  const notify = useToast();
  const [selectedRole, setSelectedRole] = useState('');
  const [quickPasswords] = useState(initialQuickPasswords);
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const fillAccount = async (account: QuickAccount) => {
    const saved = quickPasswords[account.username] ?? '';
    setSelectedRole(account.username);
    setLogin(account.username);
    setPassword(saved);
    setShowPassword(false);
    setError('');
    if (saved || window.location.protocol !== 'https:') return;

    setLoading(true);
    try {
      const response = await fetch(`${BASE_URL}/auth/presentacion/${account.username}`, { cache: 'no-store' });
      if (response.ok) {
        const credentials = await response.json();
        if (typeof credentials.password === 'string') setPassword(credentials.password);
      }
    } catch {
      setError('No se pudo cargar el acceso rápido. Puedes escribir la contraseña.');
    } finally {
      setLoading(false);
    }
  };

  const editCredentials = () => {
    setSelectedRole('');
    setError('');
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);

    try {
      const result = await bmsApi.login(login.trim(), password);
      if (!result.success) {
        const message = result.message || 'Revisa el usuario y la contraseña.';
        setError(message);
        notify(message, 'error');
        return;
      }

      localStorage.setItem('playout_token', result.token);
      localStorage.setItem('playout_user', JSON.stringify(result.usuario));
      onLoginSuccess(result.usuario);
      notify('Sesión iniciada.');
    } catch {
      const message = 'No se pudo conectar con Canal 11. Intenta de nuevo.';
      setError(message);
      notify(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="operations-login">
      <section className="login-card login-card-with-demo" aria-labelledby="login-title">
        <header className="login-heading">
          <span className="login-mark"><LockKeyhole size={21} aria-hidden="true" /></span>
          <div>
            <h1 id="login-title">Iniciar sesión</h1>
            <p>Accede al sistema de emisión de Canal 11.</p>
          </div>
        </header>

          <fieldset className="login-demo" disabled={loading}>
            <legend>Acceso rápido</legend>
            <p>Elige un rol para completar los campos.</p>
            {quickAccounts.map(account => {
              const Icon = account.icon;
              const active = selectedRole === account.username;
              return (
                <button key={account.username} type="button" className="login-role" aria-pressed={active}
                  onClick={() => fillAccount(account)}>
                  <Icon size={18} aria-hidden="true" />
                  <span><strong>{account.label}</strong><small>{account.description}</small></span>
                  {active && <Check size={16} aria-hidden="true" />}
                </button>
              );
            })}
          </fieldset>

        <form className="login-form" onSubmit={handleSubmit} aria-busy={loading}>
          <fieldset disabled={loading}>
            <label htmlFor="login-user">Usuario o correo</label>
            <div className="login-field">
              <UserRound size={17} aria-hidden="true" />
              <input id="login-user" name="username" type="text" autoComplete="username" autoCapitalize="none"
                spellCheck={false} value={login} onChange={event => { setLogin(event.target.value); editCredentials(); }}
                required />
            </div>

            <label htmlFor="login-password">Contraseña</label>
            <div className="login-field">
              <LockKeyhole size={17} aria-hidden="true" />
              <input id="login-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password"
                value={password} onChange={event => { setPassword(event.target.value); editCredentials(); }} required />
              <button type="button" className="login-reveal" onClick={() => setShowPassword(previous => !previous)}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}>
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            {error && <p className="login-error" role="alert"><AlertCircle size={17} aria-hidden="true" /> {error}</p>}

            <button type="submit" className="login-submit" disabled={!login.trim() || !password}>
              {loading ? 'Ingresando…' : 'Entrar al Playout'} <ArrowRight size={18} aria-hidden="true" />
            </button>
          </fieldset>
        </form>
      </section>
    </div>
  );
}
