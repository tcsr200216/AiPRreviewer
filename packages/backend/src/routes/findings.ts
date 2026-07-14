import { Router } from "express";
import { z } from "zod";
import { FindingStatus as PrismaFindingStatus } from "@prisma/client";
import { prisma } from "../db.js";
import { asyncHandler, HttpError } from "../middleware/error-handler.js";

export const findingsRouter = Router();

const IdParam = z.object({ id: z.string().min(1) });

const UpdateBody = z.object({
  status: z.enum([
    PrismaFindingStatus.APPROVED,
    PrismaFindingStatus.REJECTED,
    PrismaFindingStatus.ESCALATED,
    PrismaFindingStatus.PENDING,
  ]),
});

findingsRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const { id } = IdParam.parse(req.params);
    const { status } = UpdateBody.parse(req.body);

    try {
      const finding = await prisma.finding.update({
        where: { id },
        data: { status },
      });
      res.json({ finding });
    } catch (err) {
      // Prisma throws P2025 when the row is missing.
      if (
        err &&
        typeof err === "object" &&
        "code" in err &&
        (err as { code?: string }).code === "P2025"
      ) {
        throw new HttpError(404, "Finding not found");
      }
      throw err;
    }
  })
);
