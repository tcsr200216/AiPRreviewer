import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { asyncHandler } from "../middleware/error-handler.js";

export const reposRouter = Router();

reposRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const repos = await prisma.repo.findMany({
      orderBy: { updatedAt: "desc" },
      include: {
        _count: { select: { reviews: true } },
        reviews: {
          take: 1,
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            prNumber: true,
            status: true,
            createdAt: true,
            _count: { select: { findings: true } },
          },
        },
      },
    });

    res.json({
      repos: repos.map((r) => ({
        id: r.id,
        owner: r.owner,
        name: r.name,
        reviewCount: r._count.reviews,
        latestReview: r.reviews[0] ?? null,
        updatedAt: r.updatedAt,
      })),
    });
  })
);

const RepoParams = z.object({ owner: z.string().min(1), name: z.string().min(1) });

reposRouter.get(
  "/:owner/:name/reviews",
  asyncHandler(async (req, res) => {
    const { owner, name } = RepoParams.parse(req.params);
    const limit = Math.min(Number(req.query.limit ?? 20), 100);

    const repo = await prisma.repo.findUnique({
      where: { owner_name: { owner, name } },
      select: { id: true },
    });
    if (!repo) {
      res.json({ reviews: [] });
      return;
    }

    const reviews = await prisma.review.findMany({
      where: { repoId: repo.id },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        prNumber: true,
        prTitle: true,
        prUrl: true,
        status: true,
        createdAt: true,
        _count: {
          select: { findings: true },
        },
      },
    });

    res.json({ reviews });
  })
);
