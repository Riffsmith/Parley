import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import { App } from "./App.tsx";
import "./styles/index.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root element");

createRoot(root).render(<App />);
