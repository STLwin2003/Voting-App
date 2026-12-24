import { useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { Provider } from "react-redux";
import { RouterProvider } from "react-router";
import { router } from "./app/router";
import { initRealtimeSync } from "./realtime/socket";
import { restoreAuthSession } from "./services/auth";
import { store } from "./store/store";

function App() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    void restoreAuthSession().finally(() => {
      initRealtimeSync();
      if (active) setReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!ready) {
    return (
      <main
        role="status"
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          fontSize: 14,
          color: "#5f6e84",
        }}
      >
        Restoring session…
      </main>
    );
  }

  return (
    <Provider store={store}>
      <MotionConfig reducedMotion="user">
        <RouterProvider router={router} />
      </MotionConfig>
    </Provider>
  );
}

export default App;
