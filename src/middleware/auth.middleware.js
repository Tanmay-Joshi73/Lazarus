const mongoose = require("mongoose");
const User = require("../models/user.model");
const { verifyToken } = require("../utils/jwt.utils");

/**
 * Express middleware that authenticates requests using a Bearer JWT.
 * Rejects missing, malformed, expired, or unknown-user tokens with HTTP 401
 * and attaches only safe user fields to req.user.
 */
const authMiddleware = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
            //Here we are checking for the JWT header 
        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                code: "UNAUTHORIZED",
                message: "Authentication token is missing or malformed"
            });
        }

        const token = authHeader.slice(7).trim();
        if (!token) {
            return res.status(401).json({
                success: false,
                code: "UNAUTHORIZED",
                message: "Authentication token is missing"
            });
        }

        let decoded;
        try {
            // Here token containes the Userid through which user id is created
            //after the userid is found we check with the current db to check weather the user is present in the system or not 
            decoded = verifyToken(token);
        } catch (err) {
            const isExpired = err.name === "TokenExpiredError";
            return res.status(401).json({
                success: false,
                code: isExpired ? "TOKEN_EXPIRED" : "INVALID_TOKEN",
                message: isExpired
                    ? "Authentication token has expired"
                    : "Invalid authentication token"
            });
        }

        if (!decoded || !decoded.userId || !mongoose.Types.ObjectId.isValid(decoded.userId)) {
            return res.status(401).json({
                success: false,
                code: "INVALID_TOKEN",
                message: "Invalid authentication token payload"
            });
        }

        const user = await User.findById(decoded.userId);
        if (!user) {
            return res.status(401).json({
                success: false,
                code: "UNAUTHORIZED",
                message: "User associated with this token no longer exists"
            });
        }

        req.user = {
            _id: user._id,
            id: user._id.toString(),
            name: user.name,
            email: user.email,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt
        };

        return next();
    } catch (error) {
        console.error("Auth middleware error:", error);
        return res.status(500).json({
            success: false,
            code: "INTERNAL_ERROR",
            message: "Internal server error"
        });
    }
};

module.exports = authMiddleware;

