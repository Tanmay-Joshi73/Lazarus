const User = require("../models/user.model");
const { signToken } = require("../utils/jwt.utils");
const { AppError } = require("../utils/errors");

const formatSafeUser = (user) => ({
    id: user._id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
});

const registerUser = async ({ name, email, password }) => {
    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
        throw new AppError(
            "An account with this email already exists",
            409,
            "EMAIL_ALREADY_EXISTS"
        );
    }

    const user = await User.create({
        name: name.trim(),
        email: normalizedEmail,
        password
    });

    const token = signToken({ userId: user._id.toString() });

    return {
        token,
        user: formatSafeUser(user)
    };
};

const loginUser = async ({ email, password }) => {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await User.findOne({ email: normalizedEmail }).select("+password");
    if (!user) {
        throw new AppError(
            "Invalid email or password",
            401,
            "INVALID_CREDENTIALS"
        );
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
        throw new AppError(
            "Invalid email or password",
            401,
            "INVALID_CREDENTIALS"
        );
    }

    const token = signToken({ userId: user._id.toString() });

    return {
        token,
        user: formatSafeUser(user)
    };
};

module.exports = {
    registerUser,
    loginUser,
    formatSafeUser
};

