import { jsx as _jsx } from "react/jsx-runtime";
import { createContext, useContext, useEffect, useState } from 'react';
// One shared 1-second tick for every live number on the page.
const ClockContext = createContext(Math.floor(Date.now() / 1000));
export function ClockProvider({ children }) {
    const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
    useEffect(() => {
        const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
        return () => clearInterval(id);
    }, []);
    return _jsx(ClockContext.Provider, { value: now, children: children });
}
/** Local unix time in seconds, updated once per second. */
export const useNow = () => useContext(ClockContext);
