import { useSyncExternalStore } from "react";
import { io, type Socket } from "socket.io-client";
import { config } from "../lib/config";
import { getAccessToken, subscribeAuthChange } from "../services/auth";
import { baseApi } from "../store/api";
import { resetApiCache, store } from "../store/store";

let socket: Socket | null = null;
let socketToken: string | undefined;
let connected = false;
let initialized = false;
let votesInvalidateTimer: number | null = null;
const connectionListeners = new Set<() => void>();

function notifyConnection(): void {
  for (const listener of connectionListeners) listener();
}

function resolveSocketOrigin(): string {
  try {
    const parsed = new URL(config.apiBaseUrl, window.location.origin);
    return parsed.origin;
  } catch {
    return window.location.origin;
  }
}

function clearVoteDebounce(): void {
  if (votesInvalidateTimer !== null) {
    window.clearTimeout(votesInvalidateTimer);
    votesInvalidateTimer = null;
  }
}

function disconnectSocket(): void {
  clearVoteDebounce();
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  socketToken = undefined;
  if (connected) {
    connected = false;
    notifyConnection();
  }
}

function connectSocket(token: string): void {
  if (socket && socketToken === token) return;
  disconnectSocket();

  socketToken = token;
  const instance = io(resolveSocketOrigin(), {
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1_000,
    reconnectionDelayMax: 15_000,
  });

  instance.on("connect", () => {
    connected = true;
    notifyConnection();
  });

  instance.on("disconnect", () => {
    connected = false;
    notifyConnection();
  });

  instance.on("election:updated", () => {
    store.dispatch(
      baseApi.util.invalidateTags([
        "Control",
        "Events",
        "Sessions",
        "Dashboard",
        "Settings",
        "VoterSessions",
      ]),
    );
  });

  instance.on("votes:updated", () => {
    // Coalesce burst vote events into at most ~3 refreshes/sec.
    if (votesInvalidateTimer !== null) return;
    votesInvalidateTimer = window.setTimeout(() => {
      votesInvalidateTimer = null;
      store.dispatch(baseApi.util.invalidateTags(["Dashboard", "Events", "Sessions"]));
    }, 350);
  });

  socket = instance;
}

export function initRealtimeSync(): void {
  if (initialized) return;
  initialized = true;

  const initialToken = getAccessToken();
  if (initialToken) {
    connectSocket(initialToken);
  }

  subscribeAuthChange((token) => {
    if (!token) {
      disconnectSocket();
      resetApiCache();
      return;
    }
    connectSocket(token);
  });
}

export function subscribeRealtimeEvent(
  eventName: "election:updated" | "votes:updated",
  handler: () => void,
): () => void {
  if (!socket) return () => undefined;
  socket.on(eventName, handler);
  return () => {
    socket?.off(eventName, handler);
  };
}

export function useRealtimeConnected(): boolean {
  return useSyncExternalStore(
    (listener) => {
      connectionListeners.add(listener);
      return () => connectionListeners.delete(listener);
    },
    () => connected,
    () => false,
  );
}
