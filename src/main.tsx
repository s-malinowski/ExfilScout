import { createRoot } from "react-dom/client";
import { App } from "./App";
import { OverlayView, PhoneView } from "./Remote";
import { AppProvider } from "./state";
import "./app.css";

const view = new URLSearchParams(location.search).get("view");
createRoot(document.getElementById("root")!).render(
  view === "phone" ? <PhoneView /> : view === "minimap" || view === "compass" || view === "item" ? <OverlayView kind={view} /> : <AppProvider><App /></AppProvider>,
);
