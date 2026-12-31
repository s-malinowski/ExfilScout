import { createRoot } from "react-dom/client";
import { App } from "./App";
import { OverlayView, PhoneView } from "./Remote";
import { AppProvider } from "./state";
import { note, report } from "./report";
import { Safe } from "./ui";
import "./app.css";

addEventListener("error", (e) => note(e.error ?? e.message));
addEventListener("unhandledrejection", (e) => note(e.reason));

const view = new URLSearchParams(location.search).get("view");
createRoot(document.getElementById("root")!).render(
  view === "phone" ? <PhoneView /> : view === "minimap" || view === "compass" || view === "item" || view === "stash" ? <OverlayView kind={view} /> : <Safe report={() => report("unknown mode")}><AppProvider><App /></AppProvider></Safe>,
);
