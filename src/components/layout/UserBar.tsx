import { ChevronDown, LogOut, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PresenceStatus, User } from "../../types";

interface UserBarProps {
  user: User;
  onStatusChange: (status: PresenceStatus) => void;
  onActivityChange: (activity: string) => void;
  onOpenSettings: () => void;
  onLogout: () => void;
}

const STATUS_OPTIONS: { id: PresenceStatus; label: string }[] = [
  { id: "online", label: "Online" },
  { id: "idle", label: "Idle" },
  { id: "dnd", label: "Do not disturb" },
  { id: "offline", label: "Invisible" },
];

const statusLabel = (status: PresenceStatus) =>
  STATUS_OPTIONS.find((option) => option.id === status)?.label ?? "Online";

export function UserBar({
  user,
  onStatusChange,
  onActivityChange,
  onOpenSettings,
  onLogout,
}: UserBarProps) {
  const [open, setOpen] = useState(false);
  const [activityDraft, setActivityDraft] = useState(user.activity ?? "");
  const containerRef = useRef<HTMLDivElement | null>(null);

  const subtitle = user.activity ? `Playing ${user.activity}` : statusLabel(user.status);

  useEffect(() => {
    if (open) {
      setActivityDraft(user.activity ?? "");
    }
  }, [open, user.activity]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className="user-bar" ref={containerRef}>
      <button
        type="button"
        className="status-trigger"
        aria-label={`Account menu for ${user.fullName}. ${subtitle}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar status-avatar" aria-hidden="true">
          {user.fullName.charAt(0).toUpperCase()}
          <span className={`presence ${user.status}`} />
        </span>
        <span className="user-copy">
          <p>{user.fullName}</p>
          <span className={user.activity ? "user-activity" : "user-status"}>{subtitle}</span>
        </span>
        <ChevronDown aria-hidden="true" size={14} />
      </button>

      {open && (
        <div className="status-menu" role="menu" aria-label="Account menu">
          {STATUS_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitemradio"
              aria-checked={user.status === option.id}
              className={user.status === option.id ? "selected" : ""}
              onClick={() => {
                onStatusChange(option.id);
                setOpen(false);
              }}
            >
              <span className={`presence ${option.id}`} aria-hidden="true" />
              {option.label}
            </button>
          ))}
          <span className="status-divider" aria-hidden="true" />
          <form
            className="activity-form"
            onSubmit={(event) => {
              event.preventDefault();
              onActivityChange(activityDraft);
              setOpen(false);
            }}
          >
            <label htmlFor="user-activity-input">Activity</label>
            <div className="activity-row">
              <input
                id="user-activity-input"
                value={activityDraft}
                maxLength={60}
                placeholder="Playing a game..."
                onChange={(event) => setActivityDraft(event.target.value)}
              />
              <button type="submit">Set</button>
            </div>
            {user.activity && (
              <button
                type="button"
                className="activity-clear"
                onClick={() => {
                  onActivityChange("");
                  setOpen(false);
                }}
              >
                Clear activity
              </button>
            )}
          </form>
          <span className="status-divider" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="logout-item"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
          >
            <LogOut aria-hidden="true" size={14} />
            Log out
          </button>
        </div>
      )}

      <button type="button" className="icon-button" aria-label="Open settings" onClick={onOpenSettings}>
        <Settings aria-hidden="true" size={16} />
      </button>
    </div>
  );
}
