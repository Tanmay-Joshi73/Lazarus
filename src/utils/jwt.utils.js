const jwt = require("jsonwebtoken");

const getJwtSecret = () => {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        throw new Error("JWT_SECRET environment variable is not defined.");
    }
    return secret;
};

const signToken = (payload) => {
    const expiresIn = process.env.JWT_EXPIRES_IN || "1d";
    return jwt.sign(payload, getJwtSecret(), { expiresIn });
};

const verifyToken = (token) => {
    return jwt.verify(token, getJwtSecret());
};

module.exports = {
    signToken,
    verifyToken
};

