const monitorUrl = async (url) => {
    const startTime = performance.now();

    try {
        const response = await fetch(url, {
            method: "GET",
            signal: AbortSignal.timeout(10000),
            headers: {
                "User-Agent": "Lazarus-Monitor/1.0"
            }
        });

        const endTime = performance.now();
        return {
            success: response.ok,
            status: response.status,
            statusText: response.statusText,
            responseTime: Math.round(endTime - startTime),
            outcome: response.ok ? "success" : "wrong_status"
        };

    } catch (error) {

        let outcome = "connection_error";

        if (error.name === "TimeoutError") {
            outcome = "timeout";
        } else if (error.cause?.code === "ENOTFOUND") {
            outcome = "dns_error";
        } else if (error.cause?.code === "ECONNREFUSED") {
            outcome = "refused";
        }

        return {
            success: false,
            status: null,
            statusText: error.message,
            responseTime: Math.round(performance.now() - startTime),
            outcome
        };
    }
};

module.exports = { monitorUrl };
