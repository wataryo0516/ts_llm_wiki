import { z } from "zod";

export const IngestPageSchema = z.object({
  path: z
    .string()
    .startsWith("wiki/")
    .refine((p) => !p.split("/").some((seg) => seg === ".."), {
      message: "path must not contain traversal segments",
    }),
  action: z.enum(["create", "update"]),
  title: z.string().min(1),
  kind: z.enum(["entity", "concept", "synthesis"]),
  summary: z.string().min(1),
  content: z.string().min(1),
  sources: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
});

export type IngestPage = z.infer<typeof IngestPageSchema>;

export const IngestPlanSchema = z.object({
  pages: z.array(IngestPageSchema).max(20, "Ingest plan exceeds hard limit of 20 page updates"),
  contradictions: z.array(z.string()),
});

export type IngestPlan = z.infer<typeof IngestPlanSchema>;

export const QueryResultSchema = z.object({
  answer: z.string().min(1),
  citations: z.array(z.string()),
  confidence: z.number().min(0).max(1),
});

export type QueryResult = z.infer<typeof QueryResultSchema>;

export const LintReportSchema = z.object({
  orphaned: z.array(z.string()),
  missing_concepts: z.array(z.string()),
  contradictions: z.array(z.string()),
  unsourced_syntheses: z.array(z.string()),
});

export type LintReport = z.infer<typeof LintReportSchema>;
