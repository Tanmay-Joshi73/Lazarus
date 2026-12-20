const { ProbeCheck } = require("../models/probeCheck.model");
const { Incident } = require("../models/incident.model");
const { IncidentDiagnostic } = require("../models/incidentDiagnostic.model");
const { analyzeResponseTimes } = require("./responseTimeIntelligence.service");

const RECOMMENDATIONS_BY_CODE = {
    DNS_NOT_FOUND: [
        "Verify DNS A/AAAA/CNAME records at your DNS provider",
        "Confirm authoritative nameservers are configured correctly",
        "Check if the domain recently expired or was transferred"
    ],
    DNS_SERVFAIL: [
        "Verify authoritative nameservers and DNSSEC configuration",
        "Test resolution against multiple public resolvers (e.g., 1.1.1.1, 8.8.8.8)"
    ],
    DNS_TIMEOUT: [
        "Check authoritative DNS server responsiveness",
        "Verify DNS provider status for transient resolver issues"
    ],
    DNS_MISCONFIGURED: [
        "Verify DNS zone records and delegation",
        "Confirm hostname spelling and target CNAME/A records"
    ],
    DOMAIN_EXPIRED: [
        "Check domain registrar account and renewal status immediately",
        "Renew the domain registration and verify nameserver restoration"
    ],
    DOMAIN_SUSPENDED: [
        "Contact your domain registrar to resolve any registrar hold or policy issue",
        "Verify registrant contact verification status"
    ],
    DOMAIN_PARKED: [
        "Verify DNS records point to your hosting server instead of a parking page",
        "Check domain registrar and hosting renewal status"
    ],
    PAYMENT_REQUIRED: [
        "Verify billing and payment status with your hosting provider",
        "Check provider notifications for overdue invoices or suspended plans"
    ],
    HOSTING_SUSPENDED: [
        "Check your hosting account dashboard and provider notifications",
        "Contact hosting support to clarify the reason for suspension"
    ],
    ACCOUNT_SUSPENDED: [
        "Check your service account status and billing notifications"
    ],
    SSL_EXPIRED: [
        "Renew and reinstall the SSL/TLS certificate on your server or CDN",
        "Verify automated certificate renewal (e.g., Certbot / ACME) is working"
    ],
    SSL_HOSTNAME_MISMATCH: [
        "Ensure the SSL/TLS certificate SAN/CN includes the monitored hostname",
        "Verify reverse proxy or CDN virtual host SNI configuration"
    ],
    SSL_UNTRUSTED: [
        "Install a certificate issued by a trusted Certificate Authority",
        "Ensure the full intermediate certificate chain is served"
    ],
    SSL_INVALID: [
        "Inspect TLS handshake configuration and certificate chain",
        "Verify supported TLS protocol versions and cipher suites"
    ],
    TIMEOUT: [
        "Check whether the origin server is running and responsive",
        "Inspect firewall rules and network connectivity",
        "Review server CPU, memory, and connection pool utilization"
    ],
    PERSISTENT_CONNECTION_TIMEOUT: [
        "Check whether the origin server is running",
        "Inspect firewall and network connectivity",
        "Review server resource utilization"
    ],
    CONNECTION_REFUSED: [
        "Verify the web server or application process is running and listening on the expected port",
        "Check firewall, security group, or reverse proxy rules"
    ],
    CONNECTION_RESET: [
        "Inspect server or load balancer logs for abrupt connection terminations",
        "Check keep-alive, TLS, and upstream timeout settings"
    ],
    NETWORK_UNREACHABLE: [
        "Verify network routing and hosting provider connectivity",
        "Confirm the target IP address is reachable from external networks"
    ],
    HOST_UNREACHABLE: [
        "Verify target host availability and DNS/routing configuration",
        "Check if redirects point to an unreachable or restricted address"
    ],
    UNAUTHORIZED: [
        "Verify whether the monitored endpoint intentionally requires authentication",
        "Configure a public health-check endpoint for uptime monitoring"
    ],
    FORBIDDEN: [
        "Check WAF, IP allowlist, or server access rules blocking monitoring User-Agent",
        "Verify file/route permissions on the origin server"
    ],
    NOT_FOUND: [
        "Verify the monitored URL path is correct",
        "Check recent deployments or routing changes"
    ],
    RATE_LIMITED: [
        "Increase the monitor check interval to reduce request frequency",
        "Allowlist monitoring traffic or adjust rate-limit thresholds for health checks"
    ],
    SERVER_ERROR: [
        "Inspect application server logs for unhandled exceptions or crashes",
        "Check database connectivity and recent code deployments"
    ],
    BAD_GATEWAY: [
        "Inspect reverse proxy (Nginx/Cloudflare/ALB) and upstream application health",
        "Verify upstream application process is running and accepting connections"
    ],
    SERVICE_UNAVAILABLE: [
        "Check if the origin server is overloaded or in maintenance mode",
        "Inspect autoscaling, worker processes, and upstream dependencies"
    ],
    GATEWAY_TIMEOUT: [
        "Inspect reverse proxy and upstream service response times",
        "Investigate slow database queries or upstream API calls"
    ],
    PERFORMANCE_DEGRADATION: [
        "Investigate server CPU, memory, and I/O utilization",
        "Review slow database queries and external API dependencies",
        "Check recent deployments for performance regressions"
    ],
    INTERMITTENT_CONNECTIVITY: [
        "Inspect server stability, process restarts, and load balancer health",
        "Check for intermittent network packet loss or upstream saturation"
    ],
    INSUFFICIENT_EVIDENCE: [
        "Wait for additional monitoring checks to gather diagnostic evidence",
        "Verify the monitor configuration and target URL"
    ]
};

const CONFIDENCE_MAP = {
    HIGH: 0.85,
    MEDIUM: 0.6,
    LOW: 0.35
};

/**
 * Detects higher-level failure patterns (persistent, intermittent, progressive
 * degradation, recurring across incidents) from bounded monitor history.
 */
const detectPatterns = ({ chronologicalChecks, pastIncidents, performance }) => {
    const patterns = [];

    // 1. Persistent failure: >= 3 consecutive DOWN checks with same code
    let consecutiveDown = 0;
    let lastCode = null;
    for (let i = chronologicalChecks.length - 1; i >= 0; i--) {
        const chk = chronologicalChecks[i];
        if (chk.status === "DOWN") {
            if (!lastCode || chk.failureCode === lastCode) {
                consecutiveDown++;
                lastCode = lastCode || chk.failureCode;
            } else {
                break;
            }
        } else {
            break;
        }
    }
    if (consecutiveDown >= 3) {
        patterns.push("PERSISTENT_FAILURE");
    }

    // 2. Intermittent failure: >= 2 UP/DOWN transitions in last 8 checks
    const recent8 = chronologicalChecks.slice(-8);
    let transitions = 0;
    for (let i = 1; i < recent8.length; i++) {
        if (recent8[i].status !== recent8[i - 1].status) {
            transitions++;
        }
    }
    if (transitions >= 3) {
        patterns.push("INTERMITTENT_FAILURE");
    }

    // 3. Progressive degradation before outage or currently elevated
    if (performance.isProgressivelyDegrading || performance.degraded) {
        patterns.push("PROGRESSIVE_DEGRADATION");
    }

    // 4. Recurring failure across previous incidents
    const latestDown = [...chronologicalChecks].reverse().find((c) => c.status === "DOWN");
    const targetCategory = latestDown?.failureCategory || null;
    const similarPast = targetCategory
        ? pastIncidents.filter((inc) => inc.failureCategory === targetCategory)
        : [];
    if (similarPast.length >= 1) {
        patterns.push("RECURRING_FAILURE");
    }

    return {
        patterns,
        consecutiveDown,
        transitions,
        similarPastIncidentsCount: similarPast.length
    };
};

const buildDiagnosticReport = ({
    monitor,
    chronologicalChecks = [],
    pastIncidents = [],
    currentIncident = null
}) => {
    const performance = analyzeResponseTimes(chronologicalChecks);
    const { patterns, consecutiveDown, transitions, similarPastIncidentsCount } = detectPatterns({
        chronologicalChecks,
        pastIncidents,
        performance
    });

    const latestCheck = chronologicalChecks[chronologicalChecks.length - 1] || null;
    const latestDown = [...chronologicalChecks].reverse().find((c) => c.status === "DOWN") || null;

    // Case 1: Monitor is currently UP or no DOWN checks, check for Performance Degradation
    if ((!latestCheck || latestCheck.status === "UP") && performance.degraded) {
        const observedFacts = [
            performance.reason,
            performance.p95 !== null ? `P95 response time: ${performance.p95}ms` : null,
            latestCheck?.httpStatusCode ? `Latest HTTP status: ${latestCheck.httpStatusCode}` : null
        ].filter(Boolean);

        return {
            category: "PERFORMANCE",
            code: "PERFORMANCE_DEGRADATION",
            severity: performance.recentAverage >= 2000 ? "HIGH" : "MEDIUM",
            confidence: performance.sampleCount >= 8 ? 0.85 : 0.65,
            title: "Response-time performance degradation detected",
            description: `The endpoint is responding slowly. ${performance.reason} Investigate application processing, database queries, and server resource utilization.`,
            observedFacts,
            likelyDiagnosis:
                "Application processing slowdown, database bottleneck, network latency, or server overload.",
            unknowns: [
                "Internal server CPU, memory, and database query timings are not visible from external HTTP probes."
            ],
            evidence: observedFacts,
            patterns,
            recommendations: RECOMMENDATIONS_BY_CODE.PERFORMANCE_DEGRADATION,
            similarPastIncidentsCount
        };
    }

    // Case 2: No failure check available -> INSUFFICIENT_EVIDENCE
    if (!latestDown || (!latestDown.failureCode && !latestDown.errorType && !latestDown.httpStatusCode)) {
        return {
            category: "UNKNOWN",
            code: "INSUFFICIENT_EVIDENCE",
            severity: "LOW",
            confidence: 0.25,
            title: "Insufficient diagnostic evidence",
            description:
                "Not enough failure or latency evidence has been recorded to establish a specific root cause.",
            observedFacts: latestCheck
                ? [`Latest check status: ${latestCheck.status} at ${new Date(latestCheck.checkedAt).toISOString()}`]
                : ["No probe checks recorded yet"],
            likelyDiagnosis: "Cause cannot be established from currently available probe data.",
            unknowns: ["Additional probe checks or response metadata are needed."],
            evidence: [],
            patterns,
            recommendations: RECOMMENDATIONS_BY_CODE.INSUFFICIENT_EVIDENCE,
            similarPastIncidentsCount
        };
    }

    const code = latestDown.failureCode || "APPLICATION_ERROR";
    const category = latestDown.failureCategory || "APPLICATION";
    const baseConfidence = CONFIDENCE_MAP[latestDown.confidence] || 0.6;
    const confidenceBoost = consecutiveDown >= 5 ? 0.1 : consecutiveDown >= 3 ? 0.05 : 0;
    const confidence = Math.min(0.98, Number((baseConfidence + confidenceBoost).toFixed(2)));

    const observedFacts = [];
    if (consecutiveDown > 1) {
        observedFacts.push(`${consecutiveDown} consecutive ${code.toLowerCase().replace(/_/g, " ")} failures detected`);
    } else {
        observedFacts.push(`Failure detected: ${code} (${category})`);
    }

    if (latestDown.httpStatusCode !== null && latestDown.httpStatusCode !== undefined) {
        observedFacts.push(`HTTP status code received: ${latestDown.httpStatusCode}`);
    } else {
        observedFacts.push("No HTTP response received from target");
    }

    if (latestDown.errorMessage) {
        observedFacts.push(`Diagnostic detail: ${latestDown.errorMessage}`);
    }

    if (currentIncident?.startedAt) {
        const elapsedMin = Math.max(
            0,
            Math.round((Date.now() - new Date(currentIncident.startedAt).getTime()) / 60000)
        );
        if (elapsedMin > 0) {
            observedFacts.push(`Failure persisted for ${elapsedMin} minute(s)`);
        }
    }

    if (patterns.includes("PROGRESSIVE_DEGRADATION") && performance.reason) {
        observedFacts.push(`Preceding latency trend: ${performance.reason}`);
    }

    if (similarPastIncidentsCount > 0) {
        observedFacts.push(
            `${similarPastIncidentsCount} previous incident(s) for this monitor had a ${category} failure`
        );
    }

    const unknowns = [];
    if (category === "DNS") {
        unknowns.push("Domain registrar status may be unverified if RDAP lookup was unavailable.");
    }
    if (["HTTP", "NETWORK", "HOSTING"].includes(category)) {
        unknowns.push("Origin server internal logs and process state are not directly observable externally.");
    }

    // Intermittent pattern override if flapping
    if (patterns.includes("INTERMITTENT_FAILURE") && consecutiveDown < 3) {
        return {
            category: "NETWORK",
            code: "INTERMITTENT_CONNECTIVITY",
            severity: "HIGH",
            confidence: 0.75,
            title: "Intermittent connectivity or availability",
            description: `The endpoint alternated between UP and DOWN (${transitions} transitions in recent checks), indicating unstable connectivity or an overloaded origin.`,
            observedFacts,
            likelyDiagnosis: "Intermittent network instability, flapping application process, or overloaded upstream.",
            unknowns,
            evidence: observedFacts,
            patterns,
            recommendations: RECOMMENDATIONS_BY_CODE.INTERMITTENT_CONNECTIVITY,
            similarPastIncidentsCount
        };
    }

    // Persistent timeout specialization
    let diagnosticCode = code;
    let title = latestDown.failureMessage || `${category} failure (${code})`;
    let severity = latestDown.severity || "HIGH";

    if (code === "TIMEOUT" && consecutiveDown >= 3) {
        diagnosticCode = "PERSISTENT_CONNECTION_TIMEOUT";
        title = "Persistent connection timeout";
        severity = consecutiveDown >= 5 ? "CRITICAL" : "HIGH";
    }

    const recommendations =
        RECOMMENDATIONS_BY_CODE[diagnosticCode] ||
        RECOMMENDATIONS_BY_CODE[code] ||
        RECOMMENDATIONS_BY_CODE.INSUFFICIENT_EVIDENCE;

    const descriptionParts = [
        `Your monitor${monitor?.name ? ` (${monitor.name})` : ""} is DOWN.`,
        ...observedFacts.slice(0, 2).map((f) => `${f}.`),
        `Recommended next step: ${recommendations[0]}.`
    ];

    return {
        category,
        code: diagnosticCode,
        severity,
        confidence,
        title,
        description: descriptionParts.join(" "),
        observedFacts,
        likelyDiagnosis: latestDown.failureMessage || `${category} issue (${code})`,
        unknowns,
        evidence: observedFacts,
        patterns,
        recommendations,
        similarPastIncidentsCount
    };
};

/**
 * Generates and upserts a rule-based IncidentDiagnostic report for an incident.
 * Wrapped in try/catch so diagnostic failures never invalidate saved probes or incidents.
 */
const analyzeAndSaveIncidentDiagnostic = async ({ monitor, incident }) => {
    if (!monitor || !incident) return null;

    try {
        const [recentChecksDesc, pastIncidents] = await Promise.all([
            ProbeCheck.find({ monitorId: monitor._id })
                .sort({ checkedAt: -1 })
                .limit(30)
                .lean(),
            Incident.find({
                monitorId: monitor._id,
                _id: { $ne: incident._id }
            })
                .sort({ startedAt: -1 })
                .limit(10)
                .lean()
        ]);

        const chronologicalChecks = recentChecksDesc.reverse();
        const report = buildDiagnosticReport({
            monitor,
            chronologicalChecks,
            pastIncidents,
            currentIncident: incident
        });

        const now = new Date();
        const saved = await IncidentDiagnostic.findOneAndUpdate(
            { incidentId: incident._id },
            {
                $set: {
                    monitorId: monitor._id,
                    ...report,
                    incidentStartedAt: incident.startedAt,
                    lastAnalyzedAt: now
                },
                $setOnInsert: {
                    detectedAt: now
                }
            },
            { upsert: true, returnDocument: "after" }
        );

        return saved;
    } catch (error) {
        console.error("Diagnostic engine error (non-fatal):", error.message);
        return null;
    }
};

const getLiveMonitorDiagnostics = async ({ monitor }) => {
    const [recentChecksDesc, pastIncidents, latestIncident] = await Promise.all([
        ProbeCheck.find({ monitorId: monitor._id })
            .sort({ checkedAt: -1 })
            .limit(30)
            .lean(),
        Incident.find({ monitorId: monitor._id })
            .sort({ startedAt: -1 })
            .limit(10)
            .lean(),
        Incident.findOne({ monitorId: monitor._id })
            .sort({ startedAt: -1 })
            .lean()
    ]);

    const chronologicalChecks = recentChecksDesc.reverse();
    const performanceAnalysis = analyzeResponseTimes(chronologicalChecks);

    let savedReport = null;
    if (latestIncident) {
        savedReport = await IncidentDiagnostic.findOne({ incidentId: latestIncident._id }).lean();
    }

    const report =
        savedReport ||
        buildDiagnosticReport({
            monitor,
            chronologicalChecks,
            pastIncidents,
            currentIncident: latestIncident
        });

    return {
        report,
        performanceAnalysis,
        pastIncidentsCount: pastIncidents.length
    };
};

module.exports = {
    buildDiagnosticReport,
    analyzeAndSaveIncidentDiagnostic,
    getLiveMonitorDiagnostics,
    RECOMMENDATIONS_BY_CODE
};

