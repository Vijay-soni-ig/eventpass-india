/** Only for the type check: the app's side and the website's side of nativeApp offer exactly the same. */
import type * as website from "@/lib/nativeApp";
import type * as app from "./nativeApp";

type Same<A, B> = A extends B ? (B extends A ? true : never) : never;
export const same: Same<typeof website, typeof app> = true;
