import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Request, RequestHandler } from "express";
import { HttpError } from "../errors.js";

interface IncomingMessageWithRawBody extends IncomingMessage {
  rawBody?: Buffer;
}

declare module "express-serve-static-core" {
  interface Request {
    rawBody?: Buffer;
  }
}

export const captureRawBody = (request: IncomingMessage, body: Buffer): void => {
  (request as IncomingMessageWithRawBody).rawBody = Buffer.from(body);
};

export function verifyWebhookSignature(secret: string | undefined): RequestHandler {
  return (request, _response, next) => {
    if (!secret) {
      next(new HttpError(503, "WEBHOOKS_NOT_CONFIGURED", "Set WEBHOOK_SECRET before enabling webhook requests."));
      return;
    }

    const timestamp = request.header("x-callnote-timestamp");
    const signature = request.header("x-callnote-signature");
    const rawBody = request.rawBody;
    const timestampSeconds = timestamp ? Number(timestamp) : Number.NaN;

    if (!signature || !rawBody || !Number.isInteger(timestampSeconds)) {
      next(new HttpError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature headers are missing or invalid."));
      return;
    }

    if (Math.abs(Date.now() / 1000 - timestampSeconds) > 300) {
      next(new HttpError(401, "EXPIRED_WEBHOOK", "Webhook timestamp is outside the allowed time window."));
      return;
    }

    const expected = createHmac("sha256", secret)
      .update(`${timestamp}.${rawBody.toString("utf8")}`)
      .digest();
    const providedHex = signature.startsWith("sha256=") ? signature.slice(7) : signature;
    const provided = Buffer.from(providedHex, "hex");

    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      next(new HttpError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature did not match."));
      return;
    }

    next();
  };
}

export function signWebhookPayload(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
}
