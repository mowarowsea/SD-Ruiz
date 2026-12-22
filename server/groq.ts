// Groq (LLM) に JSON で答えてもらう。推奨設定の読み取り (recommend.ts) と説明文の和訳 (translate.ts) で共通

export interface GroqConfig {
  apiKey: string | null;
  model: string;
}

/** 無料枠の上限で、待っても通らなかった */
export class GroqBusy extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 無料枠の上限 (429) なら、言われた秒数だけ待って retries 回までやり直す。maxWait 秒を超えて待つことになるなら giveUp に従う */
export async function groqJson(
  { apiKey, model }: GroqConfig,
  system: string,
  user: string,
  o: { retries: number; maxWait: number; /** true: maxWait を超える待ちなら待たずに諦める / false: maxWait だけ待ってやり直す */ giveUp: boolean },
): Promise<Record<string, unknown>> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        response_format: { type: "json_object" },
        temperature: 0,
        ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}),
      }),
      signal: AbortSignal.timeout(120_000),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after")) || 30;
      if (attempt < o.retries && !(o.giveUp && wait > o.maxWait)) {
        await sleep(Math.min(wait, o.maxWait) * 1000 + 500);
        continue;
      }
      throw new GroqBusy(`Groq 429: ${body.error?.message ?? ""}`);
    }
    if (!res.ok) throw new Error(`Groq ${res.status}: ${body.error?.message ?? ""}`);
    return JSON.parse(body.choices?.[0]?.message?.content ?? "{}");
  }
}
