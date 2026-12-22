import { GoogleGenAI } from "@google/genai";
import JSZip from "jszip";
import mammoth from "mammoth";

export const runtime = "nodejs";

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY");
  return new GoogleGenAI({ apiKey });
}

function decodeXmlEntities(text = "") {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractTextFromXml(xml = "") {
  const withBreaks = xml
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/w:tr>/g, "\n")
    .replace(/<w:tab\s*\/?>/g, "\t")
    .replace(/<w:br\s*\/?>/g, "\n");
  const stripped = withBreaks.replace(/<[^>]+>/g, " ");
  return decodeXmlEntities(stripped)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extractDocxTextWithFallback(base64Data) {
  if (!base64Data) return "";
  const buffer = Buffer.from(base64Data, "base64");

  try {
    const result = await mammoth.extractRawText({ buffer });
    const text = (result?.value || "").trim();
    if (text) return text;
  } catch {
    // Fallback to JSZip XML parsing
  }

  try {
    const zip = await JSZip.loadAsync(buffer);
    const xmlTargets = Object.keys(zip.files)
      .filter((name) =>
        /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i.test(
          name
        )
      )
      .sort();

    const chunks = [];
    for (const target of xmlTargets) {
      const xml = await zip.files[target].async("string");
      const parsed = extractTextFromXml(xml);
      if (parsed) chunks.push(parsed);
    }
    return chunks.join("\n\n").trim();
  } catch {
    return "";
  }
}

function buildSystemInstruction(
  language,
  latestUserText = "",
  hasAudio = false,
  hasImage = false,
  hasDocument = false
) {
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

  const mediaRules = [];
  if (hasAudio) {
    mediaRules.push(
      "An audio clip is attached: listen carefully and answer directly and accurately what was asked."
    );
  }
  if (hasImage) {
    mediaRules.push(
      "An image is attached: inspect it carefully and follow the user's instructions strictly based on BOTH the image and the user's text."
    );
  }
  if (hasDocument) {
    mediaRules.push(
      "A document/file is attached: use ONLY the real extracted content provided below. If no text could be extracted, state clearly in the user's language that the file could not be read automatically and ask for PDF/TXT or pasted text—never invent contents."
    );
  }

  return [
    "You are Edmond AI, a helpful, accurate, multilingual AI assistant developed by Edmond NYISHUYIMANA.",
    langRule,
    ...mediaRules,
  ].join(" ");
}

async function toContents(messages = [], payload = {}) {
  const {
    file = null,
    audioBase64 = null,
    audioMimeType = "audio/webm",
  } = payload;

  const safeMessages = Array.isArray(messages) ? messages : [];
  const contents = safeMessages
    .filter(
      (m) => m && typeof m.content === "string" && m.content.trim().length > 0
    )
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

  const extraParts = [];

  if (audioBase64) {
    extraParts.push({
      inlineData: {
        mimeType: audioMimeType || "audio/webm",
        data: audioBase64,
      },
    });
  }

  let extractedDocText = file?.textContent || "";
  const lowerName = (file?.name || "").toLowerCase();
  const isDocx =
    lowerName.endsWith(".docx") ||
    file?.mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  if (isDocx && file?.base64 && !extractedDocText) {
    extractedDocText = await extractDocxTextWithFallback(file.base64);
  }

  if (file?.base64 && file?.mimeType && !isDocx) {
    extraParts.push({
      inlineData: {
        mimeType: file.mimeType,
        data: file.base64,
      },
    });
  }

  if (extractedDocText) {
    extraParts.push({
      text: `\n[Contenu extrait du document "${file.name || "fichier"}"]\n${extractedDocText.slice(0, 60000)}`,
    });
  } else if (file?.name) {
    extraParts.push({
      text: `\n[Fichier joint : ${file.name} (${file.mimeType || "format binaire"}) — aucun texte n'a pu être extrait automatiquement.]`,
    });
  }

  if (extraParts.length > 0) {
    const promptText = file?.mimeType?.startsWith("image/")
      ? "Analyse cette image et réponds exactement à la demande de l'utilisateur en te basant sur l'image et son texte."
      : audioBase64
      ? "Écoute cet audio attentivement et réponds précisément à la question posée."
      : "Analyse le document joint et réponds précisément et fidèlement à la demande de l'utilisateur.";

    extraParts.push({ text: promptText });

    contents.push({
      role: "user",
      parts: extraParts,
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

    const contents = await toContents(messages, {
      file,
      audioBase64,
      audioMimeType,
    });

    if (contents.length === 0) {
      return Response.json({ error: "No messages provided" }, { status: 400 });
    }

    const latestUserMsg = [...messages]
      .reverse()
      .find((m) => m && m.role === "user" && typeof m.content === "string");
    const latestUserText = latestUserMsg?.content || "";

    const hasImage = Boolean(file?.mimeType?.startsWith("image/"));
    const hasDocument = Boolean(file && !hasImage);

    const ai = getClient();
    const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const fallbackModel =
      process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";

    const systemInstruction = buildSystemInstruction(
      language,
      latestUserText,
      Boolean(audioBase64),
      hasImage,
      hasDocument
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
              temperature: 0.25,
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