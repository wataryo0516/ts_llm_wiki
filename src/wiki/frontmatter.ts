import matter from "gray-matter";
import { z } from "zod";

export const FrontmatterSchema = z.object({
  title: z.string(),
  kind: z.enum(["entity", "concept", "synthesis", "index", "log", "raw"]),
  created: z.string(),
  updated: z.string(),
  sources: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  summary: z.string().optional(),
});

export type Frontmatter = z.infer<typeof FrontmatterSchema>;

export function parseFrontmatter(raw: string): {
  matter: Record<string, unknown>;
  content: string;
} {
  const parsed = matter(raw);
  return {
    matter: parsed.data as Record<string, unknown>,
    content: parsed.content.trim(),
  };
}

export function validateFrontmatter(data: unknown): Frontmatter {
  return FrontmatterSchema.parse(data);
}

/** Serialize frontmatter + content to a stable Markdown string (keys sorted, LF ending). */
export function serializePage(fm: Record<string, unknown>, content: string): string {
  const sorted = Object.fromEntries(Object.entries(fm).sort(([a], [b]) => a.localeCompare(b)));
  const result = matter.stringify(content.trimStart(), sorted);
  return result.endsWith("\n") ? result : result + "\n";
}
