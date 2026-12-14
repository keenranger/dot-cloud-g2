"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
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
  const generation = useRef(0);
  const codeField = useRef<HTMLInputElement | null>(null);
  const createButton = useRef<HTMLButtonElement | null>(null);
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
        createButton.current?.focus();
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
  return (
    <section aria-labelledby="external-mcp-title">
      <Heading level={4} id="external-mcp-title">
        {t.title}
      </Heading>
      <Text as="p">{t.body}</Text>
      <TextInput id="external-mcp-address" label={t.address} value={state.mcpUrl} isReadOnly />
      <Text as="p" type="supporting">
        {t.permission}
      </Text>
      <Text as="p">
        {t.count}: {state.connectionCount}
      </Text>
      <Button label={t.revoke} isDisabled={busy} onClick={() => void change("DELETE")} />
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
            <Button
              label={t.copy}
              onClick={() => {
                void navigator.clipboard.writeText(code.code).then(
                  () => setMessage(t.copied),
                  () => setMessage(t.failed),
                );
              }}
            />
          </div>
        )}
      </details>
      <TextArea
        id="external-dot-prompt"
        label={dashboardCopy.promptLabel}
        isReadOnly
        value={dashboardCopy.dotPrompt(state.mcpUrl)}
        rows={6}
      />
      <Button
        label={dashboardCopy.copyPrompt}
        onClick={() => {
          void navigator.clipboard.writeText(dashboardCopy.dotPrompt(state.mcpUrl)).then(
            () => setMessage(t.copied),
            () => setMessage(t.failed),
          );
        }}
      />
      <Text as="p" role="status" aria-live="polite">
        {message}
      </Text>
    </section>
  );
}
