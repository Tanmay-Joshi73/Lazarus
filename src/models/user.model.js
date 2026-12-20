const mongoose = require("mongoose");
const { hashPassword, comparePassword } = require("../utils/password.utils");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, "Name is required"],
            trim: true,
            minlength: [1, "Name cannot be empty"],
            maxlength: [100, "Name cannot exceed 100 characters"]
        },
        email: {
            type: String,
            required: [true, "Email is required"],
            unique: true,
            lowercase: true,
            trim: true,
            validate: {
                validator: (value) => EMAIL_REGEX.test(value),
                message: "Please provide a valid email address"
            }
        },
        password: {
            type: String,
            required: [true, "Password is required"],
            minlength: [8, "Password must be at least 8 characters long"],
            select: false
        }
    },
    {
        timestamps: true,
        toJSON: {
            transform(_doc, ret) {
                delete ret.password;
                delete ret.__v;
                return ret;
            }
        },
        toObject: {
            transform(_doc, ret) {
                delete ret.password;
                delete ret.__v;
                return ret;
            }
        }
    }
);

userSchema.pre("save", async function () {
    if (!this.isModified("password")) {
        return;
    }

    this.password = await hashPassword(this.password);
});

userSchema.methods.comparePassword = function (candidatePassword) {
    return comparePassword(candidatePassword, this.password);
};

const User = mongoose.model("User", userSchema);

module.exports = User;

