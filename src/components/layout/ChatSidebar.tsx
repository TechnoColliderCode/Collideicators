import {
  BellOff,
  Compass,
  Headphones,
  Mic,
  MicOff,
  PhoneOff,
  Plus,
  Search,
  UserPlus,
  Users,
} from "lucide-react";
import { useMemo } from "react";
import { useRovingFocus } from "../../hooks/useRovingFocus";
import type {
  Channel,
  Conversation,
  PresenceStatus,
  User,
  VoiceRoomSession,
  VoiceSession,
} from "../../types";
import { getConversationName } from "../../utils/conversation";
import { relativeTime } from "../../utils/date";
import { UserBar } from "./UserBar";

interface ChatSidebarProps {
  mode: "server" | "dm";
  conversations: Conversation[];
  channels: Channel[];
  activeId: string | null;
  currentUser: User;
  searchQuery: string;
  serverName: string;
  showFriends: boolean;
  unread: Record<string, { count: number; mentions: number }>;
  voice: VoiceSession;
  voiceSessions: VoiceRoomSession[];
  users: User[];
  voiceLabel: string | null;
  micLevel: number;
  mutedKeys?: string[];
  showExplore?: boolean;
  onShowExplore?: () => void;
  onSearchChange: (value: string) => void;
  onSelectConversation: (conversationId: string) => void;
  onShowFriends: () => void;
  onNewChat: () => void;
  onInvite: () => void;
  onCreateChannel: () => void;
  onStatusChange: (status: PresenceStatus) => void;
  onActivityChange: (activity: string) => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  onJoinVoice: (channelId: string) => void;
  onLeaveVoice: () => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
}

export function ChatSidebar({
  mode,
  conversations,
  channels,
  activeId,
  currentUser,
  searchQuery,
  serverName,
  showFriends,
  unread,
  voice,
  voiceSessions,
  users,
  voiceLabel,
  micLevel,
  mutedKeys = [],
  showExplore,
  onShowExplore,
  onSearchChange,
  onSelectConversation,
  onShowFriends,
  onNewChat,
  onInvite,
  onCreateChannel,
  onStatusChange,
  onActivityChange,
  onOpenSettings,
  onLogout,
  onJoinVoice,
  onLeaveVoice,
  onToggleMute,
  onToggleDeafen,
}: ChatSidebarProps) {
  return (
    <aside className="chat-sidebar" aria-label={mode === "server" ? "Server channels" : "Direct messages"}>
      <div className="sidebar-header">
        {mode === "server" ? (
          <div className="sidebar-title-row">
            <h2>{serverName || "Server"}</h2>
            <span className="sidebar-title-actions">
              <button
                type="button"
                className="icon-button"
                aria-label="Create voice channel"
                aria-haspopup="dialog"
                onClick={onCreateChannel}
              >
                <Plus aria-hidden="true" size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={`Invite people to ${serverName || "server"}`}
                aria-haspopup="dialog"
                onClick={onInvite}
              >
                <UserPlus aria-hidden="true" size={16} />
              </button>
            </span>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={`wide-action ${showFriends ? "selected" : ""}`}
              aria-pressed={showFriends}
              onClick={onShowFriends}
            >
              <UserPlus aria-hidden="true" size={16} />
              Friends
            </button>
            {onShowExplore && (
              <button
                type="button"
                className={`wide-action ${showExplore ? "selected" : ""}`}
                aria-pressed={Boolean(showExplore)}
                onClick={onShowExplore}
              >
                <Compass aria-hidden="true" size={16} />
                Explore
              </button>
            )}
          </>
        )}
        <label className="search-field">
          <span className="sr-only">Search {mode === "server" ? "channels" : "conversations"}</span>
          <Search aria-hidden="true" size={14} />
          <input
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search"
          />
        </label>
      </div>

      <div className="sidebar-list">
        {mode === "server" ? (
          <ChannelList
            channels={channels}
            activeId={activeId}
            unread={unread}
            voice={voice}
            voiceSessions={voiceSessions}
            users={users}
            onJoinVoice={onJoinVoice}
          />
        ) : (
          <ConversationList
            conversations={conversations}
            activeId={activeId}
            currentUser={currentUser}
            unread={unread}
            mutedKeys={mutedKeys}
            onSelectConversation={onSelectConversation}
            onNewChat={onNewChat}
          />
        )}
      </div>

      {voice.channelId && (
        <div className="voice-panel">
          <div className="voice-panel-head">
            <span className="voice-live-dot" aria-hidden="true" />
            <span>
              <strong>Voice connected</strong>
              <span className="voice-room">{voiceLabel ?? "Voice room"}</span>
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label="Disconnect from voice"
              onClick={onLeaveVoice}
            >
              <PhoneOff aria-hidden="true" size={16} />
            </button>
          </div>
          <div className="voice-panel-actions">
            <button
              type="button"
              className={`icon-button ${voice.muted ? "danger" : ""}`}
              aria-label={voice.muted ? "Unmute microphone" : "Mute microphone"}
              aria-pressed={voice.muted}
              onClick={onToggleMute}
            >
              {voice.muted ? <MicOff aria-hidden="true" size={16} /> : <Mic aria-hidden="true" size={16} />}
            </button>
            <button
              type="button"
              className={`icon-button ${voice.deafened ? "danger" : ""}`}
              aria-label={voice.deafened ? "Undeafen audio" : "Deafen audio"}
              aria-pressed={voice.deafened}
              onClick={onToggleDeafen}
            >
              <Headphones aria-hidden="true" size={16} />
            </button>
            <span className="mic-meter" title="Microphone level">
              <span
                className="mic-meter-fill"
                style={{ width: `${Math.round(Math.min(1, Math.max(0, micLevel)) * 100)}%` }}
              />
              <span className="sr-only">Microphone level</span>
            </span>
            <span className="voice-count">
              <Users aria-hidden="true" size={14} />
              {voice.participantIds.length}
            </span>
          </div>
        </div>
      )}

      <UserBar
        user={currentUser}
        onStatusChange={onStatusChange}
        onActivityChange={onActivityChange}
        onOpenSettings={onOpenSettings}
        onLogout={onLogout}
      />
    </aside>
  );
}

function ChannelList({
  channels,
  activeId,
  unread,
  voice,
  voiceSessions,
  users,
  onJoinVoice,
}: {
  channels: Channel[];
  activeId: string | null;
  unread: Record<string, { count: number; mentions: number }>;
  voice: VoiceSession;
  voiceSessions: VoiceRoomSession[];
  users: User[];
  onJoinVoice: (channelId: string) => void;
}) {
  const ids = useMemo(() => channels.map((channel) => channel.id), [channels]);
  const { getItemProps } = useRovingFocus({
    ids,
    selectedId: activeId,
    orientation: "vertical",
    onActivate: onJoinVoice,
  });

  return (
    <section aria-labelledby="channels-heading" data-focus-target="sidebar">
      <h3 id="channels-heading" className="section-label">
        Channels
      </h3>
      <p id="channels-help" className="sr-only">
        Use Up and Down Arrow to move between channels. Press Enter to join the focused voice channel.
      </p>
      {channels.map((channel) => {
        const summary = unread[channel.id] ?? { count: 0, mentions: 0 };
        const joined = voice.channelId === channel.id;
        const people = voiceSessions
          .filter((session) => session.channelId === channel.id)
          .map((session) => ({ session, user: users.find((user) => user.id === session.userId) }))
          .filter((item): item is { session: VoiceRoomSession; user: User } => Boolean(item.user));
        return (
          <div key={channel.id} className="channel-group">
            <button
              {...getItemProps(channel.id)}
              type="button"
              className={`list-item ${activeId === channel.id ? "selected" : ""} ${joined ? "in-voice" : ""}`}
              aria-current={activeId === channel.id ? "page" : undefined}
              aria-describedby="channels-help"
              onClick={() => onJoinVoice(channel.id)}
            >
              <Headphones aria-hidden="true" size={16} />
              <span>{channel.name}</span>
              {joined ? (
                <span className="meta voice-meta">Connected</span>
              ) : summary.count > 0 ? (
                <span className={`unread-badge ${summary.mentions > 0 ? "mention" : ""}`}>
                  {summary.mentions > 0 ? summary.mentions : summary.count}
                </span>
              ) : (
                <span className="meta">
                  {channel.participantCount}/{channel.maxParticipants}
                </span>
              )}
            </button>
            {people.length > 0 && (
              <ul className="channel-people" aria-label={`People in ${channel.name}`}>
                {people.map(({ session, user }) => (
                  <li key={session.userId}>
                    <span className="avatar channel-people-avatar" aria-hidden="true">
                      {user.fullName.charAt(0).toUpperCase()}
                    </span>
                    <span className="channel-people-name">{user.fullName}</span>
                    {session.muted && (
                      <MicOff aria-hidden="true" size={11} className="muted-icon" />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}

function ConversationList({
  conversations,
  activeId,
  currentUser,
  unread,
  mutedKeys,
  onSelectConversation,
  onNewChat,
}: {
  conversations: Conversation[];
  activeId: string | null;
  currentUser: User;
  unread: Record<string, { count: number; mentions: number }>;
  mutedKeys: string[];
  onSelectConversation: (conversationId: string) => void;
  onNewChat: () => void;
}) {
  const ids = useMemo(() => conversations.map((conversation) => conversation.id), [conversations]);
  const { getItemProps } = useRovingFocus({
    ids,
    selectedId: activeId,
    orientation: "vertical",
    onActivate: onSelectConversation,
  });

  return (
    <section aria-labelledby="conversations-heading" data-focus-target="sidebar">
      <div className="sidebar-title-row">
        <h3 id="conversations-heading" className="section-label">
          Conversations
        </h3>
        <button
          type="button"
          className="icon-button"
          aria-label="Start a new conversation"
          aria-haspopup="dialog"
          onClick={onNewChat}
        >
          <Plus aria-hidden="true" size={16} />
        </button>
      </div>
      <p id="conversations-help" className="sr-only">
        Use Up and Down Arrow to move between conversations. Press Enter to open the focused conversation.
      </p>
      {conversations.length === 0 ? (
        <p className="empty-note">No conversations yet.</p>
      ) : (
        conversations.map((conversation) => {
          const name = getConversationName(conversation, currentUser.id);
          const summary = unread[conversation.id] ?? { count: 0, mentions: 0 };
          const muted = mutedKeys.includes(`conversation:${conversation.id}`);
          return (
            <button
              {...getItemProps(conversation.id)}
              key={conversation.id}
              type="button"
              className={`conversation-item ${activeId === conversation.id ? "selected" : ""} ${muted ? "muted" : ""}`}
              aria-current={activeId === conversation.id ? "page" : undefined}
              aria-describedby="conversations-help"
              onClick={() => onSelectConversation(conversation.id)}
            >
              <span className="avatar" aria-hidden="true">
                {conversation.type === "group" ? (
                  <Users size={18} />
                ) : (
                  name.charAt(0).toUpperCase()
                )}
              </span>
              <span className="conversation-copy">
                <span className="conversation-name">
                  {name}
                  {muted && <BellOff aria-hidden="true" size={12} />}
                </span>
                <span className="conversation-preview">
                  {conversation.lastMessage || "No messages yet"}
                </span>
              </span>
              {summary.count > 0 ? (
                <span className={`unread-badge ${summary.mentions > 0 ? "mention" : ""}`}>
                  {summary.mentions > 0 ? summary.mentions : summary.count}
                </span>
              ) : (
                <span className="time-chip">{relativeTime(conversation.lastMessageTime)}</span>
              )}
            </button>
          );
        })
      )}
    </section>
  );
}
