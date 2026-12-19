// TRB AI team, running inside TRB's own system (not ChatGPT).
// Every job writes proof to trb_ai_work_log. Anything public (posts, outreach) goes to trb_approvals first.
//   zara  - daily market research (web search) + up to 5 real prospect businesses saved as leads
//   amara - one social post draft a day, built to earn views, likes and follows
//   maya  - first-message drafts for new leads, for approval
//   ada   - client follow-through: overdue invoices, late documents, onboarding, referrals (no AI key needed)
//   nani  - 7am brief for Nancy (works even without the AI key), emailed when email is connected
//   instructions - acts on instructions typed to any AI employee in the portal
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

const MODEL = "claude-sonnet-4-5";
const SITE = "https://residentbookkeeper.com";
const MARKETS = ["Nigeria", "United States", "United Kingdom", "Canada", "Australia"];
const SERVICES = "monthly bookkeeping and bank reconciliation, catch-up/clean-up bookkeeping, management accounts and financial reports, payroll support, TRB Books Lite (an AI-run monthly bookkeeping plan for small Nigerian businesses, freelancers and content creators: upload bank statements, get reports), and personal bookkeeping for business owners, executives, freelancers and content creators worldwide (personal and household accounts, income from several platforms, tax-ready records)";
// Approved price list (matches the website). Plans: Essentials up to 150 transactions/2 accounts; Growth up to 400/5; Premium up to 800/10; over that is a custom quote.
const PRICES = "APPROVED PRICES (quote only these; final price is confirmed in writing after a free Books Health Check). Nigeria: Books Lite ₦100,000 a year (2 accounts, 100 transactions a month); Essentials ₦150,000/month; Growth ₦300,000/month; Premium ₦550,000/month; Catch-up ₦100,000 per month of records; Clean-up from ₦250,000. United States: Essentials $299, Growth $499, Premium $849 a month; Catch-up $199 per month of records; Clean-up from $499. United Kingdom: Essentials £229, Growth £399, Premium £679 a month; Catch-up £159 per month; Clean-up from £399. Canada: Essentials C$399, Growth C$679, Premium C$1,149 a month; Catch-up C$269 per month; Clean-up from C$679. Australia: Essentials A$449, Growth A$749, Premium A$1,279 a month; Catch-up A$299 per month; Clean-up from A$749. Plan limits: Essentials up to 150 transactions and 2 bank or card accounts; Growth up to 400 and 5; Premium up to 800 and 10; above that is a custom quote. Never invent discounts or other prices.";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-trb-cron", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const today = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // Lagos date

class NeedsKey extends Error {}
async function claude(body: Record<string, unknown>) {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new NeedsKey("The AI key (ANTHROPIC_API_KEY) is not set in Supabase Edge Function secrets yet.");
  const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: MODEL, ...body }) });
  const data = await res.json();
  if (!res.ok) throw new Error(`AI service error ${res.status}: ${data?.error?.message || "unknown"}`);
  return data;
}
async function claudeTool(system: string, text: string, tool: any, max_tokens = 4000) {
  const data = await claude({ max_tokens, system, tools: [tool], tool_choice: { type: "tool", name: tool.name }, messages: [{ role: "user", content: text }] });
  const use = (data.content || []).find((c: any) => c.type === "tool_use");
  if (!use) throw new Error("AI did not return a structured answer.");
  return use.input;
}
async function aiTool(system: string, input: string, tool: any, max_tokens = 4000) {
  if (!useGemini()) return await claudeTool(system, input, tool, max_tokens);
  const prompt = "Return exactly one valid JSON object matching this schema. Do not use markdown fences or add commentary.\nSchema: " + JSON.stringify(tool.input_schema) + "\nInput data: " + input;
  const raw = await gemini(system, prompt, false);
  return lastJson(raw);
}
// Gemini free-tier usage is restricted to public prospect/content context and aggregated operational counts. Never send client bank statements or confidential financial records to a free-tier model.
// Google's free tier terms say not to send sensitive, confidential or personal information, so no client data goes here.
function geminiKey() { return Deno.env.get("GEMINI_API_KEY") || Deno.env.get("GOOGLE_API_KEY") || ""; }
function useGemini() { return !Deno.env.get("ANTHROPIC_API_KEY") && !!geminiKey(); }
async function gemini(system: string, prompt: string, search = false, images: { mime: string; data: string }[] = [], modelOverride?: string) {
  const key = geminiKey();
  if (!key) throw new NeedsKey("No AI key is set (ANTHROPIC_API_KEY or GEMINI_API_KEY).");
  const pick = modelOverride || Deno.env.get("GEMINI_MODEL") || "gemini-flash-lite-latest";
  // Free-tier models are often busy (503): try each model up to twice.
  const models = modelOverride ? [modelOverride, modelOverride] : [pick, "gemini-3.5-flash-lite", pick, "gemini-3.5-flash-lite"];
  let last = "";
  for (const model of models) {
    const body: Record<string, unknown> = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [...images.map((i) => ({ inline_data: { mime_type: i.mime, data: i.data } })), { text: prompt }] }], generationConfig: { temperature: 0.8, maxOutputTokens: 8192 } };
    if (search) body.tools = [{ google_search: {} }];
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body), signal: AbortSignal.timeout(images.length ? 60000 : 45000) }).catch((e) => new Response(JSON.stringify({ error: { message: "timed out or unreachable: " + String(e) } }), { status: 503 }));
    const data = await res.json().catch(() => ({}));
    if (res.ok) return ((data?.candidates?.[0]?.content?.parts) || []).map((p: any) => p.text || "").join("\n");
    last = `Gemini error ${res.status}: ${data?.error?.message || "unknown"}`;
    if (![404, 429, 500, 503].includes(res.status)) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(last);
}
async function tavilySearch(query: string, depth = "advanced", timeRange = "") {
  const key = Deno.env.get("TAVILY_API_KEY");
  if (!key) throw new NeedsKey("TAVILY_API_KEY is not configured. Add a free Tavily API key in Supabase Edge Function secrets; the free Researcher plan includes 1,000 search credits/month with no credit card.");
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: key, query, topic: "general", search_depth: depth, max_results: 5, include_answer: false, include_raw_content: false, ...(timeRange ? { time_range: timeRange } : {}) })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("Tavily search failed " + res.status + ": " + (data?.detail || data?.message || "unknown"));
  return Array.isArray(data.results) ? data.results : [];
}

function lastJson(text: string) {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  for (const b of blocks.reverse()) { try { return JSON.parse(b); } catch { /* next */ } }
  const i = text.indexOf("{"), j = text.lastIndexOf("}");
  return JSON.parse(text.slice(i, j + 1));
}

async function ownerId(admin: SupabaseClient) {
  const { data } = await admin.from("profile").select("owner_id,email,business_name").order("updated_at", { ascending: false }).limit(1).single();
  return data;
}
async function log(admin: SupabaseClient, owner: string, employee_id: string, job: string, status: string, summary: string, proof: unknown = {}) {
  await admin.from("trb_ai_work_log").insert({ owner_id: owner, employee_id, job, status, summary, proof });
}
async function resendKey(admin: SupabaseClient): Promise<string | null> {
  const env = Deno.env.get("RESEND_API_KEY");
  if (env) return env;
  const { data } = await admin.from("trb_internal_secrets").select("value").eq("name", "resend_api_key").maybeSingle();
  return data?.value || null;
}
type Attachment = { filename: string; content: string };
const SENDER: Record<string, string> = { ada: "Ada", nani: "Nani", zara: "Zara", amara: "Amara", maya: "Maya", nora: "Nora" };
const EMPLOYEE_ROLES: Record<string, string> = {
  ada: "Client Operations Manager",
  amara: "Social Media & Growth Manager",
  maya: "Sales & Client Acquisition Manager",
  nani: "AI Business Assistant & Performance Intelligence",
  nora: "AI Bookkeeping Assistant",
  zara: "Research & Business Development Manager"
};
function withEmployeeSignature(employeeId: string, body: string) {
  const name = SENDER[employeeId] || "";
  const role = EMPLOYEE_ROLES[employeeId] || "";
  if (!name || !role) return body.trim();
  let clean = body.trim()
    .replace(/\n*\s*(?:Warm regards,?|Warmly Regards,?)\s*\n[\s\S]*$/i, "")
    .replace(/\n*\s*(?:Nancy Bello|Nancy|Maya|Ada|Amara Okafor|Amara|Zara|Nani|Nora)\s*\n(?:[^\n]*\n)?The Resident Bookkeeper(?: \(TRB\))?\s*$/i, "");
  return clean.trim() + "\n\nWarm regards,\n" + name + "\n" + role + "\nThe Resident Bookkeeper";
}
// All AI team emails go out from info@residentbookkeeper.com; replies come back to info@.
async function sendEmail(admin: SupabaseClient, msg: { to: string; subject: string; text: string; html?: string; from?: string; reply_to?: string; cc?: string[]; attachments?: Attachment[]; employee_id?: string }) {
  const key = await resendKey(admin);
  if (!key) throw new Error("Email is not connected yet (no Resend key).");
  const finalText = msg.employee_id ? withEmployeeSignature(msg.employee_id, msg.text) : msg.text;
  const payload: Record<string, unknown> = { from: msg.from || "The Resident Bookkeeper <info@residentbookkeeper.com>", to: [msg.to], reply_to: msg.reply_to || "info@residentbookkeeper.com", subject: msg.subject, text: finalText, html: msg.html };
  if (msg.cc?.length) payload.cc = msg.cc;
  if (msg.attachments?.length) payload.attachments = msg.attachments;
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Email failed: ${r.status} ${out?.message || JSON.stringify(out)}`);
  return out?.id as string;
}
async function config(admin: SupabaseClient) {
  const { data } = await admin.from("trb_growth_config").select("monthly_client_target,target_markets,organic_only").eq("id", true).maybeSingle();
  return { target: data?.monthly_client_target || 10, markets: data?.target_markets || MARKETS };
}

// ---------- Zara: research + prospects ----------
// ---------- Zara: businesses actively hiring a bookkeeper (Nancy, 22 Nov 2026) ----------
// Job posts on LinkedIn, Upwork, Indeed and local job boards. Each becomes a lead so Maya can suggest outsourcing to TRB instead.
async function zaraHiring(admin: SupabaseClient, owner: string, known: string[]) {
  const since = new Date(Date.now() - 120 * 864e5).toISOString();
  const { data: prev } = await admin.from("leads").select("notes").eq("owner_id", owner).like("source", "Hiring a bookkeeper%").gte("created_at", since).limit(500);
  const seen = new Set<string>();
  for (const l of prev || []) for (const u of String(l.notes || "").match(/https?:\/\/\S+/g) || []) seen.add(u.replace(/[).,]+$/, ""));
  const queries = [
    "site:linkedin.com/jobs bookkeeper Lagos OR Abuja OR Nigeria",
    "site:linkedin.com/posts hiring bookkeeper OR \"accounts officer\" small business",
    "site:upwork.com/freelance-jobs bookkeeping monthly bank reconciliation QuickBooks",
    "site:jobberman.com OR site:myjobmag.com OR site:hotnigerianjobs.com bookkeeper OR \"accounts assistant\"",
    "site:indeed.com OR site:uk.indeed.com OR site:ca.indeed.com part-time bookkeeper small business",
    "site:seek.com.au OR site:reed.co.uk part-time bookkeeper small business",
  ];
  // Places where people ask to HIRE bookkeeping help (rotated, 4 a day, to stay inside the free search quota).
  const requestQueries = [
    "\"looking for a bookkeeper\" small business 2026",
    "\"need a bookkeeper\" OR \"recommend a bookkeeper\" small business owner",
    "site:freelancer.com/projects bookkeeping OR \"bank reconciliation\" OR quickbooks",
    "site:peopleperhour.com/freelance-jobs bookkeeping OR bookkeeper",
    "site:guru.com/d/jobs bookkeeping OR bookkeeper",
    "site:fiverr.com/community bookkeeper OR bookkeeping \"looking for\"",
    "site:facebook.com/groups \"need a bookkeeper\" OR \"looking for a bookkeeper\" OR \"recommend an accountant\"",
    "site:x.com OR site:twitter.com \"need a bookkeeper\" OR \"looking for a bookkeeper\"",
    "site:nairaland.com \"need an accountant\" OR \"need a bookkeeper\" OR \"accountant for my business\"",
    "site:quora.com \"looking for a bookkeeper\" OR \"hire a bookkeeper\" small business",
    "site:craigslist.org bookkeeper gig OR \"bookkeeping help\" small business",
    "site:jiji.ng bookkeeper OR accountant wanted",
  ];
  const dayNo = Math.floor(Date.now() / 864e5);
  for (let i = 0; i < 4; i++) queries.push(requestQueries[(dayNo * 4 + i) % requestQueries.length]);
  const batches = await Promise.all(queries.map((q) => tavilySearch(q, "basic", "month").catch(() => [])));
  const evidence = batches.flat().filter((r: any) => r?.url && !seen.has(r.url) && !/\/(q-|jobs\.html|search|freelance-jobs\/?$)/i.test(r.url)).slice(0, 40).map((r: any) => ({ title: r.title, url: r.url, content: String(r.content || "").slice(0, 900), published_date: r.published_date || null }));
  if (!evidence.length) return [];
  const system = `You are Zara, Research & Business Development Manager at The Resident Bookkeeper (TRB), a remote bookkeeping firm. Today is ${today()}. Use ONLY the supplied search evidence; never invent companies, people, emails or links.`;
  const prompt = `From these search results, pick up to 8 RECENT posts where a small or mid-sized business, a freelance-platform client (Upwork, Freelancer, PeoplePerHour, Guru, Fiverr), or a business owner in a group, forum or social post is looking for a bookkeeper, accounts assistant, accounts officer or part-time/freelance bookkeeping help. Only real requests to hire someone: skip articles, adverts, directories and people offering their own bookkeeping services. Skip recruitment agencies hiring for someone else, large corporates, banks, government bodies, and senior roles (CFO, finance director, finance manager). Skip anything clearly older than 60 days. Skip these known businesses: ${known.slice(0, 150).join("; ") || "none"}.
Reply with ONE fenced json block: {"hiring":[{"name":"company name, or 'Upwork client' if not named","platform":"LinkedIn | Upwork | Indeed | Jobberman | MyJobMag | Seek | Reed | Freelancer | PeoplePerHour | Guru | Fiverr | Facebook | X | Nairaland | Quora | Craigslist | Jiji | Google | Other","country":"","business_type":"","role":"job title as posted","job_url":"the URL of that exact post, copied exactly from the results (never a search or listing page)","company_website":"only if shown","public_email":"only if shown in the post","summary":"what they need: tasks, hours, software, start date, budget if shown"}]}
SEARCH RESULTS:\n${JSON.stringify(evidence)}`;
  const out = await aiJson(system, prompt);
  const allowed = new Set(evidence.map((e: any) => e.url));
  const added: any[] = [];
  for (const h of (out.hiring || []).slice(0, 8)) {
    const url = String(h.job_url || "").trim();
    if (!allowed.has(url) || seen.has(url)) continue;
    const platform = String(h.platform || "Other").slice(0, 30);
    const name = (String(h.name || "").trim() && !/^upwork client$/i.test(String(h.name).trim()) ? String(h.name).trim() : `${platform} client: ${String(h.role || "bookkeeper").slice(0, 60)}`);
    if (known.includes(name.toLowerCase())) continue;
    const { data: lead, error } = await admin.from("leads").insert({
      owner_id: owner, name, business_type: h.business_type || null, country: h.country || null,
      source: `Hiring a bookkeeper — ${platform}`, stage: "Prospect", email: h.public_email || null, phone: null,
      notes: `Hiring post: ${h.role || "bookkeeper"} on ${platform}\nJob post: ${url}\nWhat they need: ${h.summary || ""}\nCompany website: ${h.company_website || ""}\nAdded by Zara on ${today()}.`,
    }).select("id,name").single();
    if (!error && lead) { added.push({ id: lead.id, name: lead.name, platform, url }); known.push(name.toLowerCase()); seen.add(url); }
  }
  return added;
}

// ---------- Zara: find a decision-maker and a public business contact for leads without one (Nancy, 22 Nov 2026) ----------
// Only details the business itself has published (its website, official pages, its job post or press about it).
// Never guesses email patterns and never uses personal social profiles' private details.
async function enrichContacts(admin: SupabaseClient, owner: string, ids: string[]) {
  if (!ids.length) return [];
  const { data: rows } = await admin.from("leads").select("id,name,country,business_type,email,phone,notes").in("id", ids);
  const found: any[] = [];
  for (const l of (rows || []).filter((r: any) => !r.email && !r.phone && !/^\S+ client:/i.test(r.name) && !/Private individual/i.test(String(r.notes || ""))).slice(0, 6)) {
    const web = String(l.notes || "").match(/(?:Website|Company website):\s*(https?:\/\/\S+)/i)?.[1] || "";
    const host = web && !/facebook|instagram|linkedin|upwork|indeed|jobberman|myjobmag|thesun|news/i.test(web) ? web.replace(/^https?:\/\//, "").split("/")[0] : "";
    const qs = [
      `"${l.name}" ${l.country || ""} contact email phone${host ? " " + host : ""}`,
      `"${l.name}" ${l.country || ""} founder OR CEO OR "managing director" OR "finance manager" OR "hiring manager"`,
    ];
    const ev = (await Promise.all(qs.map((q) => tavilySearch(q, "basic").catch(() => [])))).flat().slice(0, 10)
      .map((r: any) => ({ title: r.title, url: r.url, content: String(r.content || "").slice(0, 800) }));
    if (!ev.length) continue;
    let c: any = {};
    try {
      c = await aiJson(`You extract public business contact details for ${l.name} (${l.business_type || ""}, ${l.country || ""}). Use ONLY the supplied search results. Only accept an email or phone that the results clearly show belongs to ${l.name} itself (its website, official page, its job post or a news article about it). Never guess or construct an email address. Never use details of a different company with a similar name.`,
        `Reply with ONE fenced json block: {"contact_name":"decision-maker's name or empty","contact_title":"CEO / founder / managing director / finance or hiring manager, or empty","email":"public business email or empty","phone":"public business phone or WhatsApp or empty","source_url":"URL copied exactly from the results where you found them"}\nRESULTS:\n${JSON.stringify(ev)}`);
    } catch { continue; }
    const okUrl = ev.some((e: any) => e.url === c.source_url);
    const email = okUrl && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(c.email || "").trim()) ? String(c.email).trim() : null;
    const phone = okUrl && String(c.phone || "").replace(/\D/g, "").length >= 8 ? String(c.phone).trim() : null;
    const person = okUrl && c.contact_name ? `${String(c.contact_name).slice(0, 80)}${c.contact_title ? " (" + String(c.contact_title).slice(0, 60) + ")" : ""}` : "";
    if (!email && !phone && !person) continue;
    await admin.from("leads").update({ email, phone, notes: `${l.notes || ""}\nContact person: ${person || "not found"}\nContact found by Zara at: ${c.source_url}` }).eq("id", l.id);
    found.push({ id: l.id, name: l.name, person, email: !!email, phone: !!phone });
  }
  return found;
}

// ---------- Zara: people asking for help with their own finances (Nancy, 22 Nov 2026) ----------
// Business owners/executives wanting personal bookkeeping, freelancers and content creators, worldwide.
// Private individuals: only people who PUBLICLY asked for this help are saved, and only with the post link.
// Their personal contact details are never looked up; Maya replies on the platform where they asked.
async function zaraPersonal(admin: SupabaseClient, owner: string) {
  const since = new Date(Date.now() - 120 * 864e5).toISOString();
  const { data: prev } = await admin.from("leads").select("notes").eq("owner_id", owner).like("source", "Personal bookkeeping request%").gte("created_at", since).limit(500);
  const seen = new Set<string>();
  for (const l of prev || []) for (const u of String(l.notes || "").match(/https?:\/\/\S+/g) || []) seen.add(u.replace(/[).,]+$/, ""));
  const queries = [
    "site:reddit.com freelancer need a bookkeeper OR \"recommend an accountant\" self-employed income tracking",
    "site:reddit.com content creator OR YouTuber OR influencer bookkeeping taxes help need accountant",
    "site:upwork.com/freelance-jobs personal bookkeeping OR \"personal finances\" OR \"household bookkeeping\"",
    "\"personal bookkeeper\" OR \"personal bookkeeping\" business owner OR executive looking for help",
    "site:nairaland.com freelancer OR \"content creator\" OR influencer accountant bookkeeping tax records",
  ];
  const batches = await Promise.all(queries.map((q) => tavilySearch(q, "basic", "month").catch(() => [])));
  const evidence = batches.flat().filter((r: any) => r?.url && !seen.has(r.url)).slice(0, 25).map((r: any) => ({ title: r.title, url: r.url, content: String(r.content || "").slice(0, 900), published_date: r.published_date || null }));
  if (!evidence.length) return [];
  const out = await aiJson(`You are Zara, Research & Business Development Manager at The Resident Bookkeeper. Today is ${today()}. Use ONLY the supplied search results; never invent people, posts or links.`,
    `Pick up to 5 RECENT public posts where a person is ASKING for help with their own bookkeeping or personal finances: a business owner or executive wanting personal or household bookkeeping, a freelancer, or a content creator/YouTuber/influencer (any country). Only real requests for help or recommendations (not articles, adverts or people offering services). Not business job posts for finance staff (finance director, accountant for a company): those are not personal requests. Skip anything clearly older than 60 days.
Reply with ONE fenced json block: {"people":[{"label":"their public username or 'Reddit user' style label (never guess a real name)","who":"business owner | executive | freelancer | content creator","platform":"Reddit | Upwork | Nairaland | X | Other","country":"if stated, else empty","post_url":"URL copied exactly from the results","need":"what they asked for, in one or two lines"}]}
SEARCH RESULTS:\n${JSON.stringify(evidence)}`);
  const allowed = new Set(evidence.map((e: any) => e.url));
  const added: any[] = [];
  for (const h of (out.people || []).slice(0, 5)) {
    const url = String(h.post_url || "").trim();
    if (!allowed.has(url) || seen.has(url)) continue;
    const platform = String(h.platform || "Other").slice(0, 30);
    const name = `${platform} ${String(h.who || "person").slice(0, 30)}: ${String(h.label || "").slice(0, 40) || String(h.need || "").slice(0, 40)}`;
    const { data: lead, error } = await admin.from("leads").insert({
      owner_id: owner, name, business_type: `Personal finances (${h.who || "individual"})`, country: h.country || null,
      source: `Personal bookkeeping request — ${platform}`, stage: "Prospect", email: null, phone: null,
      notes: `Public request on ${platform}\nPost: ${url}\nWhat they asked: ${h.need || ""}\nPrivate individual: reply on the platform only; do not look up personal contact details.\nAdded by Zara on ${today()}.`,
    }).select("id,name").single();
    if (!error && lead) { added.push({ id: lead.id, name: lead.name, platform, url }); seen.add(url); }
  }
  return added;
}

async function zara(admin: SupabaseClient, owner: string, focus = "") {
  const { target, markets } = await config(admin);
  const { data: existing } = await admin.from("leads").select("name").eq("owner_id", owner).order("created_at", { ascending: false }).limit(300);
  const known = (existing || []).map((l: any) => String(l.name || "").toLowerCase()).filter(Boolean);
  const system = `You are Zara, Research & Business Development Manager at The Resident Bookkeeper (TRB), a remote bookkeeping firm (${SITE}).
TRB sells: ${SERVICES}. Markets: ${markets.join(", ")}. Target: ${target} new clients a month, organic only (no paid ads).
Today is ${today()}. Use web search. Be factual: every item must come from a page you actually found, with its URL. Never invent businesses, people, emails or phone numbers.`;
  const ask = `${focus ? `Instruction from Nancy: ${focus}\n\n` : ""}Do today's research and reply with ONE fenced json block:
{"opportunities":[{"market":"","headline":"","why_it_matters":"","angle_for_trb":"","source_url":""}],
 "prospects":[{"name":"","country":"","business_type":"","why_they_need_us":"","website":"","public_email":"","public_phone":"","source_url":"","active_request":false}],
 "content_ideas":["..."]}
Rules: 3 opportunities (deadlines, rule changes, programmes, events that create bookkeeping demand in our markets this month). Prioritise active public recommendation requests such as "recommend a bookkeeper", "need payroll", "looking for an accountant" and similar. Set active_request=true ONLY when the supplied source is an actual public request, not a general article or business directory.
Aim for 5 prospects (at least 3 whenever the evidence names suitable businesses): real, NAMED small or mid-sized BUSINESSES (roughly 2 to 200 staff; skip big chains with their own finance department, listed companies, government bodies and companies that raised large investment rounds) (not individuals) found in the evidence, with their own website or listing, that plausibly need bookkeeping now because they are opening, expanding, adding branches, winning grants or hiring finance help (e.g. new SMEs, grant/competition participants, businesses hiring an accountant, MTD-affected UK sole traders' firms, Nigerian SMEs). Give public_email/public_phone ONLY if published on the business's own site or listing, else "". Skip these existing leads: ${known.slice(0, 120).join("; ") || "none"}.
3 content ideas for Amara's social posts based on the opportunities.`;
  let text: string;
  if (useGemini()) {
    // Named businesses that are growing right now (new branches, openings, grants) produce real leads for Maya;
    // "recommend a bookkeeper" posts rarely name a business, so they are only one of the searches.
    const ym = new Date().toLocaleString("en-GB", { month: "long", year: "numeric" });
    const queries = [
      `new restaurant OR store OR clinic opens Lagos OR Abuja OR Port Harcourt ${ym}`,
      `Nigerian SME grant OR accelerator winners announced ${ym} businesses`,
      `independent business opens second location ${ym} UK OR "United Kingdom"`,
      `small business expands new location ${ym} United States OR Canada OR Australia local news`,
      "site:reddit.com small business need a bookkeeper accountant payroll 2026",
      "small business hiring bookkeeper accountant outsourced finance support " + ym
    ];
    const batches = await Promise.all(queries.map((q) => tavilySearch(q, "basic", "month").catch(() => [])));
    const evidence = batches.flat().slice(0, 25).map((r: any) => ({ title: r.title, url: r.url, content: String(r.content || "").slice(0, 1200), published_date: r.published_date || null }));
    const groundedAsk = ask + "\n\nLIVE SEARCH EVIDENCE (use only these results; cite exact URLs; distinguish active public recommendation requests from general articles; do not invent posting dates or intent):\n" + JSON.stringify(evidence);
    text = await gemini(system.replace("Use web search.", "Use only the supplied live search evidence; do not invent sources."), groundedAsk, false);
  }
  else {
    const data = await claude({ max_tokens: 6000, system, messages: [{ role: "user", content: ask }], tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 6 }] });
    text = (data.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
  }
  const out = lastJson(text);
  const added: any[] = [];
  for (const p of (out.prospects || []).slice(0, 5)) {
    const name = String(p.name || "").trim();
    if (!name || known.includes(name.toLowerCase()) || !(p.website || p.source_url)) continue;
    const { data: lead, error } = await admin.from("leads").insert({
      owner_id: owner, name, business_type: p.business_type || null, country: p.country || null, source: p.active_request ? "Social Recommendation / Active Request" : "Zara research", stage: "Prospect",
      email: p.public_email || null, phone: p.public_phone || null,
      notes: `Why: ${p.why_they_need_us || ""}\nWebsite: ${p.website || ""}\nFound at: ${p.source_url || ""}\nAdded by Zara on ${today()}.`,
    }).select("id,name").single();
    if (!error && lead) { added.push({ id: lead.id, name: lead.name, url: p.website || p.source_url }); known.push(name.toLowerCase()); }
  }
  let hiring: any[] = [], contacts: any[] = [];
  try { hiring = await zaraHiring(admin, owner, known); } catch (e) { if (e instanceof NeedsKey) throw e; console.log("hiring search failed", (e as Error).message); }
  let personal: any[] = [];
  try { personal = await zaraPersonal(admin, owner); } catch (e) { if (e instanceof NeedsKey) throw e; console.log("personal search failed", (e as Error).message); }
  try { contacts = await enrichContacts(admin, owner, [...added, ...hiring].map((x: any) => x.id)); } catch (e) { if (e instanceof NeedsKey) throw e; console.log("contact lookup failed", (e as Error).message); }
  const summary = `Research done: ${(out.opportunities || []).length} opportunities, ${added.length} new prospect(s) and ${hiring.length} business(es) hiring a bookkeeper and ${personal.length} person(s) asking for personal bookkeeping saved as leads; contacts found for ${contacts.length}.`;
  await log(admin, owner, "zara", "daily_research", "done", summary, { opportunities: out.opportunities || [], content_ideas: out.content_ideas || [], prospects_added: added, hiring_added: hiring, personal_added: personal, contacts_found: contacts });
  return summary;
}

// ---------- Amara: the daily social content plan (3 posts a day, for approval) ----------
// Follows Nancy's content rules, checks the content history so nothing repeats, writes the comment answer for
// interactive posts, and writes one post a day around a Manus visual Nancy uploads in the portal.
const FORM = "https://forms.gle/vV5eb9sWSehEhiDi7";
const SOCIAL_RULES = `BRAND: The Resident Bookkeeper (TRB). Tagline: "Accurate Records. Smarter Decisions. Stronger Business." Positioning: a company that understands the money and record-keeping struggles business owners face and solves them strategically.
TONE AND LANGUAGE: warm, confident, plain English a busy small-business owner understands. No jargon without explaining it. Short lines, white space, a check-mark list (✔) or numbered steps (1️⃣ 2️⃣) where useful, 1 to 3 emojis. For Nigerian posts use local examples (naira ₦, POS, transfers, WhatsApp orders, market traders, boutiques, restaurants, construction). For international posts use local currency and examples (no naira, no POS). Never invent statistics, clients or testimonials; label example people "(an illustrative example)". General education only, no specific tax or legal advice.
TEAM: when a post talks about TRB, show that a team of bookkeepers manages clients' books (with every file reviewed by our lead accountant), never a one-person service. Never invent a headcount.
EVERY POST must answer three things: what problem, feeling or need it addresses; how TRB helps (where it fits naturally, show the tax benefit too, e.g. "tax-ready records", "claim every allowable cost"); and what the audience should do next.
CALLS TO ACTION: EVERY post invites people to call or WhatsApp us on +234 802 600 0078; that is the main call to action (Nancy's rule). On Instagram (no links in captions) write "Call or WhatsApp +234 802 600 0078" and you may add "Send BOOKS by DM", "tap the link in our bio", "Save this", "Tag a business owner" or "Comment below". On Facebook write "Call or WhatsApp +234 802 600 0078 (https://wa.me/2348026000078)" and you may add the website residentbookkeeper.com, the Books Lite sign-up https://residentbookkeeper.com/bookslite-start?utm_source=facebook&utm_medium=social&utm_campaign=bookslite (Books Lite posts only) or, now and then, the Free Books Health Check form ${FORM}. The Health Check is an optional extra, never the only call to action and at most one post in three.
HASHTAGS: 5 to 7. Always #TheResidentBookkeeper and #Bookkeeping, then a mix such as #SmallBusiness #BusinessOwners #NigerianBusiness #SmallBusinessNigeria #CashFlow #TaxReady #BusinessHumour #BookkeepingQuiz (international posts: #SmallBusinessUK, #SmallBusinessUSA, #SmallBusinessCanada, #SmallBusinessAustralia as relevant).
CONTENT MIX over every 30 posts: 9 educational or storytelling, 4 humour or relatable, 4 interactive (polls, quizzes, true or false, questions), 3 inspirational or emotional, 3 behind the scenes, 3 reels or short tutorials, 2 brand awareness, 2 promotional or conversion. Rotate so followers never see the same kind of post two days running.
INTERACTIVE POSTS (quiz, poll, true or false, question) MUST come with comment_answer: the exact reply TRB posts in the comments, with the answer and a one-line explanation, plus when to post it (for example "Post at 9pm the same day"). For opinion polls and questions, write a warm reply that thanks people and gives a useful tip on the most likely answer.
PROMOTIONAL POSTS: a price or offer post every two days at 4pm, using only the approved prices: ${PRICES}
VISUALS: bright cream backgrounds only (no dark backgrounds), TRB colours cream, black, red and a touch of gold. Brand name and tagline only, no open-book icon, no corner badges. When people are shown, alternate men and women of different countries and ethnicities. For posts without a Manus visual, describe a simple text card that looks exactly like the Manus visuals without the picture: headline, 2 to 4 short lines, and a call-to-action button whose text varies (Get Started, Vote Now, Call Us Now, Learn More, Comment Below, Save This).
CONTACT: TRB has ONE phone and WhatsApp number for every market, including the US, UK, Canada and Australia: +234 802 600 0078 (WhatsApp link https://wa.me/2348026000078). Never write any other phone number and never make up a local number.
MARKETS: Nigeria first. Exactly ONE post a week speaks to the US, UK, Canada or Australia (the system tells you when); every other post is for Nigeria.`;
// ---------- Price cards: built from the approved price list, never by the AI ----------
const PLAN_PRICES: Record<string, Record<string, string>> = {
  Nigeria: { Essentials: "₦150,000", Growth: "₦300,000", Premium: "₦550,000" },
  "United States": { Essentials: "$299", Growth: "$499", Premium: "$849" },
  "United Kingdom": { Essentials: "£229", Growth: "£399", Premium: "£679" },
  Canada: { Essentials: "C$399", Growth: "C$679", Premium: "C$1,149" },
  Australia: { Essentials: "A$449", Growth: "A$749", Premium: "A$1,279" },
};
const PLAN_INFO: Record<string, { suits: string; lines: string[] }> = {
  Essentials: { suits: "For small businesses with steady, simple monthly activity", lines: ["Up to 150 transactions a month", "Up to 2 bank or card accounts", "Monthly reconciliation and categorisation", "Profit and loss, balance sheet and tax schedule"] },
  Growth: { suits: "For growing businesses with more sales, bills and staff", lines: ["Up to 400 transactions a month", "Up to 5 bank or card accounts", "Invoices and bills managed", "Payroll records for up to 10 staff", "Monthly review call"] },
  Premium: { suits: "For established businesses with high monthly volume", lines: ["Up to 800 transactions a month", "Up to 10 bank or card accounts", "Stock and cost of sales", "Payroll records for up to 30 staff", "Year-end accounts pack"] },
  Custom: { suits: "For larger and multi-company businesses", lines: ["Over 800 transactions a month", "More than 10 bank or card accounts", "Group and multi-company reconciliations", "A plan built around how you work"] },
  "Books Lite": { suits: "For micro businesses, freelancers and creators with no stock", lines: ["Up to 100 transactions a month", "Just upload your bank statements", "Income and expenses sorted for you", "Tax-ready records all year"] },
};
// Nancy (29 Nov 2026): a price card every OTHER day, rotating all plans plus the international prices, so no
// plan comes back for about 12 days. "INTL" = an Essentials, Growth or Premium card for the UK, US, Canada or Australia.
const PROMO_ROTATION = ["Growth", "Essentials", "Premium", "Books Lite", "Custom", "INTL"];
const INTL_PLANS = ["Essentials", "Growth", "Premium"];
const INTL = ["United Kingdom", "United States", "Canada", "Australia"];
function priceCard(plan: string, market: string, button = "Get Started") {
  const custom = plan === "Custom", lite = plan === "Books Lite";
  if (lite) return { style: "price", market, kicker: "Simple bookkeeping", plan: "Books Lite", suits: PLAN_INFO[plan].suits,
    price: "₦100,000", per: "/year", lines: PLAN_INFO[plan].lines, note: "For businesses with no stock or fixed assets.", button: "Start Books Lite" };
  return { style: "price", market, kicker: "Monthly bookkeeping", plan: `${plan} Plan`, suits: PLAN_INFO[plan].suits,
    price: custom ? "Custom quote" : PLAN_PRICES[market][plan], per: custom ? "" : "/month", lines: PLAN_INFO[plan].lines,
    note: custom ? "Priced in writing after a free Books Health Check." : "Final price confirmed in writing after a free Books Health Check.", button: custom ? "Get a Quote" : button };
}
// TRB has ONE number. Any other phone number or WhatsApp link an AI writes is replaced with it.
function fixPhones(text: string) {
  return String(text ?? "")
    .replace(/wa\.me\/\+?(\d{7,15})/g, (m, d) => (d === "2348026000078" ? m : "wa.me/2348026000078"))
    .replace(/\+?\(?\d[\d\s().-]{7,}\d/g, (m) => {
      const d = m.replace(/\D/g, "");
      if (d.length < 9 || /^\d{4}-\d{2}-\d{2}/.test(m.trim())) return m;
      return d.endsWith("8026000078") ? m : "+234 802 600 0078";
    });
}
const MIX: Record<string, number> = { educational: 9, humour: 4, interactive: 4, inspirational: 3, behind_the_scenes: 3, reel_tutorial: 3, brand_awareness: 2, promotional: 2 };
const POST_SCHEMA = `{"posts":[{"title":"internal name, max 8 words","category":"one of: ${Object.keys(MIX).join(", ")}","format":"single_image | carousel | reel | story | poll | quiz","goal":"views | likes_and_saves | follows | enquiries","market":"Nigeria | International","hook":"first line that stops the scroll, max 14 words","caption_instagram":"full Instagram caption including the hook as the first line, Instagram-style call to action, then the hashtags","caption_facebook":"the same post adapted for Facebook (links allowed), then the hashtags","comment_answer":"required for interactive posts, else empty string","problem":"the problem, feeling or need","how_trb_helps":"one line","next_step":"what the audience should do","visual_brief":"for a Manus visual: one line on how the caption uses it; otherwise one line describing the card","card":{"kicker":"2 or 3 word label in capitals (QUICK TIP, QUIZ, POLL, DID YOU KNOW, BEHIND THE SCENES) or empty","headline":"the words printed on the card, max 12 words, never a design description","lines":["2 to 4 short lines printed on the card, max 9 words each"],"button":"button text, max 4 words","style":"checklist | steps | options"},"slides_or_script":["carousel slide texts or reel shot list, if any"],"zara_source":"only for the weekly From our research post: the ref of the Zara item used, else empty"}]}`;

async function aiJson(system: string, prompt: string, images: { mime: string; data: string }[] = []) {
  if (useGemini()) {
    const t = await gemini(system, prompt, false, images);
    return lastJson(t);
  }
  const content: any[] = images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mime, data: i.data } }));
  content.push({ type: "text", text: prompt });
  const data = await claude({ max_tokens: 6000, system, messages: [{ role: "user", content }] });
  return lastJson((data.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n"));
}

async function amara(admin: SupabaseClient, owner: string, focus = "") {
  const lagosNow = new Date(Date.now() + 3600e3);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  // History: everything posted, scheduled or drafted (rejected drafts excluded).
  const { data: hist } = await admin.from("trb_social_posts").select("planned_for,created_at,category,format,hook,topic,status").eq("owner_id", owner).neq("status", "rejected").order("planned_for", { ascending: false, nullsFirst: false }).limit(120);
  const H = hist || [];
  // Pick the first day from tomorrow that has fewer than 3 posts planned.
  let day = "";
  const taken: string[] = [];
  for (let i = 1; i <= 21 && !day; i++) {
    const d = ymd(new Date(lagosNow.getTime() + i * 864e5));
    const onDay = H.filter((h: any) => h.planned_for && ymd(new Date(Date.parse(h.planned_for) + 3600e3)) === d);
    if (onDay.length < 3) { day = d; taken.push(...onDay.map((h: any) => new Date(Date.parse(h.planned_for) + 3600e3).toISOString().slice(11, 16))); }
  }
  if (!day) { const s = "The content plan is full for the next three weeks."; await log(admin, owner, "amara", "daily_post", "skipped", s); return s; }
  // Nancy (29 Nov 2026): a price card every other day (none on the day before or after another price card).
  const { data: promoHist } = await admin.from("trb_approvals").select("payload").eq("kind", "social_post").eq("employee_id", "amara").neq("status", "rejected").not("payload->>price_plan", "is", null).order("created_at", { ascending: false }).limit(20);
  const dayNoon = Date.parse(day + "T12:00:00+01:00");
  const promoDue = !(promoHist || []).some((a: any) => a.payload?.planned_for && Math.abs(Date.parse(a.payload.planned_for) - dayNoon) < 1.6 * 864e5);
  const n = Math.max(1, 3 - taken.length);
  let free = ["08:00", "13:00", "19:00"].filter((t) => !taken.includes(t));
  if (promoDue && !taken.includes("16:00")) free = [...free.slice(0, n - 1), "16:00"];
  const slots = free.slice(0, n).sort();
  // Mix: what is under-represented in the last 30 posts.
  const last30 = H.slice(0, 30);
  const need = Object.entries(MIX).map(([k, n]) => [k, n - last30.filter((h: any) => h.category === k).length] as [string, number]).sort((a, b) => b[1] - a[1]);
  const lastCats = H.slice(0, 3).map((h: any) => h.category);
  const wanted = need.map(([k]) => k).filter((k) => k !== "promotional" && !lastCats.includes(k));
  // A Manus visual waiting?
  const { data: vis } = await admin.from("trb_social_visuals").select("*").eq("owner_id", owner).eq("status", "new").order("created_at").limit(1).maybeSingle();
  const images: { mime: string; data: string }[] = [];
  if (vis) {
    const dl = await admin.storage.from("social-visuals").download(vis.storage_path);
    if (dl.data && dl.data.size < 15e6 && /^image\//.test(dl.data.type || "image/png")) {
      const buf = new Uint8Array(await dl.data.arrayBuffer());
      let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      images.push({ mime: dl.data.type || "image/png", data: btoa(bin) });
    }
  }
  const plan = slots.map((t, i) => ({ time_lagos: t, category: t === "16:00" ? "promotional" : wanted[i] || need[0][0], format: t === "08:00" ? "single_image" : t === "13:00" ? "carousel" : "single_image", visual_role: t === "08:00" ? "photograph" : t === "13:00" ? "educational_carousel" : t === "16:00" ? "price_card" : "text_card", uses_manus_visual: !!images.length && t === "08:00" }));
  // One international post a week; price cards rotate Growth -> Premium -> Custom (Nigerian prices).
  const { data: apHist } = await admin.from("trb_approvals").select("status,payload,created_at").eq("kind", "social_post").eq("employee_id", "amara").neq("status", "rejected").order("created_at", { ascending: false }).limit(60);
  const AH = apHist || [];
  const dayMs = Date.parse(day + "T12:00:00+01:00");
  const intlRecent = AH.filter((a: any) => /international/i.test(a.payload?.market || "") && Math.abs(dayMs - Date.parse(a.payload?.planned_for || a.created_at)) < 6.5 * 864e5);
  const lastIntl = AH.find((a: any) => a.payload?.country);
  const intlCountry = INTL[(INTL.indexOf(lastIntl?.payload?.country) + 1) % INTL.length];
  const international = !intlRecent.length && plan.some((s: any) => s.time_lagos === "13:00");
  const priced = AH.filter((a: any) => a.payload?.price_plan);
  const lastP = priced[0]?.payload;
  const lastKey = lastP ? (lastP.price_market && lastP.price_market !== "Nigeria" ? "INTL" : lastP.price_plan) : "";
  const nextKey = PROMO_ROTATION[(PROMO_ROTATION.indexOf(lastKey) + 1) % PROMO_ROTATION.length];
  const lastIntlP = priced.find((a: any) => a.payload?.price_market && a.payload.price_market !== "Nigeria")?.payload;
  const promoMarket = nextKey === "INTL" ? INTL[(INTL.indexOf(lastIntlP?.price_market) + 1) % INTL.length] : "Nigeria";
  const promoPlan = nextKey === "INTL" ? INTL_PLANS[(INTL_PLANS.indexOf(lastIntlP?.price_plan) + 1) % INTL_PLANS.length] : nextKey;
  for (const s of plan as any[]) { s.market = international && s.time_lagos === "13:00" ? intlCountry : "Nigeria"; if (s.time_lagos === "16:00") { s.price_plan = promoPlan; s.market = promoMarket; } }
  // Once a week the 08:00 post is built from Zara's work (Nancy, 22 Nov 2026): her newest guide, a question she
  // answered on a forum, or her daily research. A waiting Manus visual is kept for the next day.
  const zaraRecent = AH.filter((a: any) => a.payload?.from_zara && Math.abs(dayMs - Date.parse(a.payload?.planned_for || a.created_at)) < 6.5 * 864e5);
  let zaraBrief = "";
  const zaraSlot: any = !zaraRecent.length && (plan as any[]).find((s: any) => s.time_lagos === "08:00");
  if (zaraSlot) {
    const usedRefs = new Set(AH.map((a: any) => a.payload?.from_zara?.ref).filter(Boolean));
    const [{ data: guides }, { data: answers }, { data: research }] = await Promise.all([
      admin.from("trb_guides").select("slug,title,answer,published_at").eq("status", "published").order("published_at", { ascending: false }).limit(6),
      admin.from("trb_approvals").select("id,body,payload,created_at").eq("employee_id", "zara").contains("payload", { type: "community_answer" }).order("created_at", { ascending: false }).limit(6),
      admin.from("trb_ai_work_log").select("proof,created_at").eq("employee_id", "zara").eq("job", "daily_research").eq("status", "done").order("created_at", { ascending: false }).limit(3),
    ]);
    const g = (guides || []).filter((x: any) => !usedRefs.has("guide:" + x.slug)).slice(0, 2);
    const q = (answers || []).filter((x: any) => !usedRefs.has("answer:" + x.id)).slice(0, 3);
    const opp = (research || []).flatMap((r: any) => (r.proof?.opportunities || []).map((o: any) => ({ ...o }))).slice(0, 4);
    const ideas = (research || []).flatMap((r: any) => r.proof?.content_ideas || []).slice(0, 4);
    if (g.length || q.length || opp.length) {
      zaraSlot.category = "educational"; zaraSlot.uses_manus_visual = false; zaraSlot.visual_role = "text_card"; zaraSlot.from_zara = true;
      zaraBrief = `THIS WEEK'S "FROM OUR RESEARCH" POST is the 08:00 post. Build it from ONE item of Zara's work below (prefer a new guide, then a question real business owners asked, then her research). Teach the key point in plain words, keep facts exactly as given (no new figures), and set "zara_source" to the item's ref.${g.length ? " For a guide, send people to read it: on Facebook use the full link; on Instagram say 'full guide: link in our bio'." : ""}
Zara's guides:\n${g.map((x: any) => `- ref guide:${x.slug} | "${x.title}" | short answer: ${String(x.answer || "").slice(0, 400)} | link https://residentbookkeeper.com/guides/${x.slug}`).join("\n") || "- none"}
Questions business owners asked (Zara's forum answers):\n${q.map((x: any) => `- ref answer:${x.id} | ${x.payload?.question} | her answer: ${String(x.body || "").slice(0, 400)}`).join("\n") || "- none"}
Zara's recent research:\n${opp.map((o: any) => `- ref research:${String(o.headline || "").slice(0, 60)} | ${o.headline}: ${o.why_it_matters} (angle: ${o.angle_for_trb}) source ${o.source_url}`).join("\n") || "- none"}${ideas.length ? "\nZara's content ideas: " + ideas.map((i: any) => typeof i === "string" ? i : JSON.stringify(i)).join(" | ") : ""}`;
    }
  }
  const sendImages = zaraBrief ? [] : images;
  // Extra rules Nancy can change without a code update (trb_growth_config.amara_rules).
  const { data: cfg } = await admin.from("trb_growth_config").select("amara_rules").eq("id", true).maybeSingle();
  const system = `You are Amara, Social Media & Growth Manager at The Resident Bookkeeper (Instagram @theresidentbookkeeper and Facebook). You write the daily posts Nancy approves and schedules.\n${SOCIAL_RULES}${cfg?.amara_rules ? "\nMORE RULES FROM NANCY:\n" + cfg.amara_rules : ""}`;
  const prompt = `Write the posts for ${day} (Lagos time). Today is ${ymd(lagosNow)}.
Slots and categories to fill: ${JSON.stringify(plan)}.
DAILY PUBLISHING FORMAT (follow exactly): 08:00 = one single-image post led by a real professional business photograph; 13:00 = one educational carousel with 3–5 useful slides; 16:00 (every other day) = one promotional single-image PRICE CARD; 19:00 (on days without a price card) = a tip, humour, poll or behind-the-scenes post, never a price post.
The price card must use only the current approved price list and show the package, inclusions, who it suits, and the price. Keep tax filing separate/additional if mentioned.
Keep one consistent TRB frame: generous warm cream/ivory background, deep charcoal text, strategic deep-red emphasis/CTA, approved TRB logo in the same position, serif headline + clean sans-serif body, generous whitespace, and no deep forest green or gold.
The 08:00 visual_brief must specify the photo subject/composition; the 13:00 visual_brief must specify each carousel slide; the 16:00 visual_brief must specify the price-card layout and exact approved price. If no actual photo asset is attached, state that a photo asset is still required; do not pretend a visual file has been created.
${zaraBrief ? zaraBrief : images.length ? "The attached image is the approved photo/visual Nancy supplied for the 08:00 slot. Use it as the exact visual reference; do not invent a different frame." : "No uploaded photo is waiting. Write the photo direction and card copy as visual briefs only; do not claim to have generated image files."}
${international ? `This week's ONE international post is the 13:00 post: write it for small businesses in ${intlCountry} (local currency and examples, no naira, no POS). Every other post is for Nigeria.` : "All posts today are for Nigeria (this week's international post is already planned)."}
${slots.includes("16:00") ? `The 16:00 price post is for the ${promoPlan}${promoPlan === "Books Lite" ? "" : " plan"} ${promoMarket === "Nigeria" ? "in Nigeria" : `for small businesses in ${promoMarket} (local currency and examples, no naira, no POS)`}: ${promoPlan === "Custom" ? "a custom quote for businesses with over 800 transactions a month AND more than 10 bank or card accounts; no fixed price" : promoPlan === "Books Lite" ? "₦100,000 a year (up to 100 transactions a month; for micro businesses, freelancers and creators with no stock or fixed assets; they upload bank statements and we do the rest)" : `${PLAN_PRICES[promoMarket][promoPlan]} a month`}. Include: ${PLAN_INFO[promoPlan].lines.join("; ")}. Who it suits: ${PLAN_INFO[promoPlan].suits}.${promoPlan === "Books Lite" ? "" : " Say the final price is confirmed in writing after a free Books Health Check."} The price card picture is made by the system, so leave its "card" empty.` : "There is NO price post today: do not mention prices or plans."}
The ONLY phone and WhatsApp number is +234 802 600 0078, in every market.
${focus ? `Instruction from Nancy: ${focus}\n` : ""}DO NOT REPEAT these recent and planned posts (hooks and topics), and do not reuse their angle:
${H.slice(0, 80).map((h: any) => `- [${h.category}] ${h.hook}${h.topic ? " / " + h.topic : ""}`).join("\n")}
Reply with ONE fenced json block exactly in this shape, one entry per slot in the same order: ${POST_SCHEMA}`;
  const out = await aiJson(system, prompt, sendImages);
  const posts = (out.posts || []).slice(0, plan.length);
  if (!posts.length) throw new Error("Amara's draft came back empty.");
  const made: string[] = [];
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i], slot = plan[i];
    for (const k of ["hook", "caption_instagram", "caption_facebook"]) if (!p[k]) throw new Error(`Post draft is missing "${k}".`);
    p.format = slot.format; // enforce the daily photograph / carousel / price-card sequence
    for (const k of ["caption_instagram", "caption_facebook", "comment_answer", "hook", "visual_brief"]) if (p[k]) p[k] = fixPhones(p[k]);
    // Nancy's rule: every caption tells people to call or WhatsApp us (added above the hashtags if missing).
    const ensureCall = (t: string, fb: boolean) => {
      if (/802\s?600\s?0078|2348026000078/.test(t)) return t;
      const line = fb ? "📞 Call or WhatsApp +234 802 600 0078 (https://wa.me/2348026000078)" : "📞 Call or WhatsApp +234 802 600 0078";
      const m = t.match(/\n\n((?:#[\p{L}\p{N}_]+[ \t]*)+)\s*$/u);
      return m ? t.slice(0, m.index) + "\n\n" + line + "\n\n" + m[1].trim() : t + "\n\n" + line;
    };
    p.caption_instagram = ensureCall(p.caption_instagram, false); p.caption_facebook = ensureCall(p.caption_facebook, true);
    p.market = (slot as any).market === "Nigeria" ? "Nigeria" : "International";
    if ((slot as any).market !== "Nigeria") p.country = (slot as any).market;
    if ((slot as any).price_plan) { p.price_plan = (slot as any).price_plan; p.price_market = (slot as any).market; p.card = priceCard(p.price_plan, p.price_market); }
    else if (p.card && typeof p.card === "object") p.card = JSON.parse(fixPhones(JSON.stringify(p.card)));
    // Hashtags always on their own line at the end.
    const tidy = (t: string) => String(t).replace(/\s*((?:#[\p{L}\p{N}_]+[ \t]*)+)\s*$/u, "\n\n$1").trim();
    p.caption_instagram = tidy(p.caption_instagram); p.caption_facebook = tidy(p.caption_facebook);
    if (["interactive"].includes(p.category) && !p.comment_answer) p.comment_answer = "Thank everyone who answered, then share the answer and one useful tip.";
    const when = `${day}T${slot.time_lagos}:00+01:00`;
    if ((slot as any).from_zara) p.from_zara = { ref: String(p.zara_source || "").slice(0, 200) || "research", week_of: day };
    const useVis = slot.uses_manus_visual && vis;
    const payload = { ...p, best_time_lagos: `${day} ${slot.time_lagos}`, planned_for: when, visual_id: useVis ? vis.id : null, storage_path: useVis ? vis.storage_path : null, visual_file: useVis ? vis.file_name : null };
    const { data: ap } = await admin.from("trb_approvals").insert({ owner_id: owner, employee_id: "amara", kind: "social_post", title: `${day.slice(5)} ${slot.time_lagos} · ${p.title || p.hook}`, body: p.caption_instagram, payload }).select("id").single();
    await admin.from("trb_social_posts").insert({ owner_id: owner, planned_for: when, category: p.category, format: p.format, hook: p.hook, topic: p.problem || p.title, caption_instagram: p.caption_instagram, caption_facebook: p.caption_facebook, comment_answer: p.comment_answer || null, visual_id: useVis ? vis.id : null, approval_id: ap?.id, source: "amara", status: "draft" });
    if (useVis) await admin.from("trb_social_visuals").update({ status: "used", used_by: ap?.id }).eq("id", vis.id);
    made.push(`${slot.time_lagos} ${p.category}${useVis ? " (Manus visual)" : ""}${(slot as any).from_zara ? " (from Zara's research)" : ""}`);
  }
  const summary = `Drafted ${made.length} post(s) for ${day}: ${made.join(", ")}. Waiting for your approval.${vis ? "" : " No Manus visual was waiting: upload one in AI Workforce > Amara's studio."}`;
  await log(admin, owner, "amara", "daily_post", "done", summary, { day, posts: made });
  return summary;
}

// ---------- Maya: first messages for new leads ----------
async function maya(admin: SupabaseClient, owner: string, focus = "", redraft = false) {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const [{ data: leads }, { data: pend }, { data: fu }] = await Promise.all([
    admin.from("leads").select("*").eq("owner_id", owner).in("stage", ["New", "Prospect", "Research — approval required"]).gte("created_at", since).order("created_at", { ascending: false }).limit(30),
    admin.from("trb_approvals").select("payload").eq("kind", "outreach_message").in("status", ["pending", "approved", "done"]).limit(500),
    admin.from("sales_followups").select("lead_id,message,status").eq("owner_id", owner).limit(1000),
  ]);
  const drafted = new Set((pend || []).map((a: any) => a.payload?.lead_id).filter(Boolean));
  const messaged = new Set((fu || []).filter((f: any) => f.message || f.status === "Sent").map((f: any) => f.lead_id));
  let todo = (leads || []).filter((l: any) => !drafted.has(l.id) && !messaged.has(l.id)).slice(0, 8);
  // Redraft mode (Nancy, 19 Dec 2026): rewrite pending first messages in the current style, in place, 8 per run.
  const redraftMap = new Map<string, string>(), oldChannel = new Map<string, string>();
  if (redraft) {
    const { data: olds } = await admin.from("trb_approvals").select("id,payload").eq("owner_id", owner).eq("employee_id", "maya").eq("kind", "outreach_message").eq("status", "pending").in("payload->>channel", ["email", "whatsapp", "instagram_dm", "linkedin"]).is("payload->>restyled", null).limit(8);
    for (const o of olds || []) if (o.payload?.lead_id) { redraftMap.set(o.payload.lead_id, o.id); oldChannel.set(o.payload.lead_id, o.payload.channel); }
    const { data: rl } = redraftMap.size ? await admin.from("leads").select("*").in("id", [...redraftMap.keys()]) : { data: [] as any[] };
    todo = rl || [];
    for (const o of olds || []) if (!o.payload?.lead_id || !(rl || []).some((l: any) => l.id === o.payload.lead_id)) await admin.from("trb_approvals").update({ payload: { ...o.payload, restyled: "skipped" } }).eq("id", o.id);
  }
  if (!todo.length) { const s = "No new leads waiting for a first message."; await log(admin, owner, "maya", "first_messages", "skipped", s); return s; }
  const tool = { name: "message", description: "First outreach message for one lead.", input_schema: { type: "object", required: ["channel", "message"], properties: { channel: { type: "string", enum: ["whatsapp", "email", "instagram_dm", "linkedin", "upwork_proposal", "platform_reply"] }, subject: { type: "string" }, message: { type: "string" }, reason: { type: "string" } } } };
  const system = `You are Maya, Sales & Client Acquisition Manager at The Resident Bookkeeper (${SITE}). TRB sells: ${SERVICES}.
Your job is to write first messages that get a REPLY and turn prospects into leads and clients. Not polite filler: a specific, useful, confident sales message.
TONE (Nancy's model messages, 19 Dec 2026): warm, friendly and conversational, like a helpful person writing, not a sales script. Open with genuine congratulations or interest in something TRUE about them, show you understand what they are juggling, then explain simply how we help. British spelling, short paragraphs, plain English, no jargon, no hype words, no emojis, no ✔ ticks.
IDENTITY: you are Maya, Sales & Client Acquisition Manager. Never say you are the founder and never write as Nancy.
TEAM, NOT ONE PERSON (Nancy's rule): always make clear a team does the work: "Our team handles the day-to-day bookkeeping, with an experienced lead accountant reviewing the work to maintain accuracy and consistency." Never invent a headcount.
STRUCTURE, in this order, each as its own short paragraph:
1. "Hello <first name>," if the notes give a person, else "Hello <Business name> team,". Then "I'm Maya from The Resident Bookkeeper."
2. A warm, specific opener from the notes, e.g. "First, congratulations on your new space in Port Harcourt! It's exciting to see a new hospitality and cultural venue opening its doors." Never invent facts; if the notes give nothing specific, say something true and kind about their kind of business.
3. "I imagine there's quite a lot to manage as you..." naming 3 or 4 money tasks typical for their business (e.g. daily sales, event bookings, supplier payments, staff expenses, POS settlements, project costs).
4. Why getting the books organised early matters: knowing where money comes from, what is spent, how the business is really doing, cash flow, better decisions.
5. "That's where we can help." / "That's exactly what we help businesses with at The Resident Bookkeeper." then what we do.
6. The team line (above).
7. ONE easy, open question, e.g. "I'd love to know: have you already made arrangements for your bookkeeping, or is that something you're still putting in place?"
8. "If you'd like to have a chat, you can reach us on WhatsApp or call +234 802 600 0078."
9. "You can also take our free Books Health Check here:" then on its own line https://residentbookkeeper.com/#health-check
TWO VERSIONS by channel:
- WhatsApp, Instagram DM and LinkedIn: the SHORT version (130 to 190 words). It has NO bullet list, NO software line, NO price and does not name Nancy. Step 5 is one sentence ("we help businesses keep their financial records in order, handle monthly reconciliations and prepare clear reports so owners can focus more on running their businesses"). No price, no bullet list.
- Email: the DETAILED version (200 to 290 words). Step 5 adds "We can take care of your day-to-day bookkeeping, including:" and 4 "* " bullets fitted to their business: recording and categorising transactions; reconciling bank accounts, POS and other payment channels; monthly profit and cash flow reports; tax-ready records, worded ONLY for the lead's country (Nigeria: "Tracking VAT and withholding tax to keep your records tax-ready"; UK: "VAT-ready records"; Canada or Australia: "GST-ready records"; US: "Records ready for your CPA or tax preparer"; never mention other countries). Then "We work with QuickBooks, Sage, Zoho Books and Excel, depending on what works best for each business." (never Xero). The team line names the lead accountant: "Our bookkeeping team handles the day-to-day work, while our lead accountant, Nancy Bello, a Certified QuickBooks Online ProAdvisor with over 15 years of experience, reviews the accounts. We also have team coverage to ensure continuity when an individual team member is unavailable." Then the price: "Our monthly plans start from <starting price>, depending on the volume and needs of the business." (Nigeria ₦150,000 a month, or Books Lite ₦100,000 a year for very small businesses; US $299; UK £229; Canada C$399; Australia A$449; other countries in US dollars; never quote anything else). Subject line: warm and specific, e.g. "Congratulations on the new space, <Business>". Emails outside Nigeria end, before the signature, with: "THERESIDENTBOOKKEEPER LTD, No. 1, Solomon Lar Street, Abuja, Nigeria. If this isn't relevant, reply \"no thanks\" and I won't contact you again."
The signature (Warm regards, Maya, Sales & Client Acquisition Manager, The Resident Bookkeeper) is added automatically; do not write it.
CHANNEL: Nigeria: WhatsApp if a phone exists, else email. Outside Nigeria (US, UK, Canada, Australia and others): email if an email exists (their phones are usually shop landlines), else WhatsApp, else Instagram DM or LinkedIn.
HIRING LEADS (source starts with "Hiring a bookkeeper"): they posted a job for a bookkeeper. Open with that honestly ("I saw your post for a bookkeeper on <platform>") and pitch outsourcing to TRB instead of a hire: a qualified team for less than a salary, with no PAYE, pension, leave or training costs; cover for sick days and holidays; starts within days; work reviewed by an accountant with more than 15 years' experience who is a Certified QuickBooks Online ProAdvisor; done in their software. Use the details of their post (tasks, hours, software) to show you read it. Good closing question: "Would a quick comparison of hiring versus outsourcing for this role be useful?"
- If the business hiring is itself an accounting, bookkeeping or tax firm, do not pitch "outsource your books": offer to be their behind-the-scenes bookkeeping team for client work under their name (overflow and busy-season capacity, they keep the client and sign off).
- Upwork posts: channel "upwork_proposal". Write an Upwork proposal cover letter in Nancy Bello's first-person voice (it is sent from her Upwork account), 120 to 180 words: their exact tasks and how we'd do them, that she leads The Resident Bookkeeper, a team of bookkeepers who do the day-to-day work so the client never relies on one person, while she reviews every file, one relevant result or experience line, one question. Write as "I" (Nancy) throughout, never "Nancy Bello" in the third person. Describe her accurately: "an accountant with more than 15 years' experience and a Certified QuickBooks Online ProAdvisor" who runs a small bookkeeping team (mention the QuickBooks certification especially when the job uses QuickBooks); never add any other title or qualification such as "Chartered", "CPA", "Xero certified" or "certified public accountant". NO prices or rates in the letter (the bid amount is set on Upwork), and NO phone numbers, emails, website or links (Upwork rules). End with "Nancy Bello" on its own line (no Maya signature).
- LinkedIn posts: channel "linkedin", a short LinkedIn message of 70 to 120 words with the Health Check link and the call/WhatsApp line.
- Job boards (Indeed, Jobberman, MyJobMag, Seek, Reed) and LinkedIn: if Zara found a direct contact (email or phone, and a "Contact person" in the notes), write DIRECTLY to that person by first name (email, or WhatsApp in Nigeria) instead of applying on the platform. Only if there is no direct contact, use the platform: "linkedin" for LinkedIn and say in "reason" to apply or message through the job post.
PERSONAL FINANCE LEADS (source starts with "Personal bookkeeping request"): a private person (business owner, executive, freelancer or content creator) publicly asked for help with their own money. Channel "platform_reply" (Upwork posts: "upwork_proposal"): a reply on the platform where they asked, written in Nancy Bello's first person (she posts it from her own account), 90 to 160 words. First genuinely answer their question with one or two practical tips (e.g. separate business and personal accounts, track income from every platform monthly, keep receipts for allowable costs, set aside tax). Then, at most, one short honest disclosure such as "For context, I'm an accountant with more than 15 years' experience." Forums and Reddit delete promotional replies as spam (Nancy, 16 Dec 2026), so NEVER name The Resident Bookkeeper, TRB or Books Lite, never mention her firm, team, services or prices, and never add "DM me", phone numbers, emails, links or a call to action. Her profile does the introducing. No signature line. Never mention that we searched for them.
HONESTY: Zara research and "Research — approval required" records are cold prospects: never say they asked to hear from us. Only treat a lead as inbound if the source clearly records a form, pricing, Books Lite sign-up, referral or direct enquiry; then thank them for getting in touch and answer what they asked. Never contact bounced, suppressed, opt-out or previously contacted leads.
${PRICES}${focus ? `\nInstruction from Nancy: ${focus}` : ""}`;
  const done: any[] = [];
  for (const l of todo) {
    try {
      const notes = String(l.notes || "").replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email redacted]").replace(/\+?\d[\d\s().-]{7,}\d/g, "[phone redacted]");
      const keep = redraft ? oldChannel.get(l.id) : undefined;
      const input = (keep ? `Write this message for the channel "${keep}" (${keep === "email" ? "DETAILED email version" : "SHORT version: no bullets, no price, no software line"}).\n` : "") + JSON.stringify({ name: l.name, business_type: l.business_type, country: l.country, source: l.source, stage: l.stage, notes, has_phone: !!l.phone, has_email: !!l.email });
      let m: any;
      try { m = await aiTool(system, input, tool, 1400); } catch (e1) { if (e1 instanceof NeedsKey) throw e1; m = await aiTool(system, input + "\nReturn strictly valid JSON: escape every line break inside strings as \\n.", tool, 1400); }
      // Only use a channel we can actually reach; otherwise say so for Nancy.
      const ig = /instagram\.com/i.test(String(l.notes || "")), fbk = /facebook\.com/i.test(String(l.notes || ""));
      const upwork = /upwork/i.test(String(l.source || ""));
      if (keep) m.channel = keep;
      else if (upwork) m.channel = "upwork_proposal";
      else if (/^Personal bookkeeping request/.test(String(l.source || ""))) m.channel = "platform_reply";
      const reachable = (c: string) => (c === "whatsapp" && !!l.phone) || (c === "email" && !!l.email) || (c === "instagram_dm" && ig) || c === "linkedin" || (c === "upwork_proposal" && upwork) || (c === "platform_reply" && /^Personal bookkeeping request/.test(String(l.source || "")));
      if (!reachable(m.channel)) m.channel = String(l.country || "").toLowerCase() === "nigeria" && l.phone ? "whatsapp" : l.email ? "email" : l.phone ? "whatsapp" : ig ? "instagram_dm" : "linkedin";
      if (m.channel === "platform_reply") m.reason = `Post this as a reply from your own account on the original post: ${String(l.notes || "").match(/https?:\/\/\S+/)?.[0] || ""}`;
      else if (upwork) m.reason = `Submit this as a proposal on Upwork from your account: ${String(l.notes || "").match(/https?:\/\/\S+/)?.[0] || ""}`;
      else if (!l.email && !l.phone) m.reason = `${m.reason ? m.reason + " " : ""}No public email or phone yet: send via ${ig ? "Instagram DM" : fbk ? "their Facebook page" : "their website contact form or LinkedIn"}.`;
      const row = { owner_id: owner, employee_id: "maya", kind: "outreach_message", title: `${m.channel} to ${l.name}`, body: m.message, payload: { lead_id: l.id, lead_name: l.name, channel: m.channel, subject: m.subject || null, phone: l.phone, email: l.email, reason: m.reason || null, post_url: leadPostUrl(l.notes), ...(redraft ? { restyled: new Date().toISOString() } : {}) } };
      const { data: ap } = redraft && redraftMap.get(l.id)
        ? await admin.from("trb_approvals").update(row).eq("id", redraftMap.get(l.id)!).select("id").single()
        : await admin.from("trb_approvals").insert(row).select("id").single();
      done.push({ lead: l.name, approval_id: ap?.id });
    } catch (e) { if (e instanceof NeedsKey) throw e; done.push({ lead: l.name, error: (e as Error).message }); }
  }
  const s = `Drafted ${done.filter((d) => d.approval_id).length} first message(s) for your approval.`;
  await log(admin, owner, "maya", "first_messages", "done", s, { drafts: done });
  return s;
}


// ---------- Ada: clients after the sale (onboarding, payments, documents, referrals) ----------
// Works without the AI key: checks are rules, messages are written from templates and wait for approval.
async function ada(admin: SupabaseClient, owner: string, focus = "") {
  const d = today();
  const fmt = (v: number, c = "NGN") => { try { return new Intl.NumberFormat(c === "USD" ? "en-US" : "en-NG", { style: "currency", currency: c || "NGN", maximumFractionDigits: 2 }).format(Number(v || 0)); } catch { return `${c} ${v}`; } };
  const nice = (iso: string | null) => iso ? new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
  const [{ data: clients }, { data: invoices }, { data: reqs }, { data: reports }, { data: recent }] = await Promise.all([
    admin.from("clients").select("id,name,contact_name,email,phone,status,created_at,access_type").eq("owner_id", owner).eq("status", "Active"),
    admin.from("invoices").select("id,number,amount,currency,status,due_date,issue_date,paid_date,client_id,bill_to").eq("owner_id", owner),
    admin.from("client_document_requests").select("id,client_id,title,status,due_date"),
    admin.from("client_reports").select("id,client_id"),
    admin.from("trb_approvals").select("payload,status,created_at").eq("employee_id", "ada").gte("created_at", new Date(Date.now() - 120 * 864e5).toISOString()),
  ]);
  const C = clients || [], I = invoices || [], Q = reqs || [], R = reports || [], P = recent || [];
  const done = (type: string, ref: string, days: number) => P.some((a: any) => a.payload?.type === type && a.payload?.ref === ref && a.status !== "rejected" && Date.parse(a.created_at) > Date.now() - days * 864e5);
  const byId = (id: string) => C.find((c: any) => c.id === id);
  const drafts: any[] = [], notes: string[] = [];
  const add = async (type: string, ref: string, c: any, title: string, body: string, extra: Record<string, unknown> = {}) => {
    const phone = c?.phone || null, email = c?.email || null;
    const channel = phone ? "whatsapp" : email ? "email" : "copy";
    const { data: ap } = await admin.from("trb_approvals").insert({ owner_id: owner, employee_id: "ada", kind: "other", title, body, payload: { type, ref, client_id: c?.id || null, client_name: c?.name || extra.name || null, channel, phone, email, subject: extra.subject || null, reason: extra.reason || null } }).select("id").single();
    drafts.push({ type, title, approval_id: ap?.id });
  };
  const hi = (c: any, b?: any) => `Hello ${(c?.contact_name || b?.contact || c?.name || b?.name || "there").split(" ")[0]},`;

  // 1. Overdue invoices: polite reminder (at most once a week per invoice)
  for (const inv of I.filter((i: any) => ["Sent", "Overdue"].includes(i.status) && i.due_date && i.due_date < d)) {
    if (done("payment_reminder", inv.id, 7)) continue;
    const c = byId(inv.client_id), b = inv.bill_to || {};
    await add("payment_reminder", inv.id, c || { name: b.name, email: b.email, phone: b.phone }, `Payment reminder: ${inv.number} (${b.name || c?.name || "client"})`,
      `${hi(c, b)} I hope you're well.\n\nA quick reminder that invoice ${inv.number} for ${fmt(inv.amount, inv.currency)} was due on ${nice(inv.due_date)}. The payment details are on the invoice${c?.access_type ? " and in your client portal" : ""}.\n\nIf you've already paid, thank you, and please send us the payment reference so we can match it.\n\nAda\nThe Resident Bookkeeper (TRB)`,
      { subject: `Reminder: invoice ${inv.number}`, reason: "Invoice is overdue", name: b.name });
  }
  // 2. Draft invoices nobody has sent yet (Nancy's to-do, no message)
  const drafty = I.filter((i: any) => i.status === "Draft" && i.issue_date && i.issue_date <= new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10));
  if (drafty.length) notes.push(`${drafty.length} invoice(s) still in Draft: ${drafty.map((i: any) => i.number).join(", ")}. Review and send them from Finance.`);
  // 3. Late document requests: gentle reminder (once a week)
  for (const r of Q.filter((x: any) => x.status === "requested" && x.due_date && x.due_date < d)) {
    if (done("document_reminder", r.id, 7)) continue;
    const c = byId(r.client_id); if (!c) continue;
    await add("document_reminder", r.id, c, `Document reminder: ${c.name}`,
      `${hi(c)} a gentle reminder that we're still waiting for: ${r.title} (it was due on ${nice(r.due_date)}).\n\nYou can upload it in your client portal at residentbookkeeper.com/platform, or send it to us on WhatsApp. Thank you!\n\nAda\nThe Resident Bookkeeper (TRB)`,
      { subject: `Still needed: ${r.title}`, reason: "Requested document is late" });
  }
  // 4. New clients with nothing started: ask for the first documents (once)
  const month = new Date(Date.now() - 30 * 864e5); const lastMonth = month.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  for (const c of C.filter((x: any) => x.access_type !== "bookslite" && Date.parse(x.created_at) > Date.now() - 45 * 864e5)) {
    if (Q.some((x: any) => x.client_id === c.id) || R.some((x: any) => x.client_id === c.id) || done("onboarding_start", c.id, 365)) continue;
    await add("onboarding_start", c.id, c, `Start onboarding: ${c.name}`,
      `${hi(c)} welcome again to The Resident Bookkeeper, we're glad to have you.\n\nTo get started, please send:\n1. Bank statements for ${lastMonth} for every business account (PDF or Excel)\n2. Sales invoices and receipts for the month\n3. Any bills or expenses you paid\n\nYou can upload them in your client portal at residentbookkeeper.com/platform or send them on WhatsApp. Once we have them, we'll take it from there.\n\nAda\nThe Resident Bookkeeper (TRB)`,
      { subject: "Getting started: what we need from you", reason: "New client with no documents requested yet" });
  }
  // 5. Happy, paying clients: ask for a referral (at most every 90 days)
  for (const c of C.filter((x: any) => Date.parse(x.created_at) < Date.now() - 60 * 864e5)) {
    const paid = I.filter((i: any) => i.client_id === c.id && i.status === "Paid");
    const owing = I.some((i: any) => i.client_id === c.id && ["Sent", "Overdue"].includes(i.status) && i.due_date && i.due_date < d);
    if (paid.length < 2 || owing || done("referral_ask", c.id, 90)) continue;
    await add("referral_ask", c.id, c, `Referral request: ${c.name}`,
      `${hi(c)} thank you for trusting us with your books. It means a lot.\n\nIf you know another business owner who could use the same support, I'd be grateful for an introduction. They can start with our free Books Health Check at residentbookkeeper.com.\n\nAda\nThe Resident Bookkeeper (TRB)`,
      { subject: "A small favour", reason: "Paying client for 2+ months with no overdue invoices" });
  }
  const summary = drafts.length || notes.length
    ? `Client review: ${drafts.length} message(s) drafted for your approval${notes.length ? "; " + notes.join(" ") : "."}`
    : "Client review: nothing needs attention.";
  await log(admin, owner, "ada", "client_review", drafts.length || notes.length ? "done" : "skipped", summary + (focus ? ` (Your note: ${focus.slice(0, 200)})` : ""), { drafts, notes, checked: { clients: C.length, invoices: I.length, requests: Q.length } });
  return summary;
}

// ---------- Nani: the 7am brief ----------
// The exact post/job/profile where we found a lead, so Nancy can open it and paste the message.
function leadPostUrl(notes: unknown): string | null {
  const t = String(notes || "");
  for (const label of ["Job post", "Post", "Request", "Gig", "Found at", "Profile", "Source"]) {
    const m = t.match(new RegExp(label + "\\s*:\\s*(https?:\\/\\/[^\\s|]+)", "i"));
    if (m) return m[1].replace(/[),.;]+$/, "");
  }
  const any = t.match(/https?:\/\/[^\s|]+/);
  return any ? any[0].replace(/[),.;]+$/, "") : null;
}
async function nani(admin: SupabaseClient, owner: string, prof: any) {
  const since = new Date(Date.now() - 24 * 3600e3).toISOString();
  const monthStart = today().slice(0, 7) + "-01";
  const q = await Promise.all([
    admin.from("leads").select("id,name,source,stage,created_at").eq("owner_id", owner).gte("created_at", since),
    admin.from("clients").select("id,name,created_at,access_type").eq("owner_id", owner).gte("created_at", monthStart),
    admin.from("trb_approvals").select("id,employee_id,kind,title").eq("owner_id", owner).eq("status", "pending"),
    admin.from("trb_ai_work_log").select("employee_id,job,status,summary,created_at").eq("owner_id", owner).gte("created_at", since).order("created_at"),
    admin.from("books_lite_statement_uploads").select("id,status,file_name,business_id").in("status", ["review", "failed"]),
    admin.from("books_lite_reports").select("id").eq("status", "ready").gte("generated_at", since),
    admin.from("client_report_notes").select("id,client_id").eq("author_type", "client").eq("resolved", false),
    admin.from("client_reports").select("id,title").eq("status", "client_reviewed"),
    admin.from("client_document_requests").select("id,title,due_date,status").in("status", ["requested", "uploaded"]),
    admin.from("invoices").select("id,number,amount,due_date,status").eq("owner_id", owner).neq("status", "Paid"),
    admin.from("sales_followups").select("id,title,due_at,status").eq("owner_id", owner).neq("status", "Sent").not("status", "ilike", "On hold%").not("status", "ilike", "Suppressed%").lte("due_at", new Date(Date.now() + 864e5).toISOString()),
  ]);
  const [leads, newClients, approvals, work, blHeld, blReady, clientNotes, reviewed, reqs, invoices, followups] = q.map((x) => x.data || []);
  const { target } = await config(admin);
  const d = today();
  const overdueInv = invoices.filter((i: any) => i.due_date && i.due_date < d);
  const lateDocs = reqs.filter((r: any) => r.status === "requested" && r.due_date && r.due_date < d);
  const failed = work.filter((w: any) => w.status === "failed");
  const needs: string[] = [];
  if (approvals.length) needs.push(`${approvals.length} item(s) waiting for your approval (${approvals.filter((a: any) => a.kind === "social_post").length} post, ${approvals.filter((a: any) => a.kind === "outreach_message").length} messages).`);
  const emailReplies = approvals.filter((x: any) => x.kind === "other" && /^Reply to /.test(String(x.title || "")));
  if (emailReplies.length) needs.push(`${emailReplies.length} email(s) waiting for your reply — Nani has drafted each one in Approvals.`);
  if (blHeld.length) needs.push(`${blHeld.length} Books Lite statement(s) held or failed — open Books Lite.`);
  if (reviewed.length) needs.push(`${reviewed.length} client report(s) reviewed and ready to finalise.`);
  if (clientNotes.length) needs.push(`${clientNotes.length} client note(s) waiting for a reply.`);
  if (reqs.filter((r: any) => r.status === "uploaded").length) needs.push(`${reqs.filter((r: any) => r.status === "uploaded").length} client upload(s) to check.`);
  if (followups.length) needs.push(`${followups.length} sales follow-up(s) due today.`);
  if (overdueInv.length) needs.push(`${overdueInv.length} overdue invoice(s).`);
  if (lateDocs.length) needs.push(`${lateDocs.length} client document request(s) are late.`);
  if (failed.length) needs.push(`${failed.length} AI job(s) failed: ${failed.map((f: any) => `${f.employee_id} (${f.summary})`).join("; ")}`);
  const doneLines = work.filter((w: any) => w.status === "done").map((w: any) => `${w.employee_id[0].toUpperCase() + w.employee_id.slice(1)}: ${w.summary}`);
  const data = { date: d, target, clients_this_month: newClients.length, new_leads: leads.length, approvals: approvals.length, needs, done: doneLines, books_lite_ready: blReady.length };
  let headline = `${newClients.length} of ${target} new clients this month · ${leads.length} new lead(s) in the last 24 hours · ${needs.length ? needs.length + " thing(s) need you" : "nothing needs you"}.`;
  let advice = "";
  try {
    const a = await aiTool(`You are Nani, executive assistant to Nancy, founder of The Resident Bookkeeper. Write her morning brief priorities: honest, short, specific, no fluff, no invented facts. The input is aggregated operational counts and contains no client bank records.`, JSON.stringify(data), { name: "brief", description: "Morning priorities", input_schema: { type: "object", required: ["top3"], properties: { top3: { type: "array", items: { type: "string" }, description: "The three most valuable things Nancy should do today, each one line" } } } }, 600);
    advice = (a.top3 || []).map((t: string, i: number) => `${i + 1}. ${t}`).join("\n");
  } catch (e) { if (!(e instanceof NeedsKey)) advice = ""; }
  const text = [`Good morning, Nancy. Here is your brief for ${d}.`, "", headline, "", "NEEDS YOU", ...(needs.length ? needs.map((n) => "• " + n) : ["• Nothing urgent."]), "", "DONE IN THE LAST 24 HOURS (with proof in the portal)", ...(doneLines.length ? doneLines.map((n) => "• " + n) : ["• No AI work recorded."]), ...(advice ? ["", "TODAY'S TOP 3", advice] : []), "", `Open the portal: ${SITE}/platform`, "", "Warm regards,", "Nani", EMPLOYEE_ROLES.nani, "The Resident Bookkeeper"].join("\n");
  const esc = (s: string) => s.replace(/[&<>]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[m] as string));
  const li = (a: string[]) => a.map((x) => `<li style="margin:4px 0">${esc(x)}</li>`).join("");
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#14110E"><div style="border-top:6px solid #B8112B;padding:20px 0 6px"><b style="color:#A67C1E;letter-spacing:.12em;font-size:12px">THE RESIDENT BOOKKEEPER · NANI</b></div><h2 style="margin:6px 0">Good morning, Nancy</h2><p style="background:#F5EBD6;padding:12px 14px;border-radius:8px">${esc(headline)}</p><h3 style="color:#B8112B;font-size:14px;letter-spacing:.08em">NEEDS YOU</h3><ul>${needs.length ? li(needs) : "<li>Nothing urgent.</li>"}</ul><h3 style="font-size:14px;letter-spacing:.08em">DONE IN THE LAST 24 HOURS</h3><ul>${doneLines.length ? li(doneLines) : "<li>No AI work recorded.</li>"}</ul>${advice ? `<h3 style="font-size:14px;letter-spacing:.08em">TODAY'S TOP 3</h3><p style="white-space:pre-line">${esc(advice)}</p>` : ""}<p><a href="${SITE}/platform" style="display:inline-block;background:#B8112B;color:#fff;padding:11px 16px;border-radius:8px;text-decoration:none;font-weight:bold">Open the portal</a></p><p>Warm regards,<br>Nani<br>${EMPLOYEE_ROLES.nani}<br>The Resident Bookkeeper</p></div>`;
  const { data: dig } = await admin.from("trb_daily_digest").upsert({ owner_id: owner, digest_date: d, headline, body_text: text, body_html: html, data }, { onConflict: "owner_id,digest_date" }).select("id").single();
  // Email
  let note = "Email not sent: no email service connected yet (RESEND_API_KEY).";
  const key = await resendKey(admin), to = Deno.env.get("TRB_OWNER_EMAIL") || prof?.email;
  if (key && to) {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: Deno.env.get("TRB_EMAIL_FROM") || "Nani | The Resident Bookkeeper <info@residentbookkeeper.com>", to: [to], subject: `Your TRB brief: ${needs.length ? needs.length + " thing(s) need you" : "all clear"}`, html, text }) });
    note = r.ok ? `Emailed to ${to}.` : `Email failed: ${r.status} ${await r.text()}`;
    if (r.ok) await admin.from("trb_daily_digest").update({ emailed_at: new Date().toISOString() }).eq("id", dig?.id);
  }
  await admin.from("trb_daily_digest").update({ email_note: note }).eq("id", dig?.id);
  const s = `Morning brief written. ${note}`;
  await log(admin, owner, "nani", "morning_brief", "done", s, { digest_id: dig?.id, needs: needs.length });
  return s;
}

// ---------- Instructions typed in the portal ----------
async function instructions(admin: SupabaseClient, owner: string, prof: any) {
  const { data: list } = await admin.from("trb_ai_instructions").select("*").eq("owner_id", owner).eq("status", "pending").order("created_at").limit(5);
  const out: string[] = [];
  for (const ins of list || []) {
    await admin.from("trb_ai_instructions").update({ status: "working" }).eq("id", ins.id);
    try {
      let r = "";
      const employee = String(ins.employee_id || "").toLowerCase();
      if (employee === "zara") r = await zara(admin, owner, ins.instruction);
      else if (employee === "amara") r = await amara(admin, owner, ins.instruction);
      else if (employee === "maya") r = await maya(admin, owner, ins.instruction);
      else if (employee === "ada") r = await ada(admin, owner, ins.instruction);
      else if (employee === "nani") {
        const { data: internal } = await admin.from("trb_internal_secrets").select("value").eq("name", "workforce_cron_token").maybeSingle();
        const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
        const url = Deno.env.get("SUPABASE_URL");
        if (!internal?.value || !service || !url) throw new NeedsKey("Nani's secure Gmail runner is not configured.");
        const response = await fetch(url + "/functions/v1/nani-gmail-sync", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + service, "x-trb-cron": internal.value }, body: JSON.stringify({ action: "sync_inbox" }) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error("Nani could not synchronise the inbox: " + (result?.error || response.status));
        r = "Nani checked the TRB inbox. " + result.checked + " recent messages checked; " + result.added + " new messages added to the TRB inbox. Read-only mode remains active.";
      }
      else if (employee === "nora") {
        const { data: businesses } = await admin.from("books_lite_businesses").select("id,business_name").eq("owner_id", owner).order("created_at", { ascending: false }).limit(1);
        const business = businesses?.[0];
        if (!business) throw new Error("Nora has no BooksLite business assigned for this instruction.");
        const { data: task, error: taskError } = await admin.from("books_lite_instructions").insert({ business_id: business.id, created_by: owner, instruction: ins.instruction, status: "pending" }).select("id").single();
        if (taskError || !task) throw new Error("Could not create Nora task in BooksLite: " + (taskError?.message || "unknown error"));
        const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
        const url = Deno.env.get("SUPABASE_URL");
        if (!service || !url) throw new NeedsKey("BooksLite Nora runner is missing its Supabase service connection.");
        const response = await fetch(url + "/functions/v1/bookslite-nora", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + service }, body: JSON.stringify({ action: "instruct", instruction_id: task.id }) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error("BooksLite Nora could not start the task: " + (result?.error || response.status));
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const { data: finished } = await admin.from("books_lite_instructions").select("status,response").eq("id", task.id).maybeSingle();
        if (finished?.status === "done") r = "Nora completed the BooksLite task: " + (finished.response || "Completed.");
        else if (finished?.status === "failed") throw new Error("Nora's BooksLite task failed: " + (finished.response || "No response recorded."));
        else throw new Error("Nora's BooksLite task was queued but is still running. Task ID: " + task.id);
      } else throw new Error("Unknown AI employee: " + ins.employee_id);
      await admin.from("trb_ai_instructions").update({ status: "done", response: r, completed_at: new Date().toISOString() }).eq("id", ins.id);
      out.push(r);
    } catch (e) {
      await admin.from("trb_ai_instructions").update({ status: "failed", response: (e as Error).message, completed_at: new Date().toISOString() }).eq("id", ins.id);
    }
  }
  return out.join(" ") || "No pending instructions.";
}

// ---------- Nani: read every new email, summarise it and draft a reply for Nancy's approval ----------
// Runs every 30 minutes. Skips newsletters, security codes and TRB's own copies. Drafts go to Approvals
// ("Approve & send email"); nothing is sent without Nancy. On the free Gemini tier, real client emails are
// not sent to the model: they are flagged for Nancy to read herself.
async function naniInbox(admin: SupabaseClient, owner: string, prof: any) {
  const since = new Date(Date.now() - 21 * 864e5).toISOString();
  const { data: rows } = await admin.from("trb_inbox").select("*").eq("owner_id", owner).eq("status", "new").is("ai_summary", null)
    .or("direction.is.null,direction.eq.in").not("category", "in", "(notification,security)").gte("received_at", since).order("received_at").limit(12);
  const mine = /@residentbookkeeper\.com$/i;
  const todo = (rows || []).filter((m: any) => !/^info@residentbookkeeper\.com$/i.test(String(m.from_email || "")) && !/^(Your TRB brief|Nani:|Copy for your records)/i.test(String(m.subject || "")));
  // Mark TRB's own copies so they stop showing as unread.
  const own = (rows || []).filter((m: any) => !todo.includes(m));
  if (own.length) await admin.from("trb_inbox").update({ status: "read", ai_summary: "TRB's own copy (no reply needed)." }).in("id", own.map((m: any) => m.id));
  // Claim the rows so two runs never read the same email twice.
  const { data: claimed } = todo.length ? await admin.from("trb_inbox").update({ ai_summary: "Nani is reading this…" }).in("id", todo.map((m: any) => m.id)).is("ai_summary", null).select("id") : { data: [] as any[] };
  const claimedIds = new Set((claimed || []).map((x: any) => x.id));
  todo.splice(0, todo.length, ...todo.filter((m: any) => claimedIds.has(m.id)));
  if (!todo.length) { await log(admin, owner, "nani", "inbox", "skipped", "No new emails to read."); return "No new emails to read."; }
  const { data: emps } = await admin.from("employees").select("name,work_email,email,role").eq("status", "Active");
  const team = (emps || []).map((e: any) => ({ name: e.name, role: e.role, emails: [e.work_email, e.email].filter(Boolean).map((x: string) => x.toLowerCase()) }));
  const free = useGemini();
  const out: { from: string; subject: string; summary: string; urgency: string; reply: string; approval?: string }[] = [];
  const { data: ours } = await admin.from("trb_inbox").select("subject,received_at,text_body,to_email").eq("owner_id", owner).ilike("from_email", "info@residentbookkeeper.com").gte("received_at", since).limit(500);
  const core = (x: unknown) => String(x || "").replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").replace(/\s*-\s*Kemi's Kitchen\s*$/i, "").trim().toLowerCase();
  for (const m of todo) {
    const from = String(m.from_email || "").toLowerCase();
    const c = core(m.subject);
    const first = String(m.from_name || "").replace(/\|.*$/, "").trim().split(/\s+/)[0].toLowerCase();
    const words = (x: string) => new Set((x.toLowerCase().match(/[a-z0-9₦,]{4,}/g) || []).map((w) => w.replace(/,/g, "")).filter((w) => !["hello", "kindly", "regards", "best", "thanks", "thank", "resident", "bookkeeper", "nancy", "kemi's", "kitchen", "please"].includes(w)));
    const mine2 = words(`${m.subject} ${String(m.text_body || "").slice(0, 400)}`);
    const answered = (ours || []).some((o: any) => {
      if (String(o.received_at) <= String(m.received_at)) return false;
      const body = String(o.text_body || "").toLowerCase();
      if (/passed it to nancy and she will get back to you/i.test(body)) return false;
      if (!(String(o.to_email || "").toLowerCase() === from || (first && body.includes(first)))) return false;
      if (c.length > 3 && core(o.subject).includes(c)) return true;
      const theirs = words(String(o.subject || ""));
      let hit = 0; for (const w of theirs) if (mine2.has(w)) hit++;
      return hit >= 2;
    });
    if (answered) { await admin.from("trb_inbox").update({ status: "done", ai_summary: "Already answered by Nani (see the reply that followed)." }).eq("id", m.id); continue; }
    const member = team.find((t: any) => t.emails.includes(from));
    const who = member ? `${member.name} (TRB team: ${member.role || "bookkeeper"})` : m.client_id ? "a TRB client" : m.lead_id ? "a sales lead" : "someone outside TRB";
    const realClient = !!m.client_id;
    let r: any;
    if (free && realClient) {
      r = { summary: `Client email: "${m.subject}". Not read by AI (free AI tier is not used for client emails). Please open it.`, needs_reply: true, urgency: "high", reply: "" };
    } else {
      try {
        r = await aiTool(`You are Nani, executive assistant to Nancy Bello, founder of The Resident Bookkeeper (TRB), a remote bookkeeping company in Abuja. Today is ${today()}.
Read one email that arrived in the TRB inbox and help Nancy deal with it. Be accurate and never invent facts, figures, dates or promises.
Facts you can rely on:
- TRB's bookkeepers (Emmanuel, Temidayo, Ganiyat, Amarisa) are training on PRACTICE clients such as "Kemi's Kitchen Ltd". Kemi is a fictional practice client: questions for Kemi go through "Ask the client for documents" in their workspace, where Nani answers as Kemi.
- To send a report for review in the workspace: open the report, choose the files (they upload straight away), then click "Submit to Nancy for review". The Submit button stays grey until at least one file is attached. This was improved on 7 December 2026.
- Firmbook is TRB's own accounting app (built by Nancy). Problems with it come to Nancy; never tell anyone to contact a Firmbook help desk.
- Never suggest clearing the browser cache, IT tickets or outside support. If something is broken, say Nancy is looking into it.
- A call or meeting whose date has passed must not be confirmed as upcoming. But submitted work, a job application, a question or a problem report stays OPEN until someone replies, however old it is: draft a reply.
Output:
- summary: 1-2 plain sentences on what the sender wants, and whether it is still open.
- needs_reply: false only for thank-you notes, newsletters, automated mail, a confirmation of a past call, or a message that says to disregard something.
- urgency: high (team or client blocked, money, deadlines), normal, or low.
- reply: a short, warm, professional email from Nani on Nancy's behalf (e.g. "Nancy has asked me to..."). Address the sender by first name. Do not add a sign-off or signature: it is added automatically.
  Where only Nancy can supply a fact or decision, write [NANCY: what to fill in]. Leave reply empty if no reply is needed.`,
          JSON.stringify({ from_name: m.from_name, from_email: m.from_email, sender_is: who, subject: m.subject, received: m.received_at, attachments: m.attachment_names || [], body: String(m.text_body || m.snippet || "").slice(0, 6000) }),
          { name: "triage", description: "Email triage for Nancy", input_schema: { type: "object", required: ["summary", "needs_reply", "urgency", "reply"], properties: { summary: { type: "string" }, needs_reply: { type: "boolean" }, urgency: { type: "string", enum: ["high", "normal", "low"] }, reply: { type: "string" } } } }, 2500);
      } catch (e) {
        await admin.from("trb_inbox").update({ ai_summary: null }).eq("id", m.id);
        if (e instanceof NeedsKey) throw e;
        continue; // try again on the next run
      }
    }
    const summary = String(r.summary || "").slice(0, 900);
    let approvalId: string | undefined;
    if (r.needs_reply && String(r.reply || "").trim()) {
      const subject = /^re:/i.test(String(m.subject || "")) ? String(m.subject) : `Re: ${m.subject || "your email"}`;
      const { data: ap } = await admin.from("trb_approvals").insert({ owner_id: owner, employee_id: "nani", kind: "other", title: `Reply to ${m.from_name || m.from_email}: ${String(m.subject || "").slice(0, 80)}`, body: String(r.reply).trim(),
        payload: { type: "email_reply", channel: "email", email: m.from_email, subject, inbox_id: m.id, reply_to_id: m.id, reason: summary, urgency: r.urgency, from_name: m.from_name }, status: "pending" }).select("id").single();
      approvalId = ap?.id;
    }
    await admin.from("trb_inbox").update({ ai_summary: `${r.urgency === "high" ? "URGENT: " : ""}${summary}${approvalId ? " · Reply drafted in Approvals." : r.needs_reply ? " · Needs your reply." : " · No reply needed."}`, status: r.needs_reply ? "new" : "read", priority: r.urgency === "high" ? "high" : m.priority }).eq("id", m.id);
    out.push({ from: `${m.from_name || ""} <${m.from_email}>`.trim(), subject: m.subject, summary, urgency: r.urgency, reply: String(r.reply || ""), approval: approvalId });
  }
  const needing = out.filter((o) => o.reply || /Needs your reply|Please open/i.test(o.summary));
  let note = "";
  if (needing.length) {
    const key = await resendKey(admin), to = Deno.env.get("TRB_OWNER_EMAIL") || prof?.email;
    if (key && to) {
      const esc = (x: string) => String(x).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c] as string));
      const items = needing.map((o) => `<div style="border:1px solid #E7DCC8;border-radius:10px;padding:12px 14px;margin:12px 0"><div style="font-size:12px;color:#6B635B">${o.urgency === "high" ? '<b style="color:#B8112B">URGENT · </b>' : ""}${esc(o.from)}</div><div style="font-weight:700;margin:4px 0">${esc(o.subject || "")}</div><div>${esc(o.summary)}</div>${o.reply ? `<div style="margin-top:10px;font-size:12px;color:#9A7426;letter-spacing:.06em">SUGGESTED REPLY</div><div style="background:#FAF6EE;padding:10px 12px;border-radius:8px;white-space:pre-wrap">${esc(o.reply)}</div>` : ""}</div>`).join("");
      const html = `<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#14110E"><div style="border-top:6px solid #B8112B;padding:16px 0 4px"><b style="color:#A67C1E;letter-spacing:.12em;font-size:12px">THE RESIDENT BOOKKEEPER · NANI</b></div><p>Hello Nancy, ${needing.length} email${needing.length > 1 ? "s" : ""} need${needing.length > 1 ? "" : "s"} you. I've drafted a reply to each; approve and send them from <a href="${SITE}/platform#approvals">Approvals in the portal</a>, or edit them first.</p>${items}<p>Nani</p></div>`;
      const text = `Hello Nancy, ${needing.length} email(s) need you. Replies are drafted in Approvals: ${SITE}/platform#approvals\n\n` + needing.map((o) => `${o.urgency === "high" ? "URGENT · " : ""}${o.from}\n${o.subject}\n${o.summary}${o.reply ? "\nSuggested reply:\n" + o.reply : ""}`).join("\n\n---\n\n");
      try { await sendEmail(admin, { to, subject: `Nani: ${needing.length} email${needing.length > 1 ? "s" : ""} need${needing.length > 1 ? "" : "s"} your reply`, text, html, employee_id: "nani" }); note = ` Emailed you the list (${to}).`; } catch (e) { note = ` Could not email you: ${(e as Error).message}`; }
    }
  }
  const s = `Read ${out.length} new email(s); ${out.filter((o) => o.approval).length} reply draft(s) waiting in Approvals.${note}`;
  await log(admin, owner, "nani", "inbox", "done", s, { items: out.map((o) => ({ from: o.from, subject: o.subject, approval: o.approval })) });
  return s;
}

async function autoApprovals(admin: SupabaseClient, owner: string) {
  const cutoff = new Date(Date.now() - 60 * 60e3).toISOString();
  const stale = new Date(Date.now() - 14 * 864e5).toISOString();
  const { data: pending, error: queryError } = await admin.from("trb_approvals").select("*").eq("owner_id", owner).eq("status", "pending").lte("created_at", cutoff).order("created_at").limit(100);
  const eligible = (pending || []).filter((a: any) => String(a.created_at || "").slice(0, 10) >= stale.slice(0, 10));
  const sent: string[] = [];
  const blocked: string[] = [];
  const candidates = eligible.filter((a: any) => { const p = a.payload || {}; return a.kind === "other" && ["payment_reminder", "onboarding_start"].includes(String(p.type || "")) && p.channel === "email" && !!p.email; });
  for (const ap of candidates) {
    const p = ap.payload || {};
    if (/practice|training|test|demo/i.test(String(p.client_name || ap.title || ""))) { blocked.push(ap.title + ": training/test record excluded"); continue; }
    const { data: client } = await admin.from("clients").select("id,name,email,status").eq("id", p.client_id).eq("owner_id", owner).maybeSingle();
    if (!client || client.status !== "Active" || !client.email || String(client.email).toLowerCase() !== String(p.email).toLowerCase()) { blocked.push(ap.title + ": client or recipient could not be verified"); continue; }
    if (p.type === "payment_reminder") {
      const { data: inv } = await admin.from("invoices").select("id,status,due_date,client_id").eq("id", p.ref).eq("owner_id", owner).maybeSingle();
      if (!inv || inv.client_id !== client.id || !["Sent", "Overdue"].includes(inv.status) || !inv.due_date || inv.due_date >= today()) { blocked.push(ap.title + ": invoice is no longer eligible for a reminder"); continue; }
    }
    if (p.type === "onboarding_start") {
      const [{ count: requests }, { count: reports }] = await Promise.all([
        admin.from("client_document_requests").select("id", { count: "exact", head: true }).eq("client_id", client.id),
        admin.from("client_reports").select("id", { count: "exact", head: true }).eq("client_id", client.id)
      ]);
      if ((requests || 0) > 0 || (reports || 0) > 0) { blocked.push(ap.title + ": onboarding already appears to have started"); continue; }
    }
    const { data: claimed, error: claimError } = await admin.from("trb_approvals").update({ status: "approved", note: "Auto-approved under the owner-authorized one-hour review policy; routine client-service email only." }).eq("id", ap.id).eq("status", "pending").select("id").maybeSingle();
    if (!claimed) { blocked.push(ap.title + ": could not claim approval" + (claimError ? " — " + claimError.message : "")); continue; }
    try {
      const messageId = await sendEmail(admin, { to: String(p.email), subject: String(p.subject || ap.title), text: String(ap.body || ""), employee_id: String(ap.employee_id || "ada"), from: `${SENDER[String(ap.employee_id || "ada") ] || "Ada"} | The Resident Bookkeeper <info@residentbookkeeper.com>` });
      const sentAt = new Date().toISOString();
      await admin.from("trb_approvals").update({ status: "done", decided_at: sentAt, note: "Automatically executed after the one-hour owner review window under the owner's instruction. Routine client-service email; recipient and current client/invoice state verified.", payload: { ...p, auto_executed: true, sent_at: sentAt, resend_message_id: messageId } }).eq("id", ap.id);
      await log(admin, owner, ap.employee_id || "ada", "auto_approval_send", "done", `Sent ${p.type} email to ${client.name}.`, { approval_id: ap.id, message_id: messageId, recipient: p.email });
      sent.push(ap.title);
    } catch (e) {
      await admin.from("trb_approvals").update({ status: "failed", note: "Automatic send failed: " + (e as Error).message }).eq("id", ap.id);
      blocked.push(ap.title + ": email send failed — " + (e as Error).message);
    }
  }
  const summary = `Auto-executed ${sent.length} routine client email(s) after the one-hour review window. ${blocked.length} item(s) were held for verification or unavailable channel. Query returned ${pending?.length || 0} pending approval(s), ${eligible.length} within 14 days, and ${candidates.length} eligible routine email(s)${queryError ? "; query error: " + queryError.message : ""}.`;
  await log(admin, owner, "ada", "auto_approval_sweep", sent.length ? "done" : "skipped", summary, { sent, blocked, cutoff, pending_count: pending?.length || 0, eligible_count: eligible.length, candidate_count: candidates.length });
  return summary;
}
async function runJob(admin: SupabaseClient, job: string) {
  const prof = await ownerId(admin);
  const owner = prof.owner_id;
  try {
    if (job === "zara") return await zara(admin, owner);
    if (job === "amara") return await amara(admin, owner);
    if (job === "maya") return await maya(admin, owner);
    if (job === "maya_redraft") return await maya(admin, owner, "", true);
    if (job === "enrich") {
      const { data: rec } = await admin.from("leads").select("id").eq("owner_id", owner).in("stage", ["New", "Prospect", "Research — approval required"]).is("email", null).is("phone", null).gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString()).order("created_at", { ascending: false }).limit(6);
      const f = await enrichContacts(admin, owner, (rec || []).map((r: any) => r.id));
      await log(admin, owner, "zara", "contact_lookup", "done", `Looked up contacts for ${(rec || []).length} lead(s); found ${f.length}.`, { found: f });
      return `Contacts found for ${f.length} lead(s).`;
    }
    if (job === "ada") return await ada(admin, owner);
    if (job === "nani") return await nani(admin, owner, prof);
    if (job === "instructions") return await instructions(admin, owner, prof);
    if (job === "auto_approvals") return await autoApprovals(admin, owner);
    if (job === "nani_inbox") return await naniInbox(admin, owner, prof);
    if (job === "morning") { const r = []; for (const j of ["zara", "amara", "maya", "ada", "nani"]) r.push(await runJob(admin, j)); return r.join(" "); }
    return "Unknown job.";
  } catch (e) {
    const msg = (e as Error).message;
    await log(admin, owner, job === "instructions" ? "nani" : job, job, e instanceof NeedsKey ? "skipped" : "failed", msg);
    return msg;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY")!, { auth: { persistSession: false } });
    const cron = req.headers.get("x-trb-cron") || "";
    let isCron = false;
    let callerUserId: string | null = null;
    let allowed = false;
    if (cron) {
      const { data } = await admin.from("trb_internal_secrets").select("value").eq("name", "workforce_cron_token").maybeSingle();
      allowed = !!data?.value && data.value === cron;
      if (!allowed) return json({ error: "Invalid internal token." }, 401);
      isCron = true;
    } else {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
      const caller = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
      const { data: u } = await caller.auth.getUser(token);
      if (!u?.user) return json({ error: "Invalid session." }, 401);
      callerUserId = u.user.id;
      const { data: tid } = await caller.rpc("trb_business_owner_id");
      allowed = !!tid;
      if (!allowed) return json({ error: "TRB team access is required." }, 403);
    }
    const body = await req.json().catch(() => ({}));
    if (body.action === "send_email") {
      // Nancy approved a drafted message: send it by email and close the approval.
      const { data: ap } = await admin.from("trb_approvals").select("*").eq("id", String(body.approval_id || "")).maybeSingle();
      if (!ap) return json({ error: "Draft not found." }, 404);
      const p = ap.payload || {};
      const to = String(body.to || p.email || "").trim();
      if (!/^\S+@\S+\.\S+$/.test(to)) return json({ error: "This draft has no email address. Add one or send it another way." }, 400);
      if (ap.kind === "outreach_message") {
        if (isCron || !callerUserId) return json({ error: "Cold prospect outreach is blocked for scheduled/background jobs. Use the authenticated owner send action." }, 403);
        if (body.owner_send_approved !== true || body.lawful_contact_basis_verified !== true) return json({ error: "Recipient-specific owner approval and lawful-contact confirmation are required." }, 403);
        const approvedEmail = String(p.email || "").trim().toLowerCase();
        if (!approvedEmail || to.toLowerCase() !== approvedEmail) return json({ error: "Recipient must exactly match the reviewed prospect record." }, 403);
      }
      const asNancy = p.sign_as === "nancy";
      const text = asNancy ? String(body.body || ap.body || "").trim() : withEmployeeSignature(String(ap.employee_id || ""), String(body.body || ap.body || "").trim());
      const subject = String(body.subject || p.subject || ap.title || "The Resident Bookkeeper").trim();
      const esc = (x: string) => x.replace(/[&<>]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[m] as string));
      const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#14110E;max-width:620px">${esc(text).replace(/\n/g, "<br>")}<p style="margin-top:22px;color:#9A7426;font-size:12px;letter-spacing:.08em">ACCURATE RECORDS · SMARTER DECISIONS · STRONGER BUSINESS<br><a href="${SITE}" style="color:#9A7426">residentbookkeeper.com</a></p></div>`;
      try {
        const who = SENDER[String(ap.employee_id || "")];
        const from = asNancy ? "Nancy Bello | The Resident Bookkeeper <info@residentbookkeeper.com>" : who ? `${who} | The Resident Bookkeeper <info@residentbookkeeper.com>` : undefined;
        const ccIn = Array.isArray(body.cc) ? body.cc : (Array.isArray(p.cc) ? p.cc : []);
        const cc = ccIn.map((x: unknown) => String(x).trim()).filter((x: string) => /^\S+@\S+\.\S+$/.test(x)).slice(0, 5);
        const attachments = (Array.isArray(body.attachments) ? body.attachments : []).filter((a: any) => a?.filename && a?.content)
          .slice(0, 5).map((a: any) => ({ filename: String(a.filename), content: String(a.content) }));
        const id = await sendEmail(admin, { to, subject, text, html, from, cc, attachments, employee_id: String(ap.employee_id || "") });
        const sentAt = new Date().toISOString();
        const updatedPayload = ap.kind === "outreach_message"
          ? { ...p, owner_send_approved: true, lawful_contact_basis_verified: true, owner_send_approved_by: callerUserId, owner_send_approved_at: sentAt, sent_recipient: to }
          : p;
        await admin.from("trb_approvals").update({
          status: "done", body: text, decided_at: sentAt,
          decided_by: callerUserId || ap.decided_by || null,
          payload: updatedPayload,
          note: ap.kind === "outreach_message"
            ? "Owner explicitly confirmed this recipient/action in the send dialog and attested to lawful-contact review."
            : ap.note
        }).eq("id", ap.id);
        if (p.inbox_id) await admin.from("trb_inbox").update({ status: "done" }).eq("id", p.inbox_id);
        await log(admin, ap.owner_id, ap.employee_id || "nani", "email_sent", "done", `Email sent to ${to}${cc.length ? " (cc " + cc.join(", ") + ")" : ""}: "${subject}"${attachments.length ? " with " + attachments.map((a: Attachment) => a.filename).join(", ") : ""}.`, { approval_id: ap.id, resend_id: id });
        return json({ ok: true, id });
      } catch (e) { return json({ error: (e as Error).message }, 502); }
    }
    if (body.action !== "run") return json({ error: "Unknown action." }, 400);
    const job = String(body.job || "");
    // @ts-ignore provided by Supabase
    EdgeRuntime.waitUntil(runJob(admin, job).catch((e) => console.error(e)));
    return json({ ok: true, job, status: "started" }, 202);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
