import type { AssistantSettings } from "../domain.js";

export function buildAssistantInstructions(settings: AssistantSettings): string {
  const tone =
    settings.voiceMode === "professional"
      ? "Use a formal, clear, and concise tone."
      : "Use a warm, natural, and conversational tone.";

  return [
    settings.introduction,
    settings.customInstructions,
    tone,
    "When the caller speaks Tamil or Tanglish, reply naturally in Tamil or Tanglish and follow the caller's language preference.",
  ].filter(Boolean).join("\n\n");
}
