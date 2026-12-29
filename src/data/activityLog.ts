export type LogKind = "info" | "voice" | "message" | "file" | "error";

export interface LogEntry {
  id: number;
  at: number;
  kind: LogKind;
  text: string;
}

const MAX_ENTRIES = 2000;

let entries: LogEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

const notify = () => {
  listeners.forEach((listener) => listener());
};

export const formatLogTime = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour12: false });

/** Session event log shown in the Logs tab of the server panel. */
export const activityLog = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  snapshot: () => entries,

  add(text: string, kind: LogKind = "info") {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    entries = [
      ...entries.slice(-(MAX_ENTRIES - 1)),
      { id: nextId++, at: Date.now(), kind, text: trimmed },
    ];
    notify();
  },

  clear() {
    entries = [];
    notify();
  },

  save() {
    if (entries.length === 0) {
      return;
    }
    const lines = entries.map((entry) => `[${formatLogTime(entry.at)}] ${entry.text}`);
    const blob = new Blob([`${lines.join("\n")}\n`], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "collideicator-log.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
