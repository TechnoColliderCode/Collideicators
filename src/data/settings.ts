import shared from "../../shared/collideicator.json";

export type MessageDensity = "cozy" | "compact";
export type ThemeChoice = "dark" | "midnight";

export interface AppSettings {
  /** Dark is the default look; midnight is a deeper dark theme. */
  theme: ThemeChoice;
  /** Discord style message display: cozy or compact. */
  density: MessageDensity;
  /** Chat font scaling, 0.85 to 1.3. */
  chatScale: number;
  reducedMotion: boolean;
  desktopNotifications: boolean;
  notificationSound: boolean;
  showUnreadBadges: boolean;
  hideNotificationPreview: boolean;
  /** When true the user's Playing activity is cleared and hidden from servers. */
  hideActivity: boolean;
  /** Activity remembered while hideActivity is on, so it can be restored. */
  hiddenActivity: string;
  inputDeviceId: string;
  cameraDeviceId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: shared.settings.theme === "midnight" ? "midnight" : "dark",
  density: shared.settings.density === "compact" ? "compact" : "cozy",
  chatScale: shared.settings.chatScale,
  reducedMotion: shared.settings.reducedMotion,
  desktopNotifications: shared.settings.desktopNotifications,
  notificationSound: shared.settings.notificationSound,
  showUnreadBadges: shared.settings.showUnreadBadges,
  hideNotificationPreview: shared.settings.hideNotificationPreview,
  hideActivity: shared.settings.hideActivity,
  hiddenActivity: "",
  inputDeviceId: "",
  cameraDeviceId: "",
  echoCancellation: shared.settings.echoCancellation,
  noiseSuppression: shared.settings.noiseSuppression,
  autoGainControl: shared.settings.autoGainControl,
};

const STORAGE_KEY = "collideicator_settings_v1";

const asBool = (value: unknown, fallback: boolean) =>
  typeof value === "boolean" ? value : fallback;
const asString = (value: unknown, fallback: string) =>
  typeof value === "string" ? value : fallback;

const clampScale = (value: unknown) => {
  const number = typeof value === "number" && Number.isFinite(value) ? value : 1;
  return Math.min(1.3, Math.max(0.85, Math.round(number * 100) / 100));
};

const load = (): AppSettings => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SETTINGS;
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings> | null;
    if (!parsed || typeof parsed !== "object") {
      return DEFAULT_SETTINGS;
    }
    return {
      theme: parsed.theme === "midnight" ? "midnight" : "dark",
      density: parsed.density === "compact" ? "compact" : "cozy",
      chatScale: clampScale(parsed.chatScale),
      reducedMotion: asBool(parsed.reducedMotion, DEFAULT_SETTINGS.reducedMotion),
      desktopNotifications: asBool(parsed.desktopNotifications, DEFAULT_SETTINGS.desktopNotifications),
      notificationSound: asBool(parsed.notificationSound, DEFAULT_SETTINGS.notificationSound),
      showUnreadBadges: asBool(parsed.showUnreadBadges, DEFAULT_SETTINGS.showUnreadBadges),
      hideNotificationPreview: asBool(
        parsed.hideNotificationPreview,
        DEFAULT_SETTINGS.hideNotificationPreview,
      ),
      hideActivity: asBool(parsed.hideActivity, DEFAULT_SETTINGS.hideActivity),
      hiddenActivity: asString(parsed.hiddenActivity, ""),
      inputDeviceId: asString(parsed.inputDeviceId, ""),
      cameraDeviceId: asString(parsed.cameraDeviceId, ""),
      echoCancellation: asBool(parsed.echoCancellation, DEFAULT_SETTINGS.echoCancellation),
      noiseSuppression: asBool(parsed.noiseSuppression, DEFAULT_SETTINGS.noiseSuppression),
      autoGainControl: asBool(parsed.autoGainControl, DEFAULT_SETTINGS.autoGainControl),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
};

let state: AppSettings = load();
const listeners = new Set<() => void>();

const notify = () => {
  listeners.forEach((listener) => listener());
};

const persist = () => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be blocked; settings then last until reload.
  }
};

/** App settings saved in this browser, like Discord user settings. */
export const settingsStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot: () => state,

  update(patch: Partial<AppSettings>) {
    state = { ...state, ...patch };
    persist();
    notify();
  },

  reset() {
    state = { ...DEFAULT_SETTINGS };
    persist();
    notify();
  },
};

let soundContext: AudioContext | null = null;

/** Plays a short two tone chime for new messages. */
export const playNotificationSound = () => {
  try {
    const AudioContextCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) {
      return;
    }
    soundContext ??= new AudioContextCtor();
    if (soundContext.state === "suspended") {
      void soundContext.resume();
    }
    const now = soundContext.currentTime;
    const oscillator = soundContext.createOscillator();
    const gain = soundContext.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(880, now);
    oscillator.frequency.setValueAtTime(1175, now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    oscillator.connect(gain);
    gain.connect(soundContext.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.3);
  } catch {
    // Audio can be blocked; a missing chime is not an error.
  }
};
