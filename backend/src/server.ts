
import "dotenv/config";
import { createServer } from "node:http";
import app from "./app";
import { initializeSocket } from "./lib/socket";

const PORT = Number(process.env.PORT) || 5000;

const httpServer = createServer(app);

// Initialize Socket.IO with JWT authentication
initializeSocket(httpServer);

httpServer.listen(PORT, () => {
  console.log(`TableTurn server running on port ${PORT}`);
  console.log("Socket.IO server initialized successfully");
});

// Handle graceful shutdown
process.on("SIGINT", () => {
  httpServer.close(() => {
    console.log("TableTurn server stopped");
    process.exit(0);
  });
});

process.on("SIGTERM", () => {
  httpServer.close(() => {
    console.log("TableTurn server stopped");
    process.exit(0);
  });
});
