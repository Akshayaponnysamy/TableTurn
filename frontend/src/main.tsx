import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import LoginGate from "./LoginGate";
import PongalCustomer from "./PongalCustomer";
import "./index.css";

function getPublicPongalSlug(): string | null {
  const match = window.location.pathname.match(/^\/pongal\/([^/]+)\/?$/);

  if (!match) return null;

  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

const publicPongalSlug = getPublicPongalSlug();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {publicPongalSlug !== null ? (
      <PongalCustomer slug={publicPongalSlug} />
    ) : (
      <LoginGate>
        {(session) => <App session={session} />}
      </LoginGate>
    )}
  </React.StrictMode>
);
