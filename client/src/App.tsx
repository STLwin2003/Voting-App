import { useEffect, useState } from "react";
import { RouterProvider } from "react-router";
import { router } from "./app/router";
import { restoreAuthSession } from "./services/auth";

function App() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    void restoreAuthSession().finally(() => {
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

  return <RouterProvider router={router} />;
}

export default App;
