import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const rpcProxy = {
  // hono api lives on the second dev process
  "/rpc": "http://localhost:5174",
};

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: rpcProxy,
  },
  preview: {
    proxy: rpcProxy,
  },
});
