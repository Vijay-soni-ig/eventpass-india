import { z } from "zod";
import { httpUrl } from "./httpUrl";

/** An image the platform itself stored for an event or exhibition (POST /api/events/cover): a same-origin path, not a full http(s) address. */
export const uploadedEventImagePath = z.string().regex(/^\/(uploads|api\/storage\/public)\/event-covers(\/|%2F)[A-Za-z0-9._-]+$/, "Invalid image address");

/** What a cover or SEO image field accepts: a full http(s) link or an image uploaded through the platform. */
export const eventImageAddress = httpUrl(2000).or(uploadedEventImagePath);
