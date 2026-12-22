import type { JsonModel } from "@/lib/botPro/onboarding/jsonModel";
import { claudeJson } from "./claudeJson";

/** The learner's model. Tests set a fake here (the same seam as onboarding's JsonModel). */
let testModel: JsonModel | null = null;

export function setLearningModelForTests(model: JsonModel | null): void {
  testModel = model;
}

export function learningModelName(env: Record<string, string | undefined> = process.env): string {
  return (env.BOT_LEARN_MODEL || env.CLAUDE_STANDARD_MODEL || "").trim() || "claude-haiku-5-5";
}

/** Null when there is no key: the run is skipped, never failed. */
export function learningModel(env: Record<string, string | undefined> = process.env, opts: { maxTokens?: number } = {}): JsonModel | null {
  if (testModel) return testModel;
  const key = (env.ANTHROPIC_API_KEY || "").trim();
  return key ? claudeJson(key, learningModelName(env), opts) : null;
}
