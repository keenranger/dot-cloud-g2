import type { Locale } from "@/lib/locale";

const en = {
  title: "External MCP connections — update of 14 December 2026",
  data: "If you connect through the separate public MCP service, that service forwards your tool requests and results between ChatGPT and this relay. It stores OAuth client details, grants, an opaque account identifier and encrypted relay access credentials in Cloudflare Workers KV; the relay stores credential hashes. Raw microphone audio still goes directly from your phone to Soniox. The public MCP service does not persist question or reply text.",
  login:
    "The browser carries the single-use proof automatically after approval; it is bound to the connection using PKCE. The default connection uses a one-time code issued only after signing in with ChatGPT on this website. It does not copy the website's OpenAI credentials or tokens. If an additional Google or separately registered ChatGPT login is enabled, the public service verifies an identity token and retains the stable account identifier; it does not retain the raw identity token or use email matching to link glasses accounts.",
  retention:
    "Connection codes expire after 10 minutes. Relay access expires after 90 days; OAuth access tokens last one hour and refresh grants last 30 days. Dynamic client registrations expire after 90 days unless renewed by use. Disconnect external connections on this website immediately invalidates relay access and stops future question-event delivery; OAuth records may remain until their expiry. Removing a plugin in ChatGPT alone may leave an existing event subscription until it expires. The existing 30-day conversation policy remains in effect.",
};
const texts: Record<Locale, typeof en> = {
  en,
  ko: {
    title: "외부 MCP 연결 — 2026년 12월 14일 추가",
    data: "별도 공개 MCP 서비스로 연결하면 이 서비스가 ChatGPT와 기존 릴레이 사이에서 도구 요청과 결과를 전달합니다. OAuth 클라이언트 정보, 권한, 불투명한 계정 식별자와 암호화된 릴레이 접근 자격증명을 Cloudflare Workers KV에 저장하고, 릴레이에는 자격증명의 해시를 저장합니다. 마이크 원본 음성은 계속 휴대폰에서 Soniox로 직접 전송됩니다. 공개 MCP 서비스는 질문이나 답변 텍스트를 영구 저장하지 않습니다.",
    login:
      "승인 후 브라우저가 일회용 증명을 자동으로 전달하며 PKCE로 해당 연결에 묶습니다. 기본 연결은 이 사이트에서 ChatGPT로 로그인한 뒤에만 발급할 수 있는 일회용 코드를 사용합니다. 사이트의 OpenAI 자격증명이나 토큰을 복사하지 않습니다. Google 또는 별도로 등록한 ChatGPT 로그인을 추가로 켜면 공개 서비스가 신원 토큰을 검증하고 안정적인 계정 식별자를 보관합니다. 원본 신원 토큰은 보관하지 않고 이메일 일치로 안경 계정을 연결하지 않습니다.",
    retention:
      "연결 코드는 10분, 릴레이 접근 권한은 90일 뒤 만료됩니다. OAuth 접근 토큰은 1시간, 갱신 권한은 30일 유지됩니다. 동적 클라이언트 등록은 사용으로 갱신되지 않으면 90일 뒤 만료됩니다. 이 사이트의 외부 연결 모두 해제는 릴레이 접근을 즉시 무효화하고 이후 질문 이벤트 전송을 중단합니다. OAuth 기록은 만료까지 남을 수 있습니다. ChatGPT에서 플러그인만 지우면 기존 이벤트 구독이 만료까지 남을 수 있습니다. 기존 대화의 30일 보존 정책은 계속 적용됩니다.",
  },
  de: {
    title: "Externe MCP-Verbindungen — Ergänzung vom 14. Dezember 2026",
    data: "Bei einer Verbindung über den separaten öffentlichen MCP-Dienst leitet dieser Werkzeuganfragen und Ergebnisse zwischen ChatGPT und dem Relay weiter. OAuth-Clientdaten, Berechtigungen, eine undurchsichtige Kontokennung und verschlüsselte Relay-Zugangsdaten liegen in Cloudflare Workers KV; das Relay speichert deren Hashwerte. Mikrofonaufnahmen gehen weiterhin direkt vom Telefon an Soniox. Der öffentliche MCP-Dienst speichert keine Frage- oder Antworttexte dauerhaft.",
    login:
      "Nach der Bestätigung übermittelt der Browser den Einmalnachweis automatisch, per PKCE an die Verbindung gebunden. Standardmäßig wird ein Einmalcode verwendet, der erst nach der ChatGPT-Anmeldung auf dieser Website ausgestellt wird. OpenAI-Zugangsdaten oder Tokens der Website werden nicht kopiert. Bei zusätzlicher Google-Anmeldung oder separat registrierter ChatGPT-Anmeldung prüft der öffentliche Dienst ein Identitätstoken und behält die stabile Kontokennung. Das ursprüngliche Identitätstoken wird nicht aufbewahrt; Brillenkonten werden nicht anhand gleicher E-Mail-Adressen verknüpft.",
    retention:
      "Codes gelten 10 Minuten, Relay-Zugriff 90 Tage, OAuth-Zugangstokens eine Stunde und Erneuerungsberechtigungen 30 Tage. Dynamische Clientregistrierungen laufen nach 90 Tagen ab, sofern sie nicht durch Nutzung erneuert werden. Das Trennen externer Verbindungen auf dieser Website sperrt den Relay-Zugriff sofort und beendet künftige Frageereignisse. OAuth-Datensätze können bis zum Ablauf bleiben. Nur das Entfernen des Plugins in ChatGPT kann ein Ereignisabonnement bis zum Ablauf bestehen lassen. Die bisherige 30-Tage-Regel für Gespräche gilt weiter.",
  },
  es: {
    title: "Conexiones MCP externas — actualización del 14 de diciembre de 2026",
    data: "Al usar el servicio MCP público separado, este transmite solicitudes de herramientas y resultados entre ChatGPT y el relay. Guarda datos del cliente OAuth, permisos, un identificador opaco de cuenta y credenciales cifradas en Cloudflare Workers KV; el relay guarda hashes de las credenciales. El audio sigue pasando directamente del teléfono a Soniox. El MCP público no conserva textos de preguntas ni respuestas.",
    login:
      "Tras la aprobación, el navegador transmite automáticamente una prueba de un solo uso vinculada a la conexión mediante PKCE. La conexión predeterminada usa un código de un solo uso emitido después de iniciar sesión con ChatGPT en este sitio. No copia credenciales ni tokens de OpenAI del sitio. Si se activa un acceso adicional con Google o un cliente ChatGPT registrado por separado, el servicio verifica un token de identidad y conserva el identificador estable de la cuenta. No conserva el token original ni vincula cuentas de gafas por coincidencia de correo.",
    retention:
      "Los códigos caducan en 10 minutos y el acceso al relay en 90 días. Los tokens OAuth duran una hora y los permisos de renovación 30 días. Los registros dinámicos de clientes caducan en 90 días salvo renovación por uso. Desconectar conexiones externas aquí invalida de inmediato el acceso al relay y detiene eventos futuros. Los registros OAuth pueden permanecer hasta caducar. Eliminar solo el plugin en ChatGPT puede mantener una suscripción de eventos hasta su caducidad. Sigue vigente la política de conversaciones de 30 días.",
  },
  fr: {
    title: "Connexions MCP externes — ajout du 14 décembre 2026",
    data: "Avec le service MCP public distinct, celui-ci transmet les requêtes d’outils et leurs résultats entre ChatGPT et le relais. Il conserve les informations des clients OAuth, les autorisations, un identifiant de compte opaque et des identifiants d’accès chiffrés dans Cloudflare Workers KV ; le relais conserve leurs empreintes. L’audio va toujours directement du téléphone à Soniox. Le MCP public ne conserve pas les textes des questions ou réponses.",
    login:
      "Après approbation, le navigateur transmet automatiquement la preuve à usage unique, liée à la connexion par PKCE. La connexion par défaut utilise un code à usage unique émis après la connexion avec ChatGPT sur ce site. Elle ne copie pas les identifiants ni les tokens OpenAI du site. Si une connexion Google ou ChatGPT enregistrée séparément est ajoutée, le service vérifie un token d’identité et conserve l’identifiant stable du compte. Il ne conserve pas le token d’origine et ne relie pas les comptes de lunettes par correspondance d’adresse e-mail.",
    retention:
      "Les codes expirent après 10 minutes, l’accès au relais après 90 jours, les tokens OAuth après une heure et les autorisations de renouvellement après 30 jours. Les inscriptions dynamiques des clients expirent après 90 jours sauf renouvellement par utilisation. Déconnecter les connexions externes sur ce site invalide immédiatement l’accès au relais et arrête les futurs événements. Les données OAuth peuvent rester jusqu’à expiration. Retirer seulement le plugin dans ChatGPT peut laisser un abonnement actif jusqu’à expiration. La règle de 30 jours pour les conversations reste applicable.",
  },
  it: {
    title: "Connessioni MCP esterne — aggiunta del 14 dicembre 2026",
    data: "Con il servizio MCP pubblico separato, questo inoltra richieste degli strumenti e risultati tra ChatGPT e il relay. Memorizza dettagli dei client OAuth, autorizzazioni, un identificatore opaco dell’account e credenziali cifrate in Cloudflare Workers KV; il relay conserva gli hash delle credenziali. L’audio continua ad andare direttamente dal telefono a Soniox. Il MCP pubblico non conserva i testi di domande o risposte.",
    login:
      "Dopo l’approvazione, il browser trasmette automaticamente la prova monouso, legata alla connessione tramite PKCE. La connessione predefinita usa un codice monouso emesso dopo l’accesso con ChatGPT su questo sito. Non copia credenziali o token OpenAI del sito. Se si abilita un accesso aggiuntivo Google o ChatGPT registrato separatamente, il servizio verifica un token di identità e conserva l’identificatore stabile dell’account. Non conserva il token originale e non collega account degli occhiali confrontando le email.",
    retention:
      "I codici scadono dopo 10 minuti e l’accesso al relay dopo 90 giorni. I token OAuth durano un’ora e le autorizzazioni di rinnovo 30 giorni. Le registrazioni dinamiche dei client scadono dopo 90 giorni salvo rinnovo tramite uso. Disconnettere le connessioni esterne qui invalida immediatamente l’accesso al relay e interrompe eventi futuri. I dati OAuth possono restare fino alla scadenza. Rimuovere solo il plugin da ChatGPT può lasciare una sottoscrizione attiva fino alla scadenza. Resta valida la regola di 30 giorni per le conversazioni.",
  },
  ja: {
    title: "外部MCP接続 — 2026年12月14日追記",
    data: "別の公開MCPサービスで接続すると、ChatGPTとリレー間のツール要求と結果をそのサービスが中継します。OAuthクライアント情報、許可、不透明なアカウント識別子と暗号化されたアクセス認証情報をCloudflare Workers KVに保存し、リレーには認証情報のハッシュを保存します。音声は引き続き電話からSonioxへ直接送信されます。公開MCPサービスは質問や返信の本文を永続保存しません。",
    login:
      "承認後、ブラウザがワンタイム証明を自動で転送し、PKCEで接続に結び付けます。標準の接続は、このサイトでChatGPTにログインした後に発行できるワンタイムコードを使用します。サイトのOpenAI認証情報やトークンをコピーしません。Googleまたは別途登録したChatGPTログインを追加した場合、公開サービスはIDトークンを検証し、安定したアカウント識別子を保存します。元のIDトークンは保持せず、メールアドレスの一致でメガネのアカウントを結び付けません。",
    retention:
      "コードは10分、リレーのアクセス権は90日、OAuthアクセストークンは1時間、更新許可は30日で期限切れになります。動的クライアント登録は利用で更新されなければ90日で失効します。このサイトで外部接続を解除すると、リレーへのアクセスを直ちに無効化し、今後の質問イベント送信を停止します。OAuthの記録は期限まで残る場合があります。ChatGPTでプラグインだけを削除すると、イベント購読が期限まで残る場合があります。会話の30日保存ポリシーは引き続き適用されます。",
  },
  zh: {
    title: "外部MCP连接 — 2026年12月14日补充",
    data: "使用独立公开MCP服务连接时，该服务会在ChatGPT和中继之间转发工具请求及结果。它在Cloudflare Workers KV中保存OAuth客户端信息、授权、不透明账号标识和加密的中继访问凭据；中继保存凭据哈希。原始音频仍直接从手机发送至Soniox。公开MCP服务不持久保存问题或回复正文。",
    login:
      "批准后浏览器会自动传递一次性证明，并通过PKCE与该连接绑定。默认连接使用在本网站通过ChatGPT登录后才能签发的一次性代码，不复制网站的OpenAI凭据或令牌。如果启用额外的Google登录或单独注册的ChatGPT登录，公开服务会验证身份令牌并保留稳定账号标识，不保留原始身份令牌，也不会根据邮箱相同来关联眼镜账号。",
    retention:
      "代码10分钟后到期，中继访问权90天后到期，OAuth访问令牌有效1小时，刷新授权有效30天。动态客户端注册在90天后到期，使用时可续期。在本网站断开外部连接会立即使中继访问失效并停止后续问题事件。OAuth记录可能保留至到期。仅在ChatGPT删除插件，已有事件订阅仍可能保留至到期。现有对话30天保留政策继续适用。",
  },
};

export default function ExternalPrivacy({ locale }: { locale: Locale }) {
  const t = texts[locale];
  return (
    <section aria-labelledby="external-privacy-title">
      <h2 id="external-privacy-title">{t.title}</h2>
      <p>{t.data}</p>
      <p>{t.login}</p>
      <p>{t.retention}</p>
    </section>
  );
}
