const { AppError } = require("../utils/errors");

const RENDER_API_BASE = "https://api.render.com/v1";

/**
 * Verifies a Render API key by querying Render's /v1/owners endpoint.
 * Never logs the API key.
 */
const verifyRenderApiKey = async (
    apiKey,
    { fetchFn = fetch, timeoutMs = 5000 } = {}
) => {
    try {
        const response = await fetchFn(`${RENDER_API_BASE}/owners?limit=1`, {
            method: "GET",
            signal: AbortSignal.timeout(timeoutMs),
            headers: {
                Authorization: `Bearer ${apiKey}`,
                Accept: "application/json",
                "User-Agent": "Lazarus-Monitor/1.0"
            }
        });

        if (response.status === 401 || response.status === 403) {
            return {
                valid: false,
                status: "INVALID",
                ownerId: null,
                message: "Render rejected the API key as invalid or unauthorized"
            };
        }

        if (!response.ok) {
            throw new AppError(
                `Render API returned unexpected status ${response.status}`,
                502,
                "RENDER_API_ERROR"
            );
        }

        const data = await response.json().catch(() => []);
        const first = Array.isArray(data) ? data[0] : data;
        const ownerId = first?.owner?.id || first?.id || null;

        return {
            valid: true,
            status: "VALID",
            ownerId,
            message: "Render API key verified"
        };
    } catch (error) {
        if (error instanceof AppError) {
            throw error;
        }
        if (error?.name === "TimeoutError" || error?.name === "AbortError") {
            throw new AppError(
                "Timed out while verifying API key with Render",
                504,
                "RENDER_TIMEOUT"
            );
        }
        throw new AppError(
            "Unable to reach Render API to verify key",
            502,
            "RENDER_UNREACHABLE"
        );
    }
};

module.exports = {
    verifyRenderApiKey
};

