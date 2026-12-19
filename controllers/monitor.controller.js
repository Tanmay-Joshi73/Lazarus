
const { monitorUrl } = require("../service/monitor.service");

const monitorUrlController = async (req, res) => {
    try {

        const { url } = req.body;

        // 1. Check URL input
        if (typeof url !== "string" || !url.trim()) {
            return res.status(400).json({
                success: false,
                message: "A valid URL is required"
            });
        }

        let parsedUrl;

        // 2. Parse URL
        try {
            parsedUrl = new URL(url.trim());
        } catch (error) {
            return res.status(400).json({
                success: false,
                message: "Invalid URL format"
            });
        }

        console.log("Received URL:", url);
        console.log("Parsed hostname:", parsedUrl.hostname);
        console.log("Parsed protocol:", parsedUrl.protocol);

        // 3. Protocol validation
        if (!["http:", "https:"].includes(parsedUrl.protocol)) {
            return res.status(400).json({
                success: false,
                message: "Only HTTP and HTTPS are allowed"
            });
        }

        // 4. Localhost validation
        const hostname = parsedUrl.hostname.toLowerCase();

        if (
            hostname === "localhost" ||
            hostname.endsWith(".localhost") ||
            hostname === "127.0.0.1" ||
            hostname === "[::1]"
        ) {
            return res.status(400).json({
                success: false,
                message: "Localhost URLs are not allowed"
            });
        }

        // 5. Credential validation
        if (parsedUrl.username || parsedUrl.password) {
            return res.status(400).json({
                success: false,
                message: "Credentials in URLs are not allowed"
            });
        }

        // 6. Execute monitoring
        const result = await monitorUrl(parsedUrl.toString());

        return res.status(200).json({
            success: true,
            message: "Ping executed successfully",
            data: {
                url: parsedUrl.toString(),
                ...result,
                checkedAt: new Date()
            }
        });

    } catch (error) {
        console.error("Monitor controller error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

module.exports = { monitorUrlController };
