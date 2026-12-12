"use client";

import React, {
  createContext,
  useCallback,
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
  // eslint-disable-next-line no-unused-vars
  setNavPending: (_key: string, _pending: boolean) => void;
  searchNonce: number;
  bumpSearch: () => void;
};

const defaultSetState: AppContextType["setState"] = () => {
  throw new Error("setState must be used within AppProvider");
};

export const AppContext = createContext<AppContextType>({
  state: appState,
  setState: defaultSetState,
  navPending: false,
  setNavPending: () => undefined,
  searchNonce: 0,
  bumpSearch: () => undefined,
});
AppContext.displayName = "AppContext";

interface AppProviderProps {
  children: React.ReactNode;
}

export function AppProvider({ children }: AppProviderProps) {
  const [state, setState] = useSetState(appState);
  const [pendingNavs, setPendingNavs] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [searchNonce, setSearchNonce] = useState(0);
  const bumpSearch = useCallback(() => setSearchNonce((n) => n + 1), []);
  const setNavPending = useCallback((key: string, pending: boolean) => {
    setPendingNavs((prev) => {
      if (prev.has(key) === pending) {
        return prev;
      }
      const next = new Set(prev);
      if (pending) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  }, []);
  const navPending = pendingNavs.size > 0;

  const value = useMemo(
    () => ({
      state,
      setState,
      navPending,
      setNavPending,
      searchNonce,
      bumpSearch,
    }),
    [state, setState, navPending, setNavPending, searchNonce, bumpSearch],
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
