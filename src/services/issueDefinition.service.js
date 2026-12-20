const { IssueDefinition } = require("../models/issueDefinition.model");

const DEFAULT_ISSUE_DEFINITIONS = [
    // DNS
    { code: "DNS_NOT_FOUND", category: "DNS", name: "DNS Not Found", description: "DNS record could not be resolved (NXDOMAIN/ENOTFOUND).", defaultSeverity: "HIGH", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "DNS_SERVFAIL", category: "DNS", name: "DNS Server Failure", description: "DNS server returned SERVFAIL.", defaultSeverity: "HIGH", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "DNS_MISCONFIGURED", category: "DNS", name: "DNS Misconfigured", description: "DNS configuration is invalid or unreachable.", defaultSeverity: "HIGH", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "DNS_TIMEOUT", category: "DNS", name: "DNS Timeout", description: "DNS lookup timed out.", defaultSeverity: "MEDIUM", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },

    // DOMAIN
    { code: "DOMAIN_EXPIRED", category: "DOMAIN", name: "Domain Expired", description: "Domain registration has expired.", defaultSeverity: "CRITICAL", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 2 },
    { code: "DOMAIN_PARKED", category: "DOMAIN", name: "Domain Parked", description: "Domain points to a parking page.", defaultSeverity: "HIGH", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 2 },
    { code: "DOMAIN_SUSPENDED", category: "DOMAIN", name: "Domain Suspended", description: "Domain is on registrar hold or suspended.", defaultSeverity: "CRITICAL", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 2 },

    // HOSTING
    { code: "PAYMENT_REQUIRED", category: "HOSTING", name: "Payment Required", description: "Hosting or service requires billing payment.", defaultSeverity: "HIGH", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 2 },
    { code: "HOSTING_SUSPENDED", category: "HOSTING", name: "Hosting Suspended", description: "Hosting account has been suspended.", defaultSeverity: "CRITICAL", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 2 },
    { code: "ACCOUNT_SUSPENDED", category: "HOSTING", name: "Account Suspended", description: "Service account is suspended.", defaultSeverity: "CRITICAL", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 2 },
    { code: "HOST_UNREACHABLE", category: "HOSTING", name: "Host Unreachable", description: "Target host is unreachable.", defaultSeverity: "HIGH", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },

    // SSL
    { code: "SSL_EXPIRED", category: "SSL", name: "SSL Certificate Expired", description: "TLS/SSL certificate has expired.", defaultSeverity: "CRITICAL", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 2 },
    { code: "SSL_INVALID", category: "SSL", name: "SSL Certificate Invalid", description: "TLS/SSL certificate validation failed.", defaultSeverity: "HIGH", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "SSL_HOSTNAME_MISMATCH", category: "SSL", name: "SSL Hostname Mismatch", description: "TLS/SSL certificate does not match hostname.", defaultSeverity: "HIGH", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "SSL_UNTRUSTED", category: "SSL", name: "SSL Certificate Untrusted", description: "TLS/SSL certificate is self-signed or untrusted.", defaultSeverity: "HIGH", autoStopEnabled: true, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },

    // HTTP
    { code: "UNAUTHORIZED", category: "HTTP", name: "Unauthorized", description: "Endpoint returned HTTP 401 Unauthorized.", defaultSeverity: "MEDIUM", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "FORBIDDEN", category: "HTTP", name: "Forbidden", description: "Endpoint returned HTTP 403 Forbidden.", defaultSeverity: "MEDIUM", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "NOT_FOUND", category: "HTTP", name: "Not Found", description: "Endpoint returned HTTP 404 Not Found.", defaultSeverity: "MEDIUM", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "RATE_LIMITED", category: "HTTP", name: "Rate Limited", description: "Endpoint returned HTTP 429 Too Many Requests.", defaultSeverity: "LOW", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "SERVER_ERROR", category: "HTTP", name: "Server Error", description: "Endpoint returned HTTP 5xx server error.", defaultSeverity: "HIGH", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "SERVICE_UNAVAILABLE", category: "HTTP", name: "Service Unavailable", description: "Endpoint returned HTTP 503 Service Unavailable.", defaultSeverity: "HIGH", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "UNEXPECTED_STATUS", category: "HTTP", name: "Unexpected Status", description: "Endpoint returned an unexpected HTTP status code.", defaultSeverity: "MEDIUM", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },

    // NETWORK
    { code: "TIMEOUT", category: "NETWORK", name: "Request Timeout", description: "Monitoring request timed out.", defaultSeverity: "MEDIUM", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "CONNECTION_REFUSED", category: "NETWORK", name: "Connection Refused", description: "Target host refused the connection.", defaultSeverity: "HIGH", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "CONNECTION_RESET", category: "NETWORK", name: "Connection Reset", description: "Connection was reset by peer.", defaultSeverity: "HIGH", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "NETWORK_UNREACHABLE", category: "NETWORK", name: "Network Unreachable", description: "Network or host route is unreachable.", defaultSeverity: "HIGH", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },

    // APPLICATION
    { code: "APPLICATION_ERROR", category: "APPLICATION", name: "Application Error", description: "Internal application or classification error.", defaultSeverity: "LOW", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "INVALID_RESPONSE", category: "APPLICATION", name: "Invalid Response", description: "Invalid HTTP response or redirect loop.", defaultSeverity: "MEDIUM", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 },
    { code: "UNEXPECTED_CONTENT", category: "APPLICATION", name: "Unexpected Content", description: "Response content did not match expectations.", defaultSeverity: "MEDIUM", autoStopEnabled: false, autoStopWindowMinutes: 15, minRepeatCountInWindow: 3 }
];

const issueCache = new Map();

const seedIssueDefinitions = async () => {
    const ops = DEFAULT_ISSUE_DEFINITIONS.map((item) => ({
        updateOne: {
            filter: { code: item.code },
            update: { $setOnInsert: item },
            upsert: true
        }
    }));

    await IssueDefinition.bulkWrite(ops, { ordered: false });

    const all = await IssueDefinition.find({}).lean();
    issueCache.clear();
    for (const def of all) {
        issueCache.set(def.code, def);
    }
    return all.length;
};

const getIssueDefinition = async (code) => {
    if (!code) return null;
    const normalized = String(code).toUpperCase();
    if (issueCache.has(normalized)) {
        return issueCache.get(normalized);
    }

    const doc = await IssueDefinition.findOne({ code: normalized }).lean();
    if (doc) {
        issueCache.set(normalized, doc);
        return doc;
    }

    return DEFAULT_ISSUE_DEFINITIONS.find((d) => d.code === normalized) || null;
};

const listIssueDefinitions = async () => {
    const docs = await IssueDefinition.find({}).sort({ category: 1, code: 1 }).lean();
    return docs;
};

module.exports = {
    DEFAULT_ISSUE_DEFINITIONS,
    seedIssueDefinitions,
    getIssueDefinition,
    listIssueDefinitions
};

