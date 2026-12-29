import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "@fontsource/poppins/latin-500.css";
import "@fontsource/poppins/latin-600.css";
import "@fontsource/poppins/latin-700.css";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "./index.css";
import { installSkipLink } from "./lib/skipLink";
import { startApp } from "./lib/nativeApp";

installSkipLink();
startApp();

createRoot(document.getElementById("root")!).render(<App />);
