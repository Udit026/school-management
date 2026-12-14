import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api';

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: !!getToken(), me: null });

  const refresh = useCallback(async () => {
    if (!getToken()) { setState({ loading: false, me: null }); return null; }
    try {
      const me = await api.get('/auth/me');
      setState({ loading: false, me });
      return me;
    } catch {
      setToken(null);
      setState({ loading: false, me: null });
      return null;
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const login = async (username, password) => {
    const { token } = await api.post('/auth/login', { username, password });
    setToken(token);
    return refresh();
  };
  const logout = () => { setToken(null); setState({ loading: false, me: null }); };

  const can = (module, edit = false) => {
    const p = state.me?.permissions?.[module];
    if (!p) return false;
    return edit ? p.edit : p.view;
  };

  // is a module part of this school's plan (chosen by the Super Admin)?
  const moduleOn = (key) => { const list = state.me?.school?.modules; return !list || list.includes(key); };

  return <AuthCtx.Provider value={{ ...state, user: state.me?.user, academicYear: state.me?.school?.academic_year || '', login, logout, refresh, can, moduleOn }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
