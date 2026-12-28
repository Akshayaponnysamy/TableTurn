
import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma";

export async function login(req: Request, res: Response) {
  try {
    const { companyId, email, password } = req.body ?? {};

    if (
      typeof companyId !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      !companyId.trim() ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "Company ID, email and password are required"
      });
    }

    const normalizedCompanyId = companyId.trim();
    const normalizedEmail = email.trim().toLowerCase();

    // Find staff inside the requested company only
    const staff = await prisma.staff.findFirst({
      where: {
        companyId: normalizedCompanyId,
        email: normalizedEmail,
        isActive: true
      }
    });

    if (!staff) {
      return res.status(401).json({
        success: false,
        message: "Invalid login credentials"
      });
    }

    // Verify password
    const passwordValid = await bcrypt.compare(
      password,
      staff.passwordHash
    );

    if (!passwordValid) {
      return res.status(401).json({
        success: false,
        message: "Invalid login credentials"
      });
    }

    const secret = process.env.JWT_SECRET;

    if (!secret) {
      console.error("JWT_SECRET is missing");

      return res.status(500).json({
        success: false,
        message: "Authentication configuration error"
      });
    }

    // Generate JWT
    const token = jwt.sign(
      {
        companyId: staff.companyId
      },
      secret,
      {
        subject: staff.id,
        expiresIn: "8h"
      }
    );

    return res.status(200).json({
      success: true,
      message: "Login successful",
      data: {
        token,
        staff: {
          id: staff.id,
          name: staff.name,
          email: staff.email,
          role: staff.role,
          companyId: staff.companyId,
          outletId: staff.outletId
        }
      }
    });

  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      success: false,
      message: "Login failed"
    });
  }
}
