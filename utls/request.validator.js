
class RequestValidationError extends Error {
    constructor(message, code = "INVALID_REQUEST") {
        super(message);
        this.name = "RequestValidationError";
        this.code = code;
    }
}

const validateRequestUrl = (rawUrl) => {
    let parsedUrl;

    try {
        parsedUrl = new URL(rawUrl);
    } catch {
        throw new RequestValidationError(
            "Invalid URL format",
            "INVALID_URL"
        );
    }

    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
        throw new RequestValidationError(
            "Only HTTP and HTTPS protocols are allowed",
            "INVALID_PROTOCOL"
        );
    }

    if (parsedUrl.username || parsedUrl.password) {
        throw new RequestValidationError(
            "URLs containing credentials are not allowed",
            "URL_CREDENTIALS_NOT_ALLOWED"
        );
    }

    const hostname = parsedUrl.hostname
        .replace(/^\[|\]$/g, "")
        .toLowerCase();

    if (
        !hostname ||
        hostname === "localhost" ||
        hostname.endsWith(".localhost") ||
        hostname.endsWith(".local") ||
        hostname.endsWith(".internal")
    ) {
        throw new RequestValidationError(
            "Local hostnames are not allowed",
            "BLOCKED_HOSTNAME"
        );
    }

    return parsedUrl;
};

module.exports = {
    validateRequestUrl,
    RequestValidationError
};
