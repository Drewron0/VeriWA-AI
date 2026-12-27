import express, { Router } from "express";
import { handleGowaWebhook } from "./webhook.controller.js";
import { captureWebhookRawBody, verifyGowaSignature } from "./webhook.middleware.js";

export const webhookRouter = Router();

webhookRouter.post(
  "/gowa",
  express.json({ limit: "1mb", verify: captureWebhookRawBody }),
  verifyGowaSignature,
  handleGowaWebhook
);
