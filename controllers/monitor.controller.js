
const { monitorUrl } = require("../service/monitor.service");
const {
    validateRequestUrl,
    RequestValidationError
} = require("../utls/request.validator");

const monitorUrlController = async (req, res) => {
    try {
        const { url } = req.body || {};

        // 1. Validate input type and presence
        if (typeof url !== "string" || !url.trim()) {
            return res.status(400).json({
                success: false,
                message: "A valid URL is required"
            });
        }

        console.log("Received URL:", url);

        // 2. Validate URL
        const parsedUrl = validateRequestUrl(url.trim());

        console.log("Validated URL:", parsedUrl.href);

        // 3. Execute monitoring
        const result = await monitorUrl(parsedUrl.href);

        // 4. Return monitoring result
        return res.status(200).json({
            success: true,
            message: "Monitoring request completed",
            data: {
                ...result,
                checkedAt: new Date().toISOString()
            }
        });

    } catch (error) {
        console.error("Monitor controller error:", error);

        if (error instanceof RequestValidationError) {
            return res.status(400).json({
                success: false,
                code: error.code,
                message: error.message
            });
        }

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

module.exports = { monitorUrlController };
