import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Link } from '../router';
import { Empty } from './ui';
export function NotFound({ path }) {
    return (_jsx("div", { className: "wrap section", children: _jsxs(Empty, { title: "Page not found", action: _jsx(Link, { to: "/", className: "btn plain", children: "Home" }), children: ["There is nothing at ", path.slice(0, 80), "."] }) }));
}
