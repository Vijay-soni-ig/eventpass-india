// Stands in for `regenerator-runtime/runtime`, which tesseract.js requires for browsers without async functions.
// Every browser this app is built for has them, so the runtime was dead weight in the main bundle (vite.config.ts).
export {};
