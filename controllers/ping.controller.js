const { probeUrl } = require("../service/probe.service");


        //Ping server used for continusly checking weather server or url is working or not  /?test url
const pingServer = async (req, res) => {

    try {

        
//Checking weather url is present or not if not raise and error
        if (!req.body.url) {
            return res.status(400).json({
                success: false,
                message: "URL is required"
            });
        }
const { url } = req.body;
        // Validate URL format and protocol
        let parsedUrl;

        try {
            parsedUrl = new URL(url);
            console.log(parsedUrl)
            if (!["http:", "https:"].includes(parsedUrl.protocol)) {
                throw new Error("Invalid protocol");
            }

            if (parsedUrl.username || parsedUrl.password) {
                throw new Error("Credentials in URLs are not allowed");
            }
                // Ex-Test url must be in this format-https://brave.com/

        } catch {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid HTTP or HTTPS URL"
            });
        }

        // Execute monitoring probe
        const result = await probeUrl(parsedUrl.toString());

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

        console.error("Ping controller error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

module.exports = { pingServer };