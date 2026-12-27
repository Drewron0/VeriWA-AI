import { Router } from "express";
import { handleGowaWebhook } from "./webhook.controller.js";

export const webhookRouter = Router();

webhookRouter.post("/gowa", handleGowaWebhook);
