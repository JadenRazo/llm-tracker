import type { Provider } from "@/lib/providers";
import type { ProviderAdapter } from "../types";
import { claudeAdapter } from "./claude";
import { geminiAdapter } from "./gemini";
import { openaiAdapter } from "./openai";

/** One adapter per provider. Adding a provider means adding one entry here. */
export const ADAPTERS: Record<Provider, ProviderAdapter> = { claude: claudeAdapter, openai: openaiAdapter, gemini: geminiAdapter };
