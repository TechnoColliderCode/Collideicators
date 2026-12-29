import { Image as ImageIcon, Mic, Paperclip } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { activityLog, formatLogTime } from "../../data/activityLog";
import type { Message, PresenceStatus, User, VoiceRoomSession } from "../../types";
import { VoiceNote } from "../chat/VoiceNote";

export type ServerTab = "chat" | "files" | "logs" | "people";

interface ServerRightPanelProps {
  activeTab: ServerTab;
  onChangeTab: (tab: ServerTab) => void;
  serverName: string;
  channelName: string | null;
  chat: ReactNode;
  files: Message[];
  members: User[];
  ownerId: string;
  currentUserId: string;
  voiceSessions: VoiceRoomSession[];
  channelNames: Record<string, string>;
}

const TABS: { id: ServerTab; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "files", label: "Files" },
  { id: "logs", label: "Logs" },
  { id: "people", label: "Active people" },
];

const STATUS_LABEL: Record<PresenceStatus, string> = {
  online: "Online",
  idle: "Idle",
  dnd: "Do not disturb",
  offline: "Invisible",
};

/** Third panel on a server page, like ColliderTalk: chat, files, logs and active people tabs. */
export function ServerRightPanel({
  activeTab,
  onChangeTab,
  serverName,
  channelName,
  chat,
  files,
  members,
  ownerId,
  currentUserId,
  voiceSessions,
  channelNames,
}: ServerRightPanelProps) {
  return (
    <aside className="server-right" aria-label={`${serverName} chat, files, logs and active people`}>
      <div className="server-tabs" role="tablist" aria-label="Server panel">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            id={`server-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls={`server-panel-${tab.id}`}
            className="server-tab"
            onClick={() => onChangeTab(tab.id)}
          >
            {tab.label}
            {tab.id === "files" && files.length > 0 ? ` (${files.length})` : ""}
          </button>
        ))}
      </div>
      <div className="server-tab-panels">
        <div
          id="server-panel-chat"
          className="server-tab-panel"
          role="tabpanel"
          aria-labelledby="server-tab-chat"
          hidden={activeTab !== "chat"}
        >
          {chat}
        </div>
        <div
          id="server-panel-files"
          className="server-tab-panel"
          role="tabpanel"
          aria-labelledby="server-tab-files"
          hidden={activeTab !== "files"}
        >
          <FilesView files={files} channelName={channelName} />
        </div>
        <div
          id="server-panel-logs"
          className="server-tab-panel"
          role="tabpanel"
          aria-labelledby="server-tab-logs"
          hidden={activeTab !== "logs"}
        >
          <LogsView />
        </div>
        <div
          id="server-panel-people"
          className="server-tab-panel"
          role="tabpanel"
          aria-labelledby="server-tab-people"
          hidden={activeTab !== "people"}
        >
          <ActivePeopleView
            members={members}
            ownerId={ownerId}
            currentUserId={currentUserId}
            voiceSessions={voiceSessions}
            channelNames={channelNames}
          />
        </div>
      </div>
    </aside>
  );
}

function FilesView({ files, channelName }: { files: Message[]; channelName: string | null }) {
  return (
    <div className="server-view files-view">
      <p className="server-view-note">
        Files shared in {channelName ? `#${channelName}` : "this channel"}.
      </p>
      {files.length === 0 ? (
        <p className="empty-note">No files shared here yet.</p>
      ) : (
        <ul className="files-list">
          {files.map((message) => {
            const isVoice = message.type === "voice";
            const isStored = message.fileUrl.startsWith("/api/files/");
            const isImage = message.type === "image" || /\.(png|jpe?g|gif|webp)$/i.test(message.fileUrl);
            return (
              <li key={message.id} className="file-row">
                <span className="file-icon" aria-hidden="true">
                  {isVoice ? <Mic size={15} /> : isImage ? <ImageIcon size={15} /> : <Paperclip size={15} />}
                </span>
                <span className="file-copy">
                  <strong>{isVoice ? "Voice message" : isImage ? "Image" : message.content || "File"}</strong>
                  <span>
                    {message.senderName} ·{" "}
                    {new Date(message.createdAt).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </span>
                {isVoice ? (
                  <div className="file-action">
                    <VoiceNote fileUrl={message.fileUrl} senderName={message.senderName} />
                  </div>
                ) : isStored ? (
                  <span className="file-stored">Stored file</span>
                ) : (
                  <a className="file-open" href={message.fileUrl} target="_blank" rel="noreferrer">
                    Open
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LogsView() {
  const entries = useSyncExternalStore(activityLog.subscribe, activityLog.snapshot, activityLog.snapshot);
  const listRef = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [entries]);

  return (
    <div className="server-view logs-view">
      {entries.length === 0 ? (
        <p className="empty-note logs-empty">
          No events yet. Join a call or send a message to see events here.
        </p>
      ) : (
        <ol className="log-lines" aria-label="Event log" ref={listRef}>
          {entries.map((entry) => (
            <li key={entry.id} className={`log-line ${entry.kind}`}>
              <span className="log-time">[{formatLogTime(entry.at)}]</span> {entry.text}
            </li>
          ))}
        </ol>
      )}
      <div className="logs-actions">
        <button
          type="button"
          className="logs-clear"
          onClick={() => activityLog.clear()}
          disabled={entries.length === 0}
        >
          Clear
        </button>
        <button
          type="button"
          className="logs-save"
          onClick={() => activityLog.save()}
          disabled={entries.length === 0}
        >
          Save log
        </button>
      </div>
    </div>
  );
}

function ActivePeopleView({
  members,
  ownerId,
  currentUserId,
  voiceSessions,
  channelNames,
}: {
  members: User[];
  ownerId: string;
  currentUserId: string;
  voiceSessions: VoiceRoomSession[];
  channelNames: Record<string, string>;
}) {
  const active = members
    .filter((member) => member.status !== "offline")
    .sort((a, b) => {
      const aInVoice = voiceSessions.some((session) => session.userId === a.id) ? 0 : 1;
      const bInVoice = voiceSessions.some((session) => session.userId === b.id) ? 0 : 1;
      return aInVoice - bInVoice || a.fullName.localeCompare(b.fullName);
    });

  return (
    <div className="server-view people-view">
      <p className="server-view-note">
        {active.length} active of {members.length} members
      </p>
      {active.length === 0 ? (
        <p className="empty-note">Nobody is active right now.</p>
      ) : (
        <ul className="people-list">
          {active.map((member) => {
            const session = voiceSessions.find((item) => item.userId === member.id);
            const subtitle = member.activity ? `Playing ${member.activity}` : STATUS_LABEL[member.status];
            const inChannel = session ? channelNames[session.channelId] : null;
            return (
              <li key={member.id} className="people-row">
                <span className="avatar people-avatar" aria-hidden="true">
                  {member.fullName.charAt(0).toUpperCase()}
                  <span className={`presence ${member.status}`} />
                </span>
                <span className="people-copy">
                  <strong>
                    {member.fullName}
                    {member.id === currentUserId ? " (you)" : ""}
                  </strong>
                  <span className={member.activity ? "user-activity" : "member-meta"}>{subtitle}</span>
                  {(member.id === ownerId || session) && (
                    <span className="people-chips">
                      {member.id === ownerId && <span className="role-chip">Owner</span>}
                      {session && (
                        <span className="voice-chip">
                          In voice{inChannel ? ` · #${inChannel}` : ""}
                          {session.muted ? " · muted" : ""}
                        </span>
                      )}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
