import { apiRequest } from "./api";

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

export function login(
  companyId: string,
  email: string,
  password: string
): Promise<LoginResponse> {
  return apiRequest<LoginResponse>("/api/v1/auth/login", {
    method: "POST",
    body: { companyId, email, password },
  });
}
