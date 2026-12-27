import express from "express";
import { webhookRouter } from "./features/webhook/webhook.routes.js";
import { errorHandler } from "./shared/errorHandler.js";
import helmet from "helmet";

export const app = express();

// Middleware
app.use(helmet());
app.use(express.json({ limit: "1mb" }));


app.use("/webhook", webhookRouter);

app.use(errorHandler);
