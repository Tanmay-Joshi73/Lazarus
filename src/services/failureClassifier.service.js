const rdapService = require("./rdap.service");

const MAX_INSPECT_CHARS = 4096;

const PAYMENT_PATTERNS = [
    /payment\s+required/i,
    /billing\s+overdue/i,
    /subscription\s+expired/i,
    /account\s+past\s+due/i,
    /invoice\s+overdue/i,
    /renew\s+your\s+(?:hosting|subscription|plan)/i
];

const SUSPENSION_PATTERNS = [
    /account\s+(?:has\s+been\s+)?suspended/i,
    /hosting\s+(?:account\s+)?(?:has\s+been\s+)?suspended/i,
    /service\s+(?:has\s+been\s+)?suspended/i,
    /hosting\s+account\s+disabled/i,
    /this\s+account\s+is\s+suspended/i,
    /website\s+(?:has\s+been\s+)?suspended/i,
    /cgi-sys\/suspendedpage\.cgi/i
];

const PARKING_PATTERNS = [
    /this\s+domain\s+(?:is\s+)?(?:parked|for\s+sale)/i,
    /buy\s+this\s+domain/i,
    /domain\s+parking/i,
    /sedoparking/i,
    /parked\s+free,\s+courtesy\s+of/i
];

const DOMAIN_EXPIRED_BODY_PATTERNS = [
    /this\s+domain\s+(?:name\s+)?has\s+expired/i,
    /domain\s+expired/i,
    /domain\s+registration\s+has\s+expired/i
];

const HOSTING_HEADER_HINTS = [
    "cpanel",
    "plesk",
    "whm",
    "hostinger",
    "godaddy",
    "namecheap",
    "bluehost",
    "siteground"
];

const countMatches = (text, patterns) => {
    if (!text) return 0;
    let count = 0;
    for (const pattern of patterns) {
        if (pattern.test(text)) {
            count++;
        }
    }
    return count;
};

const hasHostingHeaderHint = (headers = {}) => {
    const server = String(headers.server || "").toLowerCase();
    return HOSTING_HEADER_HINTS.some((hint) => server.includes(hint));
};

const classifyTlsFailure = (errorCodes = [], errorMessage = "") => {
    const codes = errorCodes.map((c) => String(c).toUpperCase());
    const msg = String(errorMessage || "").toLowerCase();

    if (
        codes.includes("CERT_HAS_EXPIRED") ||
        codes.includes("ERR_CERT_DATE_INVALID") ||
        msg.includes("certificate has expired")
    ) {
        return {
            category: "SSL",
            code: "SSL_EXPIRED",
            message: "The SSL/TLS certificate has expired.",
            severity: "CRITICAL",
            retryRecommended: false,
            confidence: "HIGH"
        };
    }

    if (
        codes.includes("ERR_TLS_CERT_ALTNAME_INVALID") ||
        codes.includes("CERT_HOSTNAME_MISMATCH") ||
        msg.includes("altnames") ||
        msg.includes("hostname")
    ) {
        return {
            category: "SSL",
            code: "SSL_HOSTNAME_MISMATCH",
            message: "The SSL/TLS certificate does not match the monitored hostname.",
            severity: "HIGH",
            retryRecommended: false,
            confidence: "HIGH"
        };
    }

    if (
        codes.includes("DEPTH_ZERO_SELF_SIGNED_CERT") ||
        codes.includes("SELF_SIGNED_CERT_IN_CHAIN") ||
        codes.includes("UNABLE_TO_VERIFY_LEAF_SIGNATURE") ||
        codes.includes("ERR_TLS_CERT_UNTRUSTED") ||
        msg.includes("self-signed") ||
        msg.includes("unable to verify")
    ) {
        return {
            category: "SSL",
            code: "SSL_UNTRUSTED",
            message: "The SSL/TLS certificate is self-signed or not trusted.",
            severity: "HIGH",
            retryRecommended: false,
            confidence: "HIGH"
        };
    }

    return {
        category: "SSL",
        code: "SSL_INVALID",
        message: "The SSL/TLS handshake or certificate validation failed.",
        severity: "HIGH",
        retryRecommended: codes.length === 0,
        confidence: codes.length > 0 ? "HIGH" : "MEDIUM"
    };
};

const classifyDnsFailure = async (monitor, probeResult, rdapLookupFn) => {
    const errorCodes = (probeResult.errorCodes || []).map((c) => String(c).toUpperCase());

    if (errorCodes.includes("EAI_AGAIN")) {
        return {
            category: "DNS",
            code: "DNS_TIMEOUT",
            message: "Temporary DNS resolution timeout occurred.",
            severity: "MEDIUM",
            retryRecommended: true,
            confidence: "HIGH"
        };
    }

    if (errorCodes.includes("ESERVFAIL")) {
        return {
            category: "DNS",
            code: "DNS_SERVFAIL",
            message: "DNS server returned SERVFAIL for the monitored domain.",
            severity: "HIGH",
            retryRecommended: true,
            confidence: "HIGH"
        };
    }

    if (errorCodes.includes("ENOTFOUND")) {
        let hostname = null;
        try {
            hostname = new URL(monitor.url).hostname;
        } catch {
            hostname = null;
        }

        if (hostname) {
            const rdap = await rdapLookupFn(hostname);
            if (rdap?.available && rdap.isExpired) {
                return {
                    category: "DOMAIN",
                    code: "DOMAIN_EXPIRED",
                    message: rdap.expirationDate
                        ? `Domain registration expired on ${new Date(rdap.expirationDate).toISOString().slice(0, 10)}.`
                        : "Domain registration has expired according to RDAP records.",
                    severity: "CRITICAL",
                    retryRecommended: false,
                    confidence: "HIGH"
                };
            }

            if (
                rdap?.available &&
                Array.isArray(rdap.statuses) &&
                rdap.statuses.some((s) => s.includes("hold") || s.includes("pending delete"))
            ) {
                return {
                    category: "DOMAIN",
                    code: "DOMAIN_SUSPENDED",
                    message: "Domain is currently suspended or on registrar hold.",
                    severity: "CRITICAL",
                    retryRecommended: false,
                    confidence: "HIGH"
                };
            }
        }

        return {
            category: "DNS",
            code: "DNS_NOT_FOUND",
            message: "DNS record could not be resolved (NXDOMAIN / ENOTFOUND).",
            severity: "HIGH",
            retryRecommended: true,
            confidence: "HIGH"
        };
    }

    return {
        category: "DNS",
        code: "DNS_MISCONFIGURED",
        message: "DNS resolution failed for the monitored hostname.",
        severity: "HIGH",
        retryRecommended: true,
        confidence: "MEDIUM"
    };
};

const classifyHttpFailure = (probeResult) => {
    const status = probeResult.status;
    const headers = probeResult.headers || {};
    const snippet = String(probeResult.bodySnippet || "").slice(0, MAX_INSPECT_CHARS);
    const hostingHeader = hasHostingHeaderHint(headers);

    const paymentHits = countMatches(snippet, PAYMENT_PATTERNS);
    const suspensionHits = countMatches(snippet, SUSPENSION_PATTERNS);
    const parkingHits = countMatches(snippet, PARKING_PATTERNS);
    const domainExpiredHits = countMatches(snippet, DOMAIN_EXPIRED_BODY_PATTERNS);

    if (status === 402) {
        return {
            category: "HOSTING",
            code: "PAYMENT_REQUIRED",
            message: "The endpoint returned HTTP 402 Payment Required.",
            severity: "HIGH",
            retryRecommended: false,
            confidence: paymentHits > 0 ? "HIGH" : "MEDIUM"
        };
    }

    // Require multiple corroborating signals before classifying body text as hosting/domain issue
    if ([403, 503, 509, 410].includes(status) || (status >= 400 && hostingHeader)) {
        if (suspensionHits >= 2 || (suspensionHits >= 1 && hostingHeader)) {
            return {
                category: "HOSTING",
                code: "HOSTING_SUSPENDED",
                message: "The hosting account appears to be suspended.",
                severity: "CRITICAL",
                retryRecommended: false,
                confidence: suspensionHits >= 2 ? "HIGH" : "MEDIUM"
            };
        }

        if (paymentHits >= 2 || (paymentHits >= 1 && hostingHeader)) {
            return {
                category: "HOSTING",
                code: "PAYMENT_REQUIRED",
                message: "The hosting service appears to require payment.",
                severity: "HIGH",
                retryRecommended: false,
                confidence: paymentHits >= 2 ? "HIGH" : "MEDIUM"
            };
        }

        if (parkingHits >= 2 || (parkingHits >= 1 && hostingHeader)) {
            return {
                category: "DOMAIN",
                code: "DOMAIN_PARKED",
                message: "The domain appears to be parked.",
                severity: "HIGH",
                retryRecommended: false,
                confidence: "MEDIUM"
            };
        }

        if (domainExpiredHits >= 2) {
            return {
                category: "DOMAIN",
                code: "DOMAIN_EXPIRED",
                message: "The response indicates the domain may have expired (unverified by RDAP).",
                severity: "HIGH",
                retryRecommended: false,
                confidence: "MEDIUM"
            };
        }
    }

    if (status === 401) {
        return {
            category: "HTTP",
            code: "UNAUTHORIZED",
            message: "Endpoint requires authentication (HTTP 401 Unauthorized).",
            severity: "MEDIUM",
            retryRecommended: false,
            confidence: "HIGH"
        };
    }

    if (status === 403) {
        return {
            category: "HTTP",
            code: "FORBIDDEN",
            message: "Access to the endpoint was forbidden (HTTP 403 Forbidden).",
            severity: "MEDIUM",
            retryRecommended: false,
            confidence: "HIGH"
        };
    }

    if (status === 404) {
        return {
            category: "HTTP",
            code: "NOT_FOUND",
            message: "The monitored endpoint was not found (HTTP 404).",
            severity: "MEDIUM",
            retryRecommended: true,
            confidence: "HIGH"
        };
    }

    if (status === 429) {
        return {
            category: "HTTP",
            code: "RATE_LIMITED",
            message: headers.retryAfter
                ? `Endpoint is rate limiting requests (HTTP 429, Retry-After: ${headers.retryAfter}).`
                : "Endpoint is rate limiting monitoring requests (HTTP 429).",
            severity: "LOW",
            retryRecommended: true,
            confidence: "HIGH"
        };
    }

    if (status === 502) {
        return {
            category: "HTTP",
            code: "BAD_GATEWAY",
            message: "Reverse proxy or gateway received an invalid response from upstream (HTTP 502).",
            severity: "HIGH",
            retryRecommended: true,
            confidence: "HIGH"
        };
    }

    if (status === 503) {
        return {
            category: "HTTP",
            code: "SERVICE_UNAVAILABLE",
            message: "The service is temporarily unavailable (HTTP 503).",
            severity: "HIGH",
            retryRecommended: true,
            confidence: "HIGH"
        };
    }

    if (status === 504) {
        return {
            category: "HTTP",
            code: "GATEWAY_TIMEOUT",
            message: "Gateway or proxy timed out waiting for upstream response (HTTP 504).",
            severity: "HIGH",
            retryRecommended: true,
            confidence: "HIGH"
        };
    }

    if (status >= 500 && status <= 599) {
        return {
            category: "HTTP",
            code: "SERVER_ERROR",
            message: `The server returned an internal error (HTTP ${status}).`,
            severity: "HIGH",
            retryRecommended: true,
            confidence: "HIGH"
        };
    }

    return {
        category: "HTTP",
        code: "UNEXPECTED_STATUS",
        message: `Endpoint returned unexpected HTTP status ${status}.`,
        severity: "MEDIUM",
        retryRecommended: true,
        confidence: "HIGH"
    };
};

/**
 * Classifies an unsuccessful probe result into a structured failure category, code,
 * severity, confidence, and retry recommendation using deterministic rules.
 * Never throws; returns APPLICATION_ERROR fallback if classification fails.
 */
const classifyFailure = async ({
    probeResult,
    monitor,
    rdapLookup = rdapService.lookupDomainExpiration
} = {}) => {
    try {
        if (!probeResult || !monitor) {
            return {
                category: "APPLICATION",
                code: "APPLICATION_ERROR",
                message: "Missing probe result or monitor metadata.",
                severity: "LOW",
                retryRecommended: true,
                confidence: "LOW"
            };
        }

        const expectedCodes = Array.isArray(monitor.expectedStatusCodes)
            ? monitor.expectedStatusCodes
            : [200];

        if (
            probeResult.status !== null &&
            probeResult.status !== undefined &&
            expectedCodes.includes(probeResult.status)
        ) {
            return null;
        }

        if (probeResult.status !== null && probeResult.status !== undefined) {
            return classifyHttpFailure(probeResult);
        }

        const errorCodes = (probeResult.errorCodes || []).map((c) => String(c).toUpperCase());

        switch (probeResult.outcome) {
            case "tls_error":
                return classifyTlsFailure(errorCodes, probeResult.error);

            case "dns_error":
                return await classifyDnsFailure(monitor, probeResult, rdapLookup);

            case "timeout":
                return {
                    category: "NETWORK",
                    code: "TIMEOUT",
                    message: "The monitoring request timed out before receiving a response.",
                    severity: "MEDIUM",
                    retryRecommended: true,
                    confidence: "HIGH"
                };

            case "refused":
                return {
                    category: "NETWORK",
                    code: "CONNECTION_REFUSED",
                    message: "Connection was refused by the target host.",
                    severity: "HIGH",
                    retryRecommended: true,
                    confidence: "HIGH"
                };

            case "blocked_redirect":
                return {
                    category: "HOSTING",
                    code: "HOST_UNREACHABLE",
                    message: "Redirect target was blocked by SSRF security policy.",
                    severity: "HIGH",
                    retryRecommended: false,
                    confidence: "HIGH"
                };

            case "redirect_limit_exceeded":
            case "invalid_redirect":
                return {
                    category: "APPLICATION",
                    code: "INVALID_RESPONSE",
                    message: probeResult.error || "Invalid HTTP redirect chain.",
                    severity: "MEDIUM",
                    retryRecommended: true,
                    confidence: "HIGH"
                };

            default: {
                if (errorCodes.includes("ECONNRESET")) {
                    return {
                        category: "NETWORK",
                        code: "CONNECTION_RESET",
                        message: "Connection was reset by the remote host.",
                        severity: "HIGH",
                        retryRecommended: true,
                        confidence: "HIGH"
                    };
                }

                if (errorCodes.includes("ENETUNREACH") || errorCodes.includes("EHOSTUNREACH")) {
                    return {
                        category: "NETWORK",
                        code: "NETWORK_UNREACHABLE",
                        message: "Target network or host is unreachable.",
                        severity: "HIGH",
                        retryRecommended: true,
                        confidence: "HIGH"
                    };
                }

                return {
                    category: "NETWORK",
                    code: "HOST_UNREACHABLE",
                    message: probeResult.error || "Target host could not be reached.",
                    severity: "HIGH",
                    retryRecommended: true,
                    confidence: "MEDIUM"
                };
            }
        }
    } catch {
        return {
            category: "APPLICATION",
            code: "APPLICATION_ERROR",
            message: "Failure classification encountered an internal error.",
            severity: "LOW",
            retryRecommended: true,
            confidence: "LOW"
        };
    }
};

module.exports = {
    classifyFailure,
    classifyTlsFailure,
    classifyHttpFailure
};

