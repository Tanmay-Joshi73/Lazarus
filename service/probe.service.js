
const probeUrl = async (url) => {
    const startTime = performance.now();

    try {
        const response = await fetch(url, {
            method: "GET",
            signal: AbortSignal.timeout(10000),
            headers: {
                "User-Agent": "Lazarus-Monitor/1.0"
            }
        });

        // Measure time until response headers arrive.
        const responseTime = Math.round(performance.now() - startTime);

        if (response.body) {
            try {
                await response.body.cancel();
            } catch {
                return;
            }
        }

        const success = response.status >= 200 &&
                        response.status < 300;

        return {
            success,
            status: response.status,
            statusText: response.statusText,
            responseTime,
            outcome: success ? "success" : "wrong_status",
            error: null
        };

    } catch (error) {
        const responseTime = Math.round(performance.now() - startTime);

        let outcome = "connection_error";

        // Search the error and its nested causes.
        let currentError = error;
        const errorCodes = [];

        while (currentError) {
            if (currentError.code) {
                errorCodes.push(currentError.code);
            }

            currentError = currentError.cause;
        }

        if (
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

        } else if (
            errorCodes.includes("ECONNRESET") ||
            errorCodes.includes("EHOSTUNREACH") ||
            errorCodes.includes("ENETUNREACH")
        ) {
            outcome = "connection_error";
        }

        return {
            success: false,
            status: null,
            statusText: null,
            responseTime,
            outcome,
            error: error.message
        };
    }
};

module.exports = { probeUrl };
