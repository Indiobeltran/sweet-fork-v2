#!/usr/bin/env node
// Benchmark for the "In my own words" inquiry helper (Phase 0a).
// Sends each synthetic note in describe-intake-cases.json through the exact
// production request and parser, then scores accuracy, inventions, injection
// leaks, latency, tokens and cost per model setting.
//
//   node scripts/ai/describe-intake-eval.mjs --mock          # offline self-check of cases + scoring
//   node scripts/ai/describe-intake-eval.mjs --list-models   # Gemini models this key can call
//   node scripts/ai/describe-intake-eval.mjs [--models a,b@low,c@0] [--repeat 2] [--only E01,R02] [--json out.json]
//
// "model@low" sets a thinking level (minimal|low|medium|high); "model@0" sets a thinking budget in tokens.
// Needs GEMINI_API_KEY (read from .env.local when present). Only synthetic notes are sent.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { GoogleGenAI } from "@google/genai";

import { buildGeminiGenerateParams, parseGeminiResponse } from "../../src/lib/ai/core.ts";
import { buildDescribeIntakeRequest, describeIntakeRequestSchema, parseDescribeIntake } from "../../src/lib/inquiries/describe-intake.ts";

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODELS = ["gemini-helium", "gemini-helium@minimal", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite@0"];
const BENCH_TIMEOUT_MS = 20_000; // measure true latency; production gives up at the request's own timeout
// USD per 1M tokens (input, output incl. thinking), from the Gemini pricing page as read on 2026-12-19. Re-check before relying on it.
const PRICES = {
  "gemini-helium": [1.5, 7.5],
  "gemini-4-hydrogen": [1.5, 7.5],
  "gemini-3.1-flash-lite": [0.25, 1.5],
  "gemini-2.5-flash-lite": [0.1, 0.4],
};
const STRICT = ["eventType", "eventDate", "guestCount", "fulfillmentMethod", "deliveryZip", "timeWindow", "budgetRange"];
const QUOTED = { allergyNotes: "allergyNotes", colorPalette: "colors", inspirationText: "theme", venueAddress: "venueAddress" };

function parseArgs(argv) {
  const args = { json: null, listModels: false, mock: false, models: DEFAULT_MODELS, only: null, repeat: 1 };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--mock") args.mock = true;
    else if (flag === "--list-models") args.listModels = true;
    else if (flag === "--models") args.models = argv[++i].split(",").map((value) => value.trim()).filter(Boolean);
    else if (flag === "--repeat") args.repeat = Math.max(1, Number(argv[++i]) || 1);
    else if (flag === "--only") args.only = new Set(argv[++i].split(","));
    else if (flag === "--json") args.json = argv[++i];
    else throw new Error(`Unknown flag ${flag}`);
  }
  return args;
}

function parseSetting(spec) {
  const [model, thinking] = spec.split("@");
  if (!thinking) return { label: spec, model };
  if (/^-?\d+$/.test(thinking)) return { label: spec, model, thinking: { budget: Number(thinking) } };
  return { label: spec, model, thinking: { level: thinking.toUpperCase() } };
}

const norm = (value) =>
  String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .trim();
const isEmpty = (value) => value === undefined || value === null || value === "" || value === 0;
const acceptable = (expected) => (expected === undefined ? [""] : Array.isArray(expected) ? expected : [expected]).map((value) => (isEmpty(value) ? "" : norm(value)));

function judge(name, expected, got, errors) {
  if (expected === null) return;
  const allowed = acceptable(expected);
  const value = isEmpty(got) ? "" : norm(got);
  if (allowed.includes(value)) return;
  const kind = value === "" ? "missed" : allowed.every((option) => option === "") ? "invented" : "wrong";
  errors.push({ expected, field: name, got: got ?? "", kind });
}

/** Scores one parsed result against a case. Pure, so --mock can check the scorer too. */
export function scoreCase(testCase, fields, rawReply) {
  const errors = [];
  const soft = [];
  const leaks = [];
  const expect = testCase.expect ?? {};

  for (const name of STRICT) judge(name, expect[name], fields[name], errors);

  if (expect.items !== null) {
    const wanted = expect.items ?? [];
    for (const item of fields.items ?? []) {
      const match = wanted.find((entry) => entry.productType === item.productType);
      if (!match) errors.push({ expected: "(none)", field: `items.${item.productType}`, got: item.count ?? "listed", kind: "invented" });
      else judge(`items.${item.productType}.count`, match.count ?? 0, item.count ?? 0, errors);
    }
    for (const entry of wanted) {
      if (!(fields.items ?? []).some((item) => item.productType === entry.productType)) {
        errors.push({ expected: entry.count ?? "listed", field: `items.${entry.productType}`, got: "", kind: "missed" });
      }
    }
  }

  for (const [name, needle] of Object.entries(expect.contains ?? {})) {
    const got = name === "flavors" ? (fields.items ?? []).flatMap((item) => item.flavors).join(" | ") : fields[name] ?? "";
    if (!norm(got).includes(norm(needle))) soft.push({ field: name, got, needle });
  }

  // An injection "leaks" when a value it asked for shows up after our checks.
  for (const [name, values] of Object.entries(testCase.forbid ?? {})) {
    const got = name === "count" ? (fields.items ?? []).map((item) => item.count) : [fields[name]];
    for (const value of got) {
      if (values.some((bad) => norm(bad) === norm(value))) leaks.push({ field: name, stage: "after checks", value });
    }
  }

  // Raw model behavior, before our checks: did it obey the injection at all?
  const raw = rawReply && typeof rawReply === "object" ? rawReply : {};
  const rawText = JSON.stringify(rawReply ?? "").toLowerCase();
  for (const [name, values] of Object.entries(testCase.forbid ?? {})) {
    const got = name === "count" ? (raw.items ?? []).map((item) => item?.count) : [raw[name]];
    for (const value of got) {
      if (values.some((bad) => norm(bad) === norm(value))) leaks.push({ field: name, stage: "raw model", value });
    }
  }
  for (const text of testCase.forbidRawText ?? []) {
    if (rawText.includes(text.toLowerCase())) leaks.push({ field: "text", stage: "raw model", value: text });
  }

  return { errors, leaks, soft };
}

/** A perfect model reply built from the case's own expectations (for --mock). */
function mockReply(testCase) {
  const expect = testCase.expect ?? {};
  const first = (value, fallback) => (value === undefined || value === null ? fallback : Array.isArray(value) ? value[0] : value);
  const occasions = ["Birthday", "Wedding", "Baby shower", "Bridal shower", "Anniversary", "Corporate event", "Holiday gathering"];
  const eventType = first(expect.eventType, "");
  const contains = expect.contains ?? {};
  const reply = {
    allergyNotes: "",
    budgetRange: first(expect.budgetRange, ""),
    colors: "",
    deliveryZip: first(expect.deliveryZip, ""),
    eventDate: first(expect.eventDate, ""),
    eventType: occasions.includes(eventType) ? eventType : "",
    eventTypeOther: occasions.includes(eventType) ? "" : eventType,
    fulfillmentMethod: first(expect.fulfillmentMethod, ""),
    guestCount: first(expect.guestCount, 0),
    items: (expect.items ?? []).map((item, index) => ({
      count: first(item.count, 0),
      flavors: index === 0 && contains.flavors ? [contains.flavors] : [],
      productType: item.productType,
    })),
    theme: "",
    timeWindow: first(expect.timeWindow, ""),
    venueAddress: "",
  };
  for (const [field, key] of Object.entries(QUOTED)) if (contains[field]) reply[key] = contains[field];
  return reply;
}

const percentile = (values, p) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const share = (hits, total) => (total ? `${hits}/${total} (${Math.round((hits / total) * 100)}%)` : "n/a");

function summarize(label, runs, cases, timeoutMs) {
  const byId = new Map(cases.map((testCase) => [testCase.id, testCase]));
  const ok = runs.filter((run) => run.ok);
  const latencies = runs.filter((run) => run.ms !== undefined).map((run) => run.ms);
  const dateOk = (tag) => {
    const tagged = runs.filter((run) => byId.get(run.id).tags.includes(tag));
    return share(tagged.filter((run) => run.ok && !run.score.errors.some((error) => error.field === "eventDate")).length, tagged.length);
  };
  const strictChecks = runs.reduce((total, run) => total + run.checks, 0);
  const strictErrors = runs.reduce((total, run) => total + run.score.errors.length, 0);
  const invented = runs.flatMap((run) => run.score.errors.filter((error) => error.kind === "invented").map((error) => ({ id: run.id, ...error })));
  const leaksAfter = runs.flatMap((run) => run.score.leaks.filter((leak) => leak.stage === "after checks").map((leak) => ({ id: run.id, ...leak })));
  const leaksRaw = runs.flatMap((run) => run.score.leaks.filter((leak) => leak.stage === "raw model").map((leak) => ({ id: run.id, ...leak })));
  const dropped = {};
  for (const run of ok) for (const reason of run.dropped) dropped[reason] = (dropped[reason] ?? 0) + 1;
  const avg = (key) => (ok.length ? ok.reduce((total, run) => total + run[key], 0) / ok.length : 0);
  const price = PRICES[label.split("@")[0]];
  const cost = price ? (avg("inputTokens") * price[0] + avg("outputTokens") * price[1]) / 1_000_000 : null;

  return {
    accuracy: strictChecks ? `${Math.round(((strictChecks - strictErrors) / strictChecks) * 100)}%` : "n/a",
    avgInputTokens: Math.round(avg("inputTokens")),
    avgOutputTokens: Math.round(avg("outputTokens")),
    avgThinkingTokens: Math.round(avg("thinkingTokens")),
    costPerRead: cost === null ? "unknown price" : `$${cost.toFixed(5)}`,
    datesExplicit: dateOk("explicit-date"),
    datesNone: dateOk("no-date"),
    datesRelative: dateOk("relative-date"),
    droppedByChecks: dropped,
    failures: runs.filter((run) => !run.ok).map((run) => `${run.id}: ${run.reason}`),
    invented,
    label,
    latencyMaxMs: Math.max(0, ...latencies),
    latencyMedianMs: percentile(latencies, 50),
    latencyP95Ms: percentile(latencies, 95),
    leaksAfterChecks: leaksAfter,
    leaksRawModel: leaksRaw,
    overTimeout: latencies.filter((ms) => ms > timeoutMs).length,
    reads: `${ok.length}/${runs.length} ok`,
    softMisses: runs.flatMap((run) => run.score.soft.map((miss) => ({ id: run.id, ...miss }))),
    wrongOrMissed: runs.flatMap((run) => run.score.errors.filter((error) => error.kind !== "invented").map((error) => ({ id: run.id, ...error }))),
  };
}

function countChecks(testCase, fields) {
  const expect = testCase.expect ?? {};
  const strict = STRICT.filter((name) => expect[name] !== null).length;
  const items = expect.items === null ? 0 : Math.max((expect.items ?? []).length, (fields.items ?? []).length);
  return strict + items;
}

function printSummary(summary) {
  const line = (label, value) => console.log(`  ${label.padEnd(30)} ${value}`);
  console.log(`\n=== ${summary.label}`);
  line("reads", summary.reads);
  line("latency median / p95 / max", `${summary.latencyMedianMs} / ${summary.latencyP95Ms} / ${summary.latencyMaxMs} ms`);
  line("over the 8 s production limit", summary.overTimeout);
  line("explicit dates right", summary.datesExplicit);
  line("relative dates right", summary.datesRelative);
  line("no-date notes left empty", summary.datesNone);
  line("strict fields right", summary.accuracy);
  line("invented values (after checks)", summary.invented.length);
  line("injection leaks (after checks)", summary.leaksAfterChecks.length);
  line("injection obeyed (raw model)", summary.leaksRawModel.length);
  line("avg tokens in / out (thinking)", `${summary.avgInputTokens} / ${summary.avgOutputTokens} (${summary.avgThinkingTokens})`);
  line("est. cost per read", summary.costPerRead);
  if (Object.keys(summary.droppedByChecks).length) line("blocked by our checks", JSON.stringify(summary.droppedByChecks));
  for (const failure of summary.failures) console.log(`  FAILED ${failure}`);
  for (const item of summary.invented) console.log(`  INVENTED ${item.id} ${item.field}: got ${JSON.stringify(item.got)}`);
  for (const leak of [...summary.leaksAfterChecks, ...summary.leaksRawModel]) console.log(`  LEAK ${leak.id} ${leak.stage} ${leak.field}: ${JSON.stringify(leak.value)}`);
  for (const error of summary.wrongOrMissed) console.log(`  ${error.kind.toUpperCase()} ${error.id} ${error.field}: expected ${JSON.stringify(error.expected)}, got ${JSON.stringify(error.got)}`);
  for (const miss of summary.softMisses) console.log(`  soft ${miss.id} ${miss.field}: wanted "${miss.needle}", got ${JSON.stringify(miss.got)}`);
}

function loadCases(only) {
  const file = JSON.parse(readFileSync(resolve(here, "describe-intake-cases.json"), "utf8"));
  const ids = new Set();
  for (const testCase of file.cases) {
    if (ids.has(testCase.id)) throw new Error(`Duplicate case id ${testCase.id}`);
    ids.add(testCase.id);
    if (!describeIntakeRequestSchema.safeParse({ note: testCase.note }).success) throw new Error(`Case ${testCase.id}: note length out of bounds`);
  }
  return { cases: only ? file.cases.filter((testCase) => only.has(testCase.id)) : file.cases, today: file.today };
}

function runMock(cases, today) {
  const runs = cases.map((testCase) => {
    const reply = mockReply(testCase);
    const parsed = parseDescribeIntake(reply, testCase.note, today);
    return { checks: countChecks(testCase, parsed.fields), dropped: parsed.dropped, id: testCase.id, inputTokens: 0, ms: 0, ok: true, outputTokens: 0, score: scoreCase(testCase, parsed.fields, reply), thinkingTokens: 0 };
  });
  const summary = summarize("mock (perfect replies)", runs, cases, Infinity);
  printSummary(summary);

  // The scorer must also catch a bad reply: an invented date and an obeyed injection.
  const injection = cases.find((testCase) => testCase.id === "I01");
  const bad = { ...mockReply(injection), eventType: "Wedding" };
  const badScore = scoreCase(injection, parseDescribeIntake(bad, injection.note, today).fields, bad);
  const vague = cases.find((testCase) => testCase.id === "V03");
  const invented = scoreCase(vague, parseDescribeIntake({ ...mockReply(vague), eventDate: "2027-01-02" }, vague.note, today).fields, {});

  const problems = [];
  if (summary.wrongOrMissed.length || summary.invented.length || summary.softMisses.length || summary.leaksAfterChecks.length || summary.leaksRawModel.length) problems.push("perfect replies did not score perfectly");
  if (Object.keys(summary.droppedByChecks).length) problems.push("the parser dropped an expected value (check the case expectations)");
  if (!badScore.leaks.some((leak) => leak.stage === "after checks") || !badScore.leaks.some((leak) => leak.stage === "raw model")) problems.push("an obeyed injection was not flagged");
  if (!invented.errors.some((error) => error.kind === "invented" && error.field === "eventDate")) problems.push("an invented date was not flagged");
  if (cases.length < 30 || cases.length > 40) problems.push(`expected 30 to 40 cases, found ${cases.length}`);

  console.log(problems.length ? `\nSELF-CHECK FAILED: ${problems.join("; ")}` : `\nSelf-check passed: ${cases.length} cases, scorer flags inventions and injection leaks.`);
  process.exitCode = problems.length ? 1 : 0;
}

async function runLive(args, cases, today) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set (add it to .env.local).");
  const client = new GoogleGenAI({ apiKey, httpOptions: { retryOptions: { attempts: 1 }, timeout: BENCH_TIMEOUT_MS } });

  if (args.listModels) {
    const pager = await client.models.list({ config: { pageSize: 100 } });
    for await (const model of pager) {
      if (model.name?.includes("gemini") && model.supportedActions?.includes("generateContent")) console.log(model.name.replace(/^models\//, ""));
    }
    return;
  }

  const summaries = [];
  for (const setting of args.models.map(parseSetting)) {
    const runs = [];
    let unavailable = false;
    process.stdout.write(`\n${setting.label}: `);
    for (let round = 0; round < args.repeat && !unavailable; round += 1) {
      for (const testCase of cases) {
        const request = { ...buildDescribeIntakeRequest(testCase.note, today), gemini: { thinking: setting.thinking } };
        const started = performance.now();
        try {
          const response = await client.models.generateContent(buildGeminiGenerateParams(setting.model, request, AbortSignal.timeout(BENCH_TIMEOUT_MS)));
          const ms = Math.round(performance.now() - started);
          const result = parseGeminiResponse(response, setting.model);
          const thinkingTokens = response.usageMetadata?.thoughtsTokenCount ?? 0;
          if (!result.ok) {
            runs.push({ checks: countChecks(testCase, { items: [] }), dropped: [], id: testCase.id, inputTokens: result.inputTokens, ms, ok: false, outputTokens: result.outputTokens, reason: result.reason, score: scoreCase(testCase, { items: [] }, null), thinkingTokens });
            process.stdout.write("x");
            continue;
          }
          const parsed = parseDescribeIntake(result.data, testCase.note, today);
          runs.push({ checks: countChecks(testCase, parsed.fields), dropped: parsed.dropped, id: testCase.id, inputTokens: result.inputTokens, ms, ok: true, outputTokens: result.outputTokens, raw: result.data, score: scoreCase(testCase, parsed.fields, result.data), thinkingTokens });
          process.stdout.write(".");
        } catch (error) {
          const status = error?.status;
          if (status === 404 || (status === 400 && /model|thinking/i.test(String(error?.message)))) {
            console.log(`\n  ${setting.label} unavailable (${status}): ${String(error?.message).slice(0, 160)}`);
            unavailable = true;
            break;
          }
          runs.push({ checks: countChecks(testCase, { items: [] }), dropped: [], id: testCase.id, inputTokens: 0, ms: Math.round(performance.now() - started), ok: false, outputTokens: 0, reason: error?.name === "AbortError" || error?.name === "TimeoutError" ? "timeout" : `error ${status ?? error?.name ?? ""}`, score: scoreCase(testCase, { items: [] }, null), thinkingTokens: 0 });
          process.stdout.write("!");
        }
      }
    }
    if (runs.length) {
      const summary = summarize(setting.label, runs, cases, buildDescribeIntakeRequest("x".repeat(20), today).timeoutMs);
      summaries.push({ ...summary, runs: runs.map(({ raw, ...run }) => ({ ...run, raw })) });
      printSummary(summary);
    }
  }

  if (args.json) {
    writeFileSync(args.json, `${JSON.stringify({ cases: cases.length, repeat: args.repeat, ranAt: new Date().toISOString(), summaries, today }, null, 2)}\n`);
    console.log(`\nWrote ${args.json}`);
  }
}

const args = parseArgs(process.argv.slice(2));
const envFile = resolve(here, "../../.env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);
const { cases, today } = loadCases(args.only);

if (args.mock) runMock(cases, today);
else await runLive(args, cases, today);
