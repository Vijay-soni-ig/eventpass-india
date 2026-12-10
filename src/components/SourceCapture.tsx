import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { rememberSource } from "@/lib/trafficSource";

/** Remembers which tagged link (utm_source) brought the visitor, so a ticket bought later can be credited to it. Renders nothing. */
export function SourceCapture() {
  const { search } = useLocation();
  useEffect(() => { rememberSource(search); }, [search]);
  return null;
}
