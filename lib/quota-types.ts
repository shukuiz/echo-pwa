type UnavailableQuota = { available: false; reason: string };
type AiStudioDay = { available: true; date: string; startsAt: number; resetAt: number; remainingMs: number };

export type QuotaStatus = "available" | "cooldown" | "exhausted" | "unavailable";
export type AiStudioPair = {
  account: string;
  requests: number;
  successes: number;
  observedLimit: number | null;
} & ({ status: "cooldown"; cooldownUntil: number; retryAt: number } | { status: Exclude<QuotaStatus, "cooldown"> });

export type AiStudioQuota = UnavailableQuota | (AiStudioDay & {
  requests: number;
  tokens: number;
  accountCount: number;
  availableAccountCount: number;
  accounts: {
    account: string; lastRequestAt: number; requests: number; tokens: number; modelsUsed: number;
    tier?: string | number; availableModelCount?: number;
  }[];
  models: { model: string; requests: number; accounts: AiStudioPair[] }[];
  unusedModelCount: number;
});

export type AiStudioModel = UnavailableQuota | (AiStudioDay & {
  model: string;
  requests: number;
  tokens: number;
  successRate: number | null;
  firstLimitedAt: number | null;
  accounts: AiStudioPair[];
  days: { date: string; requests: number; hitLimit: boolean }[];
});

export type CodexQuotaWindow = {
  name: string; usedPercent: number; windowDurationMins: number | null; resetsAt: number | null;
};
export type CodexQuota = {
  checkedAt: number;
  accounts: ({ label: string } & (UnavailableQuota | {
    available: true;
    rateLimits: { primary: CodexQuotaWindow | null; secondary: CodexQuotaWindow | null };
    planType: string | null;
    rateLimitReachedType: string | null;
  }))[];
};
