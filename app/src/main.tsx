import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StoreProvider } from "./store/store";
import App from "./App";
import "./styles/app.css";
import { installClickSounds } from "./ui/sound";

installClickSounds();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>,
);
