import { useEffect, useRef } from "react";
import { unifiedElectionApi, type UnifiedSession } from "../services/unified-election";

/**
 * Automatically transitions RUNNING voting sessions to COMPLETED
 * once their deadlineAt timer reaches 00:00:00.
 */
export function useSessionAutoComplete(
  sessions: UnifiedSession[],
  canWrite: boolean,
  onCompleted: (session: UnifiedSession) => void,
) {
  const attemptedRef = useRef<Set<string>>(new Set());
  const onCompletedRef = useRef(onCompleted);

  useEffect(() => {
    onCompletedRef.current = onCompleted;
  }, [onCompleted]);

  useEffect(() => {
    if (!canWrite) return;

    const timers: number[] = [];

    for (const session of sessions) {
      if (session.status !== "RUNNING" || !session.deadlineAt) continue;

      const key = `${session.id}:${session.deadlineAt}`;
      if (attemptedRef.current.has(key)) continue;

      const deadlineMs = new Date(session.deadlineAt).getTime();
      if (Number.isNaN(deadlineMs)) continue;

      const delayMs = Math.max(0, deadlineMs - Date.now()) + 250;

      const timerId = window.setTimeout(() => {
        if (attemptedRef.current.has(key)) return;
        attemptedRef.current.add(key);

        void unifiedElectionApi
          .transition(session.id, "complete")
          .then(() => {
            onCompletedRef.current(session);
          })
          .catch(() => {
            // Even if completed concurrently in another tab, refresh state
            onCompletedRef.current(session);
          });
      }, delayMs);

      timers.push(timerId);
    }

    return () => {
      for (const timerId of timers) {
        window.clearTimeout(timerId);
      }
    };
  }, [sessions, canWrite]);
}
