
const MAX_RESPONSE_SIZE = 1024 * 1024;

class ResponseTooLargeError extends Error {
    constructor(message = "Response exceeded 1 MB limit") {
        super(message);
        this.name = "ResponseTooLargeError";
        this.code = "RESPONSE_TOO_LARGE";
    }
}

const readResponseWithLimit = async (
    response,
    maxSize = MAX_RESPONSE_SIZE
) => {
    // Early rejection if the server declares an oversized body.
    // The streaming limit below is still required.
    const contentLength = response.headers.get("content-length");
    console.log(contentLength)
    if (
        contentLength &&
        /^\d+$/.test(contentLength) &&
        Number(contentLength) > maxSize
    ) {
        await response.body?.cancel();

        throw new ResponseTooLargeError();
    }

    if (!response.body) {
        return {
            size: 0,
            body: Buffer.alloc(0)
        };
    }

    const reader = response.body.getReader();

    const chunks = [];
    let totalBytes = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();

            if (done) break;

            totalBytes += value.byteLength;
                //Its break the reading and streamig of the api so that it will get stopped when the response exceed the 1mb 
            if (totalBytes > maxSize) {
                await reader.cancel();

                throw new ResponseTooLargeError();
            }

            chunks.push(Buffer.from(value));
        }

        return {
            size: totalBytes,
            body: Buffer.concat(chunks, totalBytes)
        };
    } catch (error) {
        if (error.code === "RESPONSE_TOO_LARGE") {
            throw error;
        }

        throw error;
    } finally {
        reader.releaseLock();
    }
};

module.exports = {
    readResponseWithLimit,
    ResponseTooLargeError,
    MAX_RESPONSE_SIZE
};
