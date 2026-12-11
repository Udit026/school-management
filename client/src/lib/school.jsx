import { createContext, useContext, useEffect, useState } from 'react';
import { api, detectSchool, setActiveSchool } from './api';
import { Loading } from './ui';
import SchoolPicker from '../pages/SchoolPicker';

const SchoolCtx = createContext({ school: null });
export const useSchool = () => useContext(SchoolCtx);

// Works out which school this browser belongs to before anything else is shown.
// Super Admin pages (/super) do not belong to any school.
export function SchoolProvider({ children }) {
  const isSuper = location.pathname.startsWith('/super');
  const [state, setState] = useState({ loading: !isSuper, school: null, error: null });

  useEffect(() => {
    if (isSuper) return;
    detectSchool();
    api.get('/public/tenant')
      .then((school) => { setActiveSchool(school.code); document.title = school.name; setState({ loading: false, school, error: null }); })
      .catch((error) => setState({ loading: false, school: null, error }));
  }, [isSuper]);

  if (isSuper) return <SchoolCtx.Provider value={{ school: null }}>{children}</SchoolCtx.Provider>;
  if (state.loading) return <Loading />;
  if (state.error) return <SchoolPicker error={state.error} />;
  return <SchoolCtx.Provider value={{ school: state.school, setSchool: (school) => setState((s) => ({ ...s, school })) }}>{children}</SchoolCtx.Provider>;
}
