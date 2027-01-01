"use client";
import { useEffect, useRef, useState } from "react";
import type { Locale } from "@/lib/locale";

type Connection = { id: string; createdAt: string };
const endpoint = "/api/hey-even";
export default function HeyEven({
  locale,
  disabled = false,
  onConnectionsChange,
}: {
  locale: Locale;
  disabled?: boolean;
  onConnectionsChange?: (count: number | null) => void;
}) {
  const ko = locale === "ko";
  const [connections, setConnections] = useState<Connection[]>([]);
  const [url, setUrl] = useState("");
  const [issued, setIssued] = useState<{ id: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState("");
  const generation = useRef(0);
  const field = useRef<HTMLInputElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const read = async () => {
    const response = await fetch(endpoint, { cache: "no-store" });
    if (!response.ok) throw new Error();
    return (await response.json()) as { connections: Connection[]; chatUrl: string };
  };
  useEffect(() => {
    let mounted = true;
    const hide = () => {
      generation.current++;
      setIssued(null);
      setConnections([]);
      onConnectionsChange?.(null);
      setBusy(false);
    };
    const refresh = async () => {
      hide();
      setReady(false);
      const current = generation.current;
      try {
        const next = await read();
        if (mounted && current === generation.current) {
          setConnections(next.connections);
          onConnectionsChange?.(next.connections.length);
          setUrl(next.chatUrl);
          setReady(true);
          setNotice("");
        }
      } catch {
        if (mounted && current === generation.current) {
          setConnections([]);
          onConnectionsChange?.(null);
          setNotice(
            ko
              ? "로그인과 연결을 다시 확인하고 페이지를 새로 고쳐 재시도하세요."
              : "Check your sign-in and connection. Refresh this page to retry.",
          );
        }
      }
    };
    const visible = () => (document.visibilityState === "hidden" ? hide() : void refresh());
    void refresh();
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visible);
    return () => {
      mounted = false;
      generation.current++;
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [ko, disabled, onConnectionsChange]);
  useEffect(() => {
    if (issued) field.current?.focus();
  }, [issued]);
  async function change(method: "POST" | "DELETE", id?: string) {
    if (disabled) return;
    const current = ++generation.current;
    setIssued(null);
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method,
        cache: "no-store",
        ...(id ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) } : {}),
      });
      if (current !== generation.current) return;
      const conflict = method === "POST" && response.status === 409;
      if (!response.ok && !conflict) throw new Error();
      const result = conflict ? undefined : ((await response.json()) as { id: string; token?: string });
      if (current !== generation.current) return;
      const state = await read();
      if (current !== generation.current) return;
      setConnections(state.connections);
      onConnectionsChange?.(state.connections.length);
      setUrl(state.chatUrl);
      setReady(true);
      setNotice("");
      if (conflict) {
        setNotice(
          ko ? "기존 Hey Even 전용 자격을 폐기한 후 다시 발급하세요." : "Revoke a Hey Even connection before creating another.",
        );
      } else if (method === "POST") {
        if (
          !result?.token ||
          !/^he_[a-f0-9]{64}$/.test(result.token) ||
          !state.connections.some((item) => item.id === result.id)
        )
          throw new Error();
        setIssued({ id: result.id, token: result.token });
      } else {
        setNotice(ko ? "전용 자격을 폐기했습니다." : "Credential revoked.");
        create.current?.focus();
      }
    } catch {
      if (current === generation.current) {
        setIssued(null);
        setConnections([]);
        onConnectionsChange?.(null);
        setReady(false);
        setNotice(
          ko
            ? "작업을 완료하지 못했습니다. 페이지를 새로 고치세요."
            : "Could not complete the action. Refresh this page.",
        );
      }
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  async function copy(value: string) {
    const current = generation.current;
    try {
      await navigator.clipboard.writeText(value);
      if (current === generation.current) setNotice(ko ? "복사했습니다." : "Copied.");
    } catch {
      if (current === generation.current)
        setNotice(ko ? "필드에서 직접 선택하여 복사하세요." : "Select the field and copy manually.");
    }
  }
  return (
    <section aria-labelledby="hey-even-title" lang={ko ? "ko" : "en"}>
      <h3 id="hey-even-title">Hey Even · ChatGPT Dot</h3>
      <p>
        {ko
          ? "Even AI > Settings > Agent configuration > Custom agent에서 설정하고 활성화하세요. 아래 URL과 전용 자격을 각각 입력하세요. Lens 연결 키나 OpenAI API 키를 입력하지 마세요."
          : "In Even AI > Settings > Agent configuration > Custom agent, enter the URL and dedicated credential below, then select it as active. Do not use a Lens connection key or an OpenAI API key."}
      </p>
      <p>
        <a
          href="https://support.evenrealities.com/hc/en-us/articles/18505639031055-Custom-Agent-Setup-Guide"
          target="_blank"
          rel="noreferrer"
        >
          {ko ? "공식 설정 안내" : "Official setup guide"}
        </a>
      </p>
      <label>
        {ko ? "채팅 URL" : "Chat URL"}
        <input readOnly value={url} />
      </label>
      <button type="button" disabled={disabled || !ready || busy} onClick={() => copy(url)}>
        {ko ? "URL 복사" : "Copy URL"}
      </button>
      <p>
        {ko
          ? "전용 자격은 발급 직후 한 번만 표시됩니다. 숨기거나 페이지를 떠나면 다시 볼 수 없습니다. 필요하면 폐기하고 새로 발급하세요."
          : "The credential is shown once after creation. After hiding or leaving, revoke it and create another if needed."}
      </p>
      <button ref={create} type="button" disabled={disabled || !ready || busy} onClick={() => change("POST")}>
        {ko ? "Hey Even 전용 자격 발급" : "Create Hey Even credential"}
      </button>
      {issued && !disabled && (
        <div>
          <label>
            {ko ? "한 번 표시되는 전용 자격" : "One-time credential"}
            <input ref={field} readOnly autoComplete="off" spellCheck={false} value={issued.token} />
          </label>
          <button type="button" onClick={() => copy(issued.token)}>
            {ko ? "자격 복사" : "Copy credential"}
          </button>
          <button
            type="button"
            onClick={() => {
              generation.current++;
              setIssued(null);
              create.current?.focus();
            }}
          >
            {ko ? "숨기기" : "Hide"}
          </button>
        </div>
      )}
      <ul>
        {connections.map((connection) => (
          <li key={connection.id}>
            <time dateTime={connection.createdAt}>{connection.createdAt}</time>{" "}
            <button type="button" disabled={disabled || busy} onClick={() => change("DELETE", connection.id)}>
              {ko ? "전용 자격 폐기" : "Revoke credential"} ({connection.id.slice(0, 8)})
            </button>
          </li>
        ))}
      </ul>
      <p>
        {ko
          ? "Lens와 기존 Dot 문맥을 공유합니다. 같은 기기의 새 질문은 이전 대기를 대체하지만 이미 시작된 Dot 작업은 멈추지 않을 수 있습니다. Dot은 reply_to_g2로 답해야 합니다. send_message_to_g2는 Hey Even으로 전달되지 않고 Lens에 표시될 수 있습니다."
          : "This shares your existing Dot context with Lens. A new question on the same device replaces its previous wait, but may not stop work already started by Dot. Dot must answer with reply_to_g2; send_message_to_g2 does not reach Hey Even and may appear in Lens."}
      </p>
      <p role="status" aria-live="polite">
        {notice}
      </p>
    </section>
  );
}
