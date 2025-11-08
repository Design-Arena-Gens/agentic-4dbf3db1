"use client";

import {
  ChangeEvent,
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Papa from "papaparse";
import {
  ProcessedCatalog,
  RawRecord,
  catalogToCsv,
} from "@/lib/catalog";

type RecognitionAlternative = {
  transcript: string;
  confidence: number;
};

type RecognitionResult = {
  readonly length: number;
  item: (index: number) => RecognitionAlternative;
  [index: number]: RecognitionAlternative;
};

type RecognitionResultList = {
  readonly length: number;
  item: (index: number) => RecognitionResult;
  [index: number]: RecognitionResult;
};

type SpeechRecognitionInstance = {
  continuous: boolean;
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  addEventListener: (
    type: "result" | "end",
    listener: (event: Event) => void
  ) => void;
  removeEventListener: (
    type: "result" | "end",
    listener: (event: Event) => void
  ) => void;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

type AgentMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
};

type AgentTask = {
  id: string;
  title: string;
  status: "pending" | "completed";
  channel?: "amazon" | "flipkart" | "meesho" | "myntra" | "general";
  createdAt: number;
};

type CatalogState = {
  templateHeaders: string[];
  rawRows: RawRecord[];
  catalog?: ProcessedCatalog;
  notes: string[];
  processing: boolean;
  lastUpdated?: string;
};

type SpeechRecognitionEvent = Event & {
  results: RecognitionResultList;
};

declare global {
  interface Window {
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
    SpeechRecognition?: SpeechRecognitionConstructor;
  }
}

const getSpeechRecognition = () => {
  if (typeof window === "undefined") return null;
  const Recognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return null;
  return Recognition;
};

const nowIso = () => new Date().toISOString();

const CHANNEL_HINTS: Record<string, AgentTask["channel"]> = {
  amazon: "amazon",
  flipkart: "flipkart",
  meesho: "meesho",
  myntra: "myntra",
};

const inferChannel = (text: string): AgentTask["channel"] => {
  const lower = text.toLowerCase();
  for (const [keyword, channel] of Object.entries(CHANNEL_HINTS)) {
    if (lower.includes(keyword)) return channel;
  }
  return "general";
};

const randomId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

const makeMessage = (role: AgentMessage["role"], content: string): AgentMessage => ({
  id: randomId(),
  role,
  content,
  timestamp: nowIso(),
});

const describeChannel = (channel?: AgentTask["channel"]) => {
  if (!channel || channel === "general") return "general ops";
  return `${channel} listing`.replace(/^\w/, (c) => c.toUpperCase());
};

const useSpeech = (onTranscript: (transcript: string) => void) => {
  const [isListening, setIsListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    const Recognition = getSpeechRecognition();
    const recognition = Recognition ? new Recognition() : null;
    if (!recognition) {
      queueMicrotask(() => setSupported(false));
      return;
    }
    queueMicrotask(() => setSupported(true));

    recognition.continuous = false;
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    const handleResult = (event: Event) => {
      const speechEvent = event as SpeechRecognitionEvent;
      const transcript = speechEvent?.results?.[0]?.[0]?.transcript;
      if (transcript) onTranscript(transcript);
    };

    const handleEnd = () => {
      setIsListening(false);
    };

    recognition.addEventListener("result", handleResult);
    recognition.addEventListener("end", handleEnd);

    recognitionRef.current = recognition;

    return () => {
      recognition.removeEventListener("result", handleResult);
      recognition.removeEventListener("end", handleEnd);
      recognition.stop();
      recognitionRef.current = null;
      queueMicrotask(() => setSupported(false));
    };
  }, [onTranscript]);

  const toggleListening = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) return;
    if (isListening) {
      recognition.stop();
      setIsListening(false);
    } else {
      recognition.start();
      setIsListening(true);
    }
  }, [isListening]);

  return {
    isListening,
    toggleListening,
    supported,
  };
};

const speak = (text: string) => {
  if (typeof window === "undefined") return;
  if (!window.speechSynthesis) return;

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-IN";
  utterance.rate = 1;
  utterance.pitch = 1;
  window.speechSynthesis.speak(utterance);
};

const formatTime = (dateIso: string) =>
  new Date(dateIso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

export const VoiceAgent = () => {
  const [messages, setMessages] = useState<AgentMessage[]>(() => [
    makeMessage("assistant", "Hello! I'm your commerce operations agent. Ask me to organise tasks or process your catalog sheets anytime."),
  ]);
  const [input, setInput] = useState("");
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [catalog, setCatalog] = useState<CatalogState>({
    templateHeaders: [],
    rawRows: [],
    notes: [],
    processing: false,
  });
  const [status, setStatus] = useState("Waiting for your command.");

  const messageEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const addMessage = useCallback((message: AgentMessage) => {
    setMessages((prev) => [...prev, message]);
  }, []);

  const updateStatus = useCallback((text: string, speakOut = true) => {
    setStatus(text);
    if (speakOut) speak(text);
  }, []);

  const pumpAgentMessage = useCallback(
    (content: string, speakOut = true) => {
      const message = makeMessage("assistant", content);
      addMessage(message);
      if (speakOut) speak(content);
    },
    [addMessage]
  );

  const handleCatalogProcessing = useCallback(async () => {
    if (!catalog.templateHeaders.length || !catalog.rawRows.length) {
      pumpAgentMessage(
        "I need both the template headers and raw rows to proceed."
      );
      return;
    }
    setCatalog((prev) => ({ ...prev, processing: true }));
    updateStatus("Transforming your catalog data...", false);

    try {
      const response = await fetch("/api/catalog/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          headers: catalog.templateHeaders,
          rows: catalog.rawRows,
        }),
      });

      if (!response.ok) {
        throw new Error("Processing failed.");
      }

      const json = (await response.json()) as { catalog: ProcessedCatalog };
      setCatalog((prev) => ({
        ...prev,
        catalog: json.catalog,
        processing: false,
        lastUpdated: nowIso(),
        notes: json.catalog.notes,
      }));
      pumpAgentMessage(
        `Catalog ready with ${json.catalog.rows.length} mapped rows.`,
      );
      updateStatus("Catalog processed successfully.");
    } catch (error) {
      console.error(error);
      setCatalog((prev) => ({ ...prev, processing: false }));
      pumpAgentMessage(
        "Something went wrong while processing the catalog. Please try again."
      );
      updateStatus("Processing failed, check your files.", false);
    }
  }, [catalog.rawRows, catalog.templateHeaders, pumpAgentMessage, updateStatus]);

  const handleCommand = useCallback(
    (command: string) => {
      const trimmed = command.trim();
      if (!trimmed) return;

      addMessage(makeMessage("user", trimmed));
      setInput("");

      const lower = trimmed.toLowerCase();

      if (lower.startsWith("add task")) {
        const taskTitle = trimmed.slice(8).trim() || "Untitled task";
        const channel = inferChannel(taskTitle);
        const newTask: AgentTask = {
          id: randomId(),
          title: taskTitle,
          status: "pending" as const,
          channel,
          createdAt: Date.now(),
        };
        setTasks((prev) => [newTask, ...prev]);
        pumpAgentMessage(
          `Task captured for ${describeChannel(channel)}: "${taskTitle}".`
        );
        return;
      }

      if (lower.startsWith("complete task")) {
        const keyword = trimmed.replace(/^complete task/i, "").trim();
        setTasks((prev) => {
          let matched = false;
          const updated: AgentTask[] = prev.map((task) => {
            if (
              task.status === "pending" &&
              (keyword ? task.title.toLowerCase().includes(keyword.toLowerCase()) : true) &&
              !matched
            ) {
              matched = true;
              return { ...task, status: "completed" as const };
            }
            return task;
          });
          if (matched) {
            pumpAgentMessage(
              keyword
                ? `Marked the task containing "${keyword}" as complete.`
                : "Marked the most recent pending task as complete."
            );
          } else {
            pumpAgentMessage(
              keyword
                ? `I could not find a pending task containing "${keyword}".`
                : "All tasks seem complete already."
            );
          }
          return updated;
        });
        return;
      }

      if (lower.includes("show tasks") || lower.includes("status update")) {
        const pending = tasks.filter((task) => task.status === "pending");
        if (pending.length === 0) {
          pumpAgentMessage("You are clear. No pending tasks right now.");
        } else {
          const summary = pending
            .slice(0, 3)
            .map((task) => `• ${task.title}`)
            .join("\n");
          pumpAgentMessage(
            `You have ${pending.length} pending tasks. Top focus:\n${summary}`
          );
        }
        return;
      }

      if (
        lower.includes("process catalog") ||
        lower.includes("fill catalog")
      ) {
        if (!catalog.templateHeaders.length || !catalog.rawRows.length) {
          pumpAgentMessage(
            "Upload both the catalog template and your raw data before I can process it."
          );
          return;
        }
        handleCatalogProcessing();
        return;
      }

      if (lower.startsWith("clear tasks")) {
        setTasks([]);
        pumpAgentMessage("Cleared all tasks. Ready for new assignments.");
        return;
      }

      pumpAgentMessage(
        "Captured your instruction. I will keep enhancing my capabilities as more data comes in."
      );
    },
    [addMessage, catalog, handleCatalogProcessing, pumpAgentMessage, tasks]
  );

  const handleTranscript = useCallback(
    (transcript: string) => {
      handleCommand(transcript);
    },
    [handleCommand]
  );

  const { isListening, toggleListening, supported: speechSupported } =
    useSpeech(handleTranscript);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!input.trim()) return;
    handleCommand(input);
  };

  const handleTemplateUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setCatalog((prev) => ({ ...prev, templateHeaders: [], catalog: undefined }));
    const text = await file.text();
    const parsed = Papa.parse<string[]>(text.trim(), { header: false });
    const headers =
      parsed.data[0]?.map((cell) => cell.trim()).filter(Boolean) ?? [];
    if (!headers.length) {
      pumpAgentMessage("I could not extract any column headers from that template.");
      return;
    }
    setCatalog((prev) => ({
      ...prev,
      templateHeaders: headers,
      catalog: undefined,
      notes: [],
    }));
    pumpAgentMessage(
      `Template ready with ${headers.length} columns. Provide your raw data to begin processing.`,
      false
    );
  };

  const handleRawDataUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setCatalog((prev) => ({ ...prev, rawRows: [], catalog: undefined }));
    const text = await file.text();

    const parsed = Papa.parse<RawRecord>(text, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (header) => header.trim(),
    });

    if (!parsed.data?.length) {
      pumpAgentMessage("The raw data file appears empty. Add at least one product row.");
      return;
    }

    setCatalog((prev) => ({
      ...prev,
      rawRows: parsed.data,
      catalog: undefined,
      notes: [],
    }));
    pumpAgentMessage(
      `Loaded ${parsed.data.length} product rows. Say "process catalog" when you are ready.`,
      false
    );
  };

  const downloadCsv = () => {
    if (!catalog.catalog) return;
    const csv = catalogToCsv(catalog.catalog);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `catalog-${Date.now()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const upcomingTasks = useMemo(
    () => tasks.filter((task) => task.status === "pending"),
    [tasks]
  );

  const completedToday = useMemo(
    () => tasks.filter((task) => task.status === "completed"),
    [tasks]
  );

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 pb-24 pt-10 sm:px-6 lg:px-8">
        <header className="flex flex-col gap-6 rounded-3xl border border-white/10 bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 p-8 shadow-2xl">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-400">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  className="h-6 w-6"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M6.75 7.5v9A2.25 2.25 0 0 0 9 18.75h6A2.25 2.25 0 0 0 17.25 16.5v-9m-10.5 0A2.25 2.25 0 0 1 9 5.25h6a2.25 2.25 0 0 1 2.25 2.25m-10.5 0H6m11.25 0H18m-6 6v3m0 0h.008v.008H12Zm0-3V9.75a.75.75 0 0 1 1.5 0v3"
                  />
                </svg>
              </span>
              <div>
                <h1 className="text-3xl font-semibold">Commerce Co-Pilot</h1>
                <p className="text-sm text-slate-300">
                  Voice-first assistant to run catalog, inventory and marketplace operations.
                </p>
              </div>
            </div>
            <p className="text-sm text-emerald-300">{status}</p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button
              onClick={toggleListening}
              disabled={!speechSupported}
              className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                isListening
                  ? "bg-emerald-500 text-slate-900"
                  : "bg-white/10 text-white hover:bg-white/20"
              } ${speechSupported ? "" : "cursor-not-allowed opacity-50"}`}
            >
              <span className={`relative flex h-3 w-3`}>
                <span
                  className={`absolute inline-flex h-full w-full rounded-full transition ${
                    isListening ? "animate-ping bg-emerald-400/70" : "bg-emerald-300"
                  }`}
                />
                <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-200" />
              </span>
              {isListening ? "Listening..." : "Start voice command"}
            </button>
            <div className="text-xs text-slate-400">
              {speechSupported
                ? "Tip: “Add task list top sellers to Amazon” or “Process catalog now”."
                : "Voice control unavailable. Use the text console instead."}
            </div>
          </div>
          <form className="flex flex-col gap-3 sm:flex-row" onSubmit={handleSubmit}>
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Type instructions for Jarvis-style control..."
              className="flex-1 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white placeholder:text-slate-400 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            <button
              type="submit"
              className="rounded-2xl bg-emerald-500 px-6 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
            >
              Send
            </button>
          </form>
        </header>

        <main className="grid grid-cols-1 gap-6 lg:grid-cols-[1.6fr_1fr]">
          <section className="flex flex-col gap-6 rounded-3xl border border-white/10 bg-slate-900/60 p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">
                Command Center
              </h2>
              <span className="text-xs text-slate-400">
                {messages.length} messages
              </span>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto rounded-2xl border border-white/5 bg-black/30 p-4">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex flex-col gap-1 ${
                    message.role === "assistant" ? "items-start" : "items-end"
                  }`}
                >
                  <div
                    className={`max-w-[80%] rounded-2xl px-4 py-2 text-sm leading-relaxed ${
                      message.role === "assistant"
                        ? "bg-emerald-500/10 text-emerald-100"
                        : "bg-white/10 text-white"
                    }`}
                  >
                    {message.content.split("\n").map((line, index) => (
                      <p key={index}>{line}</p>
                    ))}
                  </div>
                  <span className="text-xs uppercase tracking-wide text-slate-500">
                    {message.role === "assistant" ? "Agent" : "You"} ·{" "}
                    {formatTime(message.timestamp)}
                  </span>
                </div>
              ))}
              <div ref={messageEndRef} />
            </div>
          </section>

          <aside className="flex flex-col gap-6">
            <section className="rounded-3xl border border-white/10 bg-slate-900/60 p-6 shadow-xl">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-semibold text-white">
                  Task Flywheel
                </h2>
                <span className="text-xs text-slate-400">
                  {upcomingTasks.length} pending · {completedToday.length} completed
                </span>
              </div>
              <div className="space-y-3">
                {upcomingTasks.length === 0 ? (
                  <p className="text-sm text-slate-400">
                    No pending tasks. Ask me to capture a new action item.
                  </p>
                ) : (
                  upcomingTasks.map((task) => (
                    <article
                      key={task.id}
                      className="rounded-2xl border border-white/5 bg-black/30 p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium text-white">
                          {task.title}
                        </p>
                        <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
                          {describeChannel(task.channel)}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-400">
                        Added {new Date(task.createdAt).toLocaleString()}
                      </p>
                    </article>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-3xl border border-white/10 bg-slate-900/60 p-6 shadow-xl">
              <div className="mb-4 flex flex-col gap-2">
                <h2 className="text-lg font-semibold text-white">
                  Catalog Automations
                </h2>
                <p className="text-xs text-slate-400">
                  Upload your marketplace template and raw data file. I&apos;ll align attributes, highlight gaps, and prepare a clean export.
                </p>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-medium uppercase tracking-wide text-slate-400">
                    Template CSV (first row should be column headers)
                  </label>
                  <input
                    type="file"
                    accept=".csv"
                    onChange={handleTemplateUpload}
                    className="mt-2 w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white file:mr-4 file:rounded-xl file:border-0 file:bg-emerald-500 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-slate-900 hover:file:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                  {catalog.templateHeaders.length > 0 && (
                    <p className="mt-2 text-xs text-slate-400">
                      {catalog.templateHeaders.length} columns detected.
                    </p>
                  )}
                </div>
                <div>
                  <label className="text-xs font-medium uppercase tracking-wide text-slate-400">
                    Raw catalog data (CSV with headers)
                  </label>
                  <input
                    type="file"
                    accept=".csv"
                    onChange={handleRawDataUpload}
                    className="mt-2 w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white file:mr-4 file:rounded-xl file:border-0 file:bg-emerald-500 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-slate-900 hover:file:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                  {catalog.rawRows.length > 0 && (
                    <p className="mt-2 text-xs text-slate-400">
                      Loaded {catalog.rawRows.length} rows.
                    </p>
                  )}
                </div>
                <button
                  onClick={handleCatalogProcessing}
                  disabled={
                    catalog.processing ||
                    !catalog.templateHeaders.length ||
                    !catalog.rawRows.length
                  }
                  className="w-full rounded-2xl bg-emerald-500 px-6 py-3 text-sm font-semibold text-slate-900 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-slate-400"
                >
                  {catalog.processing ? "Processing…" : "Process catalog"}
                </button>
                {catalog.catalog && (
                  <div className="space-y-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4">
                    <div className="flex items-center justify-between text-sm text-emerald-200">
                      <span>
                        Export ready · {catalog.catalog.rows.length} rows ·{" "}
                        {catalog.catalog.headers.length} columns
                      </span>
                      <button
                        onClick={downloadCsv}
                        className="rounded-xl bg-emerald-400/20 px-3 py-1 text-xs font-semibold text-emerald-100 hover:bg-emerald-400/30"
                      >
                        Download CSV
                      </button>
                    </div>
                    {catalog.notes.length > 0 && (
                      <div className="rounded-xl bg-black/30 p-3 text-xs text-emerald-100">
                        <p className="mb-2 font-semibold text-emerald-200">
                          Attention items
                        </p>
                        <ul className="space-y-1">
                          {catalog.notes.map((note, index) => (
                            <li key={index} className="leading-relaxed">
                              {note}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {catalog.catalog.rows.length > 0 && (
                      <div className="overflow-hidden rounded-xl border border-emerald-500/20">
                        <div className="max-h-60 overflow-auto">
                          <table className="min-w-full divide-y divide-emerald-500/20 text-xs text-emerald-100">
                            <thead className="bg-black/40 text-[11px] uppercase tracking-wide text-emerald-200">
                              <tr>
                                {catalog.catalog.headers.map((header) => (
                                  <th
                                    key={header}
                                    className="whitespace-nowrap px-3 py-2 text-left font-semibold"
                                  >
                                    {header}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-emerald-500/10">
                              {catalog.catalog.rows.slice(0, 5).map((row, rowIndex) => (
                                <tr key={rowIndex} className="odd:bg-black/20">
                                  {row.map((cell, cellIndex) => (
                                    <td
                                      key={`${rowIndex}-${cellIndex}`}
                                      className="whitespace-nowrap px-3 py-2"
                                    >
                                      {cell || <span className="text-emerald-300/50">—</span>}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {catalog.catalog.rows.length > 5 && (
                          <p className="px-3 py-2 text-[11px] text-emerald-200/80">
                            Showing first 5 rows. Download CSV for the full sheet.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          </aside>
        </main>
      </div>
    </div>
  );
};
