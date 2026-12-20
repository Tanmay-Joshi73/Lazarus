
const {
    validateRequestUrl,
    RequestValidationError
} = require("../utls/request.validator");

const MAX_REDIRECTS = 3;
const PROBE_TIMEOUT = 10000;
const MAX_SNIPPET_BYTES = 8192;

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

const cancelResponseBody = async (response) => {
    if (response.body) {
        try {
            await response.body.cancel();
        } catch {
            // Ignore body cancellation errors.
        }
    }
};

const readBoundedSnippet = async (response, maxBytes = MAX_SNIPPET_BYTES) => {
    if (!response.body) {
        return "";
    }

    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;

    try {
        while (totalBytes < maxBytes) {
            const { done, value } = await reader.read();
            if (done) break;

            const remaining = maxBytes - totalBytes;
            if (value.byteLength > remaining) {
                chunks.push(Buffer.from(value.subarray(0, remaining)));
                totalBytes += remaining;
                await reader.cancel().catch(() => {});
                break;
            }

            chunks.push(Buffer.from(value));
            totalBytes += value.byteLength;
        }

        if (totalBytes >= maxBytes) {
            await reader.cancel().catch(() => {});
        }

        return Buffer.concat(chunks, totalBytes).toString("utf8");
    } catch {
        return "";
    } finally {
        try {
            reader.releaseLock();
        } catch {
            // Ignore release errors.
        }
    }
};

const extractSafeHeaders = (response) => ({
    retryAfter: response.headers.get("retry-after") || null,
    server: response.headers.get("server") || null,
    contentType: response.headers.get("content-type") || null
});

const probeUrl = async (url) => {
    const startTime = performance.now();

    let currentUrl;
    let redirects = 0;

    try {
        currentUrl = validateRequestUrl(url);

        // One timeout budget for the entire redirect chain.
        const signal = AbortSignal.timeout(PROBE_TIMEOUT);

        while (true) {
            const response = await fetch(currentUrl, {
                method: "GET",
                redirect: "manual",
                signal,
                headers: {
                    "User-Agent": "Lazarus-Monitor/1.0"
                }
            });

            // Check whether this is a redirect.
            if (REDIRECT_STATUSES.includes(response.status)) {
                const location = response.headers.get("location");

                // A redirect without Location is treated as
                // the final HTTP response.
                if (!location) {
                    await cancelResponseBody(response);
                    break;
                }

                // Enforce the redirect limit.
                if (redirects >= MAX_REDIRECTS) {
                    await cancelResponseBody(response);

                    return {
                        success: false,
                        status: response.status,
                        statusText: response.statusText,
                        responseTime: Math.round(
                            performance.now() - startTime
                        ),
                        outcome: "redirect_limit_exceeded",
                        redirects,
                        error: "Maximum redirect limit exceeded"
                    };
                }

                // Resolve relative redirect URLs and validate them.
                const nextUrl = new URL(location, currentUrl);
                const validatedUrl = validateRequestUrl(nextUrl.href);

                await cancelResponseBody(response);

                currentUrl = validatedUrl;
                redirects++;

                continue;
            }

            // Final non-redirect response.
            const success = response.status >= 200 &&
                            response.status < 300;
            const headers = extractSafeHeaders(response);
            const contentType = (headers.contentType || "").toLowerCase();
            const isTextContent =
                contentType.includes("text/") ||
                contentType.includes("application/json") ||
                contentType.includes("application/xml");

            let bodySnippet = "";
            if (!success && isTextContent) {
                bodySnippet = await readBoundedSnippet(response, MAX_SNIPPET_BYTES);
            } else {
                await cancelResponseBody(response);
            }

            return {
                success,
                status: response.status,
                statusText: response.statusText,
                responseTime: Math.round(
                    performance.now() - startTime
                ),
                outcome: success ? "success" : "wrong_status",
                redirects,
                headers,
                bodySnippet,
                errorCodes: [],
                error: null
            };
        }

        // Redirect without a Location header.
        return {
            success: false,
            status: null,
            statusText: null,
            responseTime: Math.round(performance.now() - startTime),
            outcome: "invalid_redirect",
            redirects,
            error: "Redirect response did not contain a Location header"
        };

    } catch (error) {
        const responseTime = Math.round(
            performance.now() - startTime
        );

        let outcome = "connection_error";

        let currentError = error;
        const errorCodes = [];

        while (currentError) {
            if (currentError.code) {
                errorCodes.push(currentError.code);
            }

            currentError = currentError.cause;
        }

        if (error instanceof RequestValidationError) {
            outcome = "blocked_redirect";

        } else if (
            error.name === "TimeoutError" ||
            error.name === "AbortError" ||
            errorCodes.includes("UND_ERR_CONNECT_TIMEOUT")
        ) {
            outcome = "timeout";

        } else if (
            errorCodes.includes("ENOTFOUND") ||
            errorCodes.includes("EAI_AGAIN")
        ) {
            outcome = "dns_error";

        } else if (
            errorCodes.includes("ECONNREFUSED")
        ) {
            outcome = "refused";

        } else if (
            errorCodes.some(code =>
                code.startsWith("ERR_TLS") ||
                code.startsWith("CERT_") ||
                code.startsWith("ERR_SSL")
            )
        ) {
            outcome = "tls_error";
        }

        return {
            success: false,
            status: null,
            statusText: null,
            responseTime,
            outcome,
            redirects,
            headers: {},
            bodySnippet: "",
            errorCodes,
            error: error.message
        };
    }
};

module.exports = { probeUrl };
