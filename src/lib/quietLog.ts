// Stands in for `loglevel` inside dxf-parser (vite.config.ts), which only ever lets errors through. The real one also
// keeps its level in the browser's storage and cookies, which this app has no use for.
const nothing = () => {};
export default { setLevel: nothing, debug: nothing, warn: nothing, error: (message: string) => console.error(message) };
