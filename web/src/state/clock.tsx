import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

// One shared 1-second tick for every live number on the page.
const ClockContext = createContext<number>(Math.floor(Date.now() / 1000));

export function ClockProvider({ children }: { children: ReactNode }) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return <ClockContext.Provider value={now}>{children}</ClockContext.Provider>;
}

/** Local unix time in seconds, updated once per second. */
export const useNow = () => useContext(ClockContext);
