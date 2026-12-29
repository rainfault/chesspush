import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { EngineStatus } from "./api";

type Identity = EngineStatus["identity"];
const Profile = createContext<{
  identity: Identity;
  configure: () => void;
}>({ identity: null, configure: () => {} });

export const useEngineProfile = () => useContext(Profile);

// Only display metadata lives in React. The native search reads and verifies
// the saved configuration itself, including when a study has unsaved moves.
export function EngineProfile({
  configure,
  children,
}: {
  configure: () => void;
  children: ReactNode;
}) {
  const [identity, setIdentity] = useState<Identity>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const subscription = listen<Identity>(
      "engine-configured",
      ({ payload }) => {
        if (active) setIdentity(payload);
      },
    );
    void invoke<Identity>("statistics_engine_identity")
      .then((saved) => {
        if (active) setIdentity((current) => current ?? saved);
      })
      .catch(() => {
        // A failed search will surface the specific native error in its panel.
      });
    return () => {
      active = false;
      void subscription.then((stop) => stop());
    };
  }, []);
  return (
    <Profile.Provider value={{ identity, configure }}>
      {children}
    </Profile.Provider>
  );
}
