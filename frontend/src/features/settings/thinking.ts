import type { ProfileView } from "../../api/actions";

export type ThinkingLevel = NonNullable<ProfileView["thinking"]>;

export const THINKING_LABELS: Record<ThinkingLevel, string> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/** The four levels offered beside each default profile. */
export const THINKING_CHOICES: ReadonlyArray<{ id: ThinkingLevel; label: string }> = [
  { id: "off", label: THINKING_LABELS.off },
  { id: "low", label: THINKING_LABELS.low },
  { id: "medium", label: THINKING_LABELS.medium },
  { id: "high", label: THINKING_LABELS.high },
];

export const ALL_THINKING_LEVELS = Object.keys(THINKING_LABELS) as ThinkingLevel[];
