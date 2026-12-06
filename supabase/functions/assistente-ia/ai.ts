// Camada de IA com fallback automático: Gemini → Groq → Cloudflare Workers AI.
// Sem dependências de Deno/npm: roda na Edge Function e nos testes em Node.
// Nenhuma chave aparece em logs, respostas ou no frontend.

export type ToolCall = { id: string; name: string; args: Record<string, unknown> };
export type Msg =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[]; raw?: unknown }
  | { role: "tool"; toolCallId: string; name: string; result: Record<string, unknown> };
export type ToolDef = { name: string; description: string; parameters: Record<string, any> };
export type ChatResult = { text: string; toolCalls: ToolCall[]; raw?: unknown };
export type EnvGet = (k: string) => string | undefined;
export type FetchFn = (url: string, init: any) => Promise<any>;
export type Attempt = { provider: string; ok: boolean; status?: number; kind?: string };

export type CallCtx = { system: string; messages: Msg[]; tools: ToolDef[]; env: EnvGet; fetchFn: FetchFn; timeoutMs: number };
export type Provider = { name: string; model: (env: EnvGet) => string; available: (env: EnvGet) => boolean; call: (c: CallCtx) => Promise<ChatResult> };

// kind: "retryable" (429/408/5xx/timeout/rede), "invalid" (resposta vazia/malformada),
// "config" (400/401/403/404/422 do PROVEDOR: chave, modelo ou formato incompatível).
// Falhas de autenticação do usuário e do banco nunca passam por aqui.
export class ProviderError extends Error {
  provider: string; status?: number; kind: "retryable" | "invalid" | "config";
  constructor(provider: string, kind: "retryable" | "invalid" | "config", message: string, status?: number) {
    super(message); this.provider = provider; this.kind = kind; this.status = status;
  }
}
export class AllProvidersFailed extends Error {
  attempts: Attempt[];
  constructor(attempts: Attempt[]) { super("Todos os provedores de IA falharam"); this.attempts = attempts; }
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const classify = (provider: string, status: number): ProviderError =>
  new ProviderError(provider, RETRYABLE.has(status) ? "retryable" : "config", `HTTP ${status}`, status);

async function postJson(provider: string, url: string, headers: Record<string, string>, body: unknown, c: CallCtx): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), c.timeoutMs);
  try {
    const r = await c.fetchFn(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) throw classify(provider, r.status);
    try { return await r.json(); } catch { throw new ProviderError(provider, "invalid", "JSON inválido"); }
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if ((e as any)?.name === "AbortError") throw new ProviderError(provider, "retryable", "timeout", 408);
    throw new ProviderError(provider, "retryable", "erro de conexão");
  } finally { clearTimeout(timer); }
}

// ---------- ferramentas: schema neutro (JSON Schema) ----------
const upper = (s: any): any => Array.isArray(s) ? s.map(upper)
  : s && typeof s === "object" ? Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === "type" && typeof v === "string" ? v.toUpperCase() : upper(v)])) : s;

// ---------- Gemini ----------
function toGemini(messages: Msg[]) {
  const out: any[] = [];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", parts: [{ text: m.content }] });
    else if (m.role === "assistant") {
      const raw = m.raw as any;
      if (raw?.gemini) out.push(raw.gemini);
      else {
        const parts: any[] = [];
        if (m.content) parts.push({ text: m.content });
        for (const t of m.toolCalls || []) parts.push({ functionCall: { name: t.name, args: t.args } });
        if (parts.length) out.push({ role: "model", parts });
      }
    } else {
      const part = { functionResponse: { name: m.name, response: m.result } };
      const last = out[out.length - 1];
      if (last?.role === "user" && last.parts.every((p: any) => p.functionResponse)) last.parts.push(part);
      else out.push({ role: "user", parts: [part] });
    }
  }
  while (out[0]?.role === "model") out.shift();
  return out;
}
export const gemini: Provider = {
  name: "gemini",
  model: e => e("GEMINI_MODEL") || "gemini-2.5-flash",
  available: e => !!e("GEMINI_API_KEY"),
  async call(c) {
    const body: any = { systemInstruction: { parts: [{ text: c.system }] }, contents: toGemini(c.messages) };
    if (c.tools.length) body.tools = [{ functionDeclarations: c.tools.map(t => ({ name: t.name, description: t.description, parameters: upper(t.parameters) })) }];
    const j = await postJson("gemini", `https://generativelanguage.googleapis.com/v1beta/models/${this.model(c.env)}:generateContent`,
      { "x-goog-api-key": c.env("GEMINI_API_KEY")! }, body, c);
    const cand = j?.candidates?.[0], parts: any[] = cand?.content?.parts || [];
    const text = parts.map(p => (typeof p.text === "string" && !p.thought ? p.text : "")).join("");
    const toolCalls: ToolCall[] = parts.filter(p => p.functionCall?.name)
      .map((p, i) => ({ id: `call_${i}`, name: p.functionCall.name, args: (p.functionCall.args && typeof p.functionCall.args === "object") ? p.functionCall.args : {} }));
    if (!text.trim() && !toolCalls.length) throw new ProviderError("gemini", "invalid", "resposta vazia");
    return { text, toolCalls, raw: { gemini: cand.content } };
  },
};

// ---------- OpenAI-compatível (Groq e Cloudflare) ----------
function toOpenAI(system: string, messages: Msg[]) {
  const out: any[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.content });
    else if (m.role === "assistant") {
      const o: any = { role: "assistant", content: m.content || null };
      if (m.toolCalls?.length) o.tool_calls = m.toolCalls.map(t => ({ id: t.id, type: "function", function: { name: t.name, arguments: JSON.stringify(t.args) } }));
      out.push(o);
    } else out.push({ role: "tool", tool_call_id: m.toolCallId, content: JSON.stringify(m.result) });
  }
  return out;
}
function parseOpenAI(provider: string, j: any): ChatResult {
  const msg = j?.choices?.[0]?.message;
  if (!msg) throw new ProviderError(provider, "invalid", "sem choices");
  const text = typeof msg.content === "string" ? msg.content : "";
  const toolCalls: ToolCall[] = [];
  for (const [i, t] of (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).entries()) {
    const name = t?.function?.name;
    if (!name) throw new ProviderError(provider, "invalid", "tool_call sem nome");
    let args: any = t.function.arguments ?? {};
    if (typeof args === "string") { try { args = args.trim() ? JSON.parse(args) : {}; } catch { throw new ProviderError(provider, "invalid", "argumentos não são JSON"); } }
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new ProviderError(provider, "invalid", "argumentos inválidos");
    toolCalls.push({ id: typeof t.id === "string" && t.id ? t.id : `call_${i}`, name, args });
  }
  if (!text.trim() && !toolCalls.length) throw new ProviderError(provider, "invalid", "resposta vazia");
  return { text, toolCalls };
}
const openAiTools = (tools: ToolDef[]) => tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));

export const groq: Provider = {
  name: "groq",
  // llama-3.3-70b-versatile foi descontinuado pela Groq (shutdown 16/08/2026). Substituto oficial recomendado:
  // openai/gpt-oss-120b (modelo de produção, com tool use). Pode ser sobrescrito por GROQ_MODEL.
  model: e => e("GROQ_MODEL") || "openai/gpt-oss-120b",
  available: e => !!e("GROQ_API_KEY"),
  async call(c) {
    const body: any = { model: this.model(c.env), messages: toOpenAI(c.system, c.messages), temperature: 0.3 };
    if (c.tools.length) { body.tools = openAiTools(c.tools); body.tool_choice = "auto"; }
    const j = await postJson("groq", "https://api.groq.com/openai/v1/chat/completions", { Authorization: `Bearer ${c.env("GROQ_API_KEY")}` }, body, c);
    return parseOpenAI("groq", j);
  },
};

export const cloudflare: Provider = {
  name: "cloudflare",
  model: e => e("CLOUDFLARE_MODEL") || "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  available: e => !!e("CLOUDFLARE_API_TOKEN") && !!e("CLOUDFLARE_ACCOUNT_ID"),
  async call(c) {
    const acc = encodeURIComponent(c.env("CLOUDFLARE_ACCOUNT_ID")!);
    const body: any = { model: this.model(c.env), messages: toOpenAI(c.system, c.messages), temperature: 0.3 };
    if (c.tools.length) body.tools = openAiTools(c.tools);
    const j = await postJson("cloudflare", `https://api.cloudflare.com/client/v4/accounts/${acc}/ai/v1/chat/completions`,
      { Authorization: `Bearer ${c.env("CLOUDFLARE_API_TOKEN")}` }, body, c);
    return parseOpenAI("cloudflare", j);
  },
};

export const DEFAULT_PROVIDERS: Provider[] = [gemini, groq, cloudflare]; // ordem de prioridade

// ---------- orquestração ----------
export type RunOpts = {
  system: string; messages: Msg[]; tools: ToolDef[]; env: EnvGet;
  execTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  fetchFn?: FetchFn; providers?: Provider[];
  maxRounds?: number; timeoutMs?: number; deadlineMs?: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
};
export type RunResult = { text: string; provider: string; attempts: Attempt[]; rounds: number };

export function hasAnyProvider(env: EnvGet, providers: Provider[] = DEFAULT_PROVIDERS) { return providers.some(p => p.available(env)); }

export async function runAssistant(o: RunOpts): Promise<RunResult> {
  const providers = (o.providers || DEFAULT_PROVIDERS).filter(p => p.available(o.env));
  const fetchFn = o.fetchFn || ((u, i) => fetch(u, i));
  const maxRounds = o.maxRounds ?? 5, timeoutMs = o.timeoutMs ?? 18000, deadline = Date.now() + (o.deadlineMs ?? 110000);
  const log = o.log || (() => {});
  const messages = [...o.messages];
  const attempts: Attempt[] = [], failed = new Set<string>(); // provedor que falhou não é reutilizado na mesma requisição
  let lastText = "", last = "";

  const chat = async (tools: ToolDef[]): Promise<ChatResult & { provider: string }> => {
    for (const p of providers) {
      if (failed.has(p.name)) continue;
      const left = deadline - Date.now();
      if (left < 2000) break;
      try {
        const r = await p.call({ system: o.system, messages, tools, env: o.env, fetchFn, timeoutMs: Math.min(timeoutMs, left) });
        attempts.push({ provider: p.name, ok: true });
        return { ...r, provider: p.name };
      } catch (e) {
        const pe = e instanceof ProviderError ? e : new ProviderError(p.name, "invalid", "erro inesperado");
        failed.add(p.name);
        attempts.push({ provider: p.name, ok: false, status: pe.status, kind: pe.kind });
        log(`provedor ${p.name} falhou`, { kind: pe.kind, status: pe.status, motivo: pe.message }); // sem chaves, sem conteúdo
      }
    }
    throw new AllProvidersFailed(attempts);
  };

  for (let round = 0; round <= maxRounds; round++) {
    const r = await chat(round < maxRounds ? o.tools : []);
    last = r.provider; if (r.text.trim()) lastText = r.text;
    if (!r.toolCalls.length) return { text: r.text, provider: last, attempts, rounds: round };
    if (round === maxRounds) break;
    messages.push({ role: "assistant", content: r.text, toolCalls: r.toolCalls, raw: r.raw });
    for (const t of r.toolCalls) {
      let result: Record<string, unknown>;
      try { result = await o.execTool(t.name, t.args); } catch { result = { erro: "Falha ao executar a ferramenta." }; }
      messages.push({ role: "tool", toolCallId: t.id, name: t.name, result });
    }
  }
  return { text: lastText, provider: last, attempts, rounds: maxRounds };
}
