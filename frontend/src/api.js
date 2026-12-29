const apiBase = import.meta.env.VITE_API_BASE_URL ?? "";

async function request(path, options) {
  const response = await fetch(`${apiBase}/api${path}`, {
    ...options,
    headers: {
      ...(options?.body ? { "Content-Type": "application/json" } : {}),
      ...options?.headers,
    },
  });

  let payload = null;
  if (response.status !== 204) {
    const responseText = await response.text();
    if (responseText) {
      try {
        payload = JSON.parse(responseText);
      } catch {
        throw new Error(`The API returned an invalid response (${response.status}).`);
      }
    }
  }

  if (!response.ok) {
    throw new Error(payload?.error?.message ?? `The API request failed (${response.status}).`);
  }
  return payload;
}

export async function getHealth() {
  return request("/health");
}

export async function getSettings() {
  return (await request("/assistant/settings")).settings;
}

export async function updateSettings(settings) {
  return (await request("/assistant/settings", {
    method: "PUT",
    body: JSON.stringify(settings),
  })).settings;
}

export async function getVoices() {
  return request("/voices");
}

export async function getActiveCall() {
  return request("/calls/active");
}

export async function getCalls(page = 1, limit = 10) {
  return request(`/calls?page=${page}&limit=${limit}`);
}

export async function getCallDetails(id) {
  return (await request(`/calls/${encodeURIComponent(id)}`)).call;
}

export async function createMockCall() {
  return (await request("/mock/calls", { method: "POST" })).call;
}

export async function sendMockTranscript(id, text) {
  return (await request(`/mock/calls/${encodeURIComponent(id)}/transcript`, {
    method: "POST",
    body: JSON.stringify({ text }),
  })).call;
}

export async function sendAudioTranscript(id, audio, language) {
  const response = await fetch(`${apiBase}/api/mock/calls/${encodeURIComponent(id)}/audio?language=${encodeURIComponent(language)}`, {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: audio,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.error?.message ?? `The API request failed (${response.status}).`);
  }
  return payload.call;
}

export async function synthesizeSpeech(text, voiceId, voiceMode) {
  const response = await fetch(`${apiBase}/api/speech/synthesize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voiceId, voiceMode }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error?.message ?? `The API request failed (${response.status}).`);
  }
  if (!response.headers.get("content-type")?.startsWith("audio/")) return null;
  return response.blob();
}

export async function answerCall(id) {
  return (await request(`/calls/${encodeURIComponent(id)}/answer`, { method: "POST" })).call;
}

export async function declineCall(id) {
  return (await request(`/calls/${encodeURIComponent(id)}/decline`, { method: "POST" })).call;
}

export async function endCall(id) {
  return (await request(`/calls/${encodeURIComponent(id)}/end`, { method: "POST" })).call;
}

export function subscribeToCallEvents() {
  return new EventSource(`${apiBase}/api/events`);
}
