import * as z from "zod/mini";
import { getStrongPasswordErrors } from "@/lib/passwordRules";

/**
 * What the sign-in, sign-up and password forms accept. Written with zod/mini, the same library without the parts these
 * four forms never use, which were most of its 105 kB. It brings no words of its own, so every rule says its message.
 */
const email = () => z.string().check(z.trim(), z.email("Please enter a valid email address"));
const strongPassword = () => z.string().check(z.superRefine((password: string, ctx) => {
  for (const message of getStrongPasswordErrors(password)) ctx.addIssue({ code: "custom", message });
}));
const samePassword = () => z.refine((data: { password: string; confirmPassword: string }) => data.password === data.confirmPassword, { message: "Passwords don't match", path: ["confirmPassword"] });

export const loginSchema = z.object({
  email: email(),
  password: z.string().check(z.minLength(1, "Password is required"), z.maxLength(128, "Password must be at most 128 characters")),
});

export const forgotPasswordSchema = z.object({ email: email() });

export const resetPasswordSchema = z.object({ password: strongPassword(), confirmPassword: z.string() }).check(samePassword());

export const signupSchema = z
  .object({
    fullName: z.string().check(z.trim(), z.minLength(2, "Name must be at least 2 characters"), z.maxLength(100, "Name must be at most 100 characters")),
    email: email(),
    password: strongPassword(),
    confirmPassword: z.string(),
    userType: z.enum(["visitor", "exhibitor", "organizer"]),
    companyName: z.optional(z.string().check(z.trim(), z.maxLength(160, "Business name must be at most 160 characters"))),
    phone: z.optional(z.string().check(z.trim(), z.maxLength(32, "Phone number must be at most 32 characters"), z.regex(/^[0-9+()\-\s]*$/, "Phone number contains invalid characters"))),
    acceptedTerms: z.boolean().check(z.refine((accepted) => accepted, "You must accept the Terms of Service and Privacy Policy")),
  })
  .check(
    samePassword(),
    z.superRefine((data: { userType: string; companyName?: string; phone?: string }, ctx) => {
      // Exhibitors register a business, so we need its name and a contact number.
      if (data.userType !== "exhibitor") return;
      if (!data.companyName || data.companyName.trim().length < 2) ctx.addIssue({ code: "custom", path: ["companyName"], message: "Enter your business name" });
      if ((data.phone ?? "").replace(/\D/g, "").length < 10) ctx.addIssue({ code: "custom", path: ["phone"], message: "Enter a valid phone number (at least 10 digits)" });
    }),
  );

export type LoginForm = z.infer<typeof loginSchema>;
export type SignupForm = z.infer<typeof signupSchema>;
export type ForgotPasswordForm = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordForm = z.infer<typeof resetPasswordSchema>;
