const { validateRequestUrl } = require("../../utls/request.validator");

/**
 * Detects whether a validated HTTP/HTTPS URL belongs to a Render-hosted service
 * using exact hostname suffix matching (onrender.com or *.onrender.com).
 * Does not make external network requests or assume Render API ownership.
 */
const detectMonitorProvider = (rawUrl) => {
    const parsedUrl = validateRequestUrl(rawUrl);
    const hostname = parsedUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();

    const isRenderService =
        hostname === "onrender.com" || hostname.endsWith(".onrender.com");

    return {
        provider: isRenderService ? "RENDER" : "UNKNOWN",
        hostname,
        isRenderService,
        autoHealingAvailable: isRenderService
    };
};

module.exports = {
    detectMonitorProvider
};

