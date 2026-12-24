import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: "serve",
  },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react-vendor", test: /[\\/]node_modules[\\/](react|react-dom|react-router)[\\/]/ },
            { name: "motion-vendor", test: /[\\/]node_modules[\\/]framer-motion[\\/]/ },
            { name: "state-vendor", test: /[\\/]node_modules[\\/](@reduxjs|react-redux|immer|reselect|redux)[\\/]/ },
            { name: "realtime-vendor", test: /[\\/]node_modules[\\/](socket\.io-client|engine\.io-client)[\\/]/ },
          ],
        },
      },
    },
  },
});
