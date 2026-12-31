import { z } from "zod";

/** Digits with the usual separators, 7 to 20 characters: enough to be called back, without insisting on one country. */
export const PHONE_PATTERN = /^[+()\d][\d\s\-()]{6,19}$/;

/** A phone number a form may leave empty. */
export const optionalPhone = z.string().trim().regex(PHONE_PATTERN, "Enter a valid phone number").optional().or(z.literal(""));
