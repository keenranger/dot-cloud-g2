import type { Locale } from "@/lib/locale";

const en = {
  title: "Connect your glasses to ChatGPT",
  signIn: "Sign in with ChatGPT",
  account: "Glasses account",
  body: "Allow the public Dots Lens connection to read pending questions, subscribe to new questions, send replies and messages to your glasses, and apply the existing retention policy?",
  warning:
    "Each glasses account supports one Dot subscription. A new subscription can replace your current Dot. Approving here does not change it yet.",
  next: "After approval, you return to ChatGPT automatically. No connection code to copy. Access lasts up to 90 days; you can disconnect external connections in your glasses settings at any time.",
  approve: "Connect and return to ChatGPT",
  deny: "Cancel",
  invalid: "This connection request is invalid or has expired. Start again from ChatGPT.",
};
export const connectCopy: Record<Locale, typeof en> = {
  en,
  ko: {
    title: "내 안경을 ChatGPT에 연결",
    signIn: "ChatGPT로 로그인",
    account: "안경 계정",
    body: "공개 Dots Lens 연결에 대기 중인 질문 읽기, 새 질문 구독, 안경 답변·메시지 전송과 기존 보존 정책 실행을 허용할까요?",
    warning:
      "안경 계정 하나에는 Dot 구독 하나만 지원합니다. 새 구독은 현재 Dot을 대체할 수 있습니다. 여기서 승인하는 것만으로는 기존 구독이 바뀌지 않습니다.",
    next: "승인하면 ChatGPT로 자동으로 돌아갑니다. 연결 코드를 복사할 필요가 없습니다. 접근 권한은 최대 90일 유지되며 안경 설정에서 언제든 외부 연결을 해제할 수 있습니다.",
    approve: "연결하고 ChatGPT로 돌아가기",
    deny: "취소",
    invalid: "유효하지 않거나 만료된 연결 요청입니다. ChatGPT에서 다시 시작하세요.",
  },
  de: {
    title: "Brille mit ChatGPT verbinden",
    signIn: "Mit ChatGPT anmelden",
    account: "Brillenkonto",
    body: "Der öffentlichen Dots-Lens-Verbindung erlauben, offene Fragen zu lesen, neue Fragen zu abonnieren, Antworten und Nachrichten an die Brille zu senden und die bestehende Aufbewahrungsregel anzuwenden?",
    warning:
      "Pro Brillenkonto ist ein Dot-Abonnement möglich. Ein neues kann das aktuelle ersetzen. Diese Bestätigung allein ändert es noch nicht.",
    next: "Nach der Bestätigung kehrst du automatisch zu ChatGPT zurück. Kein Code zum Kopieren. Der Zugriff gilt bis zu 90 Tage und lässt sich jederzeit in den Brilleneinstellungen trennen.",
    approve: "Verbinden und zu ChatGPT zurückkehren",
    deny: "Abbrechen",
    invalid: "Diese Anfrage ist ungültig oder abgelaufen. Starte erneut in ChatGPT.",
  },
  es: {
    title: "Conecta tus gafas a ChatGPT",
    signIn: "Iniciar sesión con ChatGPT",
    account: "Cuenta de gafas",
    body: "¿Permitir a la conexión pública Dots Lens leer preguntas pendientes, suscribirse a nuevas preguntas, enviar respuestas y mensajes a tus gafas y aplicar la política de conservación existente?",
    warning:
      "Cada cuenta admite una suscripción de Dot. Una nueva puede sustituir a la actual. Esta aprobación por sí sola aún no la cambia.",
    next: "Tras aprobar, volverás a ChatGPT automáticamente, sin copiar códigos. El acceso dura hasta 90 días; puedes desconectar las conexiones externas en los ajustes de gafas en cualquier momento.",
    approve: "Conectar y volver a ChatGPT",
    deny: "Cancelar",
    invalid: "Solicitud no válida o caducada. Empieza de nuevo desde ChatGPT.",
  },
  fr: {
    title: "Connecter vos lunettes à ChatGPT",
    signIn: "Se connecter avec ChatGPT",
    account: "Compte de lunettes",
    body: "Autoriser la connexion publique Dots Lens à lire les questions en attente, s’abonner aux nouvelles questions, envoyer des réponses et messages aux lunettes et appliquer la règle de conservation existante ?",
    warning:
      "Un compte prend en charge un abonnement Dot. Un nouveau peut remplacer l’actuel. Cette approbation seule ne le modifie pas encore.",
    next: "Après approbation, vous revenez automatiquement à ChatGPT, sans copier de code. L’accès dure au plus 90 jours ; vous pouvez déconnecter les connexions externes dans les réglages des lunettes à tout moment.",
    approve: "Connecter et revenir à ChatGPT",
    deny: "Annuler",
    invalid: "Demande invalide ou expirée. Recommencez depuis ChatGPT.",
  },
  it: {
    title: "Collega gli occhiali a ChatGPT",
    signIn: "Accedi con ChatGPT",
    account: "Account degli occhiali",
    body: "Consentire alla connessione pubblica Dots Lens di leggere domande in attesa, iscriversi alle nuove domande, inviare risposte e messaggi agli occhiali e applicare la regola di conservazione esistente?",
    warning:
      "Ogni account supporta un abbonamento Dot. Uno nuovo può sostituire quello attuale. Questa approvazione da sola non lo modifica ancora.",
    next: "Dopo l’approvazione torni automaticamente a ChatGPT, senza copiare codici. L’accesso dura fino a 90 giorni; puoi disconnettere le connessioni esterne nelle impostazioni degli occhiali in qualsiasi momento.",
    approve: "Collega e torna a ChatGPT",
    deny: "Annulla",
    invalid: "Richiesta non valida o scaduta. Ricomincia da ChatGPT.",
  },
  ja: {
    title: "メガネをChatGPTに接続",
    signIn: "ChatGPTでログイン",
    account: "メガネのアカウント",
    body: "公開Dots Lens接続に、未回答の質問の閲覧、新しい質問の購読、メガネへの返信・メッセージ送信、既存の保存ポリシーの実行を許可しますか？",
    warning:
      "各アカウントのDot購読は1つです。新しい購読が現在のDotを置き換える場合があります。この承認だけではまだ変更されません。",
    next: "承認後はChatGPTに自動で戻ります。コードのコピーは不要です。アクセスは最大90日で、メガネの設定からいつでも外部接続を解除できます。",
    approve: "接続してChatGPTに戻る",
    deny: "キャンセル",
    invalid: "無効または期限切れの接続要求です。ChatGPTからやり直してください。",
  },
  zh: {
    title: "将眼镜连接至ChatGPT",
    signIn: "使用ChatGPT登录",
    account: "眼镜账号",
    body: "允许公开Dots Lens连接读取待回答问题、订阅新问题、向眼镜发送回复与消息并执行现有保留策略吗？",
    warning: "每个账号支持一个Dot订阅。新订阅可能替换当前Dot。仅在此批准还不会更改现有订阅。",
    next: "批准后会自动返回ChatGPT，无需复制代码。访问权限最长90天，可随时在眼镜设置中断开外部连接。",
    approve: "连接并返回ChatGPT",
    deny: "取消",
    invalid: "连接请求无效或已过期。请从ChatGPT重新开始。",
  },
};
