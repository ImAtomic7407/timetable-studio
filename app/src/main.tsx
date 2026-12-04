import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StoreProvider } from "./store/store";
import App from "./App";
import "./styles/tokens.css";
import "./styles/app.css";
import { installClickSounds } from "./ui/sound";
import { BackHint, initNative } from "./native";

installClickSounds();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider>
      <App />
      <BackHint />
    </StoreProvider>
  </StrictMode>,
);
initNative();
