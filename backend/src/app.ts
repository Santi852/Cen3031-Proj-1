import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import { createAuthRouter, type AuthOptions } from "./auth/routes.js";

import { createSprintRouter, type SprintOptions } from "./sprint1.js";
import { createSocialRouter } from "./sprint2/social.js";
import { createPostSocialRouter } from "./sprint2/posts.js";
import {
  createConnectionsRouter,
  type ConnectionOptions,
} from "./sprint2/connections.js";
import { ApiError } from "./leetcode.js";

export function createApp(
  options: AuthOptions &
    SprintOptions &
    ConnectionOptions & { frontendOrigin?: string },
) {
  const app = express();
  app.disable("x-powered-by");
  const frontendOrigin = options.frontendOrigin ?? "http://localhost:5173";
  const demo = options.leetcodeMode === "demo";
  app.use(
    cors({
      origin: (origin, callback) => callback(null, origin === frontendOrigin),
      methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      exposedHeaders: ["X-Data-Source"],
    }),
  );
  if (demo) {
    app.use("/api", (_req, res, next) => {
      res.set("X-Data-Source", "demo");
      next();
    });
  }
  app.get("/api/health", (_req, res) =>
    res.json(demo ? { status: "ok", source: "demo" } : { status: "ok" }),
  );
  app.use("/api/auth", createAuthRouter(options));
  app.use("/api/connections", createConnectionsRouter(options));
  app.use("/api", createSocialRouter(options));
  app.use("/api", createPostSocialRouter(options));
  app.use("/api", createSprintRouter(options));
  app.use((_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  const handleError: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    next,
  ) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error instanceof ApiError) {
      if (error.status === 429)
        res.set("Retry-After", String(error.minutesRemaining * 60));
      res.status(error.status).json({
        error: error.message,
        kind: error.kind,
        ...(error.minutesRemaining
          ? { minutesRemaining: error.minutesRemaining }
          : {}),
      });
      return;
    }
    const type =
      error !== null && typeof error === "object" && "type" in error
        ? error.type
        : undefined;
    if (type === "entity.parse.failed") {
      res.status(400).json({ error: "Invalid JSON body." });
    } else if (type === "entity.too.large") {
      res.status(413).json({ error: "Request body is too large." });
    } else {
      console.error("API request failed.");
      res
        .status(500)
        .json({ error: "Something went wrong. Please try again." });
    }
  };
  app.use(handleError);
  return app;
}
