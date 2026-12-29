import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { rememberInvite } from "@/lib/expoPassInvite";
import { rememberSource } from "@/lib/trafficSource";

/** Remembers which tagged link (utm_source) brought the visitor, and which friend's Expo Pass invite, so a ticket bought later can be credited to it. Renders nothing. */
export function SourceCapture() {
  const { pathname, search } = useLocation();
  useEffect(() => { rememberSource(search); }, [search]);
  useEffect(() => { rememberInvite(pathname, search); }, [pathname, search]);
  return null;
}
