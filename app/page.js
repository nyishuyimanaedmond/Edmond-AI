"use client";

import JSZip from "jszip";
import { useEffect, useMemo, useRef, useState } from "react";

const STORAGE_KEY = "edmond_ai_guest_chats_v1";
const INSTALLED_KEY = "edmond_ai_installed_v1";
const MAX_FILE_BYTES = 12 * 1024 * 1024; // 12 MB

const AUTHOR_INFO = {
  name: "Edmond NYISHUYIMANA",
  email: "nyishuyimanaedmond3@gmail.com",
  phone: "62515736",
};

const DEFAULT_CHATS = [
  {
    id: "default-chat",
    title: "Nouvelle discussion",
    messages: [],
  },
];

const LANGUAGES = [
  { value: "auto", label: "Auto (Toutes les langues)", speechLang: "fr-FR" },
  { value: "fr", label: "Français", speechLang: "fr-FR" },
  { value: "en", label: "English", speechLang: "en-US" },
  { value: "sw", label: "Kiswahili", speechLang: "sw-KE" },
  { value: "es", label: "Español", speechLang: "es-ES" },
  { value: "custom", label: "Langue personnalisée...", speechLang: "fr-FR" },
];

const TEXT_EXTENSIONS = [
  ".txt",
  ".md",
  ".csv",
  ".json",
  ".xml",
  ".html",
  ".css",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".py",
  ".java",
  ".c",
  ".cpp",
  ".sql",
  ".log",
  ".yaml",
  ".yml",
];

function isTextLikeFile(file) {
  const mime = (file?.type || "").toLowerCase();
  const name = (file?.name || "").toLowerCase();
  if (
    mime.startsWith("text/") ||
    mime.includes("json") ||
    mime.includes("csv")
  ) {
    return true;
  }
  return TEXT_EXTENSIONS.some((ext) => name.endsWith(ext));
}

function isDocxFile(file) {
  const name = (file?.name || "").toLowerCase();
  return (
    name.endsWith(".docx") ||
    file?.type ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
}

function decodeXmlEntities(text = "") {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

async function extractDocxTextClient(file) {
  try {
    const buffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const xmlTargets = Object.keys(zip.files)
      .filter((name) =>
        /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml\$/i.test(
          name
        )
      )
      .sort();

    const chunks = [];
    for (const target of xmlTargets) {
      const xml = await zip.files[target].async("string");
      const text = decodeXmlEntities(
        xml
          .replace(/<\/w:p>/g, "\n")
          .replace(/<\/w:tr>/g, "\n")
          .replace(/<w:tab\s*\/?>/g, "\t")
          .replace(/<w:br\s*\/?>/g, "\n")
          .replace(/<[^>]+>/g, " ")
      )
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (text) chunks.push(text);
    }
    return chunks.join("\n\n").trim();
  } catch {
    return "";
  }
}

function getSpeechLang(languageMode, customLanguage) {
  const found = LANGUAGES.find((l) => l.value === languageMode);
  if (languageMode === "custom") {
    const raw = (customLanguage || "").toLowerCase();
    if (raw.includes("en")) return "en-US";
    if (raw.includes("sw")) return "sw-KE";
    if (raw.includes("es")) return "es-ES";
    return "fr-FR";
  }
  return found?.speechLang || "fr-FR";
}

function cleanTextForSpeech(text) {
  return (text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*#_`~>-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      const base64 = result.includes(",") ? result.split(",")[1] : "";
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function checkStandaloneMode() {
  if (typeof window === "undefined") return false;
  const mediaStandalone =
    window.matchMedia &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone = Boolean(window.navigator?.standalone);
  return mediaStandalone || iosStandalone;
}

export default function HomePage() {
  const [chats, setChats] = useState(DEFAULT_CHATS);
  const [activeChatId, setActiveChatId] = useState("default-chat");
  const [searchQuery, setSearchQuery] = useState("");
  const [input, setInput] = useState("");
  const [languageMode, setLanguageMode] = useState("auto");
  const [customLanguage, setCustomLanguage] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const [isOnline, setIsOnline] = useState(true);
  const [offlineNotice, setOfflineNotice] = useState("");

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);

  const [installPrompt, setInstallPrompt] = useState(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showOpenBanner, setShowOpenBanner] = useState(false);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [installing, setInstalling] = useState(false);

  const [attachedFile, setAttachedFile] = useState(null);

  const [isRecording, setIsRecording] = useState(false);
  const [pendingAudio, setPendingAudio] = useState(null);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speakingMessageId, setSpeakingMessageId] = useState(null);

  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const inputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setChats(parsed);
          setActiveChatId(parsed[0].id);
        }
      }
    } catch {
      // Ignore invalid localStorage data
    }
  }, []);

  useEffect(() => {
    try {
      const safeChats = chats.map((c) => ({
        ...c,
        messages: c.messages.map(({ audioUrl, imageUrl, ...rest }) => rest),
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(safeChats));
    } catch {
      // Ignore storage quota issues
    }
  }, [chats]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    setIsOnline(navigator.onLine);

    const handleOnline = () => {
      setIsOnline(true);
      setOfflineNotice("");
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    let handleControllerChange = null;

    if ("serviceWorker" in navigator) {
      let refreshing = false;
      handleControllerChange = () => {
        if (refreshing) return;
        refreshing = true;
        try {
          if (!sessionStorage.getItem("edmond_sw_reloaded")) {
            sessionStorage.setItem("edmond_sw_reloaded", "1");
            window.location.reload();
          }
        } catch {
          window.location.reload();
        }
      };

      navigator.serviceWorker.addEventListener(
        "controllerchange",
        handleControllerChange
      );

      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((reg) => reg.update().catch(() => {}))
        .catch(() => {});
    }

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      if (handleControllerChange && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener(
          "controllerchange",
          handleControllerChange
        );
      }
    };
  }, []);

  useEffect(() => {
    const standalone = checkStandaloneMode();
    setIsStandalone(standalone);

    try {
      const savedInstalled = localStorage.getItem(INSTALLED_KEY) === "1";
      if (standalone || savedInstalled) {
        setIsInstalled(true);
      }
    } catch {
      // Ignore
    }

    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };

    const handleAppInstalled = () => {
      setInstallPrompt(null);
      setIsInstalled(true);
      setShowOpenBanner(true);
      setShowInstallHelp(false);
      try {
        localStorage.setItem(INSTALLED_KEY, "1");
      } catch {
        // Ignore
      }
    };

    const mediaQuery = window.matchMedia?.("(display-mode: standalone)");
    const handleDisplayChange = () => {
      const nowStandalone = checkStandaloneMode();
      setIsStandalone(nowStandalone);
      if (nowStandalone) {
        setIsInstalled(true);
        setShowOpenBanner(false);
      }
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);
    mediaQuery?.addEventListener?.("change", handleDisplayChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
      mediaQuery?.removeEventListener?.("change", handleDisplayChange);
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 100);
    return () => clearTimeout(timer);
  }, [activeChatId]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) || chats[0],
    [chats, activeChatId]
  );

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter((c) => (c.title || "").toLowerCase().includes(q));
  }, [chats, searchQuery]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeChat?.messages?.length, isLoading]);

  async function handleFileSelect(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_FILE_BYTES) {
      alert("Fichier trop volumineux (maximum 12 Mo).");
      e.target.value = "";
      return;
    }

    const mimeType = file.type || "application/octet-stream";
    const isImage = mimeType.startsWith("image/");
    const docx = isDocxFile(file);
    const textLike = isTextLikeFile(file);

    try {
      const base64 =
        isImage || mimeType === "application/pdf" || docx
          ? await blobToBase64(file)
          : null;

      let textContent = null;
      if (textLike) {
        textContent = await file.text();
      } else if (docx) {
        textContent = await extractDocxTextClient(file);
      }

      const previewUrl = isImage ? URL.createObjectURL(file) : null;

      setAttachedFile({
        name: file.name,
        mimeType,
        size: file.size,
        isImage,
        isDocx: docx,
        previewUrl,
        base64,
        textContent,
      });

      setTimeout(() => inputRef.current?.focus(), 60);
    } catch {
      alert("Impossible de lire ce fichier.");
    } finally {
      e.target.value = "";
    }
  }

  async function handleInstallApp() {
    if (installing) return;

    if (installPrompt) {
      setInstalling(true);
      try {
        installPrompt.prompt();
        const choice = await installPrompt.userChoice;
        if (choice?.outcome === "accepted") {
          setIsInstalled(true);
          setShowOpenBanner(true);
          setShowInstallHelp(false);
          try {
            localStorage.setItem(INSTALLED_KEY, "1");
          } catch {
            // Ignore
          }
        }
      } finally {
        setInstalling(false);
        setInstallPrompt(null);
      }
      return;
    }

    setShowInstallHelp(true);
  }

  function handleOpenApp() {
    setShowOpenBanner(false);
    if (typeof window !== "undefined") {
      window.location.assign(`${window.location.origin}/`);
    }
  }

  function stopSpeaking() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMessageId(null);
  }

  function speakText(text, messageId = null) {
    const clean = cleanTextForSpeech(text);
    if (!clean) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    if (speakingMessageId === messageId && messageId !== null) {
      stopSpeaking();
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = getSpeechLang(languageMode, customLanguage);
    utterance.rate = 1;
    utterance.onstart = () => setSpeakingMessageId(messageId);
    utterance.onend = () => setSpeakingMessageId(null);
    utterance.onerror = () => setSpeakingMessageId(null);
    window.speechSynthesis.speak(utterance);
  }

  function createNewChat() {
    stopSpeaking();
    const id = `chat-${Date.now()}`;
    const newChat = { id, title: "Nouvelle discussion", messages: [] };
    setChats((prev) => [newChat, ...prev]);
    setActiveChatId(id);
    setSidebarOpen(false);
    setShowHistoryModal(false);
    setTimeout(() => inputRef.current?.focus(), 60);
  }

  function selectChat(chatId) {
    stopSpeaking();
    setActiveChatId(chatId);
    setSidebarOpen(false);
    setShowHistoryModal(false);
    setTimeout(() => inputRef.current?.focus(), 60);
  }

  function updateAssistantMessage(currentChatId, assistantId, content) {
    setChats((prev) =>
      prev.map((c) =>
        c.id === currentChatId
          ? {
              ...c,
              messages: c.messages.map((m) =>
                m.id === assistantId ? { ...m, content } : m
              ),
            }
          : c
      )
    );
  }

  async function startRecording() {
    if (isRecording || isLoading) return;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setIsOnline(false);
      setOfflineNotice(
        "Vous êtes hors ligne. Une connexion internet est requise pour envoyer un message vocal."
      );
      return;
    }

    stopSpeaking();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "audio/mp4";
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size === 0) return;

        const url = URL.createObjectURL(blob);
        const base64 = await blobToBase64(blob);
        const audioPayload = { url, base64, mimeType };
        setPendingAudio(audioPayload);
        await sendMessage("", null, audioPayload);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      alert("Impossible d'accéder au microphone.");
    }
  }

  function stopRecording() {
    if (!isRecording) return;
    setIsRecording(false);
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    }
  }

  async function sendMessage(
    textToSend,
    retryFromIndex = null,
    audioPayload = null
  ) {
    const trimmed = (textToSend ?? input).trim();
    const audioToSend = audioPayload || pendingAudio;
    const fileToSend = retryFromIndex === null ? attachedFile : null;

    if (!trimmed && !fileToSend && !audioToSend) return;
    if (isLoading) return;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setIsOnline(false);
      setOfflineNotice(
        "Vous êtes hors ligne. Vous pouvez lire vos discussions enregistrées, mais une connexion internet est requise pour envoyer un message ou analyser un fichier."
      );
      return;
    }
    setOfflineNotice("");

    stopSpeaking();

    const currentChatId = activeChat.id;
    const baseMessages =
      retryFromIndex !== null
        ? activeChat.messages.slice(0, retryFromIndex)
        : activeChat.messages;

    const userMsg = {
      id: `msg-${Date.now()}`,
      role: "user",
      content:
        trimmed ||
        (audioToSend
          ? "Question audio envoyée"
          : fileToSend
          ? `Analyser et répondre à : ${fileToSend.name}`
          : ""),
      audioUrl: audioToSend?.url || null,
      imageUrl: fileToSend?.isImage ? fileToSend.previewUrl : null,
      fileName: fileToSend?.name || null,
    };

    const assistantId = `msg-${Date.now()}-ai`;
    const nextMessages = [
      ...baseMessages,
      userMsg,
      { id: assistantId, role: "assistant", content: "" },
    ];

    const historyForApi = nextMessages
      .filter((m) => m.id !== assistantId)
      .map((m) => ({ role: m.role, content: m.content }));

    setChats((prev) =>
      prev.map((c) =>
        c.id === currentChatId
          ? {
              ...c,
              title:
                c.title === "Nouvelle discussion"
                  ? (
                      trimmed ||
                      fileToSend?.name ||
                      "Discussion audio"
                    ).slice(0, 36)
                  : c.title,
              messages: nextMessages,
            }
          : c
      )
    );

    if (retryFromIndex === null) {
      setInput("");
      setAttachedFile(null);
      setPendingAudio(null);
    }
    setIsLoading(true);

    let finalReply = "";

    try {
      const targetLanguage =
        languageMode === "custom"
          ? customLanguage.trim() || "auto"
          : languageMode;

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: historyForApi,
          language: targetLanguage,
          file: fileToSend
            ? {
                name: fileToSend.name,
                mimeType: fileToSend.mimeType,
                base64: fileToSend.base64,
                textContent: fileToSend.textContent,
              }
            : null,
          audioBase64: audioToSend?.base64 || null,
          audioMimeType: audioToSend?.mimeType || "audio/webm",
        }),
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const contentType = res.headers.get("content-type") || "";

      if (contentType.includes("application/json")) {
        const data = await res.json();
        finalReply =
          data.reply || data.text || data.message || "Aucune réponse reçue.";
        updateAssistantMessage(currentChatId, assistantId, finalReply);
      } else if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let accumulated = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          accumulated += decoder.decode(value, { stream: true });
          updateAssistantMessage(currentChatId, assistantId, accumulated);
        }

        finalReply = accumulated.trim() || "Réponse vide reçue du serveur.";
        updateAssistantMessage(currentChatId, assistantId, finalReply);
      } else {
        const rawText = await res.text();
        finalReply = rawText || "Aucune réponse reçue.";
        updateAssistantMessage(currentChatId, assistantId, finalReply);
      }

      if (autoSpeak && finalReply) {
        speakText(finalReply, assistantId);
      }
    } catch {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setIsOnline(false);
        setOfflineNotice(
          "Connexion perdue. Veuillez rétablir internet pour recevoir une réponse."
        );
      }
      finalReply =
        "Une erreur est survenue lors de la réponse. Veuillez réessayer.";
      updateAssistantMessage(currentChatId, assistantId, finalReply);
    } finally {
      setIsLoading(false);
    }
  }

  function handleCopy(text) {
    navigator.clipboard?.writeText(text || "");
  }

  const savedChatsCount = chats.filter((c) => c.messages.length > 0).length;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#0f1115] text-zinc-100">
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Fermer le menu"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/60"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 max-w-[85vw] flex-col border-r border-zinc-800 bg-[#141416] transition-transform duration-200 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800 p-3">
          <button
            type="button"
            onClick={createNewChat}
            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-left text-sm font-medium hover:bg-zinc-800"
          >
            + Nouvelle discussion
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg border border-zinc-700 px-2.5 py-2 text-sm hover:bg-zinc-800"
            aria-label="Fermer"
          >
            ✕
          </button>
        </div>

        <div className="p-3">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher une discussion"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-500"
          />
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto px-2">
          {filteredChats.map((chat) => (
            <button
              key={chat.id}
              type="button"
              onClick={() => selectChat(chat.id)}
              className={`w-full truncate rounded-lg px-3 py-2 text-left text-sm ${
                chat.id === activeChat.id
                  ? "bg-zinc-800 text-white"
                  : "text-zinc-300 hover:bg-zinc-900"
              }`}
            >
              {chat.title || "Nouvelle discussion"}
            </button>
          ))}
        </div>

        <div className="space-y-1 border-t border-zinc-800 p-3 text-xs text-zinc-400">
          <p className="font-medium text-zinc-200">Mode invité activé</p>
          <p className="truncate text-zinc-300">{AUTHOR_INFO.email}</p>
          <p>
            Développé par {AUTHOR_INFO.name} • Tél: {AUTHOR_INFO.phone}
          </p>
        </div>
      </aside>

      {showHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-700 bg-[#151518]">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <h2 className="text-sm font-semibold sm:text-base">
                Discussions enregistrées ({chats.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs hover:bg-zinc-800"
              >
                Fermer
              </button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {chats.map((chat) => (
                <button
                  key={chat.id}
                  type="button"
                  onClick={() => selectChat(chat.id)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-sm ${
                    chat.id === activeChat.id
                      ? "border-zinc-500 bg-zinc-800 text-white"
                      : "border-zinc-800 bg-zinc-900/70 text-zinc-200 hover:bg-zinc-800"
                  }`}
                >
                  <span className="truncate pr-3">
                    {chat.title || "Nouvelle discussion"}
                  </span>
                  <span className="shrink-0 text-xs text-zinc-400">
                    {chat.messages.length} msg
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {showInstallHelp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-700 bg-[#151518] p-5 text-sm text-zinc-200">
            <h2 className="text-base font-semibold text-white">
              Installer l&apos;application Edmond AI
            </h2>
            <p className="mt-2 text-zinc-300">
              Si la fenêtre d&apos;installation ne s&apos;ouvre pas
              automatiquement :
            </p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-zinc-300">
              <li>
                <strong>Android (Chrome) :</strong> appuyez sur ⋮ puis{" "}
                <em>Installer l&apos;application</em> ou{" "}
                <em>Ajouter à l&apos;écran d&apos;accueil</em>.
              </li>
              <li>
                <strong>iPhone / iPad (Safari) :</strong> appuyez sur Partager
                puis <em>Sur l&apos;écran d&apos;accueil</em>.
              </li>
            </ul>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowInstallHelp(false)}
                className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200"
              >
                Compris
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        <header className="z-20 flex shrink-0 flex-col gap-2 border-b border-zinc-800/80 bg-[#0f1115] px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:px-4">
          <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-start">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-sm hover:bg-zinc-800"
                aria-label="Ouvrir le menu"
              >
                ☰
              </button>
              <h1 className="truncate text-sm font-semibold text-white sm:text-base">
                Edmond AI
              </h1>
            </div>

            <button
              type="button"
              onClick={createNewChat}
              className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-800 sm:text-sm"
            >
              + Nouveau
            </button>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:gap-2 sm:overflow-visible sm:pb-0">
            <button
              type="button"
              onClick={() => setShowHistoryModal(true)}
              className="shrink-0 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-800 sm:text-sm"
            >
              Historique ({savedChatsCount})
            </button>

            <button
              type="button"
              onClick={() => {
                if (autoSpeak) stopSpeaking();
                setAutoSpeak((v) => !v);
              }}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium sm:text-sm ${
                autoSpeak
                  ? "border-emerald-600 bg-emerald-950/60 text-emerald-200"
                  : "border-zinc-700 bg-zinc-900 text-zinc-300"
              }`}
            >
              {autoSpeak ? "🔊 Auto: ON" : "🔇 Auto: OFF"}
            </button>

            <select
              value={languageMode}
              onChange={(e) => setLanguageMode(e.target.value)}
              aria-label="Langue de réponse"
              className="max-w-[130px] shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-100 outline-none sm:max-w-[175px] sm:text-sm"
            >
              {LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </select>

            {languageMode === "custom" && (
              <input
                type="text"
                value={customLanguage}
                onChange={(e) => setCustomLanguage(e.target.value)}
                placeholder="Kirundi..."
                className="w-24 shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs outline-none sm:w-36 sm:text-sm"
              />
            )}
          </div>
        </header>

        {!isStandalone && (
          <div className="shrink-0 border-b border-zinc-800 bg-[#16181d] px-3 py-2 sm:px-6">
            <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2">
              {showOpenBanner || isInstalled ? (
                <>
                  <p className="truncate text-xs font-medium text-emerald-300 sm:text-sm">
                    Edmond AI est installée sur votre appareil.
                  </p>
                  <button
                    type="button"
                    onClick={handleOpenApp}
                    className="shrink-0 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-black hover:bg-emerald-400 sm:text-sm"
                  >
                    Ouvrir
                  </button>
                </>
              ) : (
                <>
                  <p className="truncate text-xs text-zinc-200 sm:text-sm">
                    Ajoutez Edmond AI sur votre écran d&apos;accueil pour un accès
                    rapide.
                  </p>
                  <button
                    type="button"
                    onClick={handleInstallApp}
                    disabled={installing}
                    className="shrink-0 rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-60 sm:text-sm"
                  >
                    {installing
                      ? "Installation..."
                      : "Installer l'application"}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {(!isOnline || offlineNotice) && (
          <div className="shrink-0 border-b border-amber-700/60 bg-amber-950/60 px-3 py-2 text-center text-xs text-amber-200 sm:text-sm">
            {offlineNotice ||
              "Mode hors ligne : consultation de l'historique uniquement. Connexion requise pour poser une question."}
          </div>
        )}

        <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-5 sm:px-6">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
            {activeChat.messages.length === 0 ? (
              <div className="my-auto flex flex-col items-center justify-center py-10 text-center">
                <h2 className="text-2xl font-semibold sm:text-3xl">
                  Que puis-je faire pour vous ?
                </h2>
              </div>
            ) : (
              activeChat.messages.map((msg, idx) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[92%] whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[80%] sm:text-base ${
                      msg.role === "user"
                        ? "bg-zinc-800 text-white"
                        : "border border-zinc-800 bg-[#161618] text-zinc-100"
                    }`}
                  >
                    {msg.imageUrl && (
                      <img
                        src={msg.imageUrl}
                        alt={msg.fileName || "Image jointe"}
                        className="mb-2 max-h-64 rounded-xl object-contain"
                      />
                    )}

                    {msg.content ||
                      (isLoading && msg.role === "assistant"
                        ? "Analyse de la demande..."
                        : "")}

                    {msg.audioUrl && (
                      <audio
                        controls
                        src={msg.audioUrl}
                        className="mt-2 max-w-full"
                      />
                    )}
                  </div>

                  {msg.role === "assistant" && msg.content && (
                    <div className="mt-1.5 flex items-center gap-3 px-1 text-xs text-zinc-400">
                      <button
                        type="button"
                        onClick={() => speakText(msg.content, msg.id)}
                        className="hover:text-zinc-200"
                      >
                        {speakingMessageId === msg.id
                          ? "⏹ Arrêter"
                          : "🔊 Écouter"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.content)}
                        className="hover:text-zinc-200"
                      >
                        Copier
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const prevUser = [...activeChat.messages]
                            .slice(0, idx)
                            .reverse()
                            .find((m) => m.role === "user");
                          if (prevUser) sendMessage(prevUser.content, idx - 1);
                        }}
                        className="hover:text-zinc-200"
                      >
                        Réessayer
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
            <div ref={messagesEndRef} />
          </div>
        </main>

        <footer className="shrink-0 border-t border-zinc-800 bg-[#0f1115] px-3 py-3 sm:px-6">
          <div className="mx-auto w-full max-w-3xl rounded-2xl border border-zinc-700/90 bg-[#17191f] p-2">
            {attachedFile && (
              <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-zinc-700/70 bg-zinc-900/90 px-3 py-2 text-xs text-zinc-200">
                <div className="flex min-w-0 items-center gap-2.5">
                  {attachedFile.isImage && attachedFile.previewUrl ? (
                    <img
                      src={attachedFile.previewUrl}
                      alt={attachedFile.name}
                      className="h-11 w-11 rounded-lg object-cover"
                    />
                  ) : (
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-base">
                      📄
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-medium text-white">
                      {attachedFile.name}
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      {(attachedFile.size / 1024).toFixed(1)} Ko •{" "}
                      {attachedFile.isImage
                        ? "Image prête"
                        : attachedFile.textContent
                        ? "Texte extrait"
                        : "Prêt pour analyse"}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => sendMessage(input || "Analyser et corriger")}
                    disabled={isLoading}
                    className="rounded-lg bg-white px-3 py-1 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-50"
                  >
                    Analyser
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttachedFile(null)}
                    className="rounded-lg border border-zinc-700 px-2.5 py-1 text-zinc-300 hover:bg-zinc-800"
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="flex items-end gap-2"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf,.docx,.txt,.md,.csv,.json,.xml,.html,.css,.js,.jsx,.ts,.tsx,.py,.java,.c,.cpp,.sql,.log,.yaml,.yml"
                className="hidden"
                onChange={handleFileSelect}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Joindre un document ou une image"
                className="shrink-0 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm hover:bg-zinc-800"
              >
                📎
              </button>

              <button
                type="button"
                onClick={isRecording ? stopRecording : startRecording}
                aria-label="Message vocal"
                className={`shrink-0 rounded-xl border px-3 py-2.5 text-sm font-medium ${
                  isRecording
                    ? "animate-pulse border-red-500 bg-red-950 text-red-200"
                    : "border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800"
                }`}
              >
                {isRecording ? "⏹" : "🎤"}
              </button>

              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage(input);
                  }
                }}
                placeholder={
                  isRecording
                    ? "Enregistrement en cours..."
                    : attachedFile
                    ? "Écrivez ce que vous voulez faire avec ce fichier..."
                    : "Message Edmond AI"
                }
                className="max-h-36 min-h-[44px] min-w-0 flex-1 resize-y bg-transparent px-2.5 py-2 text-sm text-white outline-none sm:text-base"
              />

              <button
                type="submit"
                disabled={isLoading}
                aria-label="Envoyer"
                className="shrink-0 rounded-xl bg-white px-4 py-2.5 text-sm font-medium text-black hover:bg-zinc-200 disabled:opacity-50"
              >
                ➤
              </button>
            </form>
          </div>

          <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-zinc-500">
            Développé par {AUTHOR_INFO.name} • Tél: {AUTHOR_INFO.phone} •{" "}
            {AUTHOR_INFO.email}
          </p>
        </footer>
      </div>
    </div>
  );
}