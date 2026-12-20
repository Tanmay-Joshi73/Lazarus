const rawBaseUrl = import.meta.env.VITE_API_BASE_URL;

if (!rawBaseUrl) {
  throw new Error("VITE_API_BASE_URL is missing from the environment configuration");
}

const API_BASE_URL = rawBaseUrl.replace(/\/+$/, "");

export default API_BASE_URL;

