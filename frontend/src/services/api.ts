
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "https://tableturn-backend-staging.onrender.com"
).replace(/\/+$/, "");

export async function checkBackendHealth() {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/health`);

    if (!response.ok) {
      throw new Error(`Backend returned ${response.status}`);
    }

    const data = await response.json();

    console.log("Backend connected successfully:", data);

    return data;
  } catch (error) {
    console.error("Backend connection failed:", error);
    throw error;
  }
}
