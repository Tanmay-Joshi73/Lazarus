const crypto = require("node:crypto");

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

const getEncryptionKey = () => {
    const raw = process.env.ENCRYPTION_KEY;
    if (!raw) {
        throw new Error("ENCRYPTION_KEY environment variable is not defined.");
    }

    // Accept 64-char hex directly, otherwise derive a deterministic 32-byte key
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
        return Buffer.from(raw, "hex");
    }

    return crypto.createHash("sha256").update(raw, "utf8").digest();
};

/**
 * Encrypts a plaintext API key using AES-256-GCM.
 * Returns { encryptedKey, iv, authTag, last4 } without storing the plaintext key.
 */
const encryptSecret = (plaintext) => {
    if (typeof plaintext !== "string" || plaintext.length < 4) {
        throw new Error("Secret must be a string of at least 4 characters.");
    }

    const key = getEncryptionKey();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    const encrypted = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final()
    ]);
    const authTag = cipher.getAuthTag();

    return {
        encryptedKey: encrypted.toString("hex"),
        iv: iv.toString("hex"),
        authTag: authTag.toString("hex"),
        last4: plaintext.slice(-4)
    };
};

/**
 * Decrypts an AES-256-GCM encrypted payload.
 */
const decryptSecret = ({ encryptedKey, iv, authTag }) => {
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(
        ALGORITHM,
        key,
        Buffer.from(iv, "hex")
    );
    decipher.setAuthTag(Buffer.from(authTag, "hex"));

    const decrypted = Buffer.concat([
        decipher.update(Buffer.from(encryptedKey, "hex")),
        decipher.final()
    ]);

    return decrypted.toString("utf8");
};

module.exports = {
    encryptSecret,
    decryptSecret
};

