import { useMemo, useState } from "react";
import Home from "./components/Home";
import GamePage from "./components/GamePage";
import type { GameMode } from "./hooks/useDuel";

type View =
  | { page: "home" }
  | { page: "solo" | "host"; nonce: number; stakeSol: number; team: string[] }
  | { page: "url"; gameId: string; join: boolean };

const initialView = (): View => {
  const params = new URLSearchParams(window.location.search);
  const gameId = params.get("game");
  if (gameId && /^\d+$/.test(gameId)) {
    return { page: "url", gameId, join: params.get("join") === "1" };
  }
  return { page: "home" };
};

export default function App() {
  const [view, setView] = useState<View>(initialView);

  const goHome = () => {
    window.history.replaceState(null, "", window.location.pathname);
    setView({ page: "home" });
  };

  const mode: GameMode | null = useMemo(() => {
    switch (view.page) {
      case "solo":
      case "host":
        return { kind: view.page, stakeSol: view.stakeSol, team: view.team };
      case "url":
        return { kind: "url", gameId: view.gameId, join: view.join };
      default:
        return null;
    }
  }, [view]);

  if (view.page === "home" || !mode) {
    return (
      <Home
        onStart={(kind, stakeSol, team) =>
          setView({ page: kind, nonce: Date.now(), stakeSol, team })
        }
      />
    );
  }

  const key =
    view.page === "url" ? `url-${view.gameId}` : `${view.page}-${view.nonce}`;

  return (
    <GamePage
      key={key}
      mode={mode}
      onHome={goHome}
      onPlayAgain={() => {
        if (view.page === "url") return goHome();
        window.history.replaceState(null, "", window.location.pathname);
        setView({ ...view, nonce: Date.now() });
      }}
    />
  );
}
