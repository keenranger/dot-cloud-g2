import { gatherCopy } from "../i18n/gather";
import type { Locale } from "@/lib/locale";
const copy: Record<Locale, readonly string[]> = {
  en: [
    "Gather connections — draft update",
    "Gather is an optional alternative to the ChatGPT-only connection. Sign in to Gather using its Google or Apple sign-in, authorize your AI separately, then pair G2. Only agents you authorize can be selected; a connection does not promise availability or an answer. Disconnect the current Lens connection before changing accounts; no accounts are linked by matching email.",
    "Gather and your selected AI provider receive your question and answer under their own policies. Gather authorization expires after 30 days. Encrypted access and refresh tokens are deleted on the next lookup of the expired session or a bounded retention sweep. Inactivity, failed sweeps and backlogs can delay physical deletion beyond expiry. Its dispatch records contain a question hash, identifiers and status, not a second plaintext copy. Conversations retain the existing 30-day policy. Use Erase Lens conversation on the Gather setup page to erase text and dispatch records; G2 clears cached history on its next active poll. Disconnect ends authorization and device pairing and removes dispatch records. Expired records are removed by the retention sweep. No raw audio or camera images are sent to Gather by this integration.",
  ],
  ko: [
    "Gather 연결 — 개정 초안",
    "Gather는 기존 ChatGPT 전용 연결의 대안입니다. Gather의 Google 또는 Apple 로그인 후 AI를 별도로 승인하고 G2를 연결하세요. 승인한 에이전트만 선택할 수 있으며 연결이 가용성이나 답변을 보장하지 않습니다. 계정을 바꾸기 전에 기존 Lens 연결을 해제하세요. 이메일 일치로 계정을 연결하지 않습니다.",
    "Gather와 선택한 AI 제공자는 자체 정책에 따라 질문과 답변을 받습니다. Gather 승인은 30일 후 만료됩니다. 암호화된 접근·갱신 토큰은 만료된 세션의 다음 조회나 보존 정리 작업에서 삭제됩니다. 활동이 없거나 정리가 실패하거나 밀리면 실제 삭제가 만료 후로 늦어질 수 있습니다. 전송 기록에는 질문 해시, 식별자, 상태만 있고 중복 평문은 없습니다. 대화에는 기존 30일 정책이 적용됩니다. Gather 설정의 대화 삭제로 텍스트와 전송 기록을 지우면 G2 캐시는 다음 활성 조회 때 지워집니다. 연결 해제는 권한과 기기 연결을 종료하고 전송 기록을 제거합니다. 만료 기록은 보존 정리 작업으로 삭제됩니다. 이 통합은 원본 음성이나 카메라 이미지를 Gather로 보내지 않습니다.",
  ],
  de: [
    "Gather-Verbindungen — Entwurf",
    "Gather ist eine Alternative zur ChatGPT-Verbindung. Melde dich dort mit Google oder Apple an, autorisiere die KI separat und kopple G2. Nur autorisierte Agenten sind wählbar; Verfügbarkeit und Antworten sind nicht garantiert. Trenne die aktuelle Lens-Verbindung vor einem Kontowechsel. Gleiche E-Mail-Adressen verknüpfen keine Konten.",
    "Gather und der gewählte KI-Anbieter erhalten Fragen und Antworten nach ihren eigenen Regeln. Die Gather-Autorisierung endet nach 30 Tagen. Verschlüsselte Zugriffs- und Aktualisierungstokens werden beim nächsten Abruf der abgelaufenen Sitzung oder bei einer begrenzten Aufbewahrungsbereinigung gelöscht. Inaktivität, Fehler und Rückstände können die tatsächliche Löschung über den Ablauf hinaus verzögern. Versanddatensätze enthalten einen Fragenhash, Kennungen und Status, keinen zusätzlichen Klartext. Gespräche unterliegen weiter 30 Tagen. Lösche Texte und Versanddaten im Gather-Setup; G2 leert den Cache beim nächsten aktiven Abruf. Trennen beendet Autorisierung und Kopplung und entfernt Versanddaten. Abgelaufene Daten entfernt die Aufbewahrungsbereinigung. Keine Rohaufnahmen oder Kamerabilder gehen an Gather.",
  ],
  fr: [
    "Connexions Gather — projet de mise à jour",
    "Gather est une alternative à la connexion ChatGPT. Connectez-vous avec Google ou Apple, autorisez votre IA séparément puis associez G2. Seuls les agents autorisés sont proposés, sans garantie de disponibilité ni de réponse. Déconnectez Lens avant de changer de compte. Aucun compte n’est lié par une adresse identique.",
    "Gather et le fournisseur IA choisi reçoivent les questions et réponses selon leurs politiques. L’autorisation Gather expire après 30 jours. Les jetons d’accès et de renouvellement chiffrés sont supprimés à la prochaine consultation de la session expirée ou lors d’un nettoyage par lots limités. L’inactivité, les échecs et les retards de nettoyage peuvent différer la suppression physique après expiration. Le suivi contient un hachage, des identifiants et un état, sans copie du texte. Les conversations suivent la règle des 30 jours. Effacez les textes et le suivi dans les réglages Gather ; G2 vide son cache au prochain contrôle actif. Déconnecter retire l’autorisation, l’association et le suivi. Le nettoyage supprime les données expirées. Aucun son brut ni image caméra n’est envoyé à Gather.",
  ],
  es: [
    "Conexiones Gather — borrador de actualización",
    "Gather es una alternativa a ChatGPT. Inicia sesión con Google o Apple, autoriza tu IA por separado y vincula G2. Solo se ofrecen agentes autorizados, sin garantizar disponibilidad ni respuesta. Desconecta Lens antes de cambiar de cuenta. Un correo coincidente no vincula cuentas.",
    "Gather y el proveedor IA elegido reciben preguntas y respuestas según sus políticas. La autorización de Gather vence a los 30 días. Los tokens cifrados de acceso y renovación se eliminan en la siguiente consulta de la sesión vencida o en una limpieza por lotes limitados. La inactividad, los fallos y los registros pendientes pueden retrasar el borrado físico tras vencer. Los registros de envío contienen un hash, identificadores y estado, sin otra copia del texto. Las conversaciones conservan la política de 30 días. Borra texto y registros en los ajustes Gather; G2 limpia su caché en la siguiente consulta activa. Desconectar termina permisos y vinculación y elimina registros. La limpieza de retención elimina registros caducados. No se envían audio bruto ni imágenes a Gather.",
  ],
  it: [
    "Connessioni Gather — bozza di aggiornamento",
    "Gather è un’alternativa a ChatGPT. Accedi con Google o Apple, autorizza separatamente l’IA e abbina G2. Sono disponibili solo agenti autorizzati, senza garanzia di disponibilità o risposta. Disconnetti Lens prima di cambiare account. Le email uguali non collegano account.",
    "Gather e il fornitore IA scelto ricevono domande e risposte secondo le proprie regole. L’autorizzazione Gather scade dopo 30 giorni. I token cifrati di accesso e rinnovo vengono eliminati alla successiva consultazione della sessione scaduta o durante una pulizia a lotti limitati. Inattività, errori e arretrati possono ritardare la cancellazione fisica oltre la scadenza. I registri di invio contengono hash, identificatori e stato, senza una seconda copia del testo. Le conversazioni seguono la regola dei 30 giorni. Cancella testo e registri dalle impostazioni Gather; G2 svuota la cache al prossimo controllo attivo. Disconnettere termina autorizzazione e abbinamento e rimuove i registri. La pulizia rimuove quelli scaduti. Nessun audio grezzo o immagine è inviato a Gather.",
  ],
  ja: [
    "Gather接続 — 改定案",
    "GatherはChatGPT専用接続の代替です。GoogleまたはAppleでログインし、AIを別途承認してからG2をペアリングします。承認済みエージェントだけを選択でき、稼働や回答は保証されません。アカウント変更前にLens接続を解除してください。メール一致ではアカウントを結び付けません。",
    "Gatherと選択したAI提供者は各自の方針に従い質問と回答を受け取ります。Gatherの承認は30日後に期限切れとなります。暗号化したアクセス・更新トークンは、期限切れセッションの次回照会または件数を制限した整理で削除されます。利用がない場合や整理の失敗・滞留により、実際の削除が期限後に遅れることがあります。送信記録は質問ハッシュ、識別子、状態だけで重複した平文を含みません。会話には既存の30日方針が適用されます。Gather設定で会話を削除すると本文と送信記録が消え、G2キャッシュは次回の有効な取得時に消えます。接続解除は権限とペアリングを終了し送信記録を削除します。期限切れ記録は保持期間の整理で削除されます。音声原本やカメラ画像はGatherに送信しません。",
  ],
  zh: [
    "Gather 连接 — 更新草案",
    "Gather 是 ChatGPT 专用连接的替代方式。使用 Google 或 Apple 登录后，单独授权 AI，再配对 G2。只能选择已授权的智能体，不保证在线或回答。切换账号前请断开现有 Lens 连接；不会根据相同邮箱关联账号。",
    "Gather 和所选 AI 提供商按各自政策接收问题和回答。Gather 授权在30天后到期。加密的访问和刷新令牌会在下次查询过期会话或分批限量清理时删除。无活动、清理失败或积压可能使实际删除延迟到过期之后。发送记录仅含问题哈希、标识和状态，不含第二份明文。会话仍遵守30天保留政策。在 Gather 设置中删除会话会清除文本和发送记录；G2 在下次活动查询时清空缓存。断开会终止授权和配对并删除发送记录。过期记录由保留清理任务删除。此集成不会将原始音频或相机图片发送给 Gather。",
  ],
};
const retention: Record<Locale, string> = {
  en: "Text-free deduplication receipts expire after 62 days, covering the conversation and replay-fence lifetime.",
  ko: "평문 없는 중복 방지 기록은 대화 및 재전송 방지 기간을 포함해 62일 뒤 만료됩니다.",
  de: "Textfreie Dublettenbelege laufen nach 62 Tagen ab und decken Gespräch und Wiederholungssperre ab.",
  fr: "Les reçus sans texte expirent après 62 jours et couvrent la conversation et sa protection contre les répétitions.",
  es: "Los registros sin texto caducan a los 62 días y cubren la conversación y la protección contra repeticiones.",
  it: "I registri senza testo scadono dopo 62 giorni e coprono la conversazione e il blocco delle ripetizioni.",
  ja: "平文のない重複防止記録は会話と再送防止期間を含む62日後に期限切れとなります。",
  zh: "不含明文的去重记录在62天后到期，覆盖会话及重放保护期限。",
};
const throttle: Record<Locale, string> = {
  en: "Sign-in throttling uses a keyed, non-reversible source fingerprint, not a stored raw IP address. Its one-minute counters are removed by the retention sweep.",
  ko: "로그인 제한에는 원본 IP 대신 키로 보호한 복원 불가 출처 식별값을 사용합니다. 1분 제한 기록은 보존 정리 작업이 삭제합니다.",
  de: "Die Anmeldebegrenzung nutzt einen geheimnisgeschützten Quellenfingerabdruck statt der IP-Adresse. Einminütige Zähler entfernt die Aufbewahrungsbereinigung.",
  fr: "La limitation utilise une empreinte de source protégée par une clé, pas l’adresse IP brute. Les compteurs d’une minute sont supprimés par le nettoyage.",
  es: "El límite usa una huella de origen protegida con clave, no la IP original. La limpieza elimina los contadores de un minuto.",
  it: "Il limite usa un’impronta della fonte protetta da chiave, non l’IP originale. La pulizia elimina i contatori di un minuto.",
  ja: "ログイン制限はIP原本でなく鍵で保護した復元不能な接続元識別値を使用します。1分間の記録は保持期間の整理で削除されます。",
  zh: "登录限流使用由密钥保护、无法还原的来源指纹，不存储原始 IP。一分钟计数由保留清理任务删除。",
};
export default function GatherDisclosure({ locale }: { locale: Locale }) {
  const [title, ...paragraphs] = copy[locale];
  return (
    <section aria-labelledby="gather-disclosure">
      <h2 id="gather-disclosure">{title}</h2>
      {paragraphs.map((text) => (
        <p key={text}>{text}</p>
      ))}
      <p>{retention[locale]}</p>
      <p>{gatherCopy[locale][24]}</p>
      <p>{throttle[locale]}</p>
    </section>
  );
}

const legacyScope: Record<Locale, string> = {
  en: "The following ChatGPT account and service descriptions apply to the legacy ChatGPT connection. Gather connections use the separate sign-in, recipient and account-control rules in the Gather section below.",
  ko: "아래 ChatGPT 계정과 서비스 설명은 기존 ChatGPT 연결에 적용됩니다. Gather 연결에는 아래 Gather 절의 별도 로그인, 수신자 및 계정 제어 규칙이 적용됩니다.",
  de: "Die folgenden ChatGPT-Kontoangaben gelten für die bisherige ChatGPT-Verbindung. Für Gather gelten die gesonderten Anmelde-, Empfänger- und Kontoregeln im Gather-Abschnitt.",
  fr: "Les descriptions ChatGPT suivantes concernent la connexion ChatGPT existante. Gather suit les règles de connexion, destinataires et contrôle du compte de la section Gather.",
  es: "Las descripciones de ChatGPT siguientes se aplican a la conexión ChatGPT existente. Gather usa las reglas de acceso, destinatarios y control de cuenta de su sección.",
  it: "Le descrizioni ChatGPT seguenti valgono per la connessione ChatGPT esistente. Gather segue le regole di accesso, destinatari e controllo account nella sezione Gather.",
  ja: "以下のChatGPTアカウントとサービスの説明は既存のChatGPT接続に適用されます。Gather接続には下のGather節のログイン、送信先、アカウント操作の規則が適用されます。",
  zh: "下方 ChatGPT 账号和服务说明适用于原有 ChatGPT 连接。Gather 连接采用下方 Gather 部分的独立登录、接收方及账号控制规则。",
};
export function GatherLegacyScope({ locale }: { locale: Locale }) {
  return <p>{legacyScope[locale]}</p>;
}
