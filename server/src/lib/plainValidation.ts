import { z } from "zod";

/** "publicEmail" -> "Public email". */
function fieldName(path: readonly PropertyKey[] | undefined): string {
  const last = [...(path ?? [])].reverse().find((part) => typeof part === "string");
  if (!last) return "This value";
  const words = String(last).replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase().replace(/ id$/, "");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const FORMATS: Record<string, string> = {
  email: "Enter a valid email address",
  url: "Enter a full web address, such as https://example.com",
  uuid: "This link is not valid. Go back and open it again",
};

/**
 * Words for a check whose schema gives none. Routes send the first message to the person as it is, and Zod's own
 * ("Too small: expected string to have >=2 characters") are written for programmers.
 */
export function plainMessage(issue: z.core.$ZodRawIssue): string | undefined {
  const name = fieldName(issue.path);
  switch (issue.code) {
    case "invalid_type":
      return issue.input === undefined || issue.input === null ? `${name} is missing` : `${name} is not valid`;
    case "too_small":
      if (issue.origin === "string") return issue.minimum === 1 ? `${name} is missing` : `${name} needs at least ${issue.minimum} characters`;
      if (issue.origin === "array") return `${name}: choose at least ${issue.minimum}`;
      return `${name} must be ${issue.inclusive === false ? "more than" : "at least"} ${issue.minimum}`;
    case "too_big":
      if (issue.origin === "string") return `${name} can have at most ${issue.maximum} characters`;
      if (issue.origin === "array") return `${name}: choose at most ${issue.maximum}`;
      return `${name} must be ${issue.inclusive === false ? "less than" : "at most"} ${issue.maximum}`;
    case "invalid_format":
      return FORMATS[issue.format as string] ?? `${name} is not valid`;
    case "invalid_union":
    case "invalid_value":
      return `${name} is not valid`;
    default:
      return undefined;
  }
}

z.config({ customError: plainMessage });
