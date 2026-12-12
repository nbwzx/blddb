"use client";

import React, {
  createContext,
  useContext,
  useMemo,
  useState,
} from "react";
import { useSetState } from "react-use";

import { AppState } from "./types";

const appState: AppState = {
  run: false,
  stepIndex: 0,
  steps: [],
  tourActive: false,
};

type AppContextType = {
  state: AppState;
  setState: (
    // eslint-disable-next-line no-unused-vars
    patch: Partial<AppState> | ((prevState: AppState) => Partial<AppState>),
  ) => void;
  navPending: boolean;
  setNavPending: React.Dispatch<React.SetStateAction<boolean>>;
};

const defaultSetState: AppContextType["setState"] = () => {
  throw new Error("setState must be used within AppProvider");
};

export const AppContext = createContext<AppContextType>({
  state: appState,
  setState: defaultSetState,
  navPending: false,
  setNavPending: () => undefined,
});
AppContext.displayName = "AppContext";

interface AppProviderProps {
  children: React.ReactNode;
}

export function AppProvider({ children }: AppProviderProps) {
  const [state, setState] = useSetState(appState);
  const [navPending, setNavPending] = useState(false);

  const value = useMemo(
    () => ({
      state,
      setState,
      navPending,
      setNavPending,
    }),
    [state, setState, navPending],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppContext() {
  const context = useContext(AppContext);

  if (!context) {
    throw new Error("useAppContext must be used within a AppProvider");
  }

  return context;
}
