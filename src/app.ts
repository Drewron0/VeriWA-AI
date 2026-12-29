import express from "express";
import { webhookRouter } from "./features/webhook/webhook.routes.js";
import { errorHandler } from "./shared/errorHandler.js";
import helmet from "helmet";

export const app = express();

// Middleware
app.use(helmet());

// Gowa Webhook (mounted before global JSON parser to preserve raw body for HMAC verification)
app.use("/webhook", webhookRouter);

// app.use(express.json({ limit: "1mb" }));

app.use(errorHandler);
