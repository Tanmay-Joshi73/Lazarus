const net = require("node:net");

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const ERROR_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_RDAP_TIMEOUT_MS = 2500;

const TWO_LEVEL_TLDS = new Set([
    "co.uk",
    "org.uk",
    "ac.uk",
    "gov.uk",
    "com.au",
    "net.au",
    "org.au",
    "co.in",
    "net.in",
    "org.in",
    "co.jp",
    "ne.jp",
    "or.jp",
    "com.br",
    "com.mx",
    "co.za",
    "co.nz"
]);

const rdapCache = new Map();

const extractRegistrableDomain = (hostname) => {
    if (!hostname || typeof hostname !== "string") {
        return null;
    }

    const cleaned = hostname.replace(/^\[|\]$/g, "").trim().toLowerCase();
    if (!cleaned || net.isIP(cleaned) !== 0) {
        return null;
    }

    const parts = cleaned.split(".").filter(Boolean);
    if (parts.length < 2) {
        return null;
    }

    const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (TWO_LEVEL_TLDS.has(lastTwo) && parts.length >= 3) {
        return `${parts[parts.length - 3]}.${lastTwo}`;
    }

    return lastTwo;
};

const parseRdapResponse = (domain, data) => {
    const events = Array.isArray(data?.events) ? data.events : [];
    const expirationEvent = events.find(
        (ev) =>
            typeof ev?.eventAction === "string" &&
            ev.eventAction.toLowerCase().includes("expiration")
    );

    let expirationDate = null;
    let isExpired = false;

    if (expirationEvent?.eventDate) {
        const parsed = new Date(expirationEvent.eventDate);
        if (!Number.isNaN(parsed.getTime())) {
            expirationDate = parsed;
            isExpired = parsed.getTime() < Date.now();
        }
    }

    const statuses = Array.isArray(data?.status)
        ? data.status.map((s) => String(s).toLowerCase())
        : [];

    return {
        available: true,
        domain,
        isExpired,
        expirationDate,
        statuses,
        error: null
    };
};

const lookupDomainExpiration = async (
    hostname,
    { timeoutMs = DEFAULT_RDAP_TIMEOUT_MS, fetchFn = fetch, bypassCache = false } = {}
) => {
    const domain = extractRegistrableDomain(hostname);
    if (!domain) {
        return {
            available: false,
            domain: null,
            isExpired: false,
            expirationDate: null,
            statuses: [],
            error: "Not a registrable domain"
        };
    }

    if (!bypassCache) {
        const cached = rdapCache.get(domain);
        if (cached && cached.expiresAt > Date.now()) {
            return cached.value;
        }
    }

    try {
        const response = await fetchFn(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
            method: "GET",
            signal: AbortSignal.timeout(timeoutMs),
            headers: {
                Accept: "application/rdap+json, application/json",
                "User-Agent": "Lazarus-Monitor/1.0"
            }
        });

        if (!response.ok) {
            const unavailable = {
                available: false,
                domain,
                isExpired: false,
                expirationDate: null,
                statuses: [],
                error: `RDAP returned HTTP ${response.status}`
            };
            rdapCache.set(domain, { value: unavailable, expiresAt: Date.now() + ERROR_CACHE_TTL_MS });
            return unavailable;
        }

        const data = await response.json();
        const parsed = parseRdapResponse(domain, data);
        rdapCache.set(domain, { value: parsed, expiresAt: Date.now() + CACHE_TTL_MS });
        return parsed;
    } catch (error) {
        const unavailable = {
            available: false,
            domain,
            isExpired: false,
            expirationDate: null,
            statuses: [],
            error: error?.message || "RDAP lookup failed"
        };
        rdapCache.set(domain, { value: unavailable, expiresAt: Date.now() + ERROR_CACHE_TTL_MS });
        return unavailable;
    }
};

const clearRdapCache = () => {
    rdapCache.clear();
};

module.exports = {
    extractRegistrableDomain,
    lookupDomainExpiration,
    parseRdapResponse,
    clearRdapCache
};

