import {
  Bell,
  Keyboard,
  LogOut,
  Mic,
  Palette,
  Shield,
  SlidersHorizontal,
  User as UserIcon,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { mediaStore } from "../../data/media";
import { playNotificationSound, settingsStore } from "../../data/settings";
import type { PresenceStatus, User } from "../../types";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  currentUser: User;
  onStatusChange: (status: PresenceStatus) => void;
  onActivityChange: (activity: string) => void;
  onLogout: () => void;
  onResetData: () => void;
}

const SECTIONS = [
  { id: "account", label: "My Account", icon: UserIcon },
  { id: "profiles", label: "Profiles", icon: UserRound },
  { id: "privacy", label: "Privacy & Safety", icon: Shield },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "voice", label: "Voice & Video", icon: Mic },
  { id: "keybinds", label: "Keybinds", icon: Keyboard },
  { id: "advanced", label: "Advanced", icon: SlidersHorizontal },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

const STATUS_OPTIONS: { id: PresenceStatus; label: string }[] = [
  { id: "online", label: "Online" },
  { id: "idle", label: "Idle" },
  { id: "dnd", label: "Do not disturb" },
  { id: "offline", label: "Invisible" },
];

const STATUS_LABEL: Record<PresenceStatus, string> = {
  online: "Online",
  idle: "Idle",
  dnd: "Do not disturb",
  offline: "Invisible",
};

const SHORTCUTS = [
  { keys: "Ctrl + Alt + 1", action: "Focus the server list" },
  { keys: "Ctrl + Alt + 2", action: "Focus channels or direct messages" },
  { keys: "Ctrl + Alt + 3", action: "Focus messages" },
  { keys: "Ctrl + Alt + 4", action: "Focus notifications and calendar" },
  { keys: "Ctrl + Alt + M", action: "Focus the message box" },
  { keys: "Enter", action: "Send a message" },
  { keys: "Escape", action: "Close menus, dialogs and reply bars" },
];

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`settings-switch ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="settings-switch-thumb" aria-hidden="true" />
    </button>
  );
}

function Row({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-copy">
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </div>
      {children}
    </div>
  );
}

/** Discord style user settings window. */
export function SettingsModal({
  open,
  onClose,
  currentUser,
  onStatusChange,
  onActivityChange,
  onLogout,
  onResetData,
}: SettingsModalProps) {
  const settings = useSyncExternalStore(
    settingsStore.subscribe,
    settingsStore.getSnapshot,
    settingsStore.getSnapshot,
  );
  const media = useSyncExternalStore(
    mediaStore.subscribe,
    mediaStore.getSnapshot,
    mediaStore.getSnapshot,
  );
  const [section, setSection] = useState<SectionId>("account");
  const [activityDraft, setActivityDraft] = useState(currentUser.activity ?? "");
  const [inputs, setInputs] = useState<{ id: string; label: string }[]>([]);
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [deviceTick, setDeviceTick] = useState(0);
  const [notifyNote, setNotifyNote] = useState("");
  const closeRef = useRef<HTMLButtonElement | null>(null);

  const initial = currentUser.fullName.charAt(0).toUpperCase() || "?";
  const subtitle = currentUser.activity
    ? `Playing ${currentUser.activity}`
    : STATUS_LABEL[currentUser.status];

  useEffect(() => {
    if (open) {
      setActivityDraft(currentUser.activity ?? "");
      closeRef.current?.focus();
    }
  }, [open, currentUser.activity]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !navigator.mediaDevices?.enumerateDevices) {
      return undefined;
    }
    let cancelled = false;
    const loadDevices = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) {
          return;
        }
        const map = (kind: MediaDeviceKind, fallback: string) =>
          devices
            .filter((device) => device.kind === kind)
            .map((device, index) => ({
              id: device.deviceId,
              label: device.label || `${fallback} ${index + 1}`,
            }));
        setInputs(map("audioinput", "Microphone"));
        setCameras(map("videoinput", "Camera"));
      } catch {
        // Device names need permission; the System default choice still works.
      }
    };
    void loadDevices();
    return () => {
      cancelled = true;
    };
  }, [open, deviceTick]);

  if (!open) {
    return null;
  }

  const toggleDesktopNotifications = async (next: boolean) => {
    if (!next || typeof Notification === "undefined") {
      settingsStore.update({ desktopNotifications: false });
      setNotifyNote(
        typeof Notification === "undefined"
          ? "This browser does not support desktop notifications."
          : "",
      );
      return;
    }
    if (Notification.permission === "granted") {
      settingsStore.update({ desktopNotifications: true });
      setNotifyNote("");
      return;
    }
    if (Notification.permission === "denied") {
      setNotifyNote("Notifications are blocked. Allow them in your browser site settings first.");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      settingsStore.update({ desktopNotifications: true });
      setNotifyNote("");
    } else {
      setNotifyNote("Permission was not given, so desktop notifications stay off.");
    }
  };

  const micStatusText =
    media.mic === "live"
      ? media.micEnabled
        ? "Microphone is live. Speak to see the meter move."
        : "Microphone is live but muted."
      : media.mic === "pending"
        ? "Waiting for microphone permission..."
        : media.mic === "denied"
          ? "Microphone access is blocked in your browser."
          : media.mic === "error"
            ? (media.error ?? "Could not start the microphone.")
            : "Microphone is off. Press Test microphone to check your level.";

  const renderSection = () => {
    switch (section) {
      case "account":
        return (
          <>
            <section className="settings-card">
              <div className="settings-profile">
                <span className="avatar settings-avatar" aria-hidden="true">
                  {initial}
                  <span className={`presence ${currentUser.status}`} />
                </span>
                <div className="settings-profile-copy">
                  <strong>{currentUser.fullName}</strong>
                  <span>{currentUser.email}</span>
                </div>
              </div>
              <p className="settings-note">Only you can see your email. Other people never see it.</p>
            </section>
            <section className="settings-card">
              <h3 className="settings-subhead">Status</h3>
              <div className="settings-option-grid" role="group" aria-label="Status">
                {STATUS_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`settings-option ${currentUser.status === option.id ? "selected" : ""}`}
                    aria-pressed={currentUser.status === option.id}
                    onClick={() => onStatusChange(option.id)}
                  >
                    <span className={`presence ${option.id}`} aria-hidden="true" />
                    {option.label}
                  </button>
                ))}
              </div>
              <form
                className="settings-activity-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  onActivityChange(activityDraft.trim());
                }}
              >
                <label htmlFor="settings-activity">Activity</label>
                <div className="settings-activity-row">
                  <input
                    id="settings-activity"
                    value={activityDraft}
                    maxLength={60}
                    placeholder="Playing a game..."
                    onChange={(event) => setActivityDraft(event.target.value)}
                  />
                  <button type="submit" className="settings-primary">
                    Set activity
                  </button>
                  {currentUser.activity && (
                    <button
                      type="button"
                      className="settings-secondary"
                      onClick={() => {
                        onActivityChange("");
                        setActivityDraft("");
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <p className="settings-note">
                  {activityDraft.trim()
                    ? `Shows as "Playing ${activityDraft.trim()}" under your name and in the Active people tab.`
                    : "Shows under your name and in the Active people tab."}
                </p>
              </form>
            </section>
            <button
              type="button"
              className="settings-danger settings-danger-wide"
              onClick={() => {
                onClose();
                onLogout();
              }}
            >
              <LogOut aria-hidden="true" size={15} />
              Log out
            </button>
          </>
        );
      case "profiles":
        return (
          <>
            <section className="settings-card">
              <h3 className="settings-subhead">Profile preview</h3>
              <div className="settings-profile-preview">
                <span className="avatar settings-avatar-lg" aria-hidden="true">
                  {initial}
                  <span className={`presence ${currentUser.status}`} />
                </span>
                <div>
                  <strong>{currentUser.fullName}</strong>
                  <span className={currentUser.activity ? "user-activity" : "member-meta"}>
                    {subtitle}
                  </span>
                </div>
              </div>
              <p className="settings-note">
                This is how other people see you in servers, chats and voice channels. Your email
                is never shown to other people.
              </p>
            </section>
            <p className="settings-note">
              Custom avatars, banners and bios are not part of this build yet. Your name and
              activity are the profile other people see.
            </p>
          </>
        );
      case "privacy":
        return (
          <>
            <section className="settings-card">
              <Row
                title="Show my activity to other people"
                description="When off, your Playing activity is cleared and hidden from servers."
              >
                <Toggle
                  label="Show my activity to other people"
                  checked={!settings.hideActivity}
                  onChange={(next) => {
                    if (next) {
                      settingsStore.update({ hideActivity: false });
                      if (settings.hiddenActivity) {
                        onActivityChange(settings.hiddenActivity);
                        settingsStore.update({ hiddenActivity: "" });
                      }
                    } else {
                      settingsStore.update({
                        hideActivity: true,
                        hiddenActivity: currentUser.activity ?? "",
                      });
                      onActivityChange("");
                    }
                  }}
                />
              </Row>
              <Row
                title="Hide message previews in desktop notifications"
                description="A notification only says that a message arrived."
              >
                <Toggle
                  label="Hide message previews in desktop notifications"
                  checked={settings.hideNotificationPreview}
                  onChange={(next) => settingsStore.update({ hideNotificationPreview: next })}
                />
              </Row>
            </section>
            <p className="settings-note">
              Collideicator is a prototype. Do not share passwords or private secrets in chats.
              Server owners and members can see messages in channels they can access.
            </p>
          </>
        );
      case "appearance":
        return (
          <section className="settings-card">
            <h3 className="settings-subhead">Theme</h3>
            <div className="settings-option-grid" role="group" aria-label="Theme">
              {(["dark", "midnight"] as const).map((theme) => (
                <button
                  key={theme}
                  type="button"
                  className={`settings-option ${settings.theme === theme ? "selected" : ""}`}
                  aria-pressed={settings.theme === theme}
                  onClick={() => settingsStore.update({ theme })}
                >
                  {theme === "dark" ? "Dark" : "Midnight"}
                </button>
              ))}
            </div>
            <Row title="Message display" description="Compact shows chat more tightly in chats and channels.">
              <select
                className="settings-select"
                aria-label="Message display"
                value={settings.density}
                onChange={(event) =>
                  settingsStore.update({
                    density: event.target.value === "compact" ? "compact" : "cozy",
                  })
                }
              >
                <option value="cozy">Cozy</option>
                <option value="compact">Compact</option>
              </select>
            </Row>
            <Row title="Chat font scaling" description={`${Math.round(settings.chatScale * 100)}%`}>
              <input
                className="settings-slider"
                type="range"
                aria-label="Chat font scaling"
                min={85}
                max={130}
                step={5}
                value={Math.round(settings.chatScale * 100)}
                onChange={(event) =>
                  settingsStore.update({ chatScale: Number(event.target.value) / 100 })
                }
              />
            </Row>
            <Row title="Reduced motion" description="Turns off animations and transitions.">
              <Toggle
                label="Reduced motion"
                checked={settings.reducedMotion}
                onChange={(next) => settingsStore.update({ reducedMotion: next })}
              />
            </Row>
          </section>
        );
      case "notifications":
        return (
          <section className="settings-card">
            <Row
              title="Desktop notifications"
              description="Show a system notification when a message arrives while Collideicator is in the background."
            >
              <Toggle
                label="Desktop notifications"
                checked={settings.desktopNotifications}
                onChange={(next) => void toggleDesktopNotifications(next)}
              />
            </Row>
            {notifyNote && (
              <p className="settings-note" role="status">
                {notifyNote}
              </p>
            )}
            <Row title="Message sounds" description="Play a short chime when a new message arrives.">
              <Toggle
                label="Message sounds"
                checked={settings.notificationSound}
                onChange={(next) => settingsStore.update({ notificationSound: next })}
              />
            </Row>
            <Row
              title="Unread badges"
              description="Show the number of unread messages next to chats and channels."
            >
              <Toggle
                label="Unread badges"
                checked={settings.showUnreadBadges}
                onChange={(next) => settingsStore.update({ showUnreadBadges: next })}
              />
            </Row>
            <div className="settings-button-row">
              <button
                type="button"
                className="settings-secondary"
                onClick={() => playNotificationSound()}
              >
                Play test sound
              </button>
            </div>
          </section>
        );
      case "voice":
        return (
          <>
            <section className="settings-card">
              <Row title="Microphone" description="Used the next time your microphone starts. Device names appear after you allow access.">
                <select
                  className="settings-select"
                  aria-label="Microphone"
                  value={settings.inputDeviceId}
                  onChange={(event) => settingsStore.update({ inputDeviceId: event.target.value })}
                >
                  <option value="">System default</option>
                  {inputs.map((device, index) => (
                    <option key={device.id || index} value={device.id}>
                      {device.label}
                    </option>
                  ))}
                </select>
              </Row>
              <Row title="Camera" description="Used the next time your camera starts.">
                <select
                  className="settings-select"
                  aria-label="Camera"
                  value={settings.cameraDeviceId}
                  onChange={(event) => settingsStore.update({ cameraDeviceId: event.target.value })}
                >
                  <option value="">System default</option>
                  {cameras.map((device, index) => (
                    <option key={device.id || index} value={device.id}>
                      {device.label}
                    </option>
                  ))}
                </select>
              </Row>
              <div className="settings-button-row">
                <button
                  type="button"
                  className="settings-secondary"
                  onClick={() => setDeviceTick((value) => value + 1)}
                >
                  Refresh devices
                </button>
              </div>
            </section>
            <section className="settings-card">
              <h3 className="settings-subhead">Audio processing</h3>
              <Row title="Echo cancellation" description="Reduces echo from speakers. Applied when the microphone next starts.">
                <Toggle
                  label="Echo cancellation"
                  checked={settings.echoCancellation}
                  onChange={(next) => settingsStore.update({ echoCancellation: next })}
                />
              </Row>
              <Row title="Noise suppression" description="Reduces background noise. Applied when the microphone next starts.">
                <Toggle
                  label="Noise suppression"
                  checked={settings.noiseSuppression}
                  onChange={(next) => settingsStore.update({ noiseSuppression: next })}
                />
              </Row>
              <Row title="Automatic gain control" description="Keeps your voice at a steady volume. Applied when the microphone next starts.">
                <Toggle
                  label="Automatic gain control"
                  checked={settings.autoGainControl}
                  onChange={(next) => settingsStore.update({ autoGainControl: next })}
                />
              </Row>
            </section>
            <section className="settings-card">
              <h3 className="settings-subhead">Microphone test</h3>
              <div className="settings-meter-row">
                <span className="settings-meter" aria-hidden="true">
                  <span
                    className="settings-meter-fill"
                    style={{ width: `${Math.round(Math.min(1, Math.max(0, media.level)) * 100)}%` }}
                  />
                </span>
                <span className="settings-meter-value">{Math.round(media.level * 100)}%</span>
              </div>
              <p className="settings-note" role="status">
                {micStatusText}
              </p>
              <div className="settings-button-row">
                <button
                  type="button"
                  className="settings-primary"
                  onClick={() => void mediaStore.ensureMic()}
                >
                  {media.mic === "live" ? "Microphone is on" : "Test microphone"}
                </button>
              </div>
            </section>
          </>
        );
      case "keybinds":
        return (
          <section className="settings-card">
            <h3 className="settings-subhead">Keyboard shortcuts</h3>
            <ul className="settings-key-list">
              {SHORTCUTS.map((shortcut) => (
                <li key={shortcut.keys}>
                  <span>{shortcut.action}</span>
                  <kbd className="settings-kbd">{shortcut.keys}</kbd>
                </li>
              ))}
            </ul>
            <p className="settings-note">Shortcuts are fixed in this build.</p>
          </section>
        );
      case "advanced":
        return (
          <>
            <section className="settings-card">
              <div className="settings-info">
                <span>Account</span>
                <strong>{currentUser.fullName}</strong>
              </div>
              <div className="settings-info">
                <span>User ID</span>
                <strong>{currentUser.id}</strong>
              </div>
              <div className="settings-info">
                <span>Server</span>
                <strong>Connected</strong>
              </div>
              <div className="settings-info">
                <span>App</span>
                <strong>Collideicator web</strong>
              </div>
            </section>
            <section className="settings-card">
              <h3 className="settings-subhead">Local data</h3>
              <p className="settings-note">
                Settings stay in this browser. Clearing local data signs you out on this device and
                removes local read marks and settings.
              </p>
              <div className="settings-button-row">
                <button
                  type="button"
                  className="settings-secondary"
                  onClick={() => {
                    settingsStore.reset();
                    setNotifyNote("");
                  }}
                >
                  Reset settings to defaults
                </button>
                <button
                  type="button"
                  className="settings-danger"
                  onClick={() => {
                    onClose();
                    onResetData();
                  }}
                >
                  Clear local data and sign out
                </button>
              </div>
            </section>
          </>
        );
      default:
        return null;
    }
  };

  const activeLabel = SECTIONS.find((item) => item.id === section)?.label ?? "Settings";

  return (
    <div
      className="settings-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-heading">
        <nav className="settings-nav" aria-label="Settings sections">
          <p className="settings-nav-title">User settings</p>
          {SECTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={section === item.id ? "page" : undefined}
                className={section === item.id ? "active" : ""}
                onClick={() => setSection(item.id)}
              >
                <Icon aria-hidden="true" size={16} />
                {item.label}
              </button>
            );
          })}
        </nav>
        <div className="settings-content">
          <header className="settings-content-head">
            <h2 id="settings-heading">{activeLabel}</h2>
            <button
              ref={closeRef}
              type="button"
              className="icon-button"
              aria-label="Close settings"
              onClick={onClose}
            >
              <X aria-hidden="true" size={18} />
            </button>
          </header>
          {renderSection()}
        </div>
      </div>
    </div>
  );
}
