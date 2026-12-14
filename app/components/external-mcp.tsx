"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { TextArea } from "@astryxdesign/core/TextArea";
import { externalCopy } from "@/app/i18n/external";
import { copy } from "@/app/i18n/dashboard";
import type { Locale } from "@/lib/locale";

type State = { configured: false } | { configured: true; mcpUrl: string; connectionCount: number };
type Code = { code: string; expiresAt: string };
const endpoint = "/api/external-mcp/connection";

export default function ExternalMcp({ locale }: { locale: Locale }) {
  const t = externalCopy[locale];
  const dashboardCopy = copy[locale].dashboard;
  const [state, setState] = useState<State | null>(null);
  const [code, setCode] = useState<Code | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [addressNotice, setAddressNotice] = useState("");
  const generation = useRef(0);
  const codeField = useRef<HTMLInputElement | null>(null);
  const createButton = useRef<HTMLButtonElement | null>(null);
  const connectionSummary = useRef<HTMLElement | null>(null);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    setCode(null);
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const next = (await response.json()) as State;
      if (current === generation.current) setState(next);
    } catch {
      if (current === generation.current) {
        setState(null);
        setMessage(t.unavailable);
      }
    }
  }, [t.unavailable]);
  useEffect(() => {
    void refresh();
    const hide = () => {
      generation.current++;
      setCode(null);
      setBusy(false);
    };
    const visibility = () => (document.visibilityState === "hidden" ? hide() : void refresh());
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      hide();
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [refresh]);
  useEffect(() => {
    if (!code) return;
    codeField.current?.focus();
    const timer = setTimeout(
      () => {
        setCode(null);
        createButton.current?.focus();
      },
      Math.max(0, Date.parse(code.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [code]);
  async function copyValue(value: string, label: string, notify = setMessage) {
    setMessage("");
    setAddressNotice("");
    try {
      await navigator.clipboard.writeText(value);
      notify(`${label} · ${t.copied}`);
    } catch {
      notify(dashboardCopy.copyUnavailable);
    }
  }

  async function change(method: "POST" | "DELETE") {
    const current = ++generation.current;
    setBusy(true);
    setCode(null);
    setMessage("");
    try {
      const response = await fetch(endpoint, { method, cache: "no-store" });
      if (!response.ok) throw new Error();
      const result = (await response.json()) as Code;
      if (current !== generation.current) return;
      if (method === "POST") {
        if (!/^link_[a-f0-9]{64}$/.test(result.code) || !(Date.parse(result.expiresAt) > Date.now())) throw new Error();
        setCode(result);
      } else {
        setMessage(t.disconnected);
        setState((previous) => (previous?.configured ? { ...previous, connectionCount: 0 } : previous));
        connectionSummary.current?.focus();
      }
    } catch {
      if (current === generation.current) setMessage(t.failed);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  if (state?.configured === false) return null;
  if (!state)
    return message ? (
      <Text as="p" role="status">
        {message}
      </Text>
    ) : null;
  const prompt = dashboardCopy.dotPrompt(state.mcpUrl);
  return (
    <section aria-labelledby="external-mcp-title" className="external-setup">
      <Heading level={3} id="external-mcp-title">
        {t.title}
      </Heading>
      <ol className="steps">
        <li>
          <Link as="a" href="https://chatgpt.com/plugins" target="_blank" rel="noopener noreferrer" hasUnderline>
            {t.open}
            <span aria-hidden="true"> ↗</span>
            <span className="sr-only"> {copy[locale].page.newTab}</span>
          </Link>
          <p>{t.add}</p>
        </li>
        <li>
          {t.server}
          <HStack gap={2} vAlign="end" wrap="wrap" className="field-row">
            <div className="field-grow">
              <TextInput width="100%" id="external-mcp-address" label={t.address} value={state.mcpUrl} isReadOnly />
            </div>
            <Button
              variant="secondary"
              label={dashboardCopy.copyLabel(t.address)}
              onClick={() => void copyValue(state.mcpUrl, t.address, setAddressNotice)}
            >
              {dashboardCopy.copy}
            </Button>
          </HStack>
          <Text as="p" type="supporting" role="status">
            {addressNotice}
          </Text>
        </li>
        <li>{t.auth}</li>
        <li>
          {t.approve}
          <details>
            <summary>{t.permissions}</summary>
            <Text as="p" type="supporting">
              {t.permission}
            </Text>
          </details>
        </li>
        <li>{t.subscribe}</li>
      </ol>
      <Text as="p" type="supporting">
        {t.limit}
      </Text>
      <TextArea
        width="100%"
        id="external-dot-prompt"
        label={dashboardCopy.promptLabel}
        isReadOnly
        value={prompt}
        rows={4}
      />
      <HStack gap={4} vAlign="center" wrap="wrap">
        <Button label={dashboardCopy.copyPrompt} onClick={() => void copyValue(prompt, dashboardCopy.promptLabel)} />
        <Link as="a" href="#ask-title" hasUnderline>
          {t.next}
        </Link>
      </HStack>
      <Text as="p" role="status" aria-live="polite">
        {message}
      </Text>
      <details>
        <summary ref={connectionSummary}>
          {t.count}: {state.connectionCount}
        </summary>
        <Button variant="secondary" label={t.revoke} isDisabled={busy} onClick={() => void change("DELETE")} />
      </details>
      <details>
        <summary>{t.manual}</summary>
        <HStack gap={4} wrap="wrap">
          <Button
            ref={createButton}
            label={busy ? t.busy : t.create}
            isDisabled={busy}
            onClick={() => void change("POST")}
          />
        </HStack>
        {code && (
          <div>
            <TextInput ref={codeField} id="external-mcp-code" label={t.code} value={code.code} isReadOnly />
            <Text as="p">
              {t.expires}: {new Date(code.expiresAt).toLocaleTimeString(locale)}
            </Text>
            <Button label={t.copy} onClick={() => void copyValue(code.code, t.code)} />
          </div>
        )}
      </details>
    </section>
  );
}
