// app.js
let CFG = null;
let configPromise = null;
function inferPublicBasePath() {
    const p = String(window.location.pathname || "/");
    // GitHub Pages project sites are normally /REPOSITORY/. Treat the first
    // path segment as the repository prefix. Custom domains and localhost use /.
    if (/github\.io$/i.test(window.location.hostname)) {
        const parts = p.split("/").filter(Boolean);
        const first = parts[0];
        return first ? `/${first}/` : "/";
    }
    return "/";
}
function getSiteBasePath() {
    const configured = String(CFG?.BASE_PATH || window.NEXORIA_CONFIG?.BASE_PATH || window.NEXORIA_ROUTE_BASE || "").trim();
    const current = String(window.location.pathname || "/");
    if (configured) {
        const normalized = configured.startsWith("/") ? configured : `/${configured}`;
        const candidate = normalized.endsWith("/") ? normalized : `${normalized}/`;
        if (current === candidate.slice(0, -1) || current.startsWith(candidate)) return candidate;
    }
    return inferPublicBasePath();
}
function getWebAssetRoot() {
    const explicit = String(window.NEXORIA_WEB_ASSET_ROOT || "").trim();
    if (explicit) return explicit.endsWith("/") ? explicit : `${explicit}/`;
    const src = [...document.scripts].map(s => s.src).find(src => /(?:\/website)?(?:\/site)?\/code\/app(?:\.min)?\.js(?:\?|$)/i.test(src));
    if (src) {
        try { return new URL("../", new URL(src, window.location.href)).pathname; } catch {}
    }
    const base = getSiteBasePath().replace(/\/+$/, "");
    return `${base || "/"}/`;
}
function normalizeWebAssetRoot() {
    let p = getWebAssetRoot().replace(/\/+$/, "");
    // The published GitHub Pages tree is now website/site itself.  Older
    // builds used /NEXORIA/site/...; keep that form readable when an old
    // cached page is encountered, but never manufacture a second /site.
    if (/\/website\/site$/i.test(p)) p = p.replace(/\/website\/site$/i, "");
    else if (/\/website$/i.test(p)) p = p.replace(/\/website$/i, "");
    return `${p || "/"}/`;
}
window.NEXORIA_SITE_BASE = getSiteBasePath();
window.NEXORIA_WEB_ASSET_ROOT = normalizeWebAssetRoot();

// Canonicalize malformed duplicated GitHub Pages repository prefixes such as
// /NEXORIA/NEXORIA/ back to the real project root /NEXORIA/. This can happen
// when an older 404/SPA fallback or bookmark prepends the repository name twice.
(function canonicalizeDuplicateRepoPath(){
    try {
        if (!/github\.io$/i.test(window.location.hostname)) return;
        const parts = String(window.location.pathname || "/").split("/").filter(Boolean);
        if (parts.length < 2 || parts[0].toLowerCase() !== parts[1].toLowerCase()) return;
        const repoBase = `/${parts[0]}`;
        const rest = parts.slice(2).join("/");
        const target = rest ? `${repoBase}/${rest}` : `${repoBase}/`;
        window.history.replaceState({}, "", `${target}${window.location.search || ""}${window.location.hash || ""}`);
    } catch {}
})();

// Canonicalize the former /NEXORIA/website/* public URLs to /NEXORIA/* so
// old bookmarks and OAuth callbacks land on the current GitHub Pages root.
(function canonicalizeLegacyWebsitePath(){
    try {
        if (!/github\.io$/i.test(window.location.hostname)) return;
        const parts = String(window.location.pathname || "/").split("/").filter(Boolean);
        if (parts.length < 2 || String(parts[1]).toLowerCase() !== "website") return;
        const repoBase = `/${parts[0]}`;
        const rest = parts.slice(2).join("/");
        const target = rest ? `${repoBase}/${rest}` : `${repoBase}/`;
        window.history.replaceState({}, "", `${target}${window.location.search || ""}${window.location.hash || ""}`);
        window.NEXORIA_SITE_BASE = `${repoBase}/`;
    } catch {}
})();

function siteAsset(path) {
    const base = normalizeWebAssetRoot().replace(/\/+$/, "");
    return `${base}/${String(path || "").replace(/^\/+/, "")}`;
}
const ASSET_VERSION = String(window.NEXORIA_ASSET_VERSION || "20261218.03");
function versionedAsset(url) { return `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(ASSET_VERSION)}`; }
function repoAsset(path) {
    let assetRoot = normalizeWebAssetRoot().replace(/\/+$/, "");
    assetRoot = assetRoot.replace(/\/website\/site$/i, "").replace(/\/site$/i, "");
    const base = assetRoot || "/";
    return `${base.replace(/\/+$/, "")}/${String(path || "").replace(/^\/+/, "")}`;
}
function normalizePublicRoutePath(value) {
    let raw = String(value || "/");
    try {
        const u = new URL(raw, window.location.origin);
        if (u.origin !== window.location.origin) return raw;
        raw = u.pathname + u.search + u.hash;
    } catch {}
    if (/github\.io$/i.test(window.location.hostname)) {
        const clean = raw.split(/[?#]/, 1)[0];
        const suffix = raw.slice(clean.length);
        const parts = clean.split("/").filter(Boolean);
        if (parts.length >= 2 && parts[0].toLowerCase() === parts[1].toLowerCase()) {
            const repo = `/${parts[0]}`;
            const rest = parts.slice(2).join("/");
            return `${repo}/${rest}${suffix}`.replace(/\/{2,}/g, "/");
        }
    }
    return raw;
}
function policyUrl(kind) {
    const base = getSiteBasePath().replace(/\/+$/, "");
    const page = String(kind || "").toLowerCase() === "privacy" ? "privacy" : "terms";
    return `${base}/${page}`;
}
// Safe module API is available before asynchronously loaded module assets arrive.
// This prevents first-render races from breaking the dashboard.
window.DC = window.DC || {};
window.DC.modules = Array.isArray(window.DC.modules) ? window.DC.modules : [];
window.DC.moduleDefaultOrder = Array.isArray(window.DC.moduleDefaultOrder) ? window.DC.moduleDefaultOrder : [];
if (typeof window.DC.getModule !== "function") window.DC.getModule = id => window.DC.modules.find(m => m.id === id);
if (typeof window.DC.registerModule !== "function") window.DC.registerModule = mod => {
    if (!mod || !mod.id || typeof mod.render !== "function") return;
    const i = window.DC.modules.findIndex(m => m.id === mod.id);
    if (i >= 0) window.DC.modules[i] = mod; else window.DC.modules.push(mod);
};
// The published config can lag behind the host (GitHub Pages deploy delay, or a stale copy at another path).
// Read it from GitHub Pages AND straight from the repository, then use whichever one the host wrote most recently
// (UPDATED_AT). If none of them carries a timestamp, GitHub Pages wins exactly as before.
async function fetchPublicConfigJson(extraQuery = "") {
    const pagesUrl = versionedAsset(siteAsset("data/config.json")) + extraQuery;
    const candidates = [{ url: pagesUrl, primary: true }];
    try {
        const host = location.hostname.toLowerCase();
        const repo = (getSiteBasePath().split("/").filter(Boolean)[0] || "");
        if (host.endsWith(".github.io") && repo) {
            const owner = host.replace(/\.github\.io$/, "");
            const stamp = `?t=${Date.now()}`;
            candidates.push({ url: `https://raw.githubusercontent.com/${owner}/${repo}/main/site/data/config.json${stamp}` });
        }
    } catch {}
    const results = await Promise.all(candidates.map(async c => {
        try {
            const r = await fetch(c.url, { cache: "no-store", signal: AbortSignal.timeout(c.primary ? 10000 : 6000) });
            if (!r.ok) return null;
            const data = await r.json();
            return data && typeof data === "object" && data.LOCAL_BOT_URL ? { data, primary: Boolean(c.primary), at: Date.parse(data.UPDATED_AT || "") || 0 } : null;
        } catch { return null; }
    }));
    const valid = results.filter(Boolean);
    if (!valid.length) return null;
    valid.sort((a, b) => (b.at - a.at) || (Number(b.primary) - Number(a.primary)));
    return valid[0].data;
}
async function loadPublicConfig() {
    if (CFG) return CFG;
    if (configPromise) return configPromise;
    const configUrl = versionedAsset(siteAsset("data/config.json"));
    configPromise = fetch(configUrl, { cache: "no-store", signal: AbortSignal.timeout(10000) })
        .then(async response => {
            if (!response.ok) throw new Error(`Could not load NEXORIA configuration (HTTP ${response.status}).`);
            let data = await response.json();
            try { const fresher = await fetchPublicConfigJson(); if (fresher && (Date.parse(fresher.UPDATED_AT || "") || 0) > (Date.parse(data?.UPDATED_AT || "") || 0)) data = fresher; } catch {}
            if (!data || typeof data !== "object") throw new Error("NEXORIA configuration is invalid.");
            CFG = data;
            window.NEXORIA_CONFIG = CFG;
            return CFG;
        })
        .catch(error => {
            configPromise = null;
            throw error;
        });
    return configPromise;
}

window.addEventListener("error", (e) => {
    console.error("[uncaught error]", e.message, "at", `${e.filename}:${e.lineno}:${e.colno}`, e.error);
});
window.addEventListener("unhandledrejection", (e) => {
    console.error("[unhandled promise rejection]", e.reason);
});
const LS = {
    verifier: "tk_pkce_verifier",
    token: "tk_access_token",
    tokenExpiry: "tk_token_expiry",
    user: "tk_user",
    theme: "tk_theme",
    language: "nexoria_language",
    refresh: "tk_refresh_token",
};
const ADMINISTRATOR = 0x8;
const REFRESH_PREFS_KEY = "nexoria_refresh_preferences";
const DEFAULT_REFRESH_PREFS = { statusSeconds: 1, leaderboardSeconds: 1800, serversSeconds: 30, dashboardSeconds: 30 };
function getRefreshPrefs() { try { const x=JSON.parse(localStorage.getItem(REFRESH_PREFS_KEY)||"{}"); return { statusSeconds:Math.max(.1,Number(x.statusSeconds)||1), leaderboardSeconds:Math.max(.1,Number(x.leaderboardSeconds)||1800), serversSeconds:Math.max(1,Number(x.serversSeconds)||30), dashboardSeconds:Math.max(1,Number(x.dashboardSeconds)||30) }; } catch { return {...DEFAULT_REFRESH_PREFS}; } }
function saveRefreshPrefs(p) { const x={ statusSeconds:Math.max(.1,Number(p.statusSeconds)||1), leaderboardSeconds:Math.max(1,Number(p.leaderboardSeconds)||1800), serversSeconds:Math.max(1,Number(p.serversSeconds)||30), dashboardSeconds:Math.max(1,Number(p.dashboardSeconds)||30) }; localStorage.setItem(REFRESH_PREFS_KEY,JSON.stringify(x)); return x; }
async function loadRuntimeRefreshPrefs() {
    try {
        const d = await api('/runtime-settings');
        if (d?.refresh) { saveRefreshPrefs(d.refresh); return d.refresh; }
    } catch (e) {
        // A dead Cloudflare host must never silently restore the old 5s default.
        // Keep the last locally saved preference, then fall back to the public
        // config value if this is a fresh browser.
        console.debug('[refresh] runtime settings unavailable:', e?.message || e);
    }
    const configured = CFG?.RUNTIME_REFRESH && typeof CFG.RUNTIME_REFRESH === 'object' ? CFG.RUNTIME_REFRESH : null;
    if (configured) return saveRefreshPrefs({ ...getRefreshPrefs(), ...configured });
    return getRefreshPrefs();
}
const ICON_PATHS = {
    dashboard: `<rect x="2.5" y="2.5" width="7" height="7" rx="1.6" fill="#8b5cf6"/><rect x="10.5" y="2.5" width="7" height="4.5" rx="1.4" fill="#f472b6"/><rect x="10.5" y="8" width="7" height="9.5" rx="1.6" fill="#22d3ee"/><rect x="2.5" y="10.5" width="7" height="7" rx="1.6" fill="#22d3ee" opacity=".55"/>`,
    tickets: `<path d="M2.5 6.8c0-1 .8-1.8 1.8-1.8h11.4c1 0 1.8.8 1.8 1.8v1.4a1.7 1.7 0 0 0 0 3.6v1.4c0 1-.8 1.8-1.8 1.8H4.3c-1 0-1.8-.8-1.8-1.8v-1.4a1.7 1.7 0 0 0 0-3.6z" fill="#8b5cf6"/><path d="M8.3 5v10" stroke="#0a0b14" stroke-width="1.3" stroke-dasharray="1.6 1.6" opacity=".55"/>`,
    servers: `<rect x="2.5" y="3" width="15" height="5.2" rx="1.5" fill="#22d3ee"/><rect x="2.5" y="11.8" width="15" height="5.2" rx="1.5" fill="#8b5cf6"/><circle cx="5.3" cy="5.6" r="1" fill="#0a0b14" opacity=".6"/><circle cx="5.3" cy="14.4" r="1" fill="#0a0b14" opacity=".6"/>`,
    premium: `<path d="M3 7.5 6.4 10l3-4.4L12.6 10 16 7.5 14.8 15H5.2z" fill="#fbbf24"/><circle cx="3" cy="6.3" r="1.3" fill="#fbbf24"/><circle cx="10" cy="4.6" r="1.3" fill="#fbbf24"/><circle cx="17" cy="6.3" r="1.3" fill="#fbbf24"/>`,
    status: `<path d="M2.5 11h3l1.8-5.5L10 15l2-6.5 1.4 2.5h4.1" fill="none" stroke="#6ee7b7" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    "ticket-tool": `<path d="M2.5 6.8c0-1 .8-1.8 1.8-1.8h11.4c1 0 1.8.8 1.8 1.8v1.4a1.7 1.7 0 0 0 0 3.6v1.4c0 1-.8 1.8-1.8 1.8H4.3c-1 0-1.8-.8-1.8-1.8v-1.4a1.7 1.7 0 0 0 0-3.6z" fill="#8b5cf6"/><path d="M8.3 5v10" stroke="#0a0b14" stroke-width="1.3" stroke-dasharray="1.6 1.6" opacity=".55"/>`,
    "custom-commands": `<rect x="2.5" y="3.5" width="15" height="13" rx="2" fill="#14162a" stroke="#22d3ee" stroke-width="1.3"/><path d="M5.5 8l2.3 2.2-2.3 2.2" fill="none" stroke="#22d3ee" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 12.4h4.2" stroke="#22d3ee" stroke-width="1.5" stroke-linecap="round"/>`,
    logging: `<rect x="4" y="2.5" width="12" height="15" rx="1.6" fill="#f472b6"/><rect x="6.2" y="5.3" width="7.6" height="1.4" rx=".7" fill="#0a0b14" opacity=".55"/><rect x="6.2" y="8.3" width="7.6" height="1.4" rx=".7" fill="#0a0b14" opacity=".55"/><rect x="6.2" y="11.3" width="4.6" height="1.4" rx=".7" fill="#0a0b14" opacity=".55"/>`,
    admin: `<path d="M10 2.5 16 5v4.5c0 4-2.6 6.7-6 7.8-3.4-1.1-6-3.8-6-7.8V5z" fill="#f472b6"/><path d="M7.3 9.8l1.8 1.8 3.6-3.9" fill="none" stroke="#0a0b14" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`,
    "theme-light": `<circle cx="10" cy="10" r="3.6" fill="#fbbf24"/><g stroke="#fbbf24" stroke-width="1.4" stroke-linecap="round"><path d="M10 2.5v2.2"/><path d="M10 15.3v2.2"/><path d="M17.5 10h-2.2"/><path d="M4.7 10H2.5"/><path d="M15.3 4.7l-1.5 1.5"/><path d="M6.2 13.8l-1.5 1.5"/><path d="M15.3 15.3l-1.5-1.5"/><path d="M6.2 6.2l-1.5-1.5"/></g>`,
    "theme-dark": `<path d="M16.8 12.4A7 7 0 0 1 7.6 3.2 7 7 0 1 0 16.8 12.4z" fill="#8b5cf6"/>`,
    "theme-system": `<rect x="2.5" y="3.5" width="15" height="10" rx="1.6" fill="#22d3ee"/><rect x="4" y="5" width="12" height="7" rx=".6" fill="#0a0b14"/><rect x="7" y="15.5" width="6" height="1.4" rx=".7" fill="#22d3ee"/>`,
    profile: `<circle cx="10" cy="7" r="3.4" fill="#8b5cf6"/><path d="M3.3 17c.6-3.4 3.2-5.4 6.7-5.4s6.1 2 6.7 5.4z" fill="#8b5cf6" opacity=".7"/>`,
    "user-profile": `<circle cx="10" cy="7" r="3.4" fill="#8b5cf6"/><path d="M3.3 17c.6-3.4 3.2-5.4 6.7-5.4s6.1 2 6.7 5.4z" fill="#8b5cf6" opacity=".7"/>`,
    language: `<circle cx="10" cy="10" r="7" fill="none" stroke="#22d3ee" stroke-width="1.6"/><path d="M3 10h14M10 3c2 2 3 4.5 3 7s-1 5-3 7M10 3c-2 2-3 4.5-3 7s1 5 3 7" fill="none" stroke="#22d3ee" stroke-width="1.2"/>`,
    audit: `<path d="M4 3.5h12v13H4z" fill="#f472b6"/><path d="M6.5 7h7M6.5 10h7M6.5 13h4" stroke="#0a0b14" stroke-width="1.2" stroke-linecap="round"/>`,
    general: `<circle cx="10" cy="10" r="7" fill="#8b5cf6"/><path d="M10 5.5v5l3 2" stroke="#0a0b14" stroke-width="1.5" stroke-linecap="round"/>`,
    logout: `<path d="M8 2.8H4.6c-1 0-1.8.8-1.8 1.8v10.8c0 1 .8 1.8 1.8 1.8H8" fill="none" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/><path d="M12.3 6.5 16 10l-3.7 3.5" fill="none" stroke="#e94560" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 10H7.5" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    edit: `<path d="M12.9 3.3a1.6 1.6 0 0 1 2.3 0l1.5 1.5a1.6 1.6 0 0 1 0 2.3L7 16.8l-4 1 1-4z" fill="#fbbf24"/><path d="M11.3 4.9l3.8 3.8" stroke="#0a0b14" stroke-width="1.1" opacity=".4"/>`,
    trash: `<path d="M4 6.5h12" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/><path d="M7.3 6.5V4.8c0-.6.5-1 1-1h3.4c.6 0 1 .4 1 1v1.7" fill="none" stroke="#e94560" stroke-width="1.6"/><path d="M5.6 6.5 6.3 16c.1.7.6 1.2 1.3 1.2h4.8c.7 0 1.2-.5 1.3-1.2l.7-9.5z" fill="#e94560" opacity=".7"/>`,
    document: `<path d="M6 2.8h5.4L15 6.4V17a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1z" fill="#22d3ee"/><path d="M11.2 2.8V6h3.6" fill="none" stroke="#0a0b14" stroke-width="1.1" opacity=".45"/><rect x="6.4" y="9" width="6.3" height="1.2" rx=".6" fill="#0a0b14" opacity=".4"/><rect x="6.4" y="11.6" width="6.3" height="1.2" rx=".6" fill="#0a0b14" opacity=".4"/>`,
    kebab: `<circle cx="10" cy="4.2" r="1.6" fill="#8b8da8"/><circle cx="10" cy="10" r="1.6" fill="#8b8da8"/><circle cx="10" cy="15.8" r="1.6" fill="#8b8da8"/>`,
    refresh: `<path d="M16.2 6.3A6.8 6.8 0 1 0 17 10" fill="none" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round"/><path d="M16.2 2.7v4h-4" fill="none" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    search: `<circle cx="8.6" cy="8.6" r="5" fill="none" stroke="#22d3ee" stroke-width="1.8"/><path d="M12.5 12.5 17 17" stroke="#22d3ee" stroke-width="1.8" stroke-linecap="round"/>`,
    copy: `<rect x="7" y="7" width="9.5" height="9.5" rx="1.4" fill="#22d3ee"/><path d="M4.5 12.5V4.9c0-.8.6-1.4 1.4-1.4h7.6" fill="none" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round"/>`,
    link: `<path d="M8.5 11.5 11.5 8.5" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round"/><path d="M6.8 12.5 4.9 14.4a2.6 2.6 0 0 0 3.7 3.7L10.5 16" fill="none" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round"/><path d="M13.2 7.5 15.1 5.6a2.6 2.6 0 0 0-3.7-3.7L9.5 4" fill="none" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round"/>`,
    eye: `<path d="M2 10s2.8-5.5 8-5.5S18 10 18 10s-2.8 5.5-8 5.5S2 10 2 10z" fill="none" stroke="#6ee7b7" stroke-width="1.6" stroke-linejoin="round"/><circle cx="10" cy="10" r="2.4" fill="#6ee7b7"/>`,
    "eye-off": `<path d="M2 10s2.8-5.5 8-5.5c1.3 0 2.5.25 3.5.65M18 10s-1 2-2.8 3.5M10 15.5c-5.2 0-8-5.5-8-5.5" fill="none" stroke="#8b8da8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 3l14 14" stroke="#8b8da8" stroke-width="1.6" stroke-linecap="round"/>`,
    check: `<path d="M4 10.5 8 14.5 16 5.5" fill="none" stroke="#6ee7b7" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
    x: `<path d="M5 5l10 10M15 5 5 15" stroke="#e94560" stroke-width="2" stroke-linecap="round"/>`,
    plus: `<path d="M10 4v12M4 10h12" stroke="#8b5cf6" stroke-width="2" stroke-linecap="round"/>`,
    login: `<path d="M8 4.5H5.5A1.5 1.5 0 0 0 4 6v8a1.5 1.5 0 0 0 1.5 1.5H8M9 10h7m0 0-2.5-2.5M16 10l-2.5 2.5" fill="none" stroke="#c4b5fd" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
    upload: `<path d="M10 13V4m0 0L6.5 7.5M10 4l3.5 3.5M4 13.5v1.5A1.5 1.5 0 0 0 5.5 16.5h9A1.5 1.5 0 0 0 16 15v-1.5" fill="none" stroke="#a78bfa" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
    download: `<path d="M10 4v9m0 0-3.5-3.5M10 13l3.5-3.5M4 13.5v1.5A1.5 1.5 0 0 0 5.5 16.5h9A1.5 1.5 0 0 0 16 15v-1.5" fill="none" stroke="#a78bfa" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
    photo: `<rect x="3.5" y="4.5" width="13" height="11" rx="2" fill="none" stroke="#60a5fa" stroke-width="1.6"/><circle cx="7.5" cy="8.5" r="1.3" fill="#60a5fa"/><path d="m4.5 14 3.7-3.5 2.6 2.4 2-1.7 3 2.8" fill="none" stroke="#60a5fa" stroke-width="1.5" stroke-linejoin="round"/>`,
    "file-zip": `<path d="M6 3.5h5l3.5 3.5v9A1.5 1.5 0 0 1 13 17.5H6A1.5 1.5 0 0 1 4.5 16V5A1.5 1.5 0 0 1 6 3.5Z" fill="none" stroke="#fbbf24" stroke-width="1.5"/><path d="M9 5.5h1.5M9 8h1.5M9 10.5h1.5" stroke="#fbbf24" stroke-width="1.5" stroke-linecap="round"/>`,
    flag: `<path d="M5 17V4m0 0h8.5l-1.8 3 1.8 3H5" fill="none" stroke="#f87171" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
    key: `<circle cx="7" cy="12.5" r="3" fill="none" stroke="#fbbf24" stroke-width="1.6"/><path d="M9.2 10.3 16 3.5M13.5 6l2 2" fill="none" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round"/>`,
    "zoom-in": `<circle cx="9" cy="9" r="5" fill="none" stroke="#e5e7eb" stroke-width="1.7"/><path d="m13 13 3.5 3.5M9 6.8v4.4M6.8 9h4.4" stroke="#e5e7eb" stroke-width="1.7" stroke-linecap="round"/>`,
    filter: `<path d="M4 5h12l-4.5 5.5V16l-3-1.6v-3.9Z" fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linejoin="round"/>`,
    ban: `<circle cx="10" cy="10" r="6.2" fill="none" stroke="#f87171" stroke-width="1.7"/><path d="m5.7 14.3 8.6-8.6" stroke="#f87171" stroke-width="1.7"/>`,
    "menu": `<g fill="none" stroke="#c4b5fd" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h12M4 10h12M4 14h12"/></g>`,
    "dots": `<circle cx="5" cy="10" r="1.6" fill="#c4b5fd"/><circle cx="10" cy="10" r="1.6" fill="#c4b5fd"/><circle cx="15" cy="10" r="1.6" fill="#c4b5fd"/>`,
    "activity": `<g fill="none" stroke="#34d399" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10h3l2-5 4 10 2-5h3"/></g>`,
    "arrows-split": `<g fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 16V9M10 9 5 4M10 9l5-5M5 4v3M5 4h3M15 4v3M15 4h-3"/></g>`,
    "at": `<g fill="none" stroke="#60a5fa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="3"/><path d="M13 10v1.5a2 2 0 0 0 4 0V10a7 7 0 1 0-3 5.7"/></g>`,
    "brackets": `<g fill="none" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4H5v12h2M13 4h2v12h-2"/></g>`,
    "circle": `<g fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="5.5"/></g>`,
    "clipboard": `<g fill="none" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4.5" width="10" height="12" rx="1.6"/><path d="M8 4.5V3.5h4v1M8 9h4M8 12h4"/></g>`,
    "code": `<g fill="none" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m7.5 6-4 4 4 4M12.5 6l4 4-4 4"/></g>`,
    "corner-down-left": `<g fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M16 5v6a2 2 0 0 1-2 2H5M8 10l-3 3 3 3"/></g>`,
    "dice": `<g fill="none" stroke="#f472b6" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="12" height="12" rx="2.5"/><circle cx="8" cy="8" r=".6"/><circle cx="12" cy="12" r=".6"/><circle cx="12" cy="8" r=".6"/><circle cx="8" cy="12" r=".6"/></g>`,
    "divide": `<g fill="none" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10h12"/><circle cx="10" cy="5.5" r=".8"/><circle cx="10" cy="14.5" r=".8"/></g>`,
    "equals": `<g fill="none" stroke="#fbbf24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7.5h10M5 12.5h10"/></g>`,
    "external-link": `<g fill="none" stroke="#60a5fa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5H5.5A1.5 1.5 0 0 0 4 6.5v8A1.5 1.5 0 0 0 5.5 16h8a1.5 1.5 0 0 0 1.5-1.5V12M11 4h5v5M16 4l-7 7"/></g>`,
    "file-description": `<g fill="none" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h5l3.5 3.5v9A1.5 1.5 0 0 1 13 17.5H6A1.5 1.5 0 0 1 4.5 16V5A1.5 1.5 0 0 1 6 3.5Z"/><path d="M7.5 10h5M7.5 13h5"/></g>`,
    "folder": `<g fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h3l1.5 2H15A1.5 1.5 0 0 1 16.5 8.5v6A1.5 1.5 0 0 1 15 16H5a1.5 1.5 0 0 1-1.5-1.5Z"/></g>`,
    "git-branch": `<g fill="none" stroke="#f472b6" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="5" r="1.6"/><circle cx="6" cy="15" r="1.6"/><circle cx="14" cy="8" r="1.6"/><path d="M6 6.6v6.8M14 9.6c0 3-4 2-7 4.2"/></g>`,
    "history": `<g fill="none" stroke="#9ca3af" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10a5.5 5.5 0 1 0 1.8-4.1L4.5 7.5M4.5 4v3.5H8M10 7v3.2l2 1.3"/></g>`,
    "layout-dashboard": `<g fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="5" height="7" rx="1"/><rect x="11" y="4" width="5" height="4" rx="1"/><rect x="4" y="13" width="5" height="3" rx="1"/><rect x="11" y="10" width="5" height="6" rx="1"/></g>`,
    "loader": `<g fill="none" stroke="#9ca3af" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5v3M10 13.5v3M3.5 10h3M13.5 10h3M5.4 5.4l2.1 2.1M12.5 12.5l2.1 2.1M5.4 14.6l2.1-2.1M12.5 7.5l2.1-2.1"/></g>`,
    "lock-open": `<g fill="none" stroke="#34d399" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="9" width="11" height="8" rx="1.6"/><path d="M7 9V6.5a3 3 0 0 1 5.8-1"/></g>`,
    "unlock": `<g fill="none" stroke="#34d399" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="9" width="11" height="8" rx="1.6"/><path d="M7 9V6.5a3 3 0 0 1 5.8-1"/></g>`,
    "math": `<g fill="none" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h5M7.5 4.5v5M12 13h4M5 14l4 3M9 14l-4 3"/></g>`,
    "megaphone": `<g fill="none" stroke="#f472b6" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5v3l9 4V4.5ZM13 8h2.5a1.5 1.5 0 0 1 0 3H13M6 12l1 4"/></g>`,
    "message-2": `<g fill="none" stroke="#60a5fa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6A1.5 1.5 0 0 1 14.5 13H9l-3.5 3v-3H5.5A1.5 1.5 0 0 1 4 11.5Z"/><path d="M7 7.5h6M7 10h4"/></g>`,
    "mood-off": `<g fill="none" stroke="#9ca3af" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="6.5"/><path d="M7.5 8.5h.01M12.5 8.5h.01M8 12.5c1.2.8 2.8.8 4 0M4 4l12 12"/></g>`,
    "paperclip": `<g fill="none" stroke="#9ca3af" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 9-5 5a2.5 2.5 0 0 1-3.5-3.5l6-6a1.6 1.6 0 0 1 2.3 2.3l-6 6a.7.7 0 0 1-1-1l5-5"/></g>`,
    "pin": `<g fill="none" stroke="#f87171" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h4l-.5 4 2.5 2.5V12H6v-1.5L8.5 8ZM10 12v4.5"/></g>`,
    "player-stop": `<g fill="none" stroke="#f87171" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="9" height="9" rx="1.6"/></g>`,
    "reaction": `<g fill="none" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="6.5"/><path d="M7.5 8.5h.01M12.5 8.5h.01M7.5 12c1.4 1.6 3.6 1.6 5 0"/></g>`,
    "repeat": `<g fill="none" stroke="#34d399" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 9V8A2.5 2.5 0 0 1 7 5.5h8.5M13 3l2.5 2.5L13 8M15.5 11v1a2.5 2.5 0 0 1-2.5 2.5H4.5M7 17l-2.5-2.5L7 12"/></g>`,
    "replace": `<g fill="none" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10M11 4l3 3-3 3M16 13H6M9 10l-3 3 3 3"/></g>`,
    "robot": `<g fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="7" width="11" height="8" rx="2"/><path d="M10 4v3M8 11h.01M12 11h.01M8 13.5h4"/></g>`,
    "ruler": `<g fill="none" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m4 13 9-9 3 3-9 9ZM8 9l1.5 1.5M10.5 6.5 12 8M5.5 11.5 7 13"/></g>`,
    "scissors": `<g fill="none" stroke="#f87171" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2"/><circle cx="6" cy="14" r="2"/><path d="M7.5 7.5 16 15M7.5 12.5 16 5"/></g>`,
    "send": `<g fill="none" stroke="#60a5fa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 3.5 8 12M16.5 3.5l-5 13-3-4.5-4.5-3Z"/></g>`,
    "server": `<g fill="none" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4.5" width="12" height="4.5" rx="1.4"/><rect x="4" y="11" width="12" height="4.5" rx="1.4"/><path d="M7 6.8h.01M7 13.3h.01"/></g>`,
    "server-2": `<g fill="none" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4.5" width="12" height="4.5" rx="1.4"/><rect x="4" y="11" width="12" height="4.5" rx="1.4"/><path d="M7 6.8h.01M7 13.3h.01"/></g>`,
    "share": `<g fill="none" stroke="#60a5fa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="14.5" cy="5.5" r="1.8"/><circle cx="5.5" cy="10" r="1.8"/><circle cx="14.5" cy="14.5" r="1.8"/><path d="m7.2 9 5.6-2.5M7.2 11l5.6 2.5"/></g>`,
    "shield-off": `<g fill="none" stroke="#9ca3af" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5 5 5.5v4c0 3.2 2 5.5 5 7 1-.5 1.9-1.1 2.6-1.8M15 9.5v-4l-5-2M4 4l12 12"/></g>`,
    "switch-2": `<g fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h10M11 3l3 3-3 3M16 14H6M9 11l-3 3 3 3"/></g>`,
    "template": `<g fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="12" height="12" rx="2"/><path d="M4 8.5h12M9 8.5V16"/></g>`,
    "text-plus": `<g fill="none" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h9M4 10h6M4 14h6M14 12v5M11.5 14.5h5"/></g>`,
    "typography": `<g fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6V4.5h11V6M10 4.5V16M8 16h4"/></g>`,
    "user-check": `<g fill="none" stroke="#34d399" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="7" r="3"/><path d="M3.5 16c.4-2.7 2.2-4.2 4.5-4.2s4.1 1.5 4.5 4.2M12.5 9.5l1.7 1.7 3-3.2"/></g>`,
    lock: `<rect x="4.5" y="9" width="11" height="8" rx="1.6" fill="#fbbf24"/><path d="M6.5 9V6.5a3.5 3.5 0 0 1 7 0V9" fill="none" stroke="#fbbf24" stroke-width="1.6"/>`,
    "arrow-left": `<path d="M16 10H4" stroke="#8b8da8" stroke-width="1.8" stroke-linecap="round"/><path d="M8.5 5.5 4 10l4.5 4.5" fill="none" stroke="#8b8da8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    "chevron-right": `<path d="M7.5 4.5 13 10l-5.5 5.5" fill="none" stroke="#8b8da8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    "chevron-down": `<path d="M5 7.5 10 13l5-5.5" fill="none" stroke="#8b8da8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    crown: `<path d="M3 7.5 6.4 10l3-4.4L12.6 10 16 7.5 14.8 15H5.2z" fill="#fbbf24"/><circle cx="3" cy="6.3" r="1.3" fill="#fbbf24"/><circle cx="10" cy="4.6" r="1.3" fill="#fbbf24"/><circle cx="17" cy="6.3" r="1.3" fill="#fbbf24"/>`,
    shield: `<path d="M10 2.5 16 5v4.5c0 4-2.6 6.7-6 7.8-3.4-1.1-6-3.8-6-7.8V5z" fill="#8b5cf6"/>`,
    calendar: `<rect x="3" y="4" width="14" height="13" rx="1.6" fill="#22d3ee"/><rect x="3" y="4" width="14" height="3.4" rx="1.4" fill="#0a0b14" opacity=".35"/><path d="M6.5 2.5v3M13.5 2.5v3" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round"/>`,
    "alert-triangle": `<path d="M10 2.8 18 16.5H2z" fill="#fbbf24"/><rect x="9.2" y="8" width="1.6" height="4.6" rx=".8" fill="#0a0b14" opacity=".55"/><circle cx="10" cy="14.3" r=".95" fill="#0a0b14" opacity=".55"/>`,
    "link-off": `<path d="M8.5 11.5 11.5 8.5" stroke="#e94560" stroke-width="1.8" stroke-linecap="round"/><path d="M6.8 12.5 4.9 14.4a2.6 2.6 0 0 0 3.7 3.7L10.5 16" fill="none" stroke="#e94560" stroke-width="1.8" stroke-linecap="round"/><path d="M13.2 7.5 15.1 5.6a2.6 2.6 0 0 0-3.7-3.7L9.5 4" fill="none" stroke="#e94560" stroke-width="1.8" stroke-linecap="round"/><path d="M3 3l14 14" stroke="#e94560" stroke-width="1.8" stroke-linecap="round"/>`,
    "message-off": `<path d="M3 4.5h14v9H9l-4 3v-3H3z" fill="#8b8da8" opacity=".5"/><path d="M3 3l14 14" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    "plug-connected-x": `<path d="M6 6 3 3M14 6l3-3M6 6l4 4M12 8l-4-4" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="12" r="4.5" fill="none" stroke="#e94560" stroke-width="1.6"/><path d="M8 10l4 4M12 10l-4 4" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    "folder-off": `<path d="M3 5.5h5l1.6 2H17V16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" fill="#8b8da8" opacity=".5"/><path d="M3 3l14 14" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    "ticket-off": `<path d="M2.5 6.8c0-1 .8-1.8 1.8-1.8h11.4c1 0 1.8.8 1.8 1.8v1.4a1.7 1.7 0 0 0 0 3.6v1.4c0 1-.8 1.8-1.8 1.8H4.3c-1 0-1.8-.8-1.8-1.8v-1.4a1.7 1.7 0 0 0 0-3.6z" fill="#8b8da8" opacity=".5"/><path d="M3 3l14 14" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    "circle-check": `<circle cx="10" cy="10" r="7.5" fill="#6ee7b7"/><path d="M6.5 10.2 9 12.7l4.5-5.4" fill="none" stroke="#0a0b14" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
    "info-circle": `<circle cx="10" cy="10" r="7.5" fill="#22d3ee"/><rect x="9.2" y="8.6" width="1.6" height="5" rx=".8" fill="#0a0b14"/><circle cx="10" cy="6" r="1" fill="#0a0b14"/>`,
    "chevron-up": `<path d="M5 12.5 10 7l5 5.5" fill="none" stroke="#8b8da8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    "layout-grid": `<rect x="2.5" y="2.5" width="6.5" height="6.5" rx="1.4" fill="#8b5cf6"/><rect x="11" y="2.5" width="6.5" height="6.5" rx="1.4" fill="#f472b6"/><rect x="2.5" y="11" width="6.5" height="6.5" rx="1.4" fill="#22d3ee"/><rect x="11" y="11" width="6.5" height="6.5" rx="1.4" fill="#22d3ee" opacity=".55"/>`,
    tag: `<path d="M9.5 3H4.5a1.5 1.5 0 0 0-1.5 1.5V9c0 .4.15.78.44 1.06l7 7c.6.6 1.5.6 2.1 0l4-4c.6-.6.6-1.5 0-2.1l-7-7A1.5 1.5 0 0 0 9.5 3z" fill="#8b5cf6"/><circle cx="7" cy="7" r="1.2" fill="#0a0b14"/>`,
    adjustments: `<path d="M4 5h12M4 10h12M4 15h12" stroke="#8b8da8" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="5" r="1.8" fill="#8b5cf6"/><circle cx="14" cy="10" r="1.8" fill="#8b5cf6"/><circle cx="7" cy="15" r="1.8" fill="#8b5cf6"/>`,
    apps: `<rect x="2.5" y="2.5" width="6" height="6" rx="1.3" fill="#8b5cf6"/><rect x="11.5" y="2.5" width="6" height="6" rx="1.3" fill="#f472b6"/><rect x="2.5" y="11.5" width="6" height="6" rx="1.3" fill="#22d3ee"/><rect x="11.5" y="11.5" width="6" height="6" rx="1.3" fill="#6ee7b7"/>`,
    "arrow-right": `<path d="M4 10h12" stroke="#8b8da8" stroke-width="1.8" stroke-linecap="round"/><path d="M11.5 5.5 16 10l-4.5 4.5" fill="none" stroke="#8b8da8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    bell: `<path d="M10 2.5c-2.5 0-4 2-4 4.5v2.7L4.3 12.5h11.4L14 9.7V7c0-2.5-1.5-4.5-4-4.5z" fill="#fbbf24"/><path d="M8 15a2 2 0 0 0 4 0" fill="none" stroke="#fbbf24" stroke-width="1.4"/>`,
    bolt: `<path d="M11 2 4.5 11.5h4L9 18l6.5-9.5h-4z" fill="#fbbf24"/>`,
    "calendar-event": `<rect x="3" y="4" width="14" height="13" rx="1.6" fill="#22d3ee"/><rect x="3" y="4" width="14" height="3.4" rx="1.4" fill="#0a0b14" opacity=".35"/><path d="M6.5 2.5v3M13.5 2.5v3" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="12.5" r="1.8" fill="#0a0b14" opacity=".5"/>`,
    channel: `<path d="M8 3.5 6.5 16.5M13.5 3.5 12 16.5" stroke="#8b8da8" stroke-width="1.5" stroke-linecap="round"/><path d="M3.5 8h13M3.5 12.5h13" stroke="#8b8da8" stroke-width="1.5" stroke-linecap="round"/>`,
    "chart-bar": `<rect x="3" y="11" width="3.4" height="6" rx="1" fill="#8b5cf6"/><rect x="8.3" y="6.5" width="3.4" height="10.5" rx="1" fill="#22d3ee"/><rect x="13.6" y="9" width="3.4" height="8" rx="1" fill="#f472b6"/>`,
    click: `<path d="M6 3v3M11 9l6 2.5-2.7.7-.7 2.7z" fill="#fbbf24"/><path d="M4 8H6M8 4V6M3.5 5.5l1.4 1.4" stroke="#fbbf24" stroke-width="1.4" stroke-linecap="round"/><rect x="6" y="6" width="4" height="4" rx="1" fill="#fbbf24" opacity=".6"/>`,
    "clipboard-list": `<rect x="4.5" y="3.5" width="11" height="14" rx="1.6" fill="#22d3ee"/><rect x="7" y="2" width="6" height="3" rx="1" fill="#0a0b14" opacity=".4"/><rect x="6.5" y="8" width="7" height="1.3" rx=".65" fill="#0a0b14" opacity=".5"/><rect x="6.5" y="11" width="7" height="1.3" rx=".65" fill="#0a0b14" opacity=".5"/><rect x="6.5" y="14" width="4.5" height="1.3" rx=".65" fill="#0a0b14" opacity=".5"/>`,
    clock: `<circle cx="10" cy="10" r="7.5" fill="#22d3ee"/><path d="M10 6v4.3l3 2" fill="none" stroke="#0a0b14" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`,
    "door-exit": `<path d="M8 2.8H4.6c-1 0-1.8.8-1.8 1.8v10.8c0 1 .8 1.8 1.8 1.8H8" fill="none" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/><path d="M12.3 6.5 16 10l-3.7 3.5" fill="none" stroke="#e94560" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 10H7.5" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    "file-text": `<path d="M6 2.8h5.4L15 6.4V17a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1z" fill="#f472b6"/><path d="M11.2 2.8V6h3.6" fill="none" stroke="#0a0b14" stroke-width="1.1" opacity=".45"/><rect x="6.4" y="9" width="6.3" height="1.2" rx=".6" fill="#0a0b14" opacity=".4"/><rect x="6.4" y="11.6" width="6.3" height="1.2" rx=".6" fill="#0a0b14" opacity=".4"/>`,
    gavel: `<rect x="9" y="10.5" width="8" height="2.6" rx="1" fill="#8b5cf6" transform="rotate(-45 9 10.5)"/><rect x="2.5" y="12.5" width="5" height="2.4" rx="1" fill="#8b5cf6" transform="rotate(-45 2.5 12.5)"/><rect x="10.5" y="2.5" width="2.4" height="6.5" rx="1" fill="#8b5cf6" transform="rotate(45 10.5 2.5)"/><rect x="3" y="16.5" width="10" height="1.6" rx=".8" fill="#8b5cf6" opacity=".6"/>`,
    "grip-vertical": `<circle cx="7.5" cy="4.5" r="1.3" fill="#8b8da8"/><circle cx="12.5" cy="4.5" r="1.3" fill="#8b8da8"/><circle cx="7.5" cy="10" r="1.3" fill="#8b8da8"/><circle cx="12.5" cy="10" r="1.3" fill="#8b8da8"/><circle cx="7.5" cy="15.5" r="1.3" fill="#8b8da8"/><circle cx="12.5" cy="15.5" r="1.3" fill="#8b8da8"/>`,
    hash: `<path d="M7.3 2.5 5.7 17.5M14.3 2.5l-1.6 15M2.5 7.3h15M2.5 12.7h15" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round"/>`,
    headphones: `<path d="M4 11.5v-1a6 6 0 0 1 12 0v1" fill="none" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round"/><rect x="2.5" y="11" width="3.4" height="5" rx="1.4" fill="#8b5cf6"/><rect x="14.1" y="11" width="3.4" height="5" rx="1.4" fill="#8b5cf6"/>`,
    "help-circle": `<circle cx="10" cy="10" r="7.5" fill="#8b5cf6"/><path d="M7.8 7.7a2.2 2.2 0 1 1 3.3 1.9c-.7.4-1.1.8-1.1 1.6" fill="none" stroke="#0a0b14" stroke-width="1.4" stroke-linecap="round"/><circle cx="10" cy="14" r="1" fill="#0a0b14"/>`,
    trophy: `<path d="M6 3.5h8v3.7c0 3-1.5 5.2-4 6.1-2.5-.9-4-3.1-4-6.1z" fill="#fbbf24"/><path d="M6 5H3.5v2c0 1.9 1.2 3.2 3 3.5M14 5h2.5v2c0 1.9-1.2 3.2-3 3.5" fill="none" stroke="#fbbf24" stroke-width="1.4" stroke-linecap="round"/><path d="M10 13.3v2.8M7.2 17h5.6" stroke="#fbbf24" stroke-width="1.5" stroke-linecap="round"/>`,
    star: `<path d="m10 2.8 2.2 4.5 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7z" fill="#fbbf24"/>`,
    roles: `<path d="M6.5 5.2a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4M13.7 6.2a2.2 2.2 0 1 0 0 4.4M2.8 16.8c.5-2.7 1.9-4.2 3.7-4.2s3.2 1.5 3.7 4.2M11.2 13c1.8-.1 3.5 1.2 4.1 3.8" fill="#8b5cf6"/>`,
    home: `<path d="M3 9.5 10 3l7 6.5" fill="none" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 8.5V17h10V8.5" fill="#8b5cf6" opacity=".85"/>`,
    "layout-board": `<rect x="2.5" y="3" width="5" height="14" rx="1.4" fill="#8b5cf6"/><rect x="8.5" y="3" width="9" height="6.5" rx="1.4" fill="#22d3ee"/><rect x="8.5" y="10.5" width="9" height="6.5" rx="1.4" fill="#f472b6"/>`,
    list: `<circle cx="4" cy="5.5" r="1.2" fill="#8b5cf6"/><circle cx="4" cy="10" r="1.2" fill="#8b5cf6"/><circle cx="4" cy="14.5" r="1.2" fill="#8b5cf6"/><path d="M7.5 5.5h9M7.5 10h9M7.5 14.5h9" stroke="#8b5cf6" stroke-width="1.5" stroke-linecap="round"/>`,
    mail: `<rect x="2.5" y="4.5" width="15" height="11" rx="1.6" fill="#22d3ee"/><path d="M3 5.5l7 5.5 7-5.5" fill="none" stroke="#0a0b14" stroke-width="1.3" opacity=".5"/>`,
    message: `<path d="M3 4.5h14v9H9l-4 3v-3H3z" fill="#8b5cf6"/>`,
    messages: `<path d="M2.5 3.5h11v7H8l-3 2.3V10.5H2.5z" fill="#8b5cf6" opacity=".55"/><path d="M6.5 9h11v7H12l-3 2.3V16H6.5z" fill="#22d3ee"/>`,
    minus: `<path d="M4 10h12" stroke="#e94560" stroke-width="2" stroke-linecap="round"/>`,
    "mood-smile": `<circle cx="10" cy="10" r="7.5" fill="#fbbf24"/><circle cx="7.2" cy="8.5" r="1" fill="#0a0b14"/><circle cx="12.8" cy="8.5" r="1" fill="#0a0b14"/><path d="M6.8 11.5c.7 1.4 2 2.2 3.2 2.2s2.5-.8 3.2-2.2" fill="none" stroke="#0a0b14" stroke-width="1.3" stroke-linecap="round"/>`,
    notebook: `<rect x="4" y="2.5" width="12" height="15" rx="1.6" fill="#f472b6"/><rect x="6.2" y="5.3" width="7.6" height="1.4" rx=".7" fill="#0a0b14" opacity=".55"/><rect x="6.2" y="8.3" width="7.6" height="1.4" rx=".7" fill="#0a0b14" opacity=".55"/><rect x="6.2" y="11.3" width="4.6" height="1.4" rx=".7" fill="#0a0b14" opacity=".55"/>`,
    palette: `<path d="M10 2.5a7.5 7.5 0 1 0 0 15c1 0 1.6-.8 1.6-1.6 0-.4-.15-.75-.4-1a1.35 1.35 0 0 1 1-2.3H14a3 3 0 0 0 3-3c0-4-3.1-7.1-7-7.1z" fill="#8b5cf6"/><circle cx="6.3" cy="8" r="1.2" fill="#f472b6"/><circle cx="6.8" cy="12.2" r="1.2" fill="#22d3ee"/><circle cx="10.5" cy="6" r="1.2" fill="#fbbf24"/><circle cx="13.5" cy="8.2" r="1.2" fill="#6ee7b7"/>`,
    rocket: `<path d="M10 2.5c2.5 1.2 4 3.8 4 7 0 2.5-1 4.5-2.2 5.8L10 17l-1.8-1.7C7 14 6 12 6 9.5c0-3.2 1.5-5.8 4-7z" fill="#8b5cf6"/><circle cx="10" cy="8.5" r="1.6" fill="#0a0b14"/><path d="M7 14.5 5 18l3-1.2M13 14.5l2 3.5-3-1.2" fill="#fbbf24"/>`,
    settings: `<circle cx="10" cy="10" r="2.6" fill="#8b8da8"/><path d="M10 3v2.2M10 14.8V17M17 10h-2.2M5.2 10H3M14.8 5.2l-1.5 1.5M6.7 13.3l-1.5 1.5M14.8 14.8l-1.5-1.5M6.7 6.7 5.2 5.2" stroke="#8b8da8" stroke-width="1.6" stroke-linecap="round"/>`,
    "shield-check": `<path d="M10 2.5 16 5v4.5c0 4-2.6 6.7-6 7.8-3.4-1.1-6-3.8-6-7.8V5z" fill="#6ee7b7"/><path d="M7.3 9.8l1.8 1.8 3.6-3.9" fill="none" stroke="#0a0b14" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`,
    "shield-lock": `<path d="M10 2.5 16 5v4.5c0 4-2.6 6.7-6 7.8-3.4-1.1-6-3.8-6-7.8V5z" fill="#f472b6"/><rect x="7.7" y="9.3" width="4.6" height="3.6" rx=".8" fill="#0a0b14"/><path d="M8.6 9.3V8a1.4 1.4 0 0 1 2.8 0v1.3" fill="none" stroke="#0a0b14" stroke-width="1.1"/>`,
    "shield-x": `<path d="M10 2.5 16 5v4.5c0 4-2.6 6.7-6 7.8-3.4-1.1-6-3.8-6-7.8V5z" fill="#e94560"/><path d="M7.8 7.8l4.4 4.4M12.2 7.8l-4.4 4.4" stroke="#0a0b14" stroke-width="1.4" stroke-linecap="round"/>`,
    "shield-plus": `<path d="M10 2.5 16 5v4.5c0 4-2.6 6.7-6 7.8-3.4-1.1-6-3.8-6-7.8V5z" fill="#22d3ee"/><path d="M10 7v6M7 10h6" stroke="#0a0b14" stroke-width="1.4" stroke-linecap="round"/>`,
    note: `<rect x="4" y="3" width="12" height="14" rx="1.5" fill="#94a3b8"/><path d="M6.5 7h7M6.5 10h7M6.5 13h4" stroke="#0b0d15" stroke-width="1.2" stroke-linecap="round"/>`,
    clock: `<circle cx="10" cy="10" r="7" fill="#fbbf24"/><path d="M10 6v4l2.7 1.7" stroke="#0b0d15" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    sparkles: `<path d="M6 2.5l1 3 3 1-3 1-1 3-1-3-3-1 3-1z" fill="#fbbf24"/><path d="M14.5 7l1.3 3.6 3.6 1.3-3.6 1.3-1.3 3.6-1.3-3.6-3.6-1.3 3.6-1.3z" fill="#f472b6"/>`,
    square: `<rect x="4" y="4" width="12" height="12" rx="2" fill="none" stroke="#8b8da8" stroke-width="1.8"/>`,
    sticker: `<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3h6.4c.9 0 1.4.3 1.9.8l2.4 2.4c.5.5.8 1 .8 1.9v6.4a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 14.5z" fill="#fbbf24"/><path d="M12.5 3.3V7a1.5 1.5 0 0 0 1.5 1.5h3.7" fill="none" stroke="#0a0b14" stroke-width="1.1" opacity=".45"/>`,
    "toggle-left": `<rect x="2.5" y="6" width="15" height="8" rx="4" fill="#8b8da8" opacity=".4"/><circle cx="6.5" cy="10" r="3" fill="#8b8da8"/>`,
    "toggle-right": `<rect x="2.5" y="6" width="15" height="8" rx="4" fill="#8b5cf6"/><circle cx="13.5" cy="10" r="3" fill="#fff"/>`,
    transfer: `<path d="M3 6.5h11" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round"/><path d="M10.5 3l3.5 3.5L10.5 10" fill="none" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 13.5H6" stroke="#22d3ee" stroke-width="1.8" stroke-linecap="round"/><path d="M9.5 10l-3.5 3.5L9.5 17" fill="none" stroke="#22d3ee" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    "user-off": `<circle cx="10" cy="7" r="3.4" fill="#8b8da8" opacity=".5"/><path d="M3.3 17c.6-3.4 3.2-5.4 6.7-5.4s6.1 2 6.7 5.4z" fill="#8b8da8" opacity=".35"/><path d="M3 3l14 14" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    users: `<circle cx="7" cy="7" r="2.8" fill="#8b5cf6"/><circle cx="14" cy="8" r="2.2" fill="#f472b6"/><path d="M2.3 17c.5-3.2 2.4-4.8 4.7-4.8s4.2 1.6 4.7 4.8z" fill="#8b5cf6" opacity=".8"/><path d="M11.5 17c.4-2.5 1.7-4 3.8-4s3.4 1.5 3.8 4z" fill="#f472b6" opacity=".8"/>`,
    user: `<circle cx="10" cy="7" r="3.4" fill="#8b5cf6"/><path d="M3.3 17c.6-3.4 3.2-5.4 6.7-5.4s6.1 2 6.7 5.4z" fill="#8b5cf6" opacity=".8"/>`,
    variable: `<path d="M6 4.5c-2 3.5-2 8 0 11M14 4.5c2 3.5 2 8 0 11" fill="none" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round"/><path d="M8 8.5l4 3M12 8.5l-4 3" stroke="#22d3ee" stroke-width="1.6" stroke-linecap="round"/>`,
    volume: `<path d="M3 8v4h3l4 3V5L6 8z" fill="#22d3ee"/><path d="M13 7.5a4 4 0 0 1 0 5M15.5 5a7.5 7.5 0 0 1 0 10" fill="none" stroke="#22d3ee" stroke-width="1.5" stroke-linecap="round"/>`,
    webhook: `<circle cx="6" cy="14.5" r="2.5" fill="#8b5cf6"/><circle cx="15" cy="6.5" r="2.5" fill="#22d3ee"/><circle cx="15" cy="14.5" r="2.5" fill="#f472b6"/><path d="M8 13.5 12.5 7M8 15h4.5" stroke="#8b8da8" stroke-width="1.5" stroke-linecap="round"/>`,
    "category-2": `<rect x="2.5" y="4" width="15" height="12" rx="1.6" fill="#8b5cf6" opacity=".2"/><path d="M2.5 6.5c0-1.4 1-2.5 2.4-2.5h3l1.6 2h5.4c1.4 0 2.6 1.1 2.6 2.5v6c0 1.4-1.2 2.5-2.6 2.5H5.1c-1.4 0-2.6-1.1-2.6-2.5z" fill="#8b5cf6"/>`,
    storage: `<rect x="2.5" y="3" width="15" height="5.2" rx="1.5" fill="#22d3ee"/><rect x="2.5" y="11.8" width="15" height="5.2" rx="1.5" fill="#8b5cf6"/><circle cx="5.3" cy="5.6" r="1" fill="#0a0b14" opacity=".6"/><circle cx="5.3" cy="14.4" r="1" fill="#0a0b14" opacity=".6"/><path d="M14 5.6h1.8M14 14.4h1.8" stroke="#0a0b14" stroke-width="1.1" opacity=".5"/>`,
    "search-off": `<circle cx="8.6" cy="8.6" r="5" fill="none" stroke="#8b8da8" stroke-width="1.8" opacity=".5"/><path d="M12.5 12.5 17 17" stroke="#8b8da8" stroke-width="1.8" stroke-linecap="round" opacity=".5"/><path d="M3 3l14 14" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    "tag-off": `<path d="M9.5 3H4.5a1.5 1.5 0 0 0-1.5 1.5V9c0 .4.15.78.44 1.06l7 7c.6.6 1.5.6 2.1 0l4-4c.6-.6.6-1.5 0-2.1l-7-7A1.5 1.5 0 0 0 9.5 3z" fill="#8b8da8" opacity=".4"/><path d="M2 2l16 16" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    "terminal-2": `<rect x="2.5" y="3.5" width="15" height="13" rx="2" fill="#14162a" stroke="#22d3ee" stroke-width="1.3"/><path d="M5.5 8l2.3 2.2-2.3 2.2" fill="none" stroke="#22d3ee" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 12.4h4.2" stroke="#22d3ee" stroke-width="1.5" stroke-linecap="round"/>`,
    "history-off": `<path d="M3.5 10a6.5 6.5 0 1 1 1.9 4.6" fill="none" stroke="#8b8da8" stroke-width="1.6" stroke-linecap="round" opacity=".5"/><path d="M10 6.5V10l2.5 1.5" fill="none" stroke="#8b8da8" stroke-width="1.5" stroke-linecap="round" opacity=".5"/><path d="M3 3l14 14" stroke="#e94560" stroke-width="1.6" stroke-linecap="round"/>`,
    "microphone-2": `<rect x="7.5" y="2.5" width="5" height="9" rx="2.5" fill="#f472b6"/><path d="M5.5 9.5v.8a4.5 4.5 0 0 0 9 0v-.8" fill="none" stroke="#f472b6" stroke-width="1.5" stroke-linecap="round"/><path d="M10 14.8v2.7M7.3 17.5h5.4" stroke="#f472b6" stroke-width="1.5" stroke-linecap="round"/>`,
    discord: `<path d="M5 5.5c3.3-1.8 6.7-1.8 10 0 1.1 1.8 1.7 3.8 1.7 6 0 2.2-1.7 4.3-4.8 5.3l-1.2-1.6c.7-.2 1.3-.5 1.8-.9-1.5.7-3 .9-4.5.9s-3-.2-4.5-.9c.5.4 1.1.7 1.8.9l-1.2 1.6C2.7 15.8 3 13.7 3 11.5c0-2.2.6-4.2 2-6z" fill="#5865f2"/><circle cx="7.5" cy="10.8" r="1" fill="#fff"/><circle cx="12.5" cy="10.8" r="1" fill="#fff"/>`,
    "setup": `<path d="M10 2.5 12 5l3.2-.1.9 3.1 2.5 2-2.5 2 .1 3.2-3.1.9-2 2.5-2-2-3.2.1-.9-3.1-2.5-2 2.5-2-.1-3.2 3.1-.9z" fill="#8b5cf6" opacity=".22"/><path d="M10 4.2 11.7 6l2.6-.1.7 2.5 2 1.6-2 1.6.1 2.6-2.5.7-1.6 2-1.6-2-2.6.1-.7-2.5-2-1.6 2-1.6-.1-2.6 2.5-.7z" fill="none" stroke="#a78bfa" stroke-width="1.2"/><circle cx="10" cy="10" r="2.1" fill="#22d3ee"/><path d="M10 6.9v1.3M10 11.8v1.3M6.9 10h1.3M11.8 10h1.3" stroke="#fff" stroke-width="1.2" stroke-linecap="round"/>`,
    "member-automation": `<circle cx="7" cy="7" r="2.7" fill="#22d3ee"/><circle cx="14" cy="7.5" r="2.3" fill="#8b5cf6"/><path d="M2.5 16.8c.4-3.1 2.1-4.7 4.5-4.7s4.1 1.6 4.5 4.7z" fill="#22d3ee" opacity=".82"/><path d="M11 16.8c.35-2.5 1.65-3.9 3.65-3.9s3.35 1.4 3.65 3.9z" fill="#8b5cf6" opacity=".82"/><path d="M10 4.2v3.2M8.4 5.8h3.2" stroke="#fbbf24" stroke-width="1.25" stroke-linecap="round"/>`,
    "reaction-roles": `<path d="M3 4.5h14v9.7a2.3 2.3 0 0 1-2.3 2.3H5.3A2.3 2.3 0 0 1 3 14.2z" fill="#f472b6" opacity=".18" stroke="#f472b6" stroke-width="1.2"/><circle cx="7" cy="9" r="1.7" fill="#fbbf24"/><circle cx="10" cy="9" r="1.7" fill="#22d3ee"/><circle cx="13" cy="9" r="1.7" fill="#8b5cf6"/><path d="M6 13h8" stroke="#f472b6" stroke-width="1.3" stroke-linecap="round"/>`,
    "general-settings": `<rect x="3" y="4" width="14" height="12" rx="2.2" fill="#8b5cf6" opacity=".16" stroke="#8b5cf6" stroke-width="1.2"/><path d="M6 7h8M6 10h5M6 13h8" stroke="#22d3ee" stroke-width="1.3" stroke-linecap="round"/><circle cx="14" cy="10" r="1.5" fill="#f472b6"/>`,
    "audit-log": `<path d="M5 3.5h7l3 3V16a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 4 16V5A1.5 1.5 0 0 1 5.5 3.5z" fill="#8b5cf6" opacity=".16" stroke="#8b5cf6" stroke-width="1.2"/><path d="M12 3.8v3h3" fill="none" stroke="#22d3ee" stroke-width="1.2"/><path d="M7 10h5M7 13h4" stroke="#f472b6" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="7.4" r="1" fill="#22d3ee"/>`,
    roblox: `<path d="M4.1 3.1 16.9 6.4 13.4 17 2.8 13.8z" fill="#fff"/><path d="M8.1 7.5 12.4 8.6 11.1 12.8 6.8 11.5z" fill="#0a0b14"/>`,
};
function icon(name, sizePx = 18) {
    const inner = ICON_PATHS[name] || `<circle cx="10" cy="10" r="3.5" fill="#8b5cf6"/>`;
    return `<span class="nav-svg-icon" aria-hidden="true"><svg width="${sizePx}" height="${sizePx}" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">${inner}</svg></span>`;
}
function navIcon(name, sizePx) { return icon(name, sizePx); }
function autoButtonIcon(button) {
    if (!button || button.disabled || button.dataset.noAutoIcon === "true")
        return;
    if (button.querySelector(".nav-svg-icon"))
        return;
    const text = (button.textContent || "").trim().toLowerCase();
    if (!text || button.classList.contains("wizard-step"))
        return;
    let name = null;
    if (/^(close|cancel|exit|remove|delete|deny|clear|log out|logout|stop)/.test(text))
        name = "x";
    else if (/^(back|previous)/.test(text))
        name = "arrow-left";
    else if (/^(continue|next|save|create|add|send|apply|confirm|done|enable|connect|invite|open|manage)/.test(text))
        name = "arrow-right";
    else if (/search|find/.test(text))
        name = "search";
    else if (/refresh|reload|sync/.test(text))
        name = "refresh";
    else if (/edit|rename/.test(text))
        name = "edit";
    else if (/help|documentation|docs/.test(text))
        name = "help-circle";
    else if (/settings|configure/.test(text))
        name = "settings";
    else if (/channel|log/.test(text))
        name = "channel";
    else if (/mass|bulk|all/.test(text))
        name = "category-2";
    else if (/test/.test(text))
        name = "terminal-2";
    else if (/theme|light|dark/.test(text))
        name = "theme-dark";
    if (!name) return;
    const holder = document.createElement("span");
    holder.innerHTML = icon(name, 16);
    const svg = holder.firstElementChild;
    if (svg)
        button.insertBefore(svg, button.firstChild);
    button.dataset.autoIcon = "1";
}
function decorateAllButtons(root = document) {
    root.querySelectorAll("button").forEach(autoButtonIcon);
}
const TABLER_TO_NEXORIA = {
    "ti-plus": "plus", "ti-minus": "minus", "ti-x": "x", "ti-arrow-left": "arrow-left", "ti-arrow-right": "arrow-right",
    "ti-chevron-right": "chevron-right", "ti-chevron-down": "chevron-down", "ti-home": "dashboard", "ti-ticket": "tickets", "ti-crown": "premium",
    "ti-eye": "eye", "ti-eye-off": "eye-off", "ti-server-2": "servers", "ti-alert-triangle": "alert-triangle", "ti-folder-off": "folder-off",
    "ti-refresh": "refresh", "ti-edit": "edit", "ti-settings": "settings", "ti-search": "search", "ti-help-circle": "help-circle",
    "ti-brand-discord": "discord", "ti-user": "user", "ti-users": "users", "ti-lock": "lock", "ti-lock-open": "lock-open",
    "ti-lock-check": "lock-check", "ti-tag": "tag", "ti-link": "link", "ti-link-off": "link-off", "ti-copy": "copy", "ti-trash": "trash",
    "ti-plug-connected-x": "plug-connected-x", "ti-circle-check": "check", "ti-message-off": "message-off", "ti-ticket-off": "ticket-off",
    "ti-info-circle": "info", "ti-channel": "channel", "ti-bell": "bell", "ti-shield": "shield", "ti-activity": "activity", "ti-database": "storage",
    "ti-code": "code", "ti-terminal-2": "terminal-2", "ti-variable": "variable", "ti-webhook": "webhook", "ti-logout": "logout", "ti-login": "login"
};
function replaceLegacyTablerIcons(root = document) {
    root.querySelectorAll?.("i.ti").forEach(el => {
        const cls = [...el.classList].find(c => c !== "ti");
        const name = TABLER_TO_NEXORIA[cls] || (cls ? cls.replace(/^ti-/, "") : "sparkles");
        const holder = document.createElement("span");
        holder.innerHTML = icon(name);
        const replacement = holder.firstElementChild;
        if (replacement)
            el.replaceWith(replacement);
    });
}
const buttonIconObserver = new MutationObserver(mutations => {
    for (const m of mutations)
        for (const n of m.addedNodes) {
            if (n.nodeType !== 1)
                continue;
            replaceLegacyTablerIcons(n);
            if (n.matches?.("button"))
                autoButtonIcon(n);
            n.querySelectorAll?.("button").forEach(autoButtonIcon);
        }
});
buttonIconObserver.observe(document.documentElement, { childList: true, subtree: true });
window.DC = window.DC || {};
window.DC.pageDirty = false;
window.DC.pageDirtyReason = "Unsaved changes";
window.DC.pageActions = null;
window.DC.registerPageActions = actions => {
    window.DC.pageActions = actions && typeof actions === "object" ? actions : null;
    if (window.DC.pageDirty && typeof window.DC.renderPageDirtyBar === "function") window.DC.renderPageDirtyBar();
};
window.DC.clearPageActions = () => { window.DC.pageActions = null; };
window.DC.renderPageDirtyBar = () => {
    const actions = window.DC.pageActions || {};
    if (!window.DC.pageDirty || (!actions.save && !actions.cancel)) return;
    const existing = document.getElementById("nex-settings-dirty-bar");
    if (existing) return;
    document.body.insertAdjacentHTML("beforeend", `<div class="nex-settings-dirty-bar" id="nex-settings-dirty-bar"><div class="nex-settings-dirty-copy"><strong>Changes detected</strong><div class="field-hint">${escapeHtml(window.DC.pageDirtyReason || "Save or cancel your changes.")}</div></div><div class="nex-settings-dirty-actions"><button type="button" class="btn btn-ghost btn-small" id="nex-settings-cancel">${icon("x",14)} Cancel</button><button type="button" class="btn btn-primary btn-small" id="nex-settings-save-bar">${icon("check",14)} Save</button></div></div>`);
    const bar = document.getElementById("nex-settings-dirty-bar");
    bar?.querySelector("#nex-settings-cancel")?.addEventListener("click", async () => {
        const fn = window.DC.pageActions?.cancel;
        try { if (typeof fn === "function") await fn(); } finally { window.DC.clearPageDirty(); }
    });
    bar?.querySelector("#nex-settings-save-bar")?.addEventListener("click", async () => {
        const btn = bar.querySelector("#nex-settings-save-bar");
        if (btn) { btn.disabled = true; btn.classList.add("is-saving"); btn.innerHTML = `${icon("loader",14)} Saving…`; }
        try { await window.DC.pageActions?.save?.(); } catch (e) { if (typeof showNexoriaError === "function") showNexoriaError(e, "Save changes"); }
        finally { if (btn && bar.isConnected) { btn.disabled = false; btn.classList.remove("is-saving"); btn.innerHTML = `${icon("check",14)} Save`; } }
    });
};
window.DC.markPageDirty = reason => { window.DC.pageDirty=true; window.DC.pageDirtyReason=reason||"Unsaved changes"; window.DC.renderPageDirtyBar?.(); };
window.DC.clearPageDirty = () => {
    window.DC.pageDirty=false; window.DC.pageDirtyReason="Unsaved changes";
    document.querySelectorAll("#nex-settings-dirty-bar,#setup-savebar,#verification-savebar").forEach(el=>{
        if(el.classList.contains("nex-settings-dirty-bar")){el.classList.add("leaving");setTimeout(()=>el.remove(),260);}else el.remove();
    });
};
// Broken CDN avatar URLs should never leave empty/broken profile images across the
// dashboard. One delegated handler covers Discord, Roblox and historical snapshots.
const NEXORIA_AVATAR_FALLBACK = "https://cdn.discordapp.com/embed/avatars/0.png";
document.addEventListener("error", event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || img.dataset.nexoriaAvatarFailed === "1") return;
    const src = String(img.getAttribute("src") || "");
    if (!src || (!/discordapp\.com\/avatars|roblox\.com|tr\.rbxcdn\.com|avatar/i.test(src) && !/avatar|profile/i.test(String(img.className || "")))) return;
    img.dataset.nexoriaAvatarFailed = "1";
    img.src = NEXORIA_AVATAR_FALLBACK;
}, true);
let __dirtyNavigationPending = null;
async function confirmDirtyNavigation(targetUrl, replace=false){
    if(!window.DC.pageDirty) return true;
    if(__dirtyNavigationPending) return false;
    __dirtyNavigationPending=true;
    const ok=await DCModal.confirm(`You have ${escapeHtml(window.DC.pageDirtyReason||"unsaved changes")}. Are you sure you want to leave without saving?`,{title:"Leave without saving?",confirmLabel:"Leave without saving",cancelLabel:"Stay",danger:true}).catch(()=>false);
    __dirtyNavigationPending=null;
    if(ok){window.DC.clearPageDirty(); routes.go(targetUrl,replace,true);}
    return false;
}
window.addEventListener("beforeunload",e=>{if(window.DC.pageDirty){e.preventDefault();e.returnValue="";return "";}});
let __lastRouteUrl=window.location.href;
const routes = {
    parse() {
        const base = String(CFG?.BASE_PATH || getSiteBasePath()).replace(/\/+$/, "");
        let path = window.location.pathname;
        if (base && path.startsWith(base)) path = path.slice(base.length);
        path = path.replace(/^\/|\/$/g, "");
        const parts = path.split("/").filter(Boolean);
        if (parts[0] === "dashboard")
            return { screen: "picker", panel: "dashboard" };
        if (parts[0] === "my-tickets") {
            if (parts[1] === "ticket" && parts[2] && parts[3])
                return { screen: "picker", panel: "my-tickets", myTicketGuildId: parts[2], myTicketId: parts[3] };
            return { screen: "picker", panel: "my-tickets" };
        }
        if (parts[0] === "my-cases") return { screen:"picker", panel:"my-cases" };
        if (parts[0] === "invites") return { screen:"picker", panel:"invites" };
        if (parts[0] === "global-honeypot-statistics") return { screen:"picker", panel:"global-honeypot-statistics" };
        if (parts[0] === "premium")
            return { screen: "picker", panel: "premium" };
        if (parts[0] === "leaderboards")
            return { screen: "picker", panel: "leaderboards" };
        if (parts[0] === "status")
            return { screen: "picker", panel: "status" };
        if (parts[0] === "docs")
            return { screen: "picker", panel: "docs", docsModuleId: parts[1] || null };
        if (parts[0] === "terms" || parts[0] === "terms-of-service") return { screen: "policy", policy: "terms" };
        if (parts[0] === "privacy" || parts[0] === "privacy-policy") return { screen: "policy", policy: "privacy" };
        if (parts[0] === "verify") {
            const q = new URLSearchParams(window.location.search);
            return { screen: "verify", guildId: parts[1] || q.get("guildId") || "", share: q.get("share") === "1", start: q.get("start") === "1", privacy: q.get("privacy") === "1" };
        }
        if (parts[0] === "admin")
            return { screen: "picker", panel: "admin" };
        if (parts[0] === "settings" || parts[0] === "profile" || parts[0] === "integrations")
            return { screen: "picker", panel: "profile" };
        if (parts[0] === "share" && parts[1])
            return { screen: "share", shareId: parts[1] };
        if (parts[0] === "servers" && parts[1]) {
            const guildId = parts[1];
            const moduleId = parts[2] || "ticket-tool";
            if (parts[3] === "ticket" && parts[4])
                return { screen: "dashboard", guildId, panel: moduleId, ticketId: parts[4] };
            const tab = parts[3] || null;
            return { screen: "dashboard", guildId, panel: moduleId, tab };
        }
        return { screen: "landing" };
    },
    go(url, replace = false, force = false) {
        const base = getSiteBasePath().replace(/\/$/, "");
        let normalized = String(url || "").startsWith("/") ? String(url) : `/${String(url || "")}`;
        // Never let an already-prefixed project path become /NEXORIA/NEXORIA/... .
        const basePrefix = `${base}/`;
        if (normalized === base || normalized.startsWith(basePrefix)) normalized = normalized.slice(base.length) || "/";
        if (!normalized.startsWith("/")) normalized = `/${normalized}`;
        const full = `${base}${normalized}`;
        if (!force && window.DC.pageDirty) { confirmDirtyNavigation(full,replace); return false; }
        // Remember where the user opened Terms/Privacy from so the legal
        // screen's Back button returns to that exact dashboard/picker page.
        if (/^\/(?:terms(?:-of-service)?|privacy(?:-policy)?)(?:\/)?$/i.test(normalized)) {
            const current = window.location.pathname + window.location.search + window.location.hash;
            if (!/(?:^|\/)(?:terms(?:-of-service)?|privacy(?:-policy)?)(?:\/)?$/i.test(current.replace(getSiteBasePath().replace(/\/+$/, ""), ""))) {
                try { sessionStorage.setItem("nexoria_policy_return_url", current); } catch {}
            }
        }
        if (replace) window.history.replaceState({}, "", full); else window.history.pushState({}, "", full);
        __lastRouteUrl=window.location.href;
        return true;
    },
    moduleUrl(guildId, moduleId, tab) {
        return `/servers/${guildId}/${moduleId}${tab ? `/${tab}` : ""}`;
    },
    ticketUrl(guildId, moduleId, ticketId) {
        return `/servers/${guildId}/${moduleId}/ticket/${ticketId}`;
    },
    myTicketUrl(guildId, ticketId) {
        return `/my-tickets/ticket/${guildId}/${ticketId}`;
    },
    docsUrl(moduleId) {
        return moduleId ? `/docs/${moduleId}` : "/docs";
    },
};
window.__NEXORIAOpenErrorDocs = function (detail) {
    window.__NEXORIA_PENDING_DOC_ERROR = detail || null;
    routes.go(routes.docsUrl("public-errors"));
    void renderFromRoute();
};
window.addEventListener("popstate", () => renderFromRoute().catch(e => scheduleRouteRetry(e?.message || "history navigation failed")));
window.addEventListener("pageshow", e => { if (e.persisted) renderFromRoute().catch(err => scheduleRouteRetry(err?.message || "bfcache restore failed")); });
function escapeHtml(s) { return (s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const DCModal = (() => {
    const root = () => document.getElementById("dc-modal-root");
    function close() {
        activeGuard = null;
        const r = root();
        r.innerHTML = "";
        r.classList.remove("dc-modal-open");
        document.removeEventListener("keydown", onEscape);
    }
    let activeGuard = null;
    function requestClose() {
        // A modal can register a guard (e.g. "unsaved changes?") that decides whether it may close.
        if (typeof activeGuard === "function") { void activeGuard(); return; }
        close();
    }
    function onEscape(e) {
        if (e.key === "Escape" && !document.querySelector(".dc-modal-overlay-top"))
            requestClose();
    }
    function open(bodyHtml, { maxWidth = "440px", panelClass = "", onMount, guard = null } = {}) {
        activeGuard = typeof guard === "function" ? guard : null;
        const r = root();
        r.classList.add("dc-modal-open");
        r.innerHTML = `
      <div class="dc-modal-overlay">
        <div class="dc-modal-panel ${escapeHtml(panelClass)}" style="max-width:${maxWidth}">${bodyHtml}</div>
      </div>`;
        r.querySelector(".dc-modal-overlay")?.addEventListener("click", (e) => {
            if (e.target.classList.contains("dc-modal-overlay"))
                requestClose();
        });
        document.addEventListener("keydown", onEscape);
        if (onMount)
            onMount(r);
        return r;
    }
    function confirm(message, opts = {}) {
        return new Promise((resolve) => {
            const { title = "Are you sure?", confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false } = opts;
            open(`
        <div class="dc-modal-header"><h3>${escapeHtml(title)}</h3></div>
        <div class="dc-modal-body"><p>${escapeHtml(message)}</p></div>
        <div class="dc-modal-footer">
          <button class="btn btn-ghost btn-small" id="dc-modal-cancel">${escapeHtml(cancelLabel)}</button>
          <button class="btn ${danger ? "btn-danger" : "btn-primary"} btn-small" id="dc-modal-confirm">${escapeHtml(confirmLabel)}</button>
        </div>`, {
                guard: () => { close(); resolve(false); },
                onMount: (r) => {
                    r.querySelector("#dc-modal-cancel")?.addEventListener("click", () => { close(); resolve(false); });
                    r.querySelector("#dc-modal-confirm")?.addEventListener("click", () => { close(); resolve(true); });
                },
            });
        });
    }
    function alertModal(message, opts = {}) {
        return new Promise((resolve) => {
            const { title = "Notice", okLabel = "OK" } = opts;
            open(`
        <div class="dc-modal-header"><h3>${escapeHtml(title)}</h3></div>
        <div class="dc-modal-body"><p>${escapeHtml(message)}</p></div>
        <div class="dc-modal-footer">
          <button class="btn btn-primary btn-small" id="dc-modal-ok">${escapeHtml(okLabel)}</button>
        </div>`, {
                onMount: (r) => r.querySelector("#dc-modal-ok")?.addEventListener("click", () => { close(); resolve(); }),
            });
        });
    }
    function promptModal(message, opts = {}) {
        return new Promise((resolve) => {
            const { title = "Enter a value", placeholder = "", defaultValue = "", confirmLabel = "Save" } = opts;
            open(`
        <div class="dc-modal-header"><h3>${escapeHtml(title)}</h3></div>
        <div class="dc-modal-body">
          <p style="margin-bottom:10px">${escapeHtml(message)}</p>
          <input type="text" class="dc-modal-input" id="dc-modal-prompt-input" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(defaultValue)}">
        </div>
        <div class="dc-modal-footer">
          <button class="btn btn-ghost btn-small" id="dc-modal-cancel">Cancel</button>
          <button class="btn btn-primary btn-small" id="dc-modal-confirm">${escapeHtml(confirmLabel)}</button>
        </div>`, {
                onMount: (r) => {
                    const input = r.querySelector("#dc-modal-prompt-input");
                    input.focus();
                    input.select();
                    input.addEventListener("keydown", (e) => {
                        if (e.key === "Enter") {
                            close();
                            resolve(input.value);
                        }
                    });
                    r.querySelector("#dc-modal-cancel")?.addEventListener("click", () => { close(); resolve(null); });
                    r.querySelector("#dc-modal-confirm")?.addEventListener("click", () => { close(); resolve(input.value); });
                },
            });
        });
    }
    function custom(bodyHtml, opts = {}) {
        return open(bodyHtml, opts);
    }
    // A choice dialog drawn ON TOP of whatever modal is open (the modal underneath is left untouched).
    function choice(message, { title = "Choose an option", buttons = [] } = {}) {
        return new Promise(resolve => {
            const layer = document.createElement("div");
            layer.className = "dc-modal-overlay dc-modal-overlay-top";
            const cls = v => v === "primary" ? "btn-primary" : v === "danger" ? "btn-danger" : "btn-ghost";
            layer.innerHTML = `<div class="dc-modal-panel" style="max-width:460px" role="dialog" aria-modal="true">
              <div class="dc-modal-header"><h3>${escapeHtml(title)}</h3></div>
              <div class="dc-modal-body"><p>${escapeHtml(message)}</p></div>
              <div class="dc-modal-footer">${buttons.map(b => `<button type="button" class="btn ${cls(b.variant)} btn-small" data-choice="${escapeHtml(b.id)}">${escapeHtml(b.label)}</button>`).join("")}</div></div>`;
            const done = id => { document.removeEventListener("keydown", onKey, true); layer.remove(); resolve(id); };
            const onKey = e => { if (e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); done(null); } };
            document.addEventListener("keydown", onKey, true);
            layer.addEventListener("click", e => { const b = e.target.closest("[data-choice]"); if (b) done(b.dataset.choice); else if (e.target === layer) done(null); });
            document.body.appendChild(layer);
            layer.querySelector("[data-choice]:last-child")?.focus();
        });
    }
    // Generic overlay drawn on top of whatever is open (used by the builder so dialogs never replace the editor).
    function overlay(innerHtml, { maxWidth = "520px", onMount = null, dismissible = true } = {}) {
        const layer = document.createElement("div");
        layer.className = "dc-modal-overlay dc-modal-overlay-top";
        layer.innerHTML = `<div class="dc-modal-panel" style="max-width:${escapeHtml(maxWidth)};width:100%" role="dialog" aria-modal="true">${innerHtml}</div>`;
        const onKey = e => { if (e.key === "Escape" && dismissible) { e.stopImmediatePropagation(); e.preventDefault(); api.close(); } };
        const api = { el: layer, close() { document.removeEventListener("keydown", onKey, true); layer.remove(); } };
        document.addEventListener("keydown", onKey, true);
        if (dismissible) layer.addEventListener("mousedown", e => { if (e.target === layer) api.close(); });
        document.body.appendChild(layer);
        onMount?.(layer, api);
        return api;
    }
    function promptOver(message, { title = "Enter a value", placeholder = "", value = "", confirmLabel = "OK", multiline = false } = {}) {
        return new Promise(resolve => {
            const field = multiline ? `<textarea class="search-input" rows="3" placeholder="${escapeHtml(placeholder)}">${escapeHtml(value)}</textarea>` : `<input class="search-input" type="text" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(value)}">`;
            let settled = false;
            const finish = v => { if (settled) return; settled = true; ov.close(); resolve(v); };
            const ov = overlay(`<div class="dc-modal-header"><h3>${escapeHtml(title)}</h3></div><div class="dc-modal-body"><p>${escapeHtml(message)}</p>${field}</div><div class="dc-modal-footer"><button type="button" class="btn btn-ghost btn-small" data-p="cancel">Cancel</button><button type="button" class="btn btn-primary btn-small" data-p="ok">${escapeHtml(confirmLabel)}</button></div>`, {
                maxWidth: "460px",
                onMount: (layer) => {
                    const input = layer.querySelector("input,textarea");
                    input.focus(); input.select?.();
                    layer.addEventListener("click", e => { const a = e.target.closest("[data-p]")?.dataset.p; if (a === "ok") finish(input.value); else if (a === "cancel") finish(null); });
                    input.addEventListener("keydown", e => { if (e.key === "Enter" && !multiline) finish(input.value); });
                }
            });
            ov.el.addEventListener("mousedown", e => { if (e.target === ov.el) finish(null); });
        });
    }
    function confirmOver(message, { title = "Are you sure?", confirmLabel = "Confirm", danger = false } = {}) {
        return choice(message, { title, buttons: [{ id: "no", label: "Cancel", variant: "ghost" }, { id: "yes", label: confirmLabel, variant: danger ? "danger" : "primary" }] }).then(v => v === "yes");
    }
    return { confirm, alert: alertModal, prompt: promptModal, custom, close, choice, overlay, promptOver, confirmOver };
})();
// Global NEXORIA error surface. Console errors remain available for debugging,
// but users also get a compact bottom-right diagnostic instead of a silent failure.
let nexoriaErrorToastTimer = null;
function showNexoriaError(error, context = "") {
    const raw = String(error?.message || error || "Unknown error").trim();
    if (!raw) return;
    const status = Number(error?.status || error?.statusCode || 0);
    const suppliedCode = String(error?.code || error?.payload?.errorCode || "");
    let hash=2166136261; for(let i=0;i<raw.length;i++){hash^=raw.charCodeAt(i);hash=Math.imul(hash,16777619);}
    const generatedClientCode=`NX-CLIENT-${(hash>>>0).toString(16).padStart(8,"0").toUpperCase()}`;
    const code = (/^NX-[A-Z0-9-]+$/.test(suppliedCode) ? suppliedCode : (status===401?"NX-AUTH-001":status===403?"NX-PERM-001":status===404?"NX-RESOURCE-001":status===429?"NX-DISCORD-002":status>=500?"NX-API-001":/offline|network|fetch|timeout|failed to fetch/i.test(raw)?"NX-DISCORD-001":generatedClientCode));
    const friendly = status===401 ? "Your sign-in may have expired. Sign in again." : status===403 ? "You do not have permission to perform this action. Ask a server administrator." : status===404 ? "The requested item could not be found. Refresh and try again." : status===429 ? "Too many requests. Wait a moment and try again." : status>=500 ? "NEXORIA encountered a server error. Try again; if it continues, share this code with support." : /offline|network|fetch|timeout|failed to fetch/i.test(raw) ? "NEXORIA could not be reached. Check your connection and try again." : "Something went wrong. Try again and share this code with support if it continues.";
    const display = `Error: ${code} — ${friendly}`;
    const publicCode = String(error?.payload?.publicErrorCode || (status===401?"NX-AUTH-001":status===403?"NX-PERM-001":status===404?"NX-API-404":status===429?"NX-RATE-002":status>=500?"NX-API-500":/offline|network|fetch|timeout|failed to fetch/i.test(raw)?"NX-DISCORD-001":"NX-UNKNOWN-002"));
    let stack = document.getElementById("nexoria-error-stack");
    if (!stack) { stack = document.createElement("div"); stack.id = "nexoria-error-stack"; document.body.appendChild(stack); }
    const toast = document.createElement("div");
    toast.className = "nexoria-error-toast";
    const supportUrl = String(CFG?.DISCORD_SUPPORT_URL || CFG?.DISCORD_SERVER_LINK || "https://discord.gg/qrMmetkGvk").trim();
    const publicEntry = Boolean(error?.payload?.publicErrorCode || (status===401 || status===403 || status===404 || status===429 || status>=500 || /offline|network|fetch|timeout|failed to fetch/i.test(raw)));
    const action = publicEntry
      ? `<button type="button" class="btn btn-ghost btn-small nexoria-error-doc-link" data-error-docs>View error in public docs</button>`
      : `<a class="btn btn-ghost btn-small nexoria-error-doc-link" href="${escapeHtml(supportUrl)}" target="_blank" rel="noopener noreferrer">Get help in NEXORIA Discord</a>`;
    toast.innerHTML = `<span class="nexoria-error-mark">!</span><div class="nexoria-error-copy"><strong>${escapeHtml(context || "NEXORIA error")}</strong><span>${escapeHtml(display)}</span>${publicEntry?`<small>Public reference: ${escapeHtml(publicCode)}</small>`:`<small>This diagnostic is not in the public documentation.</small>`}${action}</div><button type="button" class="nexoria-error-close" aria-label="Dismiss">×</button>`;
    toast.querySelector("[data-error-docs]")?.addEventListener("click", () => {
        window.__NEXORIA_PENDING_DOC_ERROR = { code, publicCode };
        toast.remove();
        if (typeof window.__NEXORIAOpenErrorDocs === "function") window.__NEXORIAOpenErrorDocs({ code, publicCode });
        else window.location.href = `/docs/public-errors?code=${encodeURIComponent(publicCode)}`;
    });
    toast.querySelector(".nexoria-error-close")?.addEventListener("click", () => toast.remove());
    stack.appendChild(toast);
    while (stack.children.length > 4) stack.firstElementChild?.remove();
    clearTimeout(nexoriaErrorToastTimer);
    nexoriaErrorToastTimer = setTimeout(() => { [...stack.children].slice(0, -1).forEach(x => x.remove()); }, 12000);
}
window.addEventListener("error", e => {
    if (e?.error || e?.message) showNexoriaError(e.error || e.message, "Client error");
});
window.addEventListener("unhandledrejection", e => {
    const reason = e?.reason;
    const message = String(reason?.message || reason || "").trim();
    if (!message) return;
    showNexoriaError(reason, "Unexpected client error");
});
function enhanceCustomSelects(scope = document) {
    // The shared module dropdown already provides the single visual control for
    // native <select> elements. Do not create a second dropdown layer here.
    if (window.DC?.enhanceNativeSelects) { window.DC.enhanceNativeSelects(scope); return; }
    const selects = [...(scope?.querySelectorAll ? scope.querySelectorAll("select:not([data-nex-custom])") : [])];
    for (const select of selects) {
        const wrap = document.createElement("div");
        wrap.className = "nex-custom-select";
        const parent = select.parentNode;
        if (!parent) continue;
        parent.insertBefore(wrap, select);
        wrap.appendChild(select);
        select.dataset.nexCustom = "1";
        select.classList.add("nex-native-select");
        const isMulti = !!select.multiple;
        const trigger = document.createElement("button");
        trigger.type = "button";
        trigger.className = "nex-select-trigger";
        trigger.disabled = select.disabled;
        trigger.innerHTML = `<span class="nex-select-value"></span>${icon("chevron-down",14)}`;
        trigger.querySelector("svg")?.classList.add("nex-select-chevron");
        const menu = document.createElement("div");
        menu.className = "nex-select-menu";
        const search = document.createElement("input");
        search.type = "search";
        search.className = "nex-select-search";
        search.placeholder = "Search…";
        search.autocomplete = "off";
        search.setAttribute("aria-label", "Search options");
        const list = document.createElement("div");
        list.className = "nex-select-list";
        menu.append(search, list);
        document.body.appendChild(menu);
        wrap.appendChild(trigger);
        function syncOptions(filter = search.value || "") {
            const q = String(filter || "").trim().toLowerCase();
            const enabledOptions=[...select.options].filter(o=>!o.disabled);
            const single=enabledOptions.length===1 && !isMulti;
            wrap.classList.toggle("nex-single-option",single);
            trigger.disabled=select.disabled || single;
            if(single && select.value!==enabledOptions[0].value){ select.value=enabledOptions[0].value; select.dispatchEvent(new Event("change",{bubbles:true})); }
            const options = [...select.options];
            const filtered = q ? options.filter(o => String(o.textContent || "").toLowerCase().includes(q)) : options;
            list.innerHTML = filtered.length ? filtered.map((o) => {
                const color = String(o.dataset.color || "").trim();
                const dotStyle = color && /^#[0-9a-f]{6}$/i.test(color) ? `style="background:${escapeHtml(color)}"` : "";
                return `<button type="button" class="nex-select-option ${o.selected ? "selected" : ""}" data-value="${escapeHtml(o.value)}" ${o.disabled ? "disabled" : ""}><span class="nex-option-dot" ${dotStyle}></span><span class="nex-option-label">${escapeHtml(o.textContent || "")}</span></button>`;
            }).join("") : `<div class="nex-select-empty">No matches</div>`;
            const selectedOptions = [...select.options].filter(o => o.selected);
            const value = trigger.querySelector(".nex-select-value");
            if (value) {
                if (isMulti) value.textContent = selectedOptions.length ? `${selectedOptions.length} selected` : "Select…";
                else {
                    const selected = select.options[select.selectedIndex];
                    const color = String(selected?.dataset?.color || "").trim();
                    const dot = color && /^#[0-9a-f]{6}$/i.test(color) ? `<span class="nex-trigger-role-dot" style="background:${escapeHtml(color)}"></span>` : "";
                    value.innerHTML = `${dot}${escapeHtml(selected?.textContent || "Select…")}`;
                }
            }
            list.querySelectorAll(".nex-select-option").forEach(btn => btn.addEventListener("click", e => {
                e.preventDefault(); e.stopPropagation();
                const option = [...select.options].find(o => String(o.value) === String(btn.dataset.value || ""));
                if (!option) return;
                if (isMulti) {
                    option.selected = !option.selected;
                    select.dispatchEvent(new Event("change", { bubbles:true }));
                    syncOptions(search.value);
                    return;
                }
                select.value = btn.dataset.value || "";
                select.dispatchEvent(new Event("change", { bubbles:true }));
                search.value = "";
                syncOptions("");
                close();
            }));
        }
        function position() {
            const r = trigger.getBoundingClientRect();
            const availableWidth = Math.max(220, window.innerWidth - 16);
            const width = Math.min(Math.max(r.width, 300), Math.min(520, availableWidth));
            const spaceBelow = Math.max(0, window.innerHeight - r.bottom - 8);
            const spaceAbove = Math.max(0, r.top - 8);
            const desired = Math.min(520, Math.max(320, 48 + Math.min(10, select.options.length || 0) * 40));
            const openUp = desired > spaceBelow && spaceAbove > spaceBelow;
            const height = openUp ? Math.min(desired, Math.max(180, spaceAbove)) : Math.min(desired, Math.max(180, spaceBelow));
            menu.style.width = `${Math.min(width, availableWidth)}px`;
            menu.style.maxHeight = `${Math.max(180, height)}px`;
            menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
            if (openUp) { menu.style.top = "auto"; menu.style.bottom = `${Math.max(8, window.innerHeight - r.top + 6)}px`; }
            else { menu.style.bottom = "auto"; menu.style.top = `${Math.min(window.innerHeight - height - 8, r.bottom + 6)}px`; }
        }
        function close() { wrap.classList.remove("open"); menu.style.display = "none"; search.value = ""; syncOptions(""); }
        trigger.addEventListener("click", e => {
            e.preventDefault(); e.stopPropagation();
            if (select.disabled || wrap.classList.contains("nex-single-option")) return;
            const open = !wrap.classList.contains("open");
            document.querySelectorAll(".nex-custom-select.open").forEach(x => x.classList.remove("open"));
            document.querySelectorAll(".nex-select-menu").forEach(x => x.style.display = "none");
            if (open) { wrap.classList.add("open"); menu.style.display = "flex"; search.value = ""; syncOptions(""); position(); setTimeout(() => search.focus(), 0); }
        });
        search.addEventListener("input", () => { syncOptions(search.value); position(); });
        search.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
        select.addEventListener("change", () => syncOptions(search.value));
        const observer = new MutationObserver(() => { trigger.disabled = select.disabled; syncOptions(search.value); });
        observer.observe(select, { childList:true, subtree:true, attributes:true, attributeFilter:["disabled"] });
        window.addEventListener("resize", () => { if (wrap.classList.contains("open")) position(); });
        window.addEventListener("scroll", () => { if (wrap.classList.contains("open")) position(); }, true);
        document.addEventListener("click", e => { if (!wrap.contains(e.target) && !menu.contains(e.target)) close(); });
        syncOptions("");
    }
}
function base64url(buf) {
    return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function makeVerifierAndChallenge() {
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(64)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return { verifier, challenge: base64url(digest) };
}
function getRedirectUri() {
    // Discord requires an exact redirect URI match. Do not strip the trailing slash
    // because Discord treats /NEXORIA and /NEXORIA/ as different redirect URIs.
    const configured = String(CFG?.REDIRECT_URI || "").trim();
    if (configured) return configured.replace(/\s+$/g, "");
    const base = getSiteBasePath();
    return `${window.location.origin}${base.endsWith("/") ? base : `${base}/`}`;
}
async function beginLogin({ silent = false, redirectPath = null, userInitiated = false } = {}) {
    if (silent && !userInitiated && localStorage.getItem("nexoria_explicit_logout") === "1") throw new Error("You are signed out. Start Discord login manually to continue.");
    if (!CFG.DISCORD_CLIENT_ID) {
        throw new Error("Discord login is not configured yet. Set DISCORD_CLIENT_ID in config.env and run the tunnel script again so the public site config is updated.");
    }
    const { verifier, challenge } = await makeVerifierAndChallenge();
    // Every login attempt gets a fresh PKCE verifier/state and therefore a fresh one-time Discord authorization code.
    sessionStorage.removeItem(LS.verifier);
    sessionStorage.removeItem("nexoria_discord_oauth_state");
    sessionStorage.setItem(LS.verifier, verifier);
    sessionStorage.setItem("tk_silent_login", silent ? "1" : "0");
    // A login started from the public landing page must continue into the dashboard,
    // not return to the landing page after Discord redirects back. Preserve a deep
    // link only when the user actually started from a protected application route.
    const currentRoute = routes.parse();
    const isLanding = currentRoute.screen === "landing";
    const requestedRedirect = String(redirectPath || (isLanding ? "/dashboard" : `${window.location.pathname}${window.location.search}${window.location.hash}`) || "/dashboard");
    sessionStorage.setItem("tk_post_login_redirect", requestedRedirect);
    const state = `dc_${crypto.randomUUID()}`;
    sessionStorage.setItem("nexoria_discord_oauth_state", state);
    const params = new URLSearchParams({
        client_id: CFG.DISCORD_CLIENT_ID,
        redirect_uri: getRedirectUri(),
        response_type: "code",
        scope: (Array.isArray(CFG.OAUTH_SCOPES) ? CFG.OAUTH_SCOPES : ["identify", "guilds"]).filter(x => ["identify", "guilds"].includes(x)).join(" ") || "identify guilds",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        // Logged-in users can reuse the Discord session silently. A logged-out
        // browser must always get a real account-selection/login step so an old
        // Discord session cannot make NEXORIA appear verified automatically.
        prompt: silent && getSession() ? "none" : "select_account",
    });
    window.location.href = `https://discord.com/oauth2/authorize?${params.toString()}`;
}
async function exchangeCodeForToken(code) {
    const verifier = sessionStorage.getItem(LS.verifier);
    if (!verifier) throw new Error("The OAuth session expired. Please start Discord login again.");
    let res2;
    try {
        res2 = await fetch(`${CFG.LOCAL_BOT_URL}/oauth/exchange`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code, verifier, redirect_uri: getRedirectUri() }),
        });
    } catch {
        throw new Error("Could not complete login. Is your bot running?");
    }
    const data = await res2.json().catch(() => ({}));
    if (!res2.ok) throw new Error(data?.error || "Could not complete login. Please start Discord login again to generate a fresh authorization code.");
    sessionStorage.removeItem(LS.verifier);
    return data;
}
const DEVICE_ID_KEY = "nexoria_device_identity_v1";
function getDeviceIdentityToken() {
    let token = localStorage.getItem(DEVICE_ID_KEY);
    if (!token || !/^[A-Za-z0-9_-]{40,256}$/.test(token)) {
        const bytes = new Uint8Array(48);
        crypto.getRandomValues(bytes);
        token = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
        localStorage.setItem(DEVICE_ID_KEY, token);
    }
    return token;
}
function saveSession(tokenData, user) {
    localStorage.removeItem("nexoria_explicit_logout");
    localStorage.setItem(LS.token, tokenData.access_token);
    localStorage.setItem(LS.tokenExpiry, String(Date.now() + Number(tokenData.expires_in || 604800) * 1000));
    if (tokenData.refresh_token) localStorage.setItem(LS.refresh, tokenData.refresh_token);
    localStorage.setItem(LS.user, JSON.stringify(user));
    window.dispatchEvent(new CustomEvent("nexoria-session-changed"));
}
async function registerAuthenticatedUser(accessToken) {
    if (!accessToken) return null;
    try {
        const response = await fetch(`${CFG.LOCAL_BOT_URL}/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
            body: JSON.stringify({ deviceToken: getDeviceIdentityToken() }),
            signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) return null;
        return await response.json().catch(() => null);
    } catch (e) {
        console.debug("[auth] Local authentication registration unavailable:", e?.message || e);
        return null;
    }
}

function getSession() {
    const token = localStorage.getItem(LS.token);
    const expiry = Number(localStorage.getItem(LS.tokenExpiry) || 0);
    if (!token || Date.now() > expiry) return null;
    let user = null;
    try { user = JSON.parse(localStorage.getItem(LS.user) || "null"); } catch { localStorage.removeItem(LS.user); return null; }
    if (!user?.id) return null;
    return { token, user };
}
// Website analytics: record route views and active foreground time. The host resolves signed-in Discord identities; raw IP addresses are never stored. The host keeps only a keyed, one-way fingerprint of a broad network prefix for aggregate repeat-network counts.
(function initWebsiteAnalytics(){
    let visitorId=""; try { visitorId=localStorage.getItem("nx_analytics_visitor")||""; if(!visitorId){visitorId=(crypto.randomUUID?.()||`${Date.now()}-${Math.random().toString(16).slice(2)}`);localStorage.setItem("nx_analytics_visitor",visitorId);} } catch {}
    let page="", started=Date.now(), lastSent=Date.now();
    function currentPage(){
        const path=String(location.pathname||"/").replace(/\b\d{15,22}\b/g,":id");
        const active=document.querySelector(".picker-panel.active, .screen.active, [data-module-id].active");
        const module=active?.getAttribute("data-module-id")||document.querySelector("[data-module-id].module-active")?.getAttribute("data-module-id");
        const title=document.querySelector(".picker-heading, h1");
        const label=module?`/modules/${module}`:(path.includes("ticket")?`/tickets${path.includes(":id")?"/:id":""}`:path);
        return `${label}${title?.textContent?.trim()?` · ${title.textContent.trim().slice(0,70)}`:""}`.slice(0,180);
    }
    async function send(event,seconds){
        if(!page)return;
        const token=(()=>{try{return localStorage.getItem(LS.token)||"";}catch{return "";}})();
        const body=JSON.stringify({page,seconds,event,visitorId});
        try { const headers={"Content-Type":"application/json","X-NEXORIA-SITE":"1"}; if(token)headers.Authorization=`Bearer ${token}`; const targets=orderedBotTargets(); if(!targets.length)return; await fetch(`${targets[0].url}/api/analytics/page`,{method:"POST",headers,body,keepalive:true,mode:"cors"}); } catch {}
    }
    function flush(){const now=Date.now();if(document.visibilityState==="visible"){const seconds=Math.min(120,Math.max(0,Math.round((now-lastSent)/1000)));if(seconds)void send("time",seconds);}lastSent=now;}
    function changePage(){const next=currentPage();if(next===page)return;flush();page=next;started=lastSent=Date.now();void send("view",0);}
    setTimeout(changePage,1200); setInterval(()=>{if(document.visibilityState==="visible")flush();},15000);
    document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")flush();else lastSent=Date.now();});
    window.addEventListener("popstate",()=>setTimeout(changePage,50));
    const observer=new MutationObserver(()=>{if(!window.__nxAnalyticsRouteCheck){window.__nxAnalyticsRouteCheck=true;setTimeout(()=>{window.__nxAnalyticsRouteCheck=false;changePage();},250);}});
    if(document.body)observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["class","data-module-id"]});
    else window.addEventListener("DOMContentLoaded",()=>{if(document.body)observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["class","data-module-id"]});},{once:true});
})();

// Native browser context menu / DevTools shortcuts are available to the bot owner
// and explicitly granted trusted admins. Eligibility is verified server-side against
// the Discord OAuth bearer token; never trust a user ID supplied by the browser.
// The Advanced Builder may still show its own app-specific context menu.
let publicConfigRefreshAt = 0;
let __nexoriaDevToolsAllowed = false;
let __nexoriaDevToolsChecked = false;
let __nexoriaDevToolsRequest = null;
async function refreshDevToolsEligibility(force = false) {
    if (!force && __nexoriaDevToolsChecked) return __nexoriaDevToolsAllowed;
    if (__nexoriaDevToolsRequest) return __nexoriaDevToolsRequest;
    __nexoriaDevToolsChecked = false;
    __nexoriaDevToolsRequest = (async () => {
        try {
            const session = getSession();
            if (!session?.user?.id || !session?.token) {
                __nexoriaDevToolsAllowed = false;
                return false;
            }
            const result = await api("/admin/eligibility");
            __nexoriaDevToolsAllowed = Boolean(result?.eligible);
            return __nexoriaDevToolsAllowed;
        } catch (error) {
            __nexoriaDevToolsAllowed = false;
            console.warn("[security] Could not verify trusted-admin browser tools eligibility:", error?.message || error);
            return false;
        } finally {
            __nexoriaDevToolsChecked = true;
            __nexoriaDevToolsRequest = null;
        }
    })();
    return __nexoriaDevToolsRequest;
}
void refreshDevToolsEligibility();
window.addEventListener("nexoria-session-changed", () => {
    __nexoriaDevToolsAllowed = false;
    __nexoriaDevToolsChecked = false;
    void refreshDevToolsEligibility(true);
});
document.addEventListener("contextmenu", event => {
    if (__nexoriaDevToolsAllowed || !__nexoriaDevToolsChecked) return;
    if (event.target?.closest?.(".cc-vs-workspace")) return;
    event.preventDefault();
    event.stopPropagation();
}, true);
document.addEventListener("keydown", event => {
    // Do not intercept native DevTools shortcuts for verified bot owners / trusted admins.
    // Browsers control whether DevTools can open; a webpage cannot force it to appear.
    if (__nexoriaDevToolsAllowed || !__nexoriaDevToolsChecked) return;
    const key = String(event.key || "").toLowerCase();
    if (key === "f12" || (event.ctrlKey && event.shiftKey && ["i", "j", "c"].includes(key)) || (event.ctrlKey && key === "u")) {
        event.preventDefault();
        event.stopPropagation();
    }
}, true);
window.addEventListener("focus", () => {
    if (!__nexoriaDevToolsAllowed) void refreshDevToolsEligibility(true);
});

function wireGlobalSettingDirty(root){
    if(!root || root.dataset.nexGlobalDirtyReady==="1") return;
    root.dataset.nexGlobalDirtyReady="1";
    const shouldTrack=el=>{
        if(!el || !el.closest?.(".config-section")) return false;
        if(el.closest(".dc-modal,.cc-vs-editor,.cc-category-group")) return false;
        if(el.matches("input[type=search],input[type=file],button[data-no-dirty]")) return false;
        if(el.id && /search|filter|query/i.test(el.id)) return false;
        if(el.id === "nh-stats-period") return false;
        return el.matches("select,textarea,input:not([type=button]):not([type=submit]):not([type=hidden]),.toggle,[role=switch]");
    };
    root.addEventListener("change",e=>{ if(shouldTrack(e.target) && window.DC?.pageActions) window.DC.markPageDirty?.("Unsaved changes"); },true);
    root.addEventListener("input",e=>{ if(shouldTrack(e.target) && window.DC?.pageActions) window.DC.markPageDirty?.("Unsaved changes"); },true);
    root.addEventListener("click",e=>{ const el=e.target?.closest?.(".toggle,[role=switch]"); if(el && shouldTrack(el) && window.DC?.pageActions) window.DC.markPageDirty?.("Unsaved changes"); },true);
}

function clearSession(options = {}) {
    [LS.token, LS.tokenExpiry, LS.refresh, LS.user].forEach(k => localStorage.removeItem(k));
    if (options.explicit !== false) { localStorage.setItem("nexoria_explicit_logout", "1"); localStorage.setItem("nexoria_logged_out_at", String(Date.now())); }
    window.dispatchEvent(new CustomEvent("nexoria-session-changed"));
}
async function refreshStoredSession() {
    const refreshToken = localStorage.getItem(LS.refresh);
    if (!refreshToken) return null;
    const expiry = Number(localStorage.getItem(LS.tokenExpiry) || 0);
    if (localStorage.getItem(LS.token) && Date.now() < expiry - 120000) return getSession();
    try {
        const response = await fetch(`${CFG.LOCAL_BOT_URL}/oauth/refresh`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: refreshToken }) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.access_token) throw new Error(data.error || "Refresh failed");
        const user = await fetchMe(data.access_token);
        saveSession(data, user);
        void registerAuthenticatedUser(data.access_token);
        return getSession();
    } catch (e) {
        clearSession({ explicit: false });
        return null;
    }
}
async function fetchMe(token) {
    let res;
    try {
        res = await fetch("https://discord.com/api/users/@me", { headers: { Authorization: `Bearer ${token}` } });
    }
    catch {
        throw new Error("Couldn't reach Discord — check your internet connection and try again.");
    }
    if (!res.ok)
        throw new Error("Failed to load Discord profile");
    return res.json();
}
let discordGuildCache = null;
let discordGuildCacheAt = 0;
let discordGuildRequest = null;
let discordGuildRetryAt = 0;
async function fetchMyGuilds(token) {
    const now = Date.now();
    if (discordGuildCache && now - discordGuildCacheAt < 15000) return discordGuildCache;
    if (discordGuildRequest) return discordGuildRequest;
    if (discordGuildRetryAt > now) {
        await new Promise(r => setTimeout(r, discordGuildRetryAt - now));
    }
    discordGuildRequest = (async () => {
        const headers = { Authorization: `Bearer ${token}` };
        let res;
        try {
            res = await fetch("https://discord.com/api/users/@me/guilds", { headers, cache: "no-store" });
        } catch {
            throw new Error("Couldn't reach Discord — check your internet connection and try again.");
        }
        if (res.status === 401) {
            discordGuildCache = null;
            throw new Error("Your login has expired — please log in again.");
        }
        if (res.status === 429) {
            const retryAfterSec = Math.min(Math.max(Number(res.headers.get("retry-after")) || 3, 1), 15);
            discordGuildRetryAt = Date.now() + retryAfterSec * 1000;
            await new Promise(resolve => setTimeout(resolve, retryAfterSec * 1000));
            try {
                res = await fetch("https://discord.com/api/users/@me/guilds", { headers, cache: "no-store" });
            } catch {
                throw new Error("Couldn't reach Discord — check your internet connection and try again.");
            }
            if (res.status === 429) {
                const retry = Math.min(Math.max(Number(res.headers.get("retry-after")) || 5, 2), 20);
                discordGuildRetryAt = Date.now() + retry * 1000;
                throw new Error(`Discord is rate-limiting server access. Please wait ${Math.ceil(retry)} seconds and try again.`);
            }
        }
        if (!res.ok) throw new Error(`Failed to load your servers (HTTP ${res.status}).`);
        const data = await res.json();
        discordGuildCache = Array.isArray(data) ? data : [];
        discordGuildCacheAt = Date.now();
        discordGuildRetryAt = 0;
        return discordGuildCache;
    })();
    try { return await discordGuildRequest; } finally { discordGuildRequest = null; }
}

let accessibleBotGuildCache = null;
let accessibleBotGuildCacheAt = 0;
async function fetchAccessibleBotGuilds() {
    const now = Date.now();
    if (accessibleBotGuildCache && now - accessibleBotGuildCacheAt < 15000) return accessibleBotGuildCache;
    try {
        const data = await api("/guilds/accessible");
        accessibleBotGuildCache = Array.isArray(data?.servers) ? data.servers : [];
        accessibleBotGuildCacheAt = now;
    } catch {
        accessibleBotGuildCache = accessibleBotGuildCache || [];
    }
    return accessibleBotGuildCache;
}
function mergeAccessibleGuilds(guilds, accessible) {
    // The Discord OAuth guild list is the source of truth for membership.
    // /guilds/accessible may contain extra server metadata, but it must never
    // make a server appear when the logged-in user is not actually a member.
    const access = new Map((accessible || []).map(g => [String(g.id), g]));
    return (guilds || []).map(g => {
        const extra = access.get(String(g.id));
        return extra
            ? { ...g, ...extra, viewerRole: extra.viewerRole || g.viewerRole || null }
            : { ...g, viewerRole: g.viewerRole || null };
    });
}
function viewerGuildRank(g) {
    const role = String(g?.viewerRole || "").toLowerCase();
    if (role === "owner") return 1000000000;
    if (role === "co-owner") return 900000000;
    const explicit = Number(g?.viewerHighestRolePosition);
    if (Number.isFinite(explicit)) return explicit;
    if (role === "admin" || role === "trusted-admin" || role === "bot-owner") return 800000000;
    return 0;
}
function sortViewerGuilds(a, b) {
    const rankDiff = viewerGuildRank(b) - viewerGuildRank(a);
    if (rankDiff) return rankDiff;
    const membersDiff = (Number(b?.memberCount) || 0) - (Number(a?.memberCount) || 0);
    if (membersDiff) return membersDiff;
    return String(a?.name || "").localeCompare(String(b?.name || ""));
}

// ============================================================
// Shared sidebar/theme helpers
// ============================================================
const systemThemeQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
function resolveSystemTheme() { return systemThemeQuery && systemThemeQuery.matches ? "light" : "dark"; }
function applyTheme(theme) {
    const pref = ["light", "dark", "system"].includes(theme) ? theme : "system";
    const resolved = pref === "system" ? resolveSystemTheme() : pref;
    document.body.setAttribute("data-theme", resolved);
    localStorage.setItem(LS.theme, pref);
}
function getThemePreference() { return localStorage.getItem(LS.theme) || "system"; }
if (systemThemeQuery) {
    systemThemeQuery.addEventListener("change", () => { if (getThemePreference() === "system") applyTheme("system"); });
}
let adminEligibilityCache = null;
let adminEligibilityRequest = null;
async function maybeShowAdminPanelButton(slot) {
    const btn = slot?.querySelector?.(".sb-admin-panel-btn");
    if (!btn) return;
    const session = getSession();
    if (!session?.user?.id) { btn.style.display = "none"; return; }
    if (adminEligibilityCache === null && !adminEligibilityRequest) {
        adminEligibilityRequest = api(`/admin/eligibility?discordUserId=${encodeURIComponent(session.user.id)}`)
            .then(result => { adminEligibilityCache = Boolean(result?.eligible); return adminEligibilityCache; })
            .catch(error => {
                // A temporary bridge failure must not permanently hide the button.
                console.warn("[admin] eligibility check failed; will retry", error);
                return false;
            })
            .finally(() => { adminEligibilityRequest = null; });
    }
    if (adminEligibilityRequest) await adminEligibilityRequest;
    btn.style.display = adminEligibilityCache ? "flex" : "none";
}
function quickNavMarkup(prefix = "quick-nav") {
    return `<div class="quick-nav-anchor dropdown-anchor">
      <button type="button" class="quick-nav-trigger icon-btn" id="${prefix}-trigger" aria-label="Quick navigation" title="Quick navigation">${icon("menu",18)}</button>
      <div class="quick-nav-panel dropdown-panel-floating" id="${prefix}-panel" style="display:none">
        <div class="dropdown-panel-title">Quick navigation</div>
        <button type="button" class="quick-nav-item" data-quick-route="/">${icon("home",16)}<span>Main Menu</span></button>
        <button type="button" class="quick-nav-item" data-quick-route="/my-tickets">${icon("tickets",16)}<span>My Tickets</span></button>
        <button type="button" class="quick-nav-item" data-quick-route="/my-cases">${icon("gavel",16)}<span>My Moderation Cases</span></button>
        <button type="button" class="quick-nav-item" data-quick-route="/invites">${icon("users",16)}<span>Invite Tracking</span></button>
        <button type="button" class="quick-nav-item" data-quick-route="/premium">${icon("premium",16)}<span>Premium</span></button>
        <button type="button" class="quick-nav-item" data-quick-panel="docs">${icon("document",16)}<span>Documentation</span></button>
        <button type="button" class="quick-nav-item" data-quick-panel="leaderboards">${icon("trophy",16)}<span>Leaderboards</span></button>
        <button type="button" class="quick-nav-item" data-quick-panel="status">${icon("status",16)}<span>Status</span></button>
        <button type="button" class="quick-nav-item" data-quick-route="/profile/?settings=profile">${icon("profile",16)}<span>User Settings</span></button>
      </div>
    </div>`;
}
function navigateUtilityPanel(panel) {
    // Account/admin surfaces are global picker pages, never module tabs inside
    // the previously selected server dashboard.
    if (panel === "profile" || panel === "admin") {
        pickerActivePanel=panel;
        routes.go(panel === "admin" ? "/admin" : "/profile/");
        void enterPicker(panel);
        return;
    }
    // Status is a global page, not a server module. Always use the dedicated
    // /status route so the sidebar button works from both the server dashboard
    // and the server picker, even when no server is currently selected.
    if (panel === "status") {
        pickerActivePanel = "status";
        routes.go("/status", false, true);
        void enterPicker("status");
        return;
    }
    const inDashboard = !!(currentGuild?.id && document.getElementById("screen-dashboard")?.classList.contains("active"));
    if (inDashboard) {
        currentPanelId = panel;
        currentTab = null;
        // Utility navigation must not be blocked by a dirty module form.
        if (routes.go(routes.moduleUrl(currentGuild.id, panel)) === false) return;
        void enterDashboard(panel, { tab: null });
        return;
    }
    pickerActivePanel = panel;
    const route = panel === "leaderboards" ? "/leaderboards/" : `/${panel}`;
    routes.go(route, false, true);
    void enterPicker(panel);
}
function wireQuickNav(prefix) {
    const trigger=document.getElementById(`${prefix}-trigger`), panel=document.getElementById(`${prefix}-panel`);
    if(!trigger || !panel || trigger.dataset.wired === "1") return;
    trigger.dataset.wired="1";
    for(const [route,count] of quickNavUnreadCounts) setQuickNavUnreadBadge(route,count);
    trigger.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); panel.style.display = panel.style.display === "none" ? "block" : "none"; });
    panel.querySelectorAll("[data-quick-route], [data-quick-panel]").forEach(btn => btn.addEventListener("click", e => {
        e.preventDefault();
        panel.style.display="none";
        const utilityPanel = btn.dataset.quickPanel;
        if (utilityPanel) { navigateUtilityPanel(utilityPanel); return; }
        const route=btn.dataset.quickRoute || "/";
        if(route === "/") { routes.go("/", true, true); void renderFromRoute(); return; }
        routes.go(route);
        void renderFromRoute();
    }));
    document.addEventListener("click", e => { if(!panel.contains(e.target) && !trigger.contains(e.target)) panel.style.display="none"; });
}

function renderSidebarBottom(slotId) {
    const slot = document.getElementById(slotId);
    if (!slot) return;
    const session = getSession();
    if (!session?.user) {
        slot.innerHTML = "";
        return;
    }
    const supportUrl = String(CFG?.DISCORD_SUPPORT_URL || CFG?.DISCORD_SERVER_LINK || "").trim();
    const theme = getThemePreference();
    const themeOptions = [
        { id: "light", label: "Light", icon: "theme-light" },
        { id: "dark", label: "Dark", icon: "theme-dark" },
        { id: "system", label: "System", icon: "theme-system" },
    ];
    const current = themeOptions.find(x => x.id === theme) || themeOptions[2];
    slot.innerHTML = `
      <div class="sidebar-bottom">
        <button type="button" class="nav-item sb-back-main-link">${icon("arrow-left")}<span>Back to Main Menu</span></button>
        <button type="button" class="nav-item sb-ask-docs-link">${icon("message")}<span>Ask docs</span></button>
        <button type="button" class="nav-item sb-docs-link">${icon("document")}<span>Documentation</span></button>
        ${supportUrl ? `<a href="${escapeHtml(supportUrl)}" target="_blank" rel="noopener noreferrer" class="nav-item sb-discord-link">${icon("discord")}<span>Support Server</span></a>` : ""}
        <div class="sidebar-profile-anchor">
          <div class="sidebar-profile sb-profile-trigger">
            <img class="sidebar-profile-avatar" src="${escapeHtml(avatarUrl(session.user))}" alt="">
            <div class="sidebar-profile-name">${escapeHtml(session.user.username || "Discord user")}</div>
            <span style="margin-left:auto">${icon("chevron-up",14)}</span>
          </div>
          <div class="sidebar-profile-menu sb-profile-menu" style="display:none">
          <div class="sidebar-profile-menu-header">
            <img class="sidebar-profile-avatar" src="${escapeHtml(avatarUrl(session.user))}" alt="">
            <div><div class="sidebar-profile-name">${escapeHtml(session.user.username || "Discord user")}</div><div class="field-hint" style="margin-top:1px">@${escapeHtml(session.user.username || "")}</div></div>
          </div>
          <button type="button" class="kebab-menu-item sb-profile-btn">${icon("user-profile")} User Settings</button>
          <button type="button" class="kebab-menu-item sb-admin-panel-btn" style="display:none">${icon("admin")} Admin Panel</button>
            <button type="button" class="kebab-menu-item danger sb-logout-btn">${icon("logout")} Log out</button>
          </div>
        </div>
      </div>`;

    void maybeShowAdminPanelButton(slot);

    const leaderboardsLink = slot.querySelector(".sb-leaderboards-link");
    slot.querySelector(".sb-ask-docs-link")?.addEventListener("click", () => openDocsAssistant());
    const docsLink = slot.querySelector(".sb-docs-link");
    const backMain = slot.querySelector(".sb-back-main-link");
    const menu = slot.querySelector(".sb-profile-menu");
    const trigger = slot.querySelector(".sb-profile-trigger");
    const profileBtn = slot.querySelector(".sb-profile-btn");
    const logoutBtn = slot.querySelector(".sb-logout-btn");
    const adminPanelBtn = slot.querySelector(".sb-admin-panel-btn");

    backMain?.addEventListener("click", e => { e.preventDefault(); routes.go("/", true, true); void renderFromRoute(); });
    docsLink?.addEventListener("click", e => {
        e.preventDefault();
        if (currentGuild?.id && document.getElementById("screen-dashboard")?.classList.contains("active")) {
            currentPanelId = "docs"; currentTab = null;
            if (routes.go(routes.moduleUrl(currentGuild.id, "docs")) === false) return;
            void enterDashboard("docs");
        } else {
            pickerActivePanel = "docs";
            routes.go("/docs");
            void enterPicker("docs");
        }
    });
    leaderboardsLink?.addEventListener("click", e => {
        e.preventDefault();
        if (menu) menu.style.display = "none";
        navigateUtilityPanel("leaderboards");
    });
    document.addEventListener("click", e => {
        if (menu && trigger && !menu.contains(e.target) && !trigger.contains(e.target)) menu.style.display = "none";
    });
    trigger?.addEventListener("click", e => {
        e.stopPropagation();
        if (!menu) return;
        menu.style.display = menu.style.display === "none" ? "block" : "none";
    });
    logoutBtn?.addEventListener("click", () => { clearSession(); ["tk_post_login_redirect","tk_redirect_path","tk_silent_login","nexoria_discord_oauth_state"].forEach(k=>sessionStorage.removeItem(k)); routes.go("/", true, true); showScreen("screen-landing"); });
    profileBtn?.addEventListener("click", e => {
        e.preventDefault();
        if (menu) menu.style.display = "none";
        pickerActivePanel = "profile";
        routes.go("/profile/");
        void enterPicker("profile");
    });
    adminPanelBtn?.addEventListener("click", () => {
        if (menu) menu.style.display = "none";
        pickerActivePanel = "admin";
        routes.go("/admin");
        void enterPicker("admin");
    });
}
function initials(name) {
    const value = String(name || "?").trim();
    if (!value) return "?";
    return value.split(/\s+/).slice(0, 2).map(x => x[0]).join("").slice(0, 2).toUpperCase();
}
function guildIconUrl(guild, size = 128) {
    if (guild?.iconUrl) return String(guild.iconUrl);
    if (guild?.guildIconUrl) return String(guild.guildIconUrl);
    if (guild?.iconURL) return String(guild.iconURL);
    if (!guild?.id || !guild?.icon) return "";
    const id = encodeURIComponent(String(guild.id));
    const hashRaw = String(guild.icon).trim();
    const hash = encodeURIComponent(hashRaw);
    const format = hashRaw.startsWith("a_") ? "gif" : "webp";
    const px = Math.max(32, Math.min(4096, Number(size) || 128));
    // media.discordapp.net is Discord's image proxy and is generally more
    // tolerant of browser/CDN caching than the raw CDN host.
    return `https://media.discordapp.net/icons/${id}/${hash}.${format}?size=${px}&quality=lossless`;
}
function initialsFallback(name) {
    const text = String(name || "Server").trim();
    if (!text) return "SV";
    const parts = text.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    const compact = text.replace(/[^A-Za-z0-9]/g, "");
    return (compact.slice(0, 2) || "SV").toUpperCase();
}

function guildInitials(name) {
  const text = String(name || "Server").trim();
  if (!text) return "SV";
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  const compact = text.replace(/[^A-Za-z0-9]/g, "");
  return (compact.slice(0, 2) || "SV").toUpperCase();
}

function guildIconHtml(guild, className = "server-icon", size = 128) {
    const safeClass = escapeHtml(className);
    const fallbackClass = safeClass.endsWith("-image") ? safeClass.slice(0, -6) : safeClass;
    // Servers without an icon show the server initials instead of a generic icon.
    // Example: "bot test" -> "BT".
    const initials = (typeof guildInitials === "function" ? guildInitials(guild?.name || "Server") : initialsFallback(guild?.name || "Server"));
    const url = guildIconUrl(guild, size);
    const fallbackHtml = `<span class="${fallbackClass}-fallback nexoria-guild-emoji-fallback" aria-label="Server has no icon"><span class="nexoria-guild-initials" aria-hidden="true">${escapeHtml(initials)}</span></span>`;
    if (!url) return fallbackHtml;
    const id = encodeURIComponent(String(guild?.id || ""));
    const hashRaw = String(guild?.icon || "").trim();
    const format = hashRaw.startsWith("a_") ? "gif" : "webp";
    const px = Math.max(32, Math.min(4096, Number(size) || 128));
    const backup = hashRaw ? `https://cdn.discordapp.com/icons/${id}/${encodeURIComponent(hashRaw)}.${format}?size=${px}` : "";
    // Keep fallback data as plain text.  The old implementation stored encoded
    // HTML in a data attribute; malformed/legacy cached markup could leak pieces
    // like `DC">` into the server name.  Plain text cannot break the img tag.
    return `<img class="${safeClass}" src="${escapeHtml(url)}" data-icon-fallback="${escapeHtml(backup)}" data-icon-fallback-text="${escapeHtml((typeof guildInitials === "function" ? guildInitials(guild?.name || "Server") : initialsFallback(guild?.name || "Server")))}" data-icon-fallback-class="${escapeHtml(fallbackClass)}" alt="" loading="lazy" decoding="async" onerror="nexoriaGuildIconError(this)">`;
}
window.nexoriaGuildIconError = function(img) {
    if (!img || img.dataset.iconFailed === "1") return;
    if (img.dataset.iconFallback) {
        const u = img.dataset.iconFallback;
        img.dataset.iconFallback = "";
        img.src = u;
        return;
    }
    img.dataset.iconFailed = "1";
    const cls = escapeHtml(img.dataset.iconFallbackClass || "server-icon");
    const initials = escapeHtml(img.dataset.iconFallbackText || "?");
    img.outerHTML = `<span class="${cls}-fallback nexoria-guild-emoji-fallback" aria-hidden="true"><span class="nexoria-guild-initials">${initials}</span></span>`;
};
window.nexoriaEmailAvatarError = function(img) {
    if (!img) return;
    const sources = String(img.dataset.avatarSources || "").split("|").map(x => x.trim()).filter(Boolean);
    const index = Number(img.dataset.avatarSourceIndex || 0);
    if (index < sources.length) {
        img.dataset.avatarSourceIndex = String(index + 1);
        img.src = sources[index];
        return;
    }
    const email = String(img.dataset.emailAvatar || "").trim();
    img.onerror = null;
    if (email) {
        img.src = emailAvatarFallbackDataUrl(email);
        img.dataset.emailFallback = "1";
    } else {
        img.removeAttribute("src");
        img.style.opacity = ".35";
    }
};
function emailAvatarFallbackDataUrl(email) {
    const value = String(email || "").trim().toLowerCase();
    let hash = 2166136261;
    for (const ch of value) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
    const hue = hash % 360;
    const local = (value.split("@")[0] || "?").replace(/[^a-z0-9]+/gi, " ").trim();
    const initials = (local.split(/\s+/).filter(Boolean).slice(0,2).map(x => x[0]).join("") || local.slice(0,2) || "@").toUpperCase().replace(/[&<>"']/g, "");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="hsl(${hue} 72% 58%)"/><stop offset="1" stop-color="hsl(${(hue+55)%360} 72% 42%)"/></linearGradient></defs><rect width="96" height="96" rx="24" fill="url(#g)"/><text x="48" y="57" text-anchor="middle" font-family="Arial,sans-serif" font-size="30" font-weight="800" fill="white">${initials}</text></svg>`;
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}
function avatarUrl(user) {
    if (user?.avatarUrl) return String(user.avatarUrl);
    const id = encodeURIComponent(String(user?.id || "0"));
    const hash = String(user?.avatar || "").trim();
    if (hash) {
        const ext = hash.startsWith("a_") ? "gif" : "webp";
        return `https://cdn.discordapp.com/avatars/${id}/${encodeURIComponent(hash)}.${ext}?size=128`;
    }
    const disc = String(user?.discriminator || "0");
    const index = /^\d+$/.test(disc) ? Number(disc) % 5 : 0;
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}
function inviteUrl(guildId) {
    const clientId = String(CFG?.DISCORD_CLIENT_ID || "").trim();
    if (!clientId) return "#";
    const params = new URLSearchParams({ client_id: clientId, permissions: String(CFG?.BOT_PERMISSIONS || "8"), scope: "bot applications.commands" });
    if (guildId) params.set("guild_id", String(guildId));
    return `https://discord.com/oauth2/authorize?${params.toString()}`;
}
function loadingBlock(message = "Loading…") {
    return `<div class="loading-wrap"><div class="spinner"></div><div>${escapeHtml(message)}</div></div>`;
}
function serverLoadingMarkup(stage = "grabbing", compact = false) {
    const validating = stage === "validating";
    const grabbingClass = validating ? "done" : "active";
    const validatingClass = validating ? "active" : "pending";
    return `<div class="server-loading-scene ${compact ? "compact" : ""}" data-server-loading-stage="${stage}">
      <div class="nexoria-signal-art" aria-hidden="true">
        <span class="nexoria-signal-ring ring-a"></span>
        <span class="nexoria-signal-ring ring-b"></span>
        <span class="nexoria-signal-ring ring-c"></span>
        <span class="nexoria-signal-core"><i></i></span>
        <span class="nexoria-signal-scan"></span>
        <span class="nexoria-signal-particle p-a"></span><span class="nexoria-signal-particle p-b"></span><span class="nexoria-signal-particle p-c"></span>
      </div>
      <div class="server-loading-copy"><strong>${validating ? "VERIFYING YOUR SERVERS" : "CONNECTING TO DISCORD"}</strong><span>${validating ? "Checking access and preparing your server list" : "Securely retrieving the servers available to you"}</span></div>
      <div class="server-loading-steps">
        <div class="server-loading-step ${grabbingClass}"><span class="step-icon">${validating ? "✓" : "•"}</span><strong>GRABBING SERVERS</strong></div>
        <div class="server-loading-step ${validatingClass}"><span class="step-icon">${validating ? "•" : "○"}</span><strong>VALIDATING SERVERS</strong></div>
      </div>
      <div class="server-loading-progress"><i></i></div>
    </div>`;
}
function setServerLoadingStage(host, stage, compact = false) {
    if (!host) return;
    host.classList.add("server-grid-loading");
    host.innerHTML = serverLoadingMarkup(stage, compact);
}
function serverValidationDelay(ms = 900) { return new Promise(resolve => setTimeout(resolve, ms)); }
applyTheme(getThemePreference());

function isAdmin(guild) {
    if (!guild) return false;
    if (guild.owner === true) return true;
    try { return (BigInt(String(guild.permissions || "0")) & BigInt(ADMINISTRATOR)) === BigInt(ADMINISTRATOR); } catch { return false; }
}
async function refreshPublicConfig() {
    const now = Date.now();
    if (now - publicConfigRefreshAt < 1000) return Boolean(CFG?.LOCAL_BOT_URL || CFG?.HOSTS?.length || CFG?.LOCAL_BOT_URLS?.length);
    publicConfigRefreshAt = now;
    try {
        if (!CFG) await loadPublicConfig();
        const next = await fetchPublicConfigJson(`&runtime=${now}`);
        if (!next) return Boolean(CFG?.LOCAL_BOT_URL || CFG?.HOSTS?.length || CFG?.LOCAL_BOT_URLS?.length);
        if (next && typeof next === "object") {
            // Replace the runtime host list instead of merging it. Merging here
            // kept dead Quick-Tunnel URLs from older sessions alive forever, which
            // made the browser keep retrying expired trycloudflare.com hosts.
            const previous = CFG || {};
            CFG = { ...next };
            window.NEXORIA_CONFIG = CFG;
            const nextTargets = getBotTargets();
            const nextActive = String(CFG.LOCAL_BOT_URL || "").trim().replace(/\/$/, "");
            const currentStillConfigured = activeBotUrl && nextTargets.some(t => t.url === activeBotUrl) && (!nextActive || activeBotUrl === nextActive || !hostIsExhausted(activeBotUrl) && !hostIsCoolingDown(activeBotUrl) && (hostFailureCounts.get(activeBotUrl) || 0) === 0);
            activeBotUrl = currentStillConfigured ? activeBotUrl : (nextActive || nextTargets[0]?.url || "");
            // Keep the runtime main URL aligned with the selected host. A dead URL
            // in the published config must not overwrite a working failover on refresh.
            if (activeBotUrl && nextTargets.some(t => t.url === activeBotUrl)) CFG.LOCAL_BOT_URL = activeBotUrl;
            for (const key of [...hostFailureCounts.keys()]) {
                if (!nextTargets.some(t => t.url === key)) hostFailureCounts.delete(key);
            }
            for (const key of [...hostRetryAfter.keys()]) {
                if (!nextTargets.some(t => t.url === key)) hostRetryAfter.delete(key);
            }
        }
    } catch {}
    return Boolean(CFG?.LOCAL_BOT_URL || CFG?.HOSTS?.length || CFG?.LOCAL_BOT_URLS?.length);
}

let botStatusState = "checking";
let botStatusFailedAt = 0;
let botStatusCheckFailures = 0;
let activeBotUrl = "";
const HOST_FAIL_LIMIT = 3;
const hostFailureCounts = new Map();
const hostSuccessCounts = new Map();
const hostRetryAfter = new Map();
const HOST_RETRY_BACKOFF_MS = 8000;

function getBotTargets() {
    const seen = new Set();
    const targets = [];
    const add = (url, id = "") => {
        const clean = String(url || "").trim().replace(/\/$/, "");
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        targets.push({ url: clean, id: String(id || "").trim() });
    };
    // LOCAL_BOT_URL is the only host URL published now and always comes first.
    // HOSTS / LOCAL_BOT_URLS are only read from old config files and can never outrank it.
    add(CFG?.LOCAL_BOT_URL, CFG?.NEXORIA_HOST_ID);
    if (Array.isArray(CFG?.HOSTS)) {
        for (const host of CFG.HOSTS) {
            if (host && typeof host === "object") add(host.url, host.id);
            else add(host);
        }
    }
    if (Array.isArray(CFG?.LOCAL_BOT_URLS)) {
        for (const url of CFG.LOCAL_BOT_URLS) add(url);
    }
    return targets;
}

function setActiveBotUrl(url) {
    const clean = String(url || "").trim().replace(/\/$/, "");
    if (clean) {
        activeBotUrl = clean;
        if (CFG) CFG.LOCAL_BOT_URL = clean;
    }
}

function recordHostFailure(url) {
    const clean = String(url || "").trim().replace(/\/$/, "");
    if (!clean) return 0;
    const next = (hostFailureCounts.get(clean) || 0) + 1;
    hostFailureCounts.set(clean, next);
    hostSuccessCounts.delete(clean);
    if (next >= HOST_FAIL_LIMIT) hostRetryAfter.set(clean, Date.now() + HOST_RETRY_BACKOFF_MS);
    return next;
}

function recordHostSuccess(url) {
    const clean = String(url || "").trim().replace(/\/$/, "");
    if (!clean) return;
    hostFailureCounts.set(clean, 0);
    hostSuccessCounts.set(clean, (hostSuccessCounts.get(clean) || 0) + 1);
    hostRetryAfter.delete(clean);
}

function hostIsExhausted(url) {
    return (hostFailureCounts.get(String(url || "").trim().replace(/\/$/, "")) || 0) >= HOST_FAIL_LIMIT;
}
function hostIsCoolingDown(url) {
    const clean = String(url || "").trim().replace(/\/$/, "");
    return !!clean && Number(hostRetryAfter.get(clean) || 0) > Date.now();
}

function orderedBotTargets() {
    const targets = getBotTargets();
    if (!targets.length) return [];
    const active = activeBotUrl;
    const preferred = targets.find(t => t.url === active && !hostIsExhausted(t.url) && !hostIsCoolingDown(t.url));
    const healthy = targets.filter(t => !hostIsExhausted(t.url) && !hostIsCoolingDown(t.url) && t.url !== active);
    const exhausted = targets.filter(t => hostIsExhausted(t.url) && !hostIsCoolingDown(t.url));
    const ordered = [
        ...(preferred ? [preferred] : []),
        ...healthy.sort((a,b) => (hostFailureCounts.get(a.url)||0) - (hostFailureCounts.get(b.url)||0)),
        ...exhausted
    ];
    // When every configured host is cooling down, return no target. The caller
    // reports the bridge as temporarily unavailable and the next poll retries
    // after the cooldown instead of spamming a dead Quick Tunnel.
    return ordered;
}

function selectNextBotTarget(failedUrl) {
    const targets = getBotTargets();
    const next = targets.find(t => t.url !== failedUrl && !hostIsCoolingDown(t.url));
    if (next) setActiveBotUrl(next.url);
    return next || null;
}

async function pingLocalBot() {
    try { await refreshPublicConfig(); } catch (e) { console.warn("[status] public config refresh failed:", e?.message || e); }
    const targets = orderedBotTargets();
    // Establish the configured main URL before probing it, so a failed first
    // request can immediately switch to the next configured host.
    if (!activeBotUrl && targets.length) setActiveBotUrl(targets[0].url);
    if (!targets.length) {
        if (!botStatusFailedAt) botStatusFailedAt = Date.now();
        botStatusCheckFailures++;
        botStatusState = botStatusCheckFailures >= 3 ? "offline" : "checking";
        return null;
    }
    const onlineHosts = [];
    let selected = null;
    let preferredLeaderUrl = "";
    for (const target of targets) {
        const startedAt = performance.now();
        try {
            const response = await fetch(`${target.url}/status`, {
                method: "GET", headers: { "Accept": "application/json", "X-NEXORIA-SITE": "1" },
                cache: "no-store", signal: AbortSignal.timeout(3000)
            });
            if (!response.ok) {
                recordHostFailure(target.url);
                // Any non-success status means this URL is not a usable bot endpoint.
                // Switch the main URL immediately instead of waiting for five polls.
                if (target.url === activeBotUrl) {
                    hostRetryAfter.set(target.url, Date.now() + HOST_RETRY_BACKOFF_MS);
                    selectNextBotTarget(target.url);
                }
                continue;
            }
            const data = await response.json();
            if (!data || typeof data !== "object" || !data.online) {
                recordHostFailure(target.url);
                if (target.url === activeBotUrl) {
                    hostRetryAfter.set(target.url, Date.now() + HOST_RETRY_BACKOFF_MS);
                    selectNextBotTarget(target.url);
                }
                continue;
            }
            recordHostSuccess(target.url);
            const hostId = String(data.hostId || target.id || "").trim();
            const latencyMs = Math.round(performance.now() - startedAt);
            onlineHosts.push({ id: hostId || target.url, instanceId: String(data.instanceId || "").trim(), url: target.url, latencyMs, dataUpdatedAt: data.dataUpdatedAt || null });
            if (!preferredLeaderUrl && data.leaderHostUrl) preferredLeaderUrl = String(data.leaderHostUrl).trim().replace(/\/$/, "");
            if (!selected) selected = { ...data, latencyMs, hostId: hostId || target.id || null, hostUrl: target.url };
        } catch {
            const count = recordHostFailure(target.url);
            // DNS/connection failures are treated as a dead Quick Tunnel immediately.
            // Keep the normal five-failure rule for real HTTP failures, but cool a dead
            // host down now so the browser does not print the same DNS error every second.
            hostRetryAfter.set(String(target.url).replace(/\/$/, ""), Date.now() + HOST_RETRY_BACKOFF_MS);
            if (target.url === activeBotUrl || count >= HOST_FAIL_LIMIT) selectNextBotTarget(target.url);
        }
    }
    if (selected) {
        const uniqueOnlineHosts = [];
        const seenHostKeys = new Set();
        for (const host of onlineHosts) {
            const key = String(host.instanceId || host.id || host.url || "").trim();
            if (!key || seenHostKeys.has(key)) continue;
            seenHostKeys.add(key);
            uniqueOnlineHosts.push(host);
        }
        const effectiveOnlineHosts = uniqueOnlineHosts.length ? uniqueOnlineHosts : onlineHosts;
        const leaderHost = preferredLeaderUrl && effectiveOnlineHosts.find(h => h.url === preferredLeaderUrl);
        if (leaderHost) {
            const leaderTarget = targets.find(t => t.url === leaderHost.url);
            if (leaderTarget) {
                // Prefer the elected host for all subsequent API writes/reads.
                try {
                    const leaderResponse = await fetch(`${leaderTarget.url}/status`, {
                        method: "GET", headers: { "Accept": "application/json", "X-NEXORIA-SITE": "1" },
                        cache: "no-store", signal: AbortSignal.timeout(2500)
                    });
                    if (leaderResponse.ok) {
                        const leaderData = await leaderResponse.json();
                        selected = { ...leaderData, latencyMs: leaderHost.latencyMs, hostId: leaderHost.id, hostUrl: leaderTarget.url };
                    }
                } catch {}
            }
        }
        setActiveBotUrl(selected.hostUrl);
        botStatusState = "online"; botStatusFailedAt = 0; botStatusCheckFailures = 0;
        selected.hosts = effectiveOnlineHosts; selected.hostCount = effectiveOnlineHosts.length;
        return selected;
    }
    if (!botStatusFailedAt) botStatusFailedAt = Date.now();
    botStatusCheckFailures++;
    botStatusState = botStatusCheckFailures >= 3 ? "offline" : "checking";
    return null;
}

async function api(path, options = {}) {
    if (!CFG?.LOCAL_BOT_URL && !getBotTargets().length)
        await refreshPublicConfig();
    const targets = orderedBotTargets();
    if (!targets.length)
        throw Object.assign(new Error("Error: NX-DISCORD-001"),{code:"NX-DISCORD-001"});
    const method = String(options.method || "GET").toUpperCase();
    const retryable = method === "GET" || method === "HEAD" || method === "PUT" || method === "PATCH";
    const maxAttemptsPerHost = retryable ? 3 : 1;
    let lastError = null;
    for (const target of targets) {
        if (hostIsExhausted(target.url) && targets.some(t => !hostIsExhausted(t.url))) continue;
        for (let attempt = 1; attempt <= maxAttemptsPerHost; attempt++) {
            try {
                const storedAccessToken = localStorage.getItem(LS.token) || "";
                const headers = {
                    "Accept": "application/json",
                    ...(options.body ? { "Content-Type": "application/json" } : {}),
                    "X-NEXORIA-SITE": "1",
                    ...(storedAccessToken ? { "Authorization": `Bearer ${storedAccessToken}` } : {}),
                    ...(options.headers || {})
                };
                const response = await fetch(`${target.url}${path}`, { ...options, headers, cache: "no-store", signal: options.signal || AbortSignal.timeout(10000) });
                const requestId = response.headers.get("X-NEXORIA-Request-ID") || "unknown";
                const contentType = String(response.headers.get("content-type") || "").toLowerCase();
                let payload = null;
                try { payload = contentType.includes("application/json") ? await response.json() : await response.text(); } catch (_) { payload = null; }
                if (response.ok) {
                    recordHostSuccess(target.url);
                    setActiveBotUrl(target.url);
                    return payload ?? {};
                }
                const detail = String(payload?.error || payload?.message || payload || `HTTP ${response.status}`);
                const expectedSilent = response.status === 409 && /\/tickets\/[^/]+\/review(?:$|[?])/.test(String(path));
                if (!expectedSilent) console.warn(`[api:${requestId}] ${method} ${path} -> HTTP ${response.status}`, detail);
                const errorCode = String(payload?.errorCode || (response.status===401?"NX-AUTH-001":response.status===403?"NX-PERM-001":response.status===404?"NX-RESOURCE-001":response.status===429?"NX-DISCORD-002":response.status>=500?"NX-API-001":"NX-INPUT-001"));
                const error = new Error(`Error: ${errorCode}`);
                error.status = response.status; error.statusCode = response.status; error.requestId = requestId; error.payload = payload; error.code = errorCode; error.publicErrorCode = payload?.publicErrorCode || null; error.originalMessage = detail;
                if (response.status === 401 && !String(path).startsWith("/oauth/refresh") && !options.__authRetry) {
                    const refreshed = await refreshStoredSession();
                    if (refreshed?.token) {
                        return api(path, { ...options, __authRetry: true });
                    }
                }
                if ([401,403,404].includes(response.status)) throw error;
                lastError = error;
                const count = recordHostFailure(target.url);
                if (count >= HOST_FAIL_LIMIT) break;
                if (retryable && attempt < maxAttemptsPerHost && [408,429,500,502,503,504].includes(response.status)) {
                    const retryAfter = Number(response.headers.get("retry-after"));
                    const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(10000, retryAfter * 1000) : 350 * attempt;
                    await new Promise(resolve => setTimeout(resolve, delay));
                    continue;
                }
                break;
            } catch (e) {
                if (e?.status) throw e;
                lastError = e;
                const count = recordHostFailure(target.url);
                // DNS/connection failures should fail over immediately and cool the
                // dead host so background polling does not hammer an expired tunnel.
                hostRetryAfter.set(String(target.url).replace(/\/$/, ""), Date.now() + HOST_RETRY_BACKOFF_MS);
                break;
            }
        }
        if (!hostIsExhausted(target.url)) continue;
        const next = selectNextBotTarget(target.url);
        if (next) continue;
    }
    throw Object.assign(new Error("Error: NX-DISCORD-001"),{code:"NX-DISCORD-001",originalMessage:lastError?.message||"Host connection failed"});
}

function renderStatusPip(el, botInfo, state = "normal") {
    el.classList.remove("online", "offline", "checking");
    if (state === "checking") {
        el.classList.add("checking");
        el.innerHTML = `<span class="status-dot"></span>Checking…`;
        return;
    }
    if (botInfo && botInfo.online) {
        el.classList.add("online");
        const latencyValue = botInfo.latencyMs != null ? Math.max(0, Math.round(Number(botInfo.latencyMs) || 0)) : null;
        const latency = latencyValue != null ? `${String(latencyValue).padStart(2, "0")}ms` : "—";
        const uptime = formatUptime(botInfo.uptimeSeconds, botInfo.uptimeMs);
        const hostIds = Array.isArray(botInfo.hosts) ? [...new Set(botInfo.hosts.map(h => String(h.id || "").trim()).filter(Boolean))] : [];
        const hostLabel = hostIds.length ? `Hosts ${hostIds.length}` : "Bot Servers";
        el.innerHTML = `<span class="status-dot"></span>${escapeHtml(hostLabel)} <span class="status-pip-sep">·</span> ${latency} <span class="status-pip-sep">·</span> Uptime ${uptime}`;
    }
    else {
        el.classList.add("offline");
        el.innerHTML = `<span class="status-dot"></span>Bot Servers down`;
    }
}
function formatUptime(seconds, uptimeMs = null) {
    // Readable uptime: 1h 1m 1s 10ms. Zero-value units are omitted except
    // seconds, and milliseconds are always exactly two digits.
    const msTotal = Number.isFinite(Number(uptimeMs)) && Number(uptimeMs) >= 0
        ? Math.floor(Number(uptimeMs))
        : Math.max(0, Math.floor(Number(seconds) || 0) * 1000);
    let remaining = msTotal;
    const days = Math.floor(remaining / 86400000); remaining %= 86400000;
    const hours = Math.floor(remaining / 3600000); remaining %= 3600000;
    const minutes = Math.floor(remaining / 60000); remaining %= 60000;
    const secs = Math.floor(remaining / 1000);
    const millis = Math.floor((remaining % 1000) / 10);
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    parts.push(`${secs}s`);
    parts.push(`${String(millis).padStart(2, "0")}ms`);
    return parts.join(" ");
}
function showScreen(id) {
    const target = String(id || "");
    document.querySelectorAll(".screen").forEach(screen => {
        screen.classList.toggle("active", screen.id === target);
    });
}
function timeAgoGlobal(iso) {
    if (!iso)
        return "—";
    const diffMs = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1)
        return "just now";
    if (mins < 60)
        return `${mins} minute${mins === 1 ? "" : "s"} ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24)
        return `${hours} hour${hours === 1 ? "" : "s"} ago`;
    const days = Math.floor(hours / 24);
    if (days < 30)
        return `${days} day${days === 1 ? "" : "s"} ago`;
    const months = Math.floor(days / 30);
    if (months < 12)
        return `${months} month${months === 1 ? "" : "s"} ago`;
    const years = Math.floor(months / 12);
    return `${years} year${years === 1 ? "" : "s"} ago`;
}
const ADMIN_TOKEN_STORAGE_KEY = "nexoria_admin_token";
function getAdminToken(){ try{return sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY)||localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY)||"";}catch{return "";} }
window.getAdminToken = getAdminToken;
function setAdminToken(token){ try{ if(token){sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY,String(token));} else {sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);} }catch{} }
// Admin requests use the same resilient multi-host API/failover as normal
// dashboard requests, with the dedicated X-Admin-Token session header added.
async function adminApi(path, options = {}) {
    const headers = { ...(options.headers || {}), "X-Admin-Token": getAdminToken() };
    return api(path, { ...options, headers });
}
window.adminApi = adminApi;
let botInfoCache = null;
let currentGuild = null;
let currentGuildDisabledModules = [];
let routeRetryTimer = null;
let routeRetryAttempt = 0;
let routeRenderInFlight = false;
function scheduleRouteRetry(reason = "temporary network failure") {
    if (routeRetryTimer)
        return;
    routeRetryAttempt = Math.min(routeRetryAttempt + 1, 8);
    const delay = Math.min(15000, 1000 * Math.pow(1.6, routeRetryAttempt - 1));
    console.warn(`[route] ${reason}; retrying in ${Math.round(delay)}ms.`);
    routeRetryTimer = setTimeout(async () => {
        routeRetryTimer = null;
        try {
            await renderFromRoute();
            routeRetryAttempt = 0;
        }
        catch (e) {
            scheduleRouteRetry(e?.message || "screen failed to render");
        }
    }, delay);
}
function retryInBackground(fn, label = "operation", delay = 1500) {
    let stopped = false;
    const run = async () => {
        if (stopped)
            return;
        try {
            await fn();
        }
        catch (e) {
            console.warn(`[retry] ${label} failed; retrying...`, e);
        }
        if (!stopped)
            setTimeout(run, delay);
    };
    run();
    return () => { stopped = true; };
}
async function boot() {
  try { if (!CFG) await loadPublicConfig(); } catch {}
  // An explicit logout is a hard browser-side sign-out. Do not refresh an old
  // Discord token before checking the flag, otherwise a refresh token can log
  // the user straight back in after pressing Log out.
  const explicitLogout = localStorage.getItem("nexoria_explicit_logout") === "1";
  if (!explicitLogout) await refreshStoredSession();
    const authCallbackPending = Boolean(new URL(window.location.href).searchParams.get("code") || new URL(window.location.href).searchParams.get("error"));
    const bootRoute = routes.parse();
    if (!authCallbackPending && !getSession() && bootRoute.screen !== "landing" && bootRoute.screen !== "verify" && localStorage.getItem("nexoria_explicit_logout") !== "1") {
        try {
            const target = `${window.location.pathname}${window.location.search}${window.location.hash}`;
            await beginLogin({ silent: true, redirectPath: target });
            return;
        } catch (e) { console.debug("[auth] protected-route login unavailable", e?.message || e); }
    }
    if (window.location.hash) {
        window.history.replaceState({}, "", window.location.pathname + window.location.search);
    }
    const redirectPath = sessionStorage.getItem("tk_redirect_path");
    if (redirectPath) {
        sessionStorage.removeItem("tk_redirect_path");
        window.history.replaceState({}, "", normalizePublicRoutePath(redirectPath));
    }
    const url = new URL(window.location.href);
    // Steam OpenID returns to GitHub Pages (same public-site redirect pattern as
    // Roblox). GitHub Pages cannot validate OpenID assertions, so relay the exact
    // query to the bot's HTTPS callback; only the bot validates and consumes it.
    if (url.searchParams.get("steamOpenId") === "1" && url.searchParams.has("openid.mode")) {
        try {
            await refreshPublicConfig();
            const targets = orderedBotTargets();
            let callback = null;
            for (const rawTarget of targets) {
                try {
                    const base = new URL(String(rawTarget || "").trim());
                    if (!/^https?:$/.test(base.protocol)) continue;
                    base.pathname = `${base.pathname.replace(/\/$/, "")}/oauth/steam/callback`;
                    base.search = url.search;
                    base.hash = "";
                    callback = base;
                    break;
                } catch (_) { /* Ignore malformed/stale host entries and try the next host. */ }
            }
            if (!callback) throw new Error("NEXORIA bot host URL is invalid or unavailable; the Steam sign-in response could not be verified.");
            window.location.replace(callback.toString());
            return;
        } catch (steamRelayError) {
            url.search = "";
            window.history.replaceState({}, "", url.pathname);
            await DCModal.alert(steamRelayError.message || "Could not forward the Steam sign-in response to NEXORIA.", { title: "Steam connection failed" });
        }
    }
    const code = url.searchParams.get("code");
    const callbackState = url.searchParams.get("state");
    const authError = url.searchParams.get("error");
    if (authError && sessionStorage.getItem("tk_silent_login") === "1") {
        sessionStorage.removeItem("tk_silent_login");
        url.searchParams.delete("error");
        url.searchParams.delete("error_description");
        url.searchParams.delete("state");
        window.history.replaceState({}, "", url.pathname + url.search);
        if (["login_required", "interaction_required", "consent_required"].includes(authError)) {
            const savedDestination = sessionStorage.getItem("tk_post_login_redirect") || "/dashboard";
            try { await beginLogin({ silent: false, redirectPath: savedDestination }); return; } catch {}
        }
        if (authError === "access_denied") { routes.go("/", true); showScreen("screen-landing"); return; }
    }
    const robloxAuth = sessionStorage.getItem("nexoria_roblox_oauth");
    let handledRobloxCallback = false;
    if (code && robloxAuth && callbackState) {
        try {
            const saved = JSON.parse(robloxAuth);
            // Only consume this callback when it is unmistakably the Roblox flow.
            // Discord OAuth can also return `code`/`state`; never let that callback
            // accidentally trigger the Roblox verifier.
            if (!saved || !saved.state || !String(saved.state).startsWith("rbx_") || saved.state !== callbackState) {
                // This is another OAuth provider's callback; leave it alone.
            } else {
                handledRobloxCallback = true;
            const data = await api("/oauth/roblox/exchange", { method: "POST", body: JSON.stringify({ code, code_verifier: saved.verifier, discordUserId: saved.discordUserId, redirect_uri: saved.redirectUri, verificationGuildId: saved.verificationGuildId || null }) });
            sessionStorage.removeItem("nexoria_roblox_oauth");
            url.searchParams.delete("code");
            url.searchParams.delete("state");
            window.history.replaceState({}, "", url.pathname + url.search);
                const savedRobloxReturn = sessionStorage.getItem("nexoria_roblox_return_path") || "/profile/?settings=integrations";
                if (saved.verificationFlow && saved.verificationGuildId) {
                    sessionStorage.removeItem(`nexoria_verification_auto_started_${saved.verificationGuildId}`);
                    const robloxLabel = String(data.account?.username || data.account?.displayName || data.account?.id || "Roblox account");
                    await DCModal.alert(`Roblox account ${robloxLabel} is connected. You are now in User Settings → Integrations. Return to Discord and click Complete Verification.`, { title: "Roblox connected" });
                    sessionStorage.setItem("nexoria_verification_return_notice", JSON.stringify({ guildId:String(saved.verificationGuildId), account:robloxLabel }));
                    sessionStorage.setItem("nexoria_roblox_return_path", `/profile/?settings=integrations&guildId=${encodeURIComponent(saved.verificationGuildId)}`);
                } else {
                    await DCModal.alert(`Connected Roblox account: ${data.account?.displayName || data.account?.username || data.account?.id}`, { title: "Roblox connected" });
                }
                sessionStorage.removeItem("nexoria_roblox_return_path");
                routes.go(savedRobloxReturn, true);
                renderFromRoute();
                return;
            }
        }
        catch (e) {
            sessionStorage.removeItem("nexoria_roblox_oauth");
            url.searchParams.delete("code");
            url.searchParams.delete("state");
            window.history.replaceState({}, "", url.pathname + url.search);
            await DCModal.alert(e.message || "Roblox connection failed", { title: "Roblox connection failed" });
        }
    }
    const discordLinkAuth = sessionStorage.getItem("nexoria_discord_link_oauth");
    if (code && discordLinkAuth && callbackState) {
        try {
            const saved = JSON.parse(discordLinkAuth);
            if(saved?.state===callbackState && String(saved.state).startsWith("dcl_")){
                const data=await api("/oauth/discord/link",{method:"POST",body:JSON.stringify({code,verifier:saved.verifier,redirect_uri:getRedirectUri()})});
                sessionStorage.removeItem("nexoria_discord_link_oauth"); url.searchParams.delete("code");url.searchParams.delete("state");window.history.replaceState({},"",url.pathname+url.search);
                await DCModal.alert(`Connected Discord account: ${data.account?.displayName||data.account?.username||data.account?.id}`,{title:"Discord account connected"});
                routes.go(saved.returnPath||"/profile/",true); await renderFromRoute(); return;
            }
        } catch(e){sessionStorage.removeItem("nexoria_discord_link_oauth");url.searchParams.delete("code");url.searchParams.delete("state");window.history.replaceState({},"",url.pathname+url.search);await DCModal.alert(e.message||"Discord account linking failed",{title:"Discord account linking failed"});routes.go("/profile/",true);await renderFromRoute();return;}
    }
    const storedSession = getSession();
    if (storedSession?.token) {
        try {
            const freshUser = await fetchMe(storedSession.token);
            localStorage.setItem(LS.user, JSON.stringify(freshUser));
        } catch {
            clearSession({ explicit: false });
        }
    }
    const route = routes.parse();
    if (route.screen === "share") {
        await enterSharePage(route.shareId);
        return;
    }
    if (route.screen === "policy") {
        await renderPolicyPanel(route.policy);
        return;
    }
    void refreshHeroStatus().catch(e => console.error("[status] initial refresh failed:", e));
    if (code) {
        const expectedDiscordState = sessionStorage.getItem("nexoria_discord_oauth_state");
        if (expectedDiscordState && callbackState !== expectedDiscordState) {
            sessionStorage.removeItem("nexoria_discord_oauth_state");
            url.searchParams.delete("code");
            url.searchParams.delete("state");
            window.history.replaceState({}, "", url.pathname + url.search);
            await DCModal.alert("The Discord authorization response could not be verified. Please start the login again.", { title: "Login verification failed" });
            routes.go("/", true);
            showScreen("screen-landing");
            return;
        }
        sessionStorage.removeItem("nexoria_discord_oauth_state");
        sessionStorage.removeItem("tk_silent_login");
        url.searchParams.delete("code");
        window.history.replaceState({}, "", url.pathname + url.search);
        try {
            const tokenData = await exchangeCodeForToken(code);
            const user = await fetchMe(tokenData.access_token);
            saveSession(tokenData, user);
            await registerAuthenticatedUser(tokenData.access_token);
            const savedDestination = sessionStorage.getItem("tk_post_login_redirect") || "/dashboard";
            sessionStorage.removeItem("tk_post_login_redirect");
            let destination = normalizePublicRoutePath(savedDestination);
            // Never allow a stale or externally supplied redirect to send the user
            // away from NEXORIA. Only accept same-site app paths.
            try {
                const destinationUrl = new URL(destination, window.location.origin);
                const base = getSiteBasePath().replace(/\/$/, "");
                if (destinationUrl.origin !== window.location.origin || !(destinationUrl.pathname === base || destinationUrl.pathname.startsWith(`${base}/`))) destination = "/dashboard";
                else destination = destinationUrl.pathname.slice(base.length) + destinationUrl.search + destinationUrl.hash || "/dashboard";
            } catch { destination = "/dashboard"; }
            if (!destination || destination === "/") destination = "/dashboard";
            routes.go(destination, true);
            try {
                await renderFromRoute();
            }
            catch (e) {
                scheduleRouteRetry(e?.message || "screen failed to render after login");
            }
        }
        catch (e) {
            await DCModal.alert(e.message || "Login failed", { title: "Login failed" });
            routes.go("/", true);
            showScreen("screen-landing");
        }
        return;
    }
    try {
        await renderFromRoute();
        routeRetryAttempt = 0;
    }
    catch (e) {
        scheduleRouteRetry(e?.message || "screen failed to render");
    }
}
async function authorizeNexoriaUrl(rawUrl) {
    const raw = String(rawUrl || "").trim();
    if (!raw) throw new Error("Enter a NEXORIA URL.");
    let url;
    try { url = new URL(raw, window.location.origin); } catch { throw new Error("That URL is not valid."); }
    if (url.origin !== window.location.origin) throw new Error("Only NEXORIA website URLs can be opened from the dashboard navigator.");
    const base = getSiteBasePath().replace(/\/+$/, "");
    const pathname = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname;
    const normalized = `/${pathname.replace(/^\/+/, "")}`.replace(/\/+$/, "") || "/";
    const parts = normalized.split("/").filter(Boolean);
    const session = getSession();
    if (!session?.token) throw new Error("You must be logged in to open this NEXORIA page.");
    if (parts[0] === "servers" && parts[1]) {
        const guildId = parts[1];
        const meta = await api(`/guilds/${encodeURIComponent(guildId)}/meta?userId=${encodeURIComponent(session.user.id)}`);
        if (meta?.allowed === false || meta?.canViewDashboard === false) throw new Error(meta?.notAllowedMessage || "You are not authorized to open this server dashboard.");
    }
    return { url };
}
async function navigateAuthorizedUrl(rawUrl) {
    const target = await authorizeNexoriaUrl(rawUrl);
    const base = getSiteBasePath().replace(/\/+$/, "");
    const targetPath = target.url.pathname.startsWith(base) ? (target.url.pathname.slice(base.length) || "/") : target.url.pathname;
    routes.go(`${targetPath}${target.url.search}${target.url.hash}`, false, true);
    await renderFromRoute();
}
function wireUrlNavigator() {
    const input=document.getElementById("nexoria-url-nav"), button=document.getElementById("nexoria-url-nav-go");
    if(!input || input.dataset.wired === "1") return; input.dataset.wired="1";
    const submit=async()=>{const value=input.value.trim(); if(!value)return; const previous=value; input.disabled=true; if(button)button.disabled=true; try{await navigateAuthorizedUrl(value); input.value=window.location.href;}catch(e){input.value=previous; await DCModal.alert(e?.message||"You are not authorized to open that page.",{title:"Navigation blocked"});}finally{input.disabled=false;if(button)button.disabled=false;}};
    input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();submit();}}); button?.addEventListener("click",submit); input.value=window.location.href;
}
async function renderFromRoute() {
    if (routeRenderInFlight)
        return;
    routeRenderInFlight = true;
    try {
    const route = routes.parse();
    const session = getSession();
    wireUrlNavigator();
    if (route.screen === "share") {
        await enterSharePage(route.shareId);
        return;
    }
    if (route.screen === "policy") {
        await renderPolicyPanel(route.policy);
        return;
    }
    if (route.screen !== "landing" && route.screen !== "verify" && !session) {
        if (localStorage.getItem("nexoria_explicit_logout") === "1") {
            routes.go("/", true);
            showScreen("screen-landing");
            return;
        }
        try {
            const target = `${window.location.pathname}${window.location.search}${window.location.hash}`;
            await beginLogin({ silent: true, redirectPath: target });
            return;
        } catch (e) {
            console.warn("[auth] automatic Discord re-authentication failed:", e?.message || e);
            routes.go("/", true);
            showScreen("screen-landing");
            return;
        }
    }
    if (route.screen === "landing") {
        showScreen("screen-landing");
        return;
    }
    if (route.screen === "verify") {
        await renderVerificationPage(route);
        return;
    }
    if (route.screen === "picker") {
        await enterPicker(route.panel, { myTicketGuildId: route.myTicketGuildId, myTicketId: route.myTicketId, docsModuleId: route.docsModuleId });
        return;
    }
    if (route.screen === "dashboard") {
        if (!currentGuild || currentGuild.id !== route.guildId) {
            currentGuild = { id: route.guildId, name: null, icon: null };
        }
        await enterDashboard(route.panel || "ticket-tool", { tab: route.tab, ticketId: route.ticketId });
    }
    } finally {
        routeRenderInFlight = false;
    }
}
let lastHeroRenderSignature = "";
async function refreshHeroStatus() {
    const wasOffline = botStatusState === "offline";
    let info = null;
    try { info = await pingLocalBot(); } catch (e) { console.error("[status] pingLocalBot threw unexpectedly:", e); }
    if (info) botInfoCache = info;
    const paint = () => {
        const displayInfo = info || (botStatusState === "online" ? botInfoCache : null);
        const signature = JSON.stringify({state:botStatusState,info:displayInfo ? {online:!!displayInfo.online,guildCount:displayInfo.guildCount,uptimeSeconds:Math.floor(Number(displayInfo.uptimeSeconds)||0),uptimeMs:Math.floor(Number(displayInfo.uptimeMs)||0),latencyMs:displayInfo.latencyMs,botTag:displayInfo.botTag,hosts:(displayInfo.hosts||[]).map(h=>({id:h.id,url:h.url,latencyMs:h.latencyMs,online:h.online})),guilds:(displayInfo.guilds||[]).map(g=>({id:g.id,name:g.name,icon:g.icon,memberCount:g.memberCount}))}:null});
        if(signature === lastHeroRenderSignature) return;
        lastHeroRenderSignature = signature;
        const heroPip = document.getElementById("hero-status-pip");
        if(heroPip) renderStatusPip(heroPip,displayInfo,botStatusState === "checking" ? "checking" : "normal");
        const set=(id,val)=>{const el=document.getElementById(id);if(el && el.textContent!==String(val))el.textContent=val;};
        const onlineHostIds = Array.isArray(displayInfo?.hosts) ? [...new Set(displayInfo.hosts.map(h => String(h.id || "")).filter(Boolean))] : [];
        set("hero-bot-url", botStatusState === "checking" ? "Checking…" : (displayInfo?.online ? (onlineHostIds.length ? onlineHostIds.join(" · ") : "Online") : "Down"));
        set("hero-guild-count",botStatusState === "checking" ? "Checking…" : (displayInfo?.guildCount ?? "—"));
        set("hero-uptime",botStatusState === "checking" ? "Checking…" : (displayInfo ? formatUptime(displayInfo.uptimeSeconds, displayInfo.uptimeMs) : "—"));
        set("hero-bot-tag",botStatusState === "checking" ? "Checking…" : (displayInfo?.botTag || displayInfo?.botUsername || "—"));
        ["picker-status-pip","dash-status-pip"].forEach(id=>{const el=document.getElementById(id);if(el)renderStatusPip(el,displayInfo,botStatusState === "checking" ? "checking" : "normal");});
        try { paintWatchingPanel(displayInfo); } catch(e){ console.error("[status] paintWatchingPanel failed:",e); }
    };
    if (info && wasOffline) {
        botStatusState = "checking";
        paint();
        await new Promise(resolve => setTimeout(resolve, 350));
        botStatusState = "online";
        botStatusFailedAt = 0;
        botStatusCheckFailures = 0;
    }
    paint();
}
function paintWatchingPanel(info) {
    const panel = document.getElementById("watching-panel");
    if (!panel)
        return;
    const summary = document.getElementById("watching-summary");
    const list = document.getElementById("watching-top-list");
    panel.style.display = "block";
    const guilds = Array.isArray(info?.guilds) ? info.guilds : [];
    if (!info?.online || guilds.length === 0) {
        if (summary)
            summary.innerHTML = `<span class="accent">Top 3 servers</span> · unavailable while the bot is offline`;
        if (list) {
            list.innerHTML = [1, 2, 3].map(i => `
                <div class="watching-top-row watching-top-placeholder">
                  <span class="watching-top-rank">#${i}</span>
                  <span class="watching-top-icon server-icon">${icon("servers", 16)}</span>
                  <span class="watching-top-name">Waiting for bot data</span>
                  <span class="watching-top-count">—</span>
                </div>`).join("");
        }
        return;
    }
    const totalMembers = guilds.reduce((sum, g) => sum + (Number(g.memberCount) || 0), 0);
    if (summary)
        summary.innerHTML = `<span class="accent">${guilds.length}</span> server${guilds.length === 1 ? "" : "s"} · <span class="accent">${totalMembers.toLocaleString()}</span> member${totalMembers === 1 ? "" : "s"}`;
    const top3 = [...guilds].sort((a, b) => (Number(b.memberCount) || 0) - (Number(a.memberCount) || 0)).slice(0, 3);
    if (list) {
        list.innerHTML = top3.map((g, i) => `
        <div class="watching-top-row">
          <span class="watching-top-rank">#${i + 1}</span>
          ${guildIconHtml(g, "watching-top-icon server-icon watching-initials", 64)}
          <span class="watching-top-name">${escapeHtml(g.name)}</span>
          <span class="watching-top-count">${(Number(g.memberCount) || 0).toLocaleString()}</span>
        </div>`).join("");
    }
}
let pickerActivePanel = "dashboard";
let pickerPanelRenderGeneration = 0;
function pickerPanelIsCurrent(generation, panel) {
    return generation === pickerPanelRenderGeneration && pickerActivePanel === panel && document.getElementById("screen-picker")?.classList.contains("active");
}
async function renderPickerPanelGuarded(panel, deepLink = {}) {
    const generation = ++pickerPanelRenderGeneration;
    const root = document.getElementById("picker-panel-root");
    if (panel === "dashboard" && root) root.innerHTML = `<div class="server-grid server-grid-loading">${serverLoadingMarkup("grabbing")}</div>`;
    try {
        await renderPickerPanel(panel, deepLink, generation);
    } catch (e) {
        if (pickerPanelIsCurrent(generation, panel) && root) root.innerHTML = `<div class="empty-state">${escapeHtml(e?.message || "Couldn't load this section.")}</div>`;
        throw e;
    }
}
let unreadBootstrapPromise=null;
async function bootstrapUnreadBadges(){
    const session=getSession(); if(!session?.user?.id)return;
    if(unreadBootstrapPromise)return unreadBootstrapPromise;
    unreadBootstrapPromise=(async()=>{
      const userId=encodeURIComponent(session.user.id);
      const ticketKey=`nexoria_read_tickets_${session.user.id}`, caseKey=`nexoria_read_moderation_cases_${session.user.id}`;
      const readTickets=new Set((()=>{try{return JSON.parse(localStorage.getItem(ticketKey)||'[]')}catch{return []}})());
      const readCases=new Set((()=>{try{return JSON.parse(localStorage.getItem(caseKey)||'[]')}catch{return []}})());
      const [tickets,cases]=await Promise.allSettled([api(`/tickets?userId=${userId}`),api(`/my-moderation-cases?userId=${userId}`)]);
      if(tickets.status==='fulfilled'){
        const rows=Array.isArray(tickets.value?.tickets)?tickets.value.tickets:[];
        setQuickNavUnreadBadge('/my-tickets',rows.filter(t=>!readTickets.has(`${String(t.guildId||'')}:${String(t.id||t.ticketId||'')}`)).length);
      }
      if(cases.status==='fulfilled'){
        const rows=Array.isArray(cases.value?.cases)?cases.value.cases:(Array.isArray(cases.value)?cases.value:[]);
        const key=c=>String(c.globalCaseId||`${c.guildId||''}:${c.serverCaseId||c.id||c.createdAt||''}`);
        setQuickNavUnreadBadge('/my-cases',rows.filter(c=>!readCases.has(key(c))).length);
      }
    })().catch(e=>console.warn('[notifications] unread badge bootstrap failed:',e?.message||e)).finally(()=>{unreadBootstrapPromise=null;});
    return unreadBootstrapPromise;
}
async function enterPicker(panel, deepLink = {}) {
    document.getElementById("screen-picker")?.classList.remove("policy-standalone");
    showScreen("screen-picker");
    // A global picker route is not an active server dashboard. Clear the old
    // guild context so server quick-switch controls cannot display stale state.
    currentGuild = null;
    currentGuildDisabledModules = [];
    pickerActivePanel = panel || pickerActivePanel || "dashboard";
    const pickerRoot = document.getElementById("picker-panel-root");
    // Paint the server-loading scene immediately. Do not wait for config/status
    // calls first, otherwise returning to Servers can show a blank/stale panel.
    if (pickerActivePanel === "dashboard" && pickerRoot) pickerRoot.innerHTML = `<div class="server-grid server-grid-loading">${serverLoadingMarkup("grabbing")}</div>`;
    try { await loadPublicConfig(); } catch {}
    wirePickerServerSwitcher();
    wireQuickNav("picker-quick-nav");
    void bootstrapUnreadBadges();
    await refreshHeroStatus();
    renderSidebarBottom("picker-sidebar-bottom");
    paintPickerNav();
    // Wire global picker navigation BEFORE the server list is loaded. Server
    // validation can take several seconds and must never block My Tickets,
    // Premium, Leaderboards, Settings, etc. on first visit.
    document.querySelectorAll("#picker-sidebar [data-picker-panel]").forEach(el => {
        if (el.dataset.pickerWired === "1") return;
        el.dataset.pickerWired = "1";
        el.addEventListener("click", () => {
            const nextPanel = el.dataset.pickerPanel;
            pickerActivePanel = nextPanel;
            routes.go(nextPanel === "dashboard" ? "/" : `/${nextPanel}`);
            paintPickerNav();
            Promise.resolve(renderPickerPanelGuarded(nextPanel)).catch(e => { console.error("[picker] panel render failed:", e); scheduleRouteRetry(e?.message || "picker render failed"); });
        });
    });
    if (pickerActivePanel === "my-tickets" && deepLink.myTicketGuildId && deepLink.myTicketId) {
        await openMyTicketDetail(deepLink.myTicketGuildId, deepLink.myTicketId, false);
    }
    else {
        await renderPickerPanelGuarded(pickerActivePanel, deepLink);
    }
}
function paintPickerNav() {
    const sidebar = document.getElementById("picker-sidebar");
    if (sidebar && !sidebar.querySelector('[data-picker-panel="leaderboards"]')) {
        const spacer = sidebar.querySelector(".app-sidebar-spacer");
        const item = document.createElement("div");
        item.className = "nav-item";
        item.dataset.pickerPanel = "leaderboards";
        item.dataset.navIcon = "trophy";
        item.innerHTML = `${icon("trophy", 16)} Leaderboards`;
        spacer ? sidebar.insertBefore(item, spacer) : sidebar.appendChild(item);
        item.addEventListener("click", () => {
            pickerActivePanel = "leaderboards";
            routes.go("/leaderboards");
            paintPickerNav();
            void renderPickerPanel("leaderboards");
        });
    }
    if (sidebar && !sidebar.querySelector('[data-picker-panel="invites"]')) {
        const serverTools = [...sidebar.querySelectorAll(".sidebar-module-category")].find(el => /server tools/i.test(el.textContent||""));
        const item = document.createElement("div"); item.className = "nav-item nav-item-server-utility"; item.dataset.pickerPanel = "invites"; item.dataset.navIcon = "users";
        item.innerHTML = `${icon("users",16)} <span class="nav-item-label">Invite Tracking</span>`;
        const target = serverTools?.querySelector(".sidebar-module-category-items") || serverTools;
        if (target) target.appendChild(item); else { const spacer=sidebar.querySelector(".app-sidebar-spacer"); spacer?sidebar.insertBefore(item,spacer):sidebar.appendChild(item); }
        item.addEventListener("click", () => { if(!currentGuild?.id){showNexoriaError("Select a server before opening Invite Tracking.","Invite Tracking");return;} pickerActivePanel="invites"; routes.go("/invites"); paintPickerNav(); void renderPickerPanel("invites"); });
    }
    if (sidebar && !sidebar.querySelector('[data-picker-panel="global-honeypot-statistics"]')) {
        const spacer = sidebar.querySelector(".app-sidebar-spacer");
        const item = document.createElement("div");
        item.className = "nav-item";
        item.dataset.pickerPanel = "global-honeypot-statistics";
        item.dataset.navIcon = "activity";
        item.innerHTML = `${icon("activity", 16)} Global Honeypot Statistics`;
        spacer ? sidebar.insertBefore(item, spacer) : sidebar.appendChild(item);
    }
    document.querySelectorAll("#picker-sidebar [data-picker-panel]").forEach(el => {
        el.classList.toggle("active", el.dataset.pickerPanel === pickerActivePanel);
    });
}
async function renderInviteTrackingPanel(root) {
    const session=getSession();
    root.innerHTML=`<div class="dash-header"><div><h1 class="picker-heading">Invite Tracking</h1><p class="picker-sub">See which members invited new people to each server. Counts are based on invite-use changes observed while NEXORIA is online.</p></div><div class="dash-header-actions"><button class="btn btn-ghost btn-small" id="invite-refresh">${icon("refresh")} Refresh</button></div></div><section class="config-section"><div class="field-label">Discord server</div><select id="invite-server-select" class="search-input" style="max-width:440px;width:100%"><option value="">Loading your servers…</option></select></section><div id="invite-tracking-content">${loadingBlock("Loading invite data…")}</div>`;
    const select=root.querySelector('#invite-server-select'), host=root.querySelector('#invite-tracking-content');
    let servers=[];
    try { const result=await api('/guilds/accessible'); servers=Array.isArray(result.servers)?result.servers:[]; }
    catch(e){host.innerHTML=`<div class="empty-state">Could not load accessible servers: ${escapeHtml(e.message||'Unknown error')}</div>`;return;}
    if(!servers.length){select.innerHTML='<option value="">No accessible servers</option>';host.innerHTML='<div class="empty-state">You need server management access to view invite tracking.</div>';return;}
    select.innerHTML=servers.map(g=>`<option value="${escapeHtml(g.id)}">${escapeHtml(g.name||'Discord server')}</option>`).join('');
    if(currentGuild?.id && servers.some(g=>String(g.id)===String(currentGuild.id))) select.value=String(currentGuild.id);
    async function load(){
      const guildId=select.value; if(!guildId)return; host.innerHTML=loadingBlock('Loading invite data…');
      try {
        const d=await api(`/guilds/${encodeURIComponent(guildId)}/invites?userId=${encodeURIComponent(session?.user?.id||'')}`);
        const inviters=Array.isArray(d.inviters)?d.inviters:[], joins=Array.isArray(d.recentJoins)?d.recentJoins:[];
        host.innerHTML=`<div class="nx-global-hp-kpis"><div><small>Tracked joins</small><strong>${Number(d.totalJoins||0).toLocaleString()}</strong></div><div><small>Known inviters</small><strong>${inviters.length.toLocaleString()}</strong></div><div><small>Recent joins</small><strong>${joins.length.toLocaleString()}</strong></div></div><section class="config-section"><h3>Top inviters</h3>${inviters.length?`<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Inviter</th><th>Successful joins</th></tr></thead><tbody>${inviters.map((x,i)=>`<tr><td><b>#${i+1}</b> ${escapeHtml(x.name||'Unknown')} <small class="field-hint">${escapeHtml(x.userId||'')}</small></td><td><strong>${Number(x.count||0).toLocaleString()}</strong></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty-state">No invite joins have been attributed yet.</div>'}</section><section class="config-section"><h3>Recent joins</h3>${joins.length?`<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Member</th><th>Invited by</th><th>Invite code</th><th>Joined</th></tr></thead><tbody>${joins.map(x=>`<tr><td>${escapeHtml(x.memberName||x.memberId||'Unknown')}</td><td>${escapeHtml(x.inviterName||'Unknown')}</td><td><code>${escapeHtml(x.inviteCode||'—')}</code></td><td>${escapeHtml(x.joinedAt?new Date(x.joinedAt).toLocaleString():'—')}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty-state">No recent invite joins recorded.</div>'}</section><p class="field-hint">Invite attribution requires the bot to have permission to view server invites. Joins that happen while the bot is offline may not be attributable.</p>`;
      } catch(e){host.innerHTML=`<div class="empty-state">${escapeHtml(e.message||'Invite tracking is unavailable. Ensure you have Manage Server permissions.')}</div>`;}
    }
    select.addEventListener('change',load); root.querySelector('#invite-refresh')?.addEventListener('click',load); await load();
}

async function renderGlobalHoneypotStatisticsPanel(root) {
    const session = getSession();
    root.innerHTML = `<div class="dash-header"><div><h1 class="picker-heading">Global Honeypot Statistics</h1><p class="picker-sub">Aggregate activity across Nexoria servers. Server names and individual server details are not displayed.</p></div><div class="dash-header-actions"><button class="btn btn-ghost btn-small" id="ghs-refresh">${icon("refresh")} Refresh</button></div></div><div id="ghs-content">${loadingBlock("Loading global statistics…")}</div>`;
    const host=root.querySelector("#ghs-content");
    async function load(){
        host.innerHTML=loadingBlock("Loading global statistics…");
        try {
            const d=await api(`/honeypot/global-stats?period=week&userId=${encodeURIComponent(session?.user?.id||"")}`);
            const daily=Array.isArray(d.daily)?d.daily:[];
            const max=Math.max(1,...daily.map(x=>Number(x.triggers||0)));
            const trend=daily.map(x=>{const raw=String(x.date||"");const dateLabel=raw?new Date(`${raw}T12:00:00`).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"}):"—";return `<div title="${escapeHtml(raw)}: ${Number(x.triggers||0)} triggers"><i style="height:${Math.max(2,Number(x.triggers||0)/max*100)}%"></i><small>${escapeHtml(dateLabel)}</small></div>`;}).join("");
            const leaders=Array.isArray(d.caughtBotLeaderboard)?d.caughtBotLeaderboard:[];
            host.innerHTML=`<section class="dc-module-page global-honeypot-module"><header class="ghp-hero"><div class="ghp-hero-mark">${icon("shield-check",28)}</div><div class="ghp-hero-copy"><span class="dc-eyebrow">NEXORIA SECURITY INTELLIGENCE</span><h2>Global Honeypot Overview</h2><p>One clear view of protective activity across the NEXORIA network. Only anonymous aggregate totals are displayed.</p></div><span class="ghp-live-pill"><i></i> GLOBAL NETWORK</span></header><div class="nx-global-hp-kpis"><div class="ghp-kpi ghp-kpi-primary"><span>Detection events</span><strong>${Number(d.totalTriggers||0).toLocaleString()}</strong><small>All recorded triggers</small></div><div class="ghp-kpi"><span>Protected members</span><strong>${Number(d.watchedMembers||0).toLocaleString()}</strong><small>Across monitored servers</small></div><div class="ghp-kpi"><span>Servers monitored</span><strong>${Number(d.watchedServers||0).toLocaleString()}</strong><small>Active network coverage</small></div><div class="ghp-kpi"><span>Actions executed</span><strong>${Number(d.totalActions||0).toLocaleString()}</strong><small>Automated protections</small></div><div class="ghp-kpi"><span>Bots caught</span><strong>${Number(d.totalCaughtBots||0).toLocaleString()}</strong><small>Confirmed detections</small></div></div><div class="ghp-panels"><section class="ghp-panel ghp-trend-panel"><div class="ghp-panel-head"><div><span class="dc-eyebrow">ACTIVITY</span><h3>Detection timeline</h3><p>Daily trigger volume over the last seven days</p></div><span class="ghp-panel-icon">${icon("activity",18)}</span></div><div class="nx-global-hp-trend">${trend||"No activity recorded yet."}</div></section><section class="ghp-panel ghp-leaders-panel"><div class="ghp-panel-head"><div><span class="dc-eyebrow">NETWORK IMPACT</span><h3>Highest bot catch totals</h3><p>Server identities remain private</p></div><span class="ghp-panel-icon">${icon("trophy",18)}</span></div><div class="nx-global-hp-servers">${leaders.map((x,i)=>`<div><b><i>${String(i+1).padStart(2,"0")}</i> Network node ${i+1}</b><span>${Number(x.caughtBots||0).toLocaleString()} <small>caught</small></span></div>`).join("")||"No caught bot activity recorded yet."}</div></section></div></section>`;
        } catch(e) { host.innerHTML=`<div class="empty-state">${escapeHtml(e.message||"Global statistics are only available to NEXORIA administrators.")}</div>`; }
    }
    root.querySelector("#ghs-refresh")?.addEventListener("click",load);
    await load();
}

async function renderPickerPanel(panel, deepLink = {}, renderGeneration = pickerPanelRenderGeneration) {
    const root = document.getElementById("picker-panel-root");
    if (panel === "my-tickets")
        return renderMyTicketsPanel(root);
    if (panel === "my-cases")
        return renderMyCasesPanel(root);
    if (panel === "invites")
        return renderInviteTrackingPanel(root);
    if (panel === "global-honeypot-statistics")
        return renderGlobalHoneypotStatisticsPanel(root);
    if (panel === "premium") {
        if (typeof renderPremiumPanel === "function") return renderPremiumPanel(root);
        root.innerHTML = `<div class="dash-header"><div><h1 class="picker-heading">Premium</h1><p class="picker-sub">Premium information is temporarily unavailable.</p></div></div><div class="empty-state">The Premium panel could not be loaded. Please reload the page.</div>`;
        return;
    }
    if (panel === "leaderboards")
        return renderLeaderboardsPanel(root);
    if (panel === "status")
        return renderStatusModule(root);
    if (panel === "admin")
        return renderAdminPanel(root);
    if (panel === "profile")
        return renderProfileSettings(root);
    if (panel === "docs")
        return renderDocsPanel(root, deepLink.docsModuleId || null);
    return renderDashboardPanel(root);
}
let docsModulesCache = null;
let docsBundleCache = null;
async function loadDocumentationBundle() {
    if (docsBundleCache) return docsBundleCache;
    try {
        const r = await fetch(`${siteAsset("data/documentation.json")}?docs=${Date.now()}`, { cache: "no-store" });
        if (!r.ok) throw new Error(`Documentation bundle unavailable (HTTP ${r.status})`);
        docsBundleCache = await r.json();
    } catch (e) {
        // The static copy is not deployed (yet): fall back to the live bundle served by the host.
        console.info("[docs] Static documentation bundle unavailable, using the host copy:", e?.message || e);
        try {
            const live = await api("/documentation");
            docsBundleCache = live && typeof live === "object" ? live : { general: [], modules: [], variables: [] };
        } catch (e2) {
            console.warn("[docs] Documentation unavailable:", e2?.message || e2);
            docsBundleCache = { general: [], modules: [], variables: [] };
        }
    }
    return docsBundleCache;
}
window.__nexoriaRefreshDocsOrder = function () { try { docsModulesCache = null; } catch {} };
async function loadDocsModuleList() {
    const bundle = await loadDocumentationBundle();
    const docs = (bundle.modules || []).map(m => ({ id: m.moduleId, title: m.title, summary: m.summary, doc: m }));
    // Documentation follows the exact same default/custom module order as the sidebar.
    // Unknown/offline documentation is kept after installed modules.
    const order = new Map(getOrderedModuleIds().map((id,i) => [String(id), i]));
    return docs.sort((a,b) => {
        const ai = order.has(String(a.id)) ? order.get(String(a.id)) : 100000;
        const bi = order.has(String(b.id)) ? order.get(String(b.id)) : 100000;
        return ai - bi || String(a.title || a.id).localeCompare(String(b.title || b.id));
    });
}
function prettifyModuleId(id) { return id.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase()); }
async function submitTranslationReport({type="language",language="en",page="",original=""}={}) {
    const exactText=await DCModal.promptOver("Paste the exact text that looks incorrect or untranslated. You can leave this blank if the issue is missing text.",{title:"Which text needs review?",placeholder:original||"Original text…",confirmLabel:"Continue",multiline:true});
    if(exactText===null)return;
    const suggestion=await DCModal.promptOver("Suggest the corrected translation, or describe the missing translation.",{title:"Suggested correction",placeholder:"Corrected translation…",confirmLabel:"Continue",multiline:true});
    if(suggestion===null)return;
    const explanation=await DCModal.promptOver("What is wrong with the current translation? (Optional)",{title:"Explain the issue",placeholder:"Incorrect meaning, untranslated text, grammar, formatting…",confirmLabel:"Submit report",multiline:true});
    if(explanation===null)return;
    try { await api("/docs/translation-reports",{method:"POST",body:JSON.stringify({type,language,page,original:exactText||original,suggestion,explanation})}); await DCModal.alert("Thanks. Your translation report has been submitted.",{title:"Report submitted"}); }
    catch(e){showNexoriaError(e,"Translation report");}
}
async function renderDocsPanel(root, initialModuleId) {
    const localizeDoc = value => { const source = String(value ?? ""); try { return window.NEXORIA_T?.(source, source) || source; } catch { return source; } };
    root.innerHTML = `
    <div class="docs-heading-row"><div><h1 class="picker-heading">Documentation</h1><p class="picker-sub">Guides, module references, every variable, command action, setting, and feature NEXORIA exposes. Public documentation contains user-safe help only.</p><div id="docs-mode-indicator" class="field-hint" style="margin-top:5px">Public documentation · Public help</div></div><div class="docs-heading-actions">${currentGuild?.id ? `<button type="button" class="btn btn-ghost btn-small" id="docs-back-server">${icon("arrow-left",14)} Back to Server</button>` : ""}<button type="button" class="btn btn-ghost btn-small" id="docs-admin-access">${icon("shield-lock",14)} Administrator sign-in</button><button type="button" class="btn btn-ghost btn-small" id="docs-mode-toggle" style="display:none">Switch to admin docs</button></div></div>
    <div class="docs-layout">
      <div class="docs-sidebar">
        <input type="text" class="search-input" id="docs-search" placeholder="Search documentation…" style="margin-bottom:10px">
        <div id="docs-module-list">${loadingBlock("Loading documentation…")}</div>
      </div>
      <div class="docs-content" id="docs-content">${loadingBlock("Loading…")}</div>
    </div>`;
    root.querySelector("#docs-back-server")?.addEventListener("click", () => { if (currentGuild?.id) { const back = currentPanelId && !["docs","leaderboards","status"].includes(currentPanelId) ? currentPanelId : "ticket-tool"; if (routes.go(routes.moduleUrl(currentGuild.id, back, currentTab)) === false) return; void enterDashboard(back, { tab: currentTab }); } });
    const modules = await loadDocsModuleList();
    const listEl = document.getElementById("docs-module-list");
    let docsAdminMode = false, adminDocsAvailable = false, privateErrorCatalog = [], privateRuntimeErrors = [];
    const adminAccessButton = root.querySelector("#docs-admin-access"), modeToggle = root.querySelector("#docs-mode-toggle"), modeIndicator = root.querySelector("#docs-mode-indicator");
    if (getAdminToken()) { try { await adminApi("/admin/session"); adminDocsAvailable = true; adminAccessButton.style.display="none"; modeToggle.style.display="inline-flex"; } catch { setAdminToken(null); } }
    adminAccessButton?.addEventListener("click", () => { routes.go("/admin"); void renderFromRoute(); });
    modeToggle?.addEventListener("click", async () => {
        if (!adminDocsAvailable) return;
        docsAdminMode = !docsAdminMode;
        if (docsAdminMode && !privateErrorCatalog.length) { try { const privateData=await adminApi("/admin/docs/errors"); privateErrorCatalog=privateData.errors||[]; privateRuntimeErrors=privateData.runtimeErrors||[]; } catch(e) { docsAdminMode=false; showNexoriaError(e,"Administrator documentation"); return; } }
        modeToggle.textContent = docsAdminMode ? "Switch to public docs" : "Switch to admin docs";
        modeIndicator.textContent = docsAdminMode ? "ADMIN DOCUMENTATION · Local PC error catalog · Trusted administrator" : "PUBLIC DOCUMENTATION · Public help only";
        activeId = docsAdminMode ? "admin-errors" : null; paintList(document.getElementById("docs-search")?.value||""); void paintContent();
    });
    let activeId = initialModuleId && (initialModuleId === "public-errors" || initialModuleId === "admin-errors" || modules.some(m => m.id === initialModuleId)) ? initialModuleId : null;
    function paintList(filter) {
        const q = (filter || "").toLowerCase().trim();
        const general = (docsBundleCache?.general || []).map(d => ({id:d.id || d.category || null,label:localizeDoc(d.title || "Info"),search:`${d.title||""} ${d.summary||""} ${(d.sections||[]).map(x=>`${x.heading} ${x.body}`).join(" ")}`,category:localizeDoc(d.category||"System"),doc:d}));
        const moduleItems = modules.map(m => ({ id:m.id,label:localizeDoc(m.title||prettifyModuleId(m.id)),search:`${m.title||""} ${m.summary||""} ${(m.doc?.sections||[]).map(x=>`${x.heading} ${x.body}`).join(" ")}`,category:localizeDoc(m.doc?.category||"Modules"),doc:m.doc }));
        const adminItems = docsAdminMode ? [{id:"admin-errors",label:"Internal error reference",category:"Administrator",search:"internal error codes causes stack trace local runtime oauth database deployment module"}] : [];
        const items=[...general,...moduleItems,...adminItems].filter(it=>!q||`${it.label} ${it.category} ${it.search||""}`.toLowerCase().includes(q));
        const groups={}; for(const it of items)(groups[it.category]=groups[it.category]||[]).push(it);
        const order=["Website","System","Modules","Reference","Administrator"];
        const categoryHtml = cat => {
            const buttons = groups[cat].map(it => {
                const cls = activeId === it.id ? "active" : "";
                const visibilityTag = docsAdminMode ? `<span class="badge badge-success docs-visibility-tag">PUBLIC</span>` : "";
                const adminTag = it.id === "admin-errors" ? `<span class="badge badge-warning docs-visibility-tag">ADMIN</span>` : "";
                return `<button class="docs-sidebar-item ${cls}" data-docs-id="${escapeHtml(it.id || "")}">${icon(it.category === "Modules" ? "category-2" : "document", 16)} ${escapeHtml(it.label)} ${adminTag || visibilityTag}</button>`;
            }).join("");
            return `<div class="docs-category-title">${escapeHtml(cat)}</div>${buttons}`;
        };
        listEl.innerHTML = order.filter(c=>groups[c]?.length).concat(Object.keys(groups).filter(c=>!order.includes(c))).map(categoryHtml).join("") || `<div class="field-hint" style="padding:8px">No matches.</div>`;
        listEl.querySelectorAll("[data-docs-id]").forEach(btn => btn.addEventListener("click", () => {
            activeId = btn.dataset.docsId || null;
            routes.go(routes.docsUrl(activeId), true);
            paintList(document.getElementById("docs-search")?.value || "");
            paintContent();
        }));
    }
    async function paintContent() {
        const content = document.getElementById("docs-content");
        if (!content) return;
        if (!activeId) { renderDocsInfoTab(content); return; }
        if (activeId === "admin-errors") {
            if (!docsAdminMode || !adminDocsAvailable) { content.innerHTML='<div class="empty-state">Administrator access is required.</div>'; return; }
            content.innerHTML = `<div class="docs-article"><div class="dash-header"><h2>Internal error reference</h2><span class="badge badge-warning">ADMIN</span></div><p class="picker-sub">Private diagnostics for trusted NEXORIA administrators. This catalog is stored under the host's local Data/Misc folder and is never published in the public documentation bundle.</p><div class="field-row-inline" style="gap:8px;margin:12px 0"><input class="search-input" id="admin-error-search" placeholder="Search error code, cause, or fix…"><span class="badge badge-success">Local PC only</span></div><div id="admin-error-list">${[...new Set(privateErrorCatalog.map(e=>e.category||"Other"))].sort().map(category=>`<section class="settings-section-block docs-error-category"><h3>${escapeHtml(category)}</h3>${privateErrorCatalog.filter(e=>(e.category||"Other")===category).map(e=>`<section class="settings-section-block" data-admin-error data-search="${escapeHtml([e.code,e.title,e.cause,e.fix,...(e.keywords||[])].join(" ").toLowerCase())}"><h4><code>${escapeHtml(e.code)}</code> · ${escapeHtml(e.title)}</h4><p><strong>Cause:</strong> ${escapeHtml(e.cause)}</p><p><strong>Recommended fix:</strong> ${escapeHtml(e.fix)}</p><p class="field-hint">Restart required: ${e.restart?"Usually yes":"No"}</p></section>`).join("")}</section>`).join("")}</div><h3 style="margin-top:24px">Recent local runtime errors</h3><p class="field-hint">These records remain on this PC in Data/Misc/runtime_errors.json. Stack traces are never exposed to public docs.</p><div id="admin-runtime-error-list">${privateRuntimeErrors.map(e=>`<section class="settings-section-block"><h4><code>${escapeHtml(e.errorCode)}</code> · ${escapeHtml(e.method||"Runtime")} ${escapeHtml(e.path||"")}</h4><p><strong>Cause:</strong> ${escapeHtml(e.cause||"No message recorded")}</p><p class="field-hint">${escapeHtml(e.createdAt||"")} · Request ${escapeHtml(e.requestId||"—")} · HTTP ${escapeHtml(String(e.status||"—"))}</p><details><summary>Local technical details</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(e.stack||"No stack trace recorded")}</pre></details></section>`).join("")||'<p class="field-hint">No runtime errors have been recorded.</p>'}</div><h3 style="margin-top:24px">Translation reports</h3><div id="admin-doc-translation-reports">Loading reports…</div></div>`;
            content.querySelector("#admin-error-search")?.addEventListener("input",ev=>{const q=ev.target.value.toLowerCase();content.querySelectorAll("[data-admin-error]").forEach(row=>row.style.display=!q||row.dataset.search.includes(q)?"":"none");});
            const reportsBox=content.querySelector("#admin-doc-translation-reports");
            try {
                const reportData=await adminApi("/admin/docs/translation-reports"); const reports=reportData.reports||[];
                reportsBox.innerHTML=reports.length?reports.map(r=>`<section class="settings-section-block"><div class="dash-header"><div><h4>${escapeHtml(r.id)} · ${escapeHtml(String(r.language||"en").toUpperCase())} · ${escapeHtml(r.type||"translation")}</h4><p class="field-hint">${escapeHtml(r.page||"General")} · ${escapeHtml(r.createdAt||"")} · ${escapeHtml(r.status||"pending")}</p></div><select class="search-input" data-report-status="${escapeHtml(r.id)}"><option value="pending" ${r.status==="pending"?"selected":""}>Pending</option><option value="reviewed" ${r.status==="reviewed"?"selected":""}>Reviewed</option><option value="resolved" ${r.status==="resolved"?"selected":""}>Resolved</option><option value="rejected" ${r.status==="rejected"?"selected":""}>Rejected</option></select></div><p><strong>Original:</strong> ${escapeHtml(r.original||"—")}</p><p><strong>Suggestion:</strong> ${escapeHtml(r.suggestion||"—")}</p><p><strong>Explanation:</strong> ${escapeHtml(r.explanation||"—")}</p></section>`).join(""):'<p class="field-hint">No translation reports have been submitted.</p>';
                reportsBox.querySelectorAll("[data-report-status]").forEach(sel=>sel.addEventListener("change",async()=>{sel.disabled=true;try{await adminApi(`/admin/docs/translation-reports/${encodeURIComponent(sel.dataset.reportStatus)}`,{method:"PATCH",body:JSON.stringify({status:sel.value})});}catch(e){showNexoriaError(e,"Update translation report");}finally{sel.disabled=false;}}));
            } catch(e) { reportsBox.textContent=`Could not load translation reports (${e.code||"NX-API-001"}).`; }
            return;
        }
        if (activeId === "public-errors") {
            const entries = Array.isArray(docsBundleCache?.errorCatalog) ? docsBundleCache.errorCatalog : [];
            const pending = window.__NEXORIA_PENDING_DOC_ERROR || null;
            content.innerHTML = `<div class="docs-article"><div class="dash-header"><div><h2>Errors &amp; troubleshooting</h2><p class="picker-sub">Public error reference. These entries contain actions available to ordinary dashboard users and server administrators.</p></div><span class="badge badge-success">PUBLIC</span></div>${pending ? `<section class="settings-section-block"><h4>Reported API error</h4><p><strong>Displayed code:</strong> <code>${escapeHtml(pending.code)}</code></p><p><strong>Public reference:</strong> <code>${escapeHtml(pending.publicCode)}</code></p><p>Use the reference below to understand the public category. The displayed API code uniquely identifies the failed request.</p></section>` : ""}<input id="public-error-search" class="search-input" placeholder="Search error code, cause, or fix…" style="margin:8px 0 14px"><div id="public-error-list">${[...new Set(entries.map(e=>e.category||"Other"))].sort().map(category=>`<section class="settings-section-block docs-error-category"><h3>${escapeHtml(category)}</h3>${entries.filter(e=>(e.category||"Other")===category).map(e=>`<section class="settings-section-block" data-public-error data-search="${escapeHtml([e.code,e.title,e.cause,e.fix,...(e.keywords||[])].join(" ").toLowerCase())}" id="public-error-${escapeHtml(e.code)}"><h4><code>${escapeHtml(e.code)}</code> · ${escapeHtml(e.title)}</h4><p><strong>What it means:</strong> ${escapeHtml(e.cause)}</p><p><strong>What you can do:</strong> ${escapeHtml(e.fix)}</p><p class="field-hint">Restart NEXORIA: ${e.restart?"Usually yes":"No"}</p></section>`).join("")}</section>`).join("")}</div><button type="button" class="btn btn-ghost btn-small" id="public-error-report">${icon("flag",14)} Report a documentation issue</button></div>`;
            content.querySelector("#public-error-search")?.addEventListener("input",ev=>{const q=ev.target.value.toLowerCase();content.querySelectorAll("[data-public-error]").forEach(row=>row.style.display=!q||row.dataset.search.includes(q)?"":"none");});
            if(pending?.publicCode){const target=content.querySelector(`#public-error-${CSS.escape(pending.publicCode)}`);target?.scrollIntoView({block:"center",behavior:"smooth"});}
            content.querySelector("#public-error-report")?.addEventListener("click",()=>submitTranslationReport({type:"documentation",language:localStorage.getItem(LS.language)||"en",page:"public-errors",original:"Errors & troubleshooting"}));
            return;
        }
        const mod = modules.find(m => m.id === activeId);
        const general = (docsBundleCache?.general || []).find(d => d.id === activeId);
        const item = mod || (general ? {title:general.title,summary:general.summary,doc:general} : null);
        if (!item) { content.innerHTML = `<div class="empty-state">Documentation not found.</div>`; return; }
        const docItem=item.doc || item;
        const advancedVisual = activeId === "custom-commands" ? nexDocsNodeReferenceHtml(docsBundleCache) : "";
        content.innerHTML = `<div class="docs-article"><div class="dash-header"><h2>${escapeHtml(localizeDoc(item.title))}</h2>${docsAdminMode?'<span class="badge badge-success">PUBLIC</span>':''}</div><p class="picker-sub">${escapeHtml(localizeDoc(item.summary || ""))}</p>${advancedVisual}${(docItem.sections || []).map(sec => `<section class="settings-section-block"><h4>${escapeHtml(localizeDoc(sec.heading))}</h4><p>${escapeHtml(localizeDoc(sec.body))}</p>${sec.visualNodes?`<div class="nexoria-doc-node-grid">${sec.visualNodes.map(n=>`<div class="nexoria-doc-node"><span class="nexoria-doc-node-dot"></span><strong>${escapeHtml(localizeDoc(n.label))}</strong></div>`).join("")}</div>`:""}${sec.visualExamples?sec.visualExamples.map(ex=>`<div class="nexoria-doc-example"><strong>${escapeHtml(localizeDoc(ex.title))}</strong><div class="nexoria-doc-example-flow">${ex.nodes.map((n,i)=>`<div class="nexoria-doc-node nexoria-doc-example-node"><strong>${escapeHtml(localizeDoc(n.label))}</strong></div>${i<ex.nodes.length-1?`<span class="nexoria-doc-arrow">→</span>`:""}`).join("")}</div></div>`).join(""):""}${(sec.links||[]).map(l=>`<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener" class="btn btn-ghost btn-small" style="margin:6px 6px 0 0;display:inline-flex">${icon("link",14)} ${escapeHtml(localizeDoc(l.label||l.url))}</a>`).join("")}</section>`).join("")}<button type="button" class="btn btn-ghost btn-small" id="docs-report-translation">${icon("flag",14)} Report a translation issue</button></div>`;
        content.querySelector("#docs-report-translation")?.addEventListener("click",()=>submitTranslationReport({type:"documentation",language:localStorage.getItem(LS.language)||"en",page:activeId,original:item.title||activeId}));
        mountDocsNodeGraphs(content);
    }
    paintList("");
    document.getElementById("docs-search")?.addEventListener("input", e => paintList(e.target.value));
    {
        const openAssistant = () => openDocsAssistant({ adminMode:docsAdminMode, onOpen: id => { activeId = id; paintList(document.getElementById("docs-search")?.value || ""); void paintContent(); document.getElementById("docs-content")?.scrollTo?.({ top: 0 }); } });
        document.querySelectorAll("[data-docs-fab]").forEach(f => f.remove());
        const fab = document.createElement("button");
        fab.type = "button"; fab.className = "nex-docs-fab"; fab.setAttribute("data-docs-fab", "1"); fab.title = "Ask the docs";
        fab.innerHTML = `${icon("message", 18)}<span>Ask docs</span>`;
        if (document.getElementById("nex-assist")) fab.classList.add("hidden");
        fab.addEventListener("click", openAssistant);
        root.appendChild(fab);
    }
    // The AI button is wired before the documentation request above so it remains
    // usable even if the documentation bundle is temporarily unavailable.
    if (initialModuleId && !modules.some(m => m.id === initialModuleId)) activeId = null;
    await paintContent();
    
}
function renderVariableReference(vars, title = "Variables") {
    const groups = {};
    (vars || []).forEach(v => (groups[v.group] = groups[v.group] || []).push(v));
    const groupOrder = Object.keys(groups).sort();
    return `<div class="settings-section-block"><h4>${icon("category-2")} ${escapeHtml(title)}</h4><input id="docs-var-search" class="search-input" placeholder="Search variables…" style="margin:10px 0"><div id="docs-var-table">${groupOrder.map(g => renderVarGroup(g, groups[g])).join("")}</div></div>`;
}
function renderVarGroup(group, vars) {
    return `<div class="docs-var-group" data-var-group><div class="docs-var-group-label">${escapeHtml(group)}</div>${vars.map(v => `<div class="docs-var-row" data-var-row data-var-search="${escapeHtml(v.key + " " + (v.description || ""))}"><code class="cc-command-trigger-chip">{${escapeHtml(v.key)}}</code><span class="docs-var-desc">${escapeHtml(v.description || "")}</span></div>`).join("")}</div>`;
}
async function renderDocsInfoTab(content) {
    const bundle = await loadDocumentationBundle();
    const discordUrl = CFG?.DISCORD_SUPPORT_URL || "#";
    content.innerHTML = `<h2 style="margin-bottom:4px">Info</h2><p class="picker-sub" style="margin-bottom:20px">General NEXORIA documentation, configuration notes, module information, and the full variable reference.</p>
    ${(bundle.general || []).map(d => `<div class="settings-section-block"><h4>${icon("document")} ${escapeHtml(d.title)}</h4><p>${escapeHtml(d.summary || "")}</p>${(d.sections || []).map(s => `<div style="margin-top:12px"><strong>${escapeHtml(s.heading)}</strong><p style="margin-top:4px">${escapeHtml(s.body)}</p></div>`).join("")}</div>`).join("")}
    <div class="settings-section-block"><h4>Legal</h4><p>Review the NEXORIA policies at any time.</p><a class="btn btn-ghost btn-small docs-policy-link" data-policy="terms" href="${policyUrl("terms")}">Terms of Service</a> <a class="btn btn-ghost btn-small docs-policy-link" data-policy="privacy" href="${policyUrl("privacy")}">Privacy Policy</a></div><div class="settings-section-block"><h4>${icon("discord")}Support &amp; Suggestions</h4><p>Join the official NEXORIA Discord server for help, updates, and to suggest features or languages.</p><p>Have an idea or want a feature added? Send suggestions in the <a href="https://discord.gg/qrMmetkGvk" target="_blank" rel="noopener"><strong>NEXORIA Community Discord</strong></a>.</p><a class="btn btn-primary btn-small" href="${escapeHtml(discordUrl)}" target="_blank" rel="noopener" style="margin-top:8px;display:inline-flex">${icon("discord")} Join the Discord</a></div>
    ${renderVariableReference(bundle.variables || [], "All Variables")}`;
    content.querySelectorAll(".docs-policy-link").forEach(link => link.addEventListener("click", e => {
        e.preventDefault();
        routes.go(link.dataset.policy === "privacy" ? "/privacy" : "/terms");
        void renderFromRoute();
    }));
    const reportButton=document.createElement("button"); reportButton.type="button"; reportButton.className="btn btn-ghost btn-small"; reportButton.style.marginTop="12px"; reportButton.innerHTML=`${icon("flag",14)} Report a documentation translation issue`;
    reportButton.addEventListener("click",()=>submitTranslationReport({type:"documentation",language:localStorage.getItem(LS.language)||"en",page:"Documentation > Info"}));
    content.appendChild(reportButton);
    wireVarSearch();
}
function wireVarSearch() {
    const input = document.getElementById("docs-var-search"); if (!input) return;
    input.oninput = () => { const q = input.value.toLowerCase(); document.querySelectorAll("[data-var-row]").forEach(row => row.style.display = !q || row.dataset.varSearch.toLowerCase().includes(q) ? "" : "none"); document.querySelectorAll("[data-var-group]").forEach(group => group.style.display = Array.from(group.querySelectorAll("[data-var-row]")).some(r => r.style.display !== "none") ? "" : "none"); };
}
async function renderLeaderboardsPanel(root) {
    root.innerHTML = loadingBlock("Loading leaderboards…");
    const key = "nexoria_leaderboards_cache", at = key + "_at";
    const ttl = Math.max(100, getRefreshPrefs().leaderboardSeconds * 1000);
    let d = null, cached = null, cacheAt = 0;
    try {
        const raw = localStorage.getItem(key);
        cacheAt = Number(localStorage.getItem(at) || 0);
        if (raw) cached = JSON.parse(raw);
        if (cached && Date.now() - cacheAt < ttl) d = cached;
    } catch {}
    if (!d) {
        try {
            d = await api("/leaderboards");
            localStorage.setItem(key, JSON.stringify(d));
            localStorage.setItem(at, String(Date.now()));
        } catch (e) {
            d = cached;
            if (!d) {
                const fallbackGuilds = Array.isArray(botInfoCache?.guilds) ? botInfoCache.guilds : [];
                if (fallbackGuilds.length) {
                    d = { modules: [{ id:"top-servers", label:"Top Servers", category:"Players", metric:"players", servers:fallbackGuilds.map(g => ({guildId:g.id,guildName:g.name,guildIcon:g.icon,memberCount:Number(g.memberCount)||0})) } ] };
                } else {
                    root.innerHTML = `<div class="empty-state"><div style="font-weight:700;margin-bottom:5px">Leaderboard data is offline</div><div class="field-hint">The bot is not currently reachable, so live leaderboard data cannot be loaded.</div><div style="margin-top:12px"><button class="btn btn-primary btn-small" id="lb-retry">${icon("refresh")} Retry</button></div></div>`;
                    root.querySelector("#lb-retry")?.addEventListener("click", () => renderLeaderboardsPanel(root));
                    return;
                }
            }
        }
    }
    let mods = Array.isArray(d?.modules) ? d.modules.filter(Boolean) : [];
    if (!mods.length) {
        const fallbackGuilds = Array.isArray(botInfoCache?.guilds) ? botInfoCache.guilds : [];
        mods = [{ id:"top-servers", label:"Top Servers", category:"Players", metric:"players", leaderboard:true, servers:fallbackGuilds.map(g => ({ guildId:g.id, guildName:g.name, guildIcon:g.icon, guildIconUrl:g.iconUrl || null, memberCount:Number(g.memberCount)||0 })), staff:[] }, { id:"ticket-ratings", label:"Ticket Ratings", category:"Ticket Support", metric:"rating", leaderboard:true, servers:[], staff:[] }, { id:"support-staff", label:"Support Staff", category:"Ticket Support", metric:"staff-score", leaderboard:true, servers:[], staff:[] }];
    }
    // Each leaderboard is its own category/tab. The previous UI mixed staff
    // results into the ticket leaderboard, which made separate leaderboard data
    // look like one broken category.
    root.innerHTML = `<div class="dash-header"><div><h1 class="picker-heading">Leaderboards</h1><p class="picker-sub">Choose a leaderboard category, then choose how many results to display.</p></div><div class="dash-header-actions"><button class="btn btn-ghost btn-small" id="lb-main-menu">${icon("home",14)} Main Menu</button>${currentGuild?.id ? `<button class="btn btn-ghost btn-small" id="lb-back-server">${icon("arrow-left",14)} Back to Server</button>` : ""}<button class="btn btn-ghost btn-small" id="lb-refresh" disabled title="Leaderboard data refreshes automatically on the configured interval">${icon("refresh")} <span id="lb-refresh-label">Updates every ${Math.round(getRefreshPrefs().leaderboardSeconds/60)}m</span></button></div></div>
      <div class="leaderboard-category-groups">${Object.entries(mods.reduce((groups,m)=>{
          const category = m.id === "top-servers" ? "General" : (m.id === "verified-roblox-servers" ? "Roblox Verification" : (m.id === "verified-steam-servers" ? "Steam Verification" : (String(m.category || "General").toLowerCase().includes("ticket") ? "Ticket Support" : String(m.category || "General"))));
          (groups[category] ||= []).push(m); return groups; },{})).map(([category,items],gi)=>`<section class="leaderboard-category-group"><div class="leaderboard-category-heading">${icon(category === "Ticket Support" ? "tickets" : category === "Roblox Verification" ? "shield-check" : category === "Steam Verification" ? "gamepad-2" : "dashboard",14)}<span>${escapeHtml(category)}</span></div><div class="leaderboard-category-bar">${items.map((m,i)=>{const summary=m.id==="top-servers"?`${Number(m.totalServers||m.servers?.length||0).toLocaleString()} servers · ${Number(m.totalMembers||0).toLocaleString()} members`:m.id==="ticket-ratings"?`Average rating based on all Ticket Ratings · ${Number(m.totalRatings||0).toLocaleString()} ${Number(m.totalRatings||0)===1?"rating":"ratings"}`:m.id==="support-staff"?`Average rating based on staff Ticket Ratings · ${Number(m.totalStaffRatings||m.totalRatings||0).toLocaleString()} ${Number(m.totalStaffRatings||m.totalRatings||0)===1?"rating":"ratings"}`:m.id==="verified-roblox-servers"||m.id==="verified-steam-servers"?`${Number(m.verificationServerCount||0).toLocaleString()} servers · ${Number(m.verifiedTotal||0).toLocaleString()} / ${Number(m.verificationMemberTotal||0).toLocaleString()} verified`:"";return `<button class="leaderboard-category-btn btn btn-ghost btn-small ${gi===0&&i===0?"active":""}" data-lb-module="${escapeHtml(m.id)}"><span class="leaderboard-category-icon">${icon(m.id==="top-servers"?"users":m.id==="verified-roblox-servers"?"shield-check":m.id==="verified-steam-servers"?"gamepad-2":m.id==="support-staff"?"user":"star",15)}</span><span class="leaderboard-category-copy"><strong>${escapeHtml(m.label || "Leaderboard")}</strong>${summary?`<small>${escapeHtml(summary)}</small>`:""}</span></button>`;}).join("")}</div></section>`).join("") || `<div class="empty-state">No leaderboard categories are available yet.</div>`}</div>
      <div class="lb-privacy-notice"><span>Servers appear here only when their owner or co-owner opts in to that category in Server Settings → Public Leaderboards.</span><button type="button" class="btn btn-ghost btn-small" id="lb-user-settings">User Settings</button></div><div id="lb-content"></div>`;
    const content = root.querySelector("#lb-content");
    root.querySelector("#lb-user-settings")?.addEventListener("click",()=>{routes.go("/profile/?settings=profile",true);void renderFromRoute();});
    const paint = (m) => {
        if (!content) return;
        const state = { limit: 10, page: 0 };
        const isTop = m.id === "top-servers";
        const isStaff = m.id === "support-staff";
        const isVerifiedRoblox = m.id === "verified-roblox-servers";
        const isVerifiedSteam = m.id === "verified-steam-servers";
        const isHoneypot = ["honeypot-catches","honeypot-actions","honeypot-triggers"].includes(m.id);
        const isCountBoard = m.metric === "count";
        const all = isStaff ? (m.staff || []) : (m.servers || []);
        const draw = () => {
            const start = state.page * state.limit;
            const rows = all.slice(start, start + state.limit);
            const titleMetric = isTop ? `${Number(m.totalServers||m.servers?.length||0).toLocaleString()} servers · ${Number(m.totalMembers||0).toLocaleString()} members` : (isVerifiedRoblox || isVerifiedSteam) ? `${Number(m.verificationServerCount||0).toLocaleString()} servers · ${Number(m.verifiedTotal||0).toLocaleString()} / ${Number(m.verificationMemberTotal||0).toLocaleString()} verified` : isStaff ? `${Number(all.length||0).toLocaleString()} ranked members`  : isHoneypot ? `${Number(m.total||0).toLocaleString()} total` : isCountBoard ? `${Number(m.total||0).toLocaleString()} total` : `${Number(m.totalRatings||0).toLocaleString()} ratings`;
            const description = isTop ? "Servers grouped by current Discord member count (bots excluded)." : isVerifiedRoblox ? "Servers grouped by the number of currently verified Roblox accounts." : isVerifiedSteam ? "Servers grouped by the number of currently verified Steam accounts." : m.id === "support-staff" ? "Support staff grouped by Ticket Ratings. Staff members must opt in separately." : m.id === "moderation-activity" ? "Servers ranked by aggregate moderation case totals." : m.id === "event-hosts" ? "Servers ranked by the number of events created." : isHoneypot ? "Servers ranked by aggregate Honeypot activity. Only opted-in servers are included." : isCountBoard ? `Servers ranked by ${String(m.label||"this statistic").toLowerCase()}.` : "Average rating based on all Ticket Ratings (bot accounts excluded).";
            content.innerHTML = `<div class="config-section"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><div><h3>${escapeHtml(m.label || "Leaderboard")} · ${titleMetric}</h3><div class="hint">${escapeHtml(description)}</div></div><select id="lb-limit-menu" class="search-input leaderboard-limit-select" style="width:170px" aria-label="Results per page"><option value="10">10 results</option><option value="25">25 results</option><option value="50">50 results</option><option value="75">75 results</option><option value="100">100 results</option></select></div>
              ${rows.map((r,i) => {
                const name = isStaff ? (r.userId === "unassigned" ? "Unassigned" : (r.userName || r.userId)) : (r.guildName || r.name || "Unknown Server");
                const guildText = isStaff ? ` · ${r.guildName}` : "";
                const metric = isTop ? `${Number(r.memberCount||0).toLocaleString()} members` : isVerifiedRoblox ? `${Number(r.verifiedRobloxAccounts||0).toLocaleString()} verified Roblox accounts` : isVerifiedSteam ? `${Number(r.verifiedSteamAccounts||0).toLocaleString()} verified Steam accounts` : isHoneypot ? `${Number(r.value||0).toLocaleString()} ${m.id === "honeypot-catches" ? "bots caught" : m.id === "honeypot-actions" ? "actions" : "triggers"}` : m.id === "moderation-activity" ? `${Number(r.value||0).toLocaleString()} cases` : m.id === "event-hosts" ? `${Number(r.value||0).toLocaleString()} events` : isCountBoard ? `${Number(r.value||0).toLocaleString()} ${m.id === "most-boosts" ? "boosts" : m.id === "most-bots" ? "bots" : m.id === "most-roles" ? "roles" : m.id === "most-channels" ? "channels" : "active members"}` : `${Number(r.supportScore ?? r.average ?? 0).toFixed(2)}/10 score · ${Number(r.average||0).toFixed(1)}/10 avg · ${Number(r.votes||0)} reviews`;
                const avatar = isStaff ? (r.avatarUrl ? `<span class="leaderboard-staff-avatar"><img src="${escapeHtml(r.avatarUrl)}" alt="" loading="lazy" decoding="async" onerror="this.replaceWith(document.createTextNode(""))"></span>` : `<span class="leaderboard-staff-avatar">${icon("user",16)}</span>`) : `<span class="leaderboard-server-avatar">${guildIconHtml({id:r.guildId,icon:r.guildIcon,iconUrl:r.guildIconUrl,name:r.guildName || r.name || "Unknown Server"},"leaderboard-server-avatar",64)}</span>`;
                return `<div class="config-row leaderboard-server-row"><span class="config-row-label" style="display:flex;align-items:center;gap:9px">${avatar}<span>#${start+i+1} ${escapeHtml(name)}${escapeHtml(guildText)}</span></span><span>${metric}</span></div>`;
              }).join("") || `<div class="empty-state">No data is available for this category yet.</div>`}
              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px"><button class="btn btn-ghost btn-small" id="lb-prev" ${start===0?"disabled":""}>${icon("arrow-left")} Previous</button><span class="field-hint">Page ${Math.floor(start/state.limit)+1} of ${Math.max(1,Math.ceil(all.length/state.limit))}</span><button class="btn btn-ghost btn-small" id="lb-next" ${start+state.limit>=all.length?"disabled":""}>Next ${icon("arrow-right")}</button></div></div>`;
            const limitHost = content.querySelector("#lb-limit-menu");
            if (limitHost) {
                limitHost.value = String(state.limit);
                limitHost.addEventListener("change", () => { state.limit = Number(limitHost.value) || 10; state.page = 0; draw(); });
                enhanceCustomSelects(content);
            }
            content.querySelector("#lb-prev")?.addEventListener("click",()=>{state.page--;draw();});
            content.querySelector("#lb-next")?.addEventListener("click",()=>{state.page++;draw();});
        };
        draw();
    };
    root.querySelectorAll("[data-lb-module]").forEach(btn => btn.addEventListener("click", e => {
        root.querySelectorAll("[data-lb-module]").forEach(x => x.classList.remove("active"));
        e.currentTarget.classList.add("active");
        const m = mods.find(x => x.id === e.currentTarget.dataset.lbModule);
        if (m) paint(m);
    }));
    if (mods[0]) paint(mods[0]);
    root.querySelector("#lb-main-menu")?.addEventListener("click", () => { routes.go("/", true, true); void renderFromRoute(); });
    root.querySelector("#lb-back-server")?.addEventListener("click", () => { if (currentGuild?.id) { const back = currentPanelId && !["leaderboards","docs","status"].includes(currentPanelId) ? currentPanelId : "ticket-tool"; if (routes.go(routes.moduleUrl(currentGuild.id, back, currentTab)) === false) return; void enterDashboard(back, { tab: currentTab }); } });
        const refreshButton = root.querySelector("#lb-refresh");
    if (refreshButton) {
        // Global wall-clock timer: it does not restart when a user opens Leaderboards.
        const GLOBAL_LEADERBOARD_INTERVAL_MS = 30 * 60 * 1000;
        const getGlobalRemaining = () => Math.max(1, Math.ceil((GLOBAL_LEADERBOARD_INTERVAL_MS - (Date.now() % GLOBAL_LEADERBOARD_INTERVAL_MS)) / 1000));
        let remaining = getGlobalRemaining();
        const paintCountdown = () => {
            const label = root.querySelector("#lb-refresh-label");
            if (label) {
                const m=Math.floor(remaining/60), sec=remaining%60;
                label.textContent = `Next update ${m}m${sec?` ${sec}s`:""}`;
            }
        };
        paintCountdown();
        if (root._lbRefreshTimer) clearInterval(root._lbRefreshTimer);
        root._lbRefreshTimer=setInterval(async()=>{
            if (!document.body.contains(root)){clearInterval(root._lbRefreshTimer);return;}
            const next = getGlobalRemaining();
            if (next > 1) { remaining = next; paintCountdown(); return; }
            remaining = next; paintCountdown();
            try{
                const fresh=await api("/leaderboards");
                localStorage.setItem(key,JSON.stringify(fresh));localStorage.setItem(at,String(Date.now()));
                const active=root.querySelector("[data-lb-module].active")?.dataset.lbModule;
                const m2=(fresh.modules||[]).find(x=>x.id===active)||(fresh.modules||[])[0];
                if(m2){root.querySelectorAll("[data-lb-module]").forEach(x=>x.classList.toggle("active",x.dataset.lbModule===m2.id));paint(m2);}
            }catch{}
            remaining = getGlobalRemaining();
            paintCountdown();
        },1000);
    }
}
if (!document.getElementById("nexoria-server-member-count-style")) {
  const style = document.createElement("style");
  style.id = "nexoria-server-member-count-style";
  style.textContent = `.server-switch-name-wrap{min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:2px}.server-switch-member-count{font-size:10px;color:var(--muted,#8f96b3);font-weight:600;line-height:1.2}.server-switch-item .server-role-tag{margin-left:0}`;
  document.head.appendChild(style);
}
async function renderDashboardPanel(root, renderGeneration = pickerPanelRenderGeneration) {
    if (!pickerPanelIsCurrent(renderGeneration, "dashboard")) return;
    root.innerHTML = `
    <div class="dash-header">
      <div><h1 class="picker-heading">Your Servers</h1><p class="picker-sub">Manage tickets and settings for your Discord servers</p></div>
      <div class="dash-header-actions">
        <button class="btn btn-ghost btn-small" id="ds-refresh-btn">${icon("refresh")} Refresh Servers</button>
        <a class="btn btn-primary btn-small" href="${inviteUrl()}" target="_blank" rel="noopener">${icon("plus")} Add Bot</a>
      </div>
    </div>
    <div class="servers-search-row">
      <input type="text" class="search-input" id="ds-search" placeholder="Search servers…">
    </div>
    <p class="field-hint" id="ds-count" style="margin-bottom:14px">Loading…</p>
    <div class="server-grid server-grid-loading" id="server-grid">${serverLoadingMarkup("grabbing")}</div>`;
    const grid = document.getElementById("server-grid");
    const countEl = document.getElementById("ds-count");
    const session = getSession();
    let sorted = [];
    function cardHtml(g, hasBot) {
        const iconHtml = guildIconHtml({ ...g, name: g?.name || g?.guildName || "Unknown Server" }, "server-icon-image", 128);
        const roleBadge = g.viewerRole === "co-owner" ? `<span class="role-badge co-owner"><i class="ti ti-crown"></i> Co-Owner</span>` : g.viewerRole === "owner" ? `<span class="role-badge owner"><i class="ti ti-crown"></i> Owner</span>` : ["admin","trusted-admin","bot-owner"].includes(String(g.viewerRole || "")) ? `<span class="role-badge admin"><i class="ti ti-shield"></i> Admin</span>` : "";
        return `
      <div class="server-card ${hasBot ? "" : "bot-absent"}" data-server-name="${escapeHtml(g.name.toLowerCase())}">
        <div class="server-icon">${iconHtml}</div>
        <div class="server-name">${escapeHtml(g.name || g.guildName || "Unknown Server")}</div>
        <div class="server-meta">${roleBadge} · ${(Number(g.memberCount) || 0).toLocaleString()} member${(Number(g.memberCount) || 0) === 1 ? "" : "s"} ${hasBot ? "" : "· Bot not added"}</div>
        <div class="server-card-actions">
          ${hasBot
            ? (g.viewerRole && g.canViewDashboard !== false ? `<button class="btn btn-primary btn-small" data-open-dash="${g.id}" data-name="${escapeHtml(g.name)}" data-icon="${g.icon || ""}">Manage Server</button>` : `<button class="btn btn-ghost btn-small" disabled title="You do not have dashboard access">No access</button>`)
            : `<a class="btn btn-primary btn-small" target="_blank" rel="noopener" href="${inviteUrl(g.id)}">${icon("plus")} Begin setup</a>`}
        </div>
      </div>`;
    }
    function wireDashButtons() {
        grid.querySelectorAll("[data-open-dash]").forEach(btn => {
            btn.addEventListener("click", async () => {
                try {
                    const meta = await api(`/guilds/${encodeURIComponent(btn.dataset.openDash)}/meta?userId=${encodeURIComponent(session.user.id)}`);
                    const discordGuild = (discordGuildCache || []).find(g => String(g.id) === String(btn.dataset.openDash));
                    if (!meta.canViewDashboard) {
                        await DCModal.alert("Tell the server owner to open Manage Servers, then open General Settings and allow you to use the server dashboard.", { title: "Dashboard access required" });
                        return;
                    }
                }
                catch {
                    await DCModal.alert("Couldn't verify your server dashboard permissions. Please retry.", { title: "Permission check failed" });
                    return;
                }
                if (window.DC?.pageDirty) {
                    const ok = await DCModal.confirm(`You have ${escapeHtml(window.DC.pageDirtyReason || "unsaved changes")}. Are you sure you want to leave without saving?`, { title:"Leave without saving?", confirmLabel:"Leave without saving", cancelLabel:"Stay", danger:true }).catch(() => false);
                    if (!ok) return;
                    window.DC.clearPageDirty();
                }
                currentGuild = { id: btn.dataset.openDash, name: btn.dataset.name, icon: btn.dataset.icon };
                if (routes.go(routes.moduleUrl(currentGuild.id, "ticket-tool")) === false) return;
                enterDashboard("ticket-tool");
            });
        });
    }
    async function loadAndPaint() {
        const freshGuilds = await fetchMyGuilds(session.token);
        if (!pickerPanelIsCurrent(renderGeneration, "dashboard")) return false;
        // As soon as Discord has returned the guild list, render the cards. Access
        // validation happens in parallel; the user should never stare at an empty
        // page while the validation requests are still running.
        const botGuildIdsPreview = new Set((botInfoCache?.guilds || []).map(g => g.id));
        const initialPreview = [...freshGuilds].sort(sortViewerGuilds);
        grid.classList.remove("server-grid-loading");
        grid.innerHTML = `<div class="server-validation-preview"><div class="server-validation-status">${serverLoadingMarkup("validating", true)}</div><div class="server-validation-cards server-validation-cards-live">${initialPreview.map(g=>cardHtml(g,botGuildIdsPreview.has(g.id))).join("")}</div></div>`;
        setServerLoadingStage(grid, "validating");
        const accessible = await fetchAccessibleBotGuilds();
        if (!pickerPanelIsCurrent(renderGeneration, "dashboard")) return false;
        discordGuildCache = mergeAccessibleGuilds(freshGuilds, accessible);
        const accessibleIds = new Set(accessible.map(g => String(g.id)));
        const preview = [...discordGuildCache.filter(g => accessibleIds.has(String(g.id)) || (isAdmin(g) && !botGuildIdsPreview.has(g.id)))].sort(sortViewerGuilds);
        // Replace the provisional OAuth list with the validated candidate set, but
        // keep it visible while each /meta request is being checked. The final
        // ordered list is rendered only after every validation worker completes.
        grid.innerHTML = `<div class="server-validation-preview"><div class="server-validation-status">${serverLoadingMarkup("validating", true)}</div><div class="server-validation-cards server-validation-cards-live">${preview.map(g=>cardHtml(g,botGuildIdsPreview.has(g.id))).join("")}</div></div>`;
        // Do real server validation before ending the loading state. No fixed delay
        // is used; validation finishes only after all candidates have been checked
        // and the final list can be sorted once, so it never visibly reorders later.
        const validated = [];
        const queue = [...preview];
        const workers = Array.from({length: Math.min(6, Math.max(1, queue.length))}, async () => {
            while (queue.length) {
                const g = queue.shift();
                // Servers where NEXORIA is not installed do not have a /meta route.
                // Keep those cards immediately available for setup instead of firing
                // guaranteed 404 requests and filling the console with false errors.
                if (!botGuildIdsPreview.has(String(g.id))) {
                    validated.push(g);
                    continue;
                }
                try {
                    const meta = await api(`/guilds/${encodeURIComponent(g.id)}/meta?userId=${encodeURIComponent(session.user.id)}`);
                    validated.push({...g, ...meta, viewerRole: meta?.viewerRole || g.viewerRole || null});
                } catch {
                    validated.push(g);
                }
            }
        });
        await Promise.all(workers);
        if (!pickerPanelIsCurrent(renderGeneration, "dashboard")) return false;
        const admin = validated.filter(g => accessibleIds.has(String(g.id)) || isAdmin(g));
        if (admin.length === 0) {
            grid.innerHTML = `<div class="empty-state"><i class="ti ti-folder-off glyph"></i>No servers found that you can manage with NEXORIA.</div>`;
            countEl.textContent = "";
            return true;
        }
        const botGuildIds = new Set((botInfoCache?.guilds || []).map(g => g.id));
        sorted = [...admin].sort(sortViewerGuilds);
        const activeCount = sorted.filter(g => botGuildIds.has(g.id)).length;
        countEl.textContent = `${activeCount} active · ${sorted.length} available`;
        grid.classList.remove("server-grid-loading");
        grid.innerHTML = sorted.map(g => cardHtml(g, botGuildIds.has(g.id))).join("");
        // Validation is now genuinely complete: the cards are loaded, validated,
        // and ordered before the validating indicator disappears.
        const validationStatus = grid.querySelector(".server-validation-status");
        if (validationStatus) validationStatus.remove();
        wireDashButtons();
        return true;
        }
    try {
        setServerLoadingStage(grid, "grabbing");
        const painted = await loadAndPaint();
        if (!pickerPanelIsCurrent(renderGeneration, "dashboard") || painted === false) return;
    }
    catch (e) {
        if (!pickerPanelIsCurrent(renderGeneration, "dashboard")) return;
        grid.innerHTML = `<div class="empty-state"><i class="ti ti-alert-triangle glyph"></i>${escapeHtml(e.message || "Couldn't load your servers.")}<div style="margin-top:12px"><button class="btn btn-primary btn-small" id="ds-retry-btn">Try again</button></div></div>`;
        countEl.textContent = "";
        document.getElementById("ds-retry-btn")?.addEventListener("click", () => { pickerActivePanel = "dashboard"; void renderPickerPanelGuarded("dashboard"); });
        return;
    }
    document.getElementById("ds-search")?.addEventListener("input", (e) => {
        const q = e.target.value.trim().toLowerCase();
        grid.querySelectorAll(".server-card[data-server-name]").forEach(card => {
            card.style.display = card.dataset.serverName.includes(q) ? "" : "none";
        });
    });
    if (root._serverRefreshTimer) clearInterval(root._serverRefreshTimer);
    root._serverRefreshTimer = setInterval(async () => {
        if (!document.body.contains(root) || !pickerPanelIsCurrent(renderGeneration, "dashboard")) { clearInterval(root._serverRefreshTimer); root._serverRefreshTimer = null; return; }
        try { await loadAndPaint(); } catch (e) { console.debug("[servers] automatic refresh failed:", e?.message || e); }
    }, Math.max(1000, getRefreshPrefs().serversSeconds * 1000));
    const refreshBtn = document.getElementById("ds-refresh-btn");
    refreshBtn?.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        refreshBtn.classList.add("btn-refreshing");
        try {
            setServerLoadingStage(grid, "grabbing");
            await refreshHeroStatus();
            await serverValidationDelay(450);
            await loadAndPaint();
        }
        catch (e) {
            await DCModal.alert(`Couldn't refresh servers: ${e.message}`);
        }
        finally {
            refreshBtn.disabled = false;
            refreshBtn.classList.remove("btn-refreshing");
        }
    });
}

async function startVerificationRobloxOAuth(guildId, share = true) {
    const session = getSession();
    if (!session?.token) throw new Error("Discord login is required before starting verification.");
    const cfg = await api("/oauth/roblox/config");
    const auth = new URL(cfg.authorizationEndpoint || "https://apis.roblox.com/oauth/v1/authorize");
    const redirect = new URL(cfg.redirectUri || `${window.location.origin}${getSiteBasePath()}`, window.location.origin);
    const bytes = crypto.getRandomValues(new Uint8Array(64));
    const verifier = base64url(bytes);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = base64url(digest);
    const state = `rbx_${crypto.randomUUID()}`;
    const scopes = Array.isArray(cfg.scopes) && cfg.scopes.length ? cfg.scopes : ["openid", "profile", "game-pass:read", "group-forum:read", "group:read", "user.inventory-item:read"];
    const returnPath = `/profile/?settings=integrations&integration=roblox&verification=1&guildId=${encodeURIComponent(guildId)}`;
    sessionStorage.setItem("nexoria_roblox_oauth", JSON.stringify({
        verifier, state, discordUserId: session.user.id, redirectUri: redirect.toString(), scopes,
        verificationGuildId: String(guildId), verificationFlow: true, share: share !== false, createdAt: Date.now()
    }));
    sessionStorage.setItem("nexoria_roblox_return_path", returnPath);
    auth.searchParams.set("client_id", cfg.clientId);
    auth.searchParams.set("redirect_uri", redirect.toString());
    auth.searchParams.set("scope", scopes.join(" "));
    auth.searchParams.set("response_type", "code");
    auth.searchParams.set("code_challenge", challenge);
    auth.searchParams.set("code_challenge_method", "S256");
    auth.searchParams.set("state", state);
    window.location.href = auth.toString();
}

async function renderVerificationPage(route) {
    const guildId=String(route.guildId||"");
    const integrationsPath=`${getSiteBasePath()}/profile/?settings=integrations${guildId?`&guildId=${encodeURIComponent(guildId)}`:""}`;
    // Legacy /verify links now land in the actual account settings page, where all
    // configured methods (Roblox, Steam and Google Email OAuth) can be connected.
    if(routes.go(integrationsPath,true)!==false){renderFromRoute();return;}
    const root=document.getElementById("picker-panel-root");
    if(!root) return;
    root.innerHTML=`<div class="dash-header"><div><h1 class="picker-heading">NEXORIA Server Verification Methods</h1><p class="picker-sub">Official server verification by NEXORIA.</p></div></div><div class="verification-page" id="verification-page-root"><div class="empty-state">${icon("shield-check",20)} Loading verification…</div></div>`;
    const box=root.querySelector("#verification-page-root");
    if(!guildId){box.innerHTML=`<div class="empty-state">This verification link is missing the server ID.</div>`;return;}
    const session=getSession();
    if(!session?.token){
        box.innerHTML=`<div class="config-section verification-web-card"><div class="verification-brand">${icon("shield-check",24)} <span>NEXORIA Server Verification Methods</span></div><h2>Sign in with Discord first</h2><p class="hint">NEXORIA must confirm which Discord account is being verified. No email address is shown to the server owner.</p><button class="btn btn-primary" id="verification-discord-login">${icon("discord")} Continue with Discord</button></div>`;
        box.querySelector("#verification-discord-login")?.addEventListener("click",async()=>{try{await beginLogin({silent:false,redirectPath:`/verify?guildId=${encodeURIComponent(guildId)}${route.start?"&start=1":(route.share?"&start=1":"")}`,userInitiated:true});}catch(e){await DCModal.alert(e.message,{title:"Discord login failed"});}});
        return;
    }
    let me;
    try { me=await api(`/guilds/${encodeURIComponent(guildId)}/verification/me?userId=${encodeURIComponent(session.user.id)}`); }
    catch(e){box.innerHTML=`<div class="empty-state">${escapeHtml(e.message)}</div>`;return;}
    if(!me.enabled){
        box.innerHTML=`<div class="config-section verification-web-card"><div class="verification-brand">${icon("shield-check",24)} <span>NEXORIA Server Verification Methods</span></div><h2>Server Verification Methods are not enabled</h2><p class="hint">The owner of this server has not enabled NEXORIA verification yet.</p></div>`;
        return;
    }
    if(route.start && !me.verified && !sessionStorage.getItem(`nexoria_verification_auto_started_${guildId}`)){
        sessionStorage.setItem(`nexoria_verification_auto_started_${guildId}`,"1");
        try { await startVerificationRobloxOAuth(guildId, true); return; }
        catch(e){ sessionStorage.removeItem(`nexoria_verification_auto_started_${guildId}`); await DCModal.alert(e.message||"Could not start Roblox authorization",{title:"Roblox authorization failed"}); }
    }
    if(me.verified && me.record){
        box.innerHTML=`<div class="config-section verification-web-card"><div class="verification-success-mark">✓</div><div class="verification-brand">${icon("shield-check",24)} <span>NEXORIA Server Verification Methods</span></div><h2>Server verification already complete</h2><p class="hint">You are already verified in this server, so there is nothing else to verify here.</p><div class="verification-account-preview">${me.record.robloxAvatarUrl?`<img src="${escapeHtml(me.record.robloxAvatarUrl)}" alt="">`:icon("roblox",22)}<div><strong>${escapeHtml(me.record.robloxUsername||me.record.robloxDisplayName||me.record.robloxId)}</strong><span>Verified ${escapeHtml(formatDirectoryDate(me.record.verifiedAt))}</span></div></div><div class="verification-actions"><a class="btn btn-primary" href="${escapeHtml(getSiteBasePath())}/profile/?settings=integrations">Open User Settings</a></div><div class="field-hint" style="margin-top:12px">You can change your main Roblox account from User Settings → Integrations → Roblox.</div></div>`;
        return;
    }
    let candidates;
    try { candidates=await api(`/guilds/${encodeURIComponent(guildId)}/verification/candidates?userId=${encodeURIComponent(session.user.id)}`); }
    catch(e){box.innerHTML=`<div class="empty-state">${escapeHtml(e.message)}</div>`;return;}
    const accounts=candidates?.accounts||[];
    const primary=accounts.find(a=>a.primary) || accounts[0] || null;
    box.innerHTML=`<div class="config-section verification-web-card"><div class="verification-brand">${icon("shield-check",24)} <span>NEXORIA Server Verification Methods</span></div><div class="verification-step"><span class="verification-step-number">1</span><div><strong>Discord account confirmed</strong><div class="hint">${escapeHtml(session.user.globalName||session.user.username||session.user.id)}</div></div></div><div class="verification-step"><span class="verification-step-number">2</span><div><strong>Connect your Roblox account</strong><div class="hint">NEXORIA will send you through Roblox OAuth. After Roblox is connected, return to Discord and click <b>Complete Verification</b>.</div></div></div>${primary?`<div class="verification-account-preview" style="margin-top:14px">${primary.avatarUrl?`<img src="${escapeHtml(primary.avatarUrl)}" alt="">`:icon("roblox",22)}<div><strong>${escapeHtml(primary.username||primary.displayName||primary.id)}</strong><span>${primary.primary?"Main Roblox account":"Connected Roblox account"}</span></div></div>`:`<div class="empty-state" style="margin-top:12px">No Roblox account is connected yet.</div>`}<div class="verification-actions" style="margin-top:14px"><button class="btn btn-primary" id="verification-connect-roblox">${icon("roblox")} Connect / verify with Roblox</button><a class="btn btn-ghost" href="${escapeHtml(getSiteBasePath())}/profile/?settings=integrations">Open User Settings</a></div><div class="field-hint" id="verification-feedback" style="margin-top:10px">If you already have Roblox connected, you can manage your main account in User Settings.</div></div>`;
    box.querySelector("#verification-connect-roblox")?.addEventListener("click",async()=>{
        const b=box.querySelector("#verification-connect-roblox");
        b.disabled=true;b.textContent="Opening Roblox…";
        try { await startVerificationRobloxOAuth(guildId, route.share !== false); }
        catch(e) { b.disabled=false;b.innerHTML=`${icon("roblox")} Connect / verify with Roblox`; await DCModal.alert(e.message,{title:"Could not start Roblox verification"}); }
    });
    // The Discord verification button is the start of the flow. After Discord
    // authorization, automatically continue into Roblox OAuth once so the user
    // is not left on an intermediate page wondering what to click next.
    if((route.share || route.start) && !sessionStorage.getItem(`nexoria_verification_auto_started_${guildId}`)){
        sessionStorage.setItem(`nexoria_verification_auto_started_${guildId}`,"1");
        setTimeout(async()=>{
            try { await startVerificationRobloxOAuth(guildId, true); }
            catch(e) { sessionStorage.removeItem(`nexoria_verification_auto_started_${guildId}`); await DCModal.alert(e.message,{title:"Could not start Roblox verification"}); }
        }, 150);
    }
}

function renderPremiumPanel(root) {
    root.innerHTML = `
    <h1 class="picker-heading">Premium</h1>
    <p class="picker-sub">Unlock higher limits and advanced features across every server.</p>
    <div class="empty-state"><i class="ti ti-crown glyph"></i>Premium plans aren't set up yet — check back soon.</div>`;
}


async function loadVerificationServers() {
    const list=document.getElementById("roblox-verification-server-list");
    const unverifyAll=document.getElementById("roblox-unverify-all");
    if(!list)return;
    try{
        const d=await api("/profile/verification/servers");
        const servers=Array.isArray(d?.servers)?d.servers:[];
        if(!servers.length){list.innerHTML='<div class="connected-empty">You are not currently verified in any NEXORIA server.</div>';if(unverifyAll)unverifyAll.style.display="none";return;}
        list.innerHTML=servers.map(x=>`<div class="nx-verification-server-row"><div class="nx-verification-server-icon">${guildIconHtml({id:x.guildId,name:x.guildName||"Unknown Server",iconUrl:x.guildIconUrl,icon:x.guildIcon},"nx-verification-server-icon-img",96)}</div><div class="nx-verification-server-copy"><strong>${escapeHtml(x.guildName||"Unknown Server")}</strong><span>${escapeHtml(x.robloxUsername||"Roblox account")} · Verified ${escapeHtml(formatDirectoryDate(x.verifiedAt))}</span></div><button type="button" class="integration-btn integration-btn-danger nx-verification-unverify" data-guild-id="${escapeHtml(x.guildId)}">Unverify</button></div>`).join("");
        if(unverifyAll){unverifyAll.style.display="inline-flex";unverifyAll.onclick=async()=>{unverifyAll.disabled=true;unverifyAll.textContent="Unverifying…";try{await api("/profile/verification/unverify-all",{method:"POST",body:JSON.stringify({})});await loadVerificationServers();}catch(e){await DCModal.alert(e.message,{title:"Couldn't unverify servers"});}finally{unverifyAll.disabled=false;unverifyAll.textContent="Unverify in all servers";}};}
        list.querySelectorAll(".nx-verification-unverify").forEach(btn=>btn.addEventListener("click",async()=>{const guildId=String(btn.dataset.guildId||"");if(!guildId)return;btn.disabled=true;btn.textContent="Unverifying…";try{await api(`/guilds/${encodeURIComponent(guildId)}/verification/unverify`,{method:"POST",body:JSON.stringify({userId:getSession()?.user?.id||""})});await loadVerificationServers();}catch(e){btn.disabled=false;btn.textContent="Unverify";await DCModal.alert(e.message,{title:"Couldn't unverify"});}}));
    }catch(e){list.innerHTML='<div class="connected-empty">Could not load verified servers.</div>';if(unverifyAll)unverifyAll.style.display="none";}
}

async function renderProfileSettings(root) {
    // User Settings always has a canonical trailing-slash URL so deep links
    // Canonical User Settings URLs: always use /profile/?settings=<section>.
    // An integration query takes precedence over an older settings=profile query
    // so links such as /profile/?integration=roblox&settings=profile open Roblox
    // Integrations rather than the Profile section.
    try {
        const u=new URL(window.location.href);
        const base=getSiteBasePath().replace(/\/+$/,'');
        const profilePath=`${base}/profile/`;
        if (u.pathname === `${base}/profile` || u.pathname === `${base}/integrations` || u.pathname === `${base}/settings` || u.pathname === profilePath) {
            const forcedIntegration=u.searchParams.has("integration");
            const section=forcedIntegration ? "integrations" : (u.searchParams.get("settings") || (u.pathname.endsWith("/integrations") ? "integrations" : "profile"));
            u.pathname=profilePath;
            u.searchParams.set("settings",section);
            if (forcedIntegration) u.searchParams.set("settings","integrations");
            window.history.replaceState({},"",u.pathname+u.search+u.hash);
        }
    } catch {}
    const session = getSession();
    const discordName = session.user.globalName || session.user.username || "Discord account";
    const discordAvatar = avatarUrl(session.user);
    root.innerHTML = `<div class="dash-header"><div><h1 class="picker-heading">User Settings</h1><p class="picker-sub">Customize your NEXORIA account and connected services.</p></div></div>
      <div class="nx-settings-layout" id="user-settings-panel">
        <aside class="nx-settings-nav" aria-label="User settings">
          <div class="nx-settings-nav-title">USER SETTINGS</div>
          <button type="button" class="nx-settings-nav-item active" data-settings-section="profile">${icon("profile",16)}<span>Profile</span><span class="nx-settings-nav-chevron">›</span></button>
          <button type="button" class="nx-settings-nav-item" data-settings-section="appearance">${icon("theme-system",16)}<span>Appearance</span><span class="nx-settings-nav-chevron">›</span></button>
          <button type="button" class="nx-settings-nav-item" data-settings-section="integrations">${icon("link",16)}<span>Integrations</span><span class="nx-settings-nav-chevron">›</span></button>
          <button type="button" class="nx-settings-nav-item" data-settings-section="notifications">${icon("bell",16)}<span>Notifications</span><span class="nx-settings-nav-chevron">›</span></button>
          <button type="button" class="nx-settings-nav-item" data-settings-section="data">${icon("document",16)}<span>Data</span><span class="nx-settings-nav-chevron">›</span></button>
          <div class="nx-settings-nav-note">Theme and language are managed inside Appearance. Notification preferences only affect your own NEXORIA account.</div>
        </aside>
        <main class="nx-settings-content">
        <section class="config-section user-settings-section nx-settings-section" data-settings-content="profile">
          <div class="config-section-title">Public profile</div>
          <div class="profile-visibility-row"><div class="profile-visibility-copy"><strong>Show me on the public Support Staff leaderboard</strong><div class="hint">When enabled, your Discord username and profile picture may appear on NEXORIA's public Support Staff leaderboard. It is off by default.</div></div><button type="button" class="nx-switch" id="public-support-leaderboard-toggle" role="switch" aria-checked="false"><span class="nx-switch-track"><span class="nx-switch-thumb"></span></span><span class="nx-switch-label">Hidden</span></button></div>
          <div class="field-hint" id="public-support-leaderboard-status" style="margin-top:8px"></div>
          <div class="profile-visibility-row nx-auto-verify-row" style="margin-top:16px"><div class="profile-visibility-copy"><strong>Automatically verify me when I join NEXORIA servers</strong><div class="hint">When enabled, NEXORIA uses your connected main Roblox account to automatically verify you when you join a server that has NEXORIA Roblox Verification enabled. If you verify through a DM, NEXORIA will also use this setting for future server joins.</div></div><button type="button" class="nx-switch" id="auto-verify-on-join-toggle" role="switch" aria-checked="false"><span class="nx-switch-track"><span class="nx-switch-thumb"></span></span><span class="nx-switch-label">Disabled</span></button></div>
          <div class="field-hint" id="auto-verify-on-join-status" style="margin-top:8px"></div>
        </section>

        <section class="config-section user-settings-section nx-settings-section" data-settings-content="appearance">
          <div class="config-section-title">Appearance &amp; Language</div>
          <div class="nx-preferences-grid">
            <div class="nx-preference-card"><div><strong>Theme</strong><span>Choose how NEXORIA looks on this device.</span></div><select id="nx-theme-setting" class="search-input"><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></select></div>
            <div class="nx-preference-card nx-language-preference"><div><strong>Language</strong><span>Choose the language used by the NEXORIA website.</span></div><div class="nx-language-picker"><label class="nx-language-searchbox"><span aria-hidden="true">⌕</span><input id="nx-language-search" class="search-input" type="search" placeholder="Search languages…" autocomplete="off" aria-label="Search languages"></label><label class="nx-language-selectbox"><span>Selected language</span><select id="nx-language-setting" class="search-input" aria-label="Selected language"><option value="en">English</option></select></label><button type="button" class="btn btn-ghost btn-small" id="nx-report-language-translation">${icon("flag",14)} Report translation issue</button></div></div>
          </div>
          <div class="field-hint" id="nx-language-hint" style="margin-top:10px">Available languages: English, Spanish, French, Russian, German, Portuguese, Danish, Polish and Turkish. Search the list to find your language.</div>
        </section>

        <section class="config-section user-settings-section nx-settings-section" data-settings-content="notifications">
          <div class="config-section-title">Notifications</div>
          <div class="profile-visibility-row nx-notification-row"><div class="profile-visibility-copy"><strong>Language release notifications</strong><div class="hint">Allow NEXORIA to DM you when your selected website language is implemented or updated. You can turn this off at any time.</div></div><button type="button" class="nx-switch" id="language-release-notifications-toggle" role="switch" aria-checked="false"><span class="nx-switch-track"><span class="nx-switch-thumb"></span></span><span class="nx-switch-label">Disabled</span></button></div><div class="field-hint" id="language-release-notifications-status"></div>
          <div class="profile-visibility-row nx-notification-row"><div class="profile-visibility-copy"><strong>Developer API limit updates</strong><div class="hint">DM me when the default Developers API request limit changes and affects a server I own that uses the Developers module. Server-specific overrides are excluded when they are unaffected.</div></div><button type="button" class="nx-switch" id="developer-api-limit-updates-toggle" role="switch" aria-checked="true"><span class="nx-switch-track"><span class="nx-switch-thumb"></span></span><span class="nx-switch-label">Enabled</span></button></div><div class="field-hint nx-notification-status" id="developer-api-limit-updates-toggle-status"></div>
          <div class="profile-visibility-row nx-notification-row"><div class="profile-visibility-copy"><strong>All notifications</strong><div class="hint">Master control for every optional NEXORIA notification category below, including event reminders and announcements. Turning this off disables all categories; turning it on enables them all.</div></div><button type="button" class="nx-switch" id="all-notifications-toggle" role="switch" aria-checked="true"><span class="nx-switch-track"><span class="nx-switch-thumb"></span></span><span class="nx-switch-label">Enabled</span></button></div><div class="field-hint nx-notification-status" id="all-notifications-toggle-status"></div>
          <p class="hint" style="margin:12px 0 14px">Choose which private Discord messages NEXORIA may send to your account. These settings only affect your own account.</p>
          ${[["all-dms-toggle","All direct messages","Master switch for every optional private Discord message from NEXORIA. When disabled, all DM categories below are paused."],["other-dm-toggle","Other NEXORIA DMs","Account, server-owner, and other NEXORIA notices that do not belong to a category below."],["moderation-warning-dm-toggle","Moderation warning DMs","When a NEXORIA server warns you, receive the warning reason, case link and active warning count."],["announcement-dm-toggle","Official announcement DMs","Receive official NEXORIA announcements privately when an announcement is sent to your account."],["ticket-closing-dm-toggle","Ticket closing DMs","Receive the private ticket-closed message and review link when your ticket closes."],["honeypot-dm-toggle","Honeypot action DMs","Receive a private message when a Honeypot action affects you."],["verification-dm-toggle","Verification DMs","Receive private NEXORIA verification and account-linking messages."],["ticket-staff-reply-dm-toggle","Ticket staff reply DMs","Receive optional private notifications when staff reply to a ticket."],["review-report-dm-toggle","Review report updates","Receive DMs when your report is resolved or reopened, or when your ability to report reviews changes."],["review-block-dm-toggle","Review restriction DMs","Receive a DM when an administrator blocks you from leaving ticket reviews (in one server or everywhere) or restores that ability."], ["redeem-code-dm-toggle","Redeemed code confirmations","Receive an official NEXORIA DM when you successfully redeem a code, including the printed reward message. You can still view your redemption history if this is disabled."]].map(([id,title,hint])=>`<div class="profile-visibility-row nx-notification-row"><div class="profile-visibility-copy"><strong>${title}</strong><div class="hint">${hint}</div></div><button type="button" class="nx-switch" id="${id}" role="switch" aria-checked="true"><span class="nx-switch-track"><span class="nx-switch-thumb"></span></span><span class="nx-switch-label">Enabled</span></button></div><div class="field-hint nx-notification-status" id="${id}-status"></div>`).join("")}
          <div class="config-section-title" style="margin-top:18px">Event notifications</div>
          <p class="hint">These switches apply to all servers. Use /notifications in Discord to configure individual servers.</p>
          <div class="profile-visibility-row nx-notification-row"><div class="profile-visibility-copy"><strong>Event reminders</strong><div class="hint">Receive direct messages for event reminders.</div></div><button type="button" class="nx-switch" id="event-reminders-toggle" role="switch" aria-checked="true"><span class="nx-switch-track"><span class="nx-switch-thumb"></span></span><span class="nx-switch-label">Enabled</span></button></div>
          <div class="field-hint nx-notification-status" id="event-reminders-toggle-status"></div>
          <div class="profile-visibility-row nx-notification-row"><div class="profile-visibility-copy"><strong>Event announcements</strong><div class="hint">Receive direct messages when you create an event.</div></div><button type="button" class="nx-switch" id="event-announcements-toggle" role="switch" aria-checked="true"><span class="nx-switch-track"><span class="nx-switch-thumb"></span></span><span class="nx-switch-label">Enabled</span></button></div>
          <div class="field-hint nx-notification-status" id="event-announcements-toggle-status"></div>
        </section>
        <section class="config-section user-settings-section nx-settings-section" data-settings-content="data">
          <div class="config-section-title">Your data</div>
          <div class="config-section" style="margin-bottom:16px"><h3>Redeem a NEXORIA code</h3><p class="hint">Enter a code to claim its reward. Printed-message rewards are shown here and saved in your redemption history.</p><div class="field-row-inline" style="gap:8px;flex-wrap:wrap"><input id="nx-redeem-code-input" class="search-input" maxlength="64" placeholder="Enter code" autocomplete="off" style="flex:1;min-width:180px"><button type="button" class="btn btn-primary btn-small" id="nx-redeem-code-submit">Redeem code</button></div><div id="nx-redeem-code-feedback" class="field-hint" style="margin-top:8px" aria-live="polite"></div><div id="nx-redeem-history" style="margin-top:12px"></div></div>
          <p class="hint" style="margin:-2px 0 14px">Conversations with the docs assistant are saved on the NEXORIA host for your Discord account. Choose which ones to delete, or delete them all.</p>
          <div id="user-data-docs" class="user-data-docs">${loadingBlock("Loading conversations…")}</div>
        </section>

        <section class="integrations-section nx-settings-section" data-settings-content="integrations">
          <div class="integrations-heading">
            <div>
              <div class="integrations-eyebrow">Connections</div>
              <h2>Integrations</h2>
              <p>Connect external accounts to unlock features and keep your NEXORIA profile linked. Email is optional and can be verified with your configured mail provider.</p>
            </div>
            <div class="integrations-count"><span class="integrations-count-dot"></span><span id="integration-count-text">Checking connections…</span></div>
          </div>

          <div class="primary-account-panel" id="primary-account-panel">
            <div class="primary-account-heading"><div><strong>Main accounts</strong><span>Choose which connected Discord, email, and Roblox accounts NEXORIA should use as your primary identity.</span></div></div>
            <div class="primary-account-grid">
              <div class="primary-account-item" id="primary-discord-item"><span class="primary-account-type">Discord</span><span class="primary-account-value">Loading…</span></div>
              <div class="primary-account-item" id="primary-email-item"><span class="primary-account-type">Email</span><span class="primary-account-value">Loading…</span></div>
              <div class="primary-account-item" id="primary-roblox-item"><span class="primary-account-type">Roblox</span><span class="primary-account-value">Loading…</span></div>
              <div class="primary-account-item" id="primary-steam-item"><span class="primary-account-type">Steam</span><span class="primary-account-value">Loading…</span></div>
            </div>
            <div class="field-hint" style="margin-top:10px">Your main Roblox account is the account NEXORIA will prefer for Roblox-linked features and verification.</div>
          </div>

          <div class="integration-help-banner">
            <div><strong>Need help with an integration or verification?</strong><span>Join the NEXORIA Community server and make a ticket for support.</span></div>
            <a class="integration-btn integration-btn-primary" href="${escapeHtml(CFG?.DISCORD_SUPPORT_URL || CFG?.DISCORD_SERVER_LINK || "https://discord.gg/qrMmetkGvk")}" target="_blank" rel="noopener">Join NEXORIA Community <span class="integration-btn-arrow">↗</span></a>
          </div>

          <div class="integration-grid">
            <section class="integration-card integration-card-discord" aria-label="Discord integration">
              <div class="integration-card-glow"></div>
              <div class="integration-card-top">
                <div class="integration-brand-row">
                  <div class="integration-brand-icon integration-brand-discord">${icon("discord")}</div>
                  <div><div class="integration-brand-name">Discord</div><div class="integration-brand-sub">NEXORIA account</div></div>
                </div>
                <span class="integration-status integration-status-linked" id="discord-integration-status"><span class="integration-status-dot"></span>Checking…</span>
              </div>
              <div class="integration-connected-user">
                <img src="${escapeHtml(discordAvatar)}" alt="" loading="lazy" onerror="this.onerror=null;this.style.opacity='.25';">
                <div><strong>${escapeHtml(discordName)}</strong><span>Signed in with Discord</span></div>
              </div>
              <div class="integration-card-footer" id="discord-integration-footer"><span class="integration-check">✓</span> Your Discord identity is connected to this NEXORIA session.</div>
              <div class="integration-actions" id="discord-integration-actions"><button class="integration-btn integration-btn-primary" id="discord-link-btn"><span>Connect another Discord account</span><span class="integration-btn-arrow">→</span></button><div id="discord-linked-list" class="integration-secondary-actions"></div></div>
            </section>

            <section class="integration-card integration-card-email" id="email-integration-card" aria-label="Email integration">
              <div class="integration-card-glow"></div>
              <div class="integration-card-top">
                <div class="integration-brand-row"><div class="integration-brand-icon integration-brand-email">${icon("mail")}</div><div><div class="integration-brand-name">Email</div><div class="integration-brand-sub">Announcements &amp; account recovery</div></div></div>
                <span class="integration-status integration-status-loading" id="email-integration-status"><span class="integration-status-dot"></span>Checking…</span>
              </div>
              <div class="integration-account-row" id="email-integration-account"><div class="integration-account-avatar integration-account-avatar-placeholder">${icon("mail",18)}</div><div><strong>Checking email</strong><span>Looking for a verified email address…</span></div></div><div class="integration-benefit">Get NEXORIA announcements by email. If a message lands in spam/junk, mark it as <b>Not spam</b> so future NEXORIA emails can reach your inbox.</div>
              <div class="integration-actions" id="email-integration-actions"></div>
            </section>

            <section class="integration-card integration-card-email" id="steam-integration-card" aria-label="Steam integration">
              <div class="integration-card-glow"></div>
              <div class="integration-card-top">
                <div class="integration-brand-row"><div class="integration-brand-icon integration-brand-email">${icon("gamepad-2")}</div><div><div class="integration-brand-name">Steam</div><div class="integration-brand-sub">Steam account linking</div></div></div>
                <span class="integration-status integration-status-loading" id="steam-integration-status"><span class="integration-status-dot"></span>Checking…</span>
              </div>
              <div class="integration-account-row" id="steam-integration-account"><div class="integration-account-avatar integration-account-avatar-placeholder">${icon("gamepad-2",18)}</div><div><strong>Checking Steam</strong><span>Looking for a linked Steam account…</span></div></div>
              <div class="integration-benefit">Link Steam securely using Steam OpenID. NEXORIA never asks for or stores your Steam password.</div>
              <div class="integration-actions" id="steam-integration-actions"></div>
            </section>

            <section class="integration-card integration-card-roblox" id="roblox-integration-card" aria-label="Roblox integration">
              <div class="integration-card-glow"></div>
              <div class="integration-card-top">
                <div class="integration-brand-row">
                  <div class="integration-brand-icon integration-brand-roblox">${icon("roblox")}</div>
                  <div><div class="integration-brand-name">Roblox</div><div class="integration-brand-sub">Roblox identity &amp; account linking</div></div>
                </div>
                <span class="integration-status integration-status-loading" id="roblox-integration-status"><span class="integration-status-dot"></span>Checking…</span>
              </div>
              <div class="integration-account-row" id="roblox-integration-account"><div class="integration-account-avatar integration-account-avatar-placeholder">${icon("user",18)}</div><div><strong>Checking connection</strong><span>Looking for a linked Roblox account…</span></div></div><div class="integration-benefit">Linking Roblox lets NEXORIA associate your Roblox identity with your Discord/NEXORIA account for Roblox-linked features.</div>
              <div class="integration-actions" id="roblox-integration-actions"></div>
              <div class="roblox-verification-servers" id="roblox-verification-servers"><div class="config-section-title" style="margin-top:14px">Verified servers</div><div class="hint">Choose which servers you want to stay verified in. You can remove verification from an individual server or everywhere.</div><div id="roblox-verification-server-list" style="margin-top:10px"></div><button class="integration-btn integration-btn-danger" id="roblox-unverify-all" style="margin-top:10px;display:none">Unverify in all servers</button></div>
            </section>
          </div>
        </section>
        </main>
      </div>`;

    const settingsNav = root.querySelectorAll("[data-settings-section]");
    const settingsSections = root.querySelectorAll("[data-settings-content]");
    function switchUserSettingsSection(section){
        const target=["profile","appearance","integrations","notifications","data"].includes(String(section))?String(section):"profile";
        settingsNav.forEach(btn=>btn.classList.toggle("active",btn.dataset.settingsSection===target));
        settingsSections.forEach(el=>el.classList.toggle("active",el.dataset.settingsContent===target));
        if(target==="data") void paintUserDataSection(root.querySelector("#user-data-docs"));
    }
    settingsNav.forEach(btn=>btn.addEventListener("click",()=>{
        const section=String(btn.dataset.settingsSection||"profile");
        switchUserSettingsSection(section);
        const params=new URLSearchParams();
        params.set("settings",section);
        if(routes.go(`/profile/?${params.toString()}`) !== false) {
            __lastRouteUrl=window.location.href;
        }
    }));
    const profileParams=new URLSearchParams(window.location.search); const requestedSettingsSection=profileParams.get("integration")?"integrations":(profileParams.get("settings")||"profile");
    switchUserSettingsSection(requestedSettingsSection);

    const integrationState = { discord: true, email: false, roblox: false, steam: false };
    function updateIntegrationCount() {
        const el = document.getElementById("integration-count-text");
        if (el) el.textContent = `${Object.values(integrationState).filter(Boolean).length} of 4 connected`;
    }

    const themeSetting = document.getElementById("nx-theme-setting");
    const languageSetting = document.getElementById("nx-language-setting");
    if (themeSetting) { themeSetting.value = getThemePreference(); themeSetting.addEventListener("change", () => applyTheme(themeSetting.value)); }
    if (languageSetting) {
        languageSetting.value = localStorage.getItem(LS.language) || "en";
        const languageSearch=document.getElementById("nx-language-search");
        document.getElementById("nx-report-language-translation")?.addEventListener("click",()=>submitTranslationReport({type:"language",language:languageSetting?.value||localStorage.getItem(LS.language)||"en",page:"User Settings > Language"}));
        fetch(versionedAsset(siteAsset("languages/languages.json")), { cache:"no-store" }).then(r=>r.ok?r.json():null).then(bundle=>{
            const languages=Array.isArray(bundle?.languages)?bundle.languages:[];
            if (!languages.length) return;
            const displayNames = (()=>{try{return new Intl.DisplayNames([localStorage.getItem(LS.language)||"en"],{type:"language"});}catch{return null;}})();
            const languageLabel=l=>{try{return displayNames?.of(l.id)||l.name||l.id;}catch{return l.name||l.id;}};
            const renderLanguageOptions=(items,preferred)=>{languageSetting.innerHTML=items.map(l=>`<option value="${escapeHtml(l.id)}">${escapeHtml(languageLabel(l))}</option>`).join("");if(items.some(l=>l.id===preferred))languageSetting.value=preferred;else if(items.length)languageSetting.value=items[0].id;};
            const selectedLanguage=localStorage.getItem(LS.language) || bundle.default || "en";
            renderLanguageOptions(languages,selectedLanguage);
            if(languageSearch) { const allLanguages=languages.slice(); languageSearch.addEventListener("input",()=>{const q=languageSearch.value.trim().toLocaleLowerCase();const selected=languageSetting.value||selectedLanguage;const filtered=allLanguages.filter(l=>`${languageLabel(l)} ${l.name||""} ${l.id}`.toLocaleLowerCase().includes(q));renderLanguageOptions(filtered,selected);}); }
        }).catch(()=>{});
        languageSetting.addEventListener("change",async()=>{ const selected=languageSetting.value||"en";localStorage.setItem(LS.language,selected);document.documentElement.lang=selected;window.NEXORIA_LANGUAGE=selected;try{await api("/profile/settings",{method:"PUT",body:JSON.stringify({discordUserId:session.user.id,language:selected})});}catch(e){console.warn("Could not sync language preference to the NEXORIA account:",e.message);}window.dispatchEvent(new CustomEvent("nexoria:language-ready",{detail:{language:selected}}));await loadLanguagePreference(); });
    }

    async function loadSettings() {
        const languageReleaseToggle=document.getElementById("language-release-notifications-toggle");
    if(languageReleaseToggle){
      const status=document.getElementById("language-release-notifications-status");
      const paint=(enabled)=>{languageReleaseToggle.setAttribute('aria-checked',String(!!enabled));languageReleaseToggle.querySelector('.nx-switch-label').textContent=enabled?'Enabled':'Disabled';};
      try{const pref=await api('/profile/language-notifications');paint(!!pref.enabled);}catch{paint(false);}
      languageReleaseToggle.addEventListener('click',async()=>{const next=languageReleaseToggle.getAttribute('aria-checked')!=='true';languageReleaseToggle.disabled=true;try{const result=await api('/profile/language-notifications',{method:'PUT',body:JSON.stringify({enabled:next})});paint(!!result.enabled);if(status)status.textContent=result.enabled?'You will receive language release updates by DM.':'Language release DMs are disabled.';}catch(e){if(status)status.textContent=e.message||'Could not update this preference.';}finally{languageReleaseToggle.disabled=false;}});
    }
    const redeemInput=document.getElementById("nx-redeem-code-input"),redeemButton=document.getElementById("nx-redeem-code-submit"),redeemFeedback=document.getElementById("nx-redeem-code-feedback"),redeemHistory=document.getElementById("nx-redeem-history");
    const renderRedeemHistory=async()=>{if(!redeemHistory)return;try{const d=await api("/profile/redeem/history");redeemHistory.innerHTML=d.history?.length?`<h4>Redemption history</h4>${d.history.map(x=>`<div class="settings-section-block"><strong>${escapeHtml(x.codeLabel||"NEXORIA reward")}</strong><div class="hint">${escapeHtml(x.claimedAt?new Date(x.claimedAt).toLocaleString():"")}</div><p style="white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0">${escapeHtml(x.reward?.message||"Reward claimed.")}</p></div>`).join("")}`:`<div class="field-hint">No codes have been redeemed yet.</div>`;}catch(e){redeemHistory.innerHTML=`<div class="field-hint">Could not load redemption history: ${escapeHtml(e.message||"Unknown error")}</div>`;}};
    redeemButton?.addEventListener("click",async()=>{const code=String(redeemInput?.value||"").trim();if(!code){if(redeemFeedback)redeemFeedback.textContent="Enter a code first.";return;}redeemButton.disabled=true;if(redeemFeedback){redeemFeedback.style.color="";redeemFeedback.textContent="Checking code…";}try{const d=await api("/profile/redeem",{method:"POST",body:JSON.stringify({code})});if(redeemFeedback){redeemFeedback.textContent=d.alreadyUsed?`You have already redeemed this code. It gave you: ${d.reward?.message||"Reward claimed."}`:`Code redeemed successfully. Reward: ${d.reward?.message||"Reward claimed."}${d.official?" · Official NEXORIA reward":""}`;redeemFeedback.style.whiteSpace="pre-wrap";}if(redeemInput)redeemInput.value="";await renderRedeemHistory();}catch(e){if(redeemFeedback){redeemFeedback.textContent=e.message||"Could not redeem this code.";redeemFeedback.style.color="var(--red)";}}finally{redeemButton.disabled=false;}});
    redeemInput?.addEventListener("keydown",e=>{if(e.key==="Enter")redeemButton?.click();});
    void renderRedeemHistory();
    const toggle = document.getElementById("public-support-leaderboard-toggle");
        const status = document.getElementById("public-support-leaderboard-status");
        try {
            const d = await api(`/profile/settings?discordUserId=${encodeURIComponent(session.user.id)}`);
            if (d.settings?.language && document.getElementById("nx-language-setting")) { const langEl=document.getElementById("nx-language-setting"); langEl.value=d.settings.language; localStorage.setItem(LS.language,d.settings.language); }
            const notificationDefs = [
                ["all-dms-toggle","allDMs","All direct messages"],["other-dm-toggle","otherDMs","Other NEXORIA DMs"],["developer-api-limit-updates-toggle","developerApiLimitUpdates","Developer API limit updates"],["moderation-warning-dm-toggle","moderationWarningDMs","Moderation warning DMs"],["announcement-dm-toggle","announcementDMs","Official announcement DMs"],["ticket-closing-dm-toggle","ticketClosingDMs","Ticket closing DMs"],["honeypot-dm-toggle","honeypotDMs","Honeypot action DMs"],["verification-dm-toggle","verificationDMs","Verification DMs"],["ticket-staff-reply-dm-toggle","ticketStaffReplyDMs","Ticket staff reply DMs"],["review-report-dm-toggle","reviewReportDMs","Review report updates"],["review-block-dm-toggle","reviewBlockDMs","Review restriction DMs"],["redeem-code-dm-toggle","redeemCodeDMs","Redeemed code confirmations"]
            ];
            notificationDefs.forEach(([id,key,label])=>{const el=document.getElementById(id),st=document.getElementById(id+"-status"),enabled=d.settings?.[key]!==false;if(el){el.dataset.enabled=String(enabled);el.setAttribute("aria-checked",String(enabled));el.classList.toggle("on",enabled);el.querySelector(".nx-switch-label").textContent=enabled?"Enabled":"Disabled";}if(st)st.textContent=enabled?`${label} are enabled.`:`${label} are disabled.`;});
            const focusNotification=new URLSearchParams(location.search).get("notification");
            if(focusNotification){const match=notificationDefs.find(([,key])=>key===focusNotification);const target=match?document.getElementById(match[0]):null;if(target){const card=target.closest(".nex-toggle-row,.settings-row,.config-row")||target.parentElement;card?.scrollIntoView?.({behavior:"smooth",block:"center"});if(card){card.style.outline="2px solid var(--accent,#8b5cf6)";card.style.outlineOffset="5px";setTimeout(()=>{card.style.outline="";card.style.outlineOffset="";},5000);}}}
            const visible = d.settings?.publicSupportLeaderboard === true;
        const autoVerifyToggle = document.getElementById("auto-verify-on-join-toggle");
            const autoVerifyStatus = document.getElementById("auto-verify-on-join-status");
            const autoVerify = d.settings?.autoVerifyOnJoin === true;
            if (autoVerifyToggle) { autoVerifyToggle.dataset.enabled = String(autoVerify); autoVerifyToggle.setAttribute("aria-checked", String(autoVerify)); autoVerifyToggle.classList.toggle("on", autoVerify); autoVerifyToggle.querySelector(".nx-switch-label").textContent = autoVerify ? "Enabled" : "Disabled"; }
            if (autoVerifyStatus) autoVerifyStatus.textContent = autoVerify ? "NEXORIA will try to verify you automatically when you join eligible servers." : "You will use the normal verification flow when joining servers.";
            toggle.dataset.enabled = String(visible);
            toggle.setAttribute("aria-checked", String(visible));
            toggle.classList.toggle("on", visible);
            toggle.querySelector(".nx-switch-label").textContent = visible ? "Visible" : "Hidden";
            status.textContent = visible ? "You are currently visible on the public leaderboard." : "You are currently hidden from the public leaderboard.";
        } catch (e) {
            status.textContent = "Could not load this setting.";
            status.style.color = "var(--red)";
        }
        toggle.addEventListener("click", async () => {
            const desired = toggle.dataset.enabled !== "true";
            toggle.disabled = true;
            try {
                const d = await api("/profile/settings", { method:"PUT", body:JSON.stringify({ discordUserId:session.user.id, publicSupportLeaderboard:desired }) });
                const visible = d.settings?.publicSupportLeaderboard === true;
                toggle.dataset.enabled = String(visible);
                toggle.setAttribute("aria-checked", String(visible));
                toggle.classList.toggle("on", visible);
                toggle.querySelector(".nx-switch-label").textContent = visible ? "Visible" : "Hidden";
                status.textContent = visible ? "You are now visible on the public leaderboard." : "You are now hidden from the public leaderboard.";
                status.style.color = "";
            } catch (e) {
                toggle.dataset.enabled = String(!desired);
                toggle.setAttribute("aria-checked", String(!desired));
                toggle.classList.toggle("on", !desired);
                toggle.querySelector(".nx-switch-label").textContent = !desired ? "Visible" : "Hidden";
                status.textContent = e.message || "Could not save this setting.";
                status.style.color = "var(--red)";
            } finally { toggle.disabled = false; }
        });
        const notificationDefs = [
            ["all-dms-toggle","allDMs","All direct messages"],["other-dm-toggle","otherDMs","Other NEXORIA DMs"],["developer-api-limit-updates-toggle","developerApiLimitUpdates","Developer API limit updates"],["moderation-warning-dm-toggle","moderationWarningDMs","Moderation warning DMs"],["announcement-dm-toggle","announcementDMs","Official announcement DMs"],["ticket-closing-dm-toggle","ticketClosingDMs","Ticket closing DMs"],["honeypot-dm-toggle","honeypotDMs","Honeypot action DMs"],["verification-dm-toggle","verificationDMs","Verification DMs"],["ticket-staff-reply-dm-toggle","ticketStaffReplyDMs","Ticket staff reply DMs"],["review-report-dm-toggle","reviewReportDMs","Review report updates"],["review-block-dm-toggle","reviewBlockDMs","Review restriction DMs"]
        ];
        notificationDefs.forEach(([id,key,label])=>{const el=document.getElementById(id),st=document.getElementById(id+"-status");el?.addEventListener("click",async()=>{const desired=el.dataset.enabled!=="true";el.disabled=true;try{const d=await api("/profile/settings",{method:"PUT",body:JSON.stringify({discordUserId:session.user.id,[key]:desired})});const enabled=d.settings?.[key]!==false;el.dataset.enabled=String(enabled);el.setAttribute("aria-checked",String(enabled));el.classList.toggle("on",enabled);el.querySelector(".nx-switch-label").textContent=enabled?"Enabled":"Disabled";if(st)st.textContent=enabled?`${label} are enabled.`:`${label} are disabled.`;}catch(e){if(st){st.textContent=e.message||"Could not save this setting.";st.style.color="var(--red)";}}finally{el.disabled=false;}});});
        const allNotificationsToggle=document.getElementById("all-notifications-toggle");
        const allNotificationsStatus=document.getElementById("all-notifications-toggle-status");
        const paintNotificationSwitch=(el,enabled)=>{if(!el)return;el.dataset.enabled=String(enabled);el.setAttribute("aria-checked",String(enabled));el.classList.toggle("on",enabled);const label=el.querySelector(".nx-switch-label");if(label)label.textContent=enabled?"Enabled":"Disabled";};
        const eventNotificationDefs=[["event-reminders-toggle","eventReminders"],["event-announcements-toggle","eventAnnouncements"]];
        const setAllNotificationCategories=async(enabled)=>{
          const keys=notificationDefs.filter(([,key])=>key!=="allDMs").map(([,key])=>key);
          const payload={discordUserId:session.user.id,allDMs:enabled};for(const key of keys)payload[key]=enabled;
          await api("/profile/settings",{method:"PUT",body:JSON.stringify(payload)});
          for(const [,key] of eventNotificationDefs)await api("/event-manager/notifications",{method:"PUT",body:JSON.stringify({server:"all",type:key,enabled})});
          for(const [id,key] of notificationDefs)paintNotificationSwitch(document.getElementById(id),enabled);
          for(const [id] of eventNotificationDefs)paintNotificationSwitch(document.getElementById(id),enabled);
          paintNotificationSwitch(allNotificationsToggle,enabled);
        };
        allNotificationsToggle?.addEventListener("click",async()=>{
          const desired=allNotificationsToggle.dataset.enabled!=="true";allNotificationsToggle.disabled=true;
          try{await setAllNotificationCategories(desired);if(allNotificationsStatus)allNotificationsStatus.textContent=desired?"All notification categories are enabled.":"All notification categories are disabled.";}
          catch(error){if(allNotificationsStatus){allNotificationsStatus.textContent=error.message||"Could not update every notification category.";allNotificationsStatus.style.color="var(--red)";}try{await loadSettings();}catch{}}
          finally{allNotificationsToggle.disabled=false;}
        });
        (async()=>{
          const defs=[["event-reminders-toggle","eventReminders"],["event-announcements-toggle","eventAnnouncements"]];
          try{
            const d=await api("/event-manager/notifications");
            for(const [id,key] of defs){const el=document.getElementById(id),enabled=d.preferences?.all?.[key]!==false;if(el){el.dataset.enabled=String(enabled);el.setAttribute("aria-checked",String(enabled));el.classList.toggle("on",enabled);el.querySelector(".nx-switch-label").textContent=enabled?"Enabled":"Disabled";}}
            const allEnabled=notificationDefs.every(([id,key])=>key==="allDMs"?document.getElementById(id)?.dataset.enabled!=="false":document.getElementById(id)?.dataset.enabled!=="false")&&defs.every(([id])=>document.getElementById(id)?.dataset.enabled!=="false");paintNotificationSwitch(allNotificationsToggle,allEnabled);
          }catch(e){console.warn("Could not load event notification preferences:",e.message);}
          for(const [id,key] of defs){const el=document.getElementById(id),st=document.getElementById(id+"-status");el?.addEventListener("click",async()=>{const desired=el.dataset.enabled!=="true";el.disabled=true;try{await api("/event-manager/notifications",{method:"PUT",body:JSON.stringify({server:"all",type:key,enabled:desired})});el.dataset.enabled=String(desired);el.setAttribute("aria-checked",String(desired));el.classList.toggle("on",desired);el.querySelector(".nx-switch-label").textContent=desired?"Enabled":"Disabled";if(st)st.textContent=desired?"Enabled for all servers.":"Disabled for all servers.";}catch(e){if(st){st.textContent=e.message||"Could not save this setting.";st.style.color="var(--red)";}}finally{el.disabled=false;}});}
        })();
        const autoVerifyToggle = document.getElementById("auto-verify-on-join-toggle");
        const autoVerifyStatus = document.getElementById("auto-verify-on-join-status");
        autoVerifyToggle?.addEventListener("click", async () => {
            const desired = autoVerifyToggle.dataset.enabled !== "true";
            autoVerifyToggle.disabled = true;
            try {
                const d = await api("/profile/settings", { method:"PUT", body:JSON.stringify({ discordUserId:session.user.id, autoVerifyOnJoin:desired }) });
                const enabled = d.settings?.autoVerifyOnJoin === true;
                autoVerifyToggle.dataset.enabled = String(enabled);
                autoVerifyToggle.setAttribute("aria-checked", String(enabled));
                autoVerifyToggle.classList.toggle("on", enabled);
                autoVerifyToggle.querySelector(".nx-switch-label").textContent = enabled ? "Enabled" : "Disabled";
                if (autoVerifyStatus) { autoVerifyStatus.textContent = enabled ? "NEXORIA will try to verify you automatically when you join eligible servers." : "You will use the normal verification flow when joining servers."; autoVerifyStatus.style.color = ""; }
            } catch (e) {
                if (autoVerifyStatus) { autoVerifyStatus.textContent = e.message || "Could not save this setting."; autoVerifyStatus.style.color = "var(--red)"; }
            } finally { autoVerifyToggle.disabled = false; }
        });
    }


    function wireIntegrationAccountMenus(scope){
        const root=scope||document;
        root.querySelectorAll("[data-integration-menu]").forEach(btn=>{
            if(btn.dataset.bound === "1") return;
            btn.dataset.bound="1";
            btn.addEventListener("click",e=>{
                e.preventDefault();e.stopPropagation();
                const row=btn.closest(".nx-account-row");
                const menu=row?.querySelector(".nx-account-menu");
                if(!menu)return;
                root.querySelectorAll(".nx-account-menu.open").forEach(m=>{if(m!==menu)m.classList.remove("open");});
                menu.classList.toggle("open");
            });
        });
        root.querySelectorAll(".nx-account-menu").forEach(menu=>{
            if(menu.dataset.bound === "1") return;
            menu.dataset.bound="1";
            menu.addEventListener("click",e=>e.stopPropagation());
        });
    }
    document.addEventListener("click",()=>document.querySelectorAll(".nx-account-menu.open").forEach(m=>m.classList.remove("open")));

    function accountMenuHtml(type,id,primary,canDisconnect=true){
        const safe=escapeHtml(String(id||""));
        const disconnect=canDisconnect ? `<button type="button" class="nx-account-menu-btn danger" data-action-disconnect="${safe}">Disconnect</button>` : "";
        return `${primary?`<button type="button" class="nx-account-menu-btn" data-action-change-main="${safe}">Change main</button>`:`<button type="button" class="nx-account-menu-btn" data-action-set-main="${safe}">Set as main</button>`}${disconnect}`;
    }

    function closeAccountMenu(button){
        button?.closest(".nx-account-menu")?.classList.remove("open");
    }

    function openPrimaryAccountPicker(type, accounts, reload){
        const list=Array.isArray(accounts)?accounts:[];
        if(!list.length) return;
        let selected=String((list.find(a=>a.primary)||list[0]).id || (list.find(a=>a.primary)||list[0]).email || "");
        const label=type === "email" ? "Email" : type === "roblox" ? "Roblox" : "Discord";
        const accountId=a=>String(a.id ?? a.email ?? "");
        const avatar=a=>String(a.avatarUrl||"");
        DCModal.custom(`<div class="dc-modal-header"><h3>Change main ${escapeHtml(label)} account</h3></div><div class="dc-modal-body"><p class="hint">Choose which connected ${escapeHtml(label)} account NEXORIA should use as your main account.</p><div class="nx-primary-picker" id="nx-primary-picker">${list.map(a=>`<button type="button" class="nx-primary-choice ${accountId(a)===selected?"selected":""}" data-account-id="${escapeHtml(accountId(a))}"><span class="nx-primary-choice-avatar">${avatar(a)?`<img src="${escapeHtml(avatar(a))}" alt="" loading="lazy">`:icon(type==="email"?"mail":type==="roblox"?"roblox":"discord",18)}</span><span class="nx-primary-choice-copy"><strong>${escapeHtml(a.email||a.username||a.displayName||accountId(a))}</strong><small>${a.primary?"Current main account":"Connected account"}</small></span><span class="nx-primary-choice-check">${accountId(a)===selected?"✓":""}</span></button>`).join("")}</div><p class="hint" id="nx-primary-cooldown" style="margin-top:10px">Confirm becomes available in 3 seconds.</p></div><div class="dc-modal-footer"><button type="button" class="btn btn-ghost btn-small" id="nx-primary-cancel">Cancel</button><button type="button" class="btn btn-primary btn-small" id="nx-primary-confirm" disabled>Confirm (3)</button></div>`,{onMount:modal=>{
            const picker=modal.querySelector("#nx-primary-picker"), confirm=modal.querySelector("#nx-primary-confirm"), cancel=modal.querySelector("#nx-primary-cancel");
            let seconds=3;
            const timer=setInterval(()=>{seconds--; if(seconds<=0){clearInterval(timer);confirm.disabled=false;confirm.textContent="Confirm";}else confirm.textContent=`Confirm (${seconds})`;},1000);
            picker?.querySelectorAll("[data-account-id]").forEach(choice=>choice.addEventListener("click",()=>{
                selected=String(choice.dataset.accountId||"");
                picker.querySelectorAll(".nx-primary-choice").forEach(x=>x.classList.toggle("selected",x===choice));
                picker.querySelectorAll(".nx-primary-choice-check").forEach(x=>x.textContent=x.closest("[data-account-id]")?.dataset.accountId===selected?"✓":"");
            }));
            cancel?.addEventListener("click",()=>{clearInterval(timer);DCModal.close();});
            confirm?.addEventListener("click",async()=>{
                confirm.disabled=true;confirm.textContent="Saving…";
                try{await api("/profile/primary",{method:"PUT",body:JSON.stringify({type,id:selected})});clearInterval(timer);DCModal.close();await reload();}
                catch(e){confirm.disabled=false;confirm.textContent="Confirm";await DCModal.alert(e.message,{title:`Couldn't change main ${label}`});}
            });
        }});
    }

    function openDisconnectPicker(type, accounts, reload, preselectedId = "") {
        const list=Array.isArray(accounts)?accounts:[];
        if(!list.length) return;
        const label=type === "email" ? "Email" : type === "roblox" ? "Roblox" : "Discord";
        let selected=String(preselectedId || list[0]?.id || list[0]?.email || "");
        const accountId=a=>String(a.id ?? a.email ?? "");
        const avatar=a=>String(a.avatarUrl||"");
        DCModal.custom(`<div class="dc-modal-header"><h3>Disconnect ${escapeHtml(label)} account</h3></div><div class="dc-modal-body"><p class="hint">Choose which connected ${escapeHtml(label)} account you want to disconnect. The account ID is shown so you can select the correct one.</p><div class="nx-primary-picker" id="nx-disconnect-picker">${list.map(a=>{const id=accountId(a);return `<button type="button" class="nx-primary-choice ${id===selected?"selected":""}" data-account-id="${escapeHtml(id)}"><span class="nx-primary-choice-avatar">${avatar(a)?`<img src="${escapeHtml(avatar(a))}" alt="" loading="lazy">`:icon(type==="email"?"mail":type==="roblox"?"roblox":"discord",18)}</span><span class="nx-primary-choice-copy"><strong>${escapeHtml(a.email||a.username||a.displayName||id)}</strong><small>${a.primary?"MAIN · ":""}ID ${escapeHtml(id)}</small></span><span class="nx-primary-choice-check">${id===selected?"✓":""}</span></button>`;}).join("")}</div></div><div class="dc-modal-footer"><button type="button" class="btn btn-ghost btn-small" id="nx-disconnect-picker-cancel">Cancel</button><button type="button" class="btn btn-danger btn-small" id="nx-disconnect-picker-next">Continue</button></div>`,{onMount:modal=>{
            const picker=modal.querySelector("#nx-disconnect-picker");
            picker?.querySelectorAll("[data-account-id]").forEach(choice=>choice.addEventListener("click",()=>{
                selected=String(choice.dataset.accountId||"");
                picker.querySelectorAll(".nx-primary-choice").forEach(x=>x.classList.toggle("selected",x===choice));
                picker.querySelectorAll(".nx-primary-choice-check").forEach(x=>x.textContent=x.closest("[data-account-id]")?.dataset.accountId===selected?"✓":"");
            }));
            modal.querySelector("#nx-disconnect-picker-cancel")?.addEventListener("click",()=>DCModal.close());
            modal.querySelector("#nx-disconnect-picker-next")?.addEventListener("click",()=>{
                const a=list.find(x=>accountId(x)===selected);
                DCModal.close();
                setTimeout(()=>openDisconnectConfirmation(type,selected,a?.email||a?.username||a?.displayName||selected,reload),60);
            });
        }});
    }

    function openDisconnectConfirmation(type,id,label,reload){
        let seconds=3;
        DCModal.custom(`<div class="dc-modal-header"><h3>Disconnect ${escapeHtml(label)}?</h3></div><div class="dc-modal-body"><p>This will remove <strong>${escapeHtml(label)}</strong> from your NEXORIA connected accounts.</p><p class="hint">The confirmation button becomes available after 3 seconds.</p></div><div class="dc-modal-footer"><button type="button" class="btn btn-ghost btn-small" id="nx-disconnect-cancel">Cancel</button><button type="button" class="btn btn-danger btn-small" id="nx-disconnect-confirm" disabled>Confirm (3)</button></div>`,{onMount:modal=>{
            const confirm=modal.querySelector("#nx-disconnect-confirm"),cancel=modal.querySelector("#nx-disconnect-cancel");
            const timer=setInterval(()=>{seconds--;if(seconds<=0){clearInterval(timer);confirm.disabled=false;confirm.textContent="Disconnect";}else confirm.textContent=`Confirm (${seconds})`;},1000);
            cancel?.addEventListener("click",()=>{clearInterval(timer);DCModal.close();});
            confirm?.addEventListener("click",async()=>{
                confirm.disabled=true;confirm.textContent="Disconnecting…";
                try{
                    const url=type==="discord"?`/profile/discord/${encodeURIComponent(id)}`:type==="email"?`/profile/email?email=${encodeURIComponent(id)}`:`/profile/roblox/${encodeURIComponent(id)}`;
                    const body=type==="roblox"?{discordUserId:getSession()?.user?.id}:undefined;
                    await api(url,{method:"DELETE",...(body?{body:JSON.stringify(body)}:{})});
                    clearInterval(timer);DCModal.close();await reload();
                }catch(e){confirm.disabled=false;confirm.textContent="Disconnect";await DCModal.alert(e.message,{title:`Couldn't disconnect ${type}`});}
            });
        }});
    }

    function bindAccountActions(container,type,accounts,reload){
        const list=Array.isArray(accounts)?accounts:[];
        container.querySelectorAll("[data-action-change-main]").forEach(btn=>btn.addEventListener("click",()=>{closeAccountMenu(btn);openPrimaryAccountPicker(type,list,reload);}));
        container.querySelectorAll("[data-action-set-main]").forEach(btn=>btn.addEventListener("click",()=>{closeAccountMenu(btn);openPrimaryAccountPicker(type,list,reload);}));
        container.querySelectorAll("[data-action-disconnect]").forEach(btn=>btn.addEventListener("click",()=>{closeAccountMenu(btn);const id=String(btn.dataset.actionDisconnect||"");openDisconnectPicker(type,list,reload,id);}));
    }

    function accountCard(type,a,menuCanDisconnect=true){
        const id=String(a.id ?? a.email ?? "");
        const image=a.avatarUrl||"";
        const title=a.email||a.username||a.displayName||id;
        const meta=a.email ? `${a.primary?"Main email · ":""}Connected ${formatDirectoryDate(a.connectedAt||a.verifiedAt)}` : `${a.primary?`Main ${type} · `:""}Connected ${formatDirectoryDate(a.connectedAt)}${a.id?` · ID ${escapeHtml(a.id)}`:""}`;
        const iconName=type==="email"?"mail":type==="roblox"?"roblox":"discord";
        return `<div class="integration-account-row nx-account-row" data-account-card="${escapeHtml(id)}"><div class="integration-account-avatar integration-account-avatar-${type}">${image?`<img src="${escapeHtml(image)}" alt="" loading="lazy" data-account-avatar="1" data-email-avatar="${escapeHtml(a.email||"")}" data-avatar-sources="${escapeHtml([`https://www.google.com/s2/photos/profile/${encodeURIComponent(String(a.email||"").trim().toLowerCase())}?sz=96`,`https://unavatar.io/google/${encodeURIComponent(String(a.email||"").trim().toLowerCase())}?size=96`,`https://unavatar.io/${encodeURIComponent(String(a.email||"").trim().toLowerCase())}?size=96`,`https://www.gravatar.com/avatar/${encodeURIComponent(String(a.email||"").trim().toLowerCase())}?s=96&d=identicon`].join("|"))}" onerror="nexoriaEmailAvatarError(this)">`:icon(iconName,18)}</div><div style="min-width:0;flex:1"><strong>${escapeHtml(title)}</strong><span>${meta}</span></div><span class="primary-badge" style="${a.primary?"":"display:none"}">MAIN</span></div>`;
    }

    function integrationStatusMenuHtml(type, accounts, canDisconnect = true) {
        const list = Array.isArray(accounts) ? accounts : [];
        if (!list.length) return "";
        // Keep this menu intentionally generic. The menu is an action launcher;
        // the actual account choice is shown only after the user selects an action.
        // This prevents every connected account from being duplicated in the small
        // status dropdown while still letting the existing pickers choose the exact account.
        const allowDisconnect = canDisconnect && !(type === "discord" && list.length <= 1);
        const disconnect = allowDisconnect ? `<button type="button" class="nx-account-menu-btn danger" data-action-disconnect-picker="1">Disconnect</button>` : `<span class="field-hint" style="display:block;padding:5px 7px">Your primary Discord connection cannot be disconnected here.</span>`;
        return `<div class="nx-status-menu-wrap"><button type="button" class="nx-status-menu-trigger" data-integration-status-menu aria-label="Connected account options">⋯</button><div class="nx-account-menu nx-status-menu"><div class="nx-status-menu-actions nx-status-menu-actions-generic"><button type="button" class="nx-account-menu-btn" data-action-set-main-picker="1">Set as main</button>${disconnect}</div></div></div>`;
    }
    function wireIntegrationStatusMenu(scope, type, accounts, reload) {
        const root = scope || document;
        root.querySelectorAll("[data-integration-status-menu]").forEach(btn => {
            if (btn.dataset.bound === "1") return;
            btn.dataset.bound = "1";
            btn.addEventListener("click", e => {
                e.preventDefault(); e.stopPropagation();
                const menu = btn.parentElement?.querySelector(".nx-status-menu");
                if (!menu) return;
                document.querySelectorAll(".nx-account-menu.open").forEach(m => { if (m !== menu) m.classList.remove("open"); });
                menu.classList.toggle("open");
            });
        });
        root.querySelectorAll(".nx-status-menu").forEach(menu => {
            if (menu.dataset.bound === "1") return;
            menu.dataset.bound = "1";
            menu.addEventListener("click", e => e.stopPropagation());
        });
        const list = Array.isArray(accounts) ? accounts : [];
        root.querySelectorAll("[data-action-set-main-picker]").forEach(btn => {
            if (btn.dataset.bound === "1") return;
            btn.dataset.bound = "1";
            btn.addEventListener("click", () => { closeAccountMenu(btn); openPrimaryAccountPicker(type, list, reload); });
        });
        root.querySelectorAll("[data-action-disconnect-picker]").forEach(btn => {
            if (btn.dataset.bound === "1") return;
            btn.dataset.bound = "1";
            btn.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); closeAccountMenu(btn); openDisconnectPicker(type, list, reload); });
        });
    }

    function renderIntegrationAccountDropdown(container,accounts,type,reload){
        const list=Array.isArray(accounts)?accounts:[];
        if(!list.length){container.innerHTML='<div class="nx-connected-account-empty">No connected account.</div>';return;}

        // Keep the familiar compact layout: the main account is shown immediately,
        // while every additional connected account lives directly underneath it in
        // the same card and can be expanded with one custom dropdown control.
        const ordered=[...list].sort((a,b)=>Number(Boolean(b.primary))-Number(Boolean(a.primary)));
        const main=ordered[0];
        const extras=ordered.slice(1);
        const extraId=`nx-connected-${type}-${Math.random().toString(36).slice(2,9)}`;
        const count=extras.length;
        container.innerHTML=`
          <div class="nx-account-stack nx-account-stack-collapsible">
            <div class="nx-account-main">${accountCard(type,main,true)}</div>
            <button type="button" class="nx-account-expand" data-account-expand aria-expanded="false" aria-controls="${extraId}" ${count?'':'disabled'}>
              <span class="nx-account-expand-icon">⌄</span>
              <span class="nx-account-expand-label">Show connected accounts (${count})</span>
              <span class="nx-account-expand-spacer"></span>
              <span class="nx-account-expand-chevron">⌄</span>
            </button>
            <div class="nx-account-extra-list" id="${extraId}" hidden>
              ${extras.length?extras.map(a=>accountCard(type,a,true)).join(""):''}
            </div>
          </div>`;

        wireIntegrationAccountMenus(container);
        bindAccountActions(container,type,ordered,reload);
        const expand=container.querySelector('[data-account-expand]');
        const extra=container.querySelector('.nx-account-extra-list');
        if(expand && extra && count){
            expand.addEventListener('click',()=>{
                const open=expand.getAttribute('aria-expanded')==='true';
                expand.setAttribute('aria-expanded',String(!open));
                extra.hidden=open;
                expand.classList.toggle('open',!open);
                const label=expand.querySelector('.nx-account-expand-label');
                if(label) label.textContent=`${open?'Show':'Hide'} connected accounts (${count})`;
            });
        }
    }

    async function loadDiscordLinks(){
        const list=document.getElementById("discord-linked-list");if(!list)return;
        try{
            const d=await api("/profile/discord"); const accounts=d.accounts||[]; const primary=accounts.find(a=>a.primary)||accounts[0];
            const footer=document.getElementById("discord-integration-footer"); if(footer)footer.innerHTML=`<span class="integration-check">✓</span> Main Discord: ${escapeHtml(primary?.displayName||primary?.username||primary?.id||"Not selected")} · Connected ${escapeHtml(formatDirectoryDate(primary?.connectedAt||null))}`; const ds=document.getElementById("discord-integration-status"); if(ds){ds.innerHTML=`<span class="integration-status-dot"></span>${accounts.length} connected${integrationStatusMenuHtml("discord",accounts)}`;ds.className="integration-status integration-status-linked";wireIntegrationStatusMenu(ds,"discord",accounts,loadDiscordLinks);}
            renderIntegrationAccountDropdown(list,accounts,"discord",loadDiscordLinks);
            const p0=document.getElementById("primary-discord-item");if(p0)p0.querySelector(".primary-account-value").innerHTML=`${escapeHtml(primary?.displayName||primary?.username||"Not selected")} <span class="primary-badge">MAIN</span>`;
            integrationState.discord=accounts.length>0;updateIntegrationCount();
            document.getElementById("discord-link-btn")?.addEventListener("click",startDiscordLinkOAuth);
        }catch(e){integrationState.discord=false;updateIntegrationCount();list.innerHTML=`<div class="field-hint">Could not load linked Discord accounts.</div>`;}
    }

    async function startDiscordLinkOAuth(){
        try{const {verifier,challenge}=await makeVerifierAndChallenge();const state=`dcl_${crypto.randomUUID()}`;sessionStorage.setItem("nexoria_discord_link_oauth",JSON.stringify({verifier,state,returnPath:`/profile/?settings=integrations&integration=discord`,createdAt:Date.now()}));const params=new URLSearchParams({client_id:CFG.DISCORD_CLIENT_ID,redirect_uri:getRedirectUri(),response_type:"code",scope:"identify",code_challenge:challenge,code_challenge_method:"S256",state,prompt:"select_account"});window.location.href=`https://discord.com/oauth2/authorize?${params.toString()}`;}catch(e){await DCModal.alert(e.message,{title:"Couldn't start Discord account linking"});}
    }

    async function loadEmail() {
        const status=document.getElementById("email-integration-status"), account=document.getElementById("email-integration-account"), actions=document.getElementById("email-integration-actions");
        if(!status||!account||!actions)return;
        try{
            const d=await api("/profile/email"); const emails=Array.isArray(d.emails)?d.emails:[];
            if(emails.length){
                status.innerHTML=`<span class="integration-status-dot"></span>${emails.length} connected${integrationStatusMenuHtml("email",emails)}`;status.className="integration-status integration-status-linked";
                 renderIntegrationAccountDropdown(account,emails,"email",loadEmail);
                 wireIntegrationStatusMenu(status,"email",emails,loadEmail);
                actions.innerHTML=`<div class="email-connect-row"><input id="email-connect-input" type="email" class="search-input" placeholder="Add another email address"><button class="integration-btn integration-btn-primary" id="email-connect-btn"><span>Connect email</span><span class="integration-btn-arrow">→</span></button></div>${d.pending?`<div class="nx-email-verify-box"><strong>Verify ${escapeHtml(d.pending.email)}</strong><span>Enter the 6-digit code sent to this email.</span><div class="nx-email-verify-row"><input id="email-verify-code" class="search-input" inputmode="numeric" maxlength="6" placeholder="6-digit code"><button class="integration-btn integration-btn-primary" id="email-verify-btn">Verify</button></div></div>`:""}`;
            }else{
                status.innerHTML='<span class="integration-status-dot"></span>Not connected';status.className="integration-status integration-status-unlinked";
                account.innerHTML='<div class="integration-account-avatar integration-account-avatar-placeholder">'+icon("mail",18)+'</div><div><strong>No email connected</strong><span>Connect an email to verify it with NEXORIA.</span></div>';
                actions.innerHTML='<div class="email-connect-row"><input id="email-connect-input" type="email" class="search-input" placeholder="you@example.com"><button class="integration-btn integration-btn-primary" id="email-connect-btn"><span>Connect email</span><span class="integration-btn-arrow">→</span></button></div>' + (d.pending ? `<div class="nx-email-verify-box"><strong>Verify ${escapeHtml(d.pending.email)}</strong><span>Enter the 6-digit code sent to this email.</span><div class="nx-email-verify-row"><input id="email-verify-code" class="search-input" inputmode="numeric" maxlength="6" placeholder="6-digit code"><button class="integration-btn integration-btn-primary" id="email-verify-btn">Verify</button></div></div>` : '');
            }
            const primary=emails.find(e=>e.primary)||emails[0];
            const p0=document.getElementById("primary-email-item");if(p0)p0.querySelector(".primary-account-value").innerHTML=`${escapeHtml(primary?.email||"Not selected")} <span class="primary-badge">MAIN</span>`;
            integrationState.email=emails.length>0;updateIntegrationCount();
            document.getElementById("email-connect-btn")?.addEventListener("click",async()=>{const b=document.getElementById("email-connect-btn"),email=document.getElementById("email-connect-input")?.value||"";b.disabled=true;try{await api("/profile/email",{method:"POST",body:JSON.stringify({email})});await loadEmail();}catch(e){await DCModal.alert(e.message,{title:"Couldn't connect email"});}finally{b.disabled=false;}});
            document.getElementById("email-verify-btn")?.addEventListener("click",async()=>{const b=document.getElementById("email-verify-btn"),code=document.getElementById("email-verify-code")?.value.trim()||"";b.disabled=true;try{await api("/profile/email/verify",{method:"POST",body:JSON.stringify({code,verificationGuildId:new URLSearchParams(window.location.search).get("guildId")||""})});await DCModal.alert("Email verified and connected to NEXORIA.",{title:"Email verified"});await loadEmail();}catch(e){await DCModal.alert(e.message,{title:"Couldn't verify email"});}finally{b.disabled=false;}});
            document.getElementById("email-verify-code")?.addEventListener("input",e=>{e.target.value=e.target.value.replace(/\D/g,"").slice(0,6);});
        }catch(e){integrationState.email=false;updateIntegrationCount();status.innerHTML='<span class="integration-status-dot"></span>Unavailable';status.className="integration-status integration-status-unlinked";account.innerHTML='<div class="integration-account-avatar integration-account-avatar-placeholder">'+icon("mail",18)+'</div><div><strong>Email connection unavailable</strong><span>Check your host connection and try again.</span></div>';actions.innerHTML='';}
    }

    async function loadSteam() {
        const status=document.getElementById("steam-integration-status"),account=document.getElementById("steam-integration-account"),actions=document.getElementById("steam-integration-actions");
        if(!status||!account||!actions)return;
        try {
            const d=await api("/profile/steam"),accounts=Array.isArray(d.accounts)?d.accounts:[];
            if(accounts.length){const a=accounts[0];status.innerHTML=`<span class="integration-status-dot"></span>${accounts.length} connected`;status.className="integration-status integration-status-linked";account.innerHTML=`<div class="integration-account-avatar">${a.avatarUrl?`<img src="${escapeHtml(a.avatarUrl)}" alt="">`:icon("gamepad-2",18)}</div><div><strong>${escapeHtml(a.personaName||"Steam account")}</strong><span>SteamID64: ${escapeHtml(a.id)}</span></div>`;actions.innerHTML=`<button class="integration-btn integration-btn-ghost" id="steam-disconnect-btn">Disconnect Steam</button>`;document.getElementById("steam-disconnect-btn")?.addEventListener("click",async()=>{try{await api("/profile/steam",{method:"DELETE",body:JSON.stringify({steamId:a.id})});await loadSteam();}catch(e){await DCModal.alert(e.message,{title:"Couldn't disconnect Steam"});}});}
            else {status.innerHTML='<span class="integration-status-dot"></span>Not connected';status.className="integration-status integration-status-unlinked";account.innerHTML=`<div class="integration-account-avatar integration-account-avatar-placeholder">${icon("gamepad-2",18)}</div><div><strong>No Steam account linked</strong><span>Connect Steam to use Steam verification.</span></div>`;actions.innerHTML='<button class="integration-btn integration-btn-primary" id="steam-connect-btn"><span>Connect Steam</span><span class="integration-btn-arrow">→</span></button>';}
            const primary=document.getElementById("primary-steam-item");if(primary)primary.querySelector(".primary-account-value").textContent=accounts[0]?.personaName||"Not connected";
            integrationState.steam=accounts.length>0;updateIntegrationCount();
            document.getElementById("steam-connect-btn")?.addEventListener("click",async()=>{const b=document.getElementById("steam-connect-btn");b.disabled=true;try{const result=await api("/oauth/steam/start",{method:"POST",body:JSON.stringify({guildId:new URLSearchParams(window.location.search).get("guildId")||""})});if(!result?.url)throw new Error("Steam sign-in URL was not returned by the host.");window.location.href=result.url;}catch(e){b.disabled=false;await DCModal.alert(e.message,{title:"Couldn't start Steam connection"});}});
        } catch(e){integrationState.steam=false;updateIntegrationCount();status.innerHTML='<span class="integration-status-dot"></span>Unavailable';status.className="integration-status integration-status-unlinked";account.innerHTML='<div class="integration-account-avatar integration-account-avatar-placeholder">'+icon("gamepad-2",18)+'</div><div><strong>Steam connection unavailable</strong><span>Check your NEXORIA host connection.</span></div>';actions.innerHTML='';}
    }

    async function loadRoblox() {
        const status=document.getElementById("roblox-integration-status"),account=document.getElementById("roblox-integration-account"),actions=document.getElementById("roblox-integration-actions");
        try{
            const d=await api(`/profile/roblox?discordUserId=${encodeURIComponent(session.user.id)}`),accounts=d.accounts||[];
            if(accounts.length){
                status.innerHTML=`<span class="integration-status-dot"></span>${accounts.length} connected${integrationStatusMenuHtml("roblox",accounts)}`;status.className="integration-status integration-status-linked";
                 renderIntegrationAccountDropdown(account,accounts,"roblox",loadRoblox);
                 wireIntegrationStatusMenu(status,"roblox",accounts,loadRoblox);
                actions.innerHTML=`<button class="integration-btn integration-btn-primary" id="roblox-connect-btn"><span>Connect another Roblox account</span><span class="integration-btn-arrow">→</span></button>`;
            }else{
                status.innerHTML='<span class="integration-status-dot"></span>Not connected';status.className="integration-status integration-status-unlinked";account.innerHTML='<div class="integration-account-avatar integration-account-avatar-placeholder">'+icon("link",18)+'</div><div><strong>No Roblox account linked</strong><span>Connect one to use Roblox-linked features.</span></div>';actions.innerHTML='<button class="integration-btn integration-btn-primary" id="roblox-connect-btn"><span>Connect Roblox</span><span class="integration-btn-arrow">→</span></button>';
            }
            const primary=accounts.find(a=>a.primary)||accounts[0];
            const p0=document.getElementById("primary-roblox-item");if(p0)p0.querySelector(".primary-account-value").innerHTML=`${escapeHtml(primary?.username||primary?.displayName||"Not selected")} <span class="primary-badge">MAIN</span>`;
            integrationState.roblox=accounts.length>0;updateIntegrationCount();
            document.getElementById("roblox-connect-btn")?.addEventListener("click",startRobloxOAuth);
        }catch(e){integrationState.roblox=false;updateIntegrationCount();status.innerHTML='<span class="integration-status-dot"></span>Unavailable';status.className="integration-status integration-status-unlinked";account.innerHTML='<div class="integration-account-avatar integration-account-avatar-placeholder">'+icon("link",18)+'</div><div><strong>Roblox connection unavailable</strong><span>Check your host connection and try again.</span></div>';actions.innerHTML='<button class="integration-btn integration-btn-primary" id="roblox-connect-btn"><span>Try connecting Roblox</span><span class="integration-btn-arrow">→</span></button>';document.getElementById("roblox-connect-btn")?.addEventListener("click",startRobloxOAuth);}
    }
    async function startRobloxOAuth() {
        try {
            let cfg;
            try { cfg=await api("/oauth/roblox/config"); }
            catch (configError) { cfg={clientId:CFG?.ROBLOX_CLIENT_ID||"",redirectUri:CFG?.ROBLOX_REDIRECT_URI||"",authorizationEndpoint:"https://apis.roblox.com/oauth/v1/authorize",scopes:Array.isArray(CFG?.ROBLOX_OAUTH_SCOPES)&&CFG.ROBLOX_OAUTH_SCOPES.length?CFG.ROBLOX_OAUTH_SCOPES:["openid","profile","game-pass:read","group-forum:read","group:read","user.inventory-item:read"]}; if(!cfg.clientId) throw configError; }
            const authorizationEndpoint=String(cfg?.authorizationEndpoint||"https://apis.roblox.com/oauth/v1/authorize").trim();
            const redirectUri=String(cfg?.redirectUri||CFG?.ROBLOX_REDIRECT_URI||`${window.location.origin}${getSiteBasePath()}`).trim();
            const clientId=String(cfg?.clientId||"").trim();
            const scopes=Array.isArray(cfg?.scopes)&&cfg.scopes.length?cfg.scopes.map(String):["openid","profile","game-pass:read","group-forum:read","group:read","user.inventory-item:read"];
            if(!clientId) throw new Error("Roblox OAuth is not configured on the NEXORIA host.");
            const authUrl=new URL(authorizationEndpoint), redirectUrl=new URL(redirectUri,window.location.origin);
            if(!["https:","http:"].includes(authUrl.protocol)||!["https:","http:"].includes(redirectUrl.protocol)) throw new Error("The Roblox OAuth configuration is invalid.");
            const bytes=crypto.getRandomValues(new Uint8Array(64));
            const verifier=base64url(bytes); const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier)); const challenge=base64url(digest);
            const state=`rbx_${crypto.randomUUID()}`;
            sessionStorage.setItem("nexoria_roblox_oauth",JSON.stringify({verifier,state,discordUserId:session.user.id,redirectUri:redirectUrl.toString(),scopes,createdAt:Date.now()}));
            sessionStorage.setItem("nexoria_roblox_return_path", "/profile/?settings=integrations");
            const u=new URL(authUrl.toString()); u.searchParams.set("client_id",clientId); u.searchParams.set("redirect_uri",redirectUrl.toString()); u.searchParams.set("scope",scopes.join(" ")); u.searchParams.set("response_type","code"); u.searchParams.set("code_challenge",challenge); u.searchParams.set("code_challenge_method","S256"); u.searchParams.set("state",state);
            // Roblox's hosted authorization page decides which account-confirmation
            // step is required. Keep the URL in the documented Roblox PKCE/code-flow shape.
            window.location.href=u.toString();
        } catch(e) { await DCModal.alert(e.message,{title:"Couldn't start Roblox connection"}); }
    }
    await Promise.all([loadSettings(), loadDiscordLinks(), loadEmail(), loadRoblox(), loadSteam(), loadVerificationServers()]);
    const verificationNoticeRaw=sessionStorage.getItem("nexoria_verification_return_notice");
    if(verificationNoticeRaw){
        sessionStorage.removeItem("nexoria_verification_return_notice");
        try {
            const notice=JSON.parse(verificationNoticeRaw);
            await DCModal.alert(`Roblox account **${notice.account||"Roblox account"}** is connected to your NEXORIA account.\n\nReturn to Discord and click **Complete Verification** in the verification message to finish verification for this server.`,{title:"Roblox connected — return to Discord"});
        } catch {}
    }
    const integration=new URLSearchParams(window.location.search).get("integration");
    if(integration==="roblox"){setTimeout(()=>document.getElementById("roblox-integration-card")?.scrollIntoView({behavior:"smooth",block:"center"}),150);}
    if(integration==="discord"){setTimeout(()=>document.querySelector(".integration-card-discord")?.scrollIntoView({behavior:"smooth",block:"center"}),150);}
    if(new URLSearchParams(window.location.search).get("googleLinked")==="1"){setTimeout(()=>document.getElementById("email-integration-card")?.scrollIntoView({behavior:"smooth",block:"center"}),150);await DCModal.alert("Your verified Google email has been linked.",{title:"Email connected"});}
    if(new URLSearchParams(window.location.search).get("steamLinked")==="1"){setTimeout(()=>document.getElementById("steam-integration-card")?.scrollIntoView({behavior:"smooth",block:"center"}),150);await DCModal.alert("Your Steam account has been securely linked.",{title:"Steam connected"});}
}

let activeAdminSession = null;
async function renderAdminPanel(root) {
    root.innerHTML = `<h1 class="picker-heading">Admin Panel</h1><p class="picker-sub">Loading…</p>`;
    if (!botInfoCache) {
        root.innerHTML = `<h1 class="picker-heading">Admin Panel</h1><div class="empty-state"><i class="ti ti-plug-connected-x glyph"></i>Bot Servers down — the admin panel needs a live connection.</div>`;
        return;
    }
    const token = getAdminToken();
    if (!token) {
        activeAdminSession = null;
        paintAdminLogin(root);
        return;
    }
    try {
        const session = await adminApi("/admin/session");
        activeAdminSession = session;
        await paintAdminDashboard(root, session);
    }
    catch (e) {
        activeAdminSession = null;
        setAdminToken(null);
        paintAdminLogin(root);
    }
}
function paintAdminLogin(root) {
    const who = getSession()?.user;
    const whoName = escapeHtml(who?.global_name || who?.username || "your Discord account");
    root.innerHTML = `
    <div class="admin-login-shell">
      <form class="admin-login-card" id="admin-login-form" autocomplete="on" novalidate>
        <div class="admin-login-emblem">${icon("shield-lock",26)}</div>
        <span class="admin-login-kicker">RESTRICTED AREA</span>
        <h1 class="admin-login-title">Admin sign-in</h1>
        <p class="admin-login-sub">Administrator accounts are bound to your signed-in Discord account. The NEXORIA bot owner signs in through Discord without a separate administrator password.</p>
        <div class="admin-login-account"><span class="admin-login-dot"></span><span>Signed in with Discord as <b>${whoName}</b></span></div>
        <label class="admin-login-field"><span>Username</span>
          <div class="admin-login-input">${icon("user",16)}<input type="text" id="admin-username" autocomplete="username" placeholder="Admin username" spellcheck="false" autofocus></div>
        </label>
        <label class="admin-login-field"><span>Password</span>
          <div class="admin-login-input">${icon("lock",16)}<input type="password" id="admin-password" autocomplete="current-password" placeholder="Admin password"><button type="button" class="admin-login-eye" id="admin-password-toggle" aria-label="Show password" tabindex="-1">${icon("eye",16)}</button></div>
        </label>
        <div class="admin-login-error" id="admin-login-error" role="alert" style="display:none"></div>
        <button type="submit" class="btn btn-primary admin-login-submit" id="admin-login-btn">${icon("login",16)} <span>Sign in</span></button>
        <div class="admin-login-foot">${icon("info-circle",14)} Sign-in attempts are rate limited and recorded in the audit log.</div>
      </form>
    </div>`;
    const form = document.getElementById("admin-login-form");
    const pw = document.getElementById("admin-password");
    document.getElementById("admin-password-toggle")?.addEventListener("click", e => {
        const show = pw.type === "password";
        pw.type = show ? "text" : "password";
        e.currentTarget.setAttribute("aria-label", show ? "Hide password" : "Show password");
        e.currentTarget.classList.toggle("on", show);
    });
    form?.addEventListener("submit", async ev => {
        ev.preventDefault();
        const username = document.getElementById("admin-username").value.trim();
        const password = pw.value;
        const errEl = document.getElementById("admin-login-error");
        const btn = document.getElementById("admin-login-btn");
        errEl.style.display = "none";
        const session = getSession();
        if (!session?.user?.id) { errEl.textContent = "Sign in with Discord before opening administrator access."; errEl.style.display = "flex"; return; }
        btn.disabled = true; btn.classList.add("loading"); btn.querySelector("span").textContent = "Signing in…";
        try {
            const loginResult = await adminApi("/admin/login", { method: "POST", body: JSON.stringify({ username, password }) });
            setAdminToken(loginResult.token);
            renderAdminPanel(document.getElementById("picker-panel-root"));
        }
        catch (e) {
            errEl.textContent = e.message || "Sign-in failed.";
            errEl.style.display = "flex";
            btn.disabled = false; btn.classList.remove("loading"); btn.querySelector("span").textContent = "Sign in";
            form.classList.remove("shake"); void form.offsetWidth; form.classList.add("shake");
            pw.select();
        }
    });
}
function getAdminFolderState() {
    try { return sessionStorage.getItem("nexoria_admin_open_folder") || ""; } catch { return ""; }
}
function setAdminFolderState(id) {
    try {
        if (id) sessionStorage.setItem("nexoria_admin_open_folder", id);
        else sessionStorage.removeItem("nexoria_admin_open_folder");
    } catch {}
}

async function paintAdminDashboard(root, session) {
    root.innerHTML = `
    <div class="admin-console-head">
      <div>
        
        <h1 class="picker-heading">Admin Panel</h1>
        <p class="picker-sub">Everything is grouped into sections so server management, tickets, the Discord directory, and security are easier to find.</p>
      </div>
      <button class="btn btn-ghost btn-small" id="admin-logout-btn">${icon("logout")} Log out</button>
    </div>

    <div class="admin-folder-grid">
      <details class="admin-folder" data-admin-folder="language-analytics">
        <summary><span class="admin-folder-icon">${icon("languages",16)}</span><span><b>Language analytics</b><small>Unique website visitors grouped by their selected language.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body"><div class="config-section admin-inner-card"><div class="dash-header"><div><h3 style="margin:0">Unique language visitors</h3><div class="hint">One browser is counted once per language, not once per page visit.</div></div><button class="btn btn-ghost btn-small" id="admin-language-analytics-refresh">${icon("refresh")} Refresh</button></div><div class="ticket-toolbar" style="margin:12px 0"><input id="admin-language-search" class="search-input" placeholder="Filter languages…"><select id="admin-language-status-filter" class="search-input"><option value="unimplemented" selected>Unimplemented languages</option><option value="all">Manage all languages</option><option value="implemented">Implemented languages</option></select></div><div id="admin-language-analytics-list">${loadingBlock()}</div></div></div>
      </details>
      <details class="admin-folder" data-admin-folder="website-analytics">
        <summary><span class="admin-folder-icon">${icon("chart-no-axes-combined",16)}</span><span><b>Most visited website areas</b><small>Page views, active time spent, and identified signed-in visitors. Includes ticket pages and modules.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body"><div class="config-section admin-inner-card"><div class="dash-header"><div><h3 style="margin:0">Website usage analytics</h3><div class="hint">All-time history is retained. Choose a period to compare the most visited areas. Signed-in Discord users are identified; anonymous browsers are counted by a random browser ID. Raw IP addresses are not stored; only private, one-way network fingerprints are counted. Time is counted only while the page is visible.</div></div><button class="btn btn-ghost btn-small" id="admin-website-analytics-refresh">${icon("refresh")} Refresh</button></div><div class="ticket-toolbar" style="margin:12px 0"><label class="field-label" for="admin-website-analytics-period">Time period</label><select id="admin-website-analytics-period" class="search-input"><option value="all">All time</option><option value="year">This year</option><option value="month">This month</option><option value="week">This week</option><option value="day">Today</option></select></div><div id="admin-website-analytics-list">${loadingBlock()}</div></div></div>
      </details>
      <details class="admin-folder" data-admin-folder="overview">
        <summary><span class="admin-folder-icon">${icon("layout-grid",16)}</span><span><b>Overview &amp; system</b><small>Status, refresh behaviour, and high-level dashboard controls.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body">
          <div class="config-section admin-inner-card admin-refresh-card">
            <div class="dash-header" style="margin-bottom:4px"><div><h3 style="margin:0">Dashboard refresh</h3><div class="hint">One central refresh policy for status, leaderboards, server lists, and dashboard data. Saved here, used by every browser.</div></div><button class="btn btn-primary btn-small" id="admin-save-refresh">${icon("check")} Save</button></div>
            <div class="admin-refresh-grid">
              <label class="admin-refresh-control"><span>${icon("activity",14)} Status / latency</span><small>Host status, uptime and latency.</small><input id="admin-refresh-status" type="number" min="0.1" step="0.1" class="search-input"></label>
              <label class="admin-refresh-control"><span>${icon("trophy",14)} Leaderboards</span><small>Public leaderboard data.</small><input id="admin-refresh-leaderboard" type="number" min="1" step="1" class="search-input"></label>
              <label class="admin-refresh-control"><span>${icon("servers",14)} Server lists</span><small>Discord server picker/list refresh.</small><input id="admin-refresh-servers" type="number" min="1" step="1" class="search-input"></label>
              <label class="admin-refresh-control"><span>${icon("dashboard",14)} Dashboard data</span><small>Live dashboard/module data refresh.</small><input id="admin-refresh-dashboard" type="number" min="1" step="1" class="search-input"></label>
            </div>
            <div class="admin-refresh-footer"><span id="admin-refresh-feedback" class="field-hint"></span><span class="admin-refresh-note">Lower values update more often and can increase requests to your local host.</span></div>
          </div>
        </div>
      </details>

      <details class="admin-folder">
        <summary><span class="admin-folder-icon">${icon("megaphone",16)}</span><span><b>NEXORIA announcements</b><small>Publish an official NEXORIA announcement to the configured announcement destination.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body">
          <div class="config-section admin-inner-card">
            <h3>Publish announcement</h3>
            <div class="hint">The official NEXORIA status is added automatically to every Discord message. Messages longer than Discord's limit are split into up to two messages. The same announcement is published to the website announcement popup and emailed to everyone with a verified email connected to NEXORIA.</div>
            <textarea id="admin-announcement-text" class="search-input" rows="7" maxlength="7800" placeholder="Write your NEXORIA announcement…" style="width:100%;resize:vertical;margin-top:12px"></textarea>
            <div style="margin-top:12px"><label class="field-label" for="admin-announcement-files">Attachments</label><div class="nexoria-file-picker" style="display:flex;align-items:center;gap:10px;margin-top:7px"><input id="admin-announcement-files" type="file" multiple hidden><button type="button" class="btn btn-primary btn-small" id="admin-announcement-files-button">${icon("paperclip",14)} Choose files</button><span id="admin-announcement-files-name" class="field-hint">No files selected</span></div><div id="admin-announcement-files-list" style="display:flex;flex-direction:column;gap:6px;margin-top:8px"></div><div class="field-hint" id="admin-announcement-files-info" style="margin-top:7px">Up to 10 files. Files will be compressed into one ZIP before NEXORIA checks the size. There is no uncompressed-size limit. The final compressed ZIP must be at or below 19.99 MB for safety; anything above 20 MB is blocked.</div></div>
            <div class="field-row-inline" style="margin-top:10px;align-items:center"><button class="btn btn-primary btn-small" id="admin-announcement-send">${icon("send",14)} Publish official announcement</button><span id="admin-announcement-feedback" class="field-hint"></span></div>
          </div>
        </div>
      </details>

      ${(session.isOwner || (session.permissions||[]).some(p=>["*","codes.view","codes.create","codes.delete","codes.manage"].includes(p))) ? `
      <details class="admin-folder" data-admin-folder="redeem-codes">
        <summary><span class="admin-folder-icon">${icon("ticket",16)}</span><span><b>Redeem codes</b><small>Create official codes with custom printed-message rewards, expiry dates and claim limits.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body"><div class="config-section admin-inner-card"><h3>Create redeem code</h3><div class="field-row-inline" style="gap:8px;flex-wrap:wrap"><input id="admin-redeem-code" class="search-input" maxlength="64" placeholder="CODE-EXAMPLE" style="flex:1;min-width:180px"><input id="admin-redeem-label" class="search-input" maxlength="100" placeholder="Reward label (optional)" style="flex:1;min-width:180px"></div><label class="field-label" for="admin-redeem-message" style="display:block;margin-top:12px">Printed message reward</label><textarea id="admin-redeem-message" class="search-input" rows="5" maxlength="1800" placeholder="Type exactly what the user should receive as their printed reward message…" style="width:100%;resize:vertical;margin-top:6px"></textarea><div class="field-row-inline" style="gap:8px;flex-wrap:wrap;margin-top:10px"><label style="flex:1;min-width:170px">Expiry (optional)<input id="admin-redeem-expiry" type="datetime-local" class="search-input" style="width:100%;margin-top:5px"></label><label style="flex:1;min-width:170px">Maximum claims (optional)<input id="admin-redeem-max-claims" type="number" min="1" step="1" class="search-input" placeholder="Unlimited" style="width:100%;margin-top:5px"></label></div><div class="field-row-inline" style="gap:10px;margin-top:12px"><button type="button" class="btn btn-primary btn-small" id="admin-redeem-create">Create code</button><span class="field-hint" id="admin-redeem-feedback" aria-live="polite"></span></div><div id="admin-redeem-created-code" style="margin-top:8px"></div></div><div class="config-section admin-inner-card"><div class="dash-header"><div><h3 style="margin:0">Existing codes</h3><div class="hint">Code values are stored as hashes; only the creation response shows the full code. Existing codes are shown masked.</div></div><button type="button" class="btn btn-ghost btn-small" id="admin-redeem-refresh">Refresh</button></div><div id="admin-redeem-list">Loading…</div></div></div>
      </details>` : ""}

      <details class="admin-folder" data-admin-folder="servers">
        <summary><span class="admin-folder-icon">${icon("servers",16)}</span><span><b>Server management</b><small>Control which Discord servers can use NEXORIA.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body">
          <div class="config-section admin-inner-card">
            <h3>Server access</h3>
            <div class="hint">Choose whether every server the bot is in may use it, or only servers you explicitly allow.</div>
            <div class="config-row" style="margin-bottom:4px">
              <span class="config-row-label">Restrict to an allow-list</span>
              <button class="toggle" id="admin-allowmode-toggle" aria-label="Toggle allow-list mode"></button>
            </div>
            <div id="admin-guilds-section"></div>
          </div>
        </div>
      </details>

      <details class="admin-folder" data-admin-folder="tickets">
        <summary><span class="admin-folder-icon">${icon("clipboard-list",16)}</span><span><b>Ticket Tool</b><small>Search and manage tickets across all connected servers.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body">
          <div class="config-section admin-inner-card" data-ticket-permission="tickets.view">
            <div class="dash-header" style="margin-bottom:4px"><div><h3 style="margin:0">Ticket search</h3><div class="hint">Find tickets by number, subject, or the people involved.</div></div><button class="btn btn-ghost btn-small" id="admin-ticket-refresh-btn">${icon("refresh")} Refresh Tickets</button></div>
            <input type="text" class="search-input" id="admin-ticket-search" placeholder="Search by ticket number, subject, or user…" style="width:100%;margin-top:10px;margin-bottom:10px">
            <div id="admin-ticket-search-results"></div>
          </div>
          <div class="config-section admin-inner-card" data-ticket-permission="tickets.reviews.view" style="margin-top:14px">
            <div class="dash-header" style="margin-bottom:8px"><div><h3 style="margin:0">Reported reviews</h3><div class="hint">Review reports across servers, including reporter identity, reason, review author and linked ticket.</div></div><button class="btn btn-ghost btn-small" id="admin-review-reports-refresh">Refresh reports</button></div>
            <div id="admin-review-reports-results"><div class="empty-state">Loading reports…</div></div>
          </div>
          <div class="config-section admin-inner-card" data-ticket-permission="tickets.transcripts.view">
            <div class="dash-header" style="margin-bottom:8px"><div><h3 style="margin:0">Transcript downloads</h3><div class="hint">Who downloaded a ticket transcript, when, and whether its single-use image/file tokens were used. Tokens expire 3 days after download; invalidate them here at any time.</div></div></div>
            <div id="admin-transcript-downloads"></div>
          </div>
          <div class="config-section admin-inner-card" data-ticket-permission="tickets.reports.view">
            <div class="dash-header" style="margin-bottom:8px"><div><h3 style="margin:0">Ticket reports</h3><div class="hint">Every ticket report with its global case ID. Set the status to Unresolved, Ongoing, Resolved or Denied; the reporter gets a DM unless they turned review/report DMs off.</div></div></div>
            <div id="admin-ticket-reports"></div>
          </div>
        </div>
      </details>

      <details class="admin-folder" data-admin-folder="moderation-cases">
        <summary><span class="admin-folder-icon">${icon("gavel",16)}</span><span><b>Moderation Cases</b><small>Search every NEXORIA moderation case by username, user ID, server case ID or global case ID.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body">
          <div class="config-section admin-inner-card">
            <div class="dash-header" style="margin-bottom:4px"><div><h3 style="margin:0">Global moderation case search</h3><div class="hint">Global case IDs remain searchable from NEXORIA's admin panel even when the original Discord channel or message is gone.</div></div><button class="btn btn-ghost btn-small" id="admin-moderation-case-refresh">${icon("refresh")} Refresh</button></div>
            <div class="field-row-inline" style="margin-top:10px;gap:8px"><input type="text" class="search-input" id="admin-moderation-case-search" placeholder="Username, Discord user ID, CASE-000001 or NEX-…" style="flex:1"><button class="btn btn-primary btn-small" id="admin-moderation-case-search-btn">${icon("search")} Search</button></div>
            <div id="admin-moderation-case-results" style="margin-top:12px">${loadingBlock()}</div>
            <div id="admin-moderation-case-detail" style="display:none;margin-top:14px"></div>
          </div>
        </div>
      </details>

      <details class="admin-folder" data-admin-folder="directory">
        <summary><span class="admin-folder-icon">${icon("servers",16)}</span><span><b>Discord directory</b><small>Browse every server NEXORIA is in and every Discord user authenticated with NEXORIA.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body">
          <div class="config-section admin-inner-card">
            <div class="admin-directory-tabs" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
              <button type="button" class="btn btn-primary btn-small" id="admin-directory-servers-tab">${icon("servers")} Servers</button>
              <button type="button" class="btn btn-ghost btn-small" id="admin-directory-users-tab">${icon("user")} Discord <span id="admin-directory-discord-count" style="opacity:.75">(0)</span></button>
              <button type="button" class="btn btn-ghost btn-small" id="admin-directory-roblox-tab">${icon("roblox")} Roblox <span id="admin-directory-roblox-count" style="opacity:.75">(0)</span></button>
              <button type="button" class="btn btn-ghost btn-small" id="admin-directory-email-tab">${icon("mail")} Email <span id="admin-directory-email-count" style="opacity:.75">(0)</span></button>
            </div>
            <div id="admin-directory-heading"><h3 style="margin:0">All servers</h3><div class="hint">Every Discord server the NEXORIA bot is currently connected to.</div></div>
            <input type="text" class="search-input" id="admin-directory-search" placeholder="Search servers…" style="width:100%;margin:12px 0">
            <div id="admin-directory-list">${loadingBlock()}</div>
            <div id="admin-directory-detail" style="display:none"></div>
          </div>
        </div>
      </details>

      <details class="admin-folder" data-admin-folder="security">
        <summary><span class="admin-folder-icon">${icon("shield",16)}</span><span><b>Security &amp; restrictions</b><small>Blocked users, server restrictions, and administrator access.</small></span><span class="admin-folder-chevron">${icon("chevron-down",14)}</span></summary>
        <div class="admin-folder-body">
          <div class="config-section admin-inner-card">
            <h3>User restrictions</h3>
            <div class="hint">Block a user, or block all servers owned by that user. Choose the scope from the dropdown.</div>
            <div class="field-row-inline" style="margin-bottom:10px;gap:8px;flex-wrap:wrap"><input type="text" id="admin-restrict-userid" placeholder="Discord user id" inputmode="numeric" style="flex:1;min-width:180px"><select id="admin-restrict-scope" class="dc-select"><option value="user">Block user</option><option value="owner">Block all servers they own</option></select><input type="text" id="admin-restrict-reason" placeholder="Reason (optional)" style="flex:1;min-width:180px"><button class="btn btn-primary btn-small" id="admin-restrict-add">${icon("shield")} Block</button></div>
            <div id="admin-restrictions-list">${loadingBlock()}</div>
          </div>
          <div class="config-section admin-inner-card" data-ticket-permission="tickets.blocks.view">
            <div class="dash-header" style="margin-bottom:6px"><div><h3 style="margin:0">Blocked users</h3><div class="hint">People who cannot leave ticket reviews or report reviews, per server or on every server. Unblocking a reviewer sends them a DM unless they turned review restriction DMs off.</div></div><button class="btn btn-ghost btn-small" id="admin-blocked-refresh">${icon("refresh")} Refresh</button></div>
            <div class="field-row-inline" style="gap:8px;flex-wrap:wrap;margin-bottom:10px"><input id="admin-blocked-search" class="search-input" style="flex:1;min-width:200px" placeholder="Search user ID, name or server…"><select id="admin-blocked-filter" class="search-input" style="max-width:220px"><option value="all">All blocks</option><option value="reviewer">Blocked from reviewing</option><option value="reporter">Blocked from reporting</option><option value="global">Global blocks</option><option value="server">Server blocks</option></select></div>
            <div id="admin-blocked-list">${loadingBlock()}</div>
          </div>
          ${(session.isOwner || (session.permissions||[]).some(p=>["*","accounts.view","accounts.create","accounts.edit","accounts.delete","accounts.promote","ranks.manage","roles.sync.view","roles.sync.server","roles.sync.enable","roles.sync.manage","roles.sync.run"].includes(p))) ? `
          <div class="config-section admin-inner-card admin-owner-card">
            <h3>Administrator accounts &amp; ranks</h3>
            <div class="hint">Each account is bound to one Discord user ID. Passwords are stored as salted scrypt hashes and are never displayed again.</div>
            ${(session.isOwner || (session.permissions||[]).some(p=>["*","accounts.create"].includes(p))) ? `<div class="field-row-inline" style="margin:10px 0;gap:8px;flex-wrap:wrap">
              <input type="text" id="admin-add-userid" placeholder="Discord user ID" inputmode="numeric" style="flex:1;min-width:150px">
              <input type="text" id="admin-add-username" placeholder="Account username" style="flex:1;min-width:140px">
              <input type="password" id="admin-add-password" placeholder="Temporary password (12+ chars)" style="flex:1;min-width:190px">
              <span class="field-hint">New accounts always start at Lowest.</span>
              <button class="btn btn-primary btn-small" id="admin-add-btn">${icon("user-plus")} Create account</button>
            </div>
            <div class="field-hint" id="admin-add-error" style="display:none;color:var(--red);margin-bottom:8px"></div>` : ""}
            <div id="admin-admins-list" style="${adminSessionCan(session,"accounts.view")?"":"display:none"}">${loadingBlock()}</div>
            <div class="config-section" style="margin-top:14px">
              <h3>Rank hierarchy</h3><div class="hint">New accounts start at the lowest rank. Only rank permissions grant access to protected administrator features.</div>
              <div class="field-row-inline" style="gap:8px;flex-wrap:wrap;margin:10px 0"><input id="admin-rank-name" placeholder="New rank name" style="flex:1;min-width:180px"><button class="btn btn-secondary btn-small" id="admin-rank-create">${icon("plus")} Create rank</button></div>
              <div id="admin-ranks-list"></div>
            </div>
            ${(session.isOwner || (session.permissions||[]).some(p=>["*","roles.sync.view","roles.sync.server","roles.sync.enable","roles.sync.manage","roles.sync.run","roles.manage"].includes(p))) ? `
            <div class="config-section" id="admin-role-sync-section" style="margin-top:14px">
              <h3>Official Discord server role sync</h3>
              <div class="hint">Link each administrator rank to a role in your official Discord server. Promotions add the new role and remove the previous managed rank role. Demotions, disabled accounts, and deleted accounts remove roles they no longer qualify for.</div>
              <div class="field-row-inline" style="gap:8px;flex-wrap:wrap;margin:10px 0">
                <input id="admin-role-sync-guild" inputmode="numeric" placeholder="Official Discord server ID" style="flex:1;min-width:220px">
                <button class="btn btn-secondary btn-small" id="admin-role-sync-load">${icon("refresh")} Load server roles</button>
                <label style="display:flex;align-items:center;gap:7px"><input type="checkbox" id="admin-role-sync-enabled"> Enable automatic sync</label>
              </div>
              <div id="admin-role-sync-ranks"></div>
              <div class="field-row-inline" style="gap:8px;flex-wrap:wrap;margin-top:10px">
                <button class="btn btn-primary btn-small" id="admin-role-sync-save">${icon("save")} Save role mapping</button>
                <button class="btn btn-ghost btn-small" id="admin-role-sync-run">${icon("refresh-cw")} Sync all server members</button>
              </div>
              <div class="field-hint" id="admin-role-sync-status" style="margin-top:8px"></div>
            </div>` : ""}
          </div>` : ""}
        </div>
      </details>
    </div>`;

    const folderPermissions={"redeem-codes":"codes.view","servers":"guilds.view","language-analytics":"analytics.languages","website-analytics":"analytics.website","directory":"directory.view","moderation-cases":"moderation.view",};
    root.querySelectorAll("details.admin-folder").forEach(detail=>{const permission=folderPermissions[detail.dataset.adminFolder];if(permission&&!adminSessionCan(session,permission))detail.style.display="none";});
    const ticketFolder=root.querySelector('details[data-admin-folder="tickets"]');
    if(ticketFolder&&!["tickets.view","tickets.reviews.view","tickets.transcripts.view","tickets.reports.view"].some(p=>adminSessionCan(session,p)))ticketFolder.style.display="none";
    root.querySelectorAll("[data-ticket-permission]").forEach(section=>{if(!adminSessionCan(session,section.dataset.ticketPermission))section.style.display="none";});
    const savedAdminFolder = getAdminFolderState();
    root.querySelectorAll("details.admin-folder").forEach(detail => {
        detail.open = Boolean(savedAdminFolder && detail.dataset.adminFolder === savedAdminFolder);
        detail.addEventListener("toggle", () => {
            if (detail.open) {
                setAdminFolderState(detail.dataset.adminFolder || "");
                root.querySelectorAll("details.admin-folder").forEach(other => { if (other !== detail) other.open = false; });
            } else if (getAdminFolderState() === detail.dataset.adminFolder) {
                setAdminFolderState("");
            }
        });
    });

    const paintLanguageAnalytics = async () => {
        const target = root.querySelector("#admin-language-analytics-list"); if (!target) return;
        target.innerHTML = loadingBlock();
        try {
            const data = await adminApi("/admin/languages");
            const names = {en:"English",da:"Danish",es:"Spanish",fr:"French",de:"German",pt:"Portuguese",ru:"Russian",pl:"Polish",tr:"Turkish",it:"Italian",ja:"Japanese",ko:"Korean",nl:"Dutch",zh:"Chinese"};
            let displayNames=null;try{displayNames=new Intl.DisplayNames([window.NEXORIA_LANGUAGE||"en"],{type:"language"});}catch{}
            const languageName=id=>{try{return displayNames?.of(id)||names[id]||id.toUpperCase();}catch{return names[id]||id.toUpperCase();}};
            const render=()=>{
              const q=String(root.querySelector('#admin-language-search')?.value||'').trim().toLowerCase();
              const filter=String(root.querySelector('#admin-language-status-filter')?.value||'all');
              const rows=(Array.isArray(data.languages)?data.languages:[]).filter(x=>(filter==='all'||x.status===filter)&&(`${languageName(x.id)} ${names[x.id]||x.id} ${x.id}`.toLowerCase().includes(q))).sort((a,b)=>Number(b.visitorCount||0)-Number(a.visitorCount||0)||a.id.localeCompare(b.id));
              target.innerHTML=rows.map(x=>`<div class="config-row nx-language-admin-row" style="gap:12px;align-items:center"><span class="config-row-label" style="flex:1;min-width:120px">${escapeHtml(languageName(x.id))} (${Number(x.visitorCount||0).toLocaleString()})</span><span class="badge ${x.status==='implemented'?'badge-success':'badge-neutral'}">${x.status==='implemented'?'Implemented':'Not implemented'}</span><label class="nx-language-implemented-check"><input type="checkbox" data-language-status="${escapeHtml(x.id)}" ${x.status==='implemented'?'checked':''} aria-label="Mark ${escapeHtml(languageName(x.id))} as implemented"><span>Implemented</span></label></div>`).join('')||'<div class="empty-state">No languages match this filter.</div>';
              target.querySelectorAll('[data-language-status]').forEach(input=>input.addEventListener('change',async()=>{
                const id=input.dataset.languageStatus,next=input.checked?'implemented':'unimplemented';input.disabled=true;
                try{const result=await adminApi(`/admin/languages/${encodeURIComponent(id)}/status`,{method:'PUT',body:JSON.stringify({status:next})});const row=data.languages.find(x=>x.id===id);if(row)row.status=result.status;render();if(typeof showNexoriaError==='function' && Number(result.failed||0)>0) console.warn(`[languages] ${result.failed} notification DM(s) could not be delivered.`);}catch(e){input.checked=!input.checked;input.disabled=false;showNexoriaError?.(e,'Update language');}
              }));
            };
            root.querySelector('#admin-language-search')?.addEventListener('input',render);
            root.querySelector('#admin-language-status-filter')?.addEventListener('change',render);
            render();
        } catch (e) { target.innerHTML = `<div class="empty-state">Could not load language management: ${escapeHtml(e.message || "Unknown error")}</div>`; }
    };
    root.querySelector("#admin-language-analytics-refresh")?.addEventListener("click", paintLanguageAnalytics);
    void paintLanguageAnalytics();

    const websiteAnalyticsTarget=root.querySelector("#admin-website-analytics-list");
    const loadWebsiteAnalytics=async()=>{if(!websiteAnalyticsTarget)return;websiteAnalyticsTarget.innerHTML=loadingBlock();try{const period=root.querySelector("#admin-website-analytics-period")?.value||"all";const d=await adminApi(`/admin/analytics/website?period=${encodeURIComponent(period)}`);const fmt=n=>{n=Math.max(0,Number(n)||0);const h=Math.floor(n/3600),m=Math.floor((n%3600)/60),sec=Math.floor(n%60);return h?`${h}h ${m}m`:m?`${m}m ${sec}s`:`${sec}s`;};const labels={all:"All time",year:"This year",month:"This month",week:"This week",day:"Today"};websiteAnalyticsTarget.innerHTML=d.pages?.length?`<div class="hint" style="margin:10px 0">${labels[d.period]||"Selected period"} · ${Number(d.totalViews||0).toLocaleString()} views · ${fmt(d.totalSeconds)} active time · ${Number(d.identifiedVisitors||0).toLocaleString()} identified visitors · ${Number(d.networkGroups||0).toLocaleString()} anonymized network groups</div><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Website area</th><th>Views</th><th>Unique browsers</th><th>Time spent</th><th>Network groups</th><th>Identified visitors</th></tr></thead><tbody>${d.pages.map(x=>`<tr><td><strong>${escapeHtml(x.page)}</strong></td><td>${Number(x.views||0).toLocaleString()}</td><td>${Number(x.uniqueVisitors||0).toLocaleString()}</td><td>${fmt(x.seconds)}</td><td>${Number(x.networkGroups||0).toLocaleString()}</td><td>${x.users?.length?`<details><summary>${x.users.length} account(s)</summary><div style="min-width:220px">${x.users.map(u=>`<div style="padding:5px 0;border-bottom:1px solid var(--border)"><strong>${escapeHtml(u.username||"Discord user")}</strong><div class="hint">${escapeHtml(u.userId)} · ${fmt(u.seconds)} · ${u.views} views</div></div>`).join("")}</div></details>`:"No signed-in users"}</td></tr>`).join("")}</tbody></table></div>`:`<div class="empty-state">No website analytics have been collected for ${labels[d.period]||"this period"} yet. Choose another period or wait for visitors.</div>`;}catch(e){websiteAnalyticsTarget.innerHTML=`<div class="empty-state">Could not load website analytics: ${escapeHtml(e.message||"Unknown error")}</div>`;}};
    root.querySelector("#admin-website-analytics-refresh")?.addEventListener("click",loadWebsiteAnalytics);root.querySelector("#admin-website-analytics-period")?.addEventListener("change",loadWebsiteAnalytics);void loadWebsiteAnalytics();

    const adminRefreshPrefs = getRefreshPrefs();
    document.getElementById("admin-refresh-status").value = adminRefreshPrefs.statusSeconds;
    document.getElementById("admin-refresh-leaderboard").value = adminRefreshPrefs.leaderboardSeconds;
    document.getElementById("admin-refresh-servers").value = adminRefreshPrefs.serversSeconds;
    document.getElementById("admin-refresh-dashboard").value = adminRefreshPrefs.dashboardSeconds;
    document.getElementById("admin-save-refresh")?.addEventListener("click", async () => {
        const payload = { statusSeconds: document.getElementById("admin-refresh-status").value, leaderboardSeconds: document.getElementById("admin-refresh-leaderboard").value, serversSeconds: document.getElementById("admin-refresh-servers").value, dashboardSeconds: document.getElementById("admin-refresh-dashboard").value };
        try { const saved = await adminApi("/admin/runtime-settings", { method:"PUT", body:JSON.stringify({ refresh:payload }) }); const local=saveRefreshPrefs(saved.refresh||payload); ["status","leaderboard","servers","dashboard"].forEach(k=>{ const el=document.getElementById(`admin-refresh-${k}`); if(el) el.value=local[`${k}Seconds`]; }); document.getElementById("admin-refresh-feedback").textContent="Saved for all dashboard sessions."; }
        catch(e) { document.getElementById("admin-refresh-feedback").textContent=`Couldn't save: ${e.message}`; }
    });
    if(session.isOwner || (session.permissions||[]).some(p=>["*","codes.view","codes.create","codes.delete","codes.manage"].includes(p))){
      const canViewCodes=adminSessionCan(session,"codes.view"),canCreateCodes=adminSessionCan(session,"codes.create"),canDeleteCodes=adminSessionCan(session,"codes.delete");
      const redeemList=document.getElementById("admin-redeem-list"),redeemFeedback=document.getElementById("admin-redeem-feedback"),createdBox=document.getElementById("admin-redeem-created-code");
      const createCodeSection=document.getElementById("admin-redeem-create")?.closest(".config-section");if(createCodeSection)createCodeSection.style.display=canCreateCodes?"":"none";
      const codeListSection=redeemList?.closest(".config-section");if(codeListSection)codeListSection.style.display=canViewCodes?"":"none";
      const refreshCodeButton=document.getElementById("admin-redeem-refresh");if(refreshCodeButton)refreshCodeButton.style.display=canViewCodes?"":"none";
      const loadAdminRedeemCodes=async()=>{if(!redeemList||!canViewCodes)return;redeemList.innerHTML=loadingBlock();try{const d=await adminApi("/admin/redeem-codes");redeemList.innerHTML=d.codes?.length?`<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Code</th><th>Reward</th><th>Claims</th><th>Expiry</th><th>Status</th><th></th></tr></thead><tbody>${d.codes.map(c=>`<tr><td><code>${escapeHtml(c.codeHint||"••••")}</code><br><small>${escapeHtml(c.label||"")}</small></td><td style="white-space:pre-wrap;max-width:320px">${escapeHtml(c.reward?.message||"")}</td><td>${Number(c.claims||0)}${c.maxClaims?` / ${Number(c.maxClaims)}`:" / ∞"}</td><td>${escapeHtml(c.expiresAt?new Date(c.expiresAt).toLocaleString():"Never")}</td><td>${c.enabled?"Active":"Disabled"}</td><td>${c.enabled&&canDeleteCodes?`<button class="btn btn-ghost btn-small" data-disable-redeem="${escapeHtml(c.id)}">Disable</button>`:"—"}</td></tr>`).join("")}</tbody></table></div>`:`<div class="empty-state">No redeem codes have been created.</div>`;redeemList.querySelectorAll("[data-disable-redeem]").forEach(btn=>btn.addEventListener("click",async()=>{btn.disabled=true;try{await adminApi(`/admin/redeem-codes/${encodeURIComponent(btn.dataset.disableRedeem)}`,{method:"DELETE"});await loadAdminRedeemCodes();}catch(e){btn.disabled=false;showNexoriaError?.(e,"Disable redeem code");}}));}catch(e){redeemList.innerHTML=`<div class="empty-state">Could not load redeem codes: ${escapeHtml(e.message||"Unknown error")}</div>`;}};
      if(canViewCodes)document.getElementById("admin-redeem-refresh")?.addEventListener("click",loadAdminRedeemCodes);
      if(canCreateCodes)document.getElementById("admin-redeem-create")?.addEventListener("click",async()=>{const btn=document.getElementById("admin-redeem-create"),code=document.getElementById("admin-redeem-code")?.value?.trim(),label=document.getElementById("admin-redeem-label")?.value?.trim(),message=document.getElementById("admin-redeem-message")?.value?.trim(),expiry=document.getElementById("admin-redeem-expiry")?.value,maxClaims=document.getElementById("admin-redeem-max-claims")?.value;if(!code||!message){redeemFeedback.textContent="Enter a code and the printed reward message.";return;}btn.disabled=true;try{const d=await adminApi("/admin/redeem-codes",{method:"POST",body:JSON.stringify({code,label,message,expiresAt:expiry?new Date(expiry).toISOString():null,maxClaims:maxClaims||null})});redeemFeedback.textContent="Code created.";createdBox.innerHTML=`<div class="settings-section-block"><strong>Copy this code now — the full value will not be shown again.</strong><div class="field-row-inline" style="gap:8px;margin-top:6px"><code>${escapeHtml(d.code)}</code><button type="button" class="btn btn-ghost btn-small" id="admin-redeem-copy">Copy code</button></div><p class="hint" style="white-space:pre-wrap">Reward: ${escapeHtml(d.reward.message)}</p></div>`;document.getElementById("admin-redeem-copy")?.addEventListener("click",async()=>{try{await navigator.clipboard.writeText(d.code);document.getElementById("admin-redeem-copy").textContent="Copied";}catch{document.getElementById("admin-redeem-copy").textContent="Copy unavailable";}});document.getElementById("admin-redeem-code").value="";document.getElementById("admin-redeem-label").value="";document.getElementById("admin-redeem-message").value="";document.getElementById("admin-redeem-expiry").value="";document.getElementById("admin-redeem-max-claims").value="";await loadAdminRedeemCodes();}catch(e){redeemFeedback.textContent=e.message||"Could not create code.";redeemFeedback.style.color="var(--red)";}finally{btn.disabled=false;}});
      if(canViewCodes)void loadAdminRedeemCodes();
    }
    const announcementFileInput = document.getElementById("admin-announcement-files");
    const announcementFileButton = document.getElementById("admin-announcement-files-button");
    const announcementFilesName = document.getElementById("admin-announcement-files-name");
    const announcementFilesInfo = document.getElementById("admin-announcement-files-info");
    const announcementFilesList = document.getElementById("admin-announcement-files-list");
    if(announcementFileButton)announcementFileButton.style.display=adminSessionCan(session,"announcements.attach")?"":"none";
    const announcementSendButton=document.getElementById("admin-announcement-send");
    if(announcementSendButton)announcementSendButton.style.display=(adminSessionCan(session,"announcements.create")&&adminSessionCan(session,"announcements.publish"))?"":"none";
    let selectedAnnouncementFiles = [];
    function syncAnnouncementFileInput() {
        if (!announcementFileInput || typeof DataTransfer === "undefined") return;
        try {
            const dt = new DataTransfer();
            selectedAnnouncementFiles.forEach(file => dt.items.add(file));
            announcementFileInput.files = dt.files;
        } catch {}
    }
    function renderAnnouncementFiles() {
        const files = selectedAnnouncementFiles;
        if (announcementFilesName) announcementFilesName.textContent = files.length ? `${files.length} file${files.length===1?"":"s"} selected` : "No files selected";
        const total = files.reduce((n,f)=>n+Number(f.size||0),0);
        if (announcementFilesInfo) {
            announcementFilesInfo.style.color = files.length > ANNOUNCEMENT_MAX_FILES ? "var(--red)" : "";
            announcementFilesInfo.textContent = files.length > ANNOUNCEMENT_MAX_FILES
                ? `You can attach up to ${ANNOUNCEMENT_MAX_FILES} files.`
                : files.length
                    ? `${files.length} file${files.length===1?"":"s"} selected · ${(total/1024/1024).toFixed(2)} MB before compression · NEXORIA will compress the files before checking whether the final ZIP is above the 19.99 MB safe limit.`
                    : "Up to 10 files. There is no uncompressed-size limit. NEXORIA compresses the files into one ZIP first, then checks whether that compressed ZIP is above the 19.99 MB safe limit.";
        }
        if (announcementFilesList) announcementFilesList.innerHTML = files.map((file,index)=>`<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 9px;border:1px solid var(--border,#2b2f52);border-radius:8px"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(file.name)} <span class="field-hint">· ${(Number(file.size||0)/1024/1024).toFixed(2)} MB</span></span><button type="button" class="btn btn-ghost btn-small" data-announcement-remove="${index}" title="Delete attachment" aria-label="Delete ${escapeHtml(file.name)}">Delete</button></div>`).join("");
        announcementFilesList?.querySelectorAll("[data-announcement-remove]").forEach(btn=>btn.addEventListener("click",()=>{
            const index=Number(btn.dataset.announcementRemove); if(!Number.isInteger(index)) return;
            selectedAnnouncementFiles.splice(index,1); syncAnnouncementFileInput(); renderAnnouncementFiles();
        }));
    }
    announcementFileButton?.addEventListener("click",()=>announcementFileInput?.click());
    const ANNOUNCEMENT_MAX_ZIP = Math.floor(19.99 * 1024 * 1024);
    const ANNOUNCEMENT_MAX_FILES = 10;
    function crc32Announcement(data) {
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < data.length; i++) {
            crc ^= data[i];
            for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }
    function u16Announcement(v) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0,v,true); return b; }
    function u32Announcement(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0,v>>>0,true); return b; }
    function dosDateAnnouncement(date = new Date()) {
        const time = (date.getHours()<<11) | (date.getMinutes()<<5) | Math.floor(date.getSeconds()/2);
        const day = date.getDate(), month = date.getMonth()+1, year = Math.max(1980,date.getFullYear())-1980;
        return { time, date: (year<<9)|(month<<5)|day };
    }
    function zipTextBytes(s) { return new TextEncoder().encode(s); }
    function sanitizeAnnouncementZipName(name, index) {
        let clean=String(name||`attachment-${index+1}`).replace(/[^a-zA-Z0-9._()\[\] -]+/g,"_").replace(/^\.+/,"").trim();
        return (clean||`attachment-${index+1}`).slice(0,180);
    }
    async function compressAnnouncementFile(file, onProgress) {
        if (!window.CompressionStream) throw new Error("This browser does not support announcement compression. Please use a current Chrome, Edge, Firefox, or Safari release.");
        const crcState={crc:0xFFFFFFFF};
        const tracker=new TransformStream({transform(chunk,controller){
            const data=chunk instanceof Uint8Array?chunk:new Uint8Array(chunk);
            crcState.crc=crc32AnnouncementUpdate(crcState.crc,data); controller.enqueue(data);
        }});
        const compressedStream=file.stream().pipeThrough(tracker).pipeThrough(new CompressionStream("deflate"));
        const compressedZlib=await new Response(compressedStream).arrayBuffer();
        const z=new Uint8Array(compressedZlib);
        if(z.length<6) throw new Error(`Could not compress ${file.name}.`);
        const raw=z.slice(2,z.length-4);
        return {name:sanitizeAnnouncementZipName(file.name,0),originalSize:file.size,compressed:raw,crc:(crcState.crc^0xFFFFFFFF)>>>0};
    }
    function crc32AnnouncementUpdate(crc,data){
        for(let i=0;i<data.length;i++){crc^=data[i];for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xEDB88320:0);}
        return crc>>>0;
    }
    async function makeAnnouncementZip(files, feedback) {
        const locals=[],centrals=[]; let offset=0,originalBytes=0; const dt=dosDateAnnouncement(); const names=new Set();
        for(let i=0;i<files.length;i++){
            const file=files[i]; originalBytes+=file.size;
            feedback.textContent=`Compressing ${i+1}/${files.length}: ${file.name}…`;
            const item=await compressAnnouncementFile(file,()=>{}); item.name=sanitizeAnnouncementZipName(file.name,i);
            let unique=item.name,n=2; while(names.has(unique)) unique=item.name.replace(/(\.[^.]*)?$/,`-${n++}$1`); item.name=unique; names.add(unique);
            const name=zipTextBytes(item.name), c=item.compressed, unc=file.size;
            const local=new Uint8Array(30+name.length); const dv=new DataView(local.buffer); dv.setUint32(0,0x04034b50,true); dv.setUint16(4,20,true); dv.setUint16(6,0x0800,true); dv.setUint16(8,8,true); dv.setUint16(10,dt.time,true); dv.setUint16(12,dt.date,true); dv.setUint32(14,item.crc,true); dv.setUint32(18,c.length,true); dv.setUint32(22,unc,true); dv.setUint16(26,name.length,true); local.set(name,30); locals.push(local,c);
            const central=new Uint8Array(46+name.length); const cd=new DataView(central.buffer); cd.setUint32(0,0x02014b50,true); cd.setUint16(4,20,true); cd.setUint16(6,20,true); cd.setUint16(8,0x0800,true); cd.setUint16(10,8,true); cd.setUint16(12,dt.time,true); cd.setUint16(14,dt.date,true); cd.setUint32(16,item.crc,true); cd.setUint32(20,c.length,true); cd.setUint32(24,unc,true); cd.setUint16(28,name.length,true); cd.setUint32(42,offset,true); central.set(name,46); centrals.push(central); offset+=local.length+c.length;
            const estimated=offset+centrals.reduce((n,b)=>n+b.length,0)+22;
            if(estimated>ANNOUNCEMENT_MAX_ZIP) throw new Error(`Attachments compress to ${(estimated/1024/1024).toFixed(2)} MB, which exceeds the 19.99 MB safe announcement limit (20 MB maximum). Remove files or use more compressible files.`);
        }
        const centralSize=centrals.reduce((n,b)=>n+b.length,0), end=new Uint8Array(22), ed=new DataView(end.buffer); ed.setUint32(0,0x06054b50,true); ed.setUint16(8,files.length,true); ed.setUint16(10,files.length,true); ed.setUint32(12,centralSize,true); ed.setUint32(16,offset,true);
        const blob=new Blob([...locals,...centrals,end],{type:"application/zip"});
        if(blob.size>ANNOUNCEMENT_MAX_ZIP) throw new Error(`Attachments compress to ${(blob.size/1024/1024).toFixed(2)} MB, which exceeds the 19.99 MB safe announcement limit (20 MB maximum).`);
        const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result||""));r.onerror=()=>reject(new Error("Could not prepare the compressed ZIP."));r.readAsDataURL(blob);});
        return {data:base64,name:"nexoria-announcement-attachments.zip",originalBytes,compressedBytes:blob.size,fileCount:files.length};
    }
    announcementFileInput?.addEventListener("change",()=>{
        selectedAnnouncementFiles=[...(announcementFileInput.files||[])];
        renderAnnouncementFiles();
    });
    document.getElementById("admin-announcement-send")?.addEventListener("click",async()=>{
        const btn=document.getElementById("admin-announcement-send"),text=document.getElementById("admin-announcement-text")?.value?.trim(),feedback=document.getElementById("admin-announcement-feedback");
        const files=[...selectedAnnouncementFiles];
        if(!text && !files.length){feedback.textContent="Enter an announcement or attach at least one file before publishing.";return;}
        if(files.length>ANNOUNCEMENT_MAX_FILES){feedback.textContent="You can attach up to 10 files.";return;}
        btn.disabled=true; feedback.style.color="";
        try{
            let attachments=[]; if(files.length){feedback.textContent="Compressing attachments locally before sending…";const zip=await makeAnnouncementZip(files,feedback);attachments=[zip];feedback.textContent=`Compressed to ${(zip.compressedBytes/1024/1024).toFixed(2)} MB from ${(zip.originalBytes/1024/1024).toFixed(2)} MB. Sending…`;}
            const d=await adminApi("/admin/announcement",{method:"POST",body:JSON.stringify({text,attachments})}); const a=d.attachment; const attachmentText=a?` · Attachments: ${(Number(a.compressedBytes)/1024/1024).toFixed(2)} MB compressed from ${(Number(a.originalBytes)/1024/1024).toFixed(2)} MB`:"";
            feedback.textContent=`Published to ${d.sent} destination${d.sent===1?"":"s"}. Email: ${Number(d.email?.sent||0)}/${Number(d.email?.attempted||0)} sent${d.email?.failed?` · ${d.email.failed} failed`:""}${attachmentText}.`;
            document.getElementById("admin-announcement-text").value=""; selectedAnnouncementFiles=[]; if(announcementFileInput)announcementFileInput.value="";
            renderAnnouncementFiles();;
        }catch(e){feedback.textContent=e.message||"Could not publish announcement.";feedback.style.color="var(--red)";}finally{btn.disabled=false;}
    });
    document.getElementById("admin-logout-btn")?.addEventListener("click", async () => {
        try { await adminApi("/admin/logout", { method: "POST" }); } catch { }
        setAdminToken(null);
        renderAdminPanel(root);
    });
    await paintAdminGuildsSection();
    wireAdminRestrictions();
    if(adminSessionCan(session,"tickets.blocks.view"))wireAdminBlockedUsers();
    if(adminSessionCan(session,"tickets.reports.view"))wireAdminTicketReports(document.getElementById("admin-ticket-reports"));
    if(adminSessionCan(session,"tickets.transcripts.view"))wireTranscriptDownloads(document.getElementById("admin-transcript-downloads"), { searchable: true });
    if(adminSessionCan(session,"tickets.view"))wireAdminTicketSearch();
    if(adminSessionCan(session,"tickets.reviews.view"))wireAdminReviewReports();
    wireAdminDirectory();
    wireAdminModerationCases();
    if (session.isOwner || (session.permissions||[]).some(p=>["*","accounts.view","accounts.create","accounts.edit","accounts.delete","accounts.promote","ranks.manage"].includes(p))) await paintAdminAdminsList(session);
    if (session.isOwner || (session.permissions||[]).some(p=>["*","roles.sync.view","roles.sync.server","roles.sync.enable","roles.sync.manage","roles.sync.run","roles.manage"].includes(p))) await paintAdminRoleSync(session);
    const directCase = new URLSearchParams(window.location.search).get("case");
    if (directCase) {
        const folder = root.querySelector('details[data-admin-folder="moderation-cases"]');
        if (folder) { folder.open = true; setAdminFolderState("moderation-cases"); }
        await openAdminModerationCase(directCase);
    }
}
async function wireAdminModerationCases() {
    const search = document.getElementById("admin-moderation-case-search");
    const button = document.getElementById("admin-moderation-case-search-btn");
    const refresh = document.getElementById("admin-moderation-case-refresh");
    const run = async () => {
        const q = search?.value?.trim() || "";
        const box = document.getElementById("admin-moderation-case-results");
        if (!box) return;
        box.innerHTML = loadingBlock();
        try {
            const d = await adminApi(`/admin/moderation/cases?q=${encodeURIComponent(q)}`);
            box.innerHTML = d.cases?.length ? `<div class="admin-case-list">${d.cases.map(c=>`<button type="button" class="admin-case-row" data-admin-case="${escapeHtml(c.globalCaseId||"")}"><span><strong>${escapeHtml(c.serverCaseId||"")}</strong><small>${escapeHtml(c.type||"")} · ${escapeHtml(c.guildName||c.guildId||"")}</small></span><span><strong>${escapeHtml(c.globalCaseId||"")}</strong><small>${escapeHtml(c.username||c.userId||"")} · ${new Date(c.createdAt).toLocaleString()}</small></span><span>${escapeHtml(c.reason||"")}</span></button>`).join("")}</div>` : `<div class="empty-state">No moderation cases found.</div>`;
            box.querySelectorAll("[data-admin-case]").forEach(el=>el.addEventListener("click",()=>openAdminModerationCase(el.dataset.adminCase)));
        } catch (e) { box.innerHTML = `<div class="empty-state">${escapeHtml(e.message)}</div>`; }
    };
    button?.addEventListener("click",run); refresh?.addEventListener("click",run); search?.addEventListener("keydown",e=>{if(e.key==="Enter")run();});
    await run();
}
async function openAdminModerationCase(id) {
    const detail = document.getElementById("admin-moderation-case-detail");
    if (!detail) return;
    detail.style.display = "block"; detail.innerHTML = loadingBlock();
    try {
        const d = await adminApi(`/admin/moderation/cases/${encodeURIComponent(id)}`); const c=d.case;
        detail.innerHTML = `<div class="config-section admin-inner-card"><div class="dash-header"><div><h3 style="margin:0">Case ${escapeHtml(c.serverCaseId||"")}</h3><div class="hint">Global ID: ${escapeHtml(c.globalCaseId||"")}</div></div><a class="btn btn-ghost btn-small" href="${escapeHtml(c.caseUrl||"#")}" target="_blank" rel="noopener">${icon("external-link")} Website link</a></div><div class="admin-case-detail-grid"><div><b>Server</b><span>${escapeHtml(c.guildName||c.guildId||"")}</span></div><div><b>Type</b><span>${escapeHtml(c.type||"")}</span></div><div><b>User</b><span>${escapeHtml(c.username||c.displayName||"")} · ${escapeHtml(c.userId||"")}</span></div><div><b>Given by</b><span>${escapeHtml(c.moderatorUsername||"")} · ${escapeHtml(c.moderatorId||"")}</span></div><div><b>Created</b><span>${new Date(c.createdAt).toLocaleString()}</span></div><div><b>Status</b><span>${c.removed?"Removed":c.active?"Active":"Inactive"}</span></div><div><b>Duration</b><span>${c.durationMs?escapeHtml(String(c.durationMs))+" ms":"None / permanent"}</span></div><div><b>Related case</b><span>${escapeHtml(c.relatedCaseId||"None")}</span></div><div class="wide"><b>Reason</b><span>${escapeHtml(c.reason||"")}</span></div>${c.closureReason?`<div class="wide"><b>Closure reason</b><span>${escapeHtml(c.closureReason)}</span></div>`:""}</div>${!c.removed?`<div class="admin-case-remove"><input id="admin-case-remove-reason" class="search-input" placeholder="Reason for removing this case"><button type="button" class="btn btn-danger btn-small" id="admin-case-remove-btn">${icon("trash")} Remove case</button><span id="admin-case-remove-feedback" class="field-hint"></span></div>`:""}</div>`;
        detail.querySelector("#admin-case-remove-btn")?.addEventListener("click",async()=>{const reason=detail.querySelector("#admin-case-remove-reason")?.value?.trim();const fb=detail.querySelector("#admin-case-remove-feedback");if(!reason){fb.textContent="A reason is required.";fb.style.color="var(--red)";return;}const btn=detail.querySelector("#admin-case-remove-btn");btn.disabled=true;try{await adminApi(`/admin/moderation/cases/${encodeURIComponent(c.globalCaseId)}/remove`,{method:"POST",body:JSON.stringify({reason})});fb.textContent="Case removed.";await openAdminModerationCase(c.globalCaseId);await wireAdminModerationCases();}catch(e){fb.textContent=e.message;fb.style.color="var(--red)";}finally{btn.disabled=false;}});
    } catch(e) { detail.innerHTML=`<div class="empty-state">${escapeHtml(e.message)}</div>`; }
}

async function paintAdminGuildsSection() {
    const section = document.getElementById("admin-guilds-section");
    const toggle = document.getElementById("admin-allowmode-toggle");
    try {
        const result = await adminApi("/admin/guilds");
        const isAllowlist = result.allowMode === "allowlist";
        toggle.classList.toggle("on", isAllowlist);
        if (!isAllowlist) {
            section.innerHTML = `<div class="field-hint" style="margin-top:10px"><i class="ti ti-info-circle"></i> Every server the bot is in may currently use it. Turn the toggle on to restrict access to specific servers.</div>`;
        }
        else {
            section.innerHTML = `
        <div style="margin-top:10px">
          <div class="field-row-inline" style="margin-bottom:10px">
            <input type="text" id="admin-add-guildid" placeholder="Server id (numbers only)" inputmode="numeric" style="flex:1">
            <button class="btn btn-primary btn-small" id="admin-add-guild-btn">Grant server</button>
          </div>
          <div class="field-hint" id="admin-add-guild-error" style="display:none;color:var(--red);margin-bottom:8px"></div>
          <div id="admin-guilds-list">${loadingBlock()}</div>
        </div>`;
            await paintAdminGuildsList(result);
            document.getElementById("admin-add-guild-btn")?.addEventListener("click", async () => {
                const input = document.getElementById("admin-add-guildid");
                const errEl = document.getElementById("admin-add-guild-error");
                errEl.style.display = "none";
                const guildId = input.value.trim();
                try {
                    await adminApi("/admin/guilds", { method: "POST", body: JSON.stringify({ guildId }) });
                    input.value = "";
                    await paintAdminGuildsSection();
                }
                catch (e) {
                    errEl.textContent = e.message;
                    errEl.style.display = "block";
                }
            });
        }
        toggle.addEventListener("click", async () => {
            const newMode = isAllowlist ? "all" : "allowlist";
            try {
                await adminApi("/admin/guilds-mode", { method: "PUT", body: JSON.stringify({ allowMode: newMode }) });
                await paintAdminGuildsSection();
            }
            catch (e) {
                await DCModal.alert(`Couldn't update: ${e.message}`);
            }
        }, { once: true });
    }
    catch (e) {
        section.innerHTML = `<div class="empty-state">Couldn't load servers: ${escapeHtml(e.message)}</div>`;
    }
}
async function paintAdminGuildsList(guildsResult) {
    const slot = document.getElementById("admin-guilds-list");
    const allowedGuildIds = guildsResult.allowedGuildIds;
    const knownGuilds = guildsResult.knownGuilds;
    if (knownGuilds.length === 0) {
        slot.innerHTML = `<div class="empty-state">The bot isn't in any servers yet.</div>`;
        return;
    }
    const allowedKnown = knownGuilds.filter(g => allowedGuildIds.includes(g.id));
    const allowedUnknownIds = allowedGuildIds.filter(id => !knownGuilds.some(g => g.id === id));
    slot.innerHTML = `
    ${allowedKnown.map(g => `
    <div class="config-row">
      <span class="config-row-label" style="display:flex;align-items:center;gap:8px">
        ${guildIconHtml(g, "server-icon", 32)}
        ${escapeHtml(g.name)}
      </span>
      <button class="btn btn-ghost btn-small" data-guild-revoke="${g.id}">${icon("x")} Remove</button>
    </div>`).join("")}
    ${allowedUnknownIds.map(id => `
    <div class="config-row">
      <span class="config-row-label" style="display:flex;align-items:center;gap:8px"><span class="server-icon" style="width:22px;height:22px;font-size:9px;margin:0">?</span>${escapeHtml(id)} <span class="field-hint">(bot not in this server)</span></span>
      <button class="btn btn-ghost btn-small" data-guild-revoke="${id}">${icon("x")} Remove</button>
    </div>`).join("")}
    ${allowedKnown.length === 0 && allowedUnknownIds.length === 0 ? `<div class="empty-state">No servers granted yet — every server is currently blocked until you add one.</div>` : ""}`;
    slot.querySelectorAll("[data-guild-revoke]").forEach(btn => btn.addEventListener("click", async () => {
        try {
            await adminApi(`/admin/guilds/${btn.dataset.guildRevoke}`, { method: "DELETE" });
            await paintAdminGuildsSection();
        }
        catch (e) {
            await DCModal.alert(`Couldn't update: ${e.message}`);
        }
    }));
}
function adminDirectoryAvatarHtml(profile, size = 40) {
    const fallback = "https://cdn.discordapp.com/embed/avatars/0.png";
    const url = profile?.avatarUrl || fallback;
    return `<img src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async" style="width:${size}px;height:${size}px;border-radius:50%;object-fit:cover;border:1px solid var(--panel-border)" onerror="this.onerror=null;this.src='${fallback}'">`;
}
function adminDirectoryServerIconHtml(server, size = 44) {
    return guildIconHtml(server, "server-icon", size);
}
function formatDirectoryDate(value, fallback = "Unknown") {
    if (!value) return fallback;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? fallback : d.toLocaleString();
}
function adminDirectoryStat(label, value) {
    return `<div class="config-row" style="display:block"><div class="field-hint" style="margin-bottom:2px">${escapeHtml(label)}</div><div style="font-weight:600;word-break:break-word">${escapeHtml(String(value ?? "—"))}</div></div>`;
}
function wireAdminDirectory() {
    const serversTab = document.getElementById("admin-directory-servers-tab");
    const usersTab = document.getElementById("admin-directory-users-tab");
    const robloxTab = document.getElementById("admin-directory-roblox-tab");
    const emailTab = document.getElementById("admin-directory-email-tab");
    const search = document.getElementById("admin-directory-search");
    const list = document.getElementById("admin-directory-list");
    const detail = document.getElementById("admin-directory-detail");
    const heading = document.getElementById("admin-directory-heading");
    if (!serversTab || !usersTab || !robloxTab || !emailTab || !search || !list || !detail || !heading) return;
    let mode = "servers";
    let timer = null;
    let serverCache = [];
    let userCache = [];
    let directoryStats = { discord:0, roblox:0, email:0, servers:0 };
    const setMode = async next => {
        mode = next;
        serversTab.classList.toggle("btn-primary", mode === "servers");
        serversTab.classList.toggle("btn-ghost", mode !== "servers");
        usersTab.classList.toggle("btn-primary", mode === "users");
        usersTab.classList.toggle("btn-ghost", mode !== "users");
        robloxTab.classList.toggle("btn-primary", mode === "roblox");
        robloxTab.classList.toggle("btn-ghost", mode !== "roblox");
        emailTab.classList.toggle("btn-primary", mode === "email");
        emailTab.classList.toggle("btn-ghost", mode !== "email");
        search.placeholder = mode === "servers" ? "Search servers…" : mode === "users" ? "Search authenticated Discord users…" : mode === "roblox" ? "Search Roblox accounts…" : "Search email addresses…";
        heading.innerHTML = mode === "servers"
            ? `<h3 style="margin:0">All servers</h3><div class="hint">Every Discord server the NEXORIA bot is currently connected to.</div>`
            : mode === "users"
            ? `<h3 style="margin:0">Discord accounts</h3><div class="hint">Current and historically authenticated Discord accounts.</div>`
            : mode === "roblox"
            ? `<h3 style="margin:0">Roblox accounts</h3><div class="hint">Roblox accounts connected to NEXORIA.</div>`
            : `<h3 style="margin:0">Email addresses</h3><div class="hint">Email addresses connected to NEXORIA.</div>`;
        detail.style.display = "none";
        list.style.display = "block";
        await load();
    };
    const renderServers = servers => {
        if (!servers.length) { list.innerHTML = `<div class="empty-state">No servers match your search.</div>`; return; }
        list.innerHTML = servers.map(s => `<button type="button" class="config-row" data-directory-server="${escapeHtml(s.id)}" style="width:100%;text-align:left;cursor:pointer;display:flex;align-items:center;gap:10px">
            ${adminDirectoryServerIconHtml(s, 42)}
            <span style="min-width:0;flex:1"><strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(s.name)}</strong><span class="field-hint">${Number(s.memberCount||0).toLocaleString()} members · Owner ${escapeHtml(s.owner?.displayName || s.owner?.username || s.ownerId || "Unknown")} (${escapeHtml(s.owner?.id || s.ownerId || "—")})</span></span>
            <span class="field-hint">${icon("arrow-right",14)}</span>
        </button>`).join("");
        list.querySelectorAll("[data-directory-server]").forEach(btn => btn.addEventListener("click", () => openServer(btn.dataset.directoryServer)));
    };
    const renderUsers = users => {
        if (!users.length) { list.innerHTML = `<div class="empty-state">No authenticated users match your search.</div>`; return; }
        list.innerHTML = users.map(u => `<button type="button" class="config-row" data-directory-user="${escapeHtml(u.discordUserId)}" style="width:100%;text-align:left;cursor:pointer;display:flex;align-items:center;gap:10px">
            ${adminDirectoryAvatarHtml(u, 42)}
            <span style="min-width:0;flex:1"><strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(u.displayName || u.username || u.discordUserId)}</strong><span class="field-hint">${escapeHtml(u.username ? `@${u.username}` : u.discordUserId)} · ${Number(u.linkedDiscordAccounts?.length||1)} Discord · ${Number(u.linkedRobloxAccounts?.length||0)} Roblox · ${Number(u.ownedServerCount||0)} owned bot server${Number(u.ownedServerCount||0)===1?"":"s"}</span></span>
            <span class="field-hint">${icon("arrow-right",14)}</span>
        </button>`).join("");
        list.querySelectorAll("[data-directory-user]").forEach(btn => btn.addEventListener("click", () => openUser(btn.dataset.directoryUser)));
    };
    const renderAccountList = (type) => {
        const q = search.value.trim().toLowerCase();
        const rows = userCache.flatMap(u => type === "roblox" ? (u.linkedRobloxAccounts||[]).map(a => ({...a, ownerDiscordId:u.discordUserId, ownerName:u.displayName||u.username})) : (u.linkedEmails||[]).map(a => ({...a, ownerDiscordId:u.discordUserId, ownerName:u.displayName||u.username})));
        const unique = [...new Map(rows.map(r => [type === "roblox" ? String(r.id) : String(r.email), r])).values()].filter(r => `${type === "roblox" ? `${r.displayName||""} ${r.username||""} ${r.id}` : `${r.email||""}`} ${r.ownerName||""}`.toLowerCase().includes(q));
        if (!unique.length) { list.innerHTML = `<div class="empty-state">No ${type} accounts match your search.</div>`; return; }
        list.innerHTML = unique.map(a => `<button type="button" class="config-row" data-directory-account="${escapeHtml(a.ownerDiscordId)}" style="width:100%;text-align:left;display:flex;align-items:center;gap:10px">${type === "roblox" && a.avatarUrl ? `<img src="${escapeHtml(a.avatarUrl)}" alt="" style="width:42px;height:42px;border-radius:50%;object-fit:cover">` : type === "email" && a.ownerAvatarUrl ? `<img src="${escapeHtml(a.ownerAvatarUrl)}" alt="" style="width:42px;height:42px;border-radius:50%;object-fit:cover">` : `<span class="admin-linked-account-fallback">${type === "roblox" ? "R" : "@"}</span>`}<span style="min-width:0;flex:1"><strong>${escapeHtml(type === "roblox" ? (a.displayName||a.username||a.id) : a.email)}</strong><span class="field-hint" style="display:block">${type === "roblox" ? `Roblox ID ${escapeHtml(a.id)}` : "Verified email"} · ${a.linked === false ? "Disconnected" : "Connected"}</span><span class="field-hint" style="display:block">Discord: ${escapeHtml(a.ownerName||"Unknown")} (${escapeHtml(a.ownerDiscordId||"—")})</span></span>${icon("arrow-right",14)}</button>`).join("");
        list.querySelectorAll("[data-directory-account]").forEach(btn => btn.addEventListener("click", () => openUser(btn.dataset.directoryAccount)));
    };
    const renderList = () => {
        const q = search.value.trim().toLowerCase();
        if (mode === "servers") renderServers(serverCache.filter(s => `${s.name} ${s.id} ${s.owner?.username||""} ${s.owner?.displayName||""}`.toLowerCase().includes(q)));
        else if (mode === "users") renderUsers(userCache.filter(u => `${u.displayName||""} ${u.username||""} ${u.discordUserId} ${u.siteUserId||""}`.toLowerCase().includes(q)));
        else renderAccountList(mode);
    };
    async function load() {
        list.innerHTML = loadingBlock(mode === "servers" ? "Loading servers…" : mode === "users" ? "Loading Discord accounts…" : mode === "roblox" ? "Loading Roblox accounts…" : "Loading email addresses…");
        try {
            const stats = await adminApi("/admin/directory/stats"); directoryStats = stats || directoryStats;
            document.getElementById("admin-directory-discord-count")?.replaceChildren(document.createTextNode(`(${Number(directoryStats.discord||0).toLocaleString()})`));
            document.getElementById("admin-directory-roblox-count")?.replaceChildren(document.createTextNode(`(${Number(directoryStats.roblox||0).toLocaleString()})`));
            document.getElementById("admin-directory-email-count")?.replaceChildren(document.createTextNode(`(${Number(directoryStats.email||0).toLocaleString()})`));
            if (mode === "servers") { const d=await adminApi("/admin/directory/servers"); serverCache=d.servers||[]; }
            else { const d=await adminApi("/admin/directory/users"); userCache=d.users||[]; }
            renderList();
        } catch(e) { list.innerHTML = `<div class="empty-state">Couldn't load ${mode}: ${escapeHtml(e.message)}</div>`; }
    }
    async function openServer(id, returnAction = null, returnLabel = "Back to servers") {
        list.style.display = "none"; detail.style.display = "block"; detail.innerHTML = loadingBlock("Loading server details…");
        try {
            const d=await adminApi(`/admin/directory/servers/${encodeURIComponent(id)}`), s=d.server;
            const invite = s.inviteUrl ? `<a class="btn btn-primary btn-small" href="${escapeHtml(s.inviteUrl)}" target="_blank" rel="noopener">${icon("discord")} Join server</a>` : `<span class="field-hint">No usable invite is available. The bot may not have permission to create or view invites.</span>`;
            detail.innerHTML = `<button type="button" class="btn btn-ghost btn-small" data-directory-back>${icon("arrow-left")} ${escapeHtml(returnLabel)}</button>
                <div class="config-section" style="margin-top:12px">
                  <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">${adminDirectoryServerIconHtml(s, 64)}<div style="flex:1;min-width:180px"><h2 style="margin:0">${escapeHtml(s.name)}</h2><div class="field-hint">${escapeHtml(s.id)}</div></div><div>${invite}</div></div>
                  ${s.description ? `<p class="hint" style="margin:14px 0 0">${escapeHtml(s.description)}</p>` : ""}
                  <div class="admin-directory-stat-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-top:14px">
                    ${adminDirectoryStat("Server created", formatDirectoryDate(s.createdAt))}
                    ${adminDirectoryStat("Members", Number(s.memberCount||0).toLocaleString())}
                    ${adminDirectoryStat("Channels", s.channelCount)}
                    ${adminDirectoryStat("Roles", s.roleCount)}
                    ${adminDirectoryStat("Boosts", s.boosts)}
                    ${adminDirectoryStat("Boost tier", s.boostTier)}
                    ${adminDirectoryStat("Owner", `${s.owner?.displayName || s.owner?.username || "Unknown"} (${s.owner?.id || s.ownerId || "—"})`)}
                    ${adminDirectoryStat("Locale", s.preferredLocale || "—")}
                  </div>
                  <h3 style="margin-top:18px">Channels</h3><div class="field-hint" style="max-height:220px;overflow:auto">${(s.channels||[]).map(c=>`<div style="padding:4px 0"># ${escapeHtml(c.name)} <span style="opacity:.65">(${escapeHtml(c.type)})</span></div>`).join("") || "No channels available."}</div>
                  <h3 style="margin-top:18px">Roles</h3><div class="field-hint" style="max-height:220px;overflow:auto">${(s.roles||[]).map(r=>`<div style="padding:4px 0">${escapeHtml(r.name)} <span style="opacity:.65">${escapeHtml(r.id)}</span></div>`).join("") || "No roles available."}</div>
                </div>`;
            detail.querySelector("[data-directory-back]")?.addEventListener("click", () => { if (returnAction) returnAction(); else { detail.style.display="none"; list.style.display="block"; } });
        } catch(e) { detail.innerHTML = `<div class="empty-state">Couldn't load server: ${escapeHtml(e.message)}<br><button type="button" class="btn btn-ghost btn-small" data-directory-back style="margin-top:10px">${icon("arrow-left")} Back</button></div>`; detail.querySelector("[data-directory-back]")?.addEventListener("click", () => { detail.style.display="none"; list.style.display="block"; }); }
    }
    async function openUser(id) {
        list.style.display = "none"; detail.style.display = "block"; detail.innerHTML = loadingBlock("Loading user details…");
        try {
            const d=await adminApi(`/admin/directory/users/${encodeURIComponent(id)}`), u=d.user;
            const owned=u.ownedServers||[];
            detail.innerHTML = `<button type="button" class="btn btn-ghost btn-small" data-directory-back>${icon("arrow-left")} Back to users</button>
              <div class="config-section" style="margin-top:12px">
                <div style="display:flex;align-items:center;gap:12px">${adminDirectoryAvatarHtml(u,64)}<div><h2 style="margin:0">${escapeHtml(u.displayName||u.username||u.discordUserId)}</h2><div class="field-hint">@${escapeHtml(u.username||"unknown")}</div></div></div>
                <div class="admin-directory-stat-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:14px">
                  ${adminDirectoryStat("Discord user ID", u.discordUserId)}
                  ${adminDirectoryStat("NEXORIA user ID", u.siteUserId)}
                  ${adminDirectoryStat("Discord account created", formatDirectoryDate(u.discordCreatedAt))}
                  ${adminDirectoryStat("First authenticated", formatDirectoryDate(u.firstAuthenticatedAt))}
                  ${adminDirectoryStat("Last authenticated", formatDirectoryDate(u.lastAuthenticatedAt || u.updatedAt))}
                  ${adminDirectoryStat("Authentication count", Number(u.authenticationCount||0))}
                  ${adminDirectoryStat("Servers owned with NEXORIA", owned.length)}
                </div>
                <div class="admin-linked-accounts" style="margin-top:18px"><h3>Integration history</h3><div class="hint">Integration connections recorded for this identity.</div><div class="admin-linked-account-grid">${(u.integrationHistory||[]).map(a=>`<div class="admin-linked-account-card">${a.avatarUrl?`<img src="${escapeHtml(a.avatarUrl)}" alt="" loading="lazy" style="width:38px;height:38px;border-radius:50%;object-fit:cover">`:`<span class="admin-linked-account-fallback">${a.type==="email"?"@":a.type==="roblox"?"R":"D"}</span>`}<div><strong>${escapeHtml(a.label||a.accountId)}</strong><span>${escapeHtml(a.type)} · ${a.current?"Connected":"Disconnected"}</span><small>Connected ${escapeHtml(formatDirectoryDate(a.connectedAt))}</small></div></div>`).join("") || `<div class="empty-state">No integration history recorded.</div>`}</div></div>
                <div class="admin-linked-accounts" style="margin-top:18px">
                  <h3>Linked accounts</h3>
                  <div class="hint">Accounts NEXORIA has locally associated through the persistent browser identity, shared network signal, or a previously linked Roblox account. A shared network can belong to different people.</div>
                  <div class="admin-linked-account-grid">
                    ${(u.linkedDiscordAccounts||[]).map(a=>`<div class="admin-linked-account-card">${adminDirectoryAvatarHtml(a,38)}<div><strong>${escapeHtml(a.displayName||a.username||a.id)}</strong><span>Discord · @${escapeHtml(a.username||"unknown")}</span><small>${escapeHtml(a.id)} · Connected ${escapeHtml(formatDirectoryDate(a.connectedAt))}</small></div></div>`).join("") || `<div class="empty-state">No linked Discord accounts recorded.</div>`}
                    ${(u.linkedRobloxAccounts||[]).map(a=>`<div class="admin-linked-account-card">${a.avatarUrl ? `<img src="${escapeHtml(a.avatarUrl)}" alt="" loading="lazy" style="width:38px;height:38px;border-radius:50%;object-fit:cover">` : `<span class="admin-linked-account-fallback">R</span>`}<div><strong>${escapeHtml(a.displayName||a.username||a.id)}</strong><span>Roblox · @${escapeHtml(a.username||"unknown")}</span><small>${escapeHtml(a.id)} · Connected ${escapeHtml(formatDirectoryDate(a.connectedAt))}</small></div></div>`).join("")}
                  </div>
                </div>
                <div class="admin-linked-accounts" style="margin-top:18px"><h3>Email history</h3><div class="hint">Verified email addresses associated with this identity.</div><div class="admin-linked-account-grid">${(u.linkedEmails||[]).map(a=>`<div class="admin-linked-account-card">${a.avatarUrl?`<img src="${escapeHtml(a.avatarUrl)}" alt="" loading="lazy" style="width:38px;height:38px;border-radius:50%;object-fit:cover">`:`<span class="admin-linked-account-fallback">@</span>`}<div><strong>${escapeHtml(a.email)}</strong><span>${a.linked ? "Connected" : "Disconnected"}</span><small>Connected ${escapeHtml(formatDirectoryDate(a.firstLinkedAt))}</small></div></div>`).join("") || `<div class="empty-state">No email history recorded.</div>`}</div></div>
                <div class="admin-linked-accounts" id="admin-integration-manager" style="margin-top:18px"></div>
                <h3 style="margin-top:18px">Servers this user is currently in</h3>
                <input type="search" class="search-input directory-detail-search" data-directory-members-search placeholder="Search servers this user is currently in…" aria-label="Search servers this user is currently in">
                <div class="directory-detail-list" id="directory-members-list">${(u.serverMemberships||[]).length ? u.serverMemberships.map(g=>`<button type="button" class="directory-server-card" data-directory-owned-server="${escapeHtml(g.id)}" data-directory-server-search="${escapeHtml(`${g.name} ${g.id}`.toLowerCase())}">${adminDirectoryServerIconHtml(g,46)}<span><strong>${escapeHtml(g.name)}</strong><small>${Number(g.memberCount||0).toLocaleString()} members · ${escapeHtml(g.id)}</small></span>${icon("arrow-right",14)}</button>`).join("") : `<div class="empty-state">This user is not currently cached as a member of any connected server.</div>`}</div>
                <h3 style="margin-top:18px">Servers this user owns where NEXORIA is installed</h3>
                <input type="search" class="search-input directory-detail-search" data-directory-owned-search placeholder="Search servers this user owns…" aria-label="Search servers this user owns">
                <div class="directory-detail-list" id="directory-owned-list">${owned.length ? owned.map(g=>`<button type="button" class="directory-server-card" data-directory-owned-server="${escapeHtml(g.id)}" data-directory-server-search="${escapeHtml(`${g.name} ${g.id}`.toLowerCase())}">${adminDirectoryServerIconHtml(g,46)}<span><strong>${escapeHtml(g.name)}</strong><small>${Number(g.memberCount||0).toLocaleString()} members · Owner ${escapeHtml(u.displayName||u.username||u.discordUserId)} (${escapeHtml(u.discordUserId)})</small></span>${icon("arrow-right",14)}</button>`).join("") : `<div class="empty-state">This user does not currently own a server where NEXORIA is installed.</div>`}</div>
              </div>`;
            wireAdminIntegrationManager(detail.querySelector("#admin-integration-manager"), u);
            detail.querySelector("[data-directory-back]")?.addEventListener("click", () => { detail.style.display="none"; list.style.display="block"; });
            detail.querySelectorAll("[data-directory-owned-server]").forEach(btn=>btn.addEventListener("click",()=>openServer(btn.dataset.directoryOwnedServer, () => openUser(id), "Back to user")));
            const wireDetailSearch = (input, listId) => input?.addEventListener("input", () => { const q=input.value.trim().toLowerCase(); detail.querySelectorAll(`#${listId} [data-directory-server-search]`).forEach(card => { card.style.display = !q || card.dataset.directoryServerSearch.includes(q) ? "flex" : "none"; }); });
            wireDetailSearch(detail.querySelector("[data-directory-members-search]"), "directory-members-list");
            wireDetailSearch(detail.querySelector("[data-directory-owned-search]"), "directory-owned-list");
        } catch(e) { detail.innerHTML = `<div class="empty-state">Couldn't load user: ${escapeHtml(e.message)}<br><button type="button" class="btn btn-ghost btn-small" data-directory-back style="margin-top:10px">${icon("arrow-left")} Back</button></div>`; detail.querySelector("[data-directory-back]")?.addEventListener("click", () => { detail.style.display="none"; list.style.display="block"; }); }
    }
    serversTab.addEventListener("click", () => void setMode("servers"));
    usersTab.addEventListener("click", () => void setMode("users"));
    robloxTab.addEventListener("click", () => void setMode("roblox"));
    emailTab.addEventListener("click", () => void setMode("email"));
    search.addEventListener("input", () => { clearTimeout(timer); timer=setTimeout(renderList,120); });
    void setMode("servers");
}

function wireTranscriptDownloads(slot, { guildId = "", ticketId = "", searchable = false } = {}) {
    if (!slot) return;
    let rows = [], q = "";
    const state = d => d.invalidatedAt ? ["Invalidated", "closed"] : d.expired ? ["Expired", "closed"] : ["Active", "open"];
    const paint = () => {
        const needle = q.trim().toLowerCase();
        const shown = rows.filter(d => !needle || [d.username, d.userId, d.guildName, d.ticketNumber, d.subject, d.source].join(" ").toLowerCase().includes(needle));
        const list = shown.length ? shown.map(d => {
            const [label, cls] = state(d);
            const used = d.tokens.filter(t => t.usedAt).length;
            const canInvalidate = adminSessionCan(activeAdminSession,"tickets.transcripts.invalidate") && !d.invalidatedAt && !d.expired && d.tokens.some(t => !t.revoked && !t.usedAt);
            return `<div class="config-row admin-dl-row"><div class="admin-dl-head"><div style="min-width:0"><strong>${escapeHtml(d.username || "Unknown user")}</strong> <code>${escapeHtml(d.userId)}</code> <span class="field-hint">· ${escapeHtml(d.source === "admin" ? "admin panel" : d.source === "share-link" ? "share link" : "ticket owner / staff")}</span><div class="field-hint">${escapeHtml(d.guildName || d.guildId)} · Ticket #${escapeHtml(String(d.ticketNumber ?? d.ticketId))} · downloaded ${escapeHtml(new Date(d.createdAt).toLocaleString())} · expires ${escapeHtml(new Date(d.expiresAt).toLocaleString())}</div></div><div style="display:flex;align-items:center;gap:8px"><span class="badge badge-${cls}">${label}</span><span class="field-hint">${used}/${d.tokens.length} used</span>${canInvalidate ? `<button class="btn btn-ghost btn-small danger" data-dl-invalidate="${escapeHtml(d.id)}">${icon("ban",14)} Invalidate tokens</button>` : ""}</div></div>${d.tokens.length ? `<div class="admin-dl-tokens">${d.tokens.map(t => `<div class="admin-dl-token"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(t.name || t.attId)} <code>${escapeHtml(t.preview)}…</code></span><span style="display:flex;align-items:center;gap:8px"><span class="field-hint">${t.revoked ? "revoked" : t.usedAt ? "used " + escapeHtml(new Date(t.usedAt).toLocaleString()) : "unused"}</span>${adminSessionCan(activeAdminSession,"tickets.transcripts.invalidate") && !t.revoked && !t.usedAt && !d.invalidatedAt && !d.expired ? `<button class="btn btn-ghost btn-small danger" data-dl-invalidate="${escapeHtml(d.id)}" data-dl-token="${escapeHtml(t.id)}" title="Invalidate this token">${icon("x",12)}</button>` : ""}</span></div>`).join("")}</div>` : `<div class="field-hint" style="margin-top:6px">This transcript had no images or files.</div>`}</div>`;
        }).join("") : `<div class="empty-state">${rows.length ? "No downloads match your search." : "Nobody has downloaded a transcript yet."}</div>`;
        slot.querySelector("[data-dl-list]").innerHTML = list;
        slot.querySelectorAll("[data-dl-invalidate]").forEach(btn => btn.addEventListener("click", async () => {
            const tokenId = btn.dataset.dlToken || null;
            if (!await DCModal.confirm(tokenId ? "Invalidate this single download token? The image/file will stop loading from that transcript." : "Invalidate every token of this transcript download? Its images and files will stop loading.", { title: "Invalidate token", confirmLabel: "Invalidate", danger: true })) return;
            btn.disabled = true;
            try { await adminApi(`/admin/ticket-tool/transcript-downloads/${encodeURIComponent(btn.dataset.dlInvalidate)}/invalidate`, { method: "POST", body: JSON.stringify({ tokenId }) }); await load(); }
            catch (e) { btn.disabled = false; await DCModal.alert(e.message, { title: "Could not invalidate" }); }
        }));
    };
    async function load() {
        const list = slot.querySelector("[data-dl-list]"); if (list) list.innerHTML = loadingBlock();
        try {
            const qs = [guildId ? `guildId=${encodeURIComponent(guildId)}` : "", ticketId ? `ticketId=${encodeURIComponent(ticketId)}` : ""].filter(Boolean).join("&");
            rows = (await adminApi(`/admin/ticket-tool/transcript-downloads${qs ? "?" + qs : ""}`)).downloads || [];
            paint();
        } catch (e) { slot.querySelector("[data-dl-list]").innerHTML = `<div class="empty-state">Could not load transcript downloads: ${escapeHtml(e.message)}</div>`; }
    }
    slot.innerHTML = `${searchable ? `<div class="field-row-inline" style="gap:8px;margin-bottom:10px"><input class="search-input" data-dl-search style="flex:1" placeholder="Search user, user ID, server, ticket…"><button class="btn btn-ghost btn-small" data-dl-refresh>${icon("refresh")} Refresh</button></div>` : `<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button class="btn btn-ghost btn-small" data-dl-refresh>${icon("refresh")} Refresh</button></div>`}<div data-dl-list></div>`;
    slot.querySelector("[data-dl-refresh]")?.addEventListener("click", load);
    slot.querySelector("[data-dl-search]")?.addEventListener("input", e => { q = e.target.value; paint(); });
    void load();
}
async function paintUserDataSection(box) {
    if (!box) return;
    box.innerHTML = loadingBlock("Loading conversations…");
    let list = [];
    try { list = (await api("/docs-assistant/conversations")).conversations || []; }
    catch (e) { box.innerHTML = `<div class="empty-state">Could not load your conversations: ${escapeHtml(e.message)}</div>`; return; }
    if (!list.length) { box.innerHTML = `<div class="empty-state">No saved docs conversations.</div>`; return; }
    box.innerHTML = `<div class="user-data-bar"><label class="user-data-all"><input type="checkbox" id="ud-all"> Select all</label><span class="field-hint" id="ud-count">0 selected</span><span style="flex:1"></span><button class="btn btn-ghost btn-small danger" id="ud-del-sel" disabled>Delete selected</button><button class="btn btn-ghost btn-small danger" id="ud-del-all">Delete all (${list.length})</button></div>
      <div class="user-data-list">${list.map(c => `<label class="user-data-row"><input type="checkbox" data-ud-id="${escapeHtml(c.id)}"><div><strong>${escapeHtml(c.title)}</strong><small>${c.count} message${c.count === 1 ? "" : "s"} · last used ${escapeHtml(new Date(c.updatedAt).toLocaleString())}</small></div></label>`).join("")}</div>`;
    const boxes = () => [...box.querySelectorAll("[data-ud-id]")];
    const refresh = () => { const n = boxes().filter(b => b.checked).length; box.querySelector("#ud-count").textContent = `${n} selected`; box.querySelector("#ud-del-sel").disabled = n === 0; box.querySelector("#ud-all").checked = n === boxes().length; };
    box.addEventListener("change", e => { if (e.target.id === "ud-all") boxes().forEach(b => { b.checked = e.target.checked; }); refresh(); });
    const remove = async (payload, text) => {
        if (!await DCModal.confirm(text, { title: "Delete conversations", confirmLabel: "Delete", danger: true })) return;
        try { await api("/docs-assistant/conversations/delete", { method: "POST", body: JSON.stringify(payload) }); } catch (e) { await DCModal.alert(e.message, { title: "Delete failed" }); }
        await paintUserDataSection(box);
    };
    box.querySelector("#ud-del-sel").addEventListener("click", () => { const ids = boxes().filter(b => b.checked).map(b => b.dataset.udId); if (ids.length) void remove({ ids }, `Delete ${ids.length} conversation${ids.length === 1 ? "" : "s"}?`); });
    box.querySelector("#ud-del-all").addEventListener("click", () => void remove({ all: true }, "Delete ALL your saved docs conversations? This cannot be undone."));
}
async function paintTicketReportControls(slot, guildId, ticketId) {
    if (!slot) return;
    const session = getSession();
    const badge = r => `<span class="badge badge-${r.status === "resolved" ? "closed" : r.status === "ongoing" ? "pending" : r.status === "denied" ? "closed" : "open"}" title="Global case ID">${escapeHtml(r.globalCaseId)} · ${escapeHtml(r.statusLabel)}</span>`;
    let report = null;
    try { report = (await api(`/guilds/${guildId}/tickets/${ticketId}/report?requesterId=${encodeURIComponent(session?.user?.id || "")}`)).report; } catch {}
    const active = report && ["unresolved", "ongoing"].includes(report.status);
    slot.innerHTML = `<div class="config-row-label" style="margin-bottom:6px">Report this ticket</div>
      <div class="field-hint" style="margin-bottom:10px">${report ? `Case status: ${badge(report)}` : "Something wrong with this ticket? Send it to the NEXORIA administrators."}</div>
      ${active ? "" : `<button class="btn btn-ghost btn-small" id="ticket-report-btn">${icon("flag")} ${report ? "Report again" : "Report ticket"}</button>`}`;
    slot.querySelector("#ticket-report-btn")?.addEventListener("click", async () => {
        const reason = await DCModal.promptOver("Describe the problem with this ticket. NEXORIA administrators will review it and the status shown here will update.", { title: "Report ticket", placeholder: "What went wrong?", confirmLabel: "Send report", multiline: true });
        if (reason === null) return;
        try { await api(`/guilds/${guildId}/tickets/${ticketId}/report`, { method: "POST", body: JSON.stringify({ reporterId: session?.user?.id, reason }) }); await paintTicketReportControls(slot, guildId, ticketId); }
        catch (e) { await DCModal.alert(e.message || "Could not report this ticket.", { title: "Report failed" }); }
    });
}
function wireAdminTicketReports(slot) {
    if (!slot) return;
    let rows = [], status = "all", q = "";
    const labels = { unresolved: "Unresolved", ongoing: "Ongoing", resolved: "Resolved", denied: "Denied" };
    const cls = s2 => s2 === "resolved" || s2 === "denied" ? "closed" : s2 === "ongoing" ? "pending" : "open";
    const paint = () => {
        const needle = q.trim().toLowerCase();
        const shown = rows.filter(r => (status === "all" || r.status === status) && (!needle || [r.globalCaseId, r.caseNumber, r.reporterName, r.reporterId, r.guildName, r.ticketNumber, r.subject, r.reason].join(" ").toLowerCase().includes(needle)));
        slot.querySelector("[data-tr-list]").innerHTML = shown.length ? shown.map(r => `<div class="config-row admin-dl-row"><div class="admin-dl-head"><div style="min-width:0"><strong class="admin-case-id">${escapeHtml(r.globalCaseId)}</strong> <span class="badge badge-${cls(r.status)}">${labels[r.status]}</span><div class="field-hint">${escapeHtml(r.guildName)} · Ticket #${escapeHtml(String(r.ticketNumber ?? r.ticketId))}${r.subject ? ` · ${escapeHtml(r.subject)}` : ""} · reported by ${escapeHtml(r.reporterName || "Unknown")} <code>${escapeHtml(r.reporterId)}</code> · ${escapeHtml(new Date(r.createdAt).toLocaleString())}</div></div><div style="display:flex;gap:6px;flex-wrap:wrap">${adminSessionCan(activeAdminSession,"tickets.reports.manage")?["unresolved", "ongoing", "resolved", "denied"].filter(x => x !== r.status).map(x => `<button class="btn btn-ghost btn-small" data-tr-set="${escapeHtml(r.id)}" data-tr-status="${x}">${labels[x]}</button>`).join(""):""}</div></div><div class="field-hint" style="margin-top:8px;white-space:pre-wrap">${escapeHtml(r.reason)}</div></div>`).join("") : `<div class="empty-state">${rows.length ? "No reports match these filters." : "No ticket reports yet."}</div>`;
        slot.querySelectorAll("[data-tr-set]").forEach(b => b.addEventListener("click", async () => {
            b.disabled = true;
            try { await adminApi(`/admin/ticket-tool/ticket-reports/${encodeURIComponent(b.dataset.trSet)}/status`, { method: "POST", body: JSON.stringify({ status: b.dataset.trStatus }) }); await load(); }
            catch (e) { b.disabled = false; await DCModal.alert(e.message, { title: "Could not update" }); }
        }));
    };
    async function load() {
        try { rows = (await adminApi("/admin/ticket-tool/ticket-reports")).reports || []; paint(); }
        catch (e) { slot.querySelector("[data-tr-list]").innerHTML = `<div class="empty-state">Could not load ticket reports: ${escapeHtml(e.message)}</div>`; }
    }
    slot.innerHTML = `<div class="field-row-inline" style="gap:8px;flex-wrap:wrap;margin-bottom:10px"><input class="search-input" data-tr-search style="flex:1;min-width:220px" placeholder="Search case ID (TKT-000001), reporter, server, ticket…"><select class="search-input" data-tr-status style="max-width:180px"><option value="all">All statuses</option><option value="unresolved">Unresolved</option><option value="ongoing">Ongoing</option><option value="resolved">Resolved</option><option value="denied">Denied</option></select><button class="btn btn-ghost btn-small" data-tr-refresh>${icon("refresh")} Refresh</button></div><div data-tr-list>${loadingBlock()}</div>`;
    slot.querySelector("[data-tr-search]").addEventListener("input", e => { q = e.target.value; paint(); });
    slot.querySelector("[data-tr-status]").addEventListener("change", e => { status = e.target.value; paint(); });
    slot.querySelector("[data-tr-refresh]").addEventListener("click", load);
    void load();
}
function wireAdminIntegrationManager(box, user) {
    if (!box) return;
    let state = { discord: (user.linkedDiscordAccounts || []).filter(a => !a.primary), roblox: user.linkedRobloxAccounts || [], email: user.linkedEmails || [] };
    const paint = () => {
        const row = (kind, id, title, sub) => `<div class="config-row admin-dl-row" style="display:flex;align-items:center;justify-content:space-between;gap:10px"><div style="min-width:0"><strong>${escapeHtml(title)}</strong><div class="field-hint">${escapeHtml(sub)}</div></div><button class="btn btn-ghost btn-small danger" data-int-disconnect="${kind}" data-int-id="${escapeHtml(id)}">${icon("x", 12)} Disconnect</button></div>`;
        box.innerHTML = `<h3>Manage integrations</h3><div class="hint">Connect or disconnect this person's accounts inside NEXORIA. Changes are recorded in the audit log.</div>
          ${state.roblox.map(a => row("roblox", a.id, a.displayName || a.username || a.id, `Roblox · ${a.username || ""} · ${a.id}`)).join("")}
          ${state.discord.map(a => row("discord", a.id, a.displayName || a.username || a.id, `Secondary Discord · ${a.id}`)).join("")}
          ${state.email.filter(a => a.linked).map(a => row("email", a.email, a.email, "Verified email")).join("")}
          ${!state.roblox.length && !state.discord.length && !state.email.some(a => a.linked) ? `<div class="empty-state">No integrations are connected.</div>` : ""}
          <div class="field-row-inline" style="gap:8px;margin-top:10px"><input class="search-input" id="int-roblox-input" placeholder="Roblox username or user ID" style="flex:1"><button class="btn btn-primary btn-small" id="int-roblox-connect">${icon("plus")} Connect Roblox</button></div>`;
        box.querySelectorAll("[data-int-disconnect]").forEach(b => b.addEventListener("click", async () => {
            if (!await DCModal.confirm(`Disconnect this ${b.dataset.intDisconnect} account from ${user.displayName || user.username || user.discordUserId}?`, { title: "Disconnect integration", confirmLabel: "Disconnect", danger: true })) return;
            await run({ action: "disconnect", kind: b.dataset.intDisconnect, accountId: b.dataset.intId }, b);
        }));
        box.querySelector("#int-roblox-connect")?.addEventListener("click", async e => { const v = box.querySelector("#int-roblox-input").value.trim(); if (!v) return; await run({ action: "connect", kind: "roblox", identifier: v }, e.currentTarget); });
    };
    async function run(body, btn) {
        btn.disabled = true;
        try { const d = await adminApi(`/admin/directory/users/${encodeURIComponent(user.discordUserId)}/integrations`, { method: "POST", body: JSON.stringify(body) }); state = { discord: (d.linkedDiscordAccounts || []).filter(a => !a.primary), roblox: d.linkedRobloxAccounts || [], email: d.linkedEmails || [] }; paint(); }
        catch (e) { btn.disabled = false; await DCModal.alert(e.message, { title: "Could not change the integration" }); }
    }
    paint();
}
function wireAdminBlockedUsers() {
    const list = document.getElementById("admin-blocked-list");
    if (!list) return;
    let rows = [], q = "", filter = "all";
    const paintRows = () => {
        const needle = q.trim().toLowerCase();
        const shown = rows.filter(r => {
            if (filter === "reviewer" || filter === "reporter") { if (r.kind !== filter) return false; }
            if (filter === "global" || filter === "server") { if (r.scope !== filter) return false; }
            return !needle || [r.userId, r.username, r.guildName, r.guildId].join(" ").toLowerCase().includes(needle);
        });
        list.innerHTML = shown.length ? shown.map((r, i) => `<div class="config-row admin-blocked-row"><div style="min-width:0"><strong>${escapeHtml(r.username || "Unknown user")}</strong> <code>${escapeHtml(r.userId)}</code><div class="field-hint">${r.kind === "reviewer" ? "Blocked from reviewing tickets" : "Blocked from reporting reviews"} · ${r.scope === "global" ? "all servers" : escapeHtml(r.guildName || r.guildId || "one server")}</div></div>${adminSessionCan(activeAdminSession,"tickets.blocks.manage")?`<button class="btn btn-ghost btn-small danger" data-unblock="${rows.indexOf(r)}">${icon("check")} Unblock</button>`:""}</div>`).join("") : `<div class="empty-state">${rows.length ? "No blocked users match these filters." : "Nobody is currently blocked."}</div>`;
        list.querySelectorAll("[data-unblock]").forEach(btn => btn.addEventListener("click", async () => {
            const r = rows[Number(btn.dataset.unblock)]; if (!r) return;
            if (!await DCModal.confirm(`Unblock ${r.username || r.userId} ${r.scope === "global" ? "on all servers" : "in " + (r.guildName || "this server")}?`, { title: "Unblock user", confirmLabel: "Unblock" })) return;
            btn.disabled = true;
            try { await adminApi("/admin/ticket-tool/blocked-users/unblock", { method: "POST", body: JSON.stringify({ kind: r.kind, scope: r.scope, userId: r.userId, guildId: r.guildId || "" }) }); await load(); }
            catch (e) { btn.disabled = false; await DCModal.alert(e.message, { title: "Could not unblock" }); }
        }));
    };
    async function load() {
        list.innerHTML = loadingBlock();
        try { rows = (await adminApi("/admin/ticket-tool/blocked-users")).blocked || []; paintRows(); }
        catch (e) { list.innerHTML = `<div class="empty-state">Could not load blocked users: ${escapeHtml(e.message)}</div>`; }
    }
    document.getElementById("admin-blocked-refresh")?.addEventListener("click", load);
    document.getElementById("admin-blocked-search")?.addEventListener("input", e => { q = e.target.value; paintRows(); });
    document.getElementById("admin-blocked-filter")?.addEventListener("change", e => { filter = e.target.value; paintRows(); });
    void load();
}
function wireAdminRestrictions() {
    const addBtn = document.getElementById("admin-restrict-add");
    const list = document.getElementById("admin-restrictions-list");
    if (!addBtn || !list || addBtn.dataset.wired === "1") return;
    addBtn.dataset.wired = "1";
    const paint = async () => {
        try {
            const d = await adminApi("/admin/restrictions");
            const profiles = d.profiles || {};
            const rows = [
                ...Object.entries(d.users || {}).map(([id, r]) => ({ id, scope: "user", row: r })),
                ...Object.entries(d.owners || {}).map(([id, r]) => ({ id, scope: "owner", row: r })),
            ];
            list.innerHTML = rows.length ? rows.map(x => {
                const p = profiles[x.id] || {};
                return `<div class="config-row">
                  <span class="config-row-label" style="display:flex;align-items:center;gap:8px;min-width:0">
                    <img src="${escapeHtml(p.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png")}" alt="" style="width:28px;height:28px;border-radius:50%;flex:0 0 28px">
                    <span style="min-width:0"><strong>${escapeHtml(p.displayName || x.id)}</strong><div class="field-hint">${escapeHtml(x.scope === "owner" ? "All servers they own" : "This user")} · ${escapeHtml(x.row?.reason || "No reason")}</div></span>
                  </span>
                  <button class="btn btn-ghost btn-small danger" data-remove-restriction-scope="${x.scope}" data-remove-restriction-id="${x.id}">${icon("trash")} Remove</button>
                </div>`;
            }).join("") : `<div class="empty-state">No active restrictions.</div>`;
            list.querySelectorAll("[data-remove-restriction-id]").forEach(btn => btn.addEventListener("click", async () => {
                try { await adminApi(`/admin/restrictions/${btn.dataset.removeRestrictionScope}/${btn.dataset.removeRestrictionId}`, { method: "DELETE" }); await paint(); }
                catch (e) { await DCModal.alert(e.message, { title: "Couldn't remove restriction" }); }
            }));
        } catch (e) { list.innerHTML = `<div class="empty-state">Couldn't load restrictions: ${escapeHtml(e.message)}</div>`; }
    };
    addBtn.addEventListener("click", async () => {
        const userId = document.getElementById("admin-restrict-userid")?.value.trim();
        const scope = document.getElementById("admin-restrict-scope")?.value || "user";
        const reason = document.getElementById("admin-restrict-reason")?.value.trim() || "";
        if (!userId) return;
        try {
            await adminApi("/admin/restrictions", { method: "POST", body: JSON.stringify({ userId, scope, reason }) });
            document.getElementById("admin-restrict-userid").value = "";
            document.getElementById("admin-restrict-reason").value = "";
            await paint();
        } catch (e) { await DCModal.alert(e.message, { title: "Couldn't add restriction" }); }
    });
    void paint();
}
const ADMIN_PERMISSION_UI = [
  ["accounts","Administrator accounts",["accounts.view","accounts.create","accounts.edit","accounts.password","accounts.enable","accounts.disable","accounts.promote","accounts.delete"]],
  ["ranks","Rank hierarchy",["ranks.view","ranks.manage"]],
  ["audit","Audit logs",["audit.view"]],
  ["updates","Updates and notifications",["updates.view","updates.manage","updates.publish","updates.dm.public","updates.dm.admin"]],
  ["docs","Documentation and diagnostics",["docs.view","docs.errors.view","docs.translations.view","docs.translations.manage","docs.assistant"]],
  ["codes","Redeem codes",["codes.view","codes.create","codes.edit","codes.delete"]],
  ["analytics","Analytics and languages",["analytics.website","analytics.languages","languages.manage"]],
  ["settings","Runtime settings",["settings.view","settings.manage"]],
  ["servers","Discord server management",["guilds.view","guilds.manage"]],
  ["announcements","Announcements",["announcements.create","announcements.attach","announcements.publish","announcements.discord","announcements.dm","announcements.email"]],
  ["moderation","Moderation cases",["moderation.view","moderation.remove"]],
  ["restrictions","User restrictions",["restrictions.view","restrictions.create","restrictions.delete"]],
  ["modules","Modules and logs",["modules.reorder","logs.search"]],
  ["directory","User and Discord directory",["directory.view","directory.integrations.manage","users.lookup","contact.view","contact.reply","contact.close"]],
  ["ai","AI diagnostics",["ai.errors.view"]],
  ["ticketTool","Ticket Tool",["tickets.view","tickets.attachments.view","tickets.transcripts.issue","tickets.transcripts.view","tickets.transcripts.invalidate","tickets.reviews.view","tickets.reviews.manage","tickets.reports.view","tickets.reports.manage","tickets.blocks.view","tickets.blocks.manage","tickets.sharing.manage","tickets.share-links.view"]],
  ["roleSync","Official Discord role sync",["roles.sync.view","roles.sync.server","roles.sync.enable","roles.sync.manage","roles.sync.run"]]
];
function adminRankHasPermission(permissions,permission) {
    const values=Array.isArray(permissions)?permissions:[];
    if(values.includes("*")||values.includes(permission))return true;
    const legacy={"accounts.edit":["accounts.password","accounts.enable","accounts.disable"],"updates.admin":["updates.view","updates.manage","updates.publish","updates.dm.public","updates.dm.admin"],"docs.admin":["docs.view","docs.errors.view","docs.translations.view","docs.translations.manage","docs.assistant"],"codes.manage":["codes.view","codes.create","codes.edit","codes.delete"],"analytics.view":["analytics.website","analytics.languages"],"roles.manage":["roles.sync.view","roles.sync.server","roles.sync.enable","roles.sync.manage","roles.sync.run"],"settings.manage":["settings.view","settings.manage"],"guilds.manage":["guilds.view","guilds.manage"]};
    return Object.entries(legacy).some(([old,keys])=>values.includes(old)&&keys.includes(permission));
}
function adminSessionCan(session, permission) {
    if(session?.isOwner||session?.permissions?.includes("*")||session?.permissions?.includes(permission))return true;
    const legacy={ "accounts.view":["accounts.create","accounts.edit","accounts.password","accounts.enable","accounts.disable","accounts.promote","accounts.delete","ranks.manage"],
      "codes.view":["codes.manage","codes.create","codes.edit","codes.delete"],"codes.create":["codes.manage"],"codes.edit":["codes.manage"],"codes.delete":["codes.manage"],
      "roles.sync.view":["roles.sync.manage","roles.sync.server","roles.sync.enable","roles.sync.run","roles.manage"],"roles.sync.server":["roles.manage"],"roles.sync.enable":["roles.manage"],
      "updates.view":["updates.admin"],"updates.manage":["updates.admin"],"updates.publish":["updates.admin"],"updates.dm.public":["updates.admin"],"updates.dm.admin":["updates.admin"],
      "docs.view":["docs.admin"],"docs.errors.view":["docs.admin"],"docs.translations.view":["docs.admin"],"docs.translations.manage":["docs.admin"],"docs.assistant":["docs.admin"],
      "analytics.website":["analytics.view"],"analytics.languages":["analytics.view"],"roles.sync.manage":["roles.manage"],"roles.sync.run":["roles.manage"],
      "settings.view":["settings.manage"],"guilds.view":["guilds.manage"],"tickets.reviews.view":["tickets.reviews.manage"],"tickets.reports.view":["tickets.reports.manage"],"tickets.transcripts.view":["tickets.transcripts.invalidate"],"tickets.blocks.view":["tickets.blocks.manage"],"moderation.view":["moderation.remove"],"restrictions.view":["restrictions.create","restrictions.delete"],"contact.view":["contact.reply","contact.close"],"directory.integrations.manage":["directory.view"],"accounts.password":["accounts.edit"],"accounts.enable":["accounts.edit"],"accounts.disable":["accounts.edit"] };
    return (legacy[permission]||[]).some(p=>session?.permissions?.includes(p));
}
async function paintAdminAdminsList(session={}) {
    const slot=document.getElementById("admin-admins-list"), addBtn=document.getElementById("admin-add-btn"), errEl=document.getElementById("admin-add-error");
    if(!slot)return;
    if(addBtn && !addBtn.dataset.bound){addBtn.dataset.bound="1";addBtn.addEventListener("click",async()=>{
        const userId=document.getElementById("admin-add-userid")?.value.trim(),username=document.getElementById("admin-add-username")?.value.trim(),password=document.getElementById("admin-add-password")?.value,rankId="lowest";
        if(errEl)errEl.style.display="none";
        try{await adminApi("/admin/admins",{method:"POST",body:JSON.stringify({userId,username,password,rankId})});document.getElementById("admin-add-userid").value="";document.getElementById("admin-add-username").value="";document.getElementById("admin-add-password").value="";await paintAdminAdminsList(session);await paintAdminRoleSync(session);}
        catch(e){if(errEl){errEl.textContent=e.message;errEl.style.display="block";}else await DCModal.alert(e.message);}
    });}
    try{
      const data=await adminApi("/admin/admins"), profiles=data.profiles||{}, ranks=data.ranks||[], accounts=data.accounts||[];
      const rows=accounts.map(a=>{
        const p=profiles[a.discordUserId]||{},rank=ranks.find(r=>r.id===a.rankId)||{name:"Unknown"};
        const rankControl=adminSessionCan(session,"accounts.promote")
          ? `<select class="dc-select" data-admin-rank="${escapeHtml(a.id)}">${ranks.slice().sort((x,y)=>x.level-y.level).map(r=>`<option value="${escapeHtml(r.id)}" ${r.id===a.rankId?"selected":""}>${escapeHtml(r.name)}</option>`).join("")}</select>`
          : `<span class="field-hint">Rank: ${escapeHtml(rank.name)}</span>`;
        return `<div class="config-row" style="gap:10px;flex-wrap:wrap">
          <span class="config-row-label" style="display:flex;align-items:center;gap:8px;flex:1;min-width:220px">
            <img src="${escapeHtml(p.avatarUrl||"https://cdn.discordapp.com/embed/avatars/0.png")}" alt="" style="width:28px;height:28px;border-radius:50%">
            <span><strong>${escapeHtml(a.username)}</strong><div class="field-hint">Discord: ${escapeHtml(a.discordUserId)} · Created ${escapeHtml(a.createdAt||"unknown")} · Last active ${escapeHtml(a.lastActiveAt||a.lastLoginAt||"Never")}</div></span>
          </span>
          ${rankControl}
          ${adminSessionCan(session,"accounts.password")?`<button class="btn btn-ghost btn-small" data-admin-password="${escapeHtml(a.id)}">Change password</button>`:""}
          ${adminSessionCan(session,a.enabled?"accounts.disable":"accounts.enable")?`<button class="btn btn-ghost btn-small" data-admin-toggle="${escapeHtml(a.id)}">${a.enabled?"Disable":"Enable"}</button>`:""}
          ${adminSessionCan(session,"accounts.delete")?`<button class="btn btn-ghost btn-small danger" data-admin-delete="${escapeHtml(a.id)}">${icon("trash")} Delete</button>`:""}
        </div>`;
      }).join("");
      slot.innerHTML=rows||`<div class="empty-state">No administrator accounts have been created yet.</div>`;
      slot.querySelectorAll("[data-admin-rank]").forEach(el=>el.addEventListener("change",async()=>{try{await adminApi(`/admin/admins/${el.dataset.adminRank}`,{method:"PATCH",body:JSON.stringify({rankId:el.value})});await paintAdminAdminsList(session);}catch(e){await DCModal.alert(e.message);await paintAdminAdminsList(session);}}));
      slot.querySelectorAll("[data-admin-password]").forEach(el=>el.addEventListener("click",async()=>{const password=prompt("Enter a new password (at least 12 characters). The password will not be displayed again:");if(password===null)return;try{await adminApi(`/admin/admins/${el.dataset.adminPassword}`,{method:"PATCH",body:JSON.stringify({password})});await DCModal.alert("Administrator password updated.",{title:"Password changed"});}catch(e){await DCModal.alert(e.message);}}));
      slot.querySelectorAll("[data-admin-toggle]").forEach(el=>el.addEventListener("click",async()=>{const a=accounts.find(x=>x.id===el.dataset.adminToggle);try{await adminApi(`/admin/admins/${a.id}`,{method:"PATCH",body:JSON.stringify({enabled:!a.enabled})});await paintAdminAdminsList(session);}catch(e){await DCModal.alert(e.message);}}));
      slot.querySelectorAll("[data-admin-delete]").forEach(el=>el.addEventListener("click",async()=>{if(!await DCModal.confirm("Permanently delete this administrator account?",{title:"Delete administrator",danger:true,confirmLabel:"Delete"}))return;try{await adminApi(`/admin/admins/${el.dataset.adminDelete}`,{method:"DELETE"});await paintAdminAdminsList(session);}catch(e){await DCModal.alert(e.message);}}));

      const rankCreate=document.getElementById("admin-rank-create");
      if(rankCreate?.parentElement)rankCreate.parentElement.style.display=adminSessionCan(session,"ranks.manage")?"":"none";
      const rankSlot=document.getElementById("admin-ranks-list");
      if(rankSlot){
        if(!adminSessionCan(session,"ranks.manage")){
          rankSlot.innerHTML=`<div class="field-hint">You do not have permission to manage rank hierarchy.</div>`;
        } else {
          const cards=ranks.slice().sort((a,b)=>b.level-a.level).map(r=>{
            const groups=ADMIN_PERMISSION_UI.map(([group,title,keys])=>`<div class="config-section" style="margin:8px 0;padding:10px"><strong>${escapeHtml(title)}</strong><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:7px;margin-top:8px">${keys.map(key=>`<label style="display:flex;align-items:center;gap:8px;font-size:13px"><input type="checkbox" data-rank-permission="${escapeHtml(key)}" ${adminRankHasPermission(r.permissions,key)?"checked":""}> <span>${escapeHtml(key)}</span></label>`).join("")}</div></div>`).join("");
            return `<div class="config-row" style="flex-wrap:wrap"><span><strong>${escapeHtml(r.name)}</strong><div class="field-hint">Level ${Number(r.level)||1} · ${r.permissions.length} permissions</div></span><button class="btn btn-ghost btn-small" data-rank-edit="${escapeHtml(r.id)}">Edit rank permissions</button><button class="btn btn-ghost btn-small danger" data-rank-delete="${escapeHtml(r.id)}">${icon("trash")} Delete</button></div>
              <div data-rank-editor="${escapeHtml(r.id)}" class="config-section" style="display:none;margin:8px 0 14px;padding:12px">
                <div class="field-row-inline" style="gap:8px;flex-wrap:wrap"><input data-rank-name value="${escapeHtml(r.name)}" maxlength="40" placeholder="Rank name" style="flex:1;min-width:180px"><label>Hierarchy level <input data-rank-level type="number" min="1" max="999" value="${Number(r.level)||1}" style="width:90px"></label></div>
                ${groups}
                <div class="field-row-inline" style="gap:8px"><button class="btn btn-primary btn-small" data-rank-save="${escapeHtml(r.id)}">Save rank</button><button class="btn btn-ghost btn-small" data-rank-cancel="${escapeHtml(r.id)}">Cancel</button></div>
              </div>`;
          }).join("");
          rankSlot.innerHTML=cards||`<div class="empty-state">No ranks are configured.</div>`;
          rankSlot.querySelectorAll("[data-rank-edit]").forEach(btn=>btn.addEventListener("click",()=>{const editor=rankSlot.querySelector(`[data-rank-editor="${CSS.escape(btn.dataset.rankEdit)}"]`);if(editor)editor.style.display=editor.style.display==="none"?"block":"none";}));
          rankSlot.querySelectorAll("[data-rank-cancel]").forEach(btn=>btn.addEventListener("click",()=>{const editor=rankSlot.querySelector(`[data-rank-editor="${CSS.escape(btn.dataset.rankCancel)}"]`);if(editor)editor.style.display="none";}));
          rankSlot.querySelectorAll("[data-rank-save]").forEach(btn=>btn.addEventListener("click",async()=>{
            const editor=rankSlot.querySelector(`[data-rank-editor="${CSS.escape(btn.dataset.rankSave)}"]`);if(!editor)return;
            const name=editor.querySelector("[data-rank-name]")?.value.trim(),level=Number(editor.querySelector("[data-rank-level]")?.value||1);
            const permissions=[...editor.querySelectorAll("[data-rank-permission]:checked")].map(x=>x.dataset.rankPermission);
            try{await adminApi(`/admin/ranks/${btn.dataset.rankSave}`,{method:"PUT",body:JSON.stringify({name,level,permissions})});await paintAdminAdminsList(session);}
            catch(e){await DCModal.alert(e.message);}
          }));
          rankSlot.querySelectorAll("[data-rank-delete]").forEach(btn=>btn.addEventListener("click",async()=>{if(!await DCModal.confirm("Delete this unused rank?",{title:"Delete rank",danger:true,confirmLabel:"Delete"}))return;try{await adminApi(`/admin/ranks/${btn.dataset.rankDelete}`,{method:"DELETE"});await paintAdminAdminsList(session);}catch(e){await DCModal.alert(e.message);}}));
          const createRank=document.getElementById("admin-rank-create");
          if(createRank&&!createRank.dataset.bound){createRank.dataset.bound="1";createRank.addEventListener("click",async()=>{const name=document.getElementById("admin-rank-name")?.value.trim();if(!name)return;try{await adminApi("/admin/ranks",{method:"POST",body:JSON.stringify({name,permissions:[]})});document.getElementById("admin-rank-name").value="";await paintAdminAdminsList(session);}catch(e){await DCModal.alert(e.message);}});}
        }
      }
    }catch(e){slot.innerHTML=`<div class="empty-state">Couldn't load administrator accounts: ${escapeHtml(e.message)}</div>`;}
}
async function paintAdminRoleSync(session={}) {
    const section=document.getElementById("admin-role-sync-section");
    if(!section)return;
    const canView=adminSessionCan(session,"roles.sync.view")||adminSessionCan(session,"roles.sync.server")||adminSessionCan(session,"roles.sync.manage")||adminSessionCan(session,"roles.sync.run");
    if(!canView){section.style.display="none";return;}
    const guildInput=document.getElementById("admin-role-sync-guild"),enabledInput=document.getElementById("admin-role-sync-enabled"),rankSlot=document.getElementById("admin-role-sync-ranks"),status=document.getElementById("admin-role-sync-status");
    const load=async()=>{
      try{
        const id=String(guildInput?.value||"").trim(),query=id?`?guildId=${encodeURIComponent(id)}`:"";
        const data=await adminApi(`/admin/official-role-sync${query}`);
        if(guildInput&&!guildInput.value)guildInput.value=data.guildId||"";
        if(guildInput)guildInput.disabled=!adminSessionCan(session,"roles.sync.server");
        if(enabledInput){enabledInput.checked=Boolean(data.enabled);enabledInput.disabled=!adminSessionCan(session,"roles.sync.enable");}
        const roles=data.roles||[],ranks=data.ranks||[],map=data.rankRoleMap||{};
        if(rankSlot)rankSlot.innerHTML=ranks.map(r=>`<div class="config-row" style="gap:10px;flex-wrap:wrap"><span style="flex:1;min-width:150px"><strong>${escapeHtml(r.name)}</strong><div class="field-hint">Level ${Number(r.level)||1}</div></span><select class="dc-select" data-role-rank="${escapeHtml(r.id)}" ${adminSessionCan(session,"roles.sync.manage")&&(session.isOwner||Number(r.level)<Number(session.rankLevel||0))?"":"disabled"}><option value="">No Discord role linked</option>${roles.map(role=>`<option value="${escapeHtml(role.id)}" ${map[r.id]===role.id?"selected":""} ${role.manageable?"":"disabled"}>${escapeHtml(role.name)}${role.manageable?"": " (not manageable by bot)"}</option>`).join("")}</select></div>`).join("")||`<div class="empty-state">Create an administrator rank first.</div>`;
        if(status)status.textContent=data.guild?`Connected to ${data.guild.name} · ${roles.length} roles found.`:(id?"The bot could not find this server. Check the ID and make sure NEXORIA is in it.":"Enter your official server ID and load its roles.");
      }catch(e){if(status)status.textContent=e.message; if(rankSlot)rankSlot.innerHTML=`<div class="empty-state">${escapeHtml(e.message)}</div>`;}
    };
    const loadBtn=document.getElementById("admin-role-sync-load");
    if(loadBtn){loadBtn.style.display=adminSessionCan(session,"roles.sync.view")||adminSessionCan(session,"roles.sync.server")?"":"none";if(!loadBtn.dataset.bound){loadBtn.dataset.bound="1";loadBtn.addEventListener("click",load);}}
    const saveBtn=document.getElementById("admin-role-sync-save");
    if(saveBtn){saveBtn.style.display=(adminSessionCan(session,"roles.sync.manage")||adminSessionCan(session,"roles.sync.server")||adminSessionCan(session,"roles.sync.enable"))?"":"none";if(!saveBtn.dataset.bound){saveBtn.dataset.bound="1";saveBtn.addEventListener("click",async()=>{
      const guildId=String(guildInput?.value||"").trim(),rankRoleMap={};
      rankSlot?.querySelectorAll("[data-role-rank]").forEach(el=>{if(el.value)rankRoleMap[el.dataset.roleRank]=el.value;});
      try{const result=await adminApi("/admin/official-role-sync",{method:"PUT",body:JSON.stringify({guildId,enabled:Boolean(enabledInput?.checked),rankRoleMap})});if(status)status.textContent=result.reconciliation?`Saved. Synced ${result.reconciliation.membersChecked} members: ${result.reconciliation.added} roles added, ${result.reconciliation.removed} removed, ${result.reconciliation.failed} failed.`:"Role sync settings saved.";await load();}
      catch(e){if(status)status.textContent=e.message;}
    });}}
    const runBtn=document.getElementById("admin-role-sync-run");
    if(runBtn){runBtn.style.display=adminSessionCan(session,"roles.sync.run")?"":"none";if(!runBtn.dataset.bound){runBtn.dataset.bound="1";runBtn.addEventListener("click",async()=>{
      if(!await DCModal.confirm("Reconcile all members in the configured official Discord server? Managed administrator rank roles will be removed from members who are not assigned that rank on the website.",{title:"Sync official server roles",confirmLabel:"Sync roles"}))return;
      try{const result=await adminApi("/admin/official-role-sync/run",{method:"POST"});if(status)status.textContent=`Checked ${result.membersChecked} members · ${result.added} roles added · ${result.removed} roles removed · ${result.failed} failed.`;}
      catch(e){if(status)status.textContent=e.message;}
    });}}
    await load();
}

async function openAdminTicketDetail(guildId, ticketId) {
    const root = document.getElementById("picker-panel-root");
    root.innerHTML = `
    <button class="btn btn-ghost btn-small" id="admin-ticket-back">${icon("arrow-left")} Back to Admin Panel</button>
    <div id="admin-ticket-detail-body" style="margin-top:16px">${loadingBlock("Loading ticket…")}</div>`;
    document.getElementById("admin-ticket-back")?.addEventListener("click", () => renderAdminPanel(root));
    const body = document.getElementById("admin-ticket-detail-body");
    try {
        const data = await adminApi(`/admin/guilds/${guildId}/tickets/${ticketId}`);
        paintAdminTicketDetail(body, guildId, ticketId, data);
        // Older tickets may predate historical profile snapshots. Hydrate any
        // missing people from the ticket-user endpoint so the admin view does
        // not fall back to "Unknown" when Discord can still resolve the ID.
        const hydrateIds = [
            !data.opener && (data.ticket?.openedById || data.ticket?.openedBy),
            !data.claimer && (data.ticket?.claimedById || data.ticket?.claimedBy),
            !data.closer && (data.ticket?.closedById || data.ticket?.closedBy),
            ...(Array.isArray(data.viewers) ? data.viewers.filter(v => v && v.userId && !v.displayName && !v.username).map(v => v.userId) : [])
        ].filter(Boolean).map(String).filter(id => /^\d+$/.test(id));
        if (hydrateIds.length) {
            const uniqueIds = [...new Set(hydrateIds)];
            const profiles = await Promise.all(uniqueIds.map(async uid => {
                try { const r = await adminApi(`/guilds/${guildId}/tickets/${ticketId}/user/${encodeURIComponent(uid)}`); return [uid, r?.profile || null]; }
                catch { return [uid, null]; }
            }));
            const byId = Object.fromEntries(profiles.filter(([, profile]) => profile).map(([uid, profile]) => [uid, profile]));
            const pick = (profile, id) => profile || (id ? byId[String(id)] || null : null);
            data.opener = pick(data.opener, data.ticket?.openedById || data.ticket?.openedBy);
            data.claimer = pick(data.claimer, data.ticket?.claimedById || data.ticket?.claimedBy);
            data.closer = pick(data.closer, data.ticket?.closedById || data.ticket?.closedBy);
            if (Array.isArray(data.viewers)) data.viewers = data.viewers.map(v => ({ ...v, ...(byId[String(v.userId)] || {}) }));
            paintAdminTicketDetail(body, guildId, ticketId, data);
        }
    }
    catch (e) {
        body.innerHTML = `<div class="empty-state"><i class="ti ti-alert-triangle glyph"></i>Couldn't load this ticket: ${escapeHtml(e.message)}</div>`;
    }
}
function userDisplayHtml(profile, fallbackId) {
    const name = profile?.displayName || profile?.username || fallbackId || "Unknown";
    const avatar = profile?.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png";
    const color = profile?.highestColoredRole?.color || profile?.authorColor || "";
    const style = color ? ` style="--user-role-color:${escapeHtml(color)}"` : "";
    const uid = profile?.userId || fallbackId || "";
    return `<button type="button" class="user-display user-display-clickable" data-ticket-user-id="${escapeHtml(uid)}"${style}><img class="user-display-avatar" src="${escapeHtml(avatar)}" alt="" onerror="this.onerror=null;this.src='https://cdn.discordapp.com/embed/avatars/0.png'"><span class="user-display-name">${escapeHtml(name)}</span></button>`;
}
function transcriptSafeFileName(value) {
    return String(value || "ticket").replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "ticket";
}
function transcriptPersonText(profile, fallbackId, fallbackName = "Unknown") {
    return profile?.displayName || profile?.username || fallbackName || fallbackId || "Unknown";
}
// ---------------------------------------------------------------------------
// Charts: shared parser + SVG renderer used by the chart nodes (builder preview) and the documentation cards.
// Data can be "1,2,3", "mon:4, tue:7", a JSON array/object, or whatever a wire/variable hands over.
// ---------------------------------------------------------------------------
function nexParseChartData(input, explicitLabels = "") {
    let items = [];
    const raw = typeof input === "string" ? input.trim() : input;
    const labelsList = String(explicitLabels || "").split(",").map(x => x.trim()).filter(Boolean);
    try {
        const parsed = typeof raw === "string" && /^[\[{]/.test(raw) ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed)) items = parsed.map((v, i) => (v && typeof v === "object") ? { label: String(v.label ?? v.name ?? v.x ?? i + 1), value: Number(v.value ?? v.y ?? 0), x: Number(v.x ?? i + 1) } : { label: String(i + 1), value: Number(v) });
        else if (parsed && typeof parsed === "object") items = Object.entries(parsed).map(([k, v]) => ({ label: k, value: Number(v) }));
        else if (typeof parsed === "string") {
            items = parsed.split(/[,;\n]+/).map(x => x.trim()).filter(Boolean).map((part, i) => {
                const m = part.match(/^(.*?)\s*[:=]\s*(-?\d+(?:[.,]\d+)?)$/);
                if (m) return { label: m[1], value: Number(m[2].replace(",", ".")) };
                return { label: String(i + 1), value: Number(part.replace(",", ".")) };
            });
        } else if (typeof parsed === "number") items = [{ label: "1", value: parsed }];
    } catch { items = []; }
    items = items.filter(it => Number.isFinite(it.value));
    if (labelsList.length) items.forEach((it, i) => { if (labelsList[i] !== undefined && (/^\d+$/.test(it.label) || !it.label)) it.label = labelsList[i]; });
    return items.slice(0, 60);
}
const NEX_CHART_COLORS = ["#8b5cf6", "#22d3ee", "#f472b6", "#fbbf24", "#34d399", "#60a5fa", "#fb923c", "#a78bfa"];
function nexChartSvg({ kind = "bar", data = [], width = 260, height = 150, max = 100, bins = 5 } = {}) {
    const W = width, H = height, pad = { l: 26, r: 8, t: 8, b: 20 };
    const fmt = n => Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : (Number.isInteger(n) ? String(n) : n.toFixed(1));
    const frame = inner => `<svg class="cc-chart-svg" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img">${inner}</svg>`;
    if (!data.length) return frame(`<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#8b90a8" font-size="11">No data yet</text>`);
    const vals = data.map(d => d.value), vMax = Math.max(...vals, 0), vMin = Math.min(...vals, 0);
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const yOf = v => pad.t + ih - ((v - vMin) / ((vMax - vMin) || 1)) * ih;
    const grid = () => [0, .5, 1].map(f => { const v = vMin + (vMax - vMin) * f, y = yOf(v); return `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,.08)"/><text x="${pad.l - 4}" y="${y + 3}" text-anchor="end" fill="#8b90a8" font-size="8">${fmt(v)}</text>`; }).join("");
    const xLabels = () => data.map((d, i) => { const x = pad.l + (iw / data.length) * (i + .5); return data.length <= 12 || i % Math.ceil(data.length / 12) === 0 ? `<text x="${x}" y="${H - 6}" text-anchor="middle" fill="#8b90a8" font-size="8">${String(d.label).slice(0, 6)}</text>` : ""; }).join("");
    if (kind === "bar" || kind === "histogram") {
        let items = data;
        if (kind === "histogram") {
            const n = Math.max(2, Math.min(20, Math.floor(bins) || 5)), lo = Math.min(...vals), hi = Math.max(...vals), step = ((hi - lo) / n) || 1;
            const counts = Array(n).fill(0); vals.forEach(v => { counts[Math.min(n - 1, Math.floor((v - lo) / step))]++; });
            items = counts.map((c, i) => ({ label: fmt(lo + step * i), value: c }));
        }
        const m = Math.max(...items.map(d => d.value), 1), bw = iw / items.length, gap = kind === "histogram" ? 1 : Math.min(8, bw * .25);
        const bars = items.map((d, i) => { const h = Math.max(1, (d.value / m) * ih), x = pad.l + bw * i + gap / 2; return `<rect x="${x}" y="${pad.t + ih - h}" width="${Math.max(2, bw - gap)}" height="${h}" rx="2" fill="${NEX_CHART_COLORS[(kind === "histogram" ? 0 : i) % NEX_CHART_COLORS.length]}"/>`; }).join("");
        const labels = items.map((d, i) => `<text x="${pad.l + bw * (i + .5)}" y="${H - 6}" text-anchor="middle" fill="#8b90a8" font-size="8">${String(d.label).slice(0, 6)}</text>`).join("");
        return frame(`<line x1="${pad.l}" x2="${pad.l}" y1="${pad.t}" y2="${pad.t + ih}" stroke="rgba(255,255,255,.15)"/><text x="${pad.l - 4}" y="${pad.t + 6}" text-anchor="end" fill="#8b90a8" font-size="8">${fmt(m)}</text>${bars}${labels}`);
    }
    if (kind === "line" || kind === "area" || kind === "sparkline") {
        const pts = data.map((d, i) => [pad.l + (iw / Math.max(1, data.length - 1)) * i, yOf(d.value)]);
        const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
        if (kind === "sparkline") { const sp = data.map((d, i) => [4 + ((W - 8) / Math.max(1, data.length - 1)) * i, 8 + (H - 16) - ((d.value - vMin) / ((vMax - vMin) || 1)) * (H - 16)]); return frame(`<path d="${sp.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ")}" fill="none" stroke="#22d3ee" stroke-width="2" stroke-linecap="round"/><circle cx="${sp[sp.length - 1][0]}" cy="${sp[sp.length - 1][1]}" r="3" fill="#22d3ee"/>`); }
        const area = kind === "area" ? `<path d="${line} L${pts[pts.length - 1][0]} ${pad.t + ih} L${pts[0][0]} ${pad.t + ih} Z" fill="rgba(139,92,246,.28)"/>` : "";
        return frame(`${grid()}${area}<path d="${line}" fill="none" stroke="#a78bfa" stroke-width="2" stroke-linejoin="round"/>${pts.map(p => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6" fill="#c4b5fd"/>`).join("")}${data.length <= 12 ? xLabels() : ""}`);
    }
    if (kind === "scatter") {
        const xs = data.map((d, i) => Number.isFinite(d.x) ? d.x : i + 1), xMin = Math.min(...xs), xMax = Math.max(...xs);
        return frame(`${grid()}${data.map((d, i) => `<circle cx="${pad.l + ((xs[i] - xMin) / ((xMax - xMin) || 1)) * iw}" cy="${yOf(d.value)}" r="3.4" fill="${NEX_CHART_COLORS[i % NEX_CHART_COLORS.length]}" fill-opacity=".85"/>`).join("")}`);
    }
    if (kind === "pie" || kind === "donut") {
        const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1, cx = 70, cy = H / 2, r = Math.min(H / 2 - 8, 56);
        let a0 = -Math.PI / 2; const arcs = data.map((d, i) => {
            const frac = Math.max(0, d.value) / total, a1 = a0 + frac * Math.PI * 2, large = frac > .5 ? 1 : 0;
            const p = (a, rad) => `${cx + Math.cos(a) * rad} ${cy + Math.sin(a) * rad}`;
            const inner = kind === "donut" ? r * .55 : 0;
            const path = frac >= .9999 ? `M${cx - r} ${cy} A${r} ${r} 0 1 1 ${cx + r} ${cy} A${r} ${r} 0 1 1 ${cx - r} ${cy}` : kind === "donut" ? `M${p(a0, r)} A${r} ${r} 0 ${large} 1 ${p(a1, r)} L${p(a1, inner)} A${inner} ${inner} 0 ${large} 0 ${p(a0, inner)} Z` : `M${cx} ${cy} L${p(a0, r)} A${r} ${r} 0 ${large} 1 ${p(a1, r)} Z`;
            a0 = a1; return `<path d="${path}" fill="${NEX_CHART_COLORS[i % NEX_CHART_COLORS.length]}" stroke="#0b0d1a" stroke-width="1"/>`;
        }).join("");
        const legend = data.slice(0, 7).map((d, i) => `<rect x="144" y="${14 + i * 17}" width="8" height="8" rx="2" fill="${NEX_CHART_COLORS[i % NEX_CHART_COLORS.length]}"/><text x="157" y="${22 + i * 17}" fill="#c3c7dc" font-size="9">${String(d.label).slice(0, 9)} ${Math.round(Math.max(0, d.value) / total * 100)}%</text>`).join("");
        return frame(`${arcs}${legend}`);
    }
    if (kind === "gauge") {
        const m = Number(max) || 100, v = Math.max(0, Math.min(m, vals[0])), frac = v / m, cx = W / 2, cy = H - 26, r = Math.min(W / 2 - 18, H - 48);
        const pt = (f, rad) => `${cx - Math.cos(Math.PI * f) * rad} ${cy - Math.sin(Math.PI * f) * rad}`;
        const col = frac > .66 ? "#34d399" : frac > .33 ? "#fbbf24" : "#f87171";
        return frame(`<path d="M${pt(0, r)} A${r} ${r} 0 0 1 ${pt(1, r)}" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="12" stroke-linecap="round"/><path d="M${pt(0, r)} A${r} ${r} 0 0 1 ${pt(frac, r)}" fill="none" stroke="${col}" stroke-width="12" stroke-linecap="round"/><text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="#fff" font-size="22" font-weight="800">${fmt(v)}</text><text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="#8b90a8" font-size="9">of ${fmt(m)} · ${Math.round(frac * 100)}%</text>`);
    }
    if (kind === "radar") {
        const n = data.length, cx = W / 2, cy = H / 2 + 2, r = Math.min(H / 2 - 18, 52), m = Math.max(...vals, 1);
        const pt = (i, f) => { const a = -Math.PI / 2 + (Math.PI * 2 * i) / n; return [cx + Math.cos(a) * r * f, cy + Math.sin(a) * r * f]; };
        const rings = [.33, .66, 1].map(f => `<polygon points="${data.map((_, i) => pt(i, f).join(",")).join(" ")}" fill="none" stroke="rgba(255,255,255,.1)"/>`).join("");
        const axes = data.map((d, i) => { const [x, y] = pt(i, 1.2); return `<text x="${x}" y="${y + 3}" text-anchor="middle" fill="#8b90a8" font-size="8">${String(d.label).slice(0, 6)}</text>`; }).join("");
        return frame(`${rings}${axes}<polygon points="${data.map((d, i) => pt(i, Math.max(0, d.value) / m).join(",")).join(" ")}" fill="rgba(34,211,238,.25)" stroke="#22d3ee" stroke-width="1.6"/>`);
    }
    if (kind === "leaderboard") {
        const rows = data.map(d => ({ ...d })).sort((a, b) => b.value - a.value).slice(0, 6), top = Math.max(...rows.map(d => d.value), 1), rowH = Math.min(22, (H - 12) / rows.length), medal = ["#fbbf24", "#cbd5e1", "#fb923c"];
        return frame(rows.map((d, i) => { const y = 8 + i * rowH, bw = Math.max(2, (d.value / top) * (W - 120)); return `<circle cx="14" cy="${y + rowH / 2 - 1}" r="8" fill="${medal[i] || "rgba(139,92,246,.35)"}"/><text x="14" y="${y + rowH / 2 + 2}" text-anchor="middle" font-size="9" font-weight="700" fill="${i < 3 ? "#0b0d1a" : "#e6e8f5"}">${i + 1}</text><text x="28" y="${y + rowH / 2 + 2}" fill="#e6e8f5" font-size="9">${String(d.label).slice(0, 10)}</text><rect x="86" y="${y + 3}" width="${bw}" height="${Math.max(4, rowH - 9)}" rx="3" fill="${NEX_CHART_COLORS[i % NEX_CHART_COLORS.length]}"/><text x="${Math.min(W - 6, 90 + bw)}" y="${y + rowH / 2 + 2}" fill="#9aa0b8" font-size="8">${fmt(d.value)}</text>`; }).join(""));
    }
    if (kind === "table") {
        const rows = data.slice(0, 7), rowH = Math.min(20, (H - 24) / (rows.length + 1));
        return frame(`<rect x="6" y="4" width="${W - 12}" height="${rowH}" rx="4" fill="rgba(139,92,246,.25)"/><text x="12" y="${4 + rowH / 2 + 3}" fill="#e8defe" font-size="9" font-weight="700">Label</text><text x="${W - 12}" y="${4 + rowH / 2 + 3}" text-anchor="end" fill="#e8defe" font-size="9" font-weight="700">Value</text>` + rows.map((d, i) => { const y = 4 + rowH * (i + 1); return `${i % 2 ? "" : `<rect x="6" y="${y}" width="${W - 12}" height="${rowH}" fill="rgba(255,255,255,.04)"/>`}<text x="12" y="${y + rowH / 2 + 3}" fill="#c3c7dc" font-size="9">${String(d.label).slice(0, 16)}</text><text x="${W - 12}" y="${y + rowH / 2 + 3}" text-anchor="end" fill="#fff" font-size="9">${fmt(d.value)}</text>`; }).join(""));
    }
    if (kind === "progress") {
        const m = Number(max) || 100, rows = data.slice(0, 5), rowH = Math.min(30, (H - 10) / rows.length);
        return frame(rows.map((d, i) => { const y = 6 + i * rowH, frac = Math.max(0, Math.min(1, d.value / m)), col = frac > .66 ? "#34d399" : frac > .33 ? "#fbbf24" : "#f87171"; return `<text x="8" y="${y + 9}" fill="#c3c7dc" font-size="9">${String(d.label).slice(0, 14)}</text><text x="${W - 8}" y="${y + 9}" text-anchor="end" fill="#fff" font-size="9" font-weight="700">${Math.round(frac * 100)}%</text><rect x="8" y="${y + 13}" width="${W - 16}" height="7" rx="3.5" fill="rgba(255,255,255,.1)"/><rect x="8" y="${y + 13}" width="${Math.max(2, (W - 16) * frac)}" height="7" rx="3.5" fill="${col}"/>`; }).join(""));
    }
    return frame("");
}
window.DC = window.DC || {};
window.DC.parseChartData = nexParseChartData;
window.DC.chartSvg = nexChartSvg;
// ---------------------------------------------------------------------------
// Node cards + read-only graphs. Same markup/CSS as the Advanced command builder, used by the
// built-in command viewer and by the documentation so every node is shown exactly as it looks in the editor.
// ---------------------------------------------------------------------------
function nexWirePath(a, b) {
    const dx = Math.max(70, Math.abs(b.x - a.x) * 0.45);
    return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
}
function nexBezierPoint(a, b, dx, t) {
    const mt = 1 - t, x1 = a.x + dx, x2 = b.x - dx;
    return {
        x: mt*mt*mt*a.x + 3*mt*mt*t*x1 + 3*mt*t*t*x2 + t*t*t*b.x,
        y: mt*mt*mt*a.y + 3*mt*mt*t*a.y + 3*mt*t*t*b.y + t*t*t*b.y
    };
}
function nexRouteWire(a, b, rects, fromIdx, toIdx) {
    const list = rects.filter(Boolean);
    if (list.length > 70) return nexWirePath(a, b);
    const forward = b.x - a.x > 60;
    if (forward) {
        const dx = Math.max(70, Math.abs(b.x - a.x) * 0.45);
        let clear = true;
        for (let i = 1; i < 28 && clear; i++) {
            const pt = nexBezierPoint(a, b, dx, i / 28);
            clear = !rects.some((r, idx) => r && idx !== fromIdx && idx !== toIdx && pt.x > r.l - 8 && pt.x < r.r + 8 && pt.y > r.t - 8 && pt.y < r.b + 8);
        }
        if (clear) return nexWirePath(a, b);
    }
    const PAD = 18, STUB = PAD + 10, RADIUS = 10, BEND = 60;
    const inf = list.map(r => ({ l: r.l - PAD, t: r.t - PAD, r: r.r + PAD, b: r.b + PAD }));
    const inside = (x, y) => inf.some(r => x > r.l + 0.01 && x < r.r - 0.01 && y > r.t + 0.01 && y < r.b - 0.01);
    const s0 = { x: a.x + STUB, y: a.y }, e0 = { x: b.x - STUB, y: b.y };
    if (inside(s0.x, s0.y) || inside(e0.x, e0.y)) return nexWirePath(a, b);
    const uniq = arr => [...new Set(arr.map(v => Math.round(v * 10) / 10))].sort((p, q) => p - q);
    const xs = uniq([s0.x, e0.x, (s0.x + e0.x) / 2, ...inf.flatMap(r => [r.l, r.r])]);
    const ys = uniq([s0.y, e0.y, (s0.y + e0.y) / 2, ...inf.flatMap(r => [r.t, r.b])]);
    const nx = xs.length, ny = ys.length;
    if (nx * ny > 9000) return nexWirePath(a, b);
    const ok = new Uint8Array(nx * ny);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) ok[iy * nx + ix] = inside(xs[ix], ys[iy]) ? 0 : 1;
    const sx = xs.indexOf(Math.round(s0.x * 10) / 10), sy = ys.indexOf(Math.round(s0.y * 10) / 10);
    const ex = xs.indexOf(Math.round(e0.x * 10) / 10), ey = ys.indexOf(Math.round(e0.y * 10) / 10);
    if (sx < 0 || sy < 0 || ex < 0 || ey < 0) return nexWirePath(a, b);
    const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
    const total = nx * ny * 4;
    const dist = new Float64Array(total).fill(Infinity), prev = new Int32Array(total).fill(-1);
    const heap = [];
    const push = (c, st) => { heap.push([c, st]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2*i+1, r = l+1, m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const startState = (sy * nx + sx) * 4;
    dist[startState] = 0; push(0, startState);
    let goal = -1, bestGoal = Infinity;
    while (heap.length) {
        const [c, st] = pop();
        if (c >= bestGoal) break;
        if (c > dist[st]) continue;
        const d = st & 3, cell = st >> 2, ix = cell % nx, iy = (cell / nx) | 0;
        if (ix === ex && iy === ey) {
            // Reaching the end stub from any side is fine; entering the port from the side costs one extra bend.
            const total = c + (d !== 0 ? BEND : 0);
            if (total < bestGoal) { bestGoal = total; goal = st; }
            continue;
        }
        for (let nd = 0; nd < 4; nd++) {
            if (nd === ((d + 2) & 3)) continue;
            const jx = ix + DX[nd], jy = iy + DY[nd];
            if (jx < 0 || jy < 0 || jx >= nx || jy >= ny || !ok[jy * nx + jx]) continue;
            const mx = (xs[ix] + xs[jx]) / 2, my = (ys[iy] + ys[jy]) / 2;
            if (inside(mx, my)) continue;
            const step = Math.abs(xs[jx] - xs[ix]) + Math.abs(ys[jy] - ys[iy]);
            const nc = c + step + (nd !== d ? BEND : 0);
            const ns = (jy * nx + jx) * 4 + nd;
            if (nc < dist[ns]) { dist[ns] = nc; prev[ns] = st; push(nc, ns); }
        }
    }
    if (goal < 0) return nexWirePath(a, b);
    const pts = [];
    for (let st = goal; st >= 0; st = prev[st]) { const cell = st >> 2; pts.push({ x: xs[cell % nx], y: ys[(cell / nx) | 0] }); }
    pts.reverse();
    const poly = [a, ...pts, b].filter((pt, i, arr) => i === 0 || Math.abs(pt.x - arr[i-1].x) > 0.01 || Math.abs(pt.y - arr[i-1].y) > 0.01);
    const simple = poly.filter((pt, i, arr) => {
        if (i === 0 || i === arr.length - 1) return true;
        const p0 = arr[i-1], p1 = arr[i+1];
        return !((Math.abs(p0.x - pt.x) < 0.01 && Math.abs(pt.x - p1.x) < 0.01) || (Math.abs(p0.y - pt.y) < 0.01 && Math.abs(pt.y - p1.y) < 0.01));
    });
    let d = `M ${simple[0].x} ${simple[0].y}`;
    for (let i = 1; i < simple.length - 1; i++) {
        const p0 = simple[i-1], p1 = simple[i], p2 = simple[i+1];
        const l1 = Math.hypot(p1.x - p0.x, p1.y - p0.y), l2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const r = Math.min(RADIUS, l1 / 2, l2 / 2);
        const ax = p1.x - (p1.x - p0.x) / l1 * r, ay = p1.y - (p1.y - p0.y) / l1 * r;
        const bx = p1.x + (p2.x - p1.x) / l2 * r, by = p1.y + (p2.y - p1.y) / l2 * r;
        d += ` L ${ax} ${ay} Q ${p1.x} ${p1.y} ${bx} ${by}`;
    }
    const last = simple[simple.length - 1];
    return d + ` L ${last.x} ${last.y}`;
}

window.DC = window.DC || {};
window.DC.routeWire = nexRouteWire;
const NEX_FIELD_LABELS = {
    name: "Name", trigger: "Trigger", slash: "Slash command", triggerPrefix: "Prefix", scope: "Command scope", description: "Description",
    permissionMode: "Who can run", allowedRoles: "Allowed roles", event: "Event", field: "Event field", allow: "Allowed", deny: "Denied",
    reason: "Reason", permission: "Permission", value: "Value", condition: "Condition", words: "Words", pattern: "Pattern", days: "Account age",
    weights: "Branch weights", target: "Target", roleId: "Role", chance: "Chance", content: "Message", title: "Title", duration: "Duration",
    count: "Count", channelId: "Channel", min: "Min", max: "Max", seconds: "Seconds", color: "Colour", url: "URL", emoji: "Emoji",
    separator: "Separator", index: "Index", find: "Find", replace: "Replace with", digits: "Rounding", amount: "Amount", values: "Values",
    ms: "Wait", scopeType: "Scope type", argument: "Argument", variableName: "Variable", chartSource: "Data source", labels: "Labels", values: "Values", gaugeMax: "Gauge maximum", bins: "Bins", postToChannel: "Post in channel"
};
function nexFieldValue(key, v) {
    if (Array.isArray(v)) return v.map(x => String(x)).join(", ");
    if (typeof v === "boolean") return v ? "Yes" : "No";
    let t = String(v);
    if (key === "ms" && /^\d+$/.test(t)) t += " ms";
    return t.length > 90 ? t.slice(0, 87) + "…" : t;
}
function nexFieldRows(node) {
    const rows = [];
    if (node.type === "trigger" || node.type === "listenerTrigger") {
        const scopeText = node.scope && typeof node.scope === "object" ? String(node.scope.value) : String(node.scope || "");
        const slash = node.triggerType === "slash" || scopeText === "slash" || /^slash/i.test(scopeText) || String(node.slash || "").toLowerCase() === "yes" || scopeText === "Slash command";
        const trig = String(node.trigger || "");
        if (node.name) rows.push(["Command name", String(node.name)]);
        if (trig) rows.push(["Trigger", slash ? `/${trig.replace(/^\//, "")}` : `${node.triggerPrefix || "?"}${trig}`]);
        rows.push(["Slash command", slash ? "Yes" : "No"]);
        if (!slash && node.triggerPrefix) rows.push(["Prefix", String(node.triggerPrefix)]);
        if (node.type === "listenerTrigger" && node.event) rows.push(["Event", String(node.event)]);
        const scObj = node.scope && typeof node.scope === "object" ? node.scope : null;
        const sc = scObj ? scObj.value : (slash ? "Slash only" : node.scope === "both" ? "Prefix and slash" : "Prefix only");
        rows.push(["Command scope", sc, scObj?.options || ["Prefix only", "Slash only", "Prefix and slash"]]);
        return rows;
    }
    for (const [key, label] of Object.entries(NEX_FIELD_LABELS)) {
        if (key === "slash" || key === "triggerPrefix" || key === "scope") continue;
        const v = node[key];
        if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) continue;
        if (v && typeof v === "object" && !Array.isArray(v) && "value" in v) { rows.push([label, nexFieldValue(key, v.value), v.options || null]); continue; }
        rows.push([label, nexFieldValue(key, v)]);
    }
    return rows;
}
function nexNodeCardHtml(node, index, { metaFor, branchTypes = [], placed = true } = {}) {
    const meta = (metaFor && metaFor(node.type)) || { label: node.label || node.type || "Node", color: "violet", icon: "circle", help: "" };
    const isMeta = ["trigger", "listenerTrigger", "description", "permissions"].includes(node.type);
    const noInput = ["trigger", "listenerTrigger"].includes(node.type);
    const branch = branchTypes.includes(node.type);
    const ins = noInput ? "" : `<div class="cc-vs-port cc-vs-input" data-port-in="${index}" data-port-name="in" title="Input"></div>`;
    const outs = branch
        ? `<div class="cc-vs-port cc-vs-output cc-vs-output-true" data-port-out="${index}" data-port-name="true" title="True"></div><div class="cc-vs-port cc-vs-output cc-vs-output-false" data-port-out="${index}" data-port-name="false" title="False"></div>`
        : node.type === "stop" ? ""
        : node.type === "scopeInput" ? `<div class="cc-vs-port cc-vs-output cc-vs-output-scope" data-port-out="${index}" data-port-name="value" title="Value output"></div>`
        : `<div class="cc-vs-port cc-vs-output" data-port-out="${index}" data-port-name="out" title="Output"></div>`;
    const rows = Array.isArray(node.fields) ? node.fields : nexFieldRows(node);
    const body = rows.length
        ? rows.map(([l, v, opts]) => `<label class="cc-node-label">${escapeHtml(l)}</label>${Array.isArray(opts) && opts.length ? `<div class="cc-ro-field cc-ro-select" tabindex="0" role="button" aria-haspopup="listbox" data-options="${escapeHtml(JSON.stringify(opts))}" data-value="${escapeHtml(v)}"><span>${escapeHtml(v)}</span><i>▾</i></div>` : `<div class="cc-ro-field">${escapeHtml(v)}</div>`}`).join("")
        : `<div class="cc-ro-note">${escapeHtml(meta.help || "No extra settings. Connect it into the flow.")}</div>`;
    let chartHtml = "";
    if (String(node.type).startsWith("chart")) {
        const kind = String(node.type).replace(/^chart/, "").toLowerCase();
        const dataText = node.values && typeof node.values === "object" ? node.values.value : node.values;
        const labelsText = node.labels && typeof node.labels === "object" ? node.labels.value : node.labels;
        chartHtml = `<div class="cc-chart-preview">${nexChartSvg({ kind, data: nexParseChartData(dataText || "", labelsText || ""), max: Number(node.gaugeMax) || 100, bins: Number(node.bins) || 5 })}</div>`;
    }
    const pos = placed ? ` style="left:${Number(node.x) || 0}px;top:${Number(node.y) || 0}px"` : "";
    return `<div class="cc-vs-node cc-vs-${escapeHtml(meta.color || "violet")} ${isMeta ? "cc-vs-meta" : ""} nex-readonly-node" data-node="${index}" data-node-id="${escapeHtml(String(node.id || ""))}"${pos}>
        <div class="cc-vs-node-head"><span class="cc-vs-node-icon">${icon(meta.icon || "circle", 15)}</span><strong>${escapeHtml(meta.label || node.type)}</strong><span class="cc-vs-node-number">${index + 1}</span></div>
        ${ins}${outs}<div class="cc-vs-node-body">${body}${chartHtml}</div></div>`;
}
// Read-only graph with pan / zoom / fit, drawn with the same wire routing as the editor.
function nexMountGraph(host, { nodes, connections = [], metaFor, branchTypes = [], height = 420, wheelZoom = true } = {}) {
    if (!host) return null;
    const markerId = `nex-arrow-${Math.random().toString(36).slice(2, 8)}`;
    host.innerHTML = `<div class="cc-vs-workspace nex-graph" style="height:${height}px"><div class="cc-vs-grid"></div>
      <div class="cc-vs-canvas"><svg class="nex-graph-links"><defs><marker id="${markerId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8b5cf6"/></marker></defs></svg>
      ${nodes.map((n, i) => nexNodeCardHtml(n, i, { metaFor, branchTypes })).join("")}</div>
      <div class="nex-graph-tools"><button type="button" data-g="out" title="Zoom out">−</button><span data-g-zoom>100%</span><button type="button" data-g="in" title="Zoom in">+</button><button type="button" data-g="fit">Fit</button></div></div>`;
    const ws = host.querySelector(".nex-graph"), canvas = host.querySelector(".cc-vs-canvas"), svg = host.querySelector("svg.nex-graph-links"), label = host.querySelector("[data-g-zoom]");
    const els = [...canvas.querySelectorAll(".cc-vs-node")];
    let zoom = 1, panX = 0, panY = 0, drag = null;
    const idIndex = new Map(nodes.map((n, i) => [String(n.id), i]));
    const apply = () => { canvas.style.transform = `translate(${panX}px,${panY}px) scale(${zoom})`; if (label) label.textContent = `${Math.round(zoom * 100)}%`; };
    const portPoint = el => { const pr = el.getBoundingClientRect(), cr = canvas.getBoundingClientRect(); return { x: (pr.left + pr.width / 2 - cr.left) / zoom, y: (pr.top + pr.height / 2 - cr.top) / zoom }; };
    const rects = () => els.map(el => { const n = nodes[+el.dataset.node]; return { l: n.x || 0, t: n.y || 0, r: (n.x || 0) + el.offsetWidth, b: (n.y || 0) + el.offsetHeight }; });
    const draw = () => {
        svg.querySelectorAll("path.cc-vs-wire").forEach(p => p.remove());
        const rs = rects();
        connections.forEach(c => {
            const fi = idIndex.get(String(c.from)), ti = idIndex.get(String(c.to));
            if (fi === undefined || ti === undefined) return;
            const fromName = c.fromPort || (branchTypes.includes(nodes[fi].type) ? "true" : (nodes[fi].type === "scopeInput" ? "value" : "out"));
            const fo = canvas.querySelector(`[data-port-out="${fi}"][data-port-name="${fromName}"]`) || canvas.querySelector(`[data-port-out="${fi}"]`);
            const tiEl = canvas.querySelector(`[data-port-in="${ti}"]`);
            if (!fo || !tiEl) return;
            const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
            path.setAttribute("d", nexRouteWire(portPoint(fo), portPoint(tiEl), rs, fi, ti));
            path.setAttribute("class", "cc-vs-wire");
            path.setAttribute("marker-end", `url(#${markerId})`);
            svg.appendChild(path);
        });
    };
    const fit = () => {
        const W = ws.clientWidth, H = ws.clientHeight;
        if (!W || !H || !els.length) return;
        const rs = rects();
        const minX = Math.min(...rs.map(r => r.l)), minY = Math.min(...rs.map(r => r.t)), maxX = Math.max(...rs.map(r => r.r)), maxY = Math.max(...rs.map(r => r.b));
        const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
        zoom = Math.max(0.25, Math.min(1, (W - 60) / bw, (H - 60) / bh));
        panX = (W - bw * zoom) / 2 - minX * zoom; panY = (H - bh * zoom) / 2 - minY * zoom;
        apply(); draw();
    };
    const zoomBy = (f, cx = ws.clientWidth / 2, cy = ws.clientHeight / 2) => {
        const next = Math.min(2.5, Math.max(0.2, zoom * f)), k = next / zoom;
        panX = cx - (cx - panX) * k; panY = cy - (cy - panY) * k; zoom = next; apply(); draw();
    };
    ws.querySelector(".nex-graph-tools").addEventListener("click", e => { const g = e.target.closest("[data-g]")?.dataset.g; if (g === "in") zoomBy(1.2); else if (g === "out") zoomBy(1 / 1.2); else if (g === "fit") fit(); });
    // wheelZoom: true = scroll to zoom; "hold" = zoom only while the mouse button is held (or Ctrl/Cmd) so the page can still scroll.
    if (wheelZoom) ws.addEventListener("wheel", e => {
        if (wheelZoom === "hold" && !drag && !e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const r = ws.getBoundingClientRect();
        zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    ws.addEventListener("dragstart", e => e.preventDefault());
    ws.addEventListener("selectstart", e => e.preventDefault());
    ws.addEventListener("pointerdown", e => { if (e.button !== 0 || e.target.closest(".nex-graph-tools,.cc-ro-select")) return; e.preventDefault(); window.getSelection?.()?.removeAllRanges?.(); drag = { x: e.clientX - panX, y: e.clientY - panY }; ws.setPointerCapture(e.pointerId); ws.classList.add("grabbing"); });
    ws.addEventListener("pointermove", e => { if (!drag) return; panX = e.clientX - drag.x; panY = e.clientY - drag.y; apply(); });
    const end = () => { drag = null; ws.classList.remove("grabbing"); };
    ws.addEventListener("pointerup", end); ws.addEventListener("pointercancel", end);
    let fitted = false;
    const tryFit = () => { if (ws.clientWidth > 0) { fit(); fitted = true; } };
    requestAnimationFrame(() => { tryFit(); if (!fitted && typeof ResizeObserver !== "undefined") { const ro = new ResizeObserver(() => { if (ws.clientWidth > 0) { ro.disconnect(); fit(); } }); ro.observe(ws); } });
    return { fit, draw };
}
function nexDocsMetaFor(bundle) {
    const map = new Map((bundle?.nodes || []).map(n => [n.type, n]));
    return type => map.get(type) || null;
}
window.DC.mountNodeGraph = nexMountGraph;
window.DC.nodeCardHtml = nexNodeCardHtml;
// Documentation: every node as its exact editor card, grouped like the builder's palette.
function nexDocsNodeReferenceHtml(bundle) {
    const nodes = bundle?.nodes || [];
    if (!nodes.length) return "";
    const metaFor = nexDocsMetaFor(bundle);
    const branchTypes = nodes.filter(n => n.branch).map(n => n.type);
    const groups = (bundle.nodeGroupOrder || []).filter(g => nodes.some(n => n.group === g));
    const row = n => {
        const sample = { type: n.type, id: "node-1", ...(n.sample || {}) };
        const settings = nexFieldRows(sample).map(r => r[0]);
        const input = ["trigger", "listenerTrigger"].includes(n.type) ? "None, this node starts the flow" : "1 input";
        const outputs = n.branch ? "Two: <b class=\"docs-true\">True</b> and <b class=\"docs-false\">False</b>" : n.type === "stop" ? "None, it ends the flow" : n.type === "scopeInput" ? "1 value output" : "1 output";
        return `<div class="docs-node-row" id="docs-node-${escapeHtml(n.type)}"><div class="docs-node-card">${nexNodeCardHtml(sample, 0, { metaFor, branchTypes, placed: false })}</div>
          <div class="docs-node-info"><h5>${escapeHtml(n.label)} <span class="nex-assist-tag">${escapeHtml(n.group)}</span></h5><p>${escapeHtml(n.help)}</p>
          <ul class="docs-node-facts"><li><b>Input:</b> ${input}</li><li><b>Outputs:</b> ${outputs}</li><li><b>Settings on the node:</b> ${settings.length ? escapeHtml(settings.join(", ")) : "none, just connect it"}</li></ul></div></div>`;
    };
    return `<section class="settings-section-block docs-advanced-guide"><h4>${icon("settings")} The Advanced builder at a glance</h4>
      <p>Advanced commands are visual flows. Every card below is drawn exactly like the node inside the builder. Start with a Trigger and connect output ports (right side) to input ports (left side). Branch nodes split into True and False. Drag to pan, hold the mouse button (or Ctrl) and scroll to zoom, or use +/−. Hover a port to see what it does.</p>
      <div class="docs-graph-host" data-docs-graph="example"></div>
      <div class="docs-node-index">${groups.map(g => `<a href="#docs-group-${escapeHtml(g)}" data-docs-jump="docs-group-${escapeHtml(g)}">${escapeHtml(g)} <small>${nodes.filter(n => n.group === g).length}</small></a>`).join("")}</div></section>
      ${groups.map(g => `<section class="settings-section-block docs-node-group" id="docs-group-${escapeHtml(g)}"><h4>${escapeHtml(g)} nodes</h4><p>${escapeHtml(bundle.nodeGroupNotes?.[g] || "")}</p>${nodes.filter(n => n.group === g).map(row).join("")}</section>`).join("")}`;
}
function mountDocsNodeGraphs(root) {
    const bundle = docsBundleCache;
    root.querySelectorAll("[data-docs-graph]").forEach(host => {
        const metaFor = nexDocsMetaFor(bundle);
        const branchTypes = (bundle?.nodes || []).filter(n => n.branch).map(n => n.type);
        const S = t => (bundle?.nodes || []).find(n => n.type === t)?.sample || {};
        const nodes = [
            { id: "t", type: "trigger", x: 0, y: 60, ...S("trigger") },
            { id: "m", type: "message", x: 360, y: 60, ...S("message") },
            { id: "c", type: "ifCondition", x: 720, y: 60, ...S("ifCondition") },
            { id: "r", type: "addRole", x: 1080, y: 0, ...S("addRole") },
            { id: "p", type: "reply", x: 1080, y: 230, ...S("reply") }
        ];
        const connections = [{ from: "t", to: "m" }, { from: "m", to: "c" }, { from: "c", to: "r", fromPort: "true" }, { from: "c", to: "p", fromPort: "false" }];
        nexMountGraph(host, { nodes, connections, metaFor, branchTypes, height: 440, wheelZoom: "hold" });
    });
    root.querySelectorAll("[data-docs-jump]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); document.getElementById(a.dataset.docsJump)?.scrollIntoView({ behavior: "smooth", block: "start" }); }));
}
// ---------------------------------------------------------------------------
// Docs assistant: answers questions from the documentation bundle only (no AI service, no API key).
// It searches nodes, module/general sections and variables, and shows real node cards for node questions.
// ---------------------------------------------------------------------------
const NEX_STOP = new Set("a an the is are was were be been do does did can could should would will how what which who whom whose when where why to of in on at for from with by and or but if then than that this these those it its i me my you your we our us as about into out up down over under tell explain show give please there any some".split(" "));
const NEX_SYN = { mute: ["timeout"], timeout: ["mute"], unmute: ["removetimeout"], remove: ["delete"], delete: ["remove"], dm: ["direct", "message"], branch: ["condition", "if"], condition: ["if", "branch"], wait: ["delay"], delay: ["wait"], reaction: ["react"], ping: ["mention"], mention: ["ping"], verify: ["verification"], ticket: ["tickets"], log: ["logging"], logs: ["logging"] };
function nexStem(w) { return w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w; }
function nexTok(str, expand = false) {
    const spaced = String(str || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9.{}_]+/g, " ");
    const out = [];
    for (const raw of spaced.split(" ")) {
        const w = raw.replace(/^[{.]+|[}.]+$/g, "");
        if (!w || NEX_STOP.has(w)) continue;
        out.push(nexStem(w));
        if (expand && NEX_SYN[w]) for (const x of NEX_SYN[w]) out.push(nexStem(x));
    }
    return out;
}
let nexIndexCache = null;
function nexBuildIndex(bundle) {
    if (nexIndexCache && nexIndexCache.bundle === bundle) return nexIndexCache;
    const entries = [];
    const add = e => { e.tokens = nexTok(`${e.title} ${e.title} ${e.title} ${e.text}`); e.titleTokens = new Set(nexTok(e.title)); entries.push(e); };
    for (const d of bundle?.general || []) {
        add({ kind: "doc", docId: d.id, title: d.title, text: d.summary || "", doc: d });
        for (const s of d.sections || []) add({ kind: "section", docId: d.id, title: `${d.title} › ${s.heading}`, text: s.body || "", docTitle: d.title, heading: s.heading, body: s.body });
    }
    for (const m of bundle?.modules || []) {
        const id = m.moduleId || m.id;
        add({ kind: "doc", docId: id, title: m.title || id, text: m.summary || "", doc: m });
        for (const s of m.sections || []) add({ kind: "section", docId: id, title: `${m.title || id} › ${s.heading}`, text: s.body || "", docTitle: m.title || id, heading: s.heading, body: s.body });
    }
    for (const n of bundle?.nodes || []) add({ kind: "node", docId: "custom-commands", title: n.label, text: `${n.group} node ${n.help} ${n.type} ${Object.keys(n.sample || {}).join(" ")}`, node: n });
    for (const v of bundle?.variables || []) add({ kind: "variable", docId: v.moduleId || null, title: v.key || v.name || "", text: `${v.group || ""} variable ${v.description || ""}`, variable: v });
    const df = new Map();
    for (const e of entries) for (const t of new Set(e.tokens)) df.set(t, (df.get(t) || 0) + 1);
    nexIndexCache = { bundle, entries, df, N: entries.length };
    return nexIndexCache;
}
function nexSearch(index, query, kinds = null, limit = 5) {
    const q = [...new Set(nexTok(query, true))];
    if (!q.length) return [];
    const scored = [];
    for (const e of index.entries) {
        if (kinds && !kinds.includes(e.kind)) continue;
        let score = 0;
        const counts = new Map();
        for (const t of e.tokens) counts.set(t, (counts.get(t) || 0) + 1);
        for (const t of q) {
            const c = counts.get(t) || 0;
            if (!c) continue;
            const idf = Math.log(1 + index.N / (1 + (index.df.get(t) || 0)));
            score += idf * (1 + Math.log(c)) * (e.titleTokens.has(t) ? 2 : 1);
        }
        if (score > 0) scored.push({ e, score: score / Math.sqrt(1 + e.tokens.length / 40) });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}
function nexFindNodes(bundle, query) {
    const norm = " " + String(query || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9{}.]+/g, " ").replace(/\s+/g, " ").trim() + " ";
    const wordCount = norm.trim().split(" ").length;
    const hits = [];
    for (const n of bundle?.nodes || []) {
        const names = new Set([String(n.label || "").toLowerCase(), String(n.type || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()]);
        for (const name of names) {
            if (!name) continue;
            if (name.length <= 4 && !(norm.includes(" node ") || wordCount <= 3)) continue;
            if (norm.includes(" " + name + " ")) { hits.push({ n, len: name.length }); break; }
        }
    }
    hits.sort((a, b) => b.len - a.len);
    const picked = [];
    for (const h of hits) { if (!picked.some(p => p.label.toLowerCase().includes(h.n.label.toLowerCase()) && p.label.length > h.n.label.length)) picked.push(h.n); }
    return picked.slice(0, 3);
}
function nexNodeAnswerHtml(bundle, n, metaFor, branchTypes) {
    const sample = { type: n.type, id: "node-1", ...(n.sample || {}) };
    const settings = nexFieldRows(sample).map(r => r[0]);
    const input = ["trigger", "listenerTrigger"].includes(n.type) ? "none (it starts the flow)" : "1 input";
    const outputs = n.branch ? "True and False" : n.type === "stop" ? "none (it ends the flow)" : n.type === "scopeInput" ? "1 value output" : "1 output";
    const related = (bundle.nodes || []).filter(x => x.group === n.group && x.type !== n.type).slice(0, 5);
    return `<div class="nex-assist-node">${nexNodeCardHtml(sample, 0, { metaFor, branchTypes, placed: false })}</div>
      <p><strong>${escapeHtml(n.label)}</strong> <span class="nex-assist-tag">${escapeHtml(n.group)}</span><br>${escapeHtml(n.help)}</p>
      <ul><li><b>Input:</b> ${input}</li><li><b>Outputs:</b> ${outputs}</li>${settings.length ? `<li><b>Settings on the node:</b> ${escapeHtml(settings.join(", "))}</li>` : `<li><b>Settings:</b> none, just connect it.</li>`}</ul>
      <p class="nex-assist-note">${escapeHtml(bundle.nodeGroupNotes?.[n.group] || "")}</p>
      ${related.length ? `<div class="nex-assist-chips">${related.map(r => `<button type="button" data-ask="What does ${escapeHtml(r.label)} do?">${escapeHtml(r.label)}</button>`).join("")}</div>` : ""}`;
}
function nexFaqText(txt) {
    const lines = String(txt || "").split("\n"); const out = []; let list = [];
    const inline = t => escapeHtml(t).replace(/`([^`]+)`/g, "<code>$1</code>");
    const flush = () => { if (list.length) { out.push(`<ul>${list.map(li => `<li>${inline(li)}</li>`).join("")}</ul>`); list = []; } };
    let para = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; } };
    for (const line of lines) {
        if (/^\s*-\s+/.test(line)) { flushPara(); list.push(line.replace(/^\s*-\s+/, "")); }
        else if (!line.trim()) { flush(); flushPara(); }
        else { flush(); para.push(line.trim()); }
    }
    flush(); flushPara();
    return out.join("");
}
function nexFaqMatch(bundle, query) {
    const norm = " " + String(query || "").toLowerCase().replace(/[^a-z0-9{}.\- ]+/g, " ").replace(/\s+/g, " ").trim() + " ";
    const qTokens = new Set(nexTok(query, true));
    let best = null;
    for (const e of bundle?.faq || []) {
        let score = 0;
        for (const k of e.keywords || []) {
            const kw = String(k).toLowerCase();
            if (kw.length >= 3 && norm.includes(" " + kw + " ")) score += 3 + kw.split(" ").length;
            else if (kw.length >= 3 && norm.includes(kw)) score += 1.5;
            else for (const t of nexTok(kw)) if (qTokens.has(t)) score += 0.7;
        }
        for (const t of nexTok(e.title)) if (qTokens.has(t)) score += 1;
        if (!best || score > best.score) best = { e, score };
    }
    return best && best.score >= 3 ? best.e : null;
}
function nexFaqHtml(e) {
    return `<p><strong>${escapeHtml(e.title)}</strong></p>${nexFaqText(e.answer)}${(e.related || []).length ? `<div class="nex-assist-chips">${e.related.map(r => `<button type="button" data-ask="${escapeHtml(r)}">${escapeHtml(r)}</button>`).join("")}</div>` : ""}`;
}
function nexAnswer(bundle, query, { metaFor, branchTypes, canOpen }) {
    const q = String(query || "").trim();
    const index = nexBuildIndex(bundle);
    const lower = q.toLowerCase();
    const nodes = nexFindNodes(bundle, q);
    if (nodes.length) return nodes.map(n => nexNodeAnswerHtml(bundle, n, metaFor, branchTypes)).join("<hr>");
    const varMatch = q.match(/\{?([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)\}?/i);
    if (varMatch) {
        const key = varMatch[1].toLowerCase();
        const v = (bundle.variables || []).find(x => String(x.key || x.name || "").replace(/[{}]/g, "").toLowerCase() === key);
        if (v) return `<p><code>{${escapeHtml(key)}}</code> <span class="nex-assist-tag">${escapeHtml(v.group || "Variable")}</span></p><p>${escapeHtml(v.description || "")}</p><p class="nex-assist-note">Type it in any message or text field of a node and NEXORIA fills in the value when the command runs.</p>`;
    }
    const faq = nexFaqMatch(bundle, q);
    if (faq && !/^list\b/.test(lower)) return nexFaqHtml(faq);
    for (const g of bundle.nodeGroupOrder || []) {
        if (new RegExp(`\\b${g.toLowerCase()}\\b`).test(lower) && /node|nodes|list|which|what|available|have/.test(lower)) {
            const list = (bundle.nodes || []).filter(n => n.group === g);
            return `<p><strong>${escapeHtml(g)} nodes</strong><br>${escapeHtml(bundle.nodeGroupNotes?.[g] || "")}</p><div class="nex-assist-chips">${list.map(n => `<button type="button" data-ask="What does ${escapeHtml(n.label)} do?">${escapeHtml(n.label)}</button>`).join("")}</div>`;
        }
    }
    if (/(list|all|every|which).*(nodes)|what nodes/.test(lower)) {
        return `<p>The Advanced builder has ${(bundle.nodes || []).length} nodes in these groups. Ask about a group or a node by name.</p><div class="nex-assist-chips">${(bundle.nodeGroupOrder || []).map(g => `<button type="button" data-ask="List ${escapeHtml(g)} nodes">${escapeHtml(g)}</button>`).join("")}</div>`;
    }
    const found = nexSearch(index, q, ["section", "doc", "variable", "node"], 4);
    if (!found.length || found[0].score < 0.9) {
        return `<p>I couldn't find that in the documentation. Try asking about a node by name (for example <em>Send Embed</em> or <em>If Has Role</em>), a variable like <code>{user.mention}</code>, or a module such as verification, tickets or moderation.</p>
          <div class="nex-assist-chips">${["How do I connect nodes?", "What does Send Embed do?", "What does If Has Role do?", "List Moderation nodes"].map(x => `<button type="button" data-ask="${escapeHtml(x)}">${escapeHtml(x)}</button>`).join("")}</div>`;
    }
    const top = found.filter(f => f.score >= found[0].score * 0.45).slice(0, 3);
    const parts = top.map(({ e }) => {
        if (e.kind === "node") return nexNodeAnswerHtml(bundle, e.node, metaFor, branchTypes);
        if (e.kind === "variable") return `<p><code>{${escapeHtml(String(e.variable.key || "").replace(/[{}]/g, ""))}}</code> <span class="nex-assist-tag">${escapeHtml(e.variable.group || "Variable")}</span><br>${escapeHtml(e.variable.description || "")}</p>`;
        const body = String(e.kind === "doc" ? (e.doc.summary || "") : e.body || "");
        const open = canOpen && e.docId ? `<button type="button" class="nex-assist-open" data-open-doc="${escapeHtml(e.docId)}">Open page</button>` : "";
        return `<p><strong>${escapeHtml(e.title)}</strong><br>${escapeHtml(body.length > 420 ? body.slice(0, 417) + "…" : body)} ${open}</p>`;
    });
    return `<p class="nex-assist-note">Here is what the documentation says:</p>${parts.join("")}`;
}
// ---- Docs assistant window: draggable, resizable, saved layout, saved conversations (stored on the host) ----
const NEX_ASSIST_LAYOUT_KEY = "nex.docsAssistant.layout.v1";
function nexAssistReadLayout() { try { const v = JSON.parse(localStorage.getItem(NEX_ASSIST_LAYOUT_KEY) || "null"); return v && Number.isFinite(v.w) ? v : null; } catch { return null; } }
function nexAssistDefaultLayout() { const w = Math.min(400, window.innerWidth - 24), h = Math.min(580, window.innerHeight - 36); return { x: window.innerWidth - w - 18, y: window.innerHeight - h - 18, w, h }; }
function nexAssistClamp(l) {
    const w = Math.max(320, Math.min(l.w, window.innerWidth - 8)), h = Math.max(360, Math.min(l.h, window.innerHeight - 8));
    return { w, h, x: Math.max(4, Math.min(l.x, window.innerWidth - w - 4)), y: Math.max(4, Math.min(l.y, window.innerHeight - h - 4)) };
}
function nexAssistTranscript(title, messages) {
    const lines = [`NEXORIA docs assistant — ${title}`, `Exported ${new Date().toLocaleString()}`, ""];
    for (const m of messages) lines.push(`${m.role === "me" ? "You" : "Assistant"} (${new Date(m.at).toLocaleString()}):`, String(m.text || "").trim(), "");
    return lines.join("\n");
}
function openDocsAssistant({ onOpen = null, adminMode = false } = {}) {
    const existing = document.getElementById("nex-assist");
    if (existing) { existing.classList.remove("min"); existing.querySelector("input.nex-assist-q")?.focus(); return existing; }
    document.querySelectorAll("[data-docs-fab]").forEach(f => f.classList.add("hidden"));
    const session = getSession();
    const canSave = Boolean(session?.token || session?.user?.id);
    const el = document.createElement("section");
    el.id = "nex-assist"; el.className = "nex-assist"; el.setAttribute("aria-label", "Docs assistant");
    const help = CFG?.DISCORD_SUPPORT_URL || CFG?.DISCORD_SERVER_LINK || "";
    el.innerHTML = `
      <header class="nex-assist-head" data-drag-handle>
        <button type="button" class="nex-assist-iconbtn" data-a="side" title="Saved conversations">${icon("category-2", 16)}</button>
        <div class="nex-assist-title"><strong>Docs assistant</strong><small>${adminMode ? "ADMIN KNOWLEDGE SEARCH · Local PC catalog (no cloud AI configured)" : "PUBLIC DOCS SEARCH · Public documentation only"}${help ? ` · <a href="${escapeHtml(help)}" target="_blank" rel="noopener noreferrer">Need more help? Join our Discord</a>` : ""}</small></div>
        <button type="button" class="nex-assist-iconbtn nex-assist-save" data-a="savelayout" title="Save window position and size">${icon("check", 16)}<span>Save</span></button>
        <div class="nex-assist-menuwrap"><button type="button" class="nex-assist-iconbtn" data-a="menu" title="More">⋮</button>
          <div class="nex-assist-menu" hidden>
            <button type="button" data-m="download">${icon("download", 14)} Download transcript</button>
            <button type="button" data-m="new">${icon("plus", 14)} New conversation</button>
            <button type="button" data-m="delete">${icon("trash", 14)} Delete this conversation</button>
            <button type="button" data-m="deleteall">${icon("trash", 14)} Delete all conversations</button>
            <button type="button" data-m="resetlayout">${icon("refresh", 14)} Reset window layout</button>
          </div></div>
        <button type="button" class="nex-assist-iconbtn" data-a="min" title="Minimise">–</button>
        <button type="button" class="nex-assist-iconbtn" data-a="close" title="Close">×</button>
      </header>
      <div class="nex-assist-main">
        <aside class="nex-assist-side" hidden><div class="nex-assist-side-head"><strong>Conversations</strong><button type="button" class="btn btn-primary btn-small" data-a="new">+ New</button></div><div class="nex-assist-convlist" id="nex-assist-convlist"></div>${canSave ? "" : '<p class="nex-assist-note" style="padding:10px">Log in with Discord to keep conversations.</p>'}</aside>
        <div class="nex-assist-chat"><div class="nex-assist-body" id="nex-assist-log" aria-live="polite"></div>
          <form class="nex-assist-form" autocomplete="off"><input class="nex-assist-q" type="text" placeholder="Ask about a node, variable or module…" maxlength="300"><button type="submit" title="Send">${icon("arrow-right", 16)}</button></form></div>
      </div>
      ${["n", "s", "e", "w", "ne", "nw", "se", "sw"].map(d => `<i class="nex-assist-resize nex-assist-resize-${d}" data-resize="${d}"></i>`).join("")}`;
    document.body.appendChild(el);

    // ---- layout (drag / resize; only persisted when the Save button is pressed) ----
    let saved = nexAssistReadLayout();
    let layout = nexAssistClamp(saved || nexAssistDefaultLayout());
    const applyLayout = () => { Object.assign(el.style, { left: `${layout.x}px`, top: `${layout.y}px`, width: `${layout.w}px`, height: `${layout.h}px`, right: "auto", bottom: "auto" }); el.classList.toggle("wide", layout.w >= 620); };
    const layoutDirty = () => { const base = saved ? nexAssistClamp(saved) : nexAssistClamp(nexAssistDefaultLayout()); return ["x", "y", "w", "h"].some(k => Math.round(layout[k]) !== Math.round(base[k])); };
    const refreshSaveBtn = () => el.querySelector(".nex-assist-save").classList.toggle("dirty", layoutDirty());
    applyLayout(); refreshSaveBtn();
    let op = null;
    el.addEventListener("pointerdown", e => {
        const rz = e.target.closest("[data-resize]");
        const handle = e.target.closest("[data-drag-handle]");
        if (rz) op = { kind: "resize", dir: rz.dataset.resize, sx: e.clientX, sy: e.clientY, start: { ...layout } };
        else if (handle && !e.target.closest("button,a,.nex-assist-menu")) op = { kind: "move", sx: e.clientX, sy: e.clientY, start: { ...layout } };
        else return;
        e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add("dragging");
    });
    el.addEventListener("pointermove", e => {
        if (!op) return;
        const dx = e.clientX - op.sx, dy = e.clientY - op.sy, s = op.start;
        let n = { ...s };
        if (op.kind === "move") { n.x = s.x + dx; n.y = s.y + dy; }
        else {
            if (op.dir.includes("e")) n.w = s.w + dx;
            if (op.dir.includes("s")) n.h = s.h + dy;
            if (op.dir.includes("w")) { n.w = s.w - dx; n.x = s.x + dx; }
            if (op.dir.includes("n")) { n.h = s.h - dy; n.y = s.y + dy; }
            if (n.w < 320) { if (op.dir.includes("w")) n.x -= 320 - n.w; n.w = 320; }
            if (n.h < 360) { if (op.dir.includes("n")) n.y -= 360 - n.h; n.h = 360; }
        }
        layout = nexAssistClamp(n); applyLayout(); refreshSaveBtn();
    });
    const endOp = () => { op = null; el.classList.remove("dragging"); };
    el.addEventListener("pointerup", endOp); el.addEventListener("pointercancel", endOp);
    const onResize = () => { layout = nexAssistClamp(layout); applyLayout(); };
    window.addEventListener("resize", onResize);

    // ---- conversation state ----
    const log = el.querySelector("#nex-assist-log"), input = el.querySelector("input.nex-assist-q"), side = el.querySelector(".nex-assist-side"), convList = el.querySelector("#nex-assist-convlist");
    let bundle = null, convId = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, convTitle = "New conversation", messages = [], saveTimer = null, convs = [];
    const toast = msg => { const t = document.createElement("div"); t.className = "nex-assist-toast"; t.textContent = msg; el.appendChild(t); setTimeout(() => t.remove(), 1800); };
    const welcome = () => `<p>Hi! Ask me about any node, variable or module. For example:</p><div class="nex-assist-chips">${["What are nodes?", "What does Send Embed do?", "How do shared variables work?", "What is {user.mention}?", "List Logic nodes"].map(x => `<button type="button" data-ask="${escapeHtml(x)}">${escapeHtml(x)}</button>`).join("")}</div>`;
    const say = (cls, html, text = null, persist = true) => {
        const d = document.createElement("div"); d.className = `nex-assist-msg ${cls}`; d.innerHTML = html; log.appendChild(d); log.scrollTop = log.scrollHeight;
        if (persist) messages.push({ role: cls === "me" ? "me" : "bot", text: text ?? d.innerText, html: cls === "me" ? "" : html, at: new Date().toISOString() });
        return d;
    };
    async function refreshConvs() {
        if (!canSave) { convList.innerHTML = ""; return; }
        try { convs = (await api("/docs-assistant/conversations")).conversations || []; } catch { convs = []; }
        convList.innerHTML = convs.length ? convs.map(c => `<div class="nex-assist-conv ${c.id === convId ? "active" : ""}" data-conv="${escapeHtml(c.id)}"><div><strong>${escapeHtml(c.title)}</strong><small>${c.count} message${c.count === 1 ? "" : "s"} · ${escapeHtml(new Date(c.updatedAt).toLocaleString())}</small></div><button type="button" data-conv-del="${escapeHtml(c.id)}" title="Delete">${icon("trash", 13)}</button></div>`).join("") : '<p class="nex-assist-note" style="padding:10px">No saved conversations yet.</p>';
    }
    function queueSave() {
        if (!canSave || !messages.some(m => m.role === "me")) return;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(async () => { try { await api(`/docs-assistant/conversations/${encodeURIComponent(convId)}`, { method: "PUT", body: JSON.stringify({ title: convTitle, messages }) }); void refreshConvs(); } catch {} }, 500);
    }
    function startNew() { convId = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`; convTitle = "New conversation"; messages = []; log.innerHTML = ""; say("bot", welcome(), "Hi! Ask me about any node, variable or module.", false); void refreshConvs(); input.focus(); }
    async function loadConv(id) {
        try {
            const c = (await api(`/docs-assistant/conversations/${encodeURIComponent(id)}`)).conversation;
            convId = c.id; convTitle = c.title; messages = c.messages || []; log.innerHTML = "";
            for (const m of messages) { const d = document.createElement("div"); d.className = `nex-assist-msg ${m.role === "me" ? "me" : "bot"}`; d.innerHTML = m.role === "me" ? escapeHtml(m.text) : (m.html || escapeHtml(m.text)); log.appendChild(d); }
            log.scrollTop = log.scrollHeight; void refreshConvs();
        } catch (e) { toast(e.message || "Could not open it"); }
    }
    async function ask(text) {
        const q = String(text || "").trim(); if (!q) return;
        if (!messages.some(m => m.role === "me")) convTitle = q.slice(0, 48);
        say("me", escapeHtml(q), q);
        if (!bundle) { try { bundle = await loadDocumentationBundle(); } catch { bundle = docsBundleCache || {}; } }
        let html;
        if (adminMode) {
            try { const result=await adminApi("/admin/docs/assistant",{method:"POST",body:JSON.stringify({question:q})}); html=`<p>${escapeHtml(result.answer||"No local documentation match was found.").replace(/\n/g,"<br>")}</p><small class="nex-assist-note">Administrator knowledge · ${escapeHtml(result.engine||"local")}</small>`; }
            catch(e) { html=`<p>${escapeHtml(e?.payload?.error||"Administrator knowledge is unavailable. Re-authenticate in the documentation.")}</p><small class="nex-assist-note">${escapeHtml(e?.code||"NX-SEC-001")}</small>`; }
        } else html = nexAnswer(bundle, q, { metaFor: nexDocsMetaFor(bundle), branchTypes: (bundle.nodes || []).filter(n => n.branch).map(n => n.type), canOpen: typeof onOpen === "function" });
        say("bot", html);
        queueSave();
    }
    say("bot", welcome(), "Hi! Ask me about any node, variable or module.", false);

    // ---- header actions ----
    const menu = el.querySelector(".nex-assist-menu");
    const closeMenu = () => { menu.hidden = true; };
    const closeAll = () => { window.removeEventListener("resize", onResize); document.removeEventListener("pointerdown", outside, true); el.remove(); document.querySelectorAll("[data-docs-fab]").forEach(f => f.classList.remove("hidden")); };
    const outside = e => { if (!menu.hidden && !e.target.closest(".nex-assist-menuwrap")) closeMenu(); };
    document.addEventListener("pointerdown", outside, true);
    async function removeConversations(payload, label) {
        if (!await DCModal.confirmOver(label, { title: "Delete conversations", confirmLabel: "Delete", danger: true })) return false;
        try { await api("/docs-assistant/conversations/delete", { method: "POST", body: JSON.stringify(payload) }); return true; } catch (e) { await DCModal.alert(e.message || "Could not delete.", { title: "Delete failed" }); return false; }
    }
    el.addEventListener("click", async e => {
        const a = e.target.closest("[data-a]")?.dataset.a;
        if (a === "close") return closeAll();
        if (a === "min") { el.classList.toggle("min"); return; }
        if (a === "side") { side.hidden = !side.hidden; if (!side.hidden) void refreshConvs(); return; }
        if (a === "new") { startNew(); closeMenu(); return; }
        if (a === "menu") { menu.hidden = !menu.hidden; return; }
        if (a === "savelayout") { try { localStorage.setItem(NEX_ASSIST_LAYOUT_KEY, JSON.stringify(layout)); saved = { ...layout }; refreshSaveBtn(); toast("Window position and size saved"); } catch { toast("Could not save the layout"); } return; }
        const m = e.target.closest("[data-m]")?.dataset.m;
        if (m) {
            closeMenu();
            if (m === "download") { const blob = new Blob([nexAssistTranscript(convTitle, messages)], { type: "text/plain;charset=utf-8" }); saveBlobAs(blob, `nexoria-docs-assistant-${convTitle.replace(/[^a-z0-9]+/gi, "-").slice(0, 40) || "conversation"}.txt`); }
            else if (m === "new") startNew();
            else if (m === "delete") { if (canSave && messages.some(x => x.role === "me") && convs.some(c => c.id === convId)) { if (await removeConversations({ ids: [convId] }, "Delete this conversation from the host?")) startNew(); } else startNew(); }
            else if (m === "deleteall") { if (await removeConversations({ all: true }, "Delete ALL your saved docs conversations from the host? This cannot be undone.")) startNew(); }
            else if (m === "resetlayout") { try { localStorage.removeItem(NEX_ASSIST_LAYOUT_KEY); } catch {} saved = null; layout = nexAssistClamp(nexAssistDefaultLayout()); applyLayout(); refreshSaveBtn(); toast("Layout reset"); }
            return;
        }
        const del = e.target.closest("[data-conv-del]");
        if (del) { e.stopPropagation(); const id = del.dataset.convDel; if (await removeConversations({ ids: [id] }, "Delete this conversation?")) { if (id === convId) startNew(); else void refreshConvs(); } return; }
        const conv = e.target.closest("[data-conv]");
        if (conv) { void loadConv(conv.dataset.conv); return; }
        const chip = e.target.closest("[data-ask]");
        if (chip) { void ask(chip.dataset.ask); return; }
        const open = e.target.closest("[data-open-doc]");
        if (open && typeof onOpen === "function") onOpen(open.dataset.openDoc);
    });
    el.querySelector("form").addEventListener("submit", e => { e.preventDefault(); const v = input.value; input.value = ""; void ask(v); });
    el.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); el.classList.add("min"); } });
    input.focus();
    return el;
}
window.DC.openDocsAssistant = openDocsAssistant;
// Port hover labels (Input / Output / True / False), shared by the Advanced builder, the built-in viewer and the docs.
(function installPortTooltips() {
    let tipEl = null;
    const text = port => {
        const name = port.dataset.portName || "";
        if (port.hasAttribute("data-port-in")) return ["Input", "Receives the flow from the previous node. Connect an output port to it."];
        if (name === "true") return ["Output · True", "Runs the connected path when the condition is met."];
        if (name === "false") return ["Output · False", "Runs the connected path when the condition is NOT met."];
        if (name === "value") return ["Output · Value", "Gives a value to connect into another node's value input."];
        return ["Output", "Connect this to the input of the node that should run next."];
    };
    const hide = () => { tipEl?.remove(); tipEl = null; };
    document.addEventListener("pointerover", e => {
        const port = e.target.closest?.(".cc-vs-port");
        if (!port) return;
        port.removeAttribute("title");
        const [title, body] = text(port);
        hide();
        tipEl = document.createElement("div");
        tipEl.className = "nex-port-tip";
        tipEl.innerHTML = `<strong>${title}</strong><span>${body}</span>`;
        document.body.appendChild(tipEl);
        const r = port.getBoundingClientRect(), t = tipEl.getBoundingClientRect();
        let x = r.left + r.width / 2 - t.width / 2, y = r.top - t.height - 10;
        if (y < 8) y = r.bottom + 10;
        tipEl.style.left = `${Math.max(8, Math.min(window.innerWidth - t.width - 8, x))}px`;
        tipEl.style.top = `${y}px`;
    });
    document.addEventListener("pointerout", e => { if (e.target.closest?.(".cc-vs-port")) hide(); });
    document.addEventListener("pointerdown", hide, true);
})();
// ---------------------------------------------------------------------------
// Custom number steppers: every <input type="number"> gets − / + buttons (no native spinner) and still accepts typing.
// ---------------------------------------------------------------------------
function nexEnhanceNumberInput(input) {
    if (input.dataset.nxNum || input.closest(".nx-num") || input.dataset.noStepper !== undefined) return;
    input.dataset.nxNum = "1";
    const wrap = document.createElement("span");
    wrap.className = "nx-num";
    input.parentNode.insertBefore(wrap, input);
    const dec = document.createElement("button"), inc = document.createElement("button");
    dec.type = inc.type = "button"; dec.className = inc.className = "nx-num-btn"; dec.textContent = "−"; inc.textContent = "+";
    dec.setAttribute("aria-label", "Decrease"); inc.setAttribute("aria-label", "Increase"); dec.tabIndex = inc.tabIndex = -1;
    wrap.append(dec, input, inc);
    const step = () => { const v = Number(input.step); return Number.isFinite(v) && v > 0 ? v : 1; };
    const bump = dir => {
        if (input.disabled || input.readOnly) return;
        const dp = (String(step()).split(".")[1] || "").length;
        let v = Number(String(input.value).replace(",", ".")); if (!Number.isFinite(v)) v = Number(input.min) || 0;
        v = Math.round((v + dir * step()) * 10 ** dp) / 10 ** dp;
        if (input.min !== "" && v < Number(input.min)) v = Number(input.min);
        if (input.max !== "" && v > Number(input.max)) v = Number(input.max);
        input.value = String(v);
        input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    let timer = null, rep = null;
    const stop = () => { clearTimeout(timer); clearInterval(rep); };
    for (const [btn, dir] of [[dec, -1], [inc, 1]]) {
        btn.addEventListener("pointerdown", e => { e.preventDefault(); bump(dir); timer = setTimeout(() => { rep = setInterval(() => bump(dir), 70); }, 400); });
        for (const ev of ["pointerup", "pointerleave", "pointercancel"]) btn.addEventListener(ev, stop);
    }
    input.addEventListener("keydown", e => { if (e.key === "ArrowUp") { e.preventDefault(); bump(1); } else if (e.key === "ArrowDown") { e.preventDefault(); bump(-1); } });
    const sync = () => { wrap.classList.toggle("disabled", input.disabled); };
    sync(); new MutationObserver(sync).observe(input, { attributes: true, attributeFilter: ["disabled"] });
}
function nexEnhanceNumbers(root = document) { root.querySelectorAll?.('input[type="number"]:not([data-nx-num])').forEach(nexEnhanceNumberInput); }
try {
    new MutationObserver(muts => { for (const m of muts) for (const n of m.addedNodes) { if (n.nodeType !== 1) continue; if (n.matches?.('input[type="number"]')) nexEnhanceNumberInput(n); else nexEnhanceNumbers(n); } }).observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", () => nexEnhanceNumbers());
} catch {}
// Read-only dropdown fields on documentation node cards open a list of every choice (same choices as in the editor).
(function installRoSelectPopover() {
    let pop = null;
    const close = () => { pop?.remove(); pop = null; };
    const open = field => {
        close();
        let options = []; try { options = JSON.parse(field.dataset.options || "[]"); } catch {}
        if (!options.length) return;
        pop = document.createElement("div"); pop.className = "nex-ro-pop"; pop.setAttribute("role", "listbox");
        pop.innerHTML = options.map(o => `<div class="nex-ro-pop-item ${String(o) === field.dataset.value ? "sel" : ""}" role="option">${escapeHtml(String(o))}${String(o) === field.dataset.value ? "<b>✓</b>" : ""}</div>`).join("");
        document.body.appendChild(pop);
        const r = field.getBoundingClientRect(), pr = pop.getBoundingClientRect();
        pop.style.minWidth = `${r.width}px`;
        let top = r.bottom + 4; if (top + pr.height > window.innerHeight - 8) top = Math.max(8, r.top - pr.height - 4);
        pop.style.left = `${Math.max(8, Math.min(window.innerWidth - pr.width - 8, r.left))}px`; pop.style.top = `${top}px`;
        pop.addEventListener("click", e => { const it = e.target.closest(".nex-ro-pop-item"); if (!it) return; const val = it.firstChild.textContent; field.dataset.value = val; field.querySelector("span").textContent = val; close(); });
    };
    document.addEventListener("click", e => { const f = e.target.closest?.(".cc-ro-select"); if (f) { e.stopPropagation(); open(f); } else if (!e.target.closest?.(".nex-ro-pop")) close(); }, true);
    document.addEventListener("keydown", e => { if (e.key === "Escape") close(); if ((e.key === "Enter" || e.key === " ") && e.target?.classList?.contains("cc-ro-select")) { e.preventDefault(); open(e.target); } });
    window.addEventListener("scroll", close, true);
})();
// ---------------------------------------------------------------------------
// Role colours: any element tagged data-member-id gets the colour of that member's highest coloured role,
// any element tagged data-role-id gets that role's colour (Discord behaviour). Works for content added later too.
// ---------------------------------------------------------------------------
const nexColorCache = { members: new Map(), roles: new Map(), loadedGuilds: new Set() };
let nexColorTimer = null, nexColorBusy = false;
function nexColorTargetGuild(el) { return el.closest("[data-guild-id]")?.dataset.guildId || (typeof currentGuild !== "undefined" && currentGuild?.id) || ""; }
function scheduleNexColorize() { if (nexColorTimer) return; nexColorTimer = setTimeout(() => { nexColorTimer = null; void nexColorize(); }, 120); }
async function nexColorize() {
    if (nexColorBusy) { scheduleNexColorize(); return; }
    const session = typeof getSession === "function" ? getSession() : null;
    if (!session?.user?.id) return;
    const els = [...document.querySelectorAll("[data-member-id]:not([data-nx-colored]),[data-role-id]:not([data-nx-colored])")];
    if (!els.length) return;
    nexColorBusy = true;
    try {
        const byGuild = new Map();
        for (const el of els) { const g = nexColorTargetGuild(el); if (!g) continue; if (!byGuild.has(g)) byGuild.set(g, []); byGuild.get(g).push(el); }
        for (const [guildId, list] of byGuild) {
            const need = new Set();
            for (const el of list) { const id = el.dataset.memberId; if (id && !nexColorCache.members.has(`${guildId}:${id}`)) need.add(id); }
            const rolesMissing = list.some(el => el.dataset.roleId) && !nexColorCache.loadedGuilds.has(guildId);
            if (need.size || rolesMissing) {
                const ids = [...need].slice(0, 100);
                try {
                    const d = await api(`/guilds/${encodeURIComponent(guildId)}/colors?userId=${encodeURIComponent(session.user.id)}&members=${ids.join(",")}`);
                    for (const id of ids) nexColorCache.members.set(`${guildId}:${id}`, d.members?.[id] || null);
                    for (const [rid, col] of Object.entries(d.roles || {})) nexColorCache.roles.set(`${guildId}:${rid}`, col);
                    nexColorCache.loadedGuilds.add(guildId);
                } catch { for (const id of ids) nexColorCache.members.set(`${guildId}:${id}`, null); nexColorCache.loadedGuilds.add(guildId); }
            }
            for (const el of list) {
                const color = el.dataset.memberId ? nexColorCache.members.get(`${guildId}:${el.dataset.memberId}`) : nexColorCache.roles.get(`${guildId}:${el.dataset.roleId}`);
                if (color) el.style.color = color;
                el.dataset.nxColored = "1";
            }
        }
        if (document.querySelector("[data-member-id]:not([data-nx-colored]),[data-role-id]:not([data-nx-colored])")) scheduleNexColorize();
    } finally { nexColorBusy = false; }
}
try { new MutationObserver(scheduleNexColorize).observe(document.documentElement, { childList: true, subtree: true }); } catch {}
// ---------------------------------------------------------------------------
// Ticket attachments (vault): previews, zoom, downloads and transcript tokens
// ---------------------------------------------------------------------------
async function apiBlob(path, options = {}) {
    if (!CFG?.LOCAL_BOT_URL && !getBotTargets().length) await refreshPublicConfig();
    const targets = orderedBotTargets();
    if (!targets.length) throw Object.assign(new Error("Error: NX-DISCORD-001"),{code:"NX-DISCORD-001"});
    let lastError = null;
    for (const target of targets) {
        try {
            const storedAccessToken = localStorage.getItem(LS.token) || "";
            const headers = { "X-NEXORIA-SITE": "1", ...(storedAccessToken ? { "Authorization": `Bearer ${storedAccessToken}` } : {}), ...(options.headers || {}) };
            const r = await fetch(`${target.url}${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(60000) });
            if (!r.ok) { let payload={}; try { payload=await r.json(); } catch {} const msg=String(payload.error||payload.message||""); const errorCode=String(payload.errorCode||(r.status===401?"NX-AUTH-001":r.status===403?"NX-PERM-001":r.status===404?"NX-RESOURCE-001":r.status===429?"NX-DISCORD-002":r.status>=500?"NX-API-001":"NX-INPUT-001")); const err = new Error(`Error: ${errorCode}`); err.code=errorCode; err.originalMessage=msg; err.status = r.status; throw err; }
            return { blob: await r.blob(), name: decodeURIComponent(r.headers.get("X-Attachment-Name") || ""), kind: r.headers.get("X-Attachment-Kind") || "", wrapped: r.headers.get("X-Attachment-Wrapped") === "zip" };
        } catch (e) { lastError = e; if (e.status) throw e; }
    }
    throw Object.assign(new Error("Error: NX-DISCORD-001"),{code:"NX-DISCORD-001",originalMessage:lastError?.message||"Host connection failed"});
}
function formatBytes(n) { n = Number(n) || 0; return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`; }
function saveBlobAs(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name || "download"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function ticketAttachmentPath(ctx, attId, download = false) {
    const q = download ? "download=1" : "";
    if (ctx.mode === "admin") return { path: `/admin/guilds/${encodeURIComponent(ctx.guildId)}/tickets/${encodeURIComponent(ctx.ticketId)}/attachments/${encodeURIComponent(attId)}${q ? "?" + q : ""}`, headers: { "X-Admin-Token": getAdminToken() } };
    if (ctx.mode === "share") return { path: `/share/tickets/${encodeURIComponent(ctx.shareId)}/attachments/${encodeURIComponent(attId)}${q ? "?" + q : ""}`, headers: {} };
    const uid = encodeURIComponent(getSession()?.user?.id || "");
    return { path: `/guilds/${encodeURIComponent(ctx.guildId)}/tickets/${encodeURIComponent(ctx.ticketId)}/attachments/${encodeURIComponent(attId)}?requesterId=${uid}${q ? "&" + q : ""}`, headers: {} };
}
function ticketAttachmentsHtml(m) {
    const list = Array.isArray(m?.attachments) ? m.attachments : [];
    if (!list.length) return "";
    return `<div class="tk-attachments">${list.map(a => {
        const name = escapeHtml(a.name || "attachment");
        const isImg = a.kind === "image" || String(a.contentType || "").startsWith("image/");
        if (!a.id) return `<div class="tk-att tk-att-file"><span class="tk-att-ico">${icon("file-zip",18)}</span><span class="tk-att-meta"><b>${name}</b><small>Not archived on the host${a.url ? "" : ""}</small></span>${a.url ? `<a class="btn btn-ghost btn-small" href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer">Open original</a>` : ""}</div>`;
        if (isImg) return `<div class="tk-att tk-att-image" data-att-id="${escapeHtml(a.id)}" data-att-name="${name}"><button type="button" class="tk-att-thumb" data-att-open title="Click to preview and zoom"><span class="tk-att-loading">${icon("photo",22)}<small>${name}</small></span></button><div class="tk-att-bar"><span title="${name}">${name}${a.size ? ` · ${formatBytes(a.size)}` : ""}</span><button type="button" class="btn btn-ghost btn-small" data-att-download title="Download">${icon("download",14)}</button></div></div>`;
        return `<div class="tk-att tk-att-file" data-att-id="${escapeHtml(a.id)}" data-att-name="${name}"><span class="tk-att-ico">${icon("file-zip",20)}</span><span class="tk-att-meta"><b>${name}</b><small>${a.size ? formatBytes(a.size) : "File"}${a.dangerous ? " · potentially unsafe type, downloads inside a ZIP" : " · stored safely inside a ZIP"}</small></span><button type="button" class="btn btn-primary btn-small" data-att-download>${icon("download",14)} Download</button></div>`;
    }).join("")}</div>`;
}
function hydrateTicketAttachments(root, ctx) {
    if (!root) return;
    const blobCache = new Map();
    const getBlob = async (attId, download = false) => {
        const key = `${attId}:${download ? "d" : "i"}`;
        if (!blobCache.has(key)) { const { path, headers } = ticketAttachmentPath(ctx, attId, download); blobCache.set(key, apiBlob(path, { headers }).catch(e => { blobCache.delete(key); throw e; })); }
        return blobCache.get(key);
    };
    const queue = [...root.querySelectorAll(".tk-att-image[data-att-id]")];
    let running = 0;
    const next = () => {
        while (running < 3 && queue.length) {
            const el = queue.shift(); running++;
            getBlob(el.dataset.attId).then(r => {
                const url = URL.createObjectURL(r.blob);
                el._objectUrl = url;
                const btn = el.querySelector(".tk-att-thumb");
                if (btn) btn.innerHTML = `<img src="${url}" alt="${escapeHtml(el.dataset.attName || "image")}" draggable="false">`;
            }).catch(e => { const t = el.querySelector(".tk-att-thumb"); if (t) t.innerHTML = `<span class="tk-att-loading tk-att-error">${icon("alert-triangle",20)}<small>${escapeHtml(e.message || "Could not load")}</small></span>`; })
              .finally(() => { running--; next(); });
        }
    };
    next();
    root.addEventListener("click", async e => {
        const holder = e.target.closest("[data-att-id]");
        if (!holder || !root.contains(holder)) return;
        const attId = holder.dataset.attId, name = holder.dataset.attName || "download";
        if (e.target.closest("[data-att-open]")) {
            if (!holder._objectUrl) return;
            openImageLightbox({ src: holder._objectUrl, name, onDownload: () => downloadAttachmentNow(attId, name) });
        } else if (e.target.closest("[data-att-download]")) {
            e.preventDefault();
            await downloadAttachmentNow(attId, name);
        }
    });
    async function downloadAttachmentNow(attId, fallbackName) {
        try {
            const r = await getBlob(attId, true);
            saveBlobAs(r.blob, r.name || fallbackName);
            if (r.wrapped) await DCModal.alert("This file type can be dangerous, so it was downloaded inside a ZIP. Only extract and open it if you trust the sender.", { title: "Downloaded as ZIP" });
        } catch (e) { await DCModal.alert(e.message || "Could not download this file.", { title: "Download failed" }); }
    }
}
// Image preview with zoom (wheel / pinch buttons / double-click), drag to pan, keyboard shortcuts.
function openImageLightbox({ src, name = "image", onDownload = null }) {
    document.getElementById("nx-lightbox")?.remove();
    const el = document.createElement("div");
    el.id = "nx-lightbox"; el.className = "nx-lightbox"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    el.innerHTML = `<div class="nx-lightbox-bar"><span class="nx-lightbox-name">${escapeHtml(name)}</span><span class="nx-lightbox-zoom" id="nx-lb-zoom">100%</span><button type="button" data-lb="out" title="Zoom out (-)">−</button><button type="button" data-lb="in" title="Zoom in (+)">+</button><button type="button" data-lb="fit" title="Reset (0)">${icon("zoom-in",16)}</button>${onDownload ? `<button type="button" data-lb="download" title="Download">${icon("download",16)}</button>` : ""}<button type="button" data-lb="close" title="Close (Esc)">${icon("x",16)}</button></div><div class="nx-lightbox-stage" id="nx-lb-stage"><img src="${escapeHtml(src)}" alt="${escapeHtml(name)}" draggable="false" id="nx-lb-img"></div>`;
    document.body.appendChild(el);
    const stage = el.querySelector("#nx-lb-stage"), img = el.querySelector("#nx-lb-img"), label = el.querySelector("#nx-lb-zoom");
    let scale = 1, tx = 0, ty = 0, drag = null;
    const apply = () => { img.style.transform = `translate(${tx}px,${ty}px) scale(${scale})`; label.textContent = `${Math.round(scale * 100)}%`; };
    const zoomTo = (next, cx = 0, cy = 0) => { next = Math.min(12, Math.max(0.1, next)); const k = next / scale; tx = cx - (cx - tx) * k; ty = cy - (cy - ty) * k; scale = next; apply(); };
    const reset = () => { scale = 1; tx = 0; ty = 0; apply(); };
    const close = () => { document.removeEventListener("keydown", onKey, true); el.remove(); };
    const onKey = e => { if (e.key === "Escape") { e.stopImmediatePropagation(); close(); } else if (e.key === "+" || e.key === "=") zoomTo(scale * 1.25); else if (e.key === "-") zoomTo(scale / 1.25); else if (e.key === "0") reset(); };
    document.addEventListener("keydown", onKey, true);
    const center = ev => { const r = stage.getBoundingClientRect(); return { x: ev.clientX - r.left - r.width / 2, y: ev.clientY - r.top - r.height / 2 }; };
    stage.addEventListener("wheel", ev => { ev.preventDefault(); const c = center(ev); zoomTo(scale * (ev.deltaY < 0 ? 1.15 : 1 / 1.15), c.x, c.y); }, { passive: false });
    stage.addEventListener("dblclick", ev => { const c = center(ev); if (scale > 1.05) reset(); else zoomTo(2.5, c.x, c.y); });
    stage.addEventListener("pointerdown", ev => { if (ev.button !== 0) return; drag = { x: ev.clientX - tx, y: ev.clientY - ty }; stage.setPointerCapture(ev.pointerId); stage.classList.add("grabbing"); });
    stage.addEventListener("pointermove", ev => { if (!drag) return; tx = ev.clientX - drag.x; ty = ev.clientY - drag.y; apply(); });
    const endDrag = () => { drag = null; stage.classList.remove("grabbing"); };
    stage.addEventListener("pointerup", endDrag); stage.addEventListener("pointercancel", endDrag);
    stage.addEventListener("click", ev => { if (ev.target === stage && scale <= 1.01) close(); });
    el.addEventListener("click", ev => {
        const b = ev.target.closest("[data-lb]"); if (!b) return;
        const a = b.dataset.lb;
        if (a === "close") close(); else if (a === "in") zoomTo(scale * 1.25); else if (a === "out") zoomTo(scale / 1.25); else if (a === "fit") reset(); else if (a === "download") onDownload?.();
    });
    apply();
}
// Standalone transcript script (runs inside the downloaded .html, no NEXORIA login available there).
function transcriptRuntimeScript(baseUrl) {
    return `(function(){var BASE=${JSON.stringify(String(baseUrl || "").replace(/\/$/, ""))};var mem={};
function fmt(n){return n>=1048576?(n/1048576).toFixed(1)+" MB":n>=1024?Math.round(n/1024)+" KB":n+" B";}
function idb(){return new Promise(function(res){try{var r=indexedDB.open("nexoria-transcript",1);r.onupgradeneeded=function(){r.result.createObjectStore("a");};r.onsuccess=function(){res(r.result);};r.onerror=function(){res(null);};}catch(e){res(null);}});}
function idbGet(k){return idb().then(function(db){return new Promise(function(res){if(!db)return res(null);try{var q=db.transaction("a").objectStore("a").get(k);q.onsuccess=function(){res(q.result||null);};q.onerror=function(){res(null);};}catch(e){res(null);}});});}
function idbPut(k,v){return idb().then(function(db){if(!db)return;try{db.transaction("a","readwrite").objectStore("a").put(v,k);}catch(e){}});}
function fetchAsset(token){if(mem[token])return Promise.resolve(mem[token]);return idbGet(token).then(function(hit){if(hit){mem[token]=hit;return hit;}
return fetch(BASE+"/transcript-assets/"+token).then(function(r){if(!r.ok){return r.json().catch(function(){return{};}).then(function(j){throw new Error(j.error||("Download failed (HTTP "+r.status+")"));});}
var name=decodeURIComponent(r.headers.get("X-Attachment-Name")||"file");return r.blob().then(function(b){var v={blob:b,name:name};mem[token]=v;idbPut(token,v);return v;});});});}
function save(v){var u=URL.createObjectURL(v.blob),a=document.createElement("a");a.href=u;a.download=v.name;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u);},2000);}
function lightbox(src,name,v){var o=document.createElement("div");o.className="lb";o.innerHTML='<div class="lb-bar"><span class="lb-name"></span><span class="lb-z">100%</span><button data-a="out">−</button><button data-a="in">+</button><button data-a="fit">Reset</button><button data-a="dl">Download</button><button data-a="x">Close</button></div><div class="lb-stage"><img draggable="false"></div>';
o.querySelector(".lb-name").textContent=name;var st=o.querySelector(".lb-stage"),im=o.querySelector("img"),zl=o.querySelector(".lb-z");im.src=src;var s=1,x=0,y=0,d=null;
function ap(){im.style.transform="translate("+x+"px,"+y+"px) scale("+s+")";zl.textContent=Math.round(s*100)+"%";}
function zo(n,cx,cy){n=Math.min(12,Math.max(.1,n));var k=n/s;x=cx-(cx-x)*k;y=cy-(cy-y)*k;s=n;ap();}
function cl(){document.removeEventListener("keydown",kd,true);o.remove();}
function kd(e){if(e.key==="Escape"){cl();}else if(e.key==="+"||e.key==="="){zo(s*1.25,0,0);}else if(e.key==="-"){zo(s/1.25,0,0);}else if(e.key==="0"){s=1;x=0;y=0;ap();}}
document.addEventListener("keydown",kd,true);
function ctr(e){var r=st.getBoundingClientRect();return{x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2};}
st.addEventListener("wheel",function(e){e.preventDefault();var c=ctr(e);zo(s*(e.deltaY<0?1.15:1/1.15),c.x,c.y);},{passive:false});
st.addEventListener("dblclick",function(e){var c=ctr(e);if(s>1.05){s=1;x=0;y=0;ap();}else zo(2.5,c.x,c.y);});
st.addEventListener("pointerdown",function(e){d={x:e.clientX-x,y:e.clientY-y};st.setPointerCapture(e.pointerId);});
st.addEventListener("pointermove",function(e){if(!d)return;x=e.clientX-d.x;y=e.clientY-d.y;ap();});
st.addEventListener("pointerup",function(){d=null;});
o.addEventListener("click",function(e){var b=e.target.closest("[data-a]");if(!b)return;var a=b.dataset.a;if(a==="x")cl();else if(a==="in")zo(s*1.25,0,0);else if(a==="out")zo(s/1.25,0,0);else if(a==="fit"){s=1;x=0;y=0;ap();}else if(a==="dl")save(v);});
document.body.appendChild(o);ap();}
document.querySelectorAll(".att").forEach(function(el){var token=el.dataset.token,kind=el.dataset.kind,btn=el.querySelector("[data-act]"),note=el.querySelector(".att-note"),thumb=el.querySelector(".att-thumb");
function fail(e){note.textContent=e.message||"Could not download.";note.className="att-note err";btn.disabled=false;}
function showImage(v){var u=URL.createObjectURL(v.blob);thumb.innerHTML="";var im=document.createElement("img");im.src=u;im.alt=v.name;im.title="Click to preview and zoom";im.addEventListener("click",function(){lightbox(u,v.name,v);});thumb.appendChild(im);thumb.hidden=false;
btn.textContent="Download";btn.dataset.act="download";btn.disabled=false;note.textContent="Click the image to zoom.";note.className="att-note";}
idbGet(token).then(function(hit){if(hit){mem[token]=hit;if(kind==="image"){showImage(hit);}else{note.textContent="Already downloaded earlier in this browser. Click Download to save it again.";}}});
btn.addEventListener("click",function(){var act=btn.dataset.act;btn.disabled=true;note.textContent="Contacting the NEXORIA host…";note.className="att-note";
fetchAsset(token).then(function(v){if(kind==="image"&&act==="load"){showImage(v);}else{save(v);note.textContent="Saved "+v.name+" ("+fmt(v.blob.size)+").";btn.disabled=false;if(kind==="image"&&thumb.hidden)showImage(v);}}).catch(fail);});});})();`;
}
function buildTicketTranscriptHtml({ ticket, messages = [], opener, claimer, closer, guildName = "Discord server", guildIcon = null, guildId = null, tokenMap = {}, baseUrl = "", expiresAt = null }) {
    const esc = value => escapeHtml(String(value ?? ""));
    const person = (profile, id, fallback = "Unknown") => profile?.displayName || profile?.username || fallback || id || "Unknown";
    const avatar = (profile) => profile?.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png";
    const created = ticket?.createdAt ? new Date(ticket.createdAt).toLocaleString() : "—";
    const closed = ticket?.closedAt ? new Date(ticket.closedAt).toLocaleString() : "—";
    const serverIcon = guildIcon && (guildId || ticket?.guildId) ? `https://cdn.discordapp.com/icons/${encodeURIComponent(String(guildId || ticket?.guildId))}/${encodeURIComponent(String(guildIcon))}.png?size=128` : "";
    const personHtml = (profile, id, fallback = "Unknown") => `<span class="person"><img src="${esc(avatar(profile))}" alt=""><span>${esc(person(profile, id, fallback))}</span></span>`;
    const rows = [
        ["Author", personHtml(opener, ticket?.openedById || ticket?.openedBy)],
        ["Created", esc(created)],
        ["Subject", esc(ticket?.subject || "—")],
        ["Claimed By", ticket?.claimedBy ? personHtml(claimer, ticket.claimedById || ticket.claimedBy) : `<span class="muted">Not claimed yet</span>`],
        ["Closed By", ticket?.closedBy ? personHtml(closer, ticket.closedById || ticket.closedBy) : `<span class="muted">Not closed</span>`]
    ];
    const info = rows.map(([label, value]) => `<div class="info-row"><div class="info-label">${esc(label)}</div><div class="info-value">${value}</div></div>`).join("");
    const msgHtml = (Array.isArray(messages) ? messages : []).map(m => {
        const profile = m.authorProfile || null;
        const author = m.authorName || profile?.displayName || profile?.username || m.authorId || "Unknown";
        const when = m.createdAt ? new Date(m.createdAt).toLocaleString() : "";
        const content = String(m.content || "").trim() || "(no text content)";
        const msgAvatar = m.authorAvatar || profile?.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png";
        return `<article class="message ${m.deleted ? "deleted" : ""}"><img class="message-avatar" src="${esc(msgAvatar)}" alt=""><div class="message-main"><div class="message-meta"><strong>${esc(author)}</strong>${m.authorIsBot ? `<span class="app-tag">APP</span>` : ""}${m.authorIsStaff ? `<span class="staff-tag">STAFF</span>` : ""}<span class="message-time">${esc(when)}</span></div><div class="message-content">${esc(content)}</div>${Array.isArray(m.attachments) && m.attachments.length ? `<div class="attachments">${m.attachments.map(a => { const t = tokenMap[String(a.id)]; if (!t) return `<div class="att att-plain"><div class="att-ico">📎</div><div class="att-main"><b>${esc(a.name || "attachment")}</b><small>Not included (not archived on the host)</small></div></div>`; const img = t.kind === "image"; return `<div class="att" data-token="${esc(t.token)}" data-kind="${img ? "image" : "file"}"><div class="att-ico">${img ? "🖼️" : "📄"}</div><div class="att-main"><b>${esc(t.name || a.name || "attachment")}</b><small>${img ? "Image" : "File"}${t.size ? " · " + esc(formatBytes(t.size)) : ""}${t.dangerous ? " · risky type, downloads inside a ZIP" : ""}</small><div class="att-thumb" hidden></div><div class="att-note">Loads from the NEXORIA host when you click. This link works once.</div></div><button type="button" class="att-btn" data-act="${img ? "load" : "download"}">${img ? "Load image" : "Download"}</button></div>`; }).join("")}</div>` : ""}</div></article>`;
    }).join("");
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(ticket?.subject || "Ticket")} — NEXORIA Transcript</title><style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#070914;color:#eef0ff;font:14px/1.55 Inter,Segoe UI,Arial,sans-serif}.page{max-width:1320px;margin:0 auto;padding:28px}.topbar{height:54px;border-bottom:1px solid #252946;display:flex;align-items:center;gap:10px;margin:-28px -28px 22px;padding:0 28px;background:#0a0c18}.brand{font-weight:800;letter-spacing:.08em}.brand-mark{width:30px;height:30px;border-radius:50%;object-fit:cover}.layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px}.main,.side{background:#0c0f1e;border:1px solid #2b2f52;border-radius:14px}.main{padding:20px}.side{padding:18px;align-self:start}.server-card{display:flex;align-items:center;gap:14px;background:#101326;border:1px solid #292e52;border-radius:14px;padding:14px 16px;margin-bottom:18px}.server-icon{width:54px;height:54px;border-radius:50%;object-fit:cover;background:#151a31}.server-kicker{font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#8d91ab;font-weight:700}.server-name{display:block;font-size:16px;font-weight:800}.ticket-subject{font-size:18px;font-weight:800;margin:0}.ticket-meta{color:#9ea4c0;margin-top:5px}.badge{display:inline-block;padding:3px 8px;border-radius:999px;background:#3a2030;color:#ff6b8b;font-size:11px;font-weight:700}.messages{margin-top:18px}.message{display:flex;gap:12px;background:#12162a;border:1px solid #30345b;border-radius:12px;padding:14px 16px;margin-bottom:12px}.message-avatar{width:38px;height:38px;border-radius:50%;object-fit:cover;flex:0 0 38px}.message-main{min-width:0;flex:1}.message-meta{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.message-meta strong{font-size:14px}.message-time{font-size:11px;color:#858ba8}.staff-tag,.app-tag{font-size:9px;border-radius:4px;padding:2px 5px;background:#7c4dff22;color:#c6b5ff;font-weight:800}.app-tag{background:#55c7f222;color:#67d5ff}.message-content{margin-top:7px;white-space:pre-wrap;overflow-wrap:anywhere}.deleted{opacity:.6}.attachments{margin-top:8px;color:#9ea4c0;font-size:12px}.side h2{font-size:16px;margin:0 0 14px}.info-row{padding:12px 0;border-top:1px solid #282c48}.info-label{font-size:10px;text-transform:uppercase;letter-spacing:.07em;color:#8d91ab;font-weight:800;margin-bottom:6px}.info-value{font-weight:600}.person{display:inline-flex;align-items:center;gap:8px}.person img{width:30px;height:30px;border-radius:50%;object-fit:cover}.muted{color:#9298b2}.footer{color:#747b98;text-align:center;font-size:11px;padding:20px 0 4px}@media(max-width:850px){.layout{grid-template-columns:1fr}.page{padding:16px}.topbar{margin:-16px -16px 16px;padding:0 16px}}
.att{display:flex;align-items:flex-start;gap:12px;margin-top:10px;padding:12px;background:#0e1124;border:1px solid #2d3260;border-radius:12px;max-width:560px}.att-ico{font-size:22px;line-height:1}.att-main{min-width:0;flex:1}.att-main b{display:block;overflow-wrap:anywhere}.att-main small{display:block;color:#8d91ab}.att-note{margin-top:6px;font-size:11px;color:#8d91ab}.att-note.err{color:#ff8a9e}.att-thumb{margin-top:8px}.att-thumb img{max-width:100%;max-height:260px;border-radius:8px;border:1px solid #30345b;cursor:zoom-in;display:block}.att-btn{background:#7c4dff;color:#fff;border:0;border-radius:8px;padding:8px 14px;font:700 12px inherit;cursor:pointer;white-space:nowrap}.att-btn:disabled{opacity:.6;cursor:wait}.att-plain{opacity:.7}.notice{margin:0 0 18px;padding:12px 16px;border-radius:12px;background:#171236;border:1px solid #4b3a9a;color:#d8ccff;font-size:13px}.lb{position:fixed;inset:0;z-index:9999;background:rgba(3,4,10,.94);display:flex;flex-direction:column}.lb-bar{display:flex;align-items:center;gap:8px;padding:10px 14px;background:#0a0c18;border-bottom:1px solid #252946}.lb-name{flex:1;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lb-z{color:#8d91ab;min-width:48px;text-align:right}.lb-bar button{background:#1a1e3a;color:#fff;border:1px solid #30345b;border-radius:8px;padding:6px 12px;cursor:pointer;font:600 12px inherit}.lb-stage{flex:1;overflow:hidden;display:grid;place-items:center;cursor:grab;touch-action:none}.lb-stage img{max-width:92vw;max-height:84vh;user-select:none;transform-origin:center}</style></head><body><div class="page"><div class="topbar"><img class="brand-mark" src="${esc(siteAsset("images/logo.png"))}" alt="NEXORIA"><span class="brand">NEXORIA</span></div>${Object.keys(tokenMap).length ? `<div class="notice">🔒 Images and files in this transcript are stored on the NEXORIA host and open through <b>single-use links</b>. Each link works <b>once</b> and <b>expires on ${esc(expiresAt ? new Date(expiresAt).toLocaleString() : "in 3 days")}</b> (3 days after this transcript was downloaded). Download the transcript again for fresh links.</div>` : ""}<div class="layout"><main class="main"><div class="server-card">${serverIcon ? `<img class="server-icon" src="${esc(serverIcon)}" alt="">` : `<img class="server-icon" src="${esc(siteAsset("images/logo.png"))}" alt="">`}<div><div class="server-kicker">SERVER</div><span class="server-name">${esc(guildName)}</span><div class="ticket-meta">Ticket #${esc(ticket?.number ?? ticket?.id ?? "")}</div></div></div><h1 class="ticket-subject">${esc(ticket?.subject || "No subject")} <span class="ticket-meta">#${esc(ticket?.number ?? ticket?.id ?? "")}</span></h1><div class="ticket-meta"><span class="badge">${esc(ticket?.status || "open")}</span> · ${esc(ticket?.subject || "General")} · Created ${esc(created)}</div><div class="messages">${msgHtml || `<div class="muted">No messages were sent in this ticket.</div>`}</div></main><aside class="side"><h2>Ticket Information</h2>${info}<div class="info-row"><div class="info-label">Status</div><div class="info-value">${esc(ticket?.status || "—")}</div></div></aside></div><div class="footer">NEXORIA Ticket Transcript · Generated ${esc(new Date().toLocaleString())}</div></div>${Object.keys(tokenMap).length ? `<script>${transcriptRuntimeScript(baseUrl).replace(/<\/script/gi, "<\\/script")}</script>` : ""}</body></html>`;
}
async function downloadTicketTranscript({ ticket, messages, opener, claimer, closer, guildName, guildIcon, guildId = null, source = { mode: "user" } }) {
    let tokenMap = {}, expiresAt = null, baseUrl = "";
    const hasAttachments = (Array.isArray(messages) ? messages : []).some(m => Array.isArray(m.attachments) && m.attachments.length);
    let tokenNote = "";
    if (hasAttachments && source.mode === "admin" && !adminSessionCan(activeAdminSession,"tickets.attachments.view")) {
        tokenNote = "Images and files were omitted because your administrator role does not have the ticket-attachment permission.";
    } else if (hasAttachments) {
        try {
            const gid = guildId || ticket?.guildId, tid = ticket?.id;
            let issued;
            if (source.mode === "admin") issued = await adminApi(`/admin/guilds/${encodeURIComponent(gid)}/tickets/${encodeURIComponent(tid)}/transcript-download`, { method: "POST", body: JSON.stringify({}) });
            else if (source.mode === "share") issued = await api(`/share/tickets/${encodeURIComponent(source.shareId)}/transcript-download`, { method: "POST", body: JSON.stringify({ requesterId: getSession()?.user?.id || "" }) });
            else issued = await api(`/guilds/${encodeURIComponent(gid)}/tickets/${encodeURIComponent(tid)}/transcript-download`, { method: "POST", body: JSON.stringify({ requesterId: getSession()?.user?.id || "" }) });
            tokenMap = issued.attachments || {};
            expiresAt = issued.expiresAt || null;
            baseUrl = (orderedBotTargets()[0]?.url) || CFG?.LOCAL_BOT_URL || "";
        } catch (e) {
            tokenNote = `Images and files could not be included (${e.message || "host unavailable"}). The transcript only lists their names.`;
        }
    }
    const html = buildTicketTranscriptHtml({ ticket, messages, opener, claimer, closer, guildName, guildIcon, guildId, tokenMap, baseUrl, expiresAt });
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const number = ticket?.number ?? ticket?.id ?? "ticket";
    const subject = transcriptSafeFileName(ticket?.subject || "ticket");
    saveBlobAs(blob, `ticket-${transcriptSafeFileName(number)}-${subject}-transcript.html`);
    const count = Object.keys(tokenMap).length;
    if (count) {
        await DCModal.alert(`Transcript downloaded. It contains ${count} image/file link${count === 1 ? "" : "s"} that load from the NEXORIA host. Every link works only once and all of them expire after 3 days (${new Date(expiresAt).toLocaleString()}).`, { title: "Transcript downloaded" });
    } else if (tokenNote) {
        await DCModal.alert(tokenNote, { title: "Transcript downloaded" });
    }
}
function transcriptDownloadButton(id = "ticket-transcript-download") {
    return `<button type="button" class="btn btn-ghost btn-small" id="${escapeHtml(id)}">${icon("download")} Download Transcript</button>`;
}
function paintAdminTicketDetail(body, guildId, ticketId, data) {
    const { ticket, messages, viewers, opener, claimer, closer, review, guildName, guildIcon } = data;
    const status = String(ticket.status || "open").toLowerCase();
    const canViewAttachments=adminSessionCan(activeAdminSession,"tickets.attachments.view");
    const canIssueTranscript=adminSessionCan(activeAdminSession,"tickets.transcripts.issue");
    const canViewTranscriptDownloads=adminSessionCan(activeAdminSession,"tickets.transcripts.view");
    const canManageReviews=adminSessionCan(activeAdminSession,"tickets.reviews.manage");
    const canManageSharing=adminSessionCan(activeAdminSession,"tickets.sharing.manage");
    const ticketGuild = { id: guildId, name: guildName || "Discord server", icon: guildIcon || "" };
    body.innerHTML = `
    <div class="ticket-detail-layout admin-ticket-detail-layout" data-ticket-guild="${escapeHtml(guildId)}" data-ticket-id="${escapeHtml(ticketId)}">
      <div class="ticket-detail-main">
        <div class="ticket-server-profile"><span class="ticket-server-profile-icon-wrap">${guildIconHtml(ticketGuild, "ticket-server-profile-icon", 96)}</span><div><span class="ticket-server-profile-kicker">SERVER</span><strong>${escapeHtml(guildName || "Discord server")}</strong><small>Server #${escapeHtml(String(ticket.number ?? ticket.id))} · Global #${escapeHtml(String(ticket.globalNumber ?? ticket.id))}</small></div></div>
        <div class="admin-ticket-title-row" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap"><h3 class="admin-ticket-subject">${escapeHtml(ticket.subject || "No subject")} <span class="field-hint" style="font-weight:400">#${escapeHtml(String(ticket.number ?? ticket.id))}</span></h3>${canIssueTranscript?transcriptDownloadButton("admin-ticket-transcript-download"):""}</div>
        <div class="field-hint admin-ticket-meta-line"><span class="badge badge-${escapeHtml(status)}">${escapeHtml(status)}</span> · ${escapeHtml(ticket.subject || "General")} · Created ${timeAgoGlobal(ticket.createdAt)}</div>
        <div class="transcript-body admin-ticket-transcript-body">
          ${!Array.isArray(messages) || messages.length === 0
        ? `<div class="empty-state"><i class="ti ti-message-off glyph"></i>No messages were sent in this ticket.</div>`
        : messages.map(m => {
            const profile = m.authorProfile || null;
            const displayName = m.authorName || profile?.displayName || profile?.username || m.authorId || "Unknown";
            const avatar = m.authorAvatar || profile?.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png";
            const roleColor = m.authorColor || profile?.highestColoredRole?.color || "";
            const uid = m.authorId || profile?.userId || "";
            return `
            <div class="msg-container ${m.deleted ? "deleted" : ""}" style="${roleColor ? `--message-role-color:${escapeHtml(roleColor)};border-left-color:${escapeHtml(roleColor)}` : ""}">
              <button type="button" class="msg-container-avatar-button user-display-clickable" data-ticket-user-id="${escapeHtml(uid)}" aria-label="View ${escapeHtml(displayName)}">
                <img class="msg-container-avatar" src="${escapeHtml(avatar)}" alt="">
              </button>
              <div class="msg-container-body">
                <div class="msg-container-meta">
                  <button type="button" class="msg-container-author user-display-clickable" data-member-id="${escapeHtml(uid)}" data-ticket-user-id="${escapeHtml(uid)}"${roleColor ? ` style="color:${escapeHtml(roleColor)}"` : ""}>${escapeHtml(displayName)}</button>
                  ${m.authorIsBot ? `<span class="staff-tag" style="background:rgba(125,211,252,.14);color:var(--sky, #7dd3fc)">APP</span>` : ""}
                  ${m.authorIsStaff ? `<span class="staff-tag">STAFF</span>` : ""}
                  <span class="msg-container-time">${new Date(m.createdAt).toLocaleString()}</span>
                  ${m.deleted ? `<span class="transcript-msg-deleted-tag"><i class="ti ti-trash"></i> deleted</span>` : ""}
                </div>
                <div class="msg-container-content">${escapeHtml(m.content) || `<span class="field-hint">(no text content)</span>`}</div>${canViewAttachments?ticketAttachmentsHtml(m):""}
              </div>
            </div>`;
        }).join("")}
        </div>
      </div>

      <aside class="ticket-detail-sidebar admin-ticket-sidebar">
        <h4>Ticket Information</h4>
        <div class="ticket-info-row"><i class="ti ti-user"></i><div><div class="ticket-info-label">Author</div><div class="ticket-info-val">${userDisplayHtml(opener, ticket.openedById || ticket.openedBy)}</div></div></div>
        <div class="ticket-info-row">${icon("calendar")}<div><div class="ticket-info-label">Created</div><div class="ticket-info-val">${timeAgoGlobal(ticket.createdAt)}</div></div></div>
        <div class="ticket-info-row"><i class="ti ti-tag"></i><div><div class="ticket-info-label">Subject</div><div class="ticket-info-val"><span class="cc-trigger-chip" style="background:rgba(139,92,246,.14);color:var(--violet);border-color:rgba(139,92,246,.3)">${escapeHtml(ticket.subject || "—")}</span></div></div></div>
        <div class="ticket-info-row"><i class="ti ti-lock"></i><div><div class="ticket-info-label">Claimed By</div><div class="ticket-info-val">${ticket.claimedBy ? userDisplayHtml(claimer, ticket.claimedById || ticket.claimedBy) : `<span class="field-hint">Not claimed yet</span>`}</div></div></div>
        ${status === "closed" ? `<div class="ticket-info-row"><i class="ti ti-lock-check"></i><div><div class="ticket-info-label">Closed By</div><div class="ticket-info-val">${userDisplayHtml(closer, ticket.closedById || ticket.closedBy)}</div><div class="field-hint">${timeAgoGlobal(ticket.closedAt)}</div></div></div>` : `<div class="field-hint admin-ticket-open-note"><i class="ti ti-lock-open"></i> This ticket hasn't been closed yet.</div>`}
        <div class="ticket-share-block"><div class="ticket-info-label">Ticket sharing administration</div><div class="field-hint" style="margin:6px 0 8px">Sharing is currently ${ticket.sharingEnabled?"enabled":"disabled"}.</div>${canManageSharing?`<button type="button" class="btn btn-ghost btn-small ${ticket.sharingEnabled ? "danger" : ""}" id="admin-ticket-sharing-toggle">${ticket.sharingEnabled ? "Force sharing OFF" : "Force sharing ON"}</button>`:""}</div>
        <div class="ticket-share-block"><div class="ticket-info-label">Customer review</div>${review ? `<div style="display:flex;align-items:center;gap:10px;margin-top:8px"><span class="cc-trigger-chip" style="background:rgba(139,92,246,.14);color:var(--violet);border-color:rgba(139,92,246,.3)">${Number(review.rating).toFixed(1)} / 10</span><span class="field-hint">${review.updatedAt || review.createdAt ? escapeHtml(new Date(review.updatedAt || review.createdAt).toLocaleString()) : ""}</span></div><div class="field-hint" style="margin-top:8px">Review author ID: <code>${escapeHtml(review.userId || "unknown")}</code> · ${review.blocked ? "Review blocked" : "Review active"} · ${review.commentBlocked ? "Comment blocked" : "Comment visible"}</div>${canManageReviews?`<label class="field-hint" for="admin-ticket-review-comment" style="display:block;margin-top:10px">Review comment</label><textarea id="admin-ticket-review-comment" maxlength="2000" rows="3" class="dc-textarea" placeholder="No comment submitted">${escapeHtml(review.comment || "")}</textarea><button type="button" class="btn btn-primary btn-small" id="admin-ticket-review-comment-save" style="margin-top:8px">Save review comment</button>`:`<div class="field-hint" style="margin-top:8px;white-space:pre-wrap">${escapeHtml(review.comment||"No review comment.")}</div>`}<div class="field-hint" style="margin-top:6px">Review comments are shown without identifying the reviewer.</div>` : `<div class="field-hint">No review has been submitted for this ticket yet.</div>`}</div>
        <div class="ticket-share-block"><div class="ticket-info-label">Viewers</div>${Array.isArray(viewers) && viewers.length ? `<div class="ticket-viewers-list">${viewers.map(v => `<div class="ticket-viewer-row">${userDisplayHtml(v, v.userId)}<span class="ticket-viewer-time">${new Date(v.viewedAt).toLocaleString()}</span></div>`).join("")}</div>` : `<div class="field-hint">No one has viewed this ticket yet.</div>`}</div>
      </aside>
    </div>`;
    if(canViewAttachments)hydrateTicketAttachments(body.querySelector(".admin-ticket-transcript-body"), { mode: "admin", guildId, ticketId: ticket.id });
    if(canViewTranscriptDownloads){
      body.insertAdjacentHTML("beforeend", `<div class="config-section admin-inner-card" style="margin-top:14px"><h3 style="margin:0 0 4px">Transcript downloads</h3><div class="hint" style="margin-bottom:10px">Everyone who downloaded this ticket's transcript. Invalidate their image/file tokens if needed.</div><div id="admin-ticket-dl-panel"></div></div>`);
      wireTranscriptDownloads(body.querySelector("#admin-ticket-dl-panel"), { guildId, ticketId: ticket.id });
    }
    document.getElementById("admin-ticket-transcript-download")?.addEventListener("click", () => downloadTicketTranscript({ ticket, messages, opener, claimer, closer, guildName, guildIcon, guildId, source: { mode: "admin" } }));
    document.getElementById("admin-ticket-review-comment-save")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget; const comment = document.getElementById("admin-ticket-review-comment")?.value || ""; btn.disabled = true;
        try {
            await adminApi(`/admin/guilds/${encodeURIComponent(guildId)}/tickets/${encodeURIComponent(ticketId)}/review`, { method:"PUT", body:JSON.stringify({ comment }) });
            await DCModal.alert("Review comment saved.", { title:"Saved" });
            const fresh = await adminApi(`/admin/guilds/${encodeURIComponent(guildId)}/tickets/${encodeURIComponent(ticketId)}`);
            paintAdminTicketDetail(body, guildId, ticketId, fresh);
        } catch (err) { await DCModal.alert(err.message || "Could not save review comment.", { title:"Couldn't save comment" }); btn.disabled = false; }
    });
    document.getElementById("admin-ticket-sharing-toggle")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget; const enabled = !ticket.sharingEnabled; btn.disabled = true;
        try {
            await adminApi(`/admin/guilds/${encodeURIComponent(guildId)}/tickets/${encodeURIComponent(ticketId)}/sharing`, { method:"PUT", body:JSON.stringify({ enabled }) });
            const fresh = await adminApi(`/admin/guilds/${encodeURIComponent(guildId)}/tickets/${encodeURIComponent(ticketId)}`);
            paintAdminTicketDetail(body, guildId, ticketId, fresh);
        } catch (err) { await DCModal.alert(err.message || "Could not update ticket sharing.", { title:"Couldn't update ticket sharing" }); btn.disabled = false; }
    });
}
function wireAdminReviewReports() {
    const slot = document.getElementById("admin-review-reports-results");
    const refresh = document.getElementById("admin-review-reports-refresh");
    if (!slot) return;
    let allReports = [], page = 1, statusFilter = "all", searchTerm = "";
    const pageSize = 10;
    async function load() {
        slot.innerHTML = loadingBlock("Loading reported reviews…");
        try {
            const data = await adminApi("/admin/ticket-tool/review-reports");
            allReports = data.reports || [];
            render();
        } catch(e) { slot.innerHTML = `<div class="empty-state">Could not load review reports: ${escapeHtml(e.message || 'Unknown error')}</div>`; }
    }
    function render() {
        const oldControls = `<div class="field-row-inline" style="gap:8px;flex-wrap:wrap;margin-bottom:12px"><input id="review-report-search" class="search-input" style="flex:1;min-width:220px" placeholder="Search case ID (e.g. RVW-000012), reporter, user ID, server, ticket or reason…" value="${escapeHtml(searchTerm)}"><select id="review-report-status" class="search-input" style="max-width:190px"><option value="all" ${statusFilter==='all'?'selected':''}>All reports</option><option value="open" ${statusFilter==='open'?'selected':''}>Unresolved</option><option value="ongoing" ${statusFilter==='ongoing'?'selected':''}>Ongoing</option><option value="resolved" ${statusFilter==='resolved'?'selected':''}>Resolved</option></select></div>`;
        const filtered = allReports.filter(r => {
            const status=String(r.status||"open"); if(statusFilter!=="all"&&status!==statusFilter)return false;
            const t=r.ticket||{}, hay=[r.globalCaseId,r.caseNumber,r.statusLabel,r.guildName,r.guildId,r.reporterUsername,r.reporterId,r.reason,r.ticketId,r.reviewUserId,r.reviewComment,t.subject,t.openedBy,t.openedById].join(" ").toLowerCase();
            return !searchTerm || hay.includes(searchTerm.toLowerCase());
        });
        const pages=Math.max(1,Math.ceil(filtered.length/pageSize)); page=Math.min(page,pages);
        const start=(page-1)*pageSize, shown=filtered.slice(start,start+pageSize);
        if(!allReports.length){slot.innerHTML=`<div class="empty-state">No review reports have been submitted.</div>`;return;}
        const cards=shown.map(r=>{
            const status=String(r.status||"open"), ticket=r.ticket||{}, ticketId=String(r.ticketId||ticket.id||"");
            const actions=(action,label,danger=false)=>adminSessionCan(activeAdminSession,"tickets.reviews.manage")?`<button type="button" class="btn ${danger?'btn-ghost danger':'btn-ghost'} btn-small" data-review-report-action="${escapeHtml(action)}" data-review-report-id="${escapeHtml(r.id)}">${escapeHtml(label)}</button>`:"";
            return `<article class="config-row" style="display:block;margin-bottom:10px;border:1px solid var(--border);border-radius:10px;padding:14px">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong>${escapeHtml(r.guildName||r.guildId)} · <span class="admin-case-id" title="Global case ID">${escapeHtml(String(r.globalCaseId||('Case #'+(r.caseNumber??'—'))))}</span> · Ticket #${escapeHtml(String(ticket.number??ticketId))}</strong><span class="badge badge-${status==='resolved'?'closed':status==='ongoing'?'pending':'open'}">${escapeHtml(status==='resolved'?'Resolved':status==='ongoing'?'Ongoing':'Unresolved')}</span></div>
              <div class="field-hint" style="margin-top:7px">Reported by <b>${escapeHtml(r.reporterUsername||'Unknown')}</b> · User ID <code>${escapeHtml(r.reporterId||'')}</code> · ${escapeHtml(r.createdAt?new Date(r.createdAt).toLocaleString():'')}</div>
              <div style="margin-top:8px"><b>Reason</b><div style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(r.reason||'')}</div></div>
              <div style="margin-top:8px"><b>Review author</b> · <code>${escapeHtml(r.reviewUserId||'unknown')}</code> · <b>Score:</b> ${Number(r.reviewRating||0).toFixed(1)}/10</div>
              <div style="margin-top:5px"><b>Review comment</b><div style="white-space:pre-wrap;overflow-wrap:anywhere">${r.commentBlocked?'<em>Comment blocked</em>':escapeHtml(r.reviewComment||'(empty comment)')}</div></div>
              <div style="margin-top:7px"><b>Ticket</b> · ${escapeHtml(ticket.subject||'Unknown subject')} · ${escapeHtml(ticket.status||'unknown')} · opener <code>${escapeHtml(ticket.openedById||'')}</code></div>
              <div class="field-hint" style="margin-top:6px">Reporter block status: ${r.reporterBlockedGlobally?'blocked across all servers':r.reporterBlockedInServer?'blocked in this server':'not blocked'}</div>
              <div class="field-row-inline" style="margin-top:11px;gap:7px;flex-wrap:wrap">
                ${adminSessionCan(activeAdminSession,"tickets.view")?`<button type="button" class="btn btn-primary btn-small" data-review-open-ticket="${escapeHtml(r.guildId)}:${escapeHtml(ticketId)}">Open full ticket details</button>`:""}
                ${r.guildInviteUrl?`<a class="btn btn-ghost btn-small" href="${escapeHtml(r.guildInviteUrl)}" target="_blank" rel="noopener">Join reporting server</a>`:''}
                ${actions(r.reviewBlocked?'unblock-review':'block-review',r.reviewBlocked?'Unblock review':'Block review',!r.reviewBlocked)}
                ${actions(r.commentBlocked?'unblock-comment':'block-comment',r.commentBlocked?'Unblock comment':'Block comment',!r.commentBlocked)}
                ${actions(r.reviewerBlocked?'unblock-user':'block-user',r.reviewerBlocked?'Unblock reviewer in this server':'Block user from reviewing in this server',!r.reviewerBlocked)}
                ${actions(r.reviewerBlockedGlobally?'unblock-user-global':'block-user-global',r.reviewerBlockedGlobally?'Unblock reviewer on all servers':'Block user from reviewing on all servers',!r.reviewerBlockedGlobally)}
                ${actions(r.reporterBlockedInServer?'unblock-reporter-server':'block-reporter-server',r.reporterBlockedInServer?'Unblock reports in this server':'Block reports in this server',!r.reporterBlockedInServer)}
                ${actions(r.reporterBlockedGlobally?'unblock-reporter-global':'block-reporter-global',r.reporterBlockedGlobally?'Unblock reports across all servers':'Block reports across all servers',!r.reporterBlockedGlobally)}
                ${status!=='ongoing'?actions('ongoing','Mark ongoing'):''} ${actions(status==='resolved'?'reopen':'resolve',status==='resolved'?'Reopen report':'Mark resolved')}
              </div></article>`;
        }).join("");
        slot.innerHTML=oldControls+(cards||`<div class="empty-state">No reports match these filters.</div>`)+`<div class="field-row-inline" style="align-items:center;justify-content:space-between;gap:8px;margin-top:12px"><span class="field-hint">Showing ${filtered.length?start+1:0}–${Math.min(start+pageSize,filtered.length)} of ${filtered.length} reports · 10 per page</span><div class="field-row-inline" style="gap:6px"><button class="btn btn-ghost btn-small" id="review-report-prev" ${page<=1?'disabled':''}>Previous</button><span class="field-hint">Page ${page} of ${pages}</span><button class="btn btn-ghost btn-small" id="review-report-next" ${page>=pages?'disabled':''}>Next</button></div></div>`;
        slot.querySelector('#review-report-search')?.addEventListener('input',e=>{searchTerm=e.target.value;page=1;const pos=e.target.selectionStart;render();const el=slot.querySelector('#review-report-search');el?.focus();try{el?.setSelectionRange(pos,pos)}catch{}});
        slot.querySelector('#review-report-status')?.addEventListener('change',e=>{statusFilter=e.target.value;page=1;render();});
        slot.querySelector('#review-report-prev')?.addEventListener('click',()=>{page=Math.max(1,page-1);render();});
        slot.querySelector('#review-report-next')?.addEventListener('click',()=>{page++;render();});
        slot.querySelectorAll('[data-review-report-action]').forEach(btn=>btn.addEventListener('click',async()=>{
            const action=btn.dataset.reviewReportAction,id=btn.dataset.reviewReportId;
            const warning=action==='block-user-global'?'Block this user from reviewing tickets on EVERY server? They will receive a DM unless they disabled review restriction DMs.':action==='block-user'?'Block this user from reviewing tickets in this server? They will receive a DM unless they disabled review restriction DMs.':action==='ongoing'?'Mark this report as ongoing and notify the reporter?':action==='block-user'?'Block this user from submitting reviews in this server?':action==='block-review'?'Hide this review from the server reviews and leaderboard?':action==='block-comment'?'Hide this review comment while keeping its score?':action==='block-reporter-server'?'Prevent this reporter from reporting reviews in this server? They will receive a DM.':action==='unblock-reporter-server'?'Allow this reporter to submit review reports in this server again? They will receive a DM.':action==='block-reporter-global'?'Prevent this reporter from reporting reviews across ALL servers? They will receive a DM.':action==='unblock-reporter-global'?'Allow this reporter to submit review reports across all servers again? They will receive a DM.':`Apply ${action.replaceAll('-',' ')} to this report?`;
            if(!await DCModal.confirm(warning,{title:'Confirm review report action',confirmLabel:'Confirm',danger:action.startsWith('block-')}))return;
            btn.disabled=true;try{await adminApi(`/admin/ticket-tool/review-reports/${encodeURIComponent(id)}`,{method:'PUT',body:JSON.stringify({action})});await load();}catch(e){await DCModal.alert(e.message||'Could not update report.',{title:'Action failed'});btn.disabled=false;}
        }));
        slot.querySelectorAll('[data-review-open-ticket]').forEach(btn=>btn.addEventListener('click',()=>{const [guildId,ticketId]=btn.dataset.reviewOpenTicket.split(':');openAdminTicketDetail(guildId,ticketId);}));
    }
    refresh?.addEventListener('click',load); load();
}

function wireAdminTicketSearch() {
    const input = document.getElementById("admin-ticket-search");
    const resultsSlot = document.getElementById("admin-ticket-search-results");
    let debounceTimer = null;
    async function runSearch() {
        resultsSlot.innerHTML = loadingBlock("Searching…");
        try {
            const d = await adminApi(`/admin/tickets/search?q=${encodeURIComponent(input.value.trim())}`);
            paintAdminTicketSearchResults(d.tickets || []);
        }
        catch (e) {
            resultsSlot.innerHTML = `<div class="empty-state">Couldn't search: ${escapeHtml(e.message)}</div>`;
        }
    }
    function paintAdminTicketSearchResults(tickets) {
        if (tickets.length === 0) {
            resultsSlot.innerHTML = `<div class="empty-state">No tickets found.</div>`;
            return;
        }
        const ticketContent = (t) => {
            const messages = Array.isArray(t.messages) ? t.messages : [];
            const opening = messages.find(m => String(m?.content || "").trim());
            const content = String(opening?.content || t.content || t.lastMessageContent || "").trim();
            return content || "—";
        };
        resultsSlot.innerHTML = `
      <div class="ticket-table admin-ticket-search-table">
        <div class="ticket-row head" style="grid-template-columns:90px 1fr 1fr 1.35fr 100px 120px"><span>Server # / Global #</span><span>Server</span><span>Subject</span><span>Content</span><span>Status</span><span>Created</span></div>
        ${tickets.slice(0, 50).map(t => `
          <div class="ticket-row ticket-row-clickable" style="grid-template-columns:90px 1fr 1fr 1.35fr 100px 120px" data-admin-ticket="${t.guildId}:${t.id}">
            <span>#${escapeHtml(String(t.number ?? t.id))}<small style="display:block;color:var(--text-dim)">G#${escapeHtml(String(t.globalNumber ?? t.id))}</small></span>
            <span>${escapeHtml(t.guildName || "Unknown")}</span>
            <span>${escapeHtml(t.subject || "—")}</span>
            <span class="ticket-content-preview" title="${escapeHtml(ticketContent(t))}">${escapeHtml(ticketContent(t))}</span>
            <span class="badge badge-${escapeHtml(t.status)}">${escapeHtml(t.status)}</span>
            <span>${timeAgoGlobal(t.createdAt)}</span>
          </div>`).join("")}
      </div>`;
        resultsSlot.querySelectorAll("[data-admin-ticket]").forEach(row => row.addEventListener("click", () => {
            setAdminFolderState("tickets");
            const [guildId, ticketId] = row.dataset.adminTicket.split(":");
            openAdminTicketDetail(guildId, ticketId);
        }));
    }
    input.addEventListener("input", () => { clearTimeout(debounceTimer); debounceTimer = setTimeout(runSearch, 300); });
    const refreshBtn = document.getElementById("admin-ticket-refresh-btn");
    if (refreshBtn)
        refreshBtn.addEventListener("click", async () => {
            refreshBtn.disabled = true;
            refreshBtn.classList.add("btn-refreshing");
            try {
                await runSearch();
            }
            finally {
                refreshBtn.disabled = false;
                refreshBtn.classList.remove("btn-refreshing");
            }
        });
    runSearch();
}
const quickNavUnreadCounts = new Map();
function setQuickNavUnreadBadge(route, count) {
    const value = Math.max(0, Number(count) || 0);
    quickNavUnreadCounts.set(route,value);
    const button = document.querySelector(`[data-quick-route="${route}"]`);
    if (!button) return;
    button.querySelector(".quick-nav-unread")?.remove();
    if (!value) return;
    const badge = document.createElement("span"); badge.className = "quick-nav-unread";
    badge.textContent = value > 99 ? "99+" : String(value);
    badge.style.cssText = "display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;margin-left:auto;border-radius:999px;background:#dc2626;color:#fff;font-size:10px;font-weight:800;line-height:1";
    button.appendChild(badge);
}
async function renderMyCasesPanel(root) {
    const session = getSession();
    root.innerHTML = `<div class="dash-header"><div><h1 class="picker-heading">My Moderation Cases</h1><p class="picker-sub" id="my-cases-count">Loading your moderation history…</p></div><div class="dash-header-actions"><button class="btn btn-ghost btn-small" id="mc-read-all">Mark all read</button><button class="btn btn-ghost btn-small" id="mc-refresh">${icon("refresh")} Refresh</button></div></div><div id="mc-leaderboard-visibility" class="config-section" style="margin:12px 0"><b>Moderation leaderboard visibility</b><p class="field-hint">Choose per server whether your aggregate moderation totals may appear in its Developers API leaderboard. Individual cases and reasons are never shared.</p><div id="mc-leaderboard-options">${loadingBlock("Loading privacy settings…")}</div></div><div class="ticket-toolbar" style="margin:12px 0"><input class="search-input" id="mc-search" placeholder="Search by server, case ID, type or reason…" style="flex:1;min-width:220px"><select class="search-input" id="mc-status" aria-label="Filter by case status"><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="removed">Removed</option></select><select class="search-input" id="mc-server" aria-label="Filter by server"><option value="">All servers</option></select><select class="search-input" id="mc-type" aria-label="Filter by case type"><option value="">All case types</option></select><select class="search-input" id="mc-sort" aria-label="Sort moderation cases"><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="server">Server A–Z</option><option value="type">Case type</option></select></div><div id="my-cases-list">${loadingBlock("Loading cases…")}</div>`;
    let cases = [];
    const readKey = `nexoria_read_moderation_cases_${session?.user?.id || "guest"}`;
    const readCaseIds = new Set((()=>{try{return JSON.parse(localStorage.getItem(readKey)||"[]");}catch{return [];}})());
    const caseKey = c => String(c.globalCaseId || `${c.guildId||""}:${c.serverCaseId||c.id||c.createdAt||""}`);
    const list = root.querySelector("#my-cases-list");
    async function load() {
        list.innerHTML = loadingBlock("Loading cases…");
        try {
            const data = await api(`/my-moderation-cases?userId=${encodeURIComponent(session?.user?.id || "")}`);
            cases = Array.isArray(data.cases) ? data.cases : [];
            const serverSelect=root.querySelector("#mc-server"),typeSelect=root.querySelector("#mc-type");
            if(serverSelect)serverSelect.innerHTML='<option value="">All servers</option>'+[...new Set(cases.map(c=>String(c.guildId||"")))].filter(Boolean).map(id=>{const c=cases.find(x=>String(x.guildId)===id);return `<option value="${escapeHtml(id)}">${escapeHtml(c?.guildName||"Server")}</option>`;}).join("");
            if(typeSelect)typeSelect.innerHTML='<option value="">All case types</option>'+[...new Set(cases.map(c=>String(c.type||"")))].filter(Boolean).sort().map(type=>`<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join("");
            const unreadCount = cases.filter(c=>!readCaseIds.has(caseKey(c))).length;
            setQuickNavUnreadBadge("/my-cases", unreadCount);
            root.querySelector("#my-cases-count").textContent = `${cases.length} moderation case${cases.length === 1 ? "" : "s"} found across your servers${unreadCount ? ` · ${unreadCount} unread` : ""}`;
            paint();
            await renderLeaderboardVisibility();
        } catch (e) {
            list.innerHTML = `<div class="empty-state">Couldn't load your moderation cases: ${escapeHtml(e.message || "Unknown error")}</div>`;
            root.querySelector("#my-cases-count").textContent = "";
        }
    }
    async function renderLeaderboardVisibility() {
        const host=root.querySelector("#mc-leaderboard-options");
        const servers=[...new Map(cases.filter(c=>c.guildId).map(c=>[String(c.guildId),{id:String(c.guildId),name:String(c.guildName||"Server")}])).values()];
        if(!servers.length){host.innerHTML='<small class="field-hint">No server moderation history is available yet.</small>';return;}
        host.innerHTML=loadingBlock("Loading privacy settings…");
        const rows=await Promise.all(servers.map(async server=>{try{const pref=await api(`/guilds/${encodeURIComponent(server.id)}/developers/moderation-leaderboard-preference?userId=${encodeURIComponent(session?.user?.id||"")}`);return {...server,enabled:!!pref.enabled,error:""};}catch(e){return {...server,enabled:false,error:e.message||"Could not load"};}}));
        host.innerHTML=rows.map(server=>`<label style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--border-color,rgba(128,128,128,.18))"><input type="checkbox" data-mc-leaderboard="${escapeHtml(server.id)}" ${server.enabled?"checked":""} ${server.error?"disabled":""}><span><b>${escapeHtml(server.name)}</b><small class="field-hint" style="display:block">${server.error?escapeHtml(server.error):server.enabled?"Your aggregate totals are visible to approved API integrations.":"Your aggregate totals are hidden."}</small></span></label>`).join("");
        host.querySelectorAll("[data-mc-leaderboard]").forEach(input=>input.addEventListener("change",async()=>{const before=!input.checked;input.disabled=true;try{const result=await api(`/guilds/${encodeURIComponent(input.dataset.mcLeaderboard)}/developers/moderation-leaderboard-preference`,{method:"PUT",body:JSON.stringify({userId:session?.user?.id||"",enabled:input.checked})});input.checked=!!result.enabled;const status=input.closest("label")?.querySelector("small");if(status)status.textContent=result.enabled?"Your aggregate totals are visible to approved API integrations.":"Your aggregate totals are hidden.";}catch(e){input.checked=before;const status=input.closest("label")?.querySelector("small");if(status)status.textContent=e.message||"Could not update preference.";}finally{input.disabled=false;}}));
    }
    function paint() {
        const q = String(root.querySelector("#mc-search")?.value || "").trim().toLowerCase();
        const statusFilter=String(root.querySelector("#mc-status")?.value||"");
        const serverFilter=String(root.querySelector("#mc-server")?.value||"");
        const typeFilter=String(root.querySelector("#mc-type")?.value||"");
        const sort=String(root.querySelector("#mc-sort")?.value||"newest");
        const rows = cases.filter(c => {
            const status=c.removed?"removed":c.active?"active":"inactive";
            return (!statusFilter||status===statusFilter) && (!serverFilter||String(c.guildId||"")===serverFilter) && (!typeFilter||String(c.type||"")===typeFilter) && (!q || [c.guildName,c.globalCaseId,c.serverCaseId,c.type,c.reason,c.moderatorUsername].some(v => String(v || "").toLowerCase().includes(q)));
        }).sort((a,b)=>{
            if(sort==="oldest") return Date.parse(a.createdAt||0)-Date.parse(b.createdAt||0);
            if(sort==="server") return String(a.guildName||"").localeCompare(String(b.guildName||""));
            if(sort==="type") return String(a.type||"").localeCompare(String(b.type||""));
            return Date.parse(b.createdAt||0)-Date.parse(a.createdAt||0);
        });
        list.innerHTML = rows.length ? `<div class="my-cases-list">${rows.map((c,i) => {
            const status = c.removed ? "Removed" : c.active ? "Active" : "Inactive";
            const created = c.createdAt && Number.isFinite(Date.parse(c.createdAt)) ? new Date(c.createdAt).toLocaleString() : "Unknown date";
            const unread = !readCaseIds.has(caseKey(c));
            return `<details class="config-section my-case-card" data-case-index="${i}" data-case-key="${escapeHtml(caseKey(c))}"><summary style="display:flex;align-items:center;gap:12px;cursor:pointer;list-style:none"><span class="admin-case-id">${escapeHtml(c.serverCaseId || c.globalCaseId || "Case")}</span>${unread?'<span class="badge" style="background:#dc2626;color:white">UNREAD</span>':""}<span class="badge badge-${c.removed?"closed":c.active?"pending":"neutral"}">${escapeHtml(status)}</span><strong style="flex:1">${escapeHtml(String(c.type || "Moderation").toUpperCase())} · ${escapeHtml(c.guildName || "Server")}</strong><small>${escapeHtml(created)}</small></summary><div style="margin-top:12px;display:grid;gap:8px"><div><b>Case ID:</b> ${escapeHtml(c.globalCaseId || c.serverCaseId || "—")}</div><div><b>Reason:</b> ${escapeHtml(c.reason || "No reason provided")}</div><div><b>Moderator:</b> ${escapeHtml(c.moderatorUsername || "Unknown")}</div><div><b>Created:</b> ${escapeHtml(created)}</div>${c.guildInviteUrl?`<a class="btn btn-ghost btn-small" href="${escapeHtml(c.guildInviteUrl)}" target="_blank" rel="noopener noreferrer">${icon("external-link")} Open Discord server</a>`:""}<button type="button" class="btn btn-ghost btn-small" data-download-case="${i}">${icon("download")} Download case transcript</button>${c.closedAt?`<div><b>Closed:</b> ${escapeHtml(new Date(c.closedAt).toLocaleString())}${c.closureReason?` · ${escapeHtml(c.closureReason)}`:""}</div>`:""}</div></details>`;
        }).join("")}</div>` : `<div class="empty-state">${cases.length ? "No cases match your filters." : "You don't have any moderation cases recorded across your servers."}</div>`;
        list.querySelectorAll("details[data-case-key]").forEach(detail=>detail.addEventListener("toggle",()=>{
            if(!detail.open)return;
            readCaseIds.add(detail.dataset.caseKey);
            try{localStorage.setItem(readKey,JSON.stringify([...readCaseIds]));}catch{}
            const badge=detail.querySelector("summary .badge[style*='#dc2626']");badge?.remove();
            const unreadCount=cases.filter(c=>!readCaseIds.has(caseKey(c))).length;
            setQuickNavUnreadBadge("/my-cases", unreadCount);
            root.querySelector("#my-cases-count").textContent=`${cases.length} moderation case${cases.length===1?"":"s"} found across your servers${unreadCount?` · ${unreadCount} unread`:""}`;
        }));
        list.querySelectorAll("[data-download-case]").forEach(button=>button.addEventListener("click",()=>{
            const c=rows[Number(button.dataset.downloadCase)]; if(!c)return;
            const content=["NEXORIA MODERATION CASE TRANSCRIPT",`Server: ${c.guildName||"Unknown"}`,`Server case ID: ${c.serverCaseId||"—"}`,`Global case ID: ${c.globalCaseId||"—"}`,`Type: ${c.type||"Unknown"}`,`Status: ${c.removed?"Removed":c.active?"Active":"Inactive"}`,`User: ${c.username||c.userId||"Unknown"} (${c.userId||"—"})`,`Moderator: ${c.moderatorUsername||"Unknown"} (${c.moderatorId||"—"})`,`Reason: ${c.reason||"No reason provided"}`,`Created: ${c.createdAt||"Unknown"}`,`Closed: ${c.closedAt||"Not closed"}`,`Closure reason: ${c.closureReason||"—"}`].join("\\n");
            const blob=new Blob([content],{type:"text/plain;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");
            a.href=url;a.download=`nexoria-case-${String(c.serverCaseId||c.globalCaseId||"transcript").replace(/[^a-z0-9_-]/gi,"_")}.txt`;a.click();URL.revokeObjectURL(url);
        }));
    }
    root.querySelector("#mc-search")?.addEventListener("input", paint);
    root.querySelector("#mc-status")?.addEventListener("change",paint);
    root.querySelector("#mc-server")?.addEventListener("change",paint);
    root.querySelector("#mc-type")?.addEventListener("change",paint);
    root.querySelector("#mc-sort")?.addEventListener("change",paint);
    root.querySelector("#mc-read-all")?.addEventListener("click",()=>{
        cases.forEach(c=>readCaseIds.add(caseKey(c)));
        try{localStorage.setItem(readKey,JSON.stringify([...readCaseIds]));}catch{}
        paint();
        setQuickNavUnreadBadge("/my-cases", 0);
        const unreadCount=0;root.querySelector("#my-cases-count").textContent=`${cases.length} moderation case${cases.length===1?"":"s"} found across your servers`;
    });
    root.querySelector("#mc-refresh")?.addEventListener("click", load);
    await load();
}

const MY_TICKETS_COLUMNS = ["server", "subject", "content", "status", "created"];
const MY_TICKETS_COLUMN_LABELS = { server: "Server", subject: "Subject", content: "Content", status: "Status", created: "Created" };
async function renderMyTicketsPanel(root) {
    if (!root) return;
    const q = (id) => root.querySelector(`#${id}`);
    const isCurrent = () => !!(root.isConnected && q("my-tickets-count"));
    root.innerHTML = `
    <div class="dash-header">
      <div><h1 class="picker-heading">My Tickets</h1><p class="picker-sub" id="my-tickets-count">Loading…</p></div>
      <div class="dash-header-actions">
        <button class="btn btn-ghost btn-small" id="mt-read-all">Mark all read</button><button class="btn btn-ghost btn-small" id="mt-refresh-btn">${icon("refresh")} Refresh Tickets</button>
      </div>
    </div>
    <p class="field-hint" style="margin-bottom:10px">Use filters below to refine results</p>
    <div class="ticket-toolbar">
      <input type="text" class="search-input" id="mt-search" placeholder="Search tickets…">
      <div class="dropdown-anchor">
        <button class="btn btn-ghost btn-small" id="mt-status-btn">All Status ${icon("chevron-down")}</button>
        <div class="dropdown-panel-floating" id="mt-status-panel" style="display:none">
          <div class="dropdown-panel-item" data-mt-status="">All Status</div>
          <div class="dropdown-panel-item" data-mt-status="open">Active</div>
          <div class="dropdown-panel-item" data-mt-status="closed">Closed</div>
        </div>
      </div>
      <div class="dropdown-anchor">
        <button class="btn btn-ghost btn-small" id="mt-server-btn">Server ${icon("chevron-down")}</button>
        <div class="dropdown-panel-floating" id="mt-server-panel" style="display:none">
          <input type="text" class="dropdown-panel-search" id="mt-server-search" placeholder="Search tickets...">
          <div id="mt-server-options"></div>
        </div>
      </div>
      <div class="dropdown-anchor">
        <button class="btn btn-ghost btn-small" id="mt-subject-btn">Subject ${icon("chevron-down")}</button>
        <div class="dropdown-panel-floating" id="mt-subject-panel" style="display:none">
          <input type="text" class="dropdown-panel-search" id="mt-subject-search" placeholder="Search subjects...">
          <div id="mt-subject-options"></div>
        </div>
      </div>
      <div class="dropdown-anchor">
        <button class="btn btn-ghost btn-small" id="mt-date-btn">${icon("calendar")} Date range</button>
        <div class="dropdown-panel-floating" id="mt-date-panel" style="display:none"></div>
      </div>
    </div>
    <div id="my-tickets-list">${loadingBlock("Loading tickets…")}</div>`;
    const session = getSession();
    const ticketReadKey = `nexoria_read_tickets_${session?.user?.id || "guest"}`;
    const readTicketIds = new Set((()=>{try{return JSON.parse(localStorage.getItem(ticketReadKey)||"[]");}catch{return [];}})());
    const ticketKey = t => `${String(t.guildId||"")}:${String(t.id||t.ticketId||"")}`;
    let tickets = [];
    async function loadTickets() {
        tickets = (await api(`/tickets?userId=${session.user.id}`)).tickets || [];
    }
    try {
        await loadTickets();
        if (!isCurrent()) return;
    }
    catch (e) {
        if (!isCurrent()) return;
        q("my-tickets-list").innerHTML = `<div class="empty-state"><i class="ti ti-alert-triangle glyph"></i>Couldn't load your tickets: ${escapeHtml(e.message)}</div>`;
        if (q("my-tickets-count")) q("my-tickets-count").textContent = "";
        return;
    }
    if (q("my-tickets-count")) { const unread=tickets.filter(t=>!readTicketIds.has(ticketKey(t))).length; setQuickNavUnreadBadge("/my-tickets",unread); q("my-tickets-count").textContent = `~${tickets.length} ticket${tickets.length === 1 ? "" : "s"} found${unread?` · ${unread} unread`:""}`; }
    const filters = { query: "", status: "", server: "", subject: "", dateFrom: null, dateTo: null };
    function applyFiltersAndPaint() {
        let rows = tickets;
        if (filters.query) {
            const q = filters.query.toLowerCase();
            rows = rows.filter(t => (t.subject || "").toLowerCase().includes(q) || (t.guildName || "").toLowerCase().includes(q));
        }
        if (filters.status)
            rows = rows.filter(t => (filters.status === "open" ? t.status !== "closed" : t.status === "closed"));
        if (filters.server)
            rows = rows.filter(t => t.guildName === filters.server);
        if (filters.subject)
            rows = rows.filter(t => t.subject === filters.subject);
        if (filters.dateFrom)
            rows = rows.filter(t => new Date(t.createdAt) >= filters.dateFrom);
        if (filters.dateTo)
            rows = rows.filter(t => new Date(t.createdAt) <= filters.dateTo);
        paintMyTicketsList(rows, tickets, root, readTicketIds, ticketReadKey);
    }
    q("mt-search")?.addEventListener("input", (e) => { filters.query = e.target.value; applyFiltersAndPaint(); });
    wireFloatingDropdown("mt-status-btn", "mt-status-panel");
    root.querySelectorAll("[data-mt-status]").forEach(item => item.addEventListener("click", () => {
        filters.status = item.dataset.mtStatus;
        if (q("mt-status-btn")) q("mt-status-btn").innerHTML = `${item.textContent} ${icon("chevron-down")}`;
        closeAllFloatingDropdowns();
        applyFiltersAndPaint();
    }));
    wireFloatingDropdown("mt-server-btn", "mt-server-panel");
    function uniqueServersNow() {
        const map = new Map();
        for (const t of tickets) {
            const id = String(t.guildId || t.guildName || "");
            if (!id || map.has(id)) continue;
            map.set(id, { id, name: t.guildName || "Unknown server", icon: t.guildIcon || null, iconUrl: t.guildIconUrl || null });
        }
        return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name));
    }
    function paintServerOptions(query) {
        const q = (query || "").toLowerCase();
        const opts = uniqueServersNow().filter(s => s.name.toLowerCase().includes(q));
        q("mt-server-options").innerHTML = opts.map(s => `<div class="dropdown-panel-item" data-mt-server-opt="${escapeHtml(s.id)}" data-mt-server-name="${escapeHtml(s.name)}"><span style="display:flex;align-items:center;gap:9px">${guildIconHtml(s,"server-icon",40)}<span>${escapeHtml(s.name)}</span></span></div>`).join("") || `<div class="dropdown-panel-empty">No matches</div>`;
        root.querySelectorAll("[data-mt-server-opt]").forEach(item => item.addEventListener("click", () => {
            filters.server = item.dataset.mtServerName;
            if (q("mt-server-btn")) q("mt-server-btn").innerHTML = `${escapeHtml(filters.server)} ${icon("chevron-down")}`;
            closeAllFloatingDropdowns();
            applyFiltersAndPaint();
        }));
    }
    paintServerOptions("");
    q("mt-server-search")?.addEventListener("input", (e) => paintServerOptions(e.target.value));
    wireFloatingDropdown("mt-subject-btn", "mt-subject-panel");
    function uniqueSubjectsNow() { return [...new Set(tickets.map(t => t.subject).filter(Boolean))]; }
    function paintSubjectOptions(query) {
        const q = (query || "").toLowerCase();
        const opts = uniqueSubjectsNow().filter(s => s.toLowerCase().includes(q));
        q("mt-subject-options").innerHTML = opts.map(s => `<div class="dropdown-panel-item" data-mt-subject-opt="${escapeHtml(s)}">${escapeHtml(s)}</div>`).join("") || `<div class="dropdown-panel-empty">No matches</div>`;
        root.querySelectorAll("[data-mt-subject-opt]").forEach(item => item.addEventListener("click", () => {
            filters.subject = item.dataset.mtSubjectOpt;
            if (q("mt-subject-btn")) q("mt-subject-btn").innerHTML = `${escapeHtml(filters.subject)} ${icon("chevron-down")}`;
            closeAllFloatingDropdowns();
            applyFiltersAndPaint();
        }));
    }
    paintSubjectOptions("");
    q("mt-subject-search")?.addEventListener("input", (e) => paintSubjectOptions(e.target.value));
    wireFloatingDropdown("mt-date-btn", "mt-date-panel");
    paintDateRangePicker(q("mt-date-panel"), (from, to) => {
        filters.dateFrom = from;
        filters.dateTo = to;
        closeAllFloatingDropdowns();
        applyFiltersAndPaint();
    });
    q("mt-read-all")?.addEventListener("click",()=>{
        tickets.forEach(t=>readTicketIds.add(ticketKey(t)));
        try{localStorage.setItem(ticketReadKey,JSON.stringify([...readTicketIds]));}catch{}
        setQuickNavUnreadBadge("/my-tickets",0);
        if(q("my-tickets-count"))q("my-tickets-count").textContent=`~${tickets.length} ticket${tickets.length===1?"":"s"} found`;
        applyFiltersAndPaint();
    });
    const refreshBtn = q("mt-refresh-btn");
    if (!refreshBtn) return;
    refreshBtn.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        refreshBtn.classList.add("btn-refreshing");
        try {
            await loadTickets();
            if (!isCurrent()) return;
            if (q("my-tickets-count")) { const unread=tickets.filter(t=>!readTicketIds.has(ticketKey(t))).length; setQuickNavUnreadBadge("/my-tickets",unread); q("my-tickets-count").textContent = `~${tickets.length} ticket${tickets.length === 1 ? "" : "s"} found${unread?` · ${unread} unread`:""}`; }
            applyFiltersAndPaint();
        }
        catch (e) {
            await DCModal.alert(`Couldn't refresh tickets: ${e.message}`);
        }
        finally {
            refreshBtn.disabled = false;
            refreshBtn.classList.remove("btn-refreshing");
        }
    });
    applyFiltersAndPaint();
}
function closeAllFloatingDropdowns() {
    document.querySelectorAll(".dropdown-panel-floating").forEach(p => { p.style.display = "none"; });
}
function wireFloatingDropdown(btnId, panelId) {
    const btn = document.getElementById(btnId);
    const panel = document.getElementById(panelId);
    if (!btn || !panel || btn.dataset.dropdownWired === "1") return;
    btn.dataset.dropdownWired = "1";
    const position = () => {
        if (panel.style.display === "none") return;
        const rect = btn.getBoundingClientRect();
        const width = Math.max(260, Math.min(420, rect.width + 40));
        panel.style.width = `${width}px`;
        const maxH = Math.min(window.innerHeight - 24, 520);
        panel.style.maxHeight = `${maxH}px`;
        let left = rect.left;
        if (left + width > window.innerWidth - 12) left = window.innerWidth - width - 12;
        left = Math.max(12, left);
        let top = rect.bottom + 6;
        const measured = panel.getBoundingClientRect();
        if (top + Math.min(measured.height || 320, maxH) > window.innerHeight - 12) top = Math.max(12, rect.top - Math.min(measured.height || 320, maxH) - 6);
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
    };
    btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = panel.style.display !== "none";
        closeAllFloatingDropdowns();
        if (!isOpen) { panel.style.display = "block"; requestAnimationFrame(position); }
    });
    panel.addEventListener("click", (e) => e.stopPropagation());
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
}
document.addEventListener("click", (event) => {
    if (event.target.closest?.(".dropdown-panel-floating") || event.target.closest?.("[data-dropdown-button], .dropdown-anchor, .dropdown-panel-item")) return;
    closeAllFloatingDropdowns();
});
document.addEventListener("click", async (event) => {
    const el = event.target.closest?.("[data-ticket-user-id]");
    if (!el) return;
    event.stopPropagation();
    const wrap = el.closest("[data-ticket-guild][data-ticket-id]");
    if (!wrap) return;
    try {
        const p = await api(`/guilds/${encodeURIComponent(wrap.dataset.ticketGuild)}/tickets/${encodeURIComponent(wrap.dataset.ticketId)}/user/${encodeURIComponent(el.dataset.ticketUserId)}?requesterId=${encodeURIComponent(getSession()?.user?.id || "")}`);
        const profile = p.profile || {};
        const roles = Array.isArray(profile.roles) ? profile.roles : [];
        const roleHtml = roles.length ? roles.map(r => `<span class="ticket-profile-role" style="${r.color ? `--role-color:${escapeHtml(r.color)}` : ""}"><span class="ticket-profile-role-dot"></span>${escapeHtml(r.name)}</span>`).join("") : `<span class="field-hint">No roles were recorded.</span>`;
        DCModal.custom(`<div class="dc-modal-header"><h3>${escapeHtml(profile.displayName || profile.username || "Discord user")}</h3><p>@${escapeHtml(profile.username || "unknown")} · ${escapeHtml(profile.userId || "—")}</p></div><div class="dc-modal-body"><div class="ticket-profile-hero"><img src="${escapeHtml(profile.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png")}" alt=""><div><strong>${escapeHtml(profile.displayName || profile.username || "Unknown")}</strong><span>@${escapeHtml(profile.username || "unknown")}</span><span>User ID: ${escapeHtml(profile.userId || "—")}</span></div></div><div class="ticket-profile-section"><label>Highest colored role at time of ticket activity</label>${profile.highestColoredRole ? `<div class="ticket-profile-role featured" style="--role-color:${escapeHtml(profile.highestColoredRole.color || "#8D5BFF")}"><span class="ticket-profile-role-dot"></span>${escapeHtml(profile.highestColoredRole.name)}</div>` : `<div class="field-hint">No colored role was recorded.</div>`}</div><div class="ticket-profile-section"><label>Roles recorded at that time</label><div class="ticket-profile-roles">${roleHtml}</div></div><div class="field-hint" style="margin-top:14px">${profile.capturedAt ? `Snapshot captured ${new Date(profile.capturedAt).toLocaleString()}.` : "No historical snapshot was available; current Discord profile data was used."}</div></div><div class="dc-modal-footer"><button class="btn btn-primary btn-small" type="button" id="ticket-profile-close">Close</button></div>`, { maxWidth:"620px", onMount: r => r.querySelector("#ticket-profile-close")?.addEventListener("click",()=>DCModal.close()) });
    } catch (e) { DCModal.alert(e.message || "Couldn't load the Discord profile.", { title:"Profile unavailable" }); }
}, true);

function paintDateRangePicker(panel, onPick) {
    const now = new Date();
    let viewMonth = now.getMonth();
    let viewYear = now.getFullYear();
    let rangeStart = null, rangeEnd = null;
    function render() {
        const first = new Date(viewYear, viewMonth, 1);
        const startWeekday = first.getDay();
        const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
        const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        let cells = "";
        for (let i = 0; i < startWeekday; i++)
            cells += `<span class="dc-cal-cell dc-cal-empty"></span>`;
        for (let d = 1; d <= daysInMonth; d++) {
            const thisDate = new Date(viewYear, viewMonth, d);
            const isSelected = (rangeStart && thisDate.getTime() === rangeStart.getTime()) || (rangeEnd && thisDate.getTime() === rangeEnd.getTime());
            const inRange = rangeStart && rangeEnd && thisDate > rangeStart && thisDate < rangeEnd;
            cells += `<span class="dc-cal-cell ${isSelected ? "selected" : ""} ${inRange ? "in-range" : ""}" data-cal-day="${d}">${d}</span>`;
        }
        panel.innerHTML = `
      <div class="dc-cal-header">
        <button class="icon-btn" id="dc-cal-prev">${icon("arrow-left")}</button>
        <span>${monthNames[viewMonth]} ${viewYear}</span>
        <button class="icon-btn" id="dc-cal-next">${icon("chevron-right")}</button>
      </div>
      <div class="dc-cal-grid">${["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(d => `<span class="dc-cal-dow">${d}</span>`).join("")}${cells}</div>
      <div class="dc-cal-footer">
        <button class="btn btn-ghost btn-small" id="dc-cal-clear">Clear</button>
        <button class="btn btn-primary btn-small" id="dc-cal-apply">Apply</button>
      </div>`;
        panel.querySelector("#dc-cal-prev").addEventListener("click", () => {
            viewMonth--;
            if (viewMonth < 0) {
                viewMonth = 11;
                viewYear--;
            }
            render();
        });
        panel.querySelector("#dc-cal-next").addEventListener("click", () => {
            viewMonth++;
            if (viewMonth > 11) {
                viewMonth = 0;
                viewYear++;
            }
            render();
        });
        panel.querySelectorAll("[data-cal-day]").forEach(cell => cell.addEventListener("click", () => {
            const d = new Date(viewYear, viewMonth, Number(cell.dataset.calDay));
            if (!rangeStart || (rangeStart && rangeEnd)) {
                rangeStart = d;
                rangeEnd = null;
            }
            else if (d < rangeStart) {
                rangeEnd = rangeStart;
                rangeStart = d;
            }
            else {
                rangeEnd = d;
            }
            render();
        }));
        panel.querySelector("#dc-cal-clear").addEventListener("click", () => { rangeStart = null; rangeEnd = null; onPick(null, null); });
        panel.querySelector("#dc-cal-apply").addEventListener("click", () => onPick(rangeStart, rangeEnd || rangeStart));
    }
    render();
}
function openerPreviewHtml(t) {
    const opener = t.opener;
    const displayName = opener?.displayName || t.openedBy || "Unknown";
    const userId = opener?.id || t.openedById || "";
    const avatar = opener?.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png";
    return `
    <span class="opener-preview">
      <img class="opener-preview-avatar" src="${escapeHtml(avatar)}" alt="">
      <span class="opener-preview-text">
        <span class="opener-preview-name">${escapeHtml(displayName)}</span>
        ${userId ? `<span class="opener-preview-id">${escapeHtml(userId)}</span>` : ""}
      </span>
    </span>`;
}
function paintMyTicketsList(rows, allTickets, root = document, readTicketIds = new Set(), ticketReadKey = "") {
    const list = root.querySelector("#my-tickets-list");
    if (!list) return;
    if (rows.length === 0) {
        list.innerHTML = `<div class="empty-state"><i class="ti ti-ticket-off glyph"></i>${allTickets.length === 0 ? "You haven't opened any tickets yet." : "No tickets match."}</div>`;
        return;
    }
    const cols = MY_TICKETS_COLUMNS;
    const colWidths = { server: "1fr", subject: "1fr", content: "1.6fr", status: "100px", created: "120px" };
    const gridTemplate = cols.map(c => colWidths[c]).join(" ");
    const colLabel = MY_TICKETS_COLUMN_LABELS;
    const cellHtml = {
        server: (t) => `<span style="display:flex;align-items:center;gap:8px">${guildIconHtml({id:t.guildId,icon:t.guildIcon,iconUrl:t.guildIconUrl,name:t.guildName||"Unknown server"}, "server-icon", 32)} ${escapeHtml(t.guildName || "Unknown server")}</span>`,
        subject: (t) => `<span class="cc-trigger-chip" style="background:rgba(139,92,246,.14);color:var(--violet);border-color:rgba(139,92,246,.3)">${escapeHtml(t.subject || "No subject")}</span>`,
        content: (t) => escapeHtml((t.messages && t.messages[0]?.content) || "—").slice(0, 80),
        status: (t) => `<span class="badge badge-${t.status}">${t.status}</span>`,
        created: (t) => timeAgoGlobal(t.createdAt),
    };
    list.innerHTML = `
    <div class="ticket-table">
      <div class="ticket-row head" style="grid-template-columns:${gridTemplate}">${cols.map(c => `<span>${colLabel[c]}</span>`).join("")}</div>
      ${rows.map(t => `
        <div class="ticket-row ticket-row-clickable" style="grid-template-columns:${gridTemplate}" data-my-ticket="${t.guildId}:${t.id}">
          ${cols.map((c,index) => `<span>${index===0&&!readTicketIds.has(`${String(t.guildId||"")}:${String(t.id||t.ticketId||"")}`)?'<span style="display:inline-flex;align-items:center;gap:5px;color:#dc2626;font-size:11px;font-weight:800;margin-right:6px"><i style="width:7px;height:7px;border-radius:50%;background:#dc2626;display:inline-block"></i>NEW</span>':""}${cellHtml[c](t)}</span>`).join("")}
        </div>`).join("")}
    </div>`;
    list.querySelectorAll("[data-my-ticket]").forEach(row => row.addEventListener("click", () => {
        const [guildId, ticketId] = row.dataset.myTicket.split(":");
        const key=`${guildId}:${ticketId}`;readTicketIds.add(key);try{if(ticketReadKey)localStorage.setItem(ticketReadKey,JSON.stringify([...readTicketIds]));}catch{}
        setQuickNavUnreadBadge("/my-tickets",allTickets.filter(t=>!readTicketIds.has(`${String(t.guildId||"")}:${String(t.id||t.ticketId||"")}`)).length);
        openMyTicketDetail(guildId, ticketId);
    }));
}
async function openMyTicketDetail(guildId, ticketId, updateUrl = true) {
    try { const userId=getSession()?.user?.id||"guest", key=`nexoria_read_tickets_${userId}`, ids=new Set(JSON.parse(localStorage.getItem(key)||"[]"));ids.add(`${guildId}:${ticketId}`);localStorage.setItem(key,JSON.stringify([...ids])); } catch {}
    if (updateUrl)
        routes.go(routes.myTicketUrl(guildId, ticketId));
    const root = document.getElementById("picker-panel-root");
    if (!root) return;
    root.innerHTML = `
    <button class="btn btn-ghost btn-small" id="mt-back">${icon("arrow-left")} Back to Tickets</button>
    <div id="mt-detail-body" style="margin-top:16px">${loadingBlock("Loading ticket…")}</div>`;
    document.getElementById("mt-back")?.addEventListener("click", () => { routes.go("/my-tickets"); renderMyTicketsPanel(root); });
    await paintTicketDetailBody(document.getElementById("mt-detail-body"), guildId, ticketId);
}
async function paintTicketDetailBody(body, guildId, ticketId) {
    const session = getSession();
    let data;
    try {
        data = await api(`/guilds/${guildId}/tickets/${ticketId}/transcript?requesterId=${session?.user?.id || ""}`);
    }
    catch (e) {
        body.innerHTML = `<div class="empty-state"><i class="ti ti-lock-off glyph"></i>${escapeHtml(e.message || "Couldn't load this ticket.")}</div>`;
        return;
    }
    const { ticket, messages, hasLog, opener, claimer, closer, guildName, guildIcon } = data;
    const canManagePrivateTicket = String(session?.user?.id || "") === String(ticket?.openedById || "");
    const ticketGuild = { id: guildId, name: guildName || "Discord server", icon: guildIcon || "" };
    body.innerHTML = `
    <div class="ticket-detail-layout" data-ticket-guild="${escapeHtml(guildId)}" data-ticket-id="${escapeHtml(ticketId)}">
      <div class="ticket-detail-main">
        <div class="ticket-server-profile">${guildIconHtml(ticketGuild, "ticket-server-profile-icon", 96)}<div><span class="ticket-server-profile-kicker">SERVER</span><strong>${escapeHtml(guildName || "Discord server")}</strong><small>Ticket #${escapeHtml(String(ticket.number ?? ticket.id))}</small></div></div>
        <h3 style="font-size:16px;font-weight:700">${escapeHtml(ticket.subject || "No subject")} <span class="field-hint" style="font-weight:400">Server #${escapeHtml(String(ticket.number ?? ticket.id))} · Global #${escapeHtml(String(ticket.globalNumber ?? ticket.id))}</span></h3>
        <div class="field-hint" style="margin:6px 0 14px"><span class="badge badge-${ticket.status}">${ticket.status}</span> · ${escapeHtml(ticket.subject || "General")} · Created ${timeAgoGlobal(ticket.createdAt)}</div>
        <div style="display:flex;justify-content:flex-end;margin:0 0 10px">${transcriptDownloadButton("my-ticket-transcript-download")}</div>
        <div class="transcript-body" style="max-height:60vh">
          ${!hasLog
        ? `<div class="empty-state"><i class="ti ti-message-off glyph"></i>No message log available for this ticket.</div>`
        : messages.length === 0
            ? `<div class="empty-state"><i class="ti ti-message-off glyph"></i>No messages were sent in this ticket.</div>`
            : messages.map(m => `
                <div class="msg-container ${m.deleted ? "deleted" : ""}" style="${m.authorColor ? `--message-role-color:${escapeHtml(m.authorColor)};border-left-color:${escapeHtml(m.authorColor)}` : ""}">
                  <img class="msg-container-avatar" src="${m.authorAvatar ? escapeHtml(m.authorAvatar) : "https://cdn.discordapp.com/embed/avatars/0.png"}" alt="">
                  <div class="msg-container-body">
                    <div class="msg-container-meta">
                      <span class="msg-container-author" ${m.authorId ? `data-member-id="${escapeHtml(m.authorId)}"` : ""} style="${m.authorColor ? `color:${escapeHtml(m.authorColor)}` : ""}">${escapeHtml(m.authorName)}</span>
                      ${m.authorIsBot ? `<span class="staff-tag" style="background:rgba(125,211,252,.14);color:var(--sky, #7dd3fc)">APP</span>` : ""}
                      ${m.authorIsStaff ? `<span class="staff-tag">STAFF</span>` : ""}
                      <span class="msg-container-time">${new Date(m.createdAt).toLocaleString()}</span>
                      ${m.deleted ? `<span class="transcript-msg-deleted-tag"><i class="ti ti-trash"></i> deleted</span>` : ""}
                    </div>
                    <div class="msg-container-content">${escapeHtml(m.content) || `<span class="field-hint">(no text content)</span>`}</div>${ticketAttachmentsHtml(m)}
                  </div>
                </div>`).join("")}
        </div>
      </div>
      <div class="ticket-detail-sidebar">
        <h4>Ticket Information</h4>
        <div class="ticket-info-row"><i class="ti ti-user"></i><div><div class="ticket-info-label">Author</div><div class="ticket-info-val">${userDisplayHtml(opener, ticket.openedById || ticket.openedBy)}</div></div></div>
        <div class="ticket-info-row">${icon("calendar")}<div><div class="ticket-info-label">Created</div><div class="ticket-info-val">${timeAgoGlobal(ticket.createdAt)}</div></div></div>
        <div class="ticket-info-row"><i class="ti ti-tag"></i><div><div class="ticket-info-label">Subject</div><div class="ticket-info-val"><span class="cc-trigger-chip" style="background:rgba(139,92,246,.14);color:var(--violet);border-color:rgba(139,92,246,.3)">${escapeHtml(ticket.subject || "—")}</span></div></div></div>
        <div class="ticket-info-row"><i class="ti ti-lock"></i><div><div class="ticket-info-label">Claimed By</div><div class="ticket-info-val">${ticket.claimedBy ? userDisplayHtml(claimer, ticket.claimedById || ticket.claimedBy) : `<span class="field-hint">Not claimed yet</span>`}</div>${ticket.claimedById && String(ticket.claimedById) === String(session?.user?.id) && ticket.status !== "closed" ? `<button type="button" class="btn btn-ghost btn-small" id="ticket-unclaim-btn" style="margin-top:8px">${icon("unlock")} Unclaim ticket</button>` : ""}</div></div>
        ${ticket.status === "closed" ? `
        <div class="ticket-info-row"><i class="ti ti-lock-check"></i><div><div class="ticket-info-label">Closed By</div><div class="ticket-info-val">${userDisplayHtml(closer, ticket.closedById || ticket.closedBy)}</div><div class="field-hint">${timeAgoGlobal(ticket.closedAt)}</div></div></div>`
        : `<div class="field-hint" style="margin-top:8px"><i class="ti ti-lock-open"></i> This ticket hasn't been closed yet.</div>`}
        ${canManagePrivateTicket ? `<div class="ticket-share-block" id="ticket-share-block-wrap"><div id="ticket-share-controls">${loadingBlock("")}</div></div>` : ""}
        ${canManagePrivateTicket ? `<div class="ticket-share-block" id="ticket-review-block"><div id="ticket-review-controls">${loadingBlock("")}</div></div>` : ""}
        <div class="ticket-share-block" id="ticket-report-block"><div id="ticket-report-controls">${loadingBlock("")}</div></div>
      </div>
    </div>`;
    hydrateTicketAttachments(body.querySelector(".transcript-body"), { mode: "user", guildId, ticketId: ticket.id });
    document.getElementById("my-ticket-transcript-download")?.addEventListener("click", () => downloadTicketTranscript({ ticket, messages, opener, claimer, closer, guildName, guildIcon, guildId }));
    document.getElementById("ticket-unclaim-btn")?.addEventListener("click", async () => {
        const btn = document.getElementById("ticket-unclaim-btn"); if (!btn) return; btn.disabled = true;
        try { await api(`/guilds/${guildId}/tickets/${ticketId}/unclaim`, { method:"POST", body:JSON.stringify({ requesterId: session?.user?.id || "" }) }); await paintTicketDetailBody(body, guildId, ticketId); }
        catch(e) { btn.disabled = false; await DCModal.alert(e.message || "Could not unclaim ticket.", { title:"Couldn't unclaim ticket" }); }
    });
    paintTicketReportControls(document.getElementById("ticket-report-controls"), guildId, ticketId);
    if (canManagePrivateTicket) {
        paintTicketShareControls(document.getElementById("ticket-share-controls"), guildId, ticketId, ticket);
        if (document.getElementById("ticket-review-controls")) paintTicketReviewControls(document.getElementById("ticket-review-controls"), guildId, ticketId, ticket);
    }
}
async function paintTicketReviewControls(slot, guildId, ticketId, ticket) {
    const session = getSession();
    try {
        const d = await api(`/guilds/${guildId}/tickets/${ticketId}/review?requesterId=${encodeURIComponent(session?.user?.id || "")}`);
        let selected = d.review?.rating || 0;
        selected = Math.max(0, Math.min(10, Number(selected) || 0));
        slot.innerHTML = `<div class="config-row-label">Private support review</div><div class="field-hint" style="margin:6px 0 10px">Choose any score from 0 to 10. You can type a value or use the controls in 0.1 steps.</div><div class="rating-editor"><input id="ticket-review-range" type="range" min="0" max="10" step="0.1" value="${selected}" aria-label="Support score"><div class=\"rating-editor-row\"><div class=\"nx-num\" data-score><button type=\"button\" class=\"nx-num-btn\" data-score-step=\"-0.1\" aria-label=\"Decrease\">−</button><input id=\"ticket-review-number\" type=\"text\" inputmode=\"decimal\" autocomplete=\"off\" value=\"${selected.toFixed(1)}\" aria-label=\"Support score value\"><button type=\"button\" class=\"nx-num-btn\" data-score-step=\"0.1\" aria-label=\"Increase\">+</button></div><span>/ 10</span></div></div><label class="field-hint" for="ticket-review-comment" style="display:block;margin-top:10px">Review comment (optional, up to 2,000 characters)</label><textarea id="ticket-review-comment" maxlength="2000" rows="3" class="dc-textarea" placeholder="Describe your support experience…">${escapeHtml(d.review?.comment || "")}</textarea><div class="field-row-inline" style="margin-top:8px"><button class="btn btn-primary btn-small" id="ticket-review-save">${icon("star")} ${d.review ? `Update ${selected.toFixed(1)}/10` : `Submit score`}</button>${d.review ? `<button class="btn btn-ghost btn-small" id="ticket-review-remove">Remove review</button>` : ""}</div>`;
        const range=slot.querySelector("#ticket-review-range"), number=slot.querySelector("#ticket-review-number"), comment=slot.querySelector("#ticket-review-comment"), save=slot.querySelector("#ticket-review-save");
        // The text box accepts both 5.0 and 5,0 and never rewrites what you are typing; it is tidied when you leave the box.
        const parseScore=(t)=>{ const v=Number(String(t).trim().replace(",",".")); return Number.isFinite(v)?Math.max(0,Math.min(10,Math.round(v*10)/10)):null; };
        const sync=(value,fmt=true)=>{ const n=parseScore(value); if(n===null) return; selected=n; range.value=String(n); if(fmt) number.value=n.toFixed(1); save.textContent=`Update ${n.toFixed(1)}/10`; };
        range.addEventListener("input",()=>sync(range.value));
        number.addEventListener("input",()=>sync(number.value,false));
        number.addEventListener("blur",()=>{ sync(number.value); if(parseScore(number.value)===null) number.value=selected.toFixed(1); });
        number.addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); sync(number.value); } else if(e.key==="ArrowUp"||e.key==="ArrowDown"){ e.preventDefault(); sync((parseScore(number.value)??selected)+(e.key==="ArrowUp"?0.1:-0.1)); } });
        slot.querySelectorAll("[data-score-step]").forEach(b=>b.addEventListener("click",()=>sync((parseScore(number.value)??selected)+Number(b.dataset.scoreStep))));
        document.getElementById("ticket-review-save")?.addEventListener("click", async () => {
            try {
                await api(`/guilds/${guildId}/tickets/${ticketId}/review`, { method: "PUT", body: JSON.stringify({ requesterId: session.user.id, rating: selected, comment: comment?.value || "" }) });
                await DCModal.alert("Thanks for voting on your support experience. You can change it whenever you want.", { title: "Review saved" });
                paintTicketReviewControls(slot, guildId, ticketId, ticket);
            }
            catch (e) {
                DCModal.alert(e.message, { title: "Couldn't save review" });
            }
        });
        document.getElementById("ticket-review-remove")?.addEventListener("click", async () => {
            try {
                await api(`/guilds/${guildId}/tickets/${ticketId}/review?requesterId=${encodeURIComponent(session.user.id)}`, { method: "DELETE" });
                paintTicketReviewControls(slot, guildId, ticketId, ticket);
            }
            catch (e) {
                DCModal.alert(e.message, { title: "Couldn't remove review" });
            }
        });
    }
    catch (e) {
        slot.innerHTML = `<div class="field-hint">${escapeHtml(e.message || "Review unavailable")}</div>`;
    }
}
async function paintTicketShareControls(slot, guildId, ticketId, ticket) {
    const session = getSession();
    const forcedOn = Boolean(ticket.sharingForcedByAdminId);
    const forcedOff = Boolean(ticket.sharingDisabledByAdminId);
    const sharingEnabled = ticket.sharingEnabled === true;
    const shareUrl = ticket.currentShareId ? `${window.location.origin}${getSiteBasePath().replace(/\/$/, "")}/share/${ticket.currentShareId}` : null;
    let message = "Sharing is off for this ticket. You can enable it here whenever you want.";
    if (forcedOn) message = "An administrator force-enabled sharing for this ticket. Only an administrator can disable it.";
    if (forcedOff) message = "Ticket sharing was disabled by an administrator. Contact your server administrator first; if that does not resolve it, contact NEXORIA administrators in the NEXORIA Community Discord.";
    slot.innerHTML = `<div class="config-row-label" style="margin-bottom:8px">Ticket sharing</div>
      <div class="field-hint" style="margin-bottom:8px">${message}</div>` +
      (forcedOff ? `<div class="field-hint" style="color:var(--red)">Sharing cannot be re-enabled from this ticket while an administrator's restriction is active.</div>` :
       !sharingEnabled ? `<button class="btn btn-primary btn-small" id="ticket-share-enable">${icon("link")} Enable sharing</button>` :
       shareUrl ? `<div class="dc-share-link"><input type="text" readonly value="${escapeHtml(shareUrl)}" id="ticket-share-url"></div><div class="field-row-inline" style="margin-top:8px"><button class="btn btn-ghost btn-small" id="ticket-share-copy">${icon("copy")} Copy</button><button class="btn btn-ghost btn-small" id="ticket-share-regen">${icon("refresh")} Regenerate</button>${!forcedOn ? `<button class="btn btn-ghost btn-small danger" id="ticket-share-disable">${icon("link-off")} Disable sharing</button>` : ""}</div>` : `<button class="btn btn-primary btn-small" id="ticket-share-create">${icon("link")} Create share link</button>`);
    const enableBtn = document.getElementById("ticket-share-enable");
    if (enableBtn) enableBtn.addEventListener("click", async () => {
        enableBtn.disabled = true;
        try { await api(`/guilds/${guildId}/tickets/${ticketId}/sharing`, { method:"PUT", body:JSON.stringify({ enabled:true, requesterId:session?.user?.id||"" }) }); await refreshShareControls(); }
        catch (e) { await DCModal.alert(e.message || "Couldn't enable sharing.", { title:"Ticket sharing unavailable" }); }
        finally { enableBtn.disabled = false; }
    });
    const createBtn = document.getElementById("ticket-share-create");
    if (createBtn) createBtn.addEventListener("click", async () => { try { await api(`/guilds/${guildId}/tickets/${ticketId}/share`, { method:"POST", body:JSON.stringify({ requesterId:session?.user?.id }) }); await refreshShareControls(); } catch(e) { await DCModal.alert(`Couldn't create share link: ${e.message}`); } });
    const copyBtn = document.getElementById("ticket-share-copy");
    if (copyBtn) copyBtn.addEventListener("click", () => { const input=document.getElementById("ticket-share-url"); input?.select(); navigator.clipboard?.writeText(shareUrl).catch(()=>{}); });
    const disableBtn = document.getElementById("ticket-share-disable");
    if (disableBtn) disableBtn.addEventListener("click", async () => { const ok=await DCModal.confirm("This disables sharing for this ticket and immediately invalidates the current public link. You can enable sharing again later.",{title:"Disable ticket sharing",confirmLabel:"Disable",danger:true}); if(!ok)return; try { await api(`/guilds/${guildId}/tickets/${ticketId}/sharing`,{method:"PUT",body:JSON.stringify({enabled:false,requesterId:session?.user?.id||""})}); await refreshShareControls(); } catch(e){ await DCModal.alert(`Couldn't disable sharing: ${e.message}`); } });
    const regenBtn = document.getElementById("ticket-share-regen");
    if (regenBtn) regenBtn.addEventListener("click", async () => { const ok=await DCModal.confirm("The old link will stop working immediately. Continue?",{title:"Regenerate share link",confirmLabel:"Regenerate"}); if(!ok)return; try { await api(`/guilds/${guildId}/tickets/${ticketId}/share`,{method:"POST",body:JSON.stringify({requesterId:session?.user?.id})}); await refreshShareControls(); } catch(e){ await DCModal.alert(`Couldn't regenerate: ${e.message}`); } });
    async function refreshShareControls(){ try { const fresh=await api(`/guilds/${guildId}/tickets/${ticketId}/transcript?requesterId=${session?.user?.id||""}`); paintTicketShareControls(slot,guildId,ticketId,fresh.ticket); } catch{} }
}

async function enterSharePage(shareId) {
    showScreen("screen-share");
    const root = document.getElementById("share-root");
    root.innerHTML = loadingBlock("Loading ticket…");
    try {
        const data = await api(`/share/tickets/${shareId}`);
        const { ticket, guildName, guildIcon, messages, opener, claimer, closer } = data;
        const profileHtml = (profile, fallback) => {
            const name = profile?.displayName || profile?.username || fallback || "Unknown";
            const avatar = profile?.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png";
            return `<span class="shared-ticket-person"><img src="${escapeHtml(avatar)}" alt=""><strong>${escapeHtml(name)}</strong></span>`;
        };
        const infoRow = (label, value) => `<div class="shared-ticket-info-row"><span class="shared-ticket-info-label">${escapeHtml(label)}</span><span class="shared-ticket-info-value">${value}</span></div>`;
        root.innerHTML = `
      <div class="brand-row" style="margin-bottom:18px"><div class="brand-glyph"><img src="${siteAsset("images/logo.png")}" alt="NEXORIA logo"></div>NEXORIA</div>
      <div class="modal-panel shared-ticket-page" style="max-width:980px;max-height:none;margin:0 auto">
        <div class="transcript-header">
          <div>
            <h3 style="font-size:16px;font-weight:700">${escapeHtml(ticket.subject || "No subject")} <span class="field-hint" style="font-weight:400">#${escapeHtml(String(ticket.number ?? ticket.id))}</span></h3>
            <div class="field-hint" style="margin-top:2px">${escapeHtml(guildName)} · <span class="badge badge-${escapeHtml(ticket.status)}">${escapeHtml(ticket.status)}</span></div>
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;margin:-4px 0 12px">${transcriptDownloadButton("shared-ticket-transcript-download")}</div>
        <div class="shared-ticket-info-grid">
          ${infoRow("Author", profileHtml(opener, ticket.openedById || ticket.openedBy))}
          ${infoRow("Created", timeAgoGlobal(ticket.createdAt))}
          ${infoRow("Subject", escapeHtml(ticket.subject || "—"))}
          ${infoRow("Claimed By", ticket.claimedBy ? profileHtml(claimer, ticket.claimedById || ticket.claimedBy) : "<span class=\"field-hint\">Not claimed yet</span>")}
          ${infoRow("Closed By", ticket.closedBy ? profileHtml(closer, ticket.closedById || ticket.closedBy) : "<span class=\"field-hint\">Not closed</span>")}
        </div>
        <div class="field-hint shared-ticket-private-note">Ticket ratings and other private review information are not displayed on shared ticket pages.</div>
        <div class="transcript-body" style="max-height:70vh">
          ${messages.length === 0
            ? `<div class="empty-state"><i class="ti ti-message-off glyph"></i>No messages were sent in this ticket.</div>`
            : messages.map(m => `
              <div class="transcript-msg ${m.deleted ? "deleted" : ""}">
                <img class="transcript-msg-avatar" src="${m.authorAvatar ? escapeHtml(m.authorAvatar) : "https://cdn.discordapp.com/embed/avatars/0.png"}" alt="">
                <div class="transcript-msg-body">
                  <div class="transcript-msg-meta">
                    <span class="transcript-msg-author" ${m.authorId ? `data-member-id="${escapeHtml(m.authorId)}"` : ""}${ticket?.guildId ? ` data-guild-id="${escapeHtml(ticket.guildId)}"` : ""}>${escapeHtml(m.authorName || "Unknown")}</span>
                    ${m.authorIsStaff ? `<span class="staff-tag">STAFF</span>` : ""}
                    <span class="transcript-msg-time">${new Date(m.createdAt).toLocaleString()}</span>
                  </div>
                  <div class="transcript-msg-content">${escapeHtml(m.content) || `<span class="field-hint">(no text content)</span>`}</div>${ticketAttachmentsHtml(m)}
                </div>
              </div>`).join("")}
        </div>
      </div>`;
        hydrateTicketAttachments(document.querySelector(".transcript-body"), { mode: "share", shareId, guildId: ticket.guildId, ticketId: ticket.id });
        document.getElementById("shared-ticket-transcript-download")?.addEventListener("click", () => downloadTicketTranscript({ ticket, messages, opener, claimer, closer, guildName, guildIcon, guildId: ticket.guildId || null, source: { mode: "share", shareId } }));
    }
    catch (e) {
        root.innerHTML = `
      <div class="brand-row" style="margin-bottom:18px"><div class="brand-glyph"><img src="${siteAsset("images/logo.png")}" alt="NEXORIA logo"></div>NEXORIA</div>
      <div class="empty-state"><i class="ti ti-link-off glyph"></i>${escapeHtml(e.message || "This share link is invalid.")}</div>`;
    }
}
const CORE_PANELS = [];
let modulesLoaded = false;
let modulesLoadingPromise = null;
let modulesRetryTimer = null;
let modulesRetryAttempt = 0;
function loadScript(src) {
    return new Promise((resolve, reject) => {
        const existing = [...document.scripts].find(s => s.dataset.nexoriaSrc === src || s.src === src);
        if (existing && existing.dataset.nexoriaLoaded === "1") { resolve(); return; }
        if (existing && existing._nexoriaPromise) { existing._nexoriaPromise.then(resolve, reject); return; }
        if (existing && existing.dataset.nexoriaLoadFailed === "1") existing.remove();
        const s = existing || document.createElement("script");
        s.src = src;
        s.async = true;
        s.dataset.nexoriaSrc = src;
        s._nexoriaPromise = new Promise((res, rej) => {
            s.onload = () => { s.dataset.nexoriaLoaded = "1"; s.dataset.nexoriaLoadFailed = "0"; res(); };
            s.onerror = () => { s.dataset.nexoriaLoadFailed = "1"; rej(new Error(`Failed to load ${src}`)); };
        });
        s._nexoriaPromise.then(resolve, reject);
        if (!existing) document.body.appendChild(s);
    });
}
function loadStyle(href) {
    if (document.querySelector(`link[href="${href}"]`))
        return;
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = href;
    l.dataset.nexoriaModuleStyle = "1";
    l.dataset.nexoriaStyleHref = href;
    l.onload = () => { l.dataset.nexoriaLoaded = "1"; };
    l.onerror = () => {
        console.warn(`[modules] Failed to load stylesheet ${href}; the rest of the dashboard will continue rendering.`);
        l.dataset.nexoriaLoadFailed = "1";
        l.remove();
        scheduleModulesRetry(`stylesheet failed: ${href}`);
    };
    document.head.appendChild(l);
}
function scheduleModulesRetry(reason = "temporary module/network failure") {
    if (modulesLoaded || modulesRetryTimer)
        return;
    modulesRetryAttempt = Math.min(modulesRetryAttempt + 1, 8);
    const delay = Math.min(15000, 1000 * Math.pow(1.6, modulesRetryAttempt - 1));
    console.warn(`[modules] ${reason}; retrying in ${Math.round(delay)}ms.`);
    modulesRetryTimer = setTimeout(async () => {
        modulesRetryTimer = null;
        try {
            await ensureModulesLoaded();
            if (modulesLoaded) {
                modulesRetryAttempt = 0;
                if (document.getElementById("screen-dashboard")?.classList.contains("active")) {
                    buildSidebar(currentGuildDisabledModules);
                    try {
                        if (window.DC?.pageDirty) return;
                        switchPanel(currentPanelId, false, currentTab);
                    }
                    catch (e) {
                        console.warn("[modules] recovered module render failed:", e);
                    }
                }
            }
        }
        catch (e) {
            scheduleModulesRetry(e?.message || "module retry failed");
        }
    }, delay);
}
async function ensureModulesLoaded() {
    if (modulesLoaded) return true;
    if (modulesLoadingPromise) return modulesLoadingPromise;
    modulesLoadingPromise = (async () => {
        const failures = [];
        const localManifest = {
            shared: ["_shared/_registry.js", "_shared/_variables.js", "_shared/_dropdown.js"],
            modules: [
                { id: "ticket-tool", js: "ticket-tool/Code/ticket-tool.js", css: "ticket-tool/Code/ticket-tool.css", advancedJs: null },
                { id: "custom-commands", js: "custom-commands/Code/custom-commands.js", css: "custom-commands/Code/custom-commands.css", advancedJs: "custom-commands/Code/custom-commands-advanced.js" },
                { id: "moderation", js: "moderation/Code/moderation.js", css: "moderation/Code/moderation.css", advancedJs: null },
                { id: "logging", js: "logging/Code/logging.js", css: "logging/Code/logging.css", advancedJs: null },
                { id: "honeypot", js: "honeypot/Code/honeypot.js", css: "honeypot/Code/honeypot.css", advancedJs: null },
                { id: "verification", js: "verification/Code/verification.js", css: "verification/Code/verification.css", advancedJs: null },
                { id: "developers", js: "developers/Code/developers.js", css: "developers/Code/developers.css", advancedJs: null },
                { id: "event-manager", js: "event-manager/Code/event-manager.js", css: "event-manager/Code/event-manager.css", advancedJs: null },
                { id: "server-stats", js: "server-stats/Code/server-stats.js", css: "server-stats/Code/server-stats.css", advancedJs: null },
                { id: "member-automation", js: "member-automation/Code/member-automation.js", css: "member-automation/Code/member-automation.css", advancedJs: null },
                { id: "reaction-roles", js: "reaction-roles/Code/reaction-roles.js", css: "reaction-roles/Code/reaction-roles.css", advancedJs: null },
                { id: "webhook", js: "webhook/Code/webhook.js", css: "webhook/Code/webhook.css", advancedJs: null },
                { id: "setup", js: "setup/Code/setup.js", css: "setup/Code/setup.css", advancedJs: null },
            ]
        };
        try {
            let manifest = null;
            try { manifest = await api("/modules"); }
            catch (e) { console.warn("[modules] Bot module manifest unavailable; using local module manifest.", e); }
            manifest = manifest && Array.isArray(manifest.modules) ? manifest : localManifest;
            // Merge the server manifest with the browser-known manifest.  A stale
            // bot process can temporarily omit a module from /modules even though
            // its static asset is present; the dashboard should still be able to
            // load that module instead of declaring it unavailable.
            const knownModules = new Map(localManifest.modules.map(m => [m.id, m]));
            for (const mod of (manifest.modules || [])) knownModules.set(mod.id, { ...knownModules.get(mod.id), ...mod });
            manifest.modules = [...knownModules.values()];
            // Browser module loader must never execute CommonJS-only backend helpers.
            // Filter server-provided manifests too, so an older bot manifest cannot
            // inject `module.exports` files into the browser as classic scripts.
            const browserShared = new Set(localManifest.shared);
            const shared = (Array.isArray(manifest.shared) && manifest.shared.length ? [...new Set([...localManifest.shared, ...manifest.shared])] : localManifest.shared)
                .filter(file => browserShared.has(file));
            for (const file of shared) {
                try {
                    await loadScript(versionedAsset(`${(activeBotUrl || CFG.LOCAL_BOT_URL)}/modules-static/${file}`));
                } catch (e) {
                    failures.push({ file, error: e });
                    console.warn(`[modules] Shared file ${file} failed to load; continuing.`, e);
                }
            }
            // Shared module experience layer loads before individual module styles,
            // so every module uses the same spacing, form, table, and responsive rules.
            loadStyle(versionedAsset(`${(activeBotUrl || CFG.LOCAL_BOT_URL)}/modules-static/_shared/module-experience.css`));
            const moduleList = manifest.modules.length ? manifest.modules : localManifest.modules;
            window.DC.moduleDefaultOrder = moduleList.map(m => String(m.id || "")).filter(Boolean);
            for (const mod of moduleList) {
                if (mod.css) loadStyle(versionedAsset(`${(activeBotUrl || CFG.LOCAL_BOT_URL)}/modules-static/${mod.css}`));
                if (mod.js) {
                    try { await loadScript(versionedAsset(`${(activeBotUrl || CFG.LOCAL_BOT_URL)}/modules-static/${mod.js}`)); }
                    catch (e) { failures.push({ file: mod.js, error: e }); console.warn(`[modules] ${mod.id || mod.js} failed to load; continuing.`, e); }
                }
                if (mod.advancedJs) {
                    try { await loadScript(versionedAsset(`${(activeBotUrl || CFG.LOCAL_BOT_URL)}/modules-static/${mod.advancedJs}`)); }
                    catch (e) { failures.push({ file: mod.advancedJs, error: e }); console.warn(`[modules] ${mod.id || mod.js} advanced editor failed to load; continuing.`, e); }
                }
            }
            // A partially populated registry is NOT a successful module load.  The
            // old check treated "at least one module loaded" as success, which let
            // Logging load while Ticket Tool was still missing and then permanently
            // produced "Module ticket-tool is not available yet" on first render.
            const expectedIds = moduleList.map(m => m.id).filter(Boolean);
            const missingIds = expectedIds.filter(id => !window.DC?.getModule?.(id));
            for (const id of missingIds) {
                const missing = new Error(`Module ${id} did not register itself after loading.`);
                failures.push({ file: `${id}/Code/${id}.js`, error: missing });
                // Remove an unregistered script so the next retry really executes it
                // again instead of treating the stale <script> as already loaded.
                document.querySelectorAll(`script[data-nexoria-src*="/modules-static/${id}/Code/${id}.js"]`).forEach(el => el.remove());
                showNexoriaError(missing, "Module loader");
            }
            modulesLoaded = failures.length === 0;
            if (failures.length) scheduleModulesRetry(`${failures.length} module asset(s) failed or did not register`);
            return modulesLoaded;
        } catch (e) {
            modulesLoaded = false;
            scheduleModulesRetry(e?.message || "module manifest failed");
            return false;
        } finally {
            modulesLoadingPromise = null;
        }
    })();
    return modulesLoadingPromise;
}

async function moduleApi(path, options = {}) {
    return await api(path, options);
}

function buildContext(extra = {}) {
    const session = getSession();
    return {
        guildId: currentGuild.id,
        userId: session?.user?.id,
        api: (path, options) => moduleApi(path, options),
        apiBase: activeBotUrl || CFG?.LOCAL_BOT_URL || "",
        modal: DCModal,
        registerPageActions: actions => window.DC?.registerPageActions?.(actions),
        clearPageActions: () => window.DC?.clearPageActions?.(),
        routes,
        renderTicketDetail: (container, guildId, ticketId) => paintTicketDetailBody(container, guildId, ticketId),
        openerPreviewHtml,
        userDisplayHtml,
        navigateToTab: (tab) => { if (routes.go(routes.moduleUrl(currentGuild.id, currentPanelId, tab)) === false) return; switchTab(tab); },
        navigateToTicket: (ticketId) => { if (routes.go(routes.ticketUrl(currentGuild.id, currentPanelId, ticketId)) === false) return; switchToTicketView(ticketId); },
        ...extra,
    };
}
function switchToTicketView(ticketId) {
    document.querySelectorAll(".nav-item").forEach(n => n.classList.toggle("active", n.dataset.panel === currentPanelId));
    const root = document.getElementById("module-root");
    root.innerHTML = `<button class="btn btn-ghost btn-small" id="dash-ticket-back">${icon("arrow-left")} Back</button><div id="dash-ticket-body" style="margin-top:16px">${loadingBlock("Loading ticket…")}</div>`;
    document.getElementById("dash-ticket-back")?.addEventListener("click", () => { if (routes.go(routes.moduleUrl(currentGuild.id, currentPanelId)) === false) return; switchPanel(currentPanelId, false); });
    paintTicketDetailBody(document.getElementById("dash-ticket-body"), currentGuild.id, ticketId);
}
function moduleOrderStorageKey() {
    return `nexoria_module_order_${currentGuild?.id || "global"}`;
}
function getDefaultModuleIds() {
    const fallback = ["moderation","verification","honeypot","logging","ticket-tool","custom-commands","event-manager","member-automation","reaction-roles","server-stats","setup","webhook","developers"];
    const manifest = Array.isArray(window.DC?.moduleDefaultOrder) && window.DC.moduleDefaultOrder.length ? window.DC.moduleDefaultOrder.map(String) : fallback;
    return manifest.filter(id => id && id !== "status");
}
function getOrderedModuleIds() {
    const available = new Set((window.DC?.modules || []).map(m => String(m?.id || "")).filter(Boolean));
    const defaults = getDefaultModuleIds().filter(id => available.size === 0 || available.has(id));
    let saved = [];
    try { const raw = JSON.parse(localStorage.getItem(moduleOrderStorageKey()) || "[]"); if (Array.isArray(raw)) saved = raw.map(String); } catch {}
    const result = [];
    for (const id of saved) if (id && id !== "status" && (available.size === 0 || available.has(id)) && !result.includes(id)) result.push(id);
    // Moderation is intentionally positioned immediately above Logging even for browsers
    // that already have an older module order saved in localStorage.
    if (result.includes("moderation") && result.includes("logging")) {
        result.splice(result.indexOf("moderation"),1);
        result.splice(result.indexOf("logging"),0,"moderation");
    }
    for (const id of defaults) if (!result.includes(id)) result.push(id);
    for (const id of available) if (!result.includes(id)) result.push(id);
    return result;
}
function persistModuleOrder(ids) {
    try { localStorage.setItem(moduleOrderStorageKey(), JSON.stringify(ids.filter(id => id && id !== "status"))); } catch {}
}
function navItemHtml(id, tablerIconUnused, label, toggleable, isEnabled) {
    const disabledClass = toggleable && !isEnabled ? "module-disabled" : "";
    const moduleEmoji = ({"server-stats":"📊","developers":"🧑‍💻","event-manager":"📅"})[id];
    const iconHtml = moduleEmoji ? `<span class="nav-module-emoji" aria-hidden="true">${moduleEmoji}</span>` : icon(id);
    return `<div class="nav-item ${disabledClass}" data-panel="${id}" title="${escapeHtml(label)}">
    <span class="nav-item-module-icon" data-module-icon="${escapeHtml(id)}">${iconHtml}</span><span class="nav-item-label">${escapeHtml(label)}</span>
    ${toggleable ? `<button class="toggle nav-item-toggle ${isEnabled ? "on" : ""}" data-module-toggle="${id}" aria-label="Toggle ${escapeHtml(label)}"></button>` : ""}
  </div>`;
}
const DEFAULT_MODULE_CATEGORIES = [
    { id:"moderation", label:"Moderation & Safety", icon:"gavel", emoji:"🛡️", modules:["moderation","verification","honeypot","logging"] },
    { id:"community", label:"Community", icon:"users", emoji:"👥", modules:["event-manager","member-automation","reaction-roles"] },
    { id:"support", label:"Support & Tickets", icon:"tickets", emoji:"🎫", modules:["ticket-tool","custom-commands"] },
    { id:"server", label:"Server Tools", icon:"settings", emoji:"⚙️", modules:["server-stats","setup"] },
    { id:"integrations", label:"Integrations & API", icon:"link", emoji:"🔌", modules:["webhook","developers"] }
];
function moduleCategoryStorageKey() { return `nexoria_module_categories_${currentGuild?.id || "global"}`; }
function moduleCategoryCollapseStorageKey() { return `nexoria_module_category_collapsed_${currentGuild?.id || "global"}`; }
function getCollapsedModuleCategories() {
    try {
        const raw = JSON.parse(localStorage.getItem(moduleCategoryCollapseStorageKey()) || "[]");
        return new Set(Array.isArray(raw) ? raw.map(String) : []);
    } catch { return new Set(); }
}
function persistCollapsedModuleCategories(set) {
    try { localStorage.setItem(moduleCategoryCollapseStorageKey(), JSON.stringify([...set])); } catch {}
}
function getModuleCategories() {
    const available = new Set((window.DC?.modules || []).map(m => String(m?.id || "")).filter(Boolean));
    const fallback = DEFAULT_MODULE_CATEGORIES.map(c => ({...c, modules:[...c.modules]}));
    let saved = null;
    try { const raw = JSON.parse(localStorage.getItem(moduleCategoryStorageKey()) || "null"); if (Array.isArray(raw)) saved = raw; } catch {}
    const source = Array.isArray(saved) && saved.length ? saved : fallback;
    const categories = source.map((c,i) => ({ id:String(c?.id || `category-${i+1}`), label:String(c?.label || `Category ${i+1}`), icon:String(c?.icon || "category-2"), emoji:String(c?.emoji || ""), modules:Array.isArray(c?.modules)?c.modules.map(String):[] }));
    // Migrate built-in groups to the current layout while leaving user-created
    // custom categories intact. This also updates older saved sidebars.
    for (const defaults of fallback) {
        const existing=categories.find(c=>c.id===defaults.id);
        if(existing){existing.label=defaults.label;existing.icon=defaults.icon;existing.emoji=defaults.emoji||"";existing.modules=[...defaults.modules];}
        else categories.push({...defaults,modules:[...defaults.modules]});
    }
    const moderationCategory = categories.find(c => c.id === "moderation");
    if (moderationCategory && !moderationCategory.emoji) moderationCategory.emoji = "🛡️";
    const byId = new Map(categories.map(c => [c.id,c]));
    for (const c of fallback) if (!byId.has(c.id)) { const clone={...c,modules:[...c.modules]}; categories.push(clone); byId.set(c.id,clone); }
    const seen = new Set();
    for (const c of categories) c.modules = c.modules.filter(id => available.size === 0 || available.has(id)).filter(id => !seen.has(id) && (seen.add(id), true));
    const misc = categories.find(c => c.id === "other") || (()=>{const c={id:"other",label:"More Tools",icon:"grid-3x3",emoji:"🧰",modules:[]};categories.push(c);return c;})();
    for (const id of available) if (!seen.has(id)) { misc.modules.push(id); seen.add(id); }
    if (!misc.modules.length && categories.at(-1)?.id === "other") categories.pop();
    for (const c of categories) if (c.id === "other" && c.label === "Other") c.label = "More Tools";
    return categories;
}
function persistModuleCategories(categories) {
    try { localStorage.setItem(moduleCategoryStorageKey(), JSON.stringify(categories.map(c => ({id:c.id,label:c.label,icon:c.icon,emoji:c.emoji||"",modules:c.modules})))); } catch {}
}
function sidebarSectionOrderStorageKey() { return `nexoria_sidebar_section_order_${currentGuild?.id || "global"}`; }
function getSidebarSectionOrder(categories) {
    const ids = ["__general__", ...categories.map(c => String(c.id))];
    let saved = [];
    try { const raw = JSON.parse(localStorage.getItem(sidebarSectionOrderStorageKey()) || "[]"); if (Array.isArray(raw)) saved = raw.map(String); } catch {}
    const out = [];
    for (const id of saved) if (ids.includes(id) && !out.includes(id)) out.push(id);
    for (const id of ids) if (!out.includes(id)) out.push(id);
    return out;
}
function persistSidebarSectionOrder(order) {
    try { localStorage.setItem(sidebarSectionOrderStorageKey(), JSON.stringify(order.filter(Boolean))); } catch {}
}
function buildSidebar(disabledModules) {
    disabledModules = Array.isArray(disabledModules) ? disabledModules : [];
    const wrap = document.getElementById("dash-nav-items");
    if (!wrap) return;
    const registeredModules = (Array.isArray(window.DC?.modules) ? window.DC.modules : []).filter(m => m && m.id !== "status");
    const bootModules = [
        { id:"ticket-tool", label:"Ticket Tool", icon:"tickets" }, { id:"custom-commands", label:"Custom Commands", icon:"terminal-2" },
        { id:"moderation", label:"Moderation", icon:"gavel" }, { id:"logging", label:"Logging", icon:"clipboard" },
        { id:"honeypot", label:"Nexoria Honeypot", icon:"shield" }, { id:"verification", label:"Server Verification Methods", icon:"shield" },
        { id:"member-automation", label:"Member Automation", icon:"users" }, { id:"reaction-roles", label:"Reaction Roles", icon:"reaction" },
        { id:"webhook", label:"Webhooks", icon:"webhook" }, { id:"setup", label:"Setup", icon:"settings" }, { id:"server-stats", label:"ServerStats", icon:"chart" }, { id:"developers", label:"Developers", icon:"code" }, { id:"event-manager", label:"Event Manager", icon:"calendar" }
    ];
    const sourceModules = registeredModules.length ? registeredModules : bootModules;
    const byId = new Map(sourceModules.map(m => [String(m.id), m]));
    const categories = getModuleCategories();
    const collapsedCategories = getCollapsedModuleCategories();
    const activePanel = wrap.querySelector(".nav-item.active")?.dataset.panel || currentPanelId || null;
    const savedModuleSearch = (()=>{ try { return sessionStorage.getItem(`nexoria_module_search_${currentGuild?.id || "global"}`) || ""; } catch { return ""; } })();
    const normalizedSearch = savedModuleSearch.trim().toLowerCase();
    const matchesModuleSearch = m => {
        if (!normalizedSearch) return true;
        const haystack = `${m?.label || ""} ${m?.id || ""} ${m?.summary || ""} ${m?.description || ""} ${m?.doc?.title || ""}`.toLowerCase();
        return haystack.includes(normalizedSearch);
    };
    const sectionOrder = getSidebarSectionOrder(categories);
    const renderCategory = category => {
        const allMods = category.modules.map(id => byId.get(id)).filter(Boolean);
        const categoryMatches = normalizedSearch && String(category.label||"").toLowerCase().includes(normalizedSearch);
        const mods = categoryMatches ? allMods : allMods.filter(matchesModuleSearch);
        if (!mods.length) return "";
        const collapsed = normalizedSearch ? false : collapsedCategories.has(String(category.id));
        const allEnabled = allMods.length > 0 && allMods.every(m => !disabledModules.includes(String(m.id)));
        const categoryIcon = category.emoji ? `<span class="sidebar-module-category-emoji" data-category-emoji="${escapeHtml(category.id)}">${escapeHtml(category.emoji)}</span>` : `<span class="sidebar-module-category-icon">${icon(category.icon,13)}</span>`;
        return `<section class="sidebar-module-category sidebar-sortable-section ${collapsed ? "category-collapsed" : ""}" data-category-id="${escapeHtml(category.id)}" data-sidebar-section-id="${escapeHtml(category.id)}"><div role="button" tabindex="0" class="sidebar-module-category-head" draggable="${normalizedSearch ? "false" : "true"}" data-category-drag="${escapeHtml(category.id)}" aria-expanded="${collapsed ? "false" : "true"}">${categoryIcon}<span>${escapeHtml(category.label)}</span><span class="sidebar-module-category-actions"><button type="button" class="toggle sidebar-category-toggle ${allEnabled ? "on" : ""}" data-category-toggle="${escapeHtml(category.id)}" aria-label="${allEnabled ? "Disable" : "Enable"} all ${escapeHtml(category.label)}"></button><span class="sidebar-module-category-chevron">${icon("chevron-down",13)}</span><span class="sidebar-module-category-grip" title="Drag to move category">⋮⋮</span></span></div><div class="sidebar-module-category-items" data-category-drop="${escapeHtml(category.id)}">${mods.map(m => navItemHtml(m.id,m.icon,m.label||prettifyModuleId(m.id),true,!disabledModules.includes(m.id))).join("")}</div></section>`;
    };
    const renderGeneral = () => `<section class="sidebar-general-section sidebar-sortable-section" data-sidebar-section-id="__general__"><div class="sidebar-general-head" draggable="${normalizedSearch ? "false" : "true"}" data-sidebar-section-drag="__general__"><span class="sidebar-general-icon">${icon("settings",13)}</span><span>General</span><span class="sidebar-module-category-grip" title="Drag to move section">⋮⋮</span></div><div class="sidebar-general-items">${navItemHtml("general-settings","","General Settings",false)}${navItemHtml("audit-log","","Audit Log",false)}</div></section>`;
    const renderedSectionParts = sectionOrder.map(id => id === "__general__" ? renderGeneral() : renderCategory(categories.find(c => String(c.id) === String(id)))).filter(Boolean);
    const hasModuleSearchResults = renderedSectionParts.some(html => !String(html).includes('data-sidebar-section-id="__general__"'));
    const renderedSections = renderedSectionParts.join("");
    const emptySearch = normalizedSearch && !hasModuleSearchResults ? `<div class="module-sidebar-no-results">No modules found for <strong>${escapeHtml(savedModuleSearch)}</strong>.</div>` : "";
    wrap.innerHTML = `<div class="nav-section-label modules-label-row"><span>Modules</span></div><div class="module-sidebar-search"><input id="sidebar-module-search" class="search-input" type="search" value="${escapeHtml(savedModuleSearch)}" placeholder="Search modules…" autocomplete="off" aria-label="Search modules"><button type="button" id="sidebar-module-search-clear" class="module-sidebar-search-clear" aria-label="Clear module search" title="Clear search">${icon("x",13)}</button></div><div id="sidebar-module-sections">${renderedSections}</div>${emptySearch}`;

    const moduleSearchInput = wrap.querySelector("#sidebar-module-search");
    const moduleSearchClear = wrap.querySelector("#sidebar-module-search-clear");
    const updateModuleSearch = value => {
        const q = String(value || "");
        try { sessionStorage.setItem(`nexoria_module_search_${currentGuild?.id || "global"}`, q); } catch {}
        buildSidebar(disabledModules);
        const input = document.getElementById("sidebar-module-search");
        if (input) { input.focus(); input.setSelectionRange(q.length, q.length); }
    };
    moduleSearchInput?.addEventListener("input", e => updateModuleSearch(e.target.value));
    moduleSearchClear?.addEventListener("click", () => updateModuleSearch(""));

    if (currentGuild?.id && sessionStorage.getItem(`nexoria_sidebar_emoji_${currentGuild.id}`) !== "none") {
        const paintModuleEmoji = (moduleId, value) => {
            const slot = wrap.querySelector(`[data-module-icon="${moduleId}"]`); if (!slot || !value) return;
            const custom=String(value).match(/^<a?:[A-Za-z0-9_]+:(\d+)>$/);
            slot.innerHTML=custom ? `<img class="nav-custom-emoji" src="https://cdn.discordapp.com/emojis/${custom[1]}.${String(value).startsWith("<a:")?"gif":"png"}?size=32" alt="" loading="lazy">` : escapeHtml(String(value));
            slot.classList.add("has-custom-emoji");
        };
        const paintCategoryEmoji = (categoryId, value) => {
            const slot = wrap.querySelector(`[data-category-emoji="${categoryId}"]`); if (!slot || !value) return;
            const custom=String(value).match(/^<a?:[A-Za-z0-9_]+:(\d+)>$/);
            if (!custom) return;
            slot.innerHTML=`<img src="https://cdn.discordapp.com/emojis/${custom[1]}.${String(value).startsWith("<a:")?"gif":"png"}?size=32" alt="" loading="lazy">`;
            slot.classList.add("has-custom-emoji");
        };
        const uid=encodeURIComponent(getSession()?.user?.id || "");
        void api(`/guilds/${encodeURIComponent(currentGuild.id)}/verification/public?userId=${uid}`).then(d => paintModuleEmoji("verification", d?.customEmoji)).catch(()=>{});
        void api(`/guilds/${encodeURIComponent(currentGuild.id)}/honeypot/public?userId=${uid}`).then(d => paintModuleEmoji("honeypot", d?.customEmoji)).catch(()=>{});
        void api(`/guilds/${encodeURIComponent(currentGuild.id)}/moderation/public?userId=${uid}`).then(d => paintModuleEmoji("moderation", d?.customEmoji || "⚖️")).catch(()=>paintModuleEmoji("moderation", "⚖️"));
        void api(`/guilds/${encodeURIComponent(currentGuild.id)}/meta?userId=${uid}`).then(d => paintCategoryEmoji("moderation", d?.moderationEmoji)).catch(()=>{});
        void api(`/guilds/${encodeURIComponent(currentGuild.id)}/moderation/public?userId=${uid}`).then(d => { if (d?.customEmoji) paintCategoryEmoji("moderation", d.customEmoji); }).catch(()=>{});
    }
    if (activePanel) wrap.querySelectorAll(".nav-item").forEach(n => n.classList.toggle("active", n.dataset.panel === activePanel));

    const categoryWrap = wrap.querySelector("#sidebar-module-sections");
    let draggedModule = null, draggedCategory = null;
    categoryWrap?.querySelectorAll(".sidebar-module-category-items .nav-item[data-panel]").forEach(item => {
        item.draggable = !normalizedSearch; item.classList.add("module-reorderable");
        item.addEventListener("dragstart", e => { if (e.target.closest("[data-module-toggle]")) { e.preventDefault(); return; } draggedModule=item; draggedCategory=null; item.classList.add("module-dragging"); e.dataTransfer.effectAllowed="move"; e.dataTransfer.setData("text/plain",`module:${item.dataset.panel}`); });
        item.addEventListener("dragover", e => { if (!draggedModule || draggedModule===item) return; e.preventDefault(); const rect=item.getBoundingClientRect(); const before=e.clientY<rect.top+rect.height/2; const list=item.parentElement; if(before) list.insertBefore(draggedModule,item); else list.insertBefore(draggedModule,item.nextSibling); });
        item.addEventListener("dragend", () => { item.classList.remove("module-dragging"); if (!draggedModule) return; const next=getSidebarCategoriesFromDom(wrap); persistModuleCategories(next); draggedModule=null; if(typeof window.__nexoriaRefreshDocsOrder==="function") window.__nexoriaRefreshDocsOrder(); });
    });
    categoryWrap?.querySelectorAll(".sidebar-module-category [data-category-drop]").forEach(list => {
        list.addEventListener("dragover", e => { if (!draggedModule) return; e.preventDefault(); if (e.target.closest(".nav-item")) return; list.appendChild(draggedModule); });
    });
    categoryWrap?.querySelectorAll("[data-category-toggle]").forEach(btn => btn.addEventListener("click", async e => {
        e.preventDefault(); e.stopPropagation();
        const categoryId=String(btn.dataset.categoryToggle||"");
        const category=categories.find(c=>String(c.id)===categoryId);
        const ids=(category?.modules||[]).map(String).filter(id=>byId.has(id));
        if(!ids.length)return;
        const enableAll=!btn.classList.contains("on");
        const label=category?.label||"category";
        const ok=await DCModal.confirm(`${enableAll?"Enable":"Disable"} all ${ids.length} modules in ${label}?`,{title:`${enableAll?"Enable":"Disable"} ${label}`,confirmLabel:enableAll?"Enable all":"Disable all"});
        if(!ok)return;
        btn.disabled=true;
        try {
            await Promise.all(ids.map(id=>api(`/guilds/${encodeURIComponent(currentGuild.id)}/modules/${encodeURIComponent(id)}`,{method:"PUT",body:JSON.stringify({enabled:enableAll})})));
            buildSidebar(enableAll ? disabledModules.filter(id=>!ids.includes(String(id))) : [...new Set([...disabledModules,...ids])]);
        } catch(e2) { await DCModal.alert(e2.message||"Could not update the category.",{title:"Category update failed"}); buildSidebar(disabledModules); }
        finally { btn.disabled=false; }
    }));
    categoryWrap?.querySelectorAll("[data-category-drag]").forEach(head => {
        if (normalizedSearch) head.draggable = false;
        let justDragged = false;
        head.addEventListener("keydown", e => { if((e.key==="Enter"||e.key===" ") && !e.target.closest(".sidebar-category-toggle")){ e.preventDefault(); head.click(); } });
        head.addEventListener("click", e => {
            if (justDragged) { justDragged = false; return; }
            if (e.target.closest(".sidebar-module-category-grip,.sidebar-category-toggle")) return;
            const section = head.closest(".sidebar-module-category");
            if (!section) return;
            const collapsed = section.classList.toggle("category-collapsed");
            head.setAttribute("aria-expanded", collapsed ? "false" : "true");
            const set = getCollapsedModuleCategories();
            if (collapsed) set.add(String(section.dataset.categoryId || ""));
            else set.delete(String(section.dataset.categoryId || ""));
            persistCollapsedModuleCategories(set);
        });
        head.addEventListener("dragstart", e => { if (draggedModule || normalizedSearch) return; draggedCategory=head.closest(".sidebar-sortable-section"); justDragged=true; draggedCategory?.classList.add("category-dragging"); e.dataTransfer.effectAllowed="move"; e.dataTransfer.setData("text/plain",`section:${head.dataset.categoryDrag}`); });
        head.addEventListener("dragover", e => { if (!draggedCategory) return; e.preventDefault(); const target=head.closest(".sidebar-sortable-section"); if (!target || target===draggedCategory) return; const rect=target.getBoundingClientRect(); const before=e.clientY<rect.top+rect.height/2; if(before) categoryWrap.insertBefore(draggedCategory,target); else categoryWrap.insertBefore(draggedCategory,target.nextSibling); });
        head.addEventListener("dragend", () => { if (!draggedCategory) return; draggedCategory.classList.remove("category-dragging"); persistSidebarSectionOrder([...categoryWrap.querySelectorAll("[data-sidebar-section-id]")].map(x=>String(x.dataset.sidebarSectionId||""))); draggedCategory=null; setTimeout(() => { justDragged=false; }, 0); });
    });
    categoryWrap?.querySelectorAll("[data-sidebar-section-drag]").forEach(head => {
        if (normalizedSearch) head.draggable = false;
        head.addEventListener("dragstart", e => { if (draggedModule || normalizedSearch) return; draggedCategory=head.closest(".sidebar-sortable-section"); draggedCategory?.classList.add("category-dragging"); e.dataTransfer.effectAllowed="move"; e.dataTransfer.setData("text/plain","section:__general__"); });
        head.addEventListener("dragover", e => { if (!draggedCategory) return; e.preventDefault(); const target=head.closest(".sidebar-sortable-section"); if (!target || target===draggedCategory) return; const rect=target.getBoundingClientRect(); const before=e.clientY<rect.top+rect.height/2; if(before) categoryWrap.insertBefore(draggedCategory,target); else categoryWrap.insertBefore(draggedCategory,target.nextSibling); });
        head.addEventListener("dragend", () => { if (!draggedCategory) return; draggedCategory.classList.remove("category-dragging"); persistSidebarSectionOrder([...categoryWrap.querySelectorAll("[data-sidebar-section-id]")].map(x=>String(x.dataset.sidebarSectionId||""))); draggedCategory=null; });
    });
    wrap.querySelectorAll(".nav-item").forEach(n => n.addEventListener("click", e => { if(e.target.closest("[data-module-toggle]")) return; if(routes.go(routes.moduleUrl(currentGuild.id,n.dataset.panel))===false)return; switchPanel(n.dataset.panel,false); }));
    wrap.querySelectorAll("[data-module-toggle]").forEach(btn=>btn.addEventListener("click",e=>{e.stopPropagation();const moduleId=btn.dataset.moduleToggle;const turningOn=!btn.classList.contains("on");openModuleToggleConfirm(moduleId,turningOn,btn,disabledModules);}));
}
function getSidebarCategoriesFromDom(wrap) {
    return [...(wrap?.querySelectorAll(".sidebar-module-category") || [])].map(section => ({
        id:String(section.dataset.categoryId||""),
        label:String(section.querySelector(".sidebar-module-category-head span:nth-child(2)")?.textContent||"Category"),
        icon:"category-2",
        modules:[...(section.querySelectorAll(".nav-item[data-panel]")||[])].map(x=>String(x.dataset.panel||"")).filter(Boolean)
    })).filter(c=>c.id);
}
async function openModuleToggleConfirm(moduleId, turningOn, btn, disabledModules) {
    const label = (window.DC?.modules || []).find(m => m.id === moduleId)?.label || moduleId;
    const ok = await DCModal.confirm(`${label} keeps working normally either way — this only changes how it looks in your sidebar.`, { title: `${turningOn ? "Turn on" : "Turn off"} ${label}?`, confirmLabel: turningOn ? "Turn on" : "Turn off" });
    if (!ok)
        return;
    try {
        await api(`/guilds/${currentGuild.id}/modules/${moduleId}`, { method: "PUT", body: JSON.stringify({ enabled: turningOn }) });
        currentGuildDisabledModules = turningOn ? disabledModules.filter(id => id !== moduleId) : [...disabledModules, moduleId];
        buildSidebar(currentGuildDisabledModules);
        if (currentPanelId === moduleId)
            setModuleDisabledOverlay(!turningOn);
    }
    catch (e2) {
        await DCModal.alert(`Couldn't update module: ${e2.message}`);
    }
}
function setModuleDisabledOverlay(isDisabled) {
    const wrap = document.getElementById("module-root-wrap");
    const overlay = document.getElementById("module-disabled-overlay");
    if (!wrap || !overlay)
        return;
    wrap.classList.toggle("disabled-active", isDisabled);
    overlay.style.display = isDisabled ? "flex" : "none";
}
let currentPanelId = "ticket-tool";
let currentTab = null;
let serverSwitcherWired = false;
function wireServerSwitcher() {
    if (serverSwitcherWired)
        return;
    serverSwitcherWired = true;
    wireQuickNav("dash-quick-nav");
    wireFloatingDropdown("dash-nav-server", "dash-crumb-panel");
    document.getElementById("dash-nav-server")?.addEventListener("click", () => {
        const panel = document.getElementById("dash-crumb-panel");
        if (panel.style.display !== "none")
            paintServerSwitcherPanel(panel);
    });
}
let pickerServerSwitcherWired = false;
function wirePickerServerSwitcher() {
    if (pickerServerSwitcherWired)
        return;
    pickerServerSwitcherWired = true;
    wireFloatingDropdown("picker-server-switch", "picker-server-switch-panel");
    document.getElementById("picker-server-switch")?.addEventListener("click", () => {
        const panel = document.getElementById("picker-server-switch-panel");
        if (panel.style.display !== "none")
            paintServerSwitcherPanel(panel);
    });
}
async function paintServerSwitcherPanel(panel) {
    panel.innerHTML = serverLoadingMarkup("grabbing", true);
    const session = getSession();
    let manageable = [];
    try {
        const [guilds, accessible] = await Promise.all([fetchMyGuilds(session.token), fetchAccessibleBotGuilds()]);
        discordGuildCache = mergeAccessibleGuilds(guilds, accessible);
        setServerLoadingStage(panel, "validating", true);
        const accessibleIds = new Set(accessible.map(g => String(g.id)));
        const botGuildIdsForSwitcher = new Set((botInfoCache?.guilds || []).map(g => String(g.id)));
        // Only servers where NEXORIA is installed have a /meta route. Skipping the rest
        // prevents a wall of false 404 errors and keeps the switcher fast.
        const candidates = discordGuildCache.filter(g => botGuildIdsForSwitcher.has(String(g.id)) || accessibleIds.has(String(g.id)));
        const pending = [...candidates], validated = [];
        const workers = Array.from({length: Math.min(4, Math.max(1, pending.length))}, async () => {
            while (pending.length) {
                const g = pending.shift();
                try {
                    const meta = await api(`/guilds/${encodeURIComponent(g.id)}/meta?userId=${encodeURIComponent(session.user.id)}`);
                    validated.push({...g, ...meta, viewerRole: meta?.viewerRole || g.viewerRole || null});
                } catch { /* Not reachable / no permission: never offer it in the switcher. */ }
            }
        });
        await Promise.all(workers);
        // Never list a server the user is not allowed to open the dashboard for.
        manageable = validated.filter(g => g.canViewDashboard === true).sort(sortViewerGuilds);
    }
    catch (e) {
        panel.innerHTML = `<div class="dropdown-panel-empty">Couldn't load servers: ${escapeHtml(e.message)}</div>`;
        return;
    }
    const botGuildIds = new Set((botInfoCache?.guilds || []).map(g => g.id));
    const withBot = manageable.filter(g => botGuildIds.has(g.id));
    const dashSub = document.getElementById("dash-server-sub");
    if (dashSub)
        dashSub.textContent = `${withBot.length} server${withBot.length === 1 ? "" : "s"}`;
    function rowHtml(g) {
        const isActive = g.id === currentGuild?.id;
        const iconHtml = guildIconHtml(g, "server-switch-icon", 64);
        const role = String(g.viewerRole || "").toLowerCase();
        const roleTag = role === "co-owner" ? `<span class="server-role-tag co-owner">CO-OWNER</span>` : role === "owner" ? `<span class="server-role-tag owner">OWNER</span>` : ["admin","trusted-admin","bot-owner"].includes(role) ? `<span class="server-role-tag admin">ADMIN</span>` : "";
        const memberCount = Number(g.memberCount) || 0;
        return `
      <div class="dropdown-panel-item server-switch-item ${isActive ? "selected" : ""}" data-switch-guild="${g.id}" data-switch-name="${escapeHtml(g.name)}" data-switch-icon="${g.icon || ""}">
        <span class="server-switch-icon">${iconHtml}</span>
        <span class="server-switch-name-wrap"><span class="server-switch-name">${escapeHtml(g.name)}</span><span class="server-switch-member-count">${memberCount.toLocaleString()} member${memberCount === 1 ? "" : "s"}</span>${roleTag}</span>
        ${isActive ? icon("check", 15) : ""}
      </div>`;
    }
    panel.innerHTML = `
    <div class="dropdown-panel-title">Staff Servers (${withBot.length})</div>
    <input type="text" class="dropdown-panel-search" id="dash-crumb-search" placeholder="Search servers…">
    <div id="dash-crumb-list">
      ${(botStatusState !== "online" || !withBot.length) ? `<div class="dropdown-panel-empty nexoria-offline-notice"><strong>Nexoria is offline.</strong><br><span>The bot is currently offline. Please contact support in our <a href="${support_url}" target="_blank" rel="noopener noreferrer">Discord server</a>.</span></div>` : withBot.map(rowHtml).join("")}
    </div>
    ${botStatusState === "online" ? `<div class="dropdown-panel-footer-action" style="display:grid;gap:7px"><a class="btn btn-primary btn-small" id="dash-crumb-invite-bot" href="${inviteUrl()}" target="_blank" rel="noopener" style="width:100%">${icon("plus")} Invite Bot</a><button class="btn btn-ghost btn-small" id="dash-crumb-view-all" style="width:100%">${icon("servers")} View All Servers</button></div>` : ""}`;
    function wireRows() {
        panel.querySelectorAll("[data-switch-guild]").forEach(row => row.addEventListener("click", async () => {
            const guildId = row.dataset.switchGuild;
            if (guildId === currentGuild?.id) {
                closeAllFloatingDropdowns();
                return;
            }
            const targetPanel = currentPanelId || "ticket-tool";
            const switchTarget = manageable.find(g => String(g.id) === String(guildId));
            if (!switchTarget || switchTarget.canViewDashboard !== true) {
                closeAllFloatingDropdowns();
                await DCModal.alert("Tell the server owner to open Manage Servers, then open General Settings and allow you to use the server dashboard.", { title: "Dashboard access required" });
                return;
            }
            if (window.DC?.pageDirty) {
                const ok = await DCModal.confirm(`You have ${escapeHtml(window.DC.pageDirtyReason || "unsaved changes")}. Are you sure you want to leave without saving?`, { title:"Leave without saving?", confirmLabel:"Leave without saving", cancelLabel:"Stay", danger:true }).catch(() => false);
                if (!ok) return;
                window.DC.clearPageDirty();
            }
            currentGuild = { id: guildId, name: row.dataset.switchName, icon: row.dataset.switchIcon };
            const pickerBtn = document.getElementById("picker-server-switch");
            if (pickerBtn) {
                const nameEl = pickerBtn.querySelector(".dash-nav-server-name"); const subEl = pickerBtn.querySelector(".dash-nav-server-sub");
                const selectedMeta = manageable.find(g => String(g.id) === String(guildId)) || (discordGuildCache || []).find(g => String(g.id) === String(guildId));
                const selectedMemberCount = Number(selectedMeta?.memberCount) || 0;
                if (nameEl) nameEl.textContent = currentGuild.name;
                if (subEl) subEl.textContent = `${selectedMemberCount.toLocaleString()} member${selectedMemberCount === 1 ? "" : "s"}`;
            }
            closeAllFloatingDropdowns();
            const requestedPanel = targetPanel;
            let nextPanel = requestedPanel;
            try {
                const session = getSession();
                const meta = await api(`/guilds/${encodeURIComponent(guildId)}/meta?userId=${encodeURIComponent(session?.user?.id || "")}`);
                window.DC.roleCap = Number(meta?.viewerRoleCap ?? 1000000000);
                window.DC.rolePositions = Object.fromEntries((meta?.roles || []).map(r => [String(r.id), Number(r.position || 0)]));
                const disabled = Array.isArray(meta?.disabledModules) ? meta.disabledModules : [];
                const protectedPanel = requestedPanel === "general-settings" || requestedPanel === "audit-log";
                if (!meta?.canViewDashboard || (requestedPanel && disabled.includes(requestedPanel))) nextPanel = "ticket-tool";
                if (protectedPanel && !meta?.canViewDashboard) nextPanel = "ticket-tool";
            } catch {
                nextPanel = "ticket-tool";
            }
            currentTab = requestedPanel === nextPanel ? currentTab : null;
            currentPanelId = nextPanel;
            if (routes.go(routes.moduleUrl(currentGuild.id, nextPanel, currentTab)) === false) return;
            void enterDashboard(nextPanel, { tab: currentTab });
        }));
    }
    wireRows();
    document.getElementById("dash-crumb-search")?.addEventListener("input", (e) => {
        const q = e.target.value.trim().toLowerCase();
        const list = document.getElementById("dash-crumb-list");
        const filtered = withBot.filter(g => g.name.toLowerCase().includes(q));
        list.innerHTML = filtered.length ? filtered.map(rowHtml).join("") : `<div class="dropdown-panel-empty">No matches</div>`;
        wireRows();
    });
    document.getElementById("dash-crumb-view-all")?.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeAllFloatingDropdowns();
        if (window.DC?.pageDirty && !(await confirmDirtyNavigation("/dashboard", true))) return;
        pickerActivePanel = "dashboard";
        if (!window.DC?.pageDirty) routes.go("/dashboard", true);
        void enterPicker("dashboard").catch(err => {
            console.error("[server-switcher] View All Servers failed:", err);
            const root = document.getElementById("picker-panel-root");
            if (root) root.innerHTML = `<div class="empty-state">Couldn't open the server list: ${escapeHtml(err?.message || "Unknown error")}</div>`;
        });
    });
}
async function enterDashboard(panel, { tab, ticketId } = {}) {
    const target = routes.moduleUrl(currentGuild?.id || "", panel || "ticket-tool", tab);
    const currentPath = window.location.pathname + window.location.search + window.location.hash;
    const normalizedTarget = `${getSiteBasePath().replace(/\/$/, "")}${target}`;
    if (window.DC?.pageDirty && currentPath !== normalizedTarget) {
        const ok = await DCModal.confirm(`You have ${escapeHtml(window.DC.pageDirtyReason || "unsaved changes")}. Are you sure you want to leave without saving?`, { title:"Leave without saving?", confirmLabel:"Leave without saving", cancelLabel:"Stay", danger:true }).catch(() => false);
        if (!ok) return false;
        window.DC.clearPageDirty();
    }
    showScreen("screen-dashboard");
    try { await loadPublicConfig(); } catch {}
    const session = getSession();
    const moduleRoot = document.getElementById("module-root");
    // Build the navigation immediately so the user can switch categories while
    // the module scripts are still loading. The sidebar uses a boot manifest until
    // the real module registry is ready, then is rebuilt below.
    buildSidebar(currentGuildDisabledModules);
    if (!moduleRoot) return;
    if (botInfoCache) {
        try { await ensureModulesLoaded(); } catch (e) { console.warn("[modules] initial dashboard module load failed:", e); }
    }
    moduleRoot.innerHTML = loadingBlock("Loading dashboard…");
    await refreshHeroStatus();
    renderSidebarBottom("dash-sidebar-bottom");
    if (botInfoCache) {
        void ensureModulesLoaded().then(() => {
            if (modulesLoaded) {
                buildSidebar(currentGuildDisabledModules);
                if (currentPanelId && document.getElementById("screen-dashboard")?.classList.contains("active")) {
                    try {
                        switchPanel(currentPanelId, false, currentTab);
                    }
                    catch (e) {
                        console.warn("[modules] post-load render failed:", e);
                    }
                }
            }
        });
    }
    if (!currentGuild.name && botInfoCache) {
        const found = (botInfoCache.guilds || []).find(g => g.id === currentGuild.id);
        if (found)
            currentGuild = { id: found.id, name: found.name, icon: found.icon };
    }
    const dashName=document.getElementById("dash-server-name"), dashIcon=document.getElementById("dash-server-icon"), dashCrumb=document.getElementById("dash-crumb");
    if(dashName) dashName.innerHTML=`${escapeHtml(currentGuild.name||"Server")}<span id="dash-server-role" class="server-role-tag" style="display:none"></span>`;
    if(dashIcon) dashIcon.innerHTML=guildIconHtml(currentGuild, "server-icon", 64);
    if(dashCrumb) dashCrumb.innerHTML=`<button type="button" class="crumb-link" data-crumb-dashboard>Servers</button>${icon("chevron-right",12)}<button type="button" class="crumb-link current" data-crumb-server>${escapeHtml(currentGuild.name||"…")}</button>`;
    dashCrumb?.querySelector("[data-crumb-dashboard]")?.addEventListener("click", () => { if (routes.go("/dashboard") === false) return; enterPicker("dashboard"); });
    dashCrumb?.querySelector("[data-crumb-server]")?.addEventListener("click", () => { document.getElementById("dash-nav-server")?.click(); });
    wireServerSwitcher();
    const crumbPanel = document.getElementById("dash-crumb-panel");
    if (crumbPanel)
        paintServerSwitcherPanel(crumbPanel).then(() => { crumbPanel.style.display = "none"; }).catch(e => { console.warn("[server-switcher] initial load failed; retrying on next open:", e); crumbPanel.style.display = "none"; });
    const sub = document.getElementById("dash-server-sub");
    let guildDisabledModules = [];
    let meta = null;
    if (botInfoCache) {
        meta = await api(`/guilds/${currentGuild.id}/meta?userId=${session.user.id}`).catch(() => null);
        const roleBadge = document.getElementById("dash-server-role");
        if (roleBadge) { const role = meta?.viewerRole; roleBadge.textContent = role === "co-owner" ? "CO-OWNER" : role === "owner" ? "OWNER" : ""; roleBadge.className = `server-role-tag ${role === "co-owner" ? "co-owner" : role === "owner" ? "owner" : ""}`; roleBadge.style.display = role === "co-owner" || role === "owner" ? "inline-flex" : "none"; }
        guildDisabledModules = meta?.disabledModules || [];
        currentGuildDisabledModules = guildDisabledModules;
        if (sub.textContent === "—")
            sub.textContent = "…";
        if (meta && meta.allowed === false) {
            buildSidebar(guildDisabledModules);
            document.getElementById("module-root").innerHTML = `
        <div class="empty-state" style="max-width:520px;margin:40px auto"><i class="ti ti-lock-off glyph"></i>${escapeHtml(meta.notAllowedMessage || "This server isn't authorized to use this tool.")}</div>`;
            return;
        }
    }
    else {
        sub.textContent = "Bot Servers down";
    }
    // Privacy-first first-visit prompt: no leaderboard category is enabled unless an owner/co-owner chooses it.
    if (meta?.canViewDashboard && (meta?.viewerRole === "owner" || meta?.viewerRole === "co-owner")) {
        const promptKey=`nexoria_leaderboard_prompt_seen_${currentGuild.id}`;
        let seen=false; try{seen=localStorage.getItem(promptKey)==="1";}catch{}
        if(!seen){
            try{
                const settings=await api(`/guilds/${encodeURIComponent(currentGuild.id)}/general-settings?userId=${encodeURIComponent(session?.user?.id||"")}`);
                if(settings?.editable){
                    const opts=[["top-servers","Top Servers"],["ticket-ratings","Best Ticket Ratings"],["support-staff","Top Support Staff"],["verified-roblox-servers","Most Verified Members"],["honeypot-catches","Most Bots Caught"],["honeypot-actions","Most Honeypot Actions"],["honeypot-triggers","Most Honeypot Triggers"],["moderation-activity","Most Moderation Cases"],["moderation-active","Most Active Moderation Cases"],["moderation-removed","Most Removed Moderation Cases"],["event-hosts","Most Events Hosted"],["events-upcoming","Most Upcoming Events"],["events-concluded","Most Events Completed"],["events-cancelled","Most Cancelled Events"],["ticket-volume","Most Tickets Created"],["tickets-open","Most Open Tickets"],["tickets-closed","Most Tickets Resolved"],["verified-members","Most Verified Members"],["member-joins","Most Member Joins"],["longest-running-servers","Oldest Communities"]];
                    DCModal.custom(`<div class="dc-modal-header"><h3>Show your server on public leaderboards?</h3><p>Your server is hidden by default. Select only the categories you want to join. You can change these choices later in Server Settings → Public Leaderboards.</p></div><div class="dc-modal-body"><div class="nex-leaderboard-optin-grid">${opts.map(([id,label])=>`<label class="nex-leaderboard-optin"><input type="checkbox" data-first-lb="${id}"><span class="nex-custom-check"></span><span><strong>${label}</strong></span></label>`).join("")}</div></div><div class="dc-modal-footer"><button type="button" class="btn btn-ghost" id="first-lb-private">Keep private</button><button type="button" class="btn btn-primary" id="first-lb-save">Save choices</button></div>`,{maxWidth:"650px",onMount:mr=>{
                        const save=async()=>{const leaderboardOptIns=Object.fromEntries([...mr.querySelectorAll("[data-first-lb]")].map(x=>[x.dataset.firstLb,x.checked]));try{await api(`/guilds/${encodeURIComponent(currentGuild.id)}/general-settings`,{method:"PUT",body:JSON.stringify({userId:session.user.id,leaderboardOptIns})});localStorage.setItem(promptKey,"1");DCModal.close();}catch(e){await DCModal.alert(e.message||"Could not save leaderboard preferences.");}};
                        mr.querySelector("#first-lb-private")?.addEventListener("click",()=>{localStorage.setItem(promptKey,"1");DCModal.close();});
                        mr.querySelector("#first-lb-save")?.addEventListener("click",save);
                    }});
                }else{localStorage.setItem(promptKey,"1");}
            }catch{ /* Dashboard can still open if settings are temporarily unavailable. */ }
        }
    }
    // Quick Setup has been removed. Module and command settings remain available in their individual settings pages.
    buildSidebar(guildDisabledModules);
    currentPanelId = panel;
    currentTab = tab || null;
    if (ticketId) {
        document.querySelectorAll(".nav-item").forEach(n => n.classList.toggle("active", n.dataset.panel === panel));
        const root = document.getElementById("module-root");
        root.innerHTML = `<button class="btn btn-ghost btn-small" id="dash-ticket-back">${icon("arrow-left")} Back</button><div id="dash-ticket-body" style="margin-top:16px">${loadingBlock("Loading ticket…")}</div>`;
        document.getElementById("dash-ticket-back")?.addEventListener("click", () => { if (routes.go(routes.moduleUrl(currentGuild.id, panel)) === false) return; switchPanel(panel, false); });
        await paintTicketDetailBody(document.getElementById("dash-ticket-body"), currentGuild.id, ticketId);
        return;
    }
    switchPanel(panel, false, tab);
}
function enhanceLargeConfigSections(root) {
    if (!root) return;
    root.querySelectorAll?.(".config-section").forEach(section => {
        if (section.closest(".dc-modal,.cc-category-group,.cc-vs-palette-section") || section.dataset.nexCollapseReady === "1") return;
        const direct = [...section.children];
        if (direct.length < 2) return;
        const headingIndex = direct.findIndex(el => el.matches("h2,h3,.config-section-title,.nh-section-head,.wh-embed-head"));
        if (headingIndex < 0 || headingIndex > 0) return;
        const heading = direct[headingIndex];
        if (direct.length < 3 && !section.classList.contains("verification-card") && !section.classList.contains("mod-card") && !section.classList.contains("tt-config-section")) return;
        section.dataset.nexCollapseReady = "1";
        const key = `nexoria_section_collapsed_${currentGuild?.id||"global"}_${currentPanelId}_${section.dataset.nexSectionKey||heading.textContent.trim().slice(0,80)}`;
        let collapsed=false; try { collapsed=localStorage.getItem(key)==="1"; } catch {}
        const content=document.createElement("div");
        content.className="nex-collapse-content";
        for(let i=headingIndex+1;i<direct.length;i++) content.appendChild(direct[i]);
        const header=document.createElement("div");
        header.className="nex-collapse-header";
        header.appendChild(heading);
        const button=document.createElement("button");
        button.type="button";button.className="nex-collapse-toggle";button.setAttribute("aria-expanded",collapsed?"false":"true");button.title=collapsed?"Expand section":"Collapse section";
        button.innerHTML=icon(collapsed?"chevron-down":"chevron-up",15);
        header.appendChild(button);
        section.replaceChildren(header,content);
        const set=(isCollapsed,save=true)=>{section.classList.toggle("nex-section-collapsed",isCollapsed);button.setAttribute("aria-expanded",isCollapsed?"false":"true");button.title=isCollapsed?"Expand section":"Collapse section";button.innerHTML=icon(isCollapsed?"chevron-down":"chevron-up",15);if(save){try{localStorage.setItem(key,isCollapsed?"1":"0");}catch{}}};
        button.addEventListener("click",()=>set(!section.classList.contains("nex-section-collapsed")));
        set(collapsed,false);
    });
}
let panelRenderGeneration = 0;
function switchPanel(name, updateUrl = true, tab = null) {
    if (updateUrl && routes.go(routes.moduleUrl(currentGuild.id, name, tab)) === false) return;
    const generation = ++panelRenderGeneration;
    window.DC?.clearPageActions?.();
    if (window.DC?.pageDirty) window.DC.clearPageDirty();
    currentPanelId = name;
    currentTab = tab;
    document.querySelectorAll(".nav-item").forEach(n => n.classList.toggle("active", n.dataset.panel === name));
    setModuleDisabledOverlay(currentGuildDisabledModules.includes(name));
    let root = document.getElementById("module-root");
    if (!root) return;
    // Every navigation gets a fresh DOM node. If an older module is still waiting
    // on a network/API request, it keeps a reference to the old (detached) node and
    // can no longer paint over the module the user just selected.
    const freshRoot = root.cloneNode(false);
    root.replaceWith(freshRoot);
    root = freshRoot;
    root.innerHTML = loadingBlock();
    root.dataset.renderGeneration = String(generation);
    const mod = window.DC?.getModule?.(name);
    const renderPremiumSafe = (root) => {
        if (typeof renderPremiumPanel === "function") return renderPremiumPanel(root);
        root.innerHTML = `<div class="dash-header"><div><h1 class="picker-heading">Premium</h1><p class="picker-sub">Premium information is temporarily unavailable.</p></div></div><div class="empty-state">The Premium panel could not be loaded. Please reload the page.</div>`;
    };
    const renderers = { status: renderStatusModule, "general-settings": renderGeneralSettings, "audit-log": renderAuditLog, docs: (root) => renderDocsPanel(root, null), leaderboards: renderLeaderboardsPanel, premium: renderPremiumSafe, profile: renderProfileSettings, admin: renderAdminPanel };
    const renderer = async () => {
        let resolved = mod || window.DC?.getModule?.(name);
        if (!resolved && !renderers[name]) {
            root.innerHTML = loadingBlock(`Loading ${prettifyModuleId(name)}…`);
            await ensureModulesLoaded();
            resolved = window.DC?.getModule?.(name);
            // A previous partial module load can leave the global flag false/true at
            // different points during startup. Give the requested module a direct
            // recovery pass instead of failing the whole panel.
            if (!resolved) {
                modulesLoaded = false;
                modulesRetryAttempt = 0;
                await ensureModulesLoaded();
                resolved = window.DC?.getModule?.(name);
            }
        }
        if (resolved) {
            const result = await resolved.render(root, { ...buildContext(), renderGeneration: generation }, tab);
            if (!root.querySelector(".module-docs-shortcut")) {
                const docsShortcut=document.createElement("div");
                docsShortcut.className="module-docs-shortcut";
                docsShortcut.innerHTML=`<button type="button" class="btn btn-ghost btn-small">${icon("book-open",14)} Module documentation</button>`;
                docsShortcut.querySelector("button").addEventListener("click",()=>{
                    routes.go(routes.docsUrl(name));
                    void enterPicker("docs",{docsModuleId:name});
                });
                root.insertBefore(docsShortcut,root.firstChild);
            }
            enhanceLargeConfigSections(root); enhanceCustomSelects(root); wireGlobalSettingDirty(root); return result;
        }
        if (renderers[name]) { const result = await renderers[name](root); enhanceLargeConfigSections(root); enhanceCustomSelects(root); wireGlobalSettingDirty(root); return result; }
        throw new Error(`Module "${name}" is not available yet.`);
    };
    try {
        Promise.resolve(renderer()).catch(e => {
            console.error(`[render] ${name} failed; keeping the dashboard usable:`, e);
            showNexoriaError(e, `Module ${prettifyModuleId(name)}`);
            if (String(root.dataset.renderGeneration) !== String(generation) || currentPanelId !== name) return;
            root.innerHTML = `<div class="empty-state render-error"><div class="render-error-title">This section couldn't finish loading.</div><div class="field-hint">${escapeHtml(e?.message || "Temporary loading error")}</div><button class="btn btn-primary btn-small" id="render-retry">Retry</button></div>`;
            root.querySelector("#render-retry")?.addEventListener("click", () => switchPanel(name, false, tab));
            // Module rendering failures are local to this panel. Retrying the route
            // resolver can replace it with first-run setup and hide the real error.
            
        });
    }
    catch (e) {
        console.error(`[render] ${name} failed; keeping the dashboard usable:`, e);
        showNexoriaError(e, `Module ${prettifyModuleId(name)}`);
        if (String(root.dataset.renderGeneration) !== String(generation) || currentPanelId !== name) return;
        root.innerHTML = `<div class="empty-state render-error"><div class="render-error-title">This section couldn't finish loading.</div><div class="field-hint">${escapeHtml(e?.message || "Temporary loading error")}</div><button class="btn btn-primary btn-small" id="render-retry">Retry</button></div>`;
        root.querySelector("#render-retry")?.addEventListener("click", () => switchPanel(name, false, tab));
    }
}
const nexSelectObserver = new MutationObserver(muts => {
    for (const m of muts) if (m.addedNodes?.length) { enhanceCustomSelects(document); break; }
});
if (document.documentElement) nexSelectObserver.observe(document.documentElement,{childList:true,subtree:true});
function switchTab(tab) {
    if (routes.go(routes.moduleUrl(currentGuild.id, currentPanelId, tab)) === false) return false;
    currentTab = tab;
    return true;
}
async function renderGeneralSettings(root) {
    root.innerHTML = loadingBlock("Loading General Settings…");
    try {
        const session = getSession();
        const d = await api(`/guilds/${currentGuild.id}/general-settings?userId=${encodeURIComponent(session.user.id)}`);
        if (!root.isConnected || currentPanelId !== "general-settings") return;
        const s = d.settings || {};
        let coOwnerIds = new Set((s.coOwnerIds || []).map(String));
        let members = Array.isArray(d.coOwnerMembers) ? d.coOwnerMembers.slice() : [];
        let serverRoles = Array.isArray(d.serverRoles) ? d.serverRoles.slice() : [];
        members.sort((a,b) => (Number(b.highestRolePosition||0)-Number(a.highestRolePosition||0)) || String(a.displayName||a.username||"").localeCompare(String(b.displayName||b.username||"")));
        serverRoles.sort((a,b) => Number(b.position||0)-Number(a.position||0));
        const original = {
            coOwnerIds: new Set(coOwnerIds),
            auditLogMode: s.auditLogMode || "owner",
            auditLogRoles: [...(s.auditLogRoles || [])],
            leaderboardMode: s.leaderboardMode || "none",
            leaderboardOptIns: { ...(s.leaderboardOptIns || {}) },
            dashboardMode: s.dashboardMode || "owner",
            dashboardRoles: [...(s.dashboardRoles || [])],
            dashboardUsers: [...(s.dashboardUsers || [])],
            moduleAccess: structuredClone(d.moduleAccess || {}),
            terminalAnnouncementsEnabled: s.terminalAnnouncementsEnabled !== false
        };
        let dirty = false;
        function setDirty(reason = "Unsaved General Settings") {
            dirty = true;
            window.DC?.markPageDirty?.(reason);
            drawDirtyBar();
        }
        function clearDirty() {
            dirty = false;
            window.DC?.clearPageDirty?.();
            document.getElementById("nex-settings-dirty-bar")?.remove();
        }
        function drawDirtyBar() {
            if (!d.editable || !dirty || !root.isConnected) return;
            if (root.querySelector("#nex-settings-dirty-bar")) return;
            document.body.insertAdjacentHTML("beforeend", `<div class="nex-settings-dirty-bar" id="nex-settings-dirty-bar"><div><strong>Unsaved General Settings</strong><div class="field-hint">Save or cancel before leaving this section.</div></div><div class="nex-settings-dirty-actions"><button type="button" class="btn btn-ghost btn-small" id="nex-settings-cancel">Cancel</button><button type="button" class="btn btn-primary btn-small" id="nex-settings-save-bar">${icon("check")} Save</button></div></div>`);
            document.getElementById("nex-settings-cancel")?.addEventListener("click", () => { restoreOriginal(); });
            document.getElementById("nex-settings-save-bar")?.addEventListener("click", () => saveSettings());
        }
        function restoreOriginal() {
            coOwnerIds = new Set(original.coOwnerIds);
            root.querySelector("#audit-log-mode").value = original.auditLogMode;
            root.querySelectorAll("[data-leaderboard-optin]").forEach(input => { input.checked = original.leaderboardOptIns?.[input.dataset.leaderboardOptin] === true; });
            root.querySelector("#dashboard-access-mode").value = original.dashboardMode;
            const ar = root.querySelector("#audit-log-roles"); if (ar) ar.value = original.auditLogRoles.join(",");
            const dr = root.querySelector("#dashboard-roles"); if (dr) dr.value = original.dashboardRoles.join(",");
            const du = root.querySelector("#dashboard-users"); if (du) du.value = original.dashboardUsers.join(",");
            d.moduleAccess = structuredClone(original.moduleAccess || {});
            const t = root.querySelector("#terminal-announcements-toggle"); if (t) { t.dataset.enabled = String(original.terminalAnnouncementsEnabled); t.classList.toggle("on", original.terminalAnnouncementsEnabled); }
            paintCoOwners(); updateConditionalFields(); clearDirty();
            enhanceCustomSelects(root);
        }
        function memberCard(m) {
            const active = coOwnerIds.has(String(m.id));
            return `<button type="button" class="nex-coowner-row ${active ? "coowner" : ""}" data-coowner-id="${escapeHtml(m.id)}" data-name="${escapeHtml(`${m.displayName||""} ${m.username||""} ${m.id}`.toLowerCase())}">
                <span class="nex-coowner-avatar">${m.avatarUrl ? `<img src="${escapeHtml(m.avatarUrl)}" alt="">` : icon("user",16)}</span>
                <span class="nex-coowner-copy"><strong data-member-id="${escapeHtml(m.id)}" style="color:${escapeHtml(m.highestRoleColor || "inherit")}">${escapeHtml(m.displayName || m.username || m.id)}</strong><small>@${escapeHtml(m.username || m.id)} · ${escapeHtml(m.id)}</small></span>
                <span class="nex-coowner-state">${active ? "CO-OWNER" : "SELECT"}</span>
            </button>`;
        }
        function paintCoOwners() {
            const list = root.querySelector("#coowner-list");
            if (!list) return;
            const ordered = [...members].sort((a,b) => {
                const rankDiff = Number(b.highestRolePosition || 0) - Number(a.highestRolePosition || 0);
                if (rankDiff) return rankDiff;
                return String(a.displayName || a.username || a.id).localeCompare(String(b.displayName || b.username || b.id));
            });
            list.innerHTML = ordered.length ? ordered.map(memberCard).join("") : `<div class="field-hint nex-empty-coowners">No matching members. Search by username, display name, or Discord ID.</div>`;
            list.querySelectorAll("[data-coowner-id]").forEach(btn => btn.addEventListener("click", () => openCoOwnerProfile(btn.dataset.coownerId)));
        }
        function findMember(id) { return members.find(m => String(m.id) === String(id)); }
        async function persistCoOwnersImmediate() {
            if (!d.coOwnerEditable) throw new Error("Only the server owner can change co-owners.");
            const out = await api(`/guilds/${currentGuild.id}/general-settings`, { method:"PUT", body:JSON.stringify({ userId:session.user.id, coOwnerIds:[...coOwnerIds] }) });
            if (out?.settings) s.coOwnerIds = out.settings.coOwnerIds || [...coOwnerIds];
            original.coOwnerIds = new Set(coOwnerIds);
        }
        async function openCoOwnerProfile(id) {
            const m = findMember(id);
            if (!m) return;
            const active = coOwnerIds.has(String(id));
            const fmtDate = value => {
                if (!value) return "Unavailable";
                const d = new Date(value);
                return Number.isNaN(d.getTime()) ? "Unavailable" : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
            };
            const details = `<div class="nex-coowner-profile-details">
                <div><span>Display name</span><strong>${escapeHtml(m.displayName || m.username || m.id)}</strong></div>
                <div><span>Username</span><strong>@${escapeHtml(m.username || m.id)}</strong></div>
                <div><span>Discord ID</span><strong class="mono">${escapeHtml(m.id)}</strong></div>
                ${m.roblox?.username ? `<div><span>Verified Roblox username</span><strong>${escapeHtml(m.roblox.username)}</strong><small class="field-hint">Visible because this member allows their Roblox username to be shared in this server.</small></div>` : ""}
                <div><span>Joined this server</span><strong>${escapeHtml(fmtDate(m.joinedAt))}</strong></div>
                <div><span>Discord account created</span><strong>${escapeHtml(fmtDate(m.accountCreatedAt))}</strong></div>
                ${m.nickname ? `<div><span>Server nickname</span><strong>${escapeHtml(m.nickname)}</strong></div>` : ""}
                <div class="nex-coowner-roles-field"><span>Server roles</span><div class="nex-member-role-list">${(m.roles || []).length ? (m.roles || []).map(r => `<span class="nex-member-role" style="--role-color:${escapeHtml(r.color || "#667085")}"><i></i>${escapeHtml(r.name)}</span>`).join("") : `<em>No custom roles</em>`}</div></div>
            </div>`;
            const accessWarning = `<div class="nex-coowner-warning"><strong>Full server access</strong>This member will get access to everything inside this NEXORIA server: modules, server settings, tickets, logging, setup and administrative controls. They will <b>not</b> be allowed to add or remove co-owners.</div>`;
            const openGrantConfirm = () => {
                let countdown = 3;
                DCModal.custom(`<div class="dc-modal-header"><h3>Confirm co-owner access</h3><p>Confirm that you want to grant elevated NEXORIA access to this member.</p></div>
                  <div class="dc-modal-body"><div class="nex-coowner-confirm-person"><div class="nex-coowner-profile-avatar">${m.avatarUrl ? `<img src="${escapeHtml(m.avatarUrl)}" alt="">` : icon("user",24)}</div><div><strong>${escapeHtml(m.displayName || m.username || m.id)}</strong><span>@${escapeHtml(m.username || m.id)} · ${escapeHtml(m.id)}</span></div></div>${accessWarning}<div class="field-hint nex-coowner-countdown" id="coowner-countdown">Confirm available in 3s</div></div>
                  <div class="dc-modal-footer"><button type="button" class="btn btn-ghost btn-small" id="coowner-confirm-cancel">Cancel</button><button type="button" class="btn btn-primary btn-small" id="coowner-confirm-action" disabled>Wait 3s</button></div>`, { maxWidth:"560px", onMount: rr => {
                    const timer = setInterval(() => {
                        countdown--;
                        const label = rr.querySelector("#coowner-countdown");
                        const button = rr.querySelector("#coowner-confirm-action");
                        if (label) label.textContent = countdown > 0 ? `Confirm available in ${countdown}s` : "You can confirm now";
                        if (button) { button.disabled = countdown > 0; button.textContent = countdown > 0 ? `Wait ${countdown}s` : "Confirm co-owner"; }
                        if (countdown <= 0) clearInterval(timer);
                    }, 1000);
                    rr.querySelector("#coowner-confirm-cancel")?.addEventListener("click", () => { clearInterval(timer); DCModal.close(); });
                    rr.querySelector("#coowner-confirm-action")?.addEventListener("click", () => {
                        if (countdown > 0) return;
                        coOwnerIds.add(String(id));
                        const button = rr.querySelector("#coowner-confirm-action");
                        if (button) { button.disabled=true; button.textContent="Saving…"; }
                        persistCoOwnersImmediate().then(() => { paintCoOwners(); clearInterval(timer); DCModal.close(); }).catch(async e => { coOwnerIds.delete(String(id)); if(button){button.disabled=false;button.textContent="Retry";} await DCModal.alert(e.message,{title:"Could not add co-owner"}); });
                    });
                }});
            };
            const openRemoveConfirm = () => {
                DCModal.custom(`<div class="dc-modal-header"><h3>Remove co-owner</h3><p>Remove this member's elevated NEXORIA access?</p></div>
                  <div class="dc-modal-body"><div class="nex-coowner-confirm-person"><div class="nex-coowner-profile-avatar">${m.avatarUrl ? `<img src="${escapeHtml(m.avatarUrl)}" alt="">` : icon("user",24)}</div><div><strong>${escapeHtml(m.displayName || m.username || m.id)}</strong><span>@${escapeHtml(m.username || m.id)} · ${escapeHtml(m.id)}</span></div></div><div class="nex-coowner-warning nex-coowner-warning-danger"><strong>Access removal</strong>This removes co-owner access immediately from the pending settings. The member will return to the normal dashboard permissions configured for this server.</div></div>
                  <div class="dc-modal-footer"><button type="button" class="btn btn-ghost btn-small" id="coowner-remove-cancel">Cancel</button><button type="button" class="btn btn-danger btn-small" id="coowner-remove-action">Remove co-owner</button></div>`, { maxWidth:"560px", onMount: rr => {
                    rr.querySelector("#coowner-remove-cancel")?.addEventListener("click", () => DCModal.close());
                    rr.querySelector("#coowner-remove-action")?.addEventListener("click", async () => { coOwnerIds.delete(String(id)); const btn=rr.querySelector("#coowner-remove-action"); if(btn){btn.disabled=true;btn.textContent="Removing…";} try { await persistCoOwnersImmediate(); paintCoOwners(); DCModal.close(); } catch(e) { coOwnerIds.add(String(id)); if(btn){btn.disabled=false;btn.textContent="Remove co-owner";} await DCModal.alert(e.message,{title:"Could not remove co-owner"}); } });
                }});
            };
            const ownerActionHtml = d.coOwnerEditable
              ? `<button type="button" class="btn ${active ? "btn-danger" : "btn-primary"} btn-small" id="coowner-profile-action">${active ? "Remove co-owner" : "Make co-owner"}</button>`
              : `<span class="field-hint">Only the server owner can add or remove co-owners.</span>`;
            DCModal.custom(`<div class="dc-modal-header"><h3>${active ? "Co-owner profile" : "Member profile"}</h3><p>${active ? "This member currently has elevated NEXORIA access." : "Review this member before granting elevated NEXORIA access."}</p></div>
              <div class="dc-modal-body"><div class="nex-coowner-profile"><div class="nex-coowner-profile-avatar">${m.avatarUrl ? `<img src="${escapeHtml(m.avatarUrl)}" alt="">` : icon("user",24)}</div><div><div class="nex-coowner-profile-name">${escapeHtml(m.displayName || m.username || m.id)}</div><div class="nex-coowner-profile-user">@${escapeHtml(m.username || m.id)}</div><span class="nex-coowner-profile-id">Discord ID: ${escapeHtml(m.id)}</span></div></div>${details}</div>
              <div class="dc-modal-footer"><button type="button" class="btn btn-ghost btn-small" id="coowner-profile-cancel">Close</button>${ownerActionHtml}</div>`, { maxWidth:"620px", onMount: rr => {
                    rr.querySelector("#coowner-profile-cancel")?.addEventListener("click", () => DCModal.close());
                    rr.querySelector("#coowner-profile-action")?.addEventListener("click", () => active ? openRemoveConfirm() : openGrantConfirm());
                }});
        }
        async function searchMembers(q) {
            q = String(q || "").trim();
            if (!q) { paintCoOwners(); return; }
            try {
                const result = await api(`/guilds/${currentGuild.id}/general-settings?userId=${encodeURIComponent(session.user.id)}&memberSearch=${encodeURIComponent(q)}`);
                if (Array.isArray(result.coOwnerMembers)) {
                    const merged = new Map(members.map(m => [String(m.id), m]));
                    result.coOwnerMembers.forEach(m => merged.set(String(m.id), m));
                    members = [...merged.values()].filter(m => String(m.id) !== String(result.ownerId || currentGuild.ownerId || "") && !m.bot);
                }
            } catch {}
            paintCoOwners();
        }
        root.innerHTML = `<div class="dash-header"><div><h1>General Settings</h1><p>Server-wide access, ownership, dashboard visibility and audit controls. ${d.coOwner ? "You are a configured co-owner." : d.owner ? "You are the server owner." : ""}</p></div>${d.editable ? `<div class="dash-header-actions"><button type="button" class="btn btn-ghost btn-small danger" id="reset-all-server-settings">${icon("refresh-ccw")} Reset all server settings</button></div>` : ""}</div>
          <div class="config-section nex-ownership-card"><div class="nex-settings-section-head"><div><span class="setup-kicker">MEMBERS</span><h3>${icon("users",16)} Members</h3><p class="hint">View server members here. The server owner can make a member a co-owner, giving them full NEXORIA access without allowing them to manage the co-owner list.</p></div><span class="nex-owner-state">${d.owner ? "OWNER CONTROL" : d.coOwner ? "CO-OWNER" : "VIEW ONLY"}</span></div>
            <div class="nex-coowner-search"><span>${icon("search",14)}</span><input id="coowner-search" class="search-input" placeholder="Search username, display name, or Discord ID…" autocomplete="off" ${d.coOwnerEditable ? "" : "disabled"}></div>
            <div id="coowner-list" class="nex-coowner-list"></div><div class="field-hint" style="margin-top:10px">Members are listed from the highest-ranked role to the lowest. The server owner and all bot accounts are hidden from this selector. Click a member to open their profile.</div></div>
          <section class="config-section nex-settings-collapsible" data-nex-settings-section="audit"><button type="button" class="nex-settings-collapse-head" data-nex-settings-toggle="audit" aria-expanded="false"><span><strong>Audit Log access</strong><small>Choose who can open the NEXORIA Audit Log.</small></span><span class="nex-settings-collapse-icon">${icon("chevron-down",16)}</span></button><div class="nex-settings-collapse-body" data-nex-settings-body="audit" hidden><p class="hint">Owner and co-owners always retain access.</p><select id="audit-log-mode" class="dc-select" ${d.editable ? "" : "disabled"}><option value="owner">Owner only</option><option value="everyone">Everyone with dashboard access</option><option value="administrators">Administrators</option><option value="roles">Selected roles</option></select><div id="audit-log-roles-wrap" style="margin-top:10px;display:${s.auditLogMode === "roles" ? "block" : "none"}"><input id="audit-log-roles" class="search-input" placeholder="Role IDs, comma separated" value="${escapeHtml((s.auditLogRoles || []).join(","))}" ${d.editable ? "" : "disabled"}></div></div></section>
          <section class="config-section nex-settings-collapsible" data-nex-settings-section="leaderboards"><button type="button" class="nex-settings-collapse-head" data-nex-settings-toggle="leaderboards" aria-expanded="false"><span><strong>Public Leaderboards</strong><small>Every category is private until you explicitly opt in.</small></span><span class="nex-settings-collapse-icon">${icon("chevron-down",16)}</span></button><div class="nex-settings-collapse-body" data-nex-settings-body="leaderboards" hidden><p class="hint">Choose exactly which public leaderboards this server may appear on. All are disabled by default. Only aggregate totals are shared.</p><div class="nex-leaderboard-optin-grid">${[["top-servers","Top Servers","Rank by human member count."],["ticket-ratings","Best Ticket Ratings","Rank by average ticket review score."],["support-staff","Top Support Staff","Staff leaderboard; each staff member must also opt in."],["verified-roblox-servers","Verified Roblox Servers","Rank by verified Roblox accounts."],["verified-steam-servers","Verified Steam Servers","Rank by verified Steam accounts."],["honeypot-catches","Most Bots Caught","Rank by Honeypot bot catches."],["honeypot-actions","Most Honeypot Actions","Rank by protective actions taken."],["honeypot-triggers","Most Honeypot Triggers","Rank by Honeypot detections."],["moderation-activity","Most Moderation Cases","Aggregate moderation case counts."],["moderation-active","Most Active Moderation Cases","Count active moderation cases."],["moderation-removed","Most Removed Moderation Cases","Count removed moderation cases."],["event-hosts","Most Events Hosted","Rank by events created."],["events-upcoming","Most Upcoming Events","Count scheduled events."],["events-concluded","Most Events Completed","Count concluded events."],["events-cancelled","Most Cancelled Events","Count cancelled events."],["ticket-volume","Most Tickets Created","Count tickets created."],["tickets-open","Most Open Tickets","Count tickets currently open."],["tickets-closed","Most Tickets Resolved","Count closed or resolved tickets."],["verified-members","Most Verified Members","Count currently verified server members."],["member-joins","Most Member Joins","Aggregate recorded member joins."],["longest-running-servers","Oldest Communities","Rank by server age in days."],["most-bots","Most Bots","Rank by the number of bot accounts in the server."],["most-boosts","Most Boosts","Rank by current server boosts."],["most-roles","Most Roles","Rank by server role count."],["most-channels","Most Channels","Rank by server channel count."],["most-active-members","Most Active Members","Rank by members currently online, idle or do-not-disturb."]].map(([id,label,desc])=>`<label class="nex-leaderboard-optin"><input type="checkbox" data-leaderboard-optin="${id}" ${d.editable ? "" : "disabled"} ${s.leaderboardOptIns?.[id] === true ? "checked" : ""}><span class="nex-custom-check" aria-hidden="true"></span><span><strong>${label}</strong><small>${desc}</small></span></label>`).join("")}</div></div></section>
          <section class="config-section nex-settings-collapsible" data-nex-settings-section="dashboard"><button type="button" class="nex-settings-collapse-head" data-nex-settings-toggle="dashboard" aria-expanded="false"><span><strong>Dashboard access</strong><small>Choose who can manage this server through NEXORIA.</small></span><span class="nex-settings-collapse-icon">${icon("chevron-down",16)}</span></button><div class="nex-settings-collapse-body" data-nex-settings-body="dashboard" hidden><p class="hint">By default the owner and co-owners can use the dashboard. This policy never grants access to unrelated servers.</p><select id="dashboard-access-mode" class="dc-select" ${d.editable ? "" : "disabled"}><option value="owner">Owner / co-owners only</option><option value="owner-only">Owner only</option><option value="everyone">Everyone</option><option value="administrators">Administrators</option><option value="roles">Selected roles</option><option value="users">Selected people</option><option value="selected">Selected people or roles</option></select><div id="dashboard-access-selection" class="nex-access-selection" style="margin-top:10px;display:${["roles","users","selected"].includes(s.dashboardMode) ? "block" : "none"}"><div class="field-hint">Choose the people or roles who can open this server dashboard.</div><div id="dashboard-users-picker" class="nex-access-picker"></div><input id="dashboard-users" class="search-input" placeholder="Discord user IDs, comma separated" value="${escapeHtml((s.dashboardUsers || []).join(","))}" ${d.editable ? "" : "disabled"}><input id="dashboard-roles" class="search-input" style="margin-top:8px" placeholder="Discord role IDs, comma separated" value="${escapeHtml((s.dashboardRoles || []).join(","))}" ${d.editable ? "" : "disabled"}></div></div></section>
          <section class="config-section nex-settings-collapsible nex-module-access-card" data-nex-settings-section="module-access"><button type="button" class="nex-settings-collapse-head" data-nex-settings-toggle="module-access" aria-expanded="false"><span><strong>Module permissions</strong><small>Restrict individual NEXORIA capabilities to selected people or roles.</small></span><span class="nex-settings-collapse-icon">${icon("chevron-down",16)}</span></button><div class="nex-settings-collapse-body" data-nex-settings-body="module-access" hidden><p class="hint">Owners and co-owners always retain full access. These controls only affect this Discord server.</p><div id="module-access-grid" class="nex-module-access-grid"></div></div></section>
          <section class="config-section nex-settings-collapsible" data-nex-settings-section="announcements"><button type="button" class="nex-settings-collapse-head" data-nex-settings-toggle="announcements" aria-expanded="false"><span><strong>Terminal announcements</strong><small>Allow the bot owner's terminal announcements to publish for this server.</small></span><span class="nex-settings-collapse-icon">${icon("chevron-down",16)}</span></button><div class="nex-settings-collapse-body" data-nex-settings-body="announcements" hidden><div class="nex-toggle-row"><div class="nex-toggle-copy"><div class="config-row-label">Announcement publishing</div><div class="field-hint">When this is off, announcements from the bot owner are not posted in this server.</div></div><div class="nex-toggle-control"><span id="terminal-announcements-state" class="nex-toggle-state">${s.terminalAnnouncementsEnabled !== false ? "Enabled" : "Disabled"}</span><button type="button" id="terminal-announcements-toggle" class="toggle ${s.terminalAnnouncementsEnabled !== false ? "on" : ""}" ${d.editable ? "" : "disabled"} aria-label="Toggle terminal announcements"></button></div></div></div></section>
          <section class="config-section nex-settings-collapsible" data-nex-settings-section="backup"><button type="button" class="nex-settings-collapse-head" data-nex-settings-toggle="backup" aria-expanded="false"><span><strong>Settings backup</strong><small>Export or import NEXORIA settings for this server.</small></span><span class="nex-settings-collapse-icon">${icon("chevron-down",16)}</span></button><div class="nex-settings-collapse-body" data-nex-settings-body="backup" hidden><p class="hint">Ticket history is never included.</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ghost btn-small" id="settings-export-all">${icon("download")} Export all settings</button>${d.editable ? `<button class="btn btn-ghost btn-small" id="settings-import-all">${icon("upload")} Import settings</button>` : ""}</div></div></section>
          ${d.editable ? `<div style="margin-top:14px"><button class="btn btn-primary" id="save-general-settings">${icon("check")} Save Settings</button></div>` : `<div style="margin-top:14px" class="field-hint">Only the server owner or a configured co-owner can edit these settings.</div>`}`;
        paintCoOwners();
        root.querySelector("#reset-all-server-settings")?.addEventListener("click", async () => {
            const ok=await DCModal.confirm("This resets server-wide dashboard access and public leaderboard opt-ins. Module settings and operational records are preserved.",{title:"Reset all server settings?",confirmLabel:"Reset all settings",danger:true});
            if(!ok)return;
            try{await api(`/guilds/${encodeURIComponent(currentGuild.id)}/settings/reset`,{method:"POST",body:JSON.stringify({userId:session?.user?.id||""})});await DCModal.alert("Server-wide settings have been reset. Operational records were preserved.",{title:"Settings reset"});await renderGeneralSettings(root);}
            catch(e){await DCModal.alert(e.message||"Could not reset server settings.",{title:"Reset failed"});}
        });
        root.querySelectorAll("[data-nex-settings-toggle]").forEach(btn => btn.addEventListener("click", () => {
            const key = btn.dataset.nexSettingsToggle;
            const body = root.querySelector(`[data-nex-settings-body="${key}"]`);
            if (!body) return;
            const open = btn.getAttribute("aria-expanded") === "true";
            root.querySelectorAll("[data-nex-settings-toggle]").forEach(other => {
                const otherKey = other.dataset.nexSettingsToggle;
                const otherBody = root.querySelector(`[data-nex-settings-body="${otherKey}"]`);
                if (other !== btn) { other.setAttribute("aria-expanded", "false"); other.classList.remove("open"); if (otherBody) otherBody.hidden = true; }
            });
            btn.setAttribute("aria-expanded", String(!open));
            body.hidden = open;
            btn.classList.toggle("open", !open);
        }));
        const mode=root.querySelector("#audit-log-mode"), rolesWrap=root.querySelector("#audit-log-roles-wrap"), dashMode=root.querySelector("#dashboard-access-mode"), dashSelection=root.querySelector("#dashboard-access-selection"), announceToggle=root.querySelector("#terminal-announcements-toggle"), announceState=root.querySelector("#terminal-announcements-state");
        if (mode) mode.value=s.auditLogMode||"owner";
        root.querySelectorAll("[data-leaderboard-optin]").forEach(input => input.addEventListener("change", () => setDirty("Public leaderboard visibility")));
        if (dashMode) dashMode.value=s.dashboardMode||"owner";
        const dashboardUsersInput=root.querySelector("#dashboard-users"), dashboardRolesInput=root.querySelector("#dashboard-roles");
        if (announceToggle) announceToggle.dataset.enabled=s.terminalAnnouncementsEnabled !== false ? "true" : "false";
        function updateConditionalFields(){ if(rolesWrap) rolesWrap.style.display=mode?.value==="roles"?"block":"none"; if(dashSelection) dashSelection.style.display=["roles","users","selected"].includes(dashMode?.value)?"block":"none"; enhanceCustomSelects(root); }
        [mode,dashMode].forEach(el=>el?.addEventListener("change",()=>{setDirty();updateConditionalFields();}));
        announceToggle?.addEventListener("click",()=>{const on=announceToggle.dataset.enabled!=="true";announceToggle.dataset.enabled=String(on);announceToggle.classList.toggle("on",on);if(announceState)announceState.textContent=on?"Enabled":"Disabled";setDirty();});
        let searchTimer=null;
        root.querySelector("#coowner-search")?.addEventListener("input",e=>{clearTimeout(searchTimer);const q=e.target.value;searchTimer=setTimeout(()=>searchMembers(q),250);});
        root.querySelector("#settings-export-all")?.addEventListener("click",async()=>{try{const data=await api(`/guilds/${currentGuild.id}/settings/export?userId=${encodeURIComponent(session.user.id)}`);const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});const u=URL.createObjectURL(blob);const a=document.createElement("a");a.href=u;a.download=`nexoria-settings-${currentGuild.id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(u),500);}catch(e){showNexoriaError(e,"Settings export");}});
        root.querySelector("#settings-import-all")?.addEventListener("click",()=>{const input=document.createElement("input");input.type="file";input.accept="application/json";input.onchange=async()=>{try{const file=input.files?.[0];if(!file)return;const data=JSON.parse(await file.text());const ok=await DCModal.confirm("This replaces imported settings while leaving ticket history untouched.",{title:"Import NEXORIA settings?",confirmLabel:"Import"});if(!ok)return;await api(`/guilds/${currentGuild.id}/settings/import`,{method:"POST",body:JSON.stringify({userId:session.user.id,data})});clearDirty();await DCModal.alert("Settings imported. Reloading the dashboard to apply them.",{title:"Import complete"});await renderGeneralSettings(root);}catch(e){showNexoriaError(e,"Settings import");}};input.click();});
        function renderModuleAccess(){
            const slot=root.querySelector("#module-access-grid"); if(!slot) return;
            const catalog=d.moduleAccessCatalog||{}; const current=d.moduleAccess||{};
            const openPolicyModal=(title, subtitle, initial, onApply)=>{
                const p=structuredClone(initial||{users:[],roles:[],restricted:false});
                const selectedUsers=new Set((p.users||[]).map(String));
                const selectedRoles=new Set((p.roles||[]).map(String));
                const renderSelected=()=>{
                    const u=[...selectedUsers].map(id=>members.find(m=>String(m.id)===id)).filter(Boolean);
                    const r=[...selectedRoles].map(id=>serverRoles.find(x=>String(x.id)===id)).filter(Boolean);
                    return `<div class="nex-permission-selected"><div class="nex-permission-selected-title">Selected members</div><div class="nex-permission-chip-list">${u.length?u.map(m=>`<button type="button" class="nex-permission-chip" data-remove-user="${escapeHtml(m.id)}"><span class="nex-permission-avatar">${m.avatarUrl?`<img src="${escapeHtml(m.avatarUrl)}" alt="">`:icon("user",13)}</span><strong style="color:${escapeHtml(m.highestRoleColor||"inherit")}">${escapeHtml(m.displayName||m.username||m.id)}</strong> <span>×</span></button>`).join(""):`<span class="field-hint">None</span>`}</div><div class="nex-permission-selected-title">Selected roles</div><div class="nex-permission-chip-list">${r.length?r.map(x=>`<button type="button" class="nex-permission-chip" data-remove-role="${escapeHtml(x.id)}"><i style="background:${escapeHtml(x.color||"#8b93a7")}"></i>${escapeHtml(x.name)} <span>×</span></button>`).join(""):`<span class="field-hint">None</span>`}</div></div>`;
                };
                const modal=DCModal.custom(`<div class="dc-modal-header"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(subtitle||"")}</p></div><div class="dc-modal-body"><label class="dc-checkbox-row"><input type="checkbox" id="map-restricted" ${p.restricted?"checked":""}><span class="dc-checkbox-box">${icon("check",12)}</span><span>Restrict access to selected people or roles</span></label><div class="field-hint" style="margin:10px 0">Owners and co-owners always retain access. Search the server's members or roles and add them to the access list.</div><div class="nex-permission-picker-grid"><div><label class="field-label">Server members</label><div class="nex-permission-picker" id="map-user-picker"><input class="search-input" id="map-user-search" placeholder="Search members..."><div class="nex-permission-options" id="map-user-options"></div></div></div><div><label class="field-label">Server roles</label><div class="nex-permission-picker" id="map-role-picker"><input class="search-input" id="map-role-search" placeholder="Search roles..."><div class="nex-permission-options" id="map-role-options"></div></div></div></div><div id="map-selected-wrap">${renderSelected()}</div></div><div class="dc-modal-footer"><button class="btn btn-ghost btn-small" id="map-cancel">Cancel</button><button class="btn btn-primary btn-small" id="map-save">Apply</button></div>`,{maxWidth:"760px"});
                const paintOptions=()=>{
                    const q=(modal.querySelector("#map-user-search")?.value||"").trim().toLowerCase();
                    const userOptions=members.filter(m=>!selectedUsers.has(String(m.id)) && `${m.displayName||""} ${m.username||""} ${m.id}`.toLowerCase().includes(q)).slice(0,50);
                    const roleQ=(modal.querySelector("#map-role-search")?.value||"").trim().toLowerCase();
                    const roleOptions=serverRoles.filter(r=>!selectedRoles.has(String(r.id)) && `${r.name} ${r.id}`.toLowerCase().includes(roleQ) && !r.managed).slice(0,50);
                    modal.querySelector("#map-user-options").innerHTML=userOptions.map(m=>`<button type="button" class="nex-permission-option" data-add-user="${escapeHtml(m.id)}"><span class="nex-permission-avatar">${m.avatarUrl?`<img src="${escapeHtml(m.avatarUrl)}" alt="">`:icon("user",13)}</span><span><strong style="color:${escapeHtml(m.highestRoleColor||"inherit")}">${escapeHtml(m.displayName||m.username||m.id)}</strong><small>@${escapeHtml(m.username||m.id)}</small></span></button>`).join("") || `<div class="field-hint">No members found.</div>`;
                    modal.querySelector("#map-role-options").innerHTML=roleOptions.map(r=>`<button type="button" class="nex-permission-option" data-add-role="${escapeHtml(r.id)}"><i class="nex-permission-role-dot" style="background:${escapeHtml(r.color||"#8b93a7")}"></i><span><strong>${escapeHtml(r.name)}</strong><small>${escapeHtml(r.id)}</small></span></button>`).join("") || `<div class="field-hint">No roles found.</div>`;
                };
                const paintSelected=()=>{ modal.querySelector("#map-selected-wrap").innerHTML=renderSelected(); paintOptions(); modal.querySelectorAll("[data-remove-user]").forEach(b=>b.addEventListener("click",()=>{selectedUsers.delete(String(b.dataset.removeUser));paintSelected();})); modal.querySelectorAll("[data-remove-role]").forEach(b=>b.addEventListener("click",()=>{selectedRoles.delete(String(b.dataset.removeRole));paintSelected();})); };
                modal.addEventListener?.("click",()=>{});
                modal.querySelector("#map-user-options")?.addEventListener("click",e=>{const b=e.target.closest("[data-add-user]");if(!b)return;selectedUsers.add(String(b.dataset.addUser));paintSelected();});
                modal.querySelector("#map-role-options")?.addEventListener("click",e=>{const b=e.target.closest("[data-add-role]");if(!b)return;selectedRoles.add(String(b.dataset.addRole));paintSelected();});
                let memberSearchTimer=null;
                modal.querySelector("#map-user-search")?.addEventListener("input",e=>{
                    clearTimeout(memberSearchTimer);
                    const q=String(e.target.value||"").trim();
                    paintOptions();
                    memberSearchTimer=setTimeout(async()=>{
                        if(!q) return;
                        try {
                            const result=await api(`/guilds/${currentGuild.id}/general-settings?userId=${encodeURIComponent(session.user.id)}&memberSearch=${encodeURIComponent(q)}`);
                            if(Array.isArray(result.coOwnerMembers)){
                                const merged=new Map(members.map(m=>[String(m.id),m]));
                                result.coOwnerMembers.forEach(m=>merged.set(String(m.id),m));
                                members=[...merged.values()].sort((a,b)=>(Number(b.highestRolePosition||0)-Number(a.highestRolePosition||0))||String(a.displayName||a.username||"").localeCompare(String(b.displayName||b.username||"")));
                                paintOptions();
                            }
                        } catch {}
                    },220);
                });
                modal.querySelector("#map-role-search")?.addEventListener("input",paintOptions);
                modal.querySelector("#map-cancel")?.addEventListener("click",DCModal.close);
                modal.querySelector("#map-save")?.addEventListener("click",()=>{onApply({restricted:modal.querySelector("#map-restricted")?.checked===true,users:[...selectedUsers],roles:[...selectedRoles]});d.moduleAccess=current;setDirty("Module permissions");DCModal.close();renderModuleAccess();});
                paintOptions();
            };
            const clearCategory=(moduleId, features)=>{
                current[moduleId]=current[moduleId]||{}; features.forEach(feature=>{ current[moduleId][feature]={restricted:false,users:[],roles:[]}; });
            };
            const allFeatures=Object.values(catalog).flat();
            slot.innerHTML=`<div class="nex-module-access-bulk"><div><strong>Bulk category permissions</strong><small>Set the same access policy for every module category, or remove all category restrictions.</small></div><div class="nex-module-access-bulk-actions"><button type="button" class="btn btn-ghost btn-small" id="module-access-set-all">${icon("shield-check",13)} Set for all categories</button><button type="button" class="btn btn-ghost btn-small" id="module-access-remove-all">${icon("shield-off",13)} Remove from all categories</button></div></div>` + Object.entries(catalog).map(([moduleId,features])=>{
                const entries=features.map(feature=>{ const p=current?.[moduleId]?.[feature]||{}; return `<div class="nex-module-permission-row"><div><strong>${escapeHtml(feature.replace(/-/g," "))}</strong><small>${p.restricted?"Restricted access":"Follows dashboard access"}</small></div><button type="button" class="btn btn-ghost btn-small nex-module-permission-edit" data-module="${escapeHtml(moduleId)}" data-feature="${escapeHtml(feature)}">${icon("settings",13)} Configure</button></div>`; }).join("");
                return `<section class="nex-module-access-module"><div class="nex-module-access-head"><div><strong>${escapeHtml(moduleId)}</strong><span>${features.length} access points</span></div><div class="nex-module-access-category-actions"><button type="button" class="btn btn-ghost btn-small nex-module-category-set" data-module="${escapeHtml(moduleId)}">Set category</button><button type="button" class="btn btn-ghost btn-small nex-module-category-remove" data-module="${escapeHtml(moduleId)}">Remove</button></div></div>${entries}</section>`;
            }).join("");
            slot.querySelector("#module-access-set-all")?.addEventListener("click",()=>{
                openPolicyModal("Set permissions for all categories","Apply one access policy to every NEXORIA module category.",{restricted:false,users:[],roles:[]},policy=>{ Object.entries(catalog).forEach(([moduleId,features])=>{ current[moduleId]=current[moduleId]||{}; features.forEach(feature=>{ current[moduleId][feature]={...policy}; }); }); });
            });
            slot.querySelector("#module-access-remove-all")?.addEventListener("click",async()=>{
                const ok=await DCModal.confirm("This removes all custom restrictions from every module category. Owners and co-owners will continue to have full access.",{title:"Remove permissions from all categories?",confirmLabel:"Remove all"});
                if(!ok)return; Object.entries(catalog).forEach(([moduleId,features])=>clearCategory(moduleId,features)); d.moduleAccess=current; setDirty("Module permissions"); renderModuleAccess();
            });
            slot.querySelectorAll(".nex-module-category-set").forEach(btn=>btn.addEventListener("click",()=>{
                const moduleId=btn.dataset.module, features=catalog[moduleId]||[];
                const seed=current?.[moduleId]?.[features[0]]||{restricted:false,users:[],roles:[]};
                openPolicyModal(`Set permissions · ${moduleId}`,`Apply one access policy to every capability in this module category.`,seed,policy=>{ current[moduleId]=current[moduleId]||{}; features.forEach(feature=>{ current[moduleId][feature]={...policy}; }); });
            }));
            slot.querySelectorAll(".nex-module-category-remove").forEach(btn=>btn.addEventListener("click",async()=>{
                const moduleId=btn.dataset.module, features=catalog[moduleId]||[];
                const ok=await DCModal.confirm(`This removes all custom restrictions from the ${moduleId} category.`,{title:`Remove ${moduleId} permissions?`,confirmLabel:"Remove"});
                if(!ok)return; clearCategory(moduleId,features); d.moduleAccess=current; setDirty("Module permissions"); renderModuleAccess();
            }));
            slot.querySelectorAll(".nex-module-permission-edit").forEach(btn=>btn.addEventListener("click",()=>{
                const moduleId=btn.dataset.module, feature=btn.dataset.feature; const p=structuredClone(current?.[moduleId]?.[feature]||{users:[],roles:[],restricted:false});
                openPolicyModal(`Module access · ${moduleId}`,`${feature.replace(/-/g," ")} permissions`,p,policy=>{ current[moduleId]=current[moduleId]||{}; current[moduleId][feature]=policy; });
            }));
        }

        renderModuleAccess();
        async function saveSettings(){
            try {
                const leaderboardOptIns=Object.fromEntries([...root.querySelectorAll("[data-leaderboard-optin]")].map(input=>[input.dataset.leaderboardOptin,Boolean(input.checked)]));
                const payload={userId:session.user.id,auditLogMode:mode?.value||"owner",auditLogRoles:(root.querySelector("#audit-log-roles")?.value||"").split(",").map(x=>x.trim()).filter(Boolean),leaderboardOptIns,dashboardMode:dashMode?.value||"owner",dashboardRoles:(root.querySelector("#dashboard-roles")?.value||"").split(",").map(x=>x.trim()).filter(Boolean),dashboardUsers:(root.querySelector("#dashboard-users")?.value||"").split(",").map(x=>x.trim()).filter(Boolean),terminalAnnouncementsEnabled:announceToggle?.dataset.enabled !== "false",moduleAccess:d.moduleAccess||{}};
                if(d.coOwnerEditable) payload.coOwnerIds=[...coOwnerIds];
                await api(`/guilds/${currentGuild.id}/general-settings`,{method:"PUT",body:JSON.stringify(payload)});
                clearDirty();
                await DCModal.alert("General Settings saved.",{title:"Saved"});
                await renderGeneralSettings(root);
            } catch(e) { showNexoriaError(e,"Couldn't save settings"); }
        }
        root.querySelector("#save-general-settings")?.addEventListener("click",saveSettings);
        updateConditionalFields();
        enhanceCustomSelects(root);
    } catch (e) { showNexoriaError(e,"General Settings"); root.innerHTML=`<div class="empty-state">${escapeHtml(e.message)}</div>`; }
}

async function renderAuditLog(root) {
    root.innerHTML = loadingBlock("Loading Audit Log…");
    try {
        const base = `/guilds/${currentGuild.id}/audit-log?userId=${encodeURIComponent(getSession().user.id)}&limit=1000`;
        const d = await api(base);
        if (!root.isConnected || currentPanelId !== "audit-log") return;
        const entries = Array.isArray(d.entries) ? d.entries : [];
        const userIds = Array.isArray(d.users) ? d.users : [];
        const actions = Array.isArray(d.actions) ? d.actions : [];
        const profiles = d.profiles || {};
        const userLabel = (id) => { const p = profiles[String(id)]; return p?.displayName || p?.username || (id ? id : "Unknown user"); };
        const actionLabel = (action) => String(action || "change").replace(/[_-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
        const actionIcon = (action) => {
            const x = String(action || "").toLowerCase();
            if (x.includes("delete") || x.includes("remove") || x.includes("kick"))
                return icon("trash");
            if (x.includes("create") || x.includes("add") || x.includes("invite"))
                return icon("plus");
            if (x.includes("channel"))
                return icon("channel");
            if (x.includes("role"))
                return icon("roles");
            if (x.includes("integration"))
                return icon("link");
            if (x.includes("general") || x.includes("setting") || x.includes("update"))
                return icon("settings");
            return icon("audit");
        };
        const avatarFor = (x) => x.avatarUrl || x.userAvatar || x.avatar || profiles[String(x.userId)]?.avatarUrl || "";
        const dateLabel = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "Unknown time" : d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); };
        const dayStart = (offset) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - offset); return d; };
        root.innerHTML = `
      <div class="audit-page">
        <div class="dash-header audit-header">
          <div><h1>Audit Log</h1><p>Track server changes, dashboard actions, and administrative activity.</p></div>
        </div>
        <div class="audit-filters">
          <label><span>Filter by User</span><select id="audit-user" class="dc-select"><option value="">All Users</option>${userIds.map(id => `<option value="${escapeHtml(id)}">${escapeHtml(userLabel(id))}</option>`).join("")}</select></label>
          <label><span>Filter by Action</span><select id="audit-action" class="dc-select"><option value="">All Actions</option>${actions.map(x => `<option value="${escapeHtml(x)}">${escapeHtml(actionLabel(x))}</option>`).join("")}</select></label>
          <label><span>Filter by Date</span><select id="audit-date" class="dc-select"><option value="">All Dates</option><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="7">Last 7 Days</option><option value="30">Last 30 Days</option><option value="custom">Custom Range</option></select></label>
          <button class="btn btn-ghost audit-refresh" id="audit-refresh" title="Refresh">${icon("refresh")}<span>Refresh</span></button>
        </div>
        <div class="audit-custom-date" id="audit-custom-date" hidden>
          <label><span>From</span><input id="audit-date-from" type="date" class="search-input"></label>
          <label><span>To</span><input id="audit-date-to" type="date" class="search-input"></label>
        </div>
        <div class="audit-list" id="audit-list"></div>
      </div>`;
        const list = root.querySelector("#audit-list");
        function paint() {
            let rows = entries.slice();
            const u = root.querySelector("#audit-user").value;
            const act = root.querySelector("#audit-action").value;
            const date = root.querySelector("#audit-date").value;
            if (u)
                rows = rows.filter(x => String(x.userId || "") === u);
            if (act)
                rows = rows.filter(x => String(x.action || "") === act);
            if (date && date !== "custom") {
                const now = new Date();
                if (date === "today") {
                    const s = dayStart(0);
                    const e = new Date(s);
                    e.setDate(e.getDate() + 1);
                    rows = rows.filter(x => new Date(x.createdAt) >= s && new Date(x.createdAt) < e);
                }
                else if (date === "yesterday") {
                    const e = dayStart(0);
                    const s = dayStart(1);
                    rows = rows.filter(x => new Date(x.createdAt) >= s && new Date(x.createdAt) < e);
                }
                else {
                    const s = dayStart(Number(date) - 1);
                    rows = rows.filter(x => new Date(x.createdAt) >= s && new Date(x.createdAt) <= now);
                }
            }
            if (date === "custom") {
                const f = root.querySelector("#audit-date-from").value, t = root.querySelector("#audit-date-to").value;
                if (f) {
                    const d = new Date(`${f}T00:00:00`);
                    rows = rows.filter(x => new Date(x.createdAt) >= d);
                }
                if (t) {
                    const d = new Date(`${t}T23:59:59.999`);
                    rows = rows.filter(x => new Date(x.createdAt) <= d);
                }
            }
            list.innerHTML = rows.length ? rows.map(x => {
                const avatar = avatarFor(x);
                const user = userLabel(x.userId);
                const action = actionLabel(x.action);
                const changed = Array.isArray(x.changedFields) ? x.changedFields.map(v => String(v)).filter(Boolean) : [];
                const fields = changed.length ? changed.slice(0, 6) : [];
                const resource = x.resource || "Dashboard change";
                const plain = x.auditText || `${user} ${String(x.summary || x.message || action).replace(/_/g, " ")}. ${resource}.`;
                return `<div class="audit-entry audit-entry-plain" role="button" tabindex="0" data-audit-id="${escapeHtml(x.id || "")}">
          <span class="audit-avatar">${avatar ? `<img src="${escapeHtml(avatar)}" alt="">` : icon("profile")}</span>
          <span class="audit-entry-main"><strong>${escapeHtml(user)}</strong><p>${escapeHtml(plain)}</p><div class="audit-entry-fields">${fields.length ? fields.map(f => `<span>${escapeHtml(f)}</span>`).join("") : ""}</div><small>${escapeHtml(dateLabel(x.createdAt))} · ${escapeHtml(x.method || "CHANGE")} · ${escapeHtml(resource)}</small></span>
          ${x.revertable ? `<span class="audit-revert-wrap"><button type="button" class="btn btn-ghost btn-small audit-revert-btn" data-audit-revert="${escapeHtml(x.id || "")}">${icon("history")} Revert</button></span>` : `<span class="audit-chevron">${icon("chevron-right")}</span>`}
        </div>`;
            }).join("") : `<div class="empty-state audit-empty">No audit entries match these filters.</div>`;
            list.querySelectorAll("[data-audit-revert]").forEach(btn => btn.addEventListener("click", async (e) => {
                e.stopPropagation();
                const ok = await DCModal.confirm("Restore the saved state from this change? The current state will be recorded as a new audit entry.", { title: "Revert this change?", confirmLabel: "Revert", danger: true });
                if (!ok) return;
                try { await api(`/guilds/${currentGuild.id}/audit-log/${encodeURIComponent(btn.dataset.auditRevert)}/revert`, { method: "POST", body: JSON.stringify({ userId: getSession().user.id }) }); await renderAuditLog(root); }
                catch (e2) { await DCModal.alert(e2.message, { title: "Couldn't revert change" }); }
            }));
            list.querySelectorAll(".audit-entry").forEach(btn => {
                btn.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); btn.click(); } });
                btn.addEventListener("click", () => {
                const item = entries.find(x => String(x.id) === btn.dataset.auditId);
                if (!item || !item.details)
                    return;
                const detail = typeof item.details === "string" ? item.details : JSON.stringify(item.details || {}, null, 2);
                const profile = profiles[String(item.userId)] || {};
                const avatar = avatarFor(item);
                const fields = Array.isArray(item.changedFields) ? item.changedFields : [];
                const meta = `<div class="audit-detail-meta"><div class="audit-detail-person">${avatar ? `<img src="${escapeHtml(avatar)}" alt="">` : icon("profile")}<span><b>${escapeHtml(profile.displayName || profile.username || (item.userId ? `Discord user ${item.userId}` : "Unknown user"))}</b><small>${escapeHtml(profile.username ? `@${profile.username}` : String(item.userId || "Unknown user"))}</small></span></div><div class="audit-detail-chips"><span>${escapeHtml(item.method || "CHANGE")}</span><span>${escapeHtml(item.resource || "Dashboard change")}</span><span>${escapeHtml(dateLabel(item.createdAt))}</span></div></div>`;
                DCModal.custom(`<div class="dc-modal-header"><h3>${escapeHtml(item.summary || actionLabel(item.action))}</h3><p>${escapeHtml(item.resource || "NEXORIA dashboard change")}</p></div><div class="dc-modal-body">${meta}<div class="audit-detail-section"><label>What changed</label><div class="audit-field-chips">${fields.length ? fields.map(f => `<span>${escapeHtml(f)}</span>`).join("") : `<span>No field list recorded</span>`}</div></div><div class="audit-detail-section"><label>Detailed audit message</label><div class="audit-detail-text">${escapeHtml(item.auditText || detail)}</div></div>${item.revertable ? `<div style="margin-top:12px"><button type="button" class="btn btn-danger btn-small" id="audit-detail-revert">${icon("history")} Revert this change</button></div>` : ""}</div><div class="dc-modal-footer"><button type="button" class="btn btn-primary btn-small" id="audit-detail-close">Close</button></div>`, { maxWidth: "760px", onMount: rr => { rr.querySelector("#audit-detail-close")?.addEventListener("click", () => DCModal.close()); rr.querySelector("#audit-detail-revert")?.addEventListener("click", async () => { const ok = await DCModal.confirm("Restore the saved state from this change?", { title: "Revert this change?", confirmLabel: "Revert", danger: true }); if (!ok) return; try { await api(`/guilds/${currentGuild.id}/audit-log/${encodeURIComponent(item.id)}/revert`, { method: "POST", body: JSON.stringify({ userId: getSession().user.id }) }); DCModal.close(); await renderAuditLog(root); } catch (e2) { await DCModal.alert(e2.message, { title: "Couldn't revert change" }); } }); } });
                });
            });
        }
        ["audit-user", "audit-action", "audit-date", "audit-date-from", "audit-date-to"].forEach(id => root.querySelector(`#${id}`)?.addEventListener("change", () => {
            root.querySelector("#audit-custom-date").hidden = root.querySelector("#audit-date").value !== "custom";
            paint();
        }));
        root.querySelector("#audit-refresh").addEventListener("click", () => renderAuditLog(root));
        paint();
    }
    catch (e) {
        root.innerHTML = `<div class="empty-state">${escapeHtml(e.message)}</div>`;
    }
}
async function renderPolicyPanel(policy = "terms") {
    const kind = String(policy || "terms").toLowerCase() === "privacy" ? "privacy" : "terms";
    const title = kind === "privacy" ? "Privacy Policy" : "Terms of Service";
    const root = document.getElementById("picker-panel-root");
    if (!root) return;

    // Legal pages are deliberately standalone. They must never inherit the
    // currently selected Discord server/dashboard or expose dashboard-only
    // navigation such as "Back to Server".
    document.getElementById("screen-picker")?.classList.add("policy-standalone");
    showScreen("screen-picker");
    renderSidebarBottom("picker-sidebar-bottom");
    root.innerHTML = `<div class="policy-screen"><div class="dash-header"><div><span class="setup-kicker">NEXORIA LEGAL</span><h1 class="picker-heading">${title}</h1><p class="picker-sub">Read this policy inside NEXORIA without leaving the application.</p></div><div class="dash-header-actions"><button type="button" class="btn btn-ghost btn-small" id="policy-back">${icon("arrow-left",14)} Back</button></div></div><div class="policy-switcher"><button type="button" class="btn ${kind === "terms" ? "btn-primary" : "btn-ghost"} btn-small" id="policy-terms">${icon("file-text",14)} Terms of Service</button><button type="button" class="btn ${kind === "privacy" ? "btn-primary" : "btn-ghost"} btn-small" id="policy-privacy">${icon("shield",14)} Privacy Policy</button></div><article class="policy-content" id="policy-content"><div class="loading-wrap">Loading ${title}…</div></article></div>`;
    root.querySelector("#policy-back")?.addEventListener("click", () => {
        let target = "";
        try { target = String(sessionStorage.getItem("nexoria_policy_return_url") || ""); } catch {}
        if (target) {
            try { sessionStorage.removeItem("nexoria_policy_return_url"); } catch {}
            routes.go(target, true, true);
            void renderFromRoute();
            return;
        }
        if (window.history.length > 1) window.history.back();
        else { routes.go("/", true, true); void renderFromRoute(); }
    });
    root.querySelector("#policy-terms")?.addEventListener("click", e => { e.preventDefault(); routes.go("/terms", false, true); void renderFromRoute(); });
    root.querySelector("#policy-privacy")?.addEventListener("click", e => { e.preventDefault(); routes.go("/privacy", false, true); void renderFromRoute(); });

    try {
        // The published GitHub Pages root is /NEXORIA/, while the source tree
        // stores legal documents under website/site/policy. siteAsset() resolves
        // the deployed asset root correctly; using getSiteBasePath() here was
        // producing /NEXORIA/policy/... in the old layout and a 404 in the
        // current published layout.
        const candidates = [
            siteAsset(`policy/${kind}.html`),
            repoAsset(`site/policy/${kind}.html`),
            repoAsset(`website/site/policy/${kind}.html`)
        ].filter((u, i, a) => u && a.indexOf(u) === i);
        let response = null;
        let lastStatus = 404;
        for (const candidate of candidates) {
            try {
                const r = await fetch(versionedAsset(candidate), { cache: "no-store" });
                if (r.ok) { response = r; break; }
                lastStatus = r.status;
            } catch {}
        }
        if (!response) throw new Error(`HTTP ${lastStatus}`);
        const html = await response.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        // Only import the actual policy article. The standalone HTML file also
        // contains its own logo/navigation; importing that shell caused the
        // broken logo and duplicate Back/Terms controls shown inside NEXORIA.
        const source = doc.querySelector("main.legal-card") || doc.querySelector("main") || doc.querySelector("article") || doc.body;
        const content = root.querySelector("#policy-content");
        const fragment = source ? source.cloneNode(true) : null;
        fragment?.querySelectorAll(".legal-links, .legal-nav")?.forEach(el => el.remove());
        content.innerHTML = fragment ? fragment.innerHTML : escapeHtml(html);
        content.querySelectorAll("a").forEach(a => {
            const href = String(a.getAttribute("href") || "");
            if (/privacy|terms|terms-of-service/i.test(href)) {
                a.addEventListener("click", e => { e.preventDefault(); routes.go(href.includes("privacy") ? "/privacy" : "/terms", false, true); void renderFromRoute(); });
            } else if (/^https?:/i.test(href)) {
                a.setAttribute("target", "_blank");
                a.setAttribute("rel", "noopener");
            }
        });
    } catch (e) {
        root.querySelector("#policy-content").innerHTML = `<div class="empty-state">Couldn't load ${title}: ${escapeHtml(e.message)}</div>`;
    }
}

async function renderStatusModule(root) {
    await refreshHeroStatus();
    root.innerHTML = `<div class="dash-header"><div><h1>Status</h1><p>Uptime history for your bot.</p></div><div class="dash-header-actions"><button class="btn btn-ghost btn-small" id="status-main-menu">${icon("home",14)} Main Menu</button>${currentGuild?.id ? `<button class="btn btn-ghost btn-small" id="status-back-server">${icon("arrow-left",14)} Back to Server</button>` : ""}</div></div><div id="status-body">${loadingBlock()}</div>`;
    root.querySelector("#status-main-menu")?.addEventListener("click", () => { routes.go("/", true, true); void renderFromRoute(); });
    root.querySelector("#status-back-server")?.addEventListener("click", () => { if (currentGuild?.id) { const back = currentPanelId && !["status","docs","leaderboards"].includes(currentPanelId) ? currentPanelId : "ticket-tool"; if (routes.go(routes.moduleUrl(currentGuild.id, back, currentTab)) === false) return; void enterDashboard(back, { tab: currentTab }); } });
    const body = document.getElementById("status-body");
    if (!botInfoCache) {
        body.innerHTML = `
      <div class="status-banner down"><i class="ti ti-alert-triangle"></i> Bot is currently offline</div>
      <div class="empty-state"><i class="ti ti-plug-connected-x glyph"></i>Can't reach the bot right now — history will still be here once it's back online.</div>`;
        return;
    }
    let history;
    try {
        history = await api("/status-history");
    }
    catch {
        history = null;
    }
    if (!history) {
        body.innerHTML = `<div class="empty-state"><i class="ti ti-alert-triangle glyph"></i>Bot is online, but its history couldn't be loaded.</div>`;
        return;
    }
    const days = history.days || [];
    body.innerHTML = `
    <div class="status-banner ${history.online ? "up" : "down"}"><i class="ti ${history.online ? "ti-circle-check" : "ti-alert-triangle"}"></i> ${history.online ? "All Systems Operational" : "Bot Offline"}</div>
    <div class="status-uptime-card">
      <div class="status-uptime-header">
        <span>Bot process</span>
        <span class="status-pip ${history.online ? "online" : "offline"}"><span class="status-dot"></span>${history.online ? "Operational" : "Down"}</span>
      </div>
      <div class="status-daybar" id="status-daybar">
        ${days.map((d, i) => `<div class="status-day status-day-${d.severity}" data-day-idx="${i}"></div>`).join("")}
      </div>
      <div class="status-daybar-footer">
        <span>90 days ago</span>
        <span>${history.uptimePercent}% uptime over 90 days</span>
        <span>Today</span>
      </div>
    </div>
    <div class="overview-grid" style="grid-template-columns:repeat(3,1fr);margin-top:18px">
      <div class="overview-card"><div class="num">${formatUptime(history.currentUptimeSeconds, history.currentUptimeMs)}</div><div class="lbl">Current uptime</div></div>
      <div class="overview-card"><div class="num">${history.uptimePercent}%</div><div class="lbl">Uptime (90 days)</div></div>
      <div class="overview-card"><div class="num">${history.incidents.length}</div><div class="lbl">Recorded incidents</div></div>
    </div>
    <div class="config-section" style="margin-top:18px">
      <h3>Installed modules</h3>
      <div class="hint">Turn modules on or off for this server. Disabling a module hides it from the sidebar without deleting its data.</div>
      <div id="status-modules-list">${loadingBlock()}</div>
    </div>
    <div class="config-section" style="margin-top:18px">
      <h3>Incident history</h3>
      <div class="hint">Unplanned downtime the bot detected on its own restart — a clean shutdown (Ctrl+C) is never logged as an incident.</div>
      ${history.incidents.length === 0
        ? `<div class="empty-state">No downtime recorded.</div>`
        : history.incidents.slice(0, 25).map(i => `
          <div class="config-row" style="align-items:flex-start">
            <span class="config-row-label"><span class="severity-dot severity-${i.severity}"></span>${new Date(i.startedAt).toLocaleString()}${i.note ? `<div class="field-hint" style="margin-top:2px;font-weight:400">${escapeHtml(i.note)}</div>` : ""}</span>
            <span class="config-row-label" style="font-weight:400;color:var(--text-dim)">${formatDuration(i.durationSeconds)} downtime</span>
          </div>`).join("")}
    </div>`;
    wireStatusDayHoverTooltip(days, history.incidents);
    paintStatusModulesList();
}
async function paintStatusModulesList() {
    const slot = document.getElementById("status-modules-list");
    if (!slot)
        return;
    try {
        const meta = await api(`/guilds/${currentGuild.id}/meta?userId=${getSession().user.id}`);
        const disabled = meta.disabledModules || [];
        const modules = (window.DC?.modules || []).filter(m => m.id !== "status");
        if (modules.length === 0) {
            slot.innerHTML = `<div class="empty-state">No modules loaded.</div>`;
            return;
        }
        const statusEmojiMap = {
            "ticket-tool": "🎟️",
            "custom-commands": "⌨️",
            "logging": "📝",
            "honeypot": "🍯",
            "verification": "🛡️",
            "member-automation": "👥",
            "reaction-roles": "🎭",
            "webhook": "🔗",
            "setup": "⚙️"
        };
        const renderStatusModuleEmoji = (m) => {
            const value = String(m?.emoji || statusEmojiMap[m.id] || "•");
            const custom = value.match(/^<a?:[A-Za-z0-9_]+:(\d+)>$/);
            if (custom) {
                const ext = value.startsWith("<a:") ? "gif" : "png";
                return `<img class="nav-custom-emoji status-module-emoji" src="https://cdn.discordapp.com/emojis/${custom[1]}.${ext}?size=32" alt="" loading="lazy">`;
            }
            return `<span class="status-module-emoji" aria-hidden="true">${escapeHtml(value)}</span>`;
        };
        slot.innerHTML = modules.map(m => `
      <div class="config-row">
        <span class="config-row-label"><span class="status-module-icon">${renderStatusModuleEmoji(m)}</span>${escapeHtml(m.label)}</span>
        <span class="badge badge-${disabled.includes(m.id) ? "closed" : "open"}">${disabled.includes(m.id) ? "Off" : "On"}</span>
      </div>`).join("");
    }
    catch {
        slot.innerHTML = `<div class="empty-state">Couldn't load module list.</div>`;
    }
}
function wireStatusDayHoverTooltip(days, incidents) {
    const bar = document.getElementById("status-daybar");
    if (!bar)
        return;
    let tooltip = document.getElementById("status-day-tooltip");
    if (!tooltip) {
        tooltip = document.createElement("div");
        tooltip.id = "status-day-tooltip";
        tooltip.className = "status-day-tooltip";
        document.body.appendChild(tooltip);
    }
    function positionTooltip(target) {
        const rect = target.getBoundingClientRect();
        const tipRect = tooltip.getBoundingClientRect();
        let left = rect.left + rect.width / 2 - tipRect.width / 2;
        left = Math.max(8, Math.min(left, window.innerWidth - tipRect.width - 8));
        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${rect.top - tipRect.height - 10}px`;
    }
    bar.querySelectorAll("[data-day-idx]").forEach(el => {
        el.addEventListener("mouseenter", () => {
            const d = days[+el.dataset.dayIdx];
            const seenDayIncidentKeys = new Set();
            const dayIncidents = incidents.filter(i => new Date(i.startedAt).toISOString().slice(0, 10) === d.date).filter(i => {
                const key = `${i.startedAt}|${i.endedAt}|${i.durationSeconds}|${String(i.note || '').trim()}`;
                if (seenDayIncidentKeys.has(key)) return false;
                seenDayIncidentKeys.add(key);
                return true;
            });
            const dateLabel = new Date(d.date).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
            tooltip.innerHTML = `
        <div class="status-day-tooltip-date">${dateLabel}</div>
        ${dayIncidents.length === 0
                ? `<div class="status-day-tooltip-none"><i class="ti ti-check"></i> No incidents.</div>`
                : dayIncidents.map(i => `
            <div class="status-day-tooltip-row">
              <span class="severity-dot severity-${i.severity}" style="margin-top:3px"></span>
              <span>Incident:<br>${escapeHtml(i.note || `${formatDuration(i.durationSeconds)} downtime`)}</span>
            </div>`).join("")}`;
            tooltip.classList.add("visible");
            positionTooltip(el);
        });
        el.addEventListener("mousemove", () => positionTooltip(el));
        el.addEventListener("mouseleave", () => tooltip.classList.remove("visible"));
    });
}
function formatDuration(totalSeconds) {
    const seconds = Math.max(0, Number(totalSeconds) || 0);
    const whole = Math.floor(seconds);
    const hundredths = Math.min(99, Math.floor((seconds - whole) * 100));
    const days = Math.floor(whole / 86400);
    const hours = Math.floor((whole % 86400) / 3600);
    const mins = Math.floor((whole % 3600) / 60);
    const secs = whole % 60;
    const parts = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (mins) parts.push(`${mins}m`);
    parts.push(`${secs}s`);
    if (hundredths) parts.push(`${String(hundredths).padStart(2, "0")}ms`);
    return parts.join(" ");
}
const TOS_AGREEMENT_KEY = "tk_tos_agreed_v1";
function initTosGate() {
    const overlay = document.getElementById("tos-gate-overlay");
    if (!overlay)
        return;
    const termsLink = document.getElementById("tos-gate-terms-link");
    const privacyLink = document.getElementById("tos-gate-privacy-link");
    const siteRoot = window.location.origin + getSiteBasePath();
    if (termsLink) {
        termsLink.href = policyUrl("terms");
        termsLink.addEventListener("click", e => { e.preventDefault(); routes.go("/terms"); void renderFromRoute(); });
    }
    if (privacyLink) {
        privacyLink.href = policyUrl("privacy");
        privacyLink.addEventListener("click", e => { e.preventDefault(); routes.go("/privacy"); void renderFromRoute(); });
    }
    if (localStorage.getItem(TOS_AGREEMENT_KEY) === "1")
        return;
    overlay.style.display = "flex";
    document.body.style.overflow = "hidden";
    const checkbox = document.getElementById("tos-gate-checkbox");
    const continueBtn = document.getElementById("tos-gate-continue");
    if (!checkbox || !continueBtn) { console.warn("[tos] TOS controls are missing; skipping gate wiring."); return; }
    checkbox.addEventListener("change", () => { continueBtn.disabled = !checkbox.checked; });
    continueBtn.addEventListener("click", () => {
        if (!checkbox.checked)
            return;
        try {
            localStorage.setItem(TOS_AGREEMENT_KEY, "1");
        }
        catch { }
        overlay.style.display = "none";
        document.body.style.overflow = "";
    });
}
const ANNOUNCEMENT_SEEN_KEY = "nexoria_last_seen_announcement";
function showAnnouncementPopup(announcement) {
    const text = String(announcement?.text || "").replace(/\n\n— Official NEXORIA Announcement\s*$/i, "").trim();
    const id = String(announcement?.id || "").trim();
    if (!text || !id) return;
    let overlay = document.getElementById("nexoria-announcement-overlay");
    if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = "nexoria-announcement-overlay";
        overlay.className = "nexoria-announcement-overlay";
        overlay.innerHTML = `<div class="nexoria-announcement-modal" role="dialog" aria-modal="true" aria-labelledby="nexoria-announcement-title">
            <div class="nexoria-announcement-header">
                <div class="nexoria-announcement-title-wrap">
                    <div class="nexoria-announcement-kicker">NEXORIA</div>
                    <h2 id="nexoria-announcement-title">Announcement</h2>
                </div>
                <button type="button" class="nexoria-announcement-close" aria-label="Close announcement">×</button>
            </div>
            <div class="nexoria-announcement-body"></div>
            <div class="nexoria-announcement-footer"><button type="button" class="btn btn-primary nexoria-announcement-read">Close</button></div>
        </div>`;
        document.body.appendChild(overlay);
        const close = () => {
            try { if (overlay.dataset.announcementId) localStorage.setItem(ANNOUNCEMENT_SEEN_KEY, overlay.dataset.announcementId); } catch {}
            overlay.remove();
        };
        overlay.querySelector(".nexoria-announcement-close")?.addEventListener("click", close);
        overlay.querySelector(".nexoria-announcement-read")?.addEventListener("click", close);
        overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    }
    overlay.dataset.announcementId = id;
    const body = overlay.querySelector(".nexoria-announcement-body");
    body.textContent = text;
    const existingAttachment = body.querySelector(".nexoria-announcement-attachment");
    if (existingAttachment) existingAttachment.remove();
    const attachment = announcement?.attachment;
    if (attachment?.id) {
        const link = document.createElement("a");
        link.className = "nexoria-announcement-attachment";
        link.href = `${CFG.LOCAL_BOT_URL}/announcement-attachment/${encodeURIComponent(String(attachment.id))}`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        const mb = Number(attachment.compressedBytes || 0) / 1024 / 1024;
        const originalMb = Number(attachment.originalBytes || 0) / 1024 / 1024;
        link.textContent = `📦 ${String(attachment.name || "Announcement attachment.zip")} — ${mb.toFixed(2)} MB compressed${originalMb > 0 ? ` (${originalMb.toFixed(2)} MB original)` : ""}`;
        link.style.display = "block"; link.style.marginTop = "16px"; link.style.wordBreak = "break-word";
        body.appendChild(link);
    }
    overlay.style.display = "flex";
    document.body.style.overflow = "hidden";
    const restore = () => { if (!document.getElementById("nexoria-announcement-overlay")) document.body.style.overflow = ""; };
    overlay.querySelector(".nexoria-announcement-close")?.addEventListener("click", restore, { once: true });
    overlay.querySelector(".nexoria-announcement-read")?.addEventListener("click", restore, { once: true });
}
function showMaintenanceToast(message) {
    let el = document.getElementById("nexoria-maintenance-toast");
    if (!el) {
        el = document.createElement("div");
        el.id = "nexoria-maintenance-toast";
        el.className = "nexoria-maintenance-toast";
        el.innerHTML = '<span class="nexoria-maintenance-toast-text"></span><button type="button" aria-label="Close">×</button>';
        document.body.appendChild(el);
        el.querySelector("button").addEventListener("click", () => el.remove());
    }
    el.querySelector(".nexoria-maintenance-toast-text").textContent = message;
    el.style.display = "flex";
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => el.remove(), 15000);
}
let lastMaintenanceSignature = "";
async function pollMaintenanceState() {
    if (routes.parse().screen === "policy") return;
    const CACHE_KEY = "nexoria_maintenance_state";
    try {
        const state = await api("/maintenance", { method: "GET" });
        if (state.status === "scheduled") {
            try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ...state, cachedAt: Date.now() })); } catch {}
        }
        const last = localStorage.getItem("nexoria_last_maintenance_cancel");
        if (state.status === "cancelled" && state.cancelledAt && state.cancelledAt !== last) {
            localStorage.setItem("nexoria_last_maintenance_cancel", state.cancelledAt);
            try { localStorage.removeItem(CACHE_KEY); } catch {}
            showMaintenanceToast("The scheduled " + (state.action || "maintenance") + " has been cancelled.");
            lastMaintenanceSignature = "";
            return;
        }
        if (state.status === "scheduled" && state.startedAt) {
            const expected = Math.max(0, Number(state.expectedSeconds || 0));
            const elapsed = Math.max(0, Math.floor((Date.now() - new Date(state.startedAt).getTime()) / 1000));
            const remaining = expected ? Math.max(0, expected - elapsed) : 0;
            const signature = `${state.action}|${state.reason}|${remaining}`;
            if (signature !== lastMaintenanceSignature) {
                lastMaintenanceSignature = signature;
                const action = state.action === "restart" ? "restart" : "shutdown";
                showMaintenanceToast(`NEXORIA ${action} scheduled${remaining ? ` in ${formatUptime(remaining)}` : " now"}. ${state.reason || "Maintenance"}`);
            }
        } else if (state.status === "idle") {
            lastMaintenanceSignature = "";
            try { localStorage.removeItem(CACHE_KEY); } catch {}
        }
    } catch {
        // GitHub Pages is static and the active bridge can disappear during a restart.
        // Reuse the short-lived state captured before the host went offline.
        try {
            const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
            if (cached?.status === "scheduled" && Date.now() - Number(cached.cachedAt || 0) < 120000) {
                const expected = Math.max(0, Number(cached.expectedSeconds || 0));
                const elapsed = Math.max(0, Math.floor((Date.now() - new Date(cached.startedAt).getTime()) / 1000));
                const remaining = expected ? Math.max(0, expected - elapsed) : 0;
                const signature = `${cached.action}|${cached.reason}|${remaining}|offline`;
                if (signature !== lastMaintenanceSignature) {
                    lastMaintenanceSignature = signature;
                    const action = cached.action === "restart" ? "restart" : "shutdown";
                    showMaintenanceToast(`NEXORIA ${action} is temporarily offline${remaining ? ` — expected back in ${formatUptime(remaining)}` : " for maintenance"}. ${cached.reason || "Maintenance"}`);
                }
            }
        } catch {}
    }
}
let lastControlStateSignature = "";
async function pollHostControlState() {
    if (routes.parse().screen === "policy") return;
    try {
        const state = await api("/control-state", { method: "GET" });
        const maintenance = state?.maintenance || {};
        const terminal = state?.terminal || {};
        const countdown = state?.countdown || null;
        const announcement = state?.announcement || null;
        const announcementSignature = announcement?.id ? `announcement:${announcement.id}` : "";
        const parts = [];
        if (maintenance.status === "scheduled") {
            parts.push(`maintenance:${maintenance.action || "maintenance"}:${maintenance.startedAt || ""}:${maintenance.reason || ""}`);
        }
        if (terminal.startupStatusPending) parts.push("startup-status");
        if (terminal.incidentReportPending) parts.push("incident-report");
        if (terminal.shutdownPrompt) parts.push(`shutdown:${terminal.shutdownPrompt.stage || ""}:${terminal.shutdownPrompt.reason || ""}`);
        if (terminal.restartPrompt) parts.push(`restart:${terminal.restartPrompt.stage || ""}:${terminal.restartPrompt.seconds || 0}`);
        if (announcementSignature) parts.push(announcementSignature);
        if (countdown) parts.push(`countdown:${countdown.label}:${countdown.remainingSeconds}`);
        const signature = parts.join("|");
        if (signature === lastControlStateSignature) return;
        const previous = lastControlStateSignature;
        lastControlStateSignature = signature;

        // Terminal prompts/countdowns are host-console state, not website
        // notifications. Only published announcements should appear here.
        if (announcement?.id && announcement?.text) {
            let seen = "";
            try { seen = String(localStorage.getItem(ANNOUNCEMENT_SEEN_KEY) || ""); } catch {}
            if (seen !== String(announcement.id)) showAnnouncementPopup(announcement);
        }
    } catch {
        // Host failover is handled by api(); do not spam the UI while every host
        // is temporarily unavailable during a restart.
    }
}

// Restore the language-preference bootstrap used by the site startup path.
// This function is intentionally lightweight so the site still starts even when
// a language pack is unavailable; the selected language is persisted for the
// rest of the application to consume.
async function loadLanguagePreference() {
    const key = "nexoria_language";
    let language = "en", storedLanguage = "";
    const supported = new Set(["en","es","fr","ru","de","pt","da","pl","tr","it","ja","ko","nl","zh"]);
    try { storedLanguage = localStorage.getItem(key) || ""; } catch (_) {}
    const activeSession = getSession();
    if (activeSession?.user?.id) {
        try {
            const remote = await api(`/profile/settings?discordUserId=${encodeURIComponent(activeSession.user.id)}`);
            if (supported.has(remote?.settings?.language)) storedLanguage = remote.settings.language;
        } catch {}
    }
    const browserLanguage = String(navigator.languages?.[0] || navigator.language || "en").toLowerCase().split("-")[0];
    const languageWasUnsupported = !supported.has(storedLanguage || browserLanguage);
    language = storedLanguage || (supported.has(browserLanguage) ? browserLanguage : "en");
    if (!supported.has(language)) language = "en";
    try { if (!storedLanguage || !supported.has(storedLanguage)) localStorage.setItem(key,language); } catch (_) {}
    document.documentElement.lang = language;
    try {
        const response = await fetch(versionedAsset(siteAsset(`languages/${language}.json`)), {cache:"no-store"});
        const pack = response.ok ? await response.json() : null;
        window.NEXORIA_LANGUAGE = language;
        // Count unique browser visitors per selected language. The random token
        // is stored locally and the host stores only its SHA-256 digest.
        try {
            let visitorId = localStorage.getItem("nexoria_language_visitor_id");
            if (!visitorId) { visitorId = (crypto?.randomUUID?.() || (`nx_${Date.now()}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`)).replace(/[^a-zA-Z0-9_-]/g, ""); localStorage.setItem("nexoria_language_visitor_id", visitorId); }
            api("/analytics/language", { method:"POST", body:JSON.stringify({language,visitorId}) }).catch(()=>{});
        } catch (_) {}
        window.NEXORIA_TRANSLATIONS = pack?.translations || {};
        window.NEXORIA_PHRASES = pack?.phrases || {};
        const phraseMap = window.NEXORIA_PHRASES;
        window.NEXORIA_T = (key, fallback) => phraseMap?.[key] || window.NEXORIA_TRANSLATIONS?.[key] || fallback || key;

        // Translate application-owned literal UI copy throughout the site and
        // lazily rendered module panels. Exact phrase matching deliberately
        // leaves usernames, IDs, server names, user content and API values alone.
        if (!window.__NEXORIA_I18N) {
            const originalText = new WeakMap();
            const lastText = new WeakMap();
            const originalAttrs = new WeakMap();
            const lastAttrs = new WeakMap();
            const attrNames = ["placeholder", "title", "aria-label", "data-tooltip", "alt", "value"];
            const ignored = "script,style,code,pre,textarea,input,[contenteditable='true'],[data-no-translate]";
            // Developer-facing errors must stay in English in every selected UI language.
            const errorContainers = ".nexoria-global-error,.error-message,.field-error,.form-error,.validation-error,.api-error,.toast-error,.exception-message,.stack-trace,[data-error-message]";
            const looksLikeError = value => /(^|\b)(error|failed|failure|exception|cannot|could not|couldn't|unable to|invalid|unauthorized|forbidden|timed? ?out|not found|rate.?limit|denied|rejected|request failed|failed to)(\b|:)/i.test(String(value || "").trim());
            const shouldKeepEnglish = (node, value) => Boolean(node?.parentElement?.closest?.(errorContainers) || looksLikeError(value));
            const rememberText = node => {
                const current = node.nodeValue || "";
                if (!originalText.has(node) || (lastText.has(node) && current !== lastText.get(node))) originalText.set(node, current);
                return originalText.get(node);
            };
            const translateNode = node => {
                if (!node || node.nodeType !== Node.TEXT_NODE) return;
                const parent = node.parentElement;
                if (!parent || parent.closest(ignored)) return;
                const source = rememberText(node);
                const trimmed = source.trim();
                if (!trimmed || shouldKeepEnglish(node, trimmed)) return;
                const translated = window.NEXORIA_LANGUAGE === "en" ? trimmed : (window.NEXORIA_PHRASES?.[trimmed] || window.NEXORIA_TRANSLATIONS?.[trimmed] || trimmed);
                if (translated !== trimmed) {
                    const start = source.match(/^\s*/)?.[0] || "";
                    const end = source.match(/\s*$/)?.[0] || "";
                    const next = start + translated + end;
                    if (node.nodeValue !== next) node.nodeValue = next;
                    lastText.set(node, next);
                } else {
                    if (node.nodeValue !== source) node.nodeValue = source;
                    lastText.set(node, source);
                }
            };
            const translateElement = el => {
                if (!(el instanceof Element) || el.closest(ignored) || el.matches(errorContainers) || el.closest(errorContainers)) return;
                for (const attr of attrNames) {
                    if (!el.hasAttribute(attr)) continue;
                    if (attr === "value" && !(el instanceof HTMLButtonElement) && !(el instanceof HTMLInputElement && /^(button|submit|reset)$/i.test(el.type))) continue;
                    let saved = originalAttrs.get(el);
                    if (!saved) { saved = {}; originalAttrs.set(el, saved); }
                    let last = lastAttrs.get(el);
                    if (!last) { last = {}; lastAttrs.set(el, last); }
                    const current = el.getAttribute(attr);
                    if (!(attr in saved) || (attr in last && current !== last[attr])) saved[attr] = current;
                    const source = saved[attr];
                    if (looksLikeError(source)) {
                        if (current !== source) el.setAttribute(attr, source);
                        last[attr] = source;
                        continue;
                    }
                    const translated = window.NEXORIA_LANGUAGE === "en" ? source : (window.NEXORIA_PHRASES?.[source] || window.NEXORIA_TRANSLATIONS?.[source] || source);
                    if (current !== translated) el.setAttribute(attr, translated);
                    last[attr] = translated;
                }
                el.childNodes.forEach(child => {
                    if (child.nodeType === Node.TEXT_NODE) translateNode(child);
                    else if (child.nodeType === Node.ELEMENT_NODE) translateElement(child);
                });
            };
            const apply = () => { if (document.body) translateElement(document.body); };
            window.__NEXORIA_I18N = { apply };
            const observer = new MutationObserver(records => {
                for (const record of records) {
                    if (record.type === "characterData") translateNode(record.target);
                    for (const node of record.addedNodes || []) {
                        if (node.nodeType === Node.TEXT_NODE) translateNode(node);
                        else if (node.nodeType === Node.ELEMENT_NODE) translateElement(node);
                    }
                }
            });
            const startObserver = () => {
                if (document.body && !window.__NEXORIA_I18N.observer) {
                    observer.observe(document.body, {subtree:true, childList:true, characterData:true});
                    window.__NEXORIA_I18N.observer = observer;
                }
            };
            if (document.body) startObserver();
            else document.addEventListener("DOMContentLoaded", startObserver, {once:true});
        }
        window.__NEXORIA_I18N.apply();
        document.querySelectorAll("[data-i18n]").forEach(el => {
            const key=el.getAttribute("data-i18n");
            if(key && window.NEXORIA_TRANSLATIONS[key]) el.textContent=window.NEXORIA_TRANSLATIONS[key];
        });
        window.dispatchEvent(new CustomEvent("nexoria:language-ready", { detail: { language } }));
        if (languageWasUnsupported) {
            let shown=false;
            try { shown=localStorage.getItem("nexoria_language_request_prompt_seen")==="1"; } catch {}
            if(!shown) {
                try { localStorage.setItem("nexoria_language_request_prompt_seen","1"); } catch {}
                setTimeout(()=>{
                    if(document.getElementById("nexoria-language-request"))return;
                    const modal=document.createElement("div");modal.id="nexoria-language-request";modal.className="nx-global-hp-overlay";
                    modal.innerHTML=`<div class="nx-global-hp-modal" role="dialog" aria-modal="true" aria-labelledby="nx-language-request-title"><div class="nx-global-hp-head"><div><h2 id="nx-language-request-title">Is your language available?</h2><p>Nexoria couldn't detect a supported language, so English is selected by default.</p></div><button type="button" class="btn btn-ghost" data-dismiss>Close</button></div><p>Available languages: English, Spanish, French, Russian, German, Portuguese, Danish, Polish and Turkish. If your language isn't listed, join our Discord and ask us to add it.</p><div class="dash-header-actions"><a class="btn btn-primary" href="https://discord.gg/qrMmetkGvk" target="_blank" rel="noopener noreferrer">Request a language in Discord</a><button type="button" class="btn btn-ghost" data-dismiss>Maybe later</button></div></div>`;
                    document.body.appendChild(modal);modal.querySelectorAll("[data-dismiss]").forEach(b=>b.addEventListener("click",()=>modal.remove()));modal.addEventListener("click",e=>{if(e.target===modal)modal.remove();});
                },900);
            }
        }
    } catch (_) {
        window.NEXORIA_LANGUAGE = "en";
        window.NEXORIA_TRANSLATIONS = {};
        window.NEXORIA_T = (key, fallback) => fallback || key;
    }
    return language;
}

function showGlobalUiError(message, source = "Website") {
    const text = String(message || "Unknown error").slice(0, 500);
    let el = document.getElementById("nexoria-global-error");
    if (!el) {
        el = document.createElement("div");
        el.id = "nexoria-global-error";
        el.className = "nexoria-global-error";
        el.innerHTML = `<span></span><button type="button" aria-label="Dismiss">×</button>`;
        document.body.appendChild(el);
        el.querySelector("button")?.addEventListener("click", () => el.remove());
    }
    el.querySelector("span").textContent = `${source}: ${text}`;
    el.style.display = "flex";
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => el.remove(), 9000);
}
window.addEventListener("error", event => {
    if (event?.message) {
        console.error("[website] uncaught error:", event.error || event.message);
        showGlobalUiError(event.message, "Website error");
    }
});
window.addEventListener("unhandledrejection", event => {
    const reason = event?.reason;
    const message = String(reason?.message || reason || "").trim();
    if (!message) return;
    console.error("[website] unhandled promise rejection:", reason);
    showGlobalUiError(message, "Request error");
});

document.addEventListener("DOMContentLoaded", async () => {
    try {
        await loadPublicConfig();
    } catch (e) {
        console.error("[config] Failed to load data/config.json:", e);
        const landing = document.getElementById("screen-landing");
        if (landing) landing.insertAdjacentHTML("beforeend", `<div class="empty-state" style="margin-top:20px">NEXORIA configuration could not be loaded. Check data/config.json and reload the page.</div>`);
        return;
    }
    await loadLanguagePreference();
    const initialRouteIsPolicy = routes.parse().screen === "policy";
    // Legal pages are completely standalone. Do not contact the active bot host
    // for refresh settings or warm dashboard modules while the user is only
    // reading Terms/Privacy. This also prevents a dead Cloudflare tunnel from
    // delaying or spamming the legal page.
    if (!initialRouteIsPolicy) {
        await loadRuntimeRefreshPrefs();
        // Warm module assets before the user opens a server so controls are ready
        // when the first screen is rendered. Failures are retried by the module loader.
        void ensureModulesLoaded().catch(e => console.debug("[preload] module warm-up deferred:", e?.message || e));
    }
    replaceLegacyTablerIcons(document);
    decorateAllButtons(document);
    function on(id, event, handler) {
        const el = document.getElementById(id);
        if (el)
            el.addEventListener(event, handler);
        else
            console.debug(`[wiring] Optional element #${id} is not present on this screen; skipping listener.`);
    }
    initTosGate();
    document.querySelectorAll(".landing-legal-links a").forEach(link => {
        link.addEventListener("click", e => {
            const href = String(link.getAttribute("href") || "");
            if (!/(?:terms|privacy)/i.test(href)) return;
            e.preventDefault();
            routes.go(/privacy/i.test(href) ? "/privacy" : "/terms");
            void renderFromRoute();
        });
    });
    const discordBtn = document.getElementById("btn-discord-support");
    if (discordBtn && CFG?.DISCORD_SUPPORT_URL) {
        discordBtn.href = CFG.DISCORD_SUPPORT_URL;
        discordBtn.target = "_blank";
        discordBtn.rel = "noopener noreferrer";
        discordBtn.innerHTML = `${icon("discord")}<span>Support Server</span>`;
        discordBtn.style.display = "";
    }
    on("btn-login", "click", async (e) => {
        e.preventDefault();
        try {
            await beginLogin({ silent: false, redirectPath: "/dashboard", userInitiated: true });
        }
        catch (err) {
            await DCModal.alert(err?.message || "Could not start Discord login.", { title: "Discord login unavailable" });
        }
    });
    on("btn-invite", "click", (e) => { e.preventDefault(); window.open(inviteUrl(), "_blank", "noopener,noreferrer"); });
    on("btn-leaderboards", "click", async (e) => {
        e.preventDefault();
        if (getSession()) {
            routes.go("/leaderboards/", true);
            try { await renderFromRoute(); } catch (err) { scheduleRouteRetry(err?.message || "leaderboards failed to render"); }
            return;
        }
        sessionStorage.setItem("tk_post_login_redirect", "/leaderboards/");
        try { await beginLogin({ silent: true, userInitiated: true }); }
        catch (err) { await DCModal.alert(err?.message || "Could not start Discord login.", { title: "Discord login unavailable" }); }
    });
    on("btn-logout", "click", () => { clearSession(); ["tk_post_login_redirect","tk_redirect_path","tk_silent_login","nexoria_discord_oauth_state"].forEach(k=>sessionStorage.removeItem(k)); routes.go("/", true); showScreen("screen-landing"); });
    on("btn-back", "click", () => {
        if (window.location.pathname.includes("/servers/")) {
            routes.go("/", true, true);
            showScreen("screen-landing");
            return;
        }
        window.history.back();
    });
    void boot().catch(e => {
        console.error("[boot] initial boot failed; the app will retry automatically:", e);
        try {
            showScreen("screen-landing");
        }
        catch { }
        scheduleRouteRetry(e?.message || "initial boot failed");
    });
    if (routes.parse().screen !== "policy") {
        pollMaintenanceState();
        pollHostControlState();
    }
    setInterval(() => { if (routes.parse().screen !== "policy") void pollMaintenanceState(); }, 30000);
    setInterval(() => { if (routes.parse().screen !== "policy") void pollHostControlState(); }, 30000);
    let polling = false;
    const statusTimer={id:null};
    async function runStatusPoll(){
        if (routes.parse().screen === "policy") {
            clearTimeout(statusTimer.id);
            statusTimer.id=setTimeout(runStatusPoll,30000);
            return;
        }
        if (polling)
            return;
        polling = true;
        try {
            const wasOnline = botInfoCache?.online;
            await refreshHeroStatus();
            if (!wasOnline && botInfoCache?.online) {
                routeRetryAttempt = 0;
                if (document.getElementById("screen-dashboard")?.classList.contains("active")) {
                    await ensureModulesLoaded();
                    buildSidebar(currentGuildDisabledModules);
                }
                if (routeRetryTimer) {
                    clearTimeout(routeRetryTimer);
                    routeRetryTimer = null;
                }
                try {
                    await renderFromRoute();
                }
                catch (e) {
                    scheduleRouteRetry(e?.message || "screen recovery failed");
                }
            }
        }
        catch (e) {
            console.error("[status poll] refreshHeroStatus failed:", e);
        }
        finally { polling=false; }
        clearTimeout(statusTimer.id);
        const nextDelay = botStatusState === "offline" ? 8000 : botStatusState === "checking" ? 1200 : 30000;
        statusTimer.id=setTimeout(runStatusPoll,nextDelay);
    }
    runStatusPoll();
});
window.DC = window.DC || {};
window.DC.modal = DCModal;
window.DC.icon = icon;
window.DC.go = (url, replace = false) => routes.go(url, replace);
window.DC.decorateButtons = decorateAllButtons;
