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

const handleRenderErrorResponse = async (response) => {
    const body = await response.json().catch(() => ({}));
    const msg = body?.message || `Render API returned HTTP ${response.status}`;

    if (response.status === 401 || response.status === 403) {
        throw new AppError(msg, response.status, "RENDER_UNAUTHORIZED");
    }
    if (response.status === 404) {
        throw new AppError(msg, 404, "RENDER_NOT_FOUND");
    }
    if (response.status === 400 || response.status === 409) {
        throw new AppError(msg, response.status, "RENDER_BAD_REQUEST");
    }
    if (response.status === 429) {
        throw new AppError("Render API rate limit exceeded", 429, "RENDER_RATE_LIMITED");
    }
    throw new AppError(msg, 502, "RENDER_API_ERROR");
};

const renderRequest = async (
    apiKey,
    path,
    { method = "GET", body, fetchFn = fetch, timeoutMs = 10000 } = {}
) => {
    try {
        const headers = {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
            "User-Agent": "Lazarus-Monitor/1.0"
        };
        if (body !== undefined) {
            headers["Content-Type"] = "application/json";
        }

        const response = await fetchFn(`${RENDER_API_BASE}${path}`, {
            method,
            signal: AbortSignal.timeout(timeoutMs),
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined
        });

        if (!response.ok) {
            await handleRenderErrorResponse(response);
        }

        return response.json().catch(() => null);
    } catch (error) {
        if (error instanceof AppError) {
            throw error;
        }
        if (error?.name === "TimeoutError" || error?.name === "AbortError") {
            throw new AppError("Timed out communicating with Render API", 504, "RENDER_TIMEOUT");
        }
        throw new AppError("Unable to reach Render API", 502, "RENDER_UNREACHABLE");
    }
};

const listRenderServices = async (apiKey, { limit = 50, cursor } = {}, opts = {}) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor) params.set("cursor", cursor);
    const data = await renderRequest(apiKey, `/services?${params.toString()}`, opts);
    return Array.isArray(data) ? data : [];
};

/**
 * Fetches all Render services accessible to an API key across paginated pages.
 */
const listAllRenderServices = async (
    apiKey,
    { limit = 50, maxPages = 10 } = {},
    opts = {}
) => {
    const all = [];
    let cursor;

    for (let page = 0; page < maxPages; page++) {
        const batch = await listRenderServices(apiKey, { limit, cursor }, opts);
        if (!batch.length) break;

        all.push(...batch);
        const nextCursor = batch[batch.length - 1]?.cursor;
        if (!nextCursor || nextCursor === cursor || batch.length < limit) {
            break;
        }
        cursor = nextCursor;
    }

    return all;
};

const listRenderDeploys = async (
    apiKey,
    serviceId,
    {
        status,
        createdBefore,
        createdAfter,
        updatedBefore,
        updatedAfter,
        finishedBefore,
        finishedAfter,
        cursor,
        limit = 20
    } = {},
    opts = {}
) => {
    const params = new URLSearchParams();
    if (limit) params.set("limit", String(limit));
    if (cursor) params.set("cursor", cursor);
    if (createdBefore) params.set("createdBefore", createdBefore);
    if (createdAfter) params.set("createdAfter", createdAfter);
    if (updatedBefore) params.set("updatedBefore", updatedBefore);
    if (updatedAfter) params.set("updatedAfter", updatedAfter);
    if (finishedBefore) params.set("finishedBefore", finishedBefore);
    if (finishedAfter) params.set("finishedAfter", finishedAfter);
    if (Array.isArray(status)) {
        for (const s of status) {
            if (s) params.append("status", s);
        }
    } else if (status) {
        params.append("status", status);
    }

    const qs = params.toString();
    const path = `/services/${encodeURIComponent(serviceId)}/deploys${qs ? `?${qs}` : ""}`;
    const data = await renderRequest(apiKey, path, opts);
    return Array.isArray(data) ? data : [];
};

const triggerRenderDeploy = async (
    apiKey,
    serviceId,
    { buildId, clearCache, commitId, imageUrl, deployMode } = {},
    opts = {}
) => {
    const payload = {};
    if (buildId !== undefined) payload.buildId = buildId;
    if (clearCache !== undefined) payload.clearCache = clearCache;
    if (commitId !== undefined) payload.commitId = commitId;
    if (imageUrl !== undefined) payload.imageUrl = imageUrl;
    if (deployMode !== undefined) payload.deployMode = deployMode;

    return renderRequest(
        apiKey,
        `/services/${encodeURIComponent(serviceId)}/deploys`,
        { method: "POST", body: payload, ...opts }
    );
};

const retrieveRenderDeploy = async (apiKey, serviceId, deployId, opts = {}) => {
    return renderRequest(
        apiKey,
        `/services/${encodeURIComponent(serviceId)}/deploys/${encodeURIComponent(deployId)}`,
        opts
    );
};

const retrieveRenderService = async (apiKey, serviceId, opts = {}) => {
    return renderRequest(
        apiKey,
        `/services/${encodeURIComponent(serviceId)}`,
        opts
    );
};

const suspendRenderService = async (apiKey, serviceId, opts = {}) => {
    return renderRequest(
        apiKey,
        `/services/${encodeURIComponent(serviceId)}/suspend`,
        { method: "POST", ...opts }
    );
};

const resumeRenderService = async (apiKey, serviceId, opts = {}) => {
    return renderRequest(
        apiKey,
        `/services/${encodeURIComponent(serviceId)}/resume`,
        { method: "POST", ...opts }
    );
};

const cancelRenderDeploy = async (apiKey, serviceId, deployId, opts = {}) => {
    return renderRequest(
        apiKey,
        `/services/${encodeURIComponent(serviceId)}/deploys/${encodeURIComponent(deployId)}/cancel`,
        { method: "POST", ...opts }
    );
};

module.exports = {
    verifyRenderApiKey,
    listRenderServices,
    listAllRenderServices,
    retrieveRenderService,
    suspendRenderService,
    resumeRenderService,
    listRenderDeploys,
    triggerRenderDeploy,
    retrieveRenderDeploy,
    cancelRenderDeploy
};

