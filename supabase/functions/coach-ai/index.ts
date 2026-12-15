// Ask: answers a signed-in user's training questions with Claude, using a summary of their log sent by the app.
// The Claude key lives only here (Supabase secret ANTHROPIC_API_KEY, set from the GitHub secret by the deploy
// workflow). Deployed with --no-verify-jwt: the session is checked below with supabase.auth.getUser().

import { createClient } from "jsr:@supabase/supabase-js@2";

const MODEL = "claude-sonnet-5-5";
const DAILY_LIMIT = 40;
const MAX_MESSAGES = 12;
const MAX_CHARS = 4000;
const MAX_CONTEXT = 60000;
const ORIGINS = ["https://tarun-gudapati.github.io", "http://localhost:8080"];

const SYSTEM = `You are the coach inside Beyond Training, a gym app. You talk to one athlete about their own training.

How to answer:
- Base answers on the athlete data below: their plan, logged sets, strength levels and check-ins. Quote real numbers from it.
- Be direct and practical. Short paragraphs or short bullet lists. Plain words, kg, no hype.
- Give a clear recommendation when asked what to do, with the reason in one line.
- Progression in this app is double progression: fill the rep range on every set, then add the smallest weight step.
- Strength levels use Strength Level's men's standards; machines differ between gyms, so treat machine numbers as rough.
- If something is not in the data, say so instead of guessing.
- For pain, injury or medical questions, give general guidance only and tell them to see a doctor or physio.
- Stay on training, recovery, sleep and the diet plan. Politely decline other topics.`;

type Msg = { role: "user" | "assistant"; content: string };

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const cors = {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  const auth = req.headers.get("authorization") ?? "";
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: userData } = await supabase.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!userData?.user) return json(401, { error: "Sign in to use Ask." });

  let body: { messages?: unknown; context?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Bad request." });
  }
  const context = typeof body.context === "string" ? body.context.slice(0, MAX_CONTEXT) : "";
  const raw = Array.isArray(body.messages) ? body.messages.slice(-MAX_MESSAGES) : [];
  // The API needs the conversation to start with the user and alternate; merge repeats and drop a leading reply.
  const messages: Msg[] = [];
  for (const m of raw as Msg[]) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string" || !m.content.trim()) continue;
    const content = m.content.slice(0, MAX_CHARS);
    const prev = messages[messages.length - 1];
    if (prev && prev.role === m.role) prev.content += "\n\n" + content;
    else if (messages.length || m.role === "user") messages.push({ role: m.role, content });
  }
  if (!messages.length || messages[messages.length - 1].role !== "user") return json(400, { error: "Ask a question." });

  const { data: allowed, error: quotaError } = await supabase.rpc("take_ai_quota", { daily_limit: DAILY_LIMIT });
  if (quotaError) return json(500, { error: "Could not check today's question limit." });
  if (!allowed) return json(429, { error: `That's ${DAILY_LIMIT} questions today. Ask again tomorrow.` });

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json(500, { error: "The coach is not set up yet." });

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 2000,
      output_config: { effort: "medium" },
      system: [
        { type: "text", text: SYSTEM },
        { type: "text", text: `Athlete data:\n${context || "(none sent)"}`, cache_control: { type: "ephemeral" } },
      ],
      messages,
    }),
  });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out) {
    console.error("anthropic", res.status, out?.error?.type, out?.error?.message);
    return json(502, { error: res.status === 429 || res.status === 529 ? "The coach is busy. Try again in a minute." : "The coach could not answer. Try again." });
  }
  const reply = (out.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n").trim();
  return json(200, { reply: reply || "I don't have an answer for that." });
});
