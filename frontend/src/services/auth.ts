const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "https://tableturn-backend-staging.onrender.com"
).replace(/\/+$/, "");

export interface Staff {
  id: string;
  name: string;
  email: string;
  role: string;
  companyId: string;
  outletId: string | null;
}

export interface LoginResponse {
  success: boolean;
  data: {
    token: string;
    staff: Staff;
  };
}

export async function login(
  companyId: string,
  email: string,
  password: string
): Promise<LoginResponse> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      companyId,
      email,
      password,
    }),
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.message || "Login failed. Please try again.");
  }

  return result as LoginResponse;
}