import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { asyncHandler, HttpError } from "../middleware/error-handler.js";

export const settingsRouter = Router();

const IdParam = z.object({ repoId: z.string().min(1) });

const SettingsBody = z.object({
  severityThreshold: z.enum(["low", "medium", "high", "critical"]).optional(),
  modelTier: z.enum(["fast", "balanced", "thorough"]).optional(),
  autoReview: z.boolean().optional(),
});

settingsRouter.get(
  "/:repoId",
  asyncHandler(async (req, res) => {
    const { repoId } = IdParam.parse(req.params);
    const settings = await prisma.repoSettings.findUnique({ where: { repoId } });
    if (!settings) throw new HttpError(404, "Settings not found");
    res.json({ settings });
  })
);

settingsRouter.put(
  "/:repoId",
  asyncHandler(async (req, res) => {
    const { repoId } = IdParam.parse(req.params);
    const body = SettingsBody.parse(req.body);

    // Verify repo exists so we return 404 instead of upserting orphaned settings.
    const repo = await prisma.repo.findUnique({
      where: { id: repoId },
      select: { id: true },
    });
    if (!repo) throw new HttpError(404, "Repo not found");

    const settings = await prisma.repoSettings.upsert({
      where: { repoId },
      update: body,
      create: { repoId, ...body },
    });
    res.json({ settings });
  })
);
