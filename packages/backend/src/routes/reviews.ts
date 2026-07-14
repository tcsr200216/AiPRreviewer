import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { asyncHandler, HttpError } from "../middleware/error-handler.js";

export const reviewsRouter = Router();

const IdParam = z.object({ id: z.string().min(1) });

reviewsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const { id } = IdParam.parse(req.params);
    const review = await prisma.review.findUnique({
      where: { id },
      include: {
        repo: { select: { owner: true, name: true } },
        findings: {
          orderBy: [{ severity: "desc" }, { file: "asc" }, { line: "asc" }],
        },
      },
    });
    if (!review) throw new HttpError(404, "Review not found");
    res.json({ review });
  })
);
