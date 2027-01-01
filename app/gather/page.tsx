"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { AUTONYMS, LOCALES, parseLocale, resolveLocale, type Locale } from "@/lib/locale";
import { gatherCopy } from "../i18n/gather";
import GatherDisclosure from "../components/gather-disclosure";

export default function GatherSetup() {
  const [gatherUrl, setGatherUrl] = useState<string | null>(null);
  const [locale, setLocale] = useState<Locale>("en");
  const t = gatherCopy[locale];
  const [agents, setAgents] = useState<{ agentId: string; name: string }[]>([]),
    [selected, setSelected] = useState("");
  const [code, setCode] = useState(""),
    [notice, setNotice] = useState(""),
    [connection, setConnection] = useState(""),
    [server, setServer] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setServer(window.location.origin);
    void fetch("/api/gather/configuration")
      .then(async (response) => {
        if (response.ok) setGatherUrl(z.object({ app: z.string().url() }).parse(await response.json()).app);
      })
      .catch(() => {});
    const params = new URLSearchParams(window.location.search);
    const language = resolveLocale({ query: params.get("lang"), acceptLanguage: navigator.language });
    setLocale(language);
    if (params.has("disconnected"))
      setNotice(gatherCopy[language][["failed", "unavailable"].includes(params.get("disconnected") ?? "") ? 28 : 29]);
    if (params.has("error") || params.has("denied")) setNotice(gatherCopy[language][19]);
    void fetch("/api/gather/session")
      .then(async (response) => {
        if (response.ok) {
          const result = z.object({ connection: z.string() }).parse(await response.json());
          setConnection(result.connection);
        }
      })
      .catch(() => {});
    const hide = () => {
      if (document.hidden) setCode("");
    };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);
  async function run(action: string, body?: unknown) {
    if (action === "erase" && !window.confirm(t[23])) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/gather/" + action, {
        method: body === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = z
        .object({
          agents: z.array(z.object({ agentId: z.string(), name: z.string() })).default([]),
          selected: z.string().nullable().optional(),
          code: z.string().optional(),
        })
        .parse(await response.json());
      if (!response.ok) throw Error();
      if (action === "agents") {
        setAgents(result.agents);
        setSelected(result.selected ?? "");
        setNotice(result.agents.length ? t[20] : t[22]);
      } else {
        if (action === "select") setSelected((body as { agentId: string }).agentId);
        if (action === "pairing") setCode(result.code ?? "");
        if (action === "erase") setCode("");
        setNotice(t[18]);
      }
    } catch {
      setCode("");
      setNotice(t[19]);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="shell" lang={locale} style={{ padding: 24, maxWidth: 720 }}>
      <label>
        Language{" "}
        <select value={locale} onChange={(event) => setLocale(parseLocale(event.target.value) ?? "en")}>
          {LOCALES.map((value) => (
            <option key={value} value={value}>
              {AUTONYMS[value]}
            </option>
          ))}
        </select>
      </label>
      <h1>{t[0]}</h1>
      <p role="status">{connection ? `${t[17]} ${connection}` : t[16]}</p>
      <GatherDisclosure locale={locale} />
      <h2>{t[1]}</h2>
      <form action="/api/gather/start" method="post">
        <button disabled={busy || !!connection}>{t[2]}</button>
      </form>
      <h2>{t[3]}</h2>
      <p>{t[20]}</p>
      <p>
        {gatherUrl ? (
          <a href={gatherUrl} target="_blank" rel="noreferrer">
            {t[4]}
          </a>
        ) : (
          t[4]
        )}
      </p>
      <button disabled={busy} onClick={() => void run("agents")}>
        {t[5]}
      </button>
      <label>
        {t[6]}{" "}
        <select
          disabled={busy || !agents.length}
          value={selected}
          onChange={(event) => void run("select", { agentId: event.target.value })}
        >
          <option value="" disabled>
            {t[7]}
          </option>
          {agents.map((agent) => (
            <option key={agent.agentId} value={agent.agentId}>
              {agent.name}
            </option>
          ))}
        </select>
      </label>
      <h2>{t[8]}</h2>
      <p>{t[21]}</p>
      <button disabled={busy || !selected} onClick={() => void run("pairing", {})}>
        {t[9]}
      </button>
      {code && (
        <div>
          <p>{server}</p>
          <label>
            {t[10]} <input readOnly value={code} autoComplete="off" onFocus={(event) => event.target.select()} />
          </label>
          <button onClick={() => setCode("")}>{t[11]}</button>
        </div>
      )}
      <button disabled={busy || !connection} onClick={() => void run("recover", {})}>
        {t[12]}
      </button>
      <button disabled={busy || !connection} onClick={() => void run("erase", {})}>
        {t[13]}
      </button>
      <p role="status" aria-live="polite">
        {notice}
      </p>
      <details>
        <summary>{t[14]}</summary>
        <p>{t[24]}</p>
        <form action="/api/gather/disconnect" method="post">
          <label>
            <input type="radio" name="retention" value="keep" required />
            {t[25]}
          </label>
          <label>
            <input type="radio" name="retention" value="erase" required />
            {t[26]}
          </label>
          <label>
            <input type="checkbox" name="confirm" value="disconnect" required />
            {t[27]}
          </label>
          <button disabled={busy}>{t[14]}</button>
        </form>
      </details>
      <p>
        <Link href={"/?lang=" + locale}>{t[15]}</Link>
      </p>
    </main>
  );
}
