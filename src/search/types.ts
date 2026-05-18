export interface SearchResult {
  title: string;
  url: string;
  content: string;
  raw_content?: string;
  score: number;
  published_date?: string;
  query: string;
}

export type SearchErrorKind = "auth" | "client" | "server" | "network" | "parse";

export class SearchError extends Error {
  constructor(
    public readonly kind: SearchErrorKind,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "SearchError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
