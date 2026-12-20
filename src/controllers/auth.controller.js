const { registerSchema, loginSchema } = require("../validators/auth.validator");
const authService = require("../services/auth.service");
const { AppError } = require("../utils/errors");

const formatZodError = (zodError) => {
    const firstIssue = zodError.issues?.[0];
    return firstIssue ? firstIssue.message : "Validation failed";
};

const register = async (req, res) => {
    try {
        const parsed = registerSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                code: "VALIDATION_ERROR",
                message: formatZodError(parsed.error),
                errors: parsed.error.issues
            });
        }

        const result = await authService.registerUser(parsed.data);

        return res.status(201).json({
            success: true,
            message: "User registered successfully",
            data: result
        });
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.statusCode).json({
                success: false,
                code: error.code,
                message: error.message
            });
        }

        if (error.code === 11000) {
            return res.status(409).json({
                success: false,
                code: "EMAIL_ALREADY_EXISTS",
                message: "An account with this email already exists"
            });
        }

        console.error("Register controller error:", error);
        return res.status(500).json({
            success: false,
            code: "INTERNAL_ERROR",
            message: "Internal server error"
        });
    }
};

const login = async (req, res) => {
    try {
        const parsed = loginSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                code: "VALIDATION_ERROR",
                message: formatZodError(parsed.error),
                errors: parsed.error.issues
            });
        }

        const result = await authService.loginUser(parsed.data);

        return res.status(200).json({
            success: true,
            message: "Login successful",
            data: result
        });
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.statusCode).json({
                success: false,
                code: error.code,
                message: error.message
            });
        }

        console.error("Login controller error:", error);
        return res.status(500).json({
            success: false,
            code: "INTERNAL_ERROR",
            message: "Internal server error"
        });
    }
};

const getMe = async (req, res) => {
    return res.status(200).json({
        success: true,
        data: {
            user: {
                id: req.user._id,
                name: req.user.name,
                email: req.user.email,
                createdAt: req.user.createdAt,
                updatedAt: req.user.updatedAt
            }
        }
    });
};

module.exports = {
    register,
    login,
    getMe
};

