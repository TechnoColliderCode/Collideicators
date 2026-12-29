import { Bell, Calendar, ChevronLeft, ChevronRight, Plus, Video, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import type { Meeting, MeetingRsvp } from "../../types";

export interface NotificationItem {
  id: string;
  title: string;
  detail: string;
}

interface RightSidebarProps {
  activeTab: "notifications" | "calendar" | null;
  notifications: NotificationItem[];
  meetings: Meeting[];
  currentUserId: string;
  onChangeTab: (tab: "notifications" | "calendar" | null) => void;
  onCreateMeeting: (title: string, startsAt: string) => void;
  onJoinMeeting: (meeting: Meeting) => void;
  onDeleteMeeting: (meetingId: string) => void;
  onRsvpMeeting: (meetingId: string, response: MeetingRsvp) => void;
}

const RSVP_OPTIONS: { value: MeetingRsvp; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "maybe", label: "Maybe" },
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const toLocalInputValue = (date: Date) => {
  const pad = (value: number) => value.toString().padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const meetingTime = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** Six weeks of days for the month that contains viewDate. */
const buildMonth = (viewDate: Date): Date[] => {
  const first = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1);
  const start = new Date(first);
  start.setDate(1 - first.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
};

export function RightSidebar({
  activeTab,
  notifications,
  meetings,
  currentUserId,
  onChangeTab,
  onCreateMeeting,
  onJoinMeeting,
  onDeleteMeeting,
  onRsvpMeeting,
}: RightSidebarProps) {
  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState(() => toLocalInputValue(new Date(Date.now() + 3600_000)));
  const [viewMonth, setViewMonth] = useState(() => startOfDay(new Date()));
  const [selectedDay, setSelectedDay] = useState(() => startOfDay(new Date()));

  const meetingsByDay = useMemo(() => {
    const map = new Map<string, Meeting[]>();
    for (const meeting of meetings) {
      const date = new Date(meeting.startsAt);
      if (Number.isNaN(date.getTime())) {
        continue;
      }
      const key = dayKey(date);
      const list = map.get(key) ?? [];
      list.push(meeting);
      map.set(key, list);
    }
    return map;
  }, [meetings]);

  const days = useMemo(() => buildMonth(viewMonth), [viewMonth]);
  const today = startOfDay(new Date());
  const selectedMeetings = meetingsByDay.get(dayKey(selectedDay)) ?? [];
  const upcoming = useMemo(
    () => [...meetings].sort((a, b) => (a.startsAt || "").localeCompare(b.startsAt || "")),
    [meetings],
  );

  if (!activeTab) {
    return (
      <aside className="right-rail" aria-label="Utilities" data-focus-target="utilities">
        <button type="button" className="icon-button" aria-label="Open notifications" onClick={() => onChangeTab("notifications")}>
          <Bell aria-hidden="true" size={18} />
          {notifications.length > 0 && <span className="badge">{notifications.length}</span>}
        </button>
        <button type="button" className="icon-button" aria-label="Open calendar" onClick={() => onChangeTab("calendar")}>
          <Calendar aria-hidden="true" size={18} />
        </button>
      </aside>
    );
  }

  const scheduleMeeting = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !startsAt) {
      return;
    }
    const when = new Date(startsAt);
    if (!Number.isNaN(when.getTime())) {
      setSelectedDay(startOfDay(when));
      setViewMonth(new Date(when.getFullYear(), when.getMonth(), 1));
    }
    onCreateMeeting(title.trim(), when.toISOString());
    setTitle("");
    setStartsAt(toLocalInputValue(new Date(Date.now() + 3600_000)));
  };

  const selectDay = (day: Date) => {
    setSelectedDay(day);
    if (day.getMonth() !== viewMonth.getMonth() || day.getFullYear() !== viewMonth.getFullYear()) {
      setViewMonth(new Date(day.getFullYear(), day.getMonth(), 1));
    }
    const now = new Date();
    let nextTime: Date;
    if (dayKey(day) === dayKey(now)) {
      nextTime = new Date(now.getTime() + 3600_000);
      nextTime.setMinutes(0, 0, 0);
      nextTime.setHours(nextTime.getHours() + 1);
    } else {
      nextTime = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0);
    }
    setStartsAt(toLocalInputValue(nextTime));
  };

  const renderMeeting = (meeting: Meeting) => {
    const myRsvp = meeting.rsvps.find((item) => item.userId === currentUserId)?.response;
    const count = (value: MeetingRsvp) => meeting.rsvps.filter((item) => item.response === value).length;
    return (
      <li key={meeting.id} className="meeting-item">
        <span className="meeting-copy">
          <strong>{meeting.title}</strong>
          <span>{meetingTime(meeting.startsAt)}</span>
          <span className="rsvp-counts">
            Yes {count("yes")} · Maybe {count("maybe")} · No {count("no")}
          </span>
        </span>
        <span className="rsvp-group" role="group" aria-label={`RSVP to ${meeting.title}`}>
          {RSVP_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`chip-button ${myRsvp === option.value ? "active" : ""}`}
              aria-pressed={myRsvp === option.value}
              onClick={() => onRsvpMeeting(meeting.id, option.value)}
            >
              {option.label}
            </button>
          ))}
        </span>
        <button type="button" className="meeting-join" onClick={() => onJoinMeeting(meeting)}>
          <Video aria-hidden="true" size={14} />
          Join
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={`Delete meeting ${meeting.title}`}
          onClick={() => onDeleteMeeting(meeting.id)}
        >
          <X aria-hidden="true" size={14} />
        </button>
      </li>
    );
  };

  return (
    <aside
      className="right-panel"
      aria-label={activeTab === "notifications" ? "Notifications" : "Calendar"}
      data-focus-target="utilities"
    >
      <header>
        <h2>{activeTab === "notifications" ? "Notifications" : "Calendar"}</h2>
        <button type="button" className="icon-button" aria-label="Close side panel" onClick={() => onChangeTab(null)}>
          <X aria-hidden="true" size={16} />
        </button>
      </header>

      {activeTab === "notifications" ? (
        <div className="utility-list">
          {notifications.length === 0 ? (
            <p className="empty-note">You are all caught up.</p>
          ) : (
            notifications.map((item) => (
              <p key={item.id}>
                <strong>{item.title}</strong>
                <span>{item.detail}</span>
              </p>
            ))
          )}
        </div>
      ) : (
        <div className="meeting-panel">
          <div className="calendar-wrap">
            <div className="calendar-head">
              <button
                type="button"
                className="icon-button"
                aria-label="Previous month"
                onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1))}
              >
                <ChevronLeft aria-hidden="true" size={16} />
              </button>
              <strong aria-live="polite">
                {viewMonth.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
              </strong>
              <button
                type="button"
                className="icon-button"
                aria-label="Next month"
                onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1))}
              >
                <ChevronRight aria-hidden="true" size={16} />
              </button>
            </div>
            <div className="calendar-grid" role="grid" aria-label="Meeting calendar">
              {WEEKDAYS.map((day) => (
                <span key={day} className="calendar-weekday" aria-hidden="true">
                  {day.slice(0, 1)}
                </span>
              ))}
              {days.map((day) => {
                const count = meetingsByDay.get(dayKey(day))?.length ?? 0;
                const outside = day.getMonth() !== viewMonth.getMonth();
                const isToday = dayKey(day) === dayKey(today);
                const isSelected = dayKey(day) === dayKey(selectedDay);
                return (
                  <button
                    key={day.toISOString()}
                    type="button"
                    className={`calendar-day ${outside ? "outside" : ""} ${isToday ? "today" : ""} ${isSelected ? "selected" : ""} ${count > 0 ? "has-meeting" : ""}`}
                    aria-pressed={isSelected}
                    aria-label={`${day.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}${count > 0 ? `, ${count} ${count === 1 ? "meeting" : "meetings"}` : ""}`}
                    onClick={() => selectDay(day)}
                  >
                    <span aria-hidden="true">{day.getDate()}</span>
                    {count > 0 && (
                      <span className="calendar-dots" aria-hidden="true">
                        {Array.from({ length: Math.min(count, 3) }, (_, index) => (
                          <span key={index} className="calendar-dot" />
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <h3 className="section-label meeting-heading">
            {selectedDay.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}
          </h3>
          {selectedMeetings.length === 0 ? (
            <p className="empty-note utility-list">Nothing on this day yet. Pick a time below to add a meeting.</p>
          ) : (
            <ul className="meeting-list meeting-day-list">{selectedMeetings.map(renderMeeting)}</ul>
          )}

          <form className="meeting-form" onSubmit={scheduleMeeting}>
            <label>
              New meeting
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Meeting title"
              />
            </label>
            <label>
              Starts at
              <input
                type="datetime-local"
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
              />
            </label>
            <button type="submit" className="meeting-create">
              <Plus aria-hidden="true" size={15} />
              Schedule
            </button>
          </form>

          <h3 className="section-label meeting-heading">Upcoming</h3>
          {upcoming.length === 0 ? (
            <p className="empty-note utility-list">No meetings scheduled.</p>
          ) : (
            <ul className="meeting-list">{upcoming.map(renderMeeting)}</ul>
          )}
        </div>
      )}
    </aside>
  );
}
