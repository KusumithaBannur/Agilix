import { useEffect, useEffectEvent, useState } from "react";
import { errorMessage } from "./api";

type Result<T> = {
  key: string;
  version: number;
  data?: T;
  error?: string;
};

/**
 * Loads data for `key` (for example "teams/1/sprints") and loads again when the key changes.
 * Returns the data or an error message, whether it is loading, and two helpers:
 * `reload` fetches again, `setData` replaces the data without fetching.
 */
export function useLoad<T>(key: string, load: () => Promise<T>) {
  const [result, setResult] = useState<Result<T> | null>(null);
  const [version, setVersion] = useState(0);

  // An effect event always calls the latest `load`, but is not a reason to load again:
  // only a new key (or reload) is.
  const runLoad = useEffectEvent(load);

  useEffect(() => {
    // If the key changes (or the component goes away) before the answer arrives, the old
    // answer is ignored, so a slow response can never overwrite a newer one.
    let ignore = false;
    runLoad().then(
      (data) => {
        if (!ignore) setResult({ key, version, data });
      },
      (error: unknown) => {
        if (!ignore) setResult({ key, version, error: errorMessage(error) });
      },
    );
    return () => {
      ignore = true;
    };
  }, [key, version]);

  // Results for another key are never shown, so switching sprints never flashes the old plan.
  const current = result?.key === key ? result : null;

  return {
    data: current?.data,
    error: current?.error,
    loading: current === null || current.version !== version,
    reload: () => setVersion((v) => v + 1),
    setData: (data: T) => setResult({ key, version, data }),
  };
}