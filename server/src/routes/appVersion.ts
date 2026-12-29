import { Router } from "express";

const router = Router();

const VERSION = /^\d+(\.\d+){0,2}$/;
const read = (name: string, valid: (value: string) => boolean) => {
  const value = process.env[name]?.trim();
  return value && valid(value) ? value : null;
};

/**
 * The oldest version of each phone app this server still works with (APP_MIN_VERSION_ANDROID / _IOS) and where to get
 * the new one (APP_STORE_URL_ANDROID / _IOS). Nothing set = every version is fine.
 */
router.get("/", (req, res) => {
  const platform = req.query.platform === "ios" ? "IOS" : req.query.platform === "android" ? "ANDROID" : null;
  if (!platform) return res.status(400).json({ error: "Say which app: android or ios" });
  return res.json({
    minVersion: read(`APP_MIN_VERSION_${platform}`, (value) => VERSION.test(value)),
    storeUrl: read(`APP_STORE_URL_${platform}`, (value) => value.startsWith("https://")),
  });
});

export default router;
