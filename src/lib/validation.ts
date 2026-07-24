// Zod schemas for every user-facing form. Validate BEFORE saving / navigating.
import { z } from "zod";

export const registerSchema = z.object({
  userId: z
    .string()
    .trim()
    .min(4, "User ID must be at least 4 characters")
    .max(32, "User ID must be at most 32 characters")
    .regex(/^[a-zA-Z0-9._-]+$/, "Only letters, digits, . _ -"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(16, "Password must be at most 16 characters")
    .regex(/[A-Z]/, "At least one uppercase letter")
    .regex(/[a-z]/, "At least one lowercase letter")
    .regex(/[0-9]/, "At least one digit"),
  firstName: z.string().trim().min(1, "First name is required").max(60),
  lastName: z.string().trim().min(1, "Last name is required").max(60),
  email: z.string().trim().email("Invalid email").max(255),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9\-+()\s]{7,20}$/, "Invalid phone number"),
});

export const addAccountSchema = z.object({
  cardNumber: z.string().regex(/^[0-9]{10,19}$/, "Invalid card number (10-19 digits)"),
  pinCard: z.string().regex(/^[0-9]{4}$/, "PIN must be 4 digits"),
  dob: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/, "Invalid date (MM/DD/YYYY)"),
  ssn: z.string().regex(/^\d{3}-?\d{2}-?\d{4}$/, "Invalid SSN"),
  zipCode: z.string().regex(/^[0-9]{5}$/, "ZIP must be 5 digits"),
  streetAddress: z.string().trim().min(3, "Street address is required").max(120),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type AddAccountInput = z.infer<typeof addAccountSchema>;
