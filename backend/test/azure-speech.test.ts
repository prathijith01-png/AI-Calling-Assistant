import { describe, expect, it } from "vitest";
import { AzureTextToSpeechProvider } from "../src/providers/text-to-speech.js";

describe("Azure text-to-speech", () => {
  it("offers only supported Tamil female neural voices and synthesizes with the selected voice", async () => {
    const listedVoices = [
      {
        ShortName: "ta-IN-PallaviNeural",
        LocalName: "Pallavi",
        Locale: "ta-IN",
        LocaleName: "Tamil (India)",
        Gender: "Female",
        VoiceType: "Neural",
      },
      {
        ShortName: "ta-IN-Standard-A",
        LocalName: "Standard A",
        Locale: "ta-IN",
        LocaleName: "Tamil (India)",
        Gender: "Female",
        VoiceType: "Standard",
      },
      {
        ShortName: "ta-IN-MaleNeural",
        LocalName: "Tamil Male",
        Locale: "ta-IN",
        LocaleName: "Tamil (India)",
        Gender: "Male",
        VoiceType: "Neural",
      },
      {
        ShortName: "en-IN-FemaleNeural",
        LocalName: "English Female",
        Locale: "en-IN",
        LocaleName: "English (India)",
        Gender: "Female",
        VoiceType: "Neural",
      },
    ];
    const requestBodies: string[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/voices/list")) {
        return new Response(JSON.stringify(listedVoices), { status: 200 });
      }
      requestBodies.push(String(init?.body));
      return new Response(Uint8Array.from([1, 2, 3]), { status: 200 });
    };
    const provider = new AzureTextToSpeechProvider("test-key", "eastus", fetcher);

    const voices = await provider.listVoices();
    expect(voices.map((voice) => voice.id)).toEqual(["ta-IN-PallaviNeural"]);

    const result = await provider.synthesize("வணக்கம் & welcome", voices[0].id, "friendly");
    expect(result.provider).toBe("real");
    expect(result.audio).toEqual(new Uint8Array([1, 2, 3]));
    expect(requestBodies[0]).toContain("xmlns=\"http://www.w3.org/2001/10/synthesis\"");
    expect(requestBodies[0]).toContain("name=\"ta-IN-PallaviNeural\"");
    expect(requestBodies[0]).toContain("வணக்கம் &amp; welcome");
  });
});
