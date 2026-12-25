import { StaffRole } from "../generated/prisma/client";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  companyId: string;
  outletId: string | null;
}
