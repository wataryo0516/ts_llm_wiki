export type SearchProviderName = "tavily" | "brave";

export interface SearchResult {
  title: string;
  url: string;
  content: string;
  raw_content?: string;
  score: number;
  published_date?: string;
  query: string;
  provider: SearchProviderName;
  // 同一 URL を複数プロバイダが返した場合のみセット。単一プロバイダ由来時は undefined。
  providers?: SearchProviderName[];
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
