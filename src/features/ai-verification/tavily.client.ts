import { z } from "zod";
import type { SearchClient, SearchResult } from "./aiVerification.types.js";

const TAVILY_SEARCH_URL = "https://api.tavily.com/search";
const DEFAULT_TAVILY_TIMEOUT_MS = 10_000;
const MAX_TAVILY_QUERY_LENGTH = 350;
const DEFAULT_TAVILY_MAX_RESULTS = 5;

const tavilySearchResponseSchema = z.object({
  results: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      content: z.string()
    })
  )
});

export class TavilySearchClient implements SearchClient {
  constructor(
    private readonly apiKey = process.env.TAVILY_API_KEY?.trim() ?? "",
    private readonly timeoutMs = DEFAULT_TAVILY_TIMEOUT_MS,
    private readonly maxResults = DEFAULT_TAVILY_MAX_RESULTS
  ) {}

  async search(query: string): Promise<SearchResult[]> {
    if (!this.apiKey) {
      throw new Error("TAVILY_API_KEY is not configured");
    }

    const cleanQuery = query.trim().slice(0, MAX_TAVILY_QUERY_LENGTH);
    if (!cleanQuery) {
      return [];
    }

    let parsed: z.infer<typeof tavilySearchResponseSchema>;
    try {
      const response = await fetch(TAVILY_SEARCH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`
        },
        body: JSON.stringify({
          query: cleanQuery,
          search_depth: "basic",
          max_results: this.maxResults
        }),
        signal: AbortSignal.timeout(this.timeoutMs)
      });

      if (!response.ok) {
        throw new Error(`Tavily search failed with HTTP ${response.status}`);
      }

      const rawJson: unknown = await response.json();
      parsed = tavilySearchResponseSchema.parse(rawJson);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(msg.startsWith("[tavily]") ? msg : `[tavily] ${msg}`);
    }

    const results: SearchResult[] = [];
    for (const item of parsed.results) {
      const cleanUrl = item.url.trim();
      if (!cleanUrl) continue;

      let isHttpUrl = false;
      try {
        const parsedUrl = new URL(cleanUrl);
        isHttpUrl = parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:";
      } catch {
        isHttpUrl = false;
      }
      if (!isHttpUrl) continue;

      results.push({
        title: item.title.trim() || cleanUrl,
        url: cleanUrl,
        content: item.content.trim()
      });
    }

    return results;
  }
}
