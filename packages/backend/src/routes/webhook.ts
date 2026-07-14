import { Router, raw } from "express";
import { env } from "../env.js";
import { log } from "../logger.js";
import { verifyGithubSignature } from "../lib/verify-signature.js";
import { fetchPrDiff, postPrSummaryComment } from "../services/github-service.js";
import { reviewAndPersist } from "../services/review-service.js";

export const webhookRouter = Router();

/**
 * GitHub webhook receiver.
 *
 * `express.raw` is scoped to this route so the rest of the API can still use
 * JSON parsing — HMAC verification needs the exact byte-for-byte body.
 */
webhookRouter.post(
  "/github",
  raw({ type: "application/json", limit: "10mb" }),
  async (req, res, next) => {
    try {
      const secret = env.GITHUB_WEBHOOK_SECRET;
      if (!secret) {
        log.warn("webhook received but GITHUB_WEBHOOK_SECRET is not set");
        res.status(503).json({ error: "Webhook secret not configured" });
        return;
      }

      const rawBody = req.body as Buffer;
      const signature = req.header("x-hub-signature-256");
      if (!verifyGithubSignature(rawBody, signature, secret)) {
        res.status(401).json({ error: "Invalid signature" });
        return;
      }

      const event = req.header("x-github-event");
      const payload = JSON.parse(rawBody.toString("utf8"));

      // Only react to PRs opening or getting new commits.
      if (event !== "pull_request") {
        res.status(202).json({ ignored: true, reason: `event=${event}` });
        return;
      }
      const action = payload.action as string | undefined;
      if (action !== "opened" && action !== "synchronize" && action !== "reopened") {
        res.status(202).json({ ignored: true, reason: `action=${action}` });
        return;
      }

      const owner: string = payload.repository.owner.login;
      const repo: string = payload.repository.name;
      const prNumber: number = payload.pull_request.number;
      const prTitle: string = payload.pull_request.title;
      const prUrl: string = payload.pull_request.html_url;

      // Ack quickly — GitHub retries if we take longer than 10s.
      res.status(202).json({ accepted: true, owner, repo, prNumber });

      // Fire-and-log the actual review; failures are captured in the DB.
      void (async () => {
        try {
          const diff = await fetchPrDiff(owner, repo, prNumber);
          const { reviewId, result } = await reviewAndPersist({
            owner,
            repo,
            prNumber,
            prTitle,
            prUrl,
            diff,
          });
          await postPrSummaryComment(owner, repo, prNumber, {
            approved: result.approved.length,
            rejected: result.rejected.length,
            escalated: result.escalated.length,
            reviewId,
            dashboardUrl: env.BACKEND_PUBLIC_URL
              ? `${env.BACKEND_PUBLIC_URL}/reviews/${reviewId}`
              : undefined,
          });
        } catch (err) {
          log.error("async pr review failed", {
            owner,
            repo,
            prNumber,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      })();
    } catch (err) {
      next(err);
    }
  }
);
