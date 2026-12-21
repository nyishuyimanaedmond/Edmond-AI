import { GoogleGenAI } from "@google/genai";

export const runtime = "nodejs";

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY");
  return new GoogleGenAI({ apiKey });
}

function buildSystemInstruction(language, latestUserText = "", hasAudio = false) {
  const lang = String(language || "auto").trim();
  const isAuto = !lang || lang.toLowerCase() === "auto";

  const langRule = isAuto
    ? [
        `CRITICAL LANGUAGE RULE: Look ONLY at the user's latest message: "${latestUserText.replace(/\s+/g, " ").slice(0, 200)}".`,
        "Detect its single language (including informal spellings like 'habaligani' = Swahili, 'amakuru' = Kirundi/Kinyarwanda, etc.).",
        "If an audio message is attached and there is no text, detect the single language spoken in the audio.",
        "Reply EXCLUSIVELY and 100% in that ONE language.",
        "NEVER mix languages. NEVER greet in multiple languages (do NOT say 'Bonjour! Hello! Jambo! Amakuru!').",
        "IGNORE the languages used in earlier messages in the conversation history.",
      ].join(" ")
    : `CRITICAL LANGUAGE RULE: Reply EXCLUSIVELY and 100% in ${lang}. NEVER mix languages. Unless the user explicitly asks to translate something, do not output words in other languages.`;

  const audioRule = hasAudio
    ? "An audio clip is attached: listen carefully and answer directly and accurately what was asked. If the audio is unclear, noisy, or ambiguous, do NOT guess or fabricate an answer—briefly ask for clarification in that same language."
    : "If a question is ambiguous or lacks context, be concise and accurate rather than guessing.";

  return [
    "You are Edmond AI, a helpful, accurate, multilingual AI assistant developed by Edmond NYISHUYIMANA.",
    langRule,
    audioRule,
  ].join(" ");
}

function toContents(
  messages = [],
  file = null,
  audioBase64 = null,
  audioMimeType = "audio/webm"
) {
  const safeMessages = Array.isArray(messages) ? messages : [];
  const contents = safeMessages
    .filter(
      (m) => m && typeof m.content === "string" && m.content.trim().length > 0
    )
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

  if (audioBase64) {
    const audioParts = [
      {
        inlineData: {
          mimeType: audioMimeType || "audio/webm",
          data: audioBase64,
        },
      },
      {
        text: "Listen carefully to this audio and answer the user's question accurately in the same language.",
      },
    ];

    if (file?.url) {
      audioParts.push({
        text: `\n[Attached file: ${file.name || "file"} — ${file.url}]`,
      });
    }

    contents.push({
      role: "user",
      parts: audioParts,
    });
    return contents;
  }

  if (file?.url && contents.length > 0) {
    const last = contents[contents.length - 1];
    last.parts.push({
      text: `\n[Attached file: ${file.name || "file"} — ${file.url}]`,
    });
  }

  return contents;
}

export async function POST(req) {
  try {
    const body = await req.json();
    const messages = body?.messages || [];
    const language = body?.language || "auto";
    const file = body?.file || null;
    const audioBase64 = body?.audioBase64 || null;
    const audioMimeType = body?.audioMimeType || "audio/webm";

    const contents = toContents(messages, file, audioBase64, audioMimeType);
    if (contents.length === 0 && !audioBase64) {
      return Response.json({ error: "No messages provided" }, { status: 400 });
    }

    const latestUserMsg = [...messages]
      .reverse()
      .find((m) => m && m.role === "user" && typeof m.content === "string");
    const latestUserText = latestUserMsg?.content || "";

    const ai = getClient();
    const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const fallbackModel =
      process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";
    const systemInstruction = buildSystemInstruction(
      language,
      latestUserText,
      Boolean(audioBase64)
    );

    const modelsToTry = [primaryModel];
    if (fallbackModel && fallbackModel !== primaryModel) {
      modelsToTry.push(fallbackModel);
    }

    let streamResult = null;
    let lastError = null;

    for (const model of modelsToTry) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          streamResult = await ai.models.generateContentStream({
            model,
            contents,
            config: {
              systemInstruction,
              temperature: 0.3,
            },
          });
          break;
        } catch (err) {
          lastError = err;
          const status = err?.status || err?.code;
          const retryable = status === 503 || status === 429 || status === 500;
          if (!retryable) break;
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        }
      }
      if (streamResult) break;
    }

    if (!streamResult) {
      console.error("Edmond AI /api/chat error:", lastError);
      return Response.json(
        {
          error: "Gemini request failed",
          details: lastError?.message || "Unknown error",
        },
        { status: lastError?.status || 502 }
      );
    }

    const encoder = new TextEncoder();
    const readable = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of streamResult) {
            const text = chunk?.text || "";
            if (text) controller.enqueue(encoder.encode(text));
          }
          controller.close();
        } catch (streamErr) {
          console.error("Edmond AI stream error:", streamErr);
          controller.error(streamErr);
        }
      },
    });

    return new Response(readable, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (err) {
    console.error("Edmond AI route crash:", err);
    return Response.json(
      { error: "Server error", details: err?.message || "Unknown error" },
      { status: 500 }
    );
  }
}