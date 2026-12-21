"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import InstallAppButton from "../components/InstallAppButton";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

const GUEST_STORAGE_KEY = "edmond_ai_guest_chats_v1";

const LANGUAGE_PRESETS = [
  { code: "auto", label: "Auto (Toutes les langues)" },
  { code: "French", label: "Français" },
  { code: "Kirundi", label: "Kirundi" },
  { code: "Kinyarwanda", label: "Kinyarwanda" },
  { code: "English", label: "English" },
  { code: "Swahili", label: "Kiswahili" },
  { code: "Lingala", label: "Lingala" },
  { code: "Spanish", label: "Español" },
  { code: "Arabic", label: "العربية" },
  { code: "Chinese", label: "中文" },
  { code: "Portuguese", label: "Português" },
  { code: "German", label: "Deutsch" },
  { code: "custom", label: "Autre langue..." },
];

function readGuestChats() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(GUEST_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeGuestChats(chats) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(chats));
  } catch {
    // Ignore storage quota errors
  }
}

export default function HomePage() {
  const [user, setUser] = useState(null);
  const [guestMode, setGuestMode] = useState(true);
  const [showAuthModal, setShowAuthModal] = useState(false);

  const [authMode, setAuthMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");

  const [conversations, setConversations] = useState([]);
  const [guestChats, setGuestChats] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [search, setSearch] = useState("");

  const [input, setInput] = useState("");
  const [languageMode, setLanguageMode] = useState("auto");
  const [customLanguage, setCustomLanguage] = useState("");
  const [attachedFile, setAttachedFile] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const fileInputRef = useRef(null);
  const bottomRef = useRef(null);

  useEffect(() => {
    const savedGuest = readGuestChats();
    setGuestChats(savedGuest);
    if (savedGuest.length > 0) {
      setActiveId(savedGuest[0].id);
      setMessages(savedGuest[0].messages || []);
    }

    supabase.auth.getSession().then(({ data }) => {
      const currentUser = data?.session?.user ?? null;
      setUser(currentUser);
      if (currentUser) {
        setGuestMode(false);
        setShowAuthModal(false);
        loadConversations(currentUser.id);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      const currentUser = session?.user ?? null;
      setUser(currentUser);
      if (currentUser) {
        setGuestMode(false);
        setShowAuthModal(false);
        loadConversations(currentUser.id);
      } else {
        setConversations([]);
      }
    });

    return () => listener?.subscription?.unsubscribe();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  function persistGuestChats(nextChats) {
    setGuestChats(nextChats);
    writeGuestChats(nextChats);
  }

  async function loadConversations(userId) {
    const { data } = await supabase
      .from("conversations")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    const list = data || [];
    setConversations(list);
    if (list.length > 0) {
      selectConversation(list[0].id);
    } else {
      setActiveId(null);
      setMessages([]);
    }
  }

  async function selectConversation(convId) {
    setActiveId(convId);
    setErrorMsg("");

    if (!user || guestMode) {
      const found = guestChats.find((c) => c.id === convId);
      setMessages(found?.messages || []);
      return;
    }

    const { data } = await supabase
      .from("messages")
      .select("*")
      .eq("conversation_id", convId)
      .order("created_at", { ascending: true });
    setMessages(data || []);
  }

  function handleNewChat() {
    setActiveId(null);
    setMessages([]);
    setErrorMsg("");
    setAttachedFile(null);
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setAuthError("");
    if (authMode === "login") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setAuthError(error.message);
    } else {
      const { error } = await supabase.auth.signUp({ email, password });
      if (error) setAuthError(error.message);
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    setGuestMode(true);
    const savedGuest = readGuestChats();
    setGuestChats(savedGuest);
    if (savedGuest.length > 0) {
      setActiveId(savedGuest[0].id);
      setMessages(savedGuest[0].messages || []);
    } else {
      setActiveId(null);
      setMessages([]);
    }
  }

  async function uploadFileIfNeeded(userId) {
    if (!attachedFile || !userId) return null;
    const safeName = `${userId}/${Date.now()}-${attachedFile.name.replace(/\s+/g, "_")}`;
    const { error } = await supabase.storage
      .from("files")
      .upload(safeName, attachedFile, { upsert: false });

    if (error) throw new Error(error.message);
    const { data } = supabase.storage.from("files").getPublicUrl(safeName);
    return {
      name: attachedFile.name,
      type: attachedFile.type,
      url: data?.publicUrl || null,
    };
  }

  function getActiveLanguage() {
    if (languageMode === "custom") {
      return customLanguage.trim() || "auto";
    }
    return languageMode;
  }

  async function sendPrompt(promptText, existingFile = null) {
    const cleanText = (promptText || "").trim();
    if (!cleanText && !existingFile && !attachedFile) return;

    setErrorMsg("");
    setIsLoading(true);

    const isAuthenticatedChat = Boolean(user && !guestMode);
    let convId = activeId;
    let fileMeta = existingFile;

    try {
      if (isAuthenticatedChat) {
        if (!convId) {
          const title = cleanText.slice(0, 40) || "Nouvelle discussion";
          const { data: created, error: convErr } = await supabase
            .from("conversations")
            .insert({ user_id: user.id, title })
            .select()
            .single();
          if (convErr) throw new Error(convErr.message);
          convId = created.id;
          setActiveId(convId);
          setConversations((prev) => [created, ...prev]);
        }

        if (attachedFile && !fileMeta) {
          fileMeta = await uploadFileIfNeeded(user.id);
        }
      } else if (attachedFile && !fileMeta) {
        fileMeta = { name: attachedFile.name, type: attachedFile.type, url: null };
      }

      const userMsg = {
        id: `local-u-${Date.now()}`,
        role: "user",
        content: cleanText || `[Fichier : ${fileMeta?.name}]`,
        file_url: fileMeta?.url || null,
      };

      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      setInput("");
      setAttachedFile(null);

      if (!isAuthenticatedChat) {
        const title = cleanText.slice(0, 40) || "Discussion invitée";
        if (!convId) {
          convId = `guest-${Date.now()}`;
          setActiveId(convId);
          const created = { id: convId, title, messages: nextHistory };
          persistGuestChats([created, ...guestChats]);
        } else {
          const updated = guestChats.map((c) =>
            c.id === convId ? { ...c, messages: nextHistory } : c
          );
          persistGuestChats(updated);
        }
      } else if (convId) {
        await supabase.from("messages").insert({
          conversation_id: convId,
          role: "user",
          content: userMsg.content,
        });
      }

      const assistantId = `local-a-${Date.now() + 1}`;
      setMessages((prev) => [...prev, { id: assistantId, role: "assistant", content: "" }]);

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language: getActiveLanguage(),
          file: fileMeta,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        throw new Error(errPayload?.details || `HTTP ${res.status}`);
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let fullReply = "";

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          fullReply += decoder.decode(value, { stream: true });
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: fullReply } : m))
          );
        }
      } else {
        const data = await res.json();
        fullReply = data.reply || data.text || "";
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: fullReply } : m))
        );
      }

      if (!fullReply.trim()) {
        throw new Error("Réponse vide");
      }

      const finalHistory = [
        ...nextHistory,
        { id: assistantId, role: "assistant", content: fullReply },
      ];

      if (!isAuthenticatedChat && convId) {
        const currentList = readGuestChats();
        const exists = currentList.some((c) => c.id === convId);
        const updatedList = exists
          ? currentList.map((c) => (c.id === convId ? { ...c, messages: finalHistory } : c))
          : [{ id: convId, title: cleanText.slice(0, 40) || "Discussion invitée", messages: finalHistory }, ...currentList];
        persistGuestChats(updatedList);
      } else if (isAuthenticatedChat && convId) {
        await supabase.from("messages").insert({
          conversation_id: convId,
          role: "assistant",
          content: fullReply,
        });
      }
    } catch (err) {
      setErrorMsg(err?.message || "Le service IA n'a pas pu répondre. Réessayez.");
      setMessages((prev) => prev.filter((m) => !(m.role === "assistant" && !m.content)));
    } finally {
      setIsLoading(false);
    }
  }

  async function handleRetry(index) {
    const target = messages[index - 1];
    if (!target || target.role !== "user") return;
    await sendPrompt(target.content);
  }

  async function handleDeleteConversation(id) {
    if (!user || guestMode) {
      const updated = guestChats.filter((c) => c.id !== id);
      persistGuestChats(updated);
      if (activeId === id) {
        setActiveId(null);
        setMessages([]);
      }
      return;
    }

    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeId === id) {
      setActiveId(null);
      setMessages([]);
    }
    await supabase.from("conversations").delete().eq("id", id);
  }

  const activeList = user && !guestMode ? conversations : guestChats;

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return activeList;
    return activeList.filter((c) => (c.title || "").toLowerCase().includes(q));
  }, [activeList, search]);

  return (
    <div className="flex h-screen overflow-hidden bg-[#0f1115] text-zinc-100">
      <aside
        className={`${
          sidebarOpen ? "w-72" : "w-0"
        } flex flex-col overflow-hidden border-r border-zinc-800/80 bg-[#14171d] transition-all duration-200`}
      >
        <div className="flex items-center justify-between gap-2 p-3">
          <button
            type="button"
            onClick={handleNewChat}
            className="flex-1 rounded-lg border border-zinc-700/80 bg-zinc-900 px-3 py-2 text-left text-sm font-medium hover:bg-zinc-800"
          >
            + Nouvelle discussion
          </button>
        </div>

        <div className="px-3 pb-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher une discussion"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-sm outline-none focus:border-zinc-600"
          />
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto px-2 py-2">
          {filteredConversations.map((conv) => (
            <div
              key={conv.id}
              className={`group flex items-center justify-between rounded-lg px-3 py-2 text-sm ${
                activeId === conv.id ? "bg-zinc-800 text-white" : "text-zinc-300 hover:bg-zinc-900"
              }`}
            >
              <button
                type="button"
                onClick={() => selectConversation(conv.id)}
                className="flex-1 truncate text-left"
              >
                {conv.title || "Discussion"}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteConversation(conv.id)}
                className="ml-2 text-xs text-zinc-500 opacity-0 transition group-hover:opacity-100 hover:text-red-400"
                title="Supprimer"
              >
                ✕
              </button>
            </div>
          ))}
        </div>

        <div className="border-t border-zinc-800/80 p-3 pl-12 text-xs text-zinc-400">
          {user && !guestMode ? (
            <>
              <div className="truncate text-zinc-300">{user.email}</div>
              <button
                type="button"
                onClick={handleSignOut}
                className="mt-1 text-[11px] text-zinc-400 hover:text-white"
              >
                Déconnexion
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setShowAuthModal(true)}
              className="rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
            >
              Connexion (optionnel)
            </button>
          )}
          <div className="mt-2 text-[11px] text-zinc-500">
            Développé par Edmond NYISHUYIMANA • Tél: 62515736
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-sm hover:bg-zinc-800"
            >
              ☰
            </button>
            <span className="font-semibold tracking-tight">Edmond AI</span>
            {(!user || guestMode) && (
              <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-400">
                Sans e-mail
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={languageMode}
              onChange={(e) => setLanguageMode(e.target.value)}
              aria-label="Langue"
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 outline-none"
            >
              {LANGUAGE_PRESETS.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>

            {languageMode === "custom" && (
              <input
                type="text"
                value={customLanguage}
                onChange={(e) => setCustomLanguage(e.target.value)}
                placeholder="Langue (ex. : Lingala, 日本語)"
                className="w-44 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-zinc-500"
              />
            )}

            <InstallAppButton />
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {messages.length === 0 && (
              <div className="rounded-2xl border border-zinc-800/70 bg-zinc-950/60 p-6 text-center">
                <h2 className="text-lg font-medium">Bienvenue sur Edmond AI</h2>
                <p className="mt-1 text-sm text-zinc-400">
                  Écrivez directement sans e-mail dans n&apos;importe quelle langue (Auto).
                </p>
              </div>
            )}

            {messages.map((m, idx) => (
              <div
                key={m.id || idx}
                className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm ${
                    m.role === "user"
                      ? "bg-zinc-800 text-white"
                      : "border border-zinc-800 bg-zinc-950 text-zinc-100"
                  }`}
                >
                  {m.content || (isLoading && m.role === "assistant" ? "..." : "")}
                  {m.role === "assistant" && !isLoading && (
                    <div className="mt-2 flex items-center gap-3 text-[11px] text-zinc-400">
                      <button
                        type="button"
                        onClick={() => navigator.clipboard?.writeText(m.content || "")}
                        className="hover:text-white"
                      >
                        Copier
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRetry(idx)}
                        className="hover:text-white"
                      >
                        Réessayer
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}

            {errorMsg && <p className="text-sm text-red-400">{errorMsg}</p>}
            <div ref={bottomRef} />
          </div>
        </main>

        <footer className="border-t border-zinc-800/80 px-4 py-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendPrompt(input);
            }}
            className="mx-auto flex max-w-3xl items-center gap-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => setAttachedFile(e.target.files?.[0] || null)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-sm hover:bg-zinc-800"
              title="Joindre un fichier"
            >
              📎
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                attachedFile ? `Fichier : ${attachedFile.name}` : "Message Edmond AI"
              }
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-sm outline-none focus:border-zinc-600"
            />

            <button
              type="submit"
              disabled={isLoading}
              className="rounded-xl bg-zinc-100 px-4 py-2.5 text-sm font-medium text-zinc-950 hover:bg-white disabled:opacity-50"
            >
              ➤
            </button>
          </form>
        </footer>
      </div>

      {showAuthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold">Connexion (optionnel)</h3>
                <p className="text-xs text-zinc-400">
                  Synchronisez vos discussions sur tous vos appareils.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                className="text-sm text-zinc-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Adresse e-mail"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-500"
              />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mot de passe"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-500"
              />
              {authError && <p className="text-xs text-red-400">{authError}</p>}
              <button
                type="submit"
                className="w-full rounded-lg bg-zinc-100 py-2 text-sm font-medium text-zinc-950 hover:bg-white"
              >
                {authMode === "login" ? "Se connecter" : "Créer un compte"}
              </button>
            </form>

            <div className="mt-4 flex items-center justify-between text-xs text-zinc-400">
              <button
                type="button"
                onClick={() => setAuthMode(authMode === "login" ? "signup" : "login")}
                className="hover:text-zinc-200"
              >
                {authMode === "login" ? "Créer un compte" : "Déjà un compte"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setGuestMode(true);
                  setShowAuthModal(false);
                }}
                className="hover:text-zinc-200"
              >
                Continuer sans e-mail
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}