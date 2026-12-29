import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { AuthScreen } from "./components/auth/AuthScreen";
import { CallPanel } from "./components/calls/CallPanel";
import { SkypeCallPanel } from "./components/calls/SkypeCallPanel";
import { MessageArea } from "./components/chat/MessageArea";
import { FriendsView } from "./components/friends/FriendsView";
import { ChatSidebar } from "./components/layout/ChatSidebar";
import { ServerBar } from "./components/layout/ServerBar";
import { MeetLobby } from "./components/server/MeetLobby";
import { ServerRightPanel } from "./components/server/ServerRightPanel";
import type { ServerTab } from "./components/server/ServerRightPanel";
import { SettingsModal } from "./components/settings/SettingsModal";
import { ExploreView } from "./components/explore/ExploreView";
import { AddPeopleModal } from "./components/modals/AddPeopleModal";
import { CreateChannelModal } from "./components/modals/CreateChannelModal";
import { CreateServerModal } from "./components/modals/CreateServerModal";
import { InviteServerModal } from "./components/modals/InviteServerModal";
import { JoinServerModal } from "./components/modals/JoinServerModal";
import { NewChatModal } from "./components/modals/NewChatModal";
import { RightSidebar } from "./components/utilities/RightSidebar";
import type { NotificationItem } from "./components/utilities/RightSidebar";
import { activityLog } from "./data/activityLog";
import { localStore, replyPayload } from "./data/localStore";
import { playNotificationSound, settingsStore } from "./data/settings";
import type { AuthResult } from "./data/localStore";
import { mediaStore } from "./data/media";
import { callRoomKey, callStore, parseCallRoomKey } from "./data/rtc";
import { useGlobalShortcuts } from "./hooks/useGlobalShortcuts";
import type { ChatTarget, Conversation, Meeting, Message, PresenceStatus, User } from "./types";
import { summarizeUnread, targetKey } from "./utils/chat";
import { getConversationName } from "./utils/conversation";

interface ActiveCall {
  title: string;
  kind: "voice" | "video";
  participants: User[];
  room: string;
}

function App() {
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [showCreateServer, setShowCreateServer] = useState(false);
  const [showJoinServer, setShowJoinServer] = useState(false);
  const [inviteServerId, setInviteServerId] = useState<string | null>(null);
  const [showNewChat, setShowNewChat] = useState(false);
  const [showFriends, setShowFriends] = useState(false);
  const [showExplore, setShowExplore] = useState(false);
  const [showAddPeople, setShowAddPeople] = useState(false);
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [serverTab, setServerTab] = useState<ServerTab>("chat");
  const [showSettings, setShowSettings] = useState(false);
  const [rightTab, setRightTab] = useState<"notifications" | "calendar" | null>(null);
  const [call, setCall] = useState<ActiveCall | null>(null);
  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [dismissedCalls, setDismissedCalls] = useState<Record<string, boolean>>({});
  const mainRef = useRef<HTMLElement | null>(null);

  const snapshot = useSyncExternalStore(
    localStore.subscribe,
    localStore.snapshot,
    localStore.snapshot,
  );
  const media = useSyncExternalStore(
    mediaStore.subscribe,
    mediaStore.getSnapshot,
    mediaStore.getSnapshot,
  );
  const callState = useSyncExternalStore(
    callStore.subscribe,
    callStore.getSnapshot,
    callStore.getSnapshot,
  );
  const settings = useSyncExternalStore(
    settingsStore.subscribe,
    settingsStore.getSnapshot,
    settingsStore.getSnapshot,
  );
  const lastNotifiedRef = useRef<string | null>(null);

  useEffect(() => {
    const incoming = snapshot.messages.filter(
      (message) => message.senderId !== snapshot.currentUserId && !message.unsent,
    );
    const latest = incoming[incoming.length - 1];
    if (!latest) {
      return;
    }
    if (lastNotifiedRef.current === null) {
      lastNotifiedRef.current = latest.id;
      return;
    }
    if (lastNotifiedRef.current === latest.id) {
      return;
    }
    lastNotifiedRef.current = latest.id;
    if (settings.notificationSound) {
      playNotificationSound();
    }
    if (
      settings.desktopNotifications &&
      document.hidden &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      const body = settings.hideNotificationPreview
        ? "New message"
        : latest.type === "text"
          ? latest.content
          : "Sent an attachment";
      try {
        new Notification(`${latest.senderName} in Collideicator`, { body, tag: latest.id });
      } catch {
        // Some browsers block notifications from pages without focus.
      }
    }
  }, [
    snapshot.messages,
    snapshot.currentUserId,
    settings.notificationSound,
    settings.desktopNotifications,
    settings.hideNotificationPreview,
  ]);

  useEffect(() => {
    mediaStore.setMicEnabled(!snapshot.voice.muted && !snapshot.voice.deafened);
  }, [snapshot.voice.muted, snapshot.voice.deafened]);
  const currentUser =
    snapshot.users.find((user) => user.id === snapshot.currentUserId) ?? null;
  const servers = currentUser
    ? snapshot.servers.filter((server) => server.memberIds.includes(currentUser.id))
    : [];
  const conversations = currentUser
    ? getConversationsForUser(snapshot.conversations, currentUser.id)
    : [];
  const activeServer = servers.find((server) => server.id === activeServerId) ?? null;
  const channels = activeServer
    ? snapshot.channels.filter((channel) => channel.serverId === activeServer.id)
    : [];
  const activeChannel = channels.find((channel) => channel.id === activeChannelId) ?? null;
  const activeConversation =
    conversations.find((conversation) => conversation.id === activeConversationId) ?? null;

  const activeTarget: ChatTarget | null = useMemo(() => {
    if (activeChannel) {
      return { kind: "channel", id: activeChannel.id };
    }

    if (activeConversation) {
      return { kind: "conversation", id: activeConversation.id };
    }

    return null;
  }, [activeChannel, activeConversation]);

  const activeTargetKey = activeTarget ? targetKey(activeTarget) : null;

  useEffect(() => {
    if (activeTargetKey) {
      localStore.markRead(activeTargetKey);
    }
  }, [activeTargetKey]);

  const messages = useMemo(() => {
    if (!activeTarget) {
      return [];
    }

    return snapshot.messages
      .filter((message) =>
        activeTarget.kind === "channel"
          ? message.channelId === activeTarget.id
          : message.conversationId === activeTarget.id,
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [activeTarget, snapshot.messages]);

  const chatTitle = activeChannel
    ? `# ${activeChannel.name}`
    : activeConversation && currentUser
      ? getConversationName(activeConversation, currentUser.id)
      : null;

  const chatSubtitle = activeChannel
    ? activeServer?.name
    : activeConversation?.type === "group"
      ? `${activeConversation.participantIds.length} members`
      : activeConversation
        ? "Direct message"
        : "";

  const participants: User[] = useMemo(() => {
    if (activeServer) {
      return snapshot.users.filter((user) => activeServer.memberIds.includes(user.id));
    }
    if (activeConversation) {
      return snapshot.users.filter((user) =>
        activeConversation.participantIds.includes(user.id),
      );
    }
    return [];
  }, [activeServer, activeConversation, snapshot.users]);

  const filteredChannels = channels.filter((channel) =>
    channel.name.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const filteredConversations = conversations.filter((conversation) =>
    getConversationName(conversation, currentUser?.id ?? "")
      .toLowerCase()
      .includes(searchQuery.toLowerCase()),
  );

  const unread: Record<string, { count: number; mentions: number }> = {};
  if (currentUser) {
    conversations.forEach((conversation) => {
      unread[conversation.id] = summarizeUnread(
        snapshot,
        `conversation:${conversation.id}`,
        currentUser.id,
      );
    });
    channels.forEach((channel) => {
      unread[channel.id] = summarizeUnread(snapshot, `channel:${channel.id}`, currentUser.id);
    });
    for (const key of snapshot.mutes) {
      const id = key.slice(key.indexOf(":") + 1);
      if (unread[id]) {
        unread[id] = { count: 0, mentions: 0 };
      }
    }
  }

  const voiceChannel = snapshot.channels.find((channel) => channel.id === snapshot.voice.channelId) ?? null;
  const voiceServer = voiceChannel
    ? snapshot.servers.find((server) => server.id === voiceChannel.serverId) ?? null
    : null;
  const voiceLabel =
    voiceChannel && voiceServer ? `${voiceServer.name} / ${voiceChannel.name}` : null;
  const inVoiceRoom = Boolean(
    activeServer && voiceChannel && voiceChannel.serverId === activeServer.id,
  );
  const voiceUsers = snapshot.voice.participantIds
    .map((id) => snapshot.users.find((user) => user.id === id))
    .filter((user): user is User => Boolean(user));

  const typingUserId = activeTargetKey ? snapshot.typing[activeTargetKey] : undefined;
  const typingUser = typingUserId
    ? snapshot.users.find((user) => user.id === typingUserId) ?? null
    : null;
  const typingUserName =
    typingUser && typingUser.id !== currentUser?.id ? typingUser.fullName.split(" ")[0] : null;

  const notifications: NotificationItem[] = currentUser
    ? [
        ...snapshot.friends
          .filter((friend) => friend.status === "pending" && friend.targetId === currentUser.id)
          .map((friend) => ({
            id: friend.id,
            title: "Friend request",
            detail: `${friend.requesterName} wants to add you as a friend.`,
          })),
        ...snapshot.meetings
          .filter((meeting) => {
            const starts = new Date(meeting.startsAt).getTime();
            return Number.isFinite(starts) && starts > Date.now() - 5 * 60_000 && starts < Date.now() + 30 * 60_000;
          })
          .map((meeting) => ({
            id: `meeting-${meeting.id}`,
            title: "Meeting starts soon",
            detail: `${meeting.title} starts at ${new Date(meeting.startsAt).toLocaleTimeString(undefined, {
              hour: "numeric",
              minute: "2-digit",
            })}.`,
          })),
        ...snapshot.messages
          .filter(
            (message) =>
              message.senderId !== currentUser.id &&
              !message.unsent &&
              (message.mentions ?? []).includes(currentUser.id),
          )
          .slice(-5)
          .reverse()
          .map((message) => ({
            id: message.id,
            title: `${message.senderName} mentioned you`,
            detail: message.content,
          })),
      ]
    : [];

  const focusTarget = (selector: string) => {
    const element = document.querySelector<HTMLElement>(selector);
    element?.focus();
  };

  useGlobalShortcuts({
    onFocusServers: () => focusTarget('[data-focus-target="servers"] [tabindex="0"]'),
    onFocusSidebar: () => focusTarget('[data-focus-target="sidebar"] [tabindex="0"], .wide-action'),
    onFocusMessages: () => focusTarget('[data-focus-target="messages"] [tabindex="0"], [data-focus-target="messages"]'),
    onFocusComposer: () => focusTarget('[data-focus-target="composer"]'),
    onFocusUtilities: () => focusTarget('[data-focus-target="utilities"] button'),
  });

  useEffect(() => {
    mainRef.current?.focus();
  }, [activeChannelId, activeConversationId, call, showFriends, inVoiceRoom]);

  useEffect(() => {
    if (callState.status === "error" && callState.error) {
      setAnnouncement(callState.error);
    }
  }, [callState.status, callState.error]);

  const clearCallContext = () => {
    if (call) {
      callStore.leave();
      mediaStore.releaseAll();
      if (snapshot.voice.channelId) {
        void mediaStore.ensureMic();
      }
    }
    setCall(null);
    setReplyTarget(null);
  };

  const selectServer = (serverId: string) => {
    const serverChannels = localStore.getChannels(serverId);
    setShowFriends(false);
    setShowExplore(false);
    clearCallContext();
    setActiveServerId(serverId);
    setActiveConversationId(null);
    setServerTab("chat");

    const connectedChannel = snapshot.voice.channelId;
    if (connectedChannel && serverChannels.some((channel) => channel.id === connectedChannel)) {
      setActiveChannelId(connectedChannel);
      return;
    }

    const firstChannel = serverChannels[0];
    if (firstChannel) {
      joinVoice(firstChannel.id);
    } else {
      setActiveChannelId(null);
    }
  };

  const goHome = () => {
    setActiveServerId(null);
    setActiveChannelId(null);
    setActiveConversationId(conversations[0]?.id ?? null);
    setShowFriends(false);
    setShowExplore(false);
    clearCallContext();
  };

  const selectConversation = (conversationId: string) => {
    setActiveConversationId(conversationId);
    setActiveServerId(null);
    setActiveChannelId(null);
    setShowFriends(false);
    setShowExplore(false);
    clearCallContext();
  };

  const openExplore = () => {
    setShowExplore(true);
    setShowFriends(false);
    setActiveServerId(null);
    setActiveChannelId(null);
    setActiveConversationId(null);
    setReplyTarget(null);
    clearCallContext();
  };

  const joinVoice = (channelId: string) => {
    if (!currentUser) {
      return;
    }

    if (snapshot.voice.channelId === channelId) {
      return;
    }

    const channel = snapshot.channels.find((item) => item.id === channelId);
    localStore.joinVoice(channelId, currentUser.id);
    void mediaStore.ensureMic();
    void callStore.join(callRoomKey("channel", channelId), { video: false });
    setAnnouncement(`Joined voice room ${channel?.name ?? ""}.`);
    clearCallContext();
    setShowFriends(false);
    setShowExplore(false);

    if (channel) {
      setActiveServerId(channel.serverId);
      setActiveChannelId(channel.id);
      setActiveConversationId(null);
      activityLog.add(`You joined the voice channel ${channel.name}.`, "voice");
    }
  };

  const leaveVoiceRoom = () => {
    const leftChannel = snapshot.channels.find((channel) => channel.id === snapshot.voice.channelId);
    callStore.leave();
    localStore.leaveVoice();
    mediaStore.releaseAll();
    if (leftChannel) {
      activityLog.add(`You left the voice channel ${leftChannel.name}.`, "voice");
    }
    setAnnouncement("Left the voice room.");
  };

  const sendMessage = async (content: string, fileUrl = "", reply: Message | null = null) => {
    if (!currentUser || !activeTarget) {
      return;
    }

    try {
      const message = await localStore.sendMessage(
        activeTarget,
        currentUser,
        content,
        fileUrl ? "image" : "text",
        fileUrl,
        reply ? replyPayload(reply) : null,
      );
      setReplyTarget(null);
      setAnnouncement(`Sent message: ${message.content}`);
      if (fileUrl) {
        activityLog.add(`You shared a file in ${chatTitle ?? "the chat"}.`, "file");
      }
    } catch (error) {
      setAnnouncement(error instanceof Error ? error.message : "Could not send the message.");
    }
  };

  const sendVoiceMessage = async (fileUrl: string, reply: Message | null = null) => {
    if (!currentUser || !activeTarget) {
      return;
    }
    try {
      await localStore.sendMessage(
        activeTarget,
        currentUser,
        "Voice message",
        "voice",
        fileUrl,
        reply ? replyPayload(reply) : null,
      );
      setReplyTarget(null);
      setAnnouncement("Sent a voice message.");
      activityLog.add(`You sent a voice message in ${chatTitle ?? "the chat"}.`, "message");
    } catch (error) {
      setAnnouncement(error instanceof Error ? error.message : "Could not send the voice message.");
    }
  };

  const createChannel = async (name: string, maxParticipants: number) => {
    if (!activeServer) {
      return;
    }
    const channel = await localStore.createChannel(activeServer.id, name, maxParticipants);
    setAnnouncement(`Created channel ${channel.name}.`);
    activityLog.add(`You created the voice channel ${channel.name}.`, "info");
    setActiveChannelId(channel.id);
  };

  const startDirectConversation = async (otherUserId: string) => {
    if (!currentUser) {
      return;
    }

    try {
      const conversation = await localStore.getOrCreateDirectConversation(currentUser, otherUserId);
      selectConversation(conversation.id);
    } catch (error) {
      setAnnouncement(error instanceof Error ? error.message : "Could not start the chat.");
    }
  };

  const createConversation = async (selectedUsers: User[], groupName: string) => {
    if (!currentUser) {
      return;
    }

    try {
      const conversation = await localStore.createConversation(currentUser, selectedUsers, groupName);
      setShowNewChat(false);
      selectConversation(conversation.id);
    } catch (error) {
      setAnnouncement(error instanceof Error ? error.message : "Could not create the conversation.");
    }
  };

  const createServer = async (name: string) => {
    if (!currentUser) {
      return;
    }

    try {
      const { server, channels: newChannels } = await localStore.createServer(currentUser, name);
      setShowCreateServer(false);
      setActiveServerId(server.id);
      setActiveChannelId(newChannels[0]?.id ?? null);
      setActiveConversationId(null);
      setServerTab("chat");
      clearCallContext();
      setAnnouncement(`Created server ${server.name}.`);
      activityLog.add(`You created the server ${server.name}.`, "info");
    } catch (error) {
      setAnnouncement(error instanceof Error ? error.message : "Could not create the server.");
    }
  };

  const joinServerByInvite = async (input: string) => {
    if (!currentUser) {
      return { ok: false, error: "No account is signed in." };
    }

    const result = await localStore.joinServerByInvite(currentUser, input);
    if (result.ok && result.serverId) {
      setShowJoinServer(false);
      setAnnouncement("Joined server from invite.");
      selectServer(result.serverId);
    }
    return result;
  };

  const inviteServer = servers.find((server) => server.id === inviteServerId) ?? null;

  const startChatCall = (kind: "voice" | "video") => {
    if (!chatTitle) {
      return;
    }

    if (activeServer) {
      const connectedHere = channels.some(
        (channel) => channel.id === snapshot.voice.channelId,
      );
      if (!connectedHere && channels[0]) {
        joinVoice(channels[0].id);
      }
      return;
    }

    if (!activeConversation) {
      return;
    }

    setReplyTarget(null);
    setShowFriends(false);
    const room = callRoomKey("conversation", activeConversation.id);
    setCall({
      title: getConversationName(activeConversation, currentUser?.id ?? ""),
      kind,
      participants,
      room,
    });
    void mediaStore.ensureMic();
    if (kind === "video") {
      void mediaStore.ensureCamera();
    }
    void callStore.join(room, { video: kind === "video" });
    setAnnouncement(`Started ${kind} call with ${chatTitle}.`);
  };

  const joinMeeting = (meeting: Meeting) => {
    const callParticipants = snapshot.users.filter((user) =>
      meeting.participantIds.includes(user.id),
    );
    const room = callRoomKey("meeting", meeting.id);
    setShowFriends(false);
    setShowExplore(false);
    setActiveServerId(null);
    setActiveChannelId(null);
    setReplyTarget(null);
    setCall({ title: meeting.title, kind: "video", participants: callParticipants, room });
    void mediaStore.ensureMic();
    void mediaStore.ensureCamera();
    void callStore.join(room, { video: true });
    setAnnouncement(`Joined meeting: ${meeting.title}.`);
  };

  const joinIncomingCall = (roomKey: string) => {
    const parsed = parseCallRoomKey(roomKey);
    if (!parsed || !currentUser) {
      return;
    }
    if (parsed.kind === "conversation") {
      const conversation = snapshot.conversations.find((item) => item.id === parsed.id);
      if (!conversation) {
        return;
      }
      const title = getConversationName(conversation, currentUser.id);
      setShowFriends(false);
      setShowExplore(false);
      setActiveServerId(null);
      setActiveChannelId(null);
      setActiveConversationId(conversation.id);
      setReplyTarget(null);
      setCall({
        title,
        kind: "video",
        participants: snapshot.users.filter((user) =>
          conversation.participantIds.includes(user.id),
        ),
        room: roomKey,
      });
      void mediaStore.ensureMic();
      void mediaStore.ensureCamera();
      void callStore.join(roomKey, { video: true });
      setAnnouncement(`Joined call in ${title}.`);
      return;
    }
    if (parsed.kind === "meeting") {
      const meeting = snapshot.meetings.find((item) => item.id === parsed.id);
      if (meeting) {
        joinMeeting(meeting);
      }
    }
  };

  const createMeeting = (title: string, startsAt: string) => {
    if (!currentUser) {
      return;
    }
    const participantIds = snapshot.friends
      .filter((friend) => friend.status === "accepted")
      .map((friend) =>
        friend.requesterId === currentUser.id ? friend.targetId : friend.requesterId,
      );
    void localStore.createMeeting(currentUser, title, startsAt, participantIds);
    setAnnouncement(`Meeting scheduled: ${title}.`);
    activityLog.add(`You scheduled the meeting ${title}.`, "info");
  };

  const setPresence = (status: PresenceStatus) => {
    if (!currentUser) {
      return;
    }
    localStore.updateUserStatus(currentUser.id, status);
    setAnnouncement(`Status set to ${status}.`);
  };

  const setActivity = (activity: string) => {
    if (!currentUser) {
      return;
    }
    localStore.updateUserActivity(activity);
    setAnnouncement(activity ? `Activity set to Playing ${activity}.` : "Activity cleared.");
  };

  const toggleVoiceMute = () => {
    localStore.setVoiceSetting({ muted: !snapshot.voice.muted });
  };

  const toggleVoiceDeafen = () => {
    localStore.setVoiceSetting({ deafened: !snapshot.voice.deafened });
  };

  const toggleMediaMute = () => {
    void mediaStore.toggleMic();
  };

  const toggleCamera = () => {
    void mediaStore.toggleCamera();
  };

  const toggleScreen = () => {
    mediaStore.toggleScreen();
  };

  const resetLocalData = () => {
    callStore.leave();
    settingsStore.reset();
    localStore.resetLocalData();
    mediaStore.releaseAll();
    setShowSettings(false);
    const state = localStore.snapshot();
    setActiveServerId(null);
    setActiveChannelId(null);
    setActiveConversationId(null);
    setShowFriends(false);
    setCall(null);
    setReplyTarget(null);
    setAnnouncement(state.currentUserId ? "Local data reset." : "Local data cleared.");
  };

  const applyAuthResult = (result: AuthResult): AuthResult => {
    if (!result.ok || !result.userId) {
      return result;
    }

    const state = localStore.snapshot();
    setActiveServerId(null);
    setActiveChannelId(null);
    setActiveConversationId(
      getConversationsForUser(state.conversations, result.userId)[0]?.id ?? null,
    );
    setShowFriends(false);
    setShowSettings(false);
    setCall(null);
    setReplyTarget(null);
    setSearchQuery("");
    setServerTab("chat");
    setAnnouncement("Logged in.");
    return result;
  };

  const handleLogin = async (identifier: string, password: string) =>
    applyAuthResult(await localStore.login(identifier, password));

  const handleRegister = async (username: string, email: string, password: string) =>
    applyAuthResult(await localStore.register(username, email, password));

  const handleLogout = () => {
    callStore.leave();
    localStore.logout();
    mediaStore.releaseAll();
    setActiveServerId(null);
    setActiveChannelId(null);
    setActiveConversationId(null);
    setShowFriends(false);
    setShowSettings(false);
    clearCallContext();
    setSearchQuery("");
    setAnnouncement("Logged out.");
  };

  if (!snapshot.hydrated) {
    return (
      <main className="empty-page">
        <h1>Collideicator</h1>
        <p>Connecting to the server...</p>
      </main>
    );
  }

  if (snapshot.currentUserId === null) {
    return (
      <AuthScreen
        onLogin={handleLogin}
        onRegister={handleRegister}
        onResetData={resetLocalData}
      />
    );
  }

  if (!currentUser) {
    return (
      <main className="empty-page">
        <h1>Collideicator</h1>
        <p>Unable to load your saved account.</p>
        <button type="button" onClick={resetLocalData}>
          Reset local data
        </button>
      </main>
    );
  }

  const serverView = Boolean(activeServer) && !showFriends && !showExplore && !call;
  const channelVoiceUsers = activeChannel
    ? snapshot.voiceSessions
        .filter((session) => session.channelId === activeChannel.id)
        .map((session) => snapshot.users.find((user) => user.id === session.userId))
        .filter((user): user is User => Boolean(user))
    : [];
  const channelFiles = messages.filter((message) => Boolean(message.fileUrl) && !message.unsent);
  const channelNames: Record<string, string> = {};
  for (const channel of channels) {
    channelNames[channel.id] = channel.name;
  }
  const mutedActiveTarget = activeTargetKey ? snapshot.mutes.includes(activeTargetKey) : false;
  const parsedCallRoom = call ? parseCallRoomKey(call.room) : null;
  const callParticipants: User[] = call
    ? parsedCallRoom?.kind === "conversation"
      ? (() => {
          const conversation = snapshot.conversations.find((item) => item.id === parsedCallRoom.id);
          return conversation
            ? snapshot.users.filter((user) => conversation.participantIds.includes(user.id))
            : call.participants;
        })()
      : parsedCallRoom?.kind === "meeting"
        ? (() => {
            const meeting = snapshot.meetings.find((item) => item.id === parsedCallRoom.id);
            return meeting
              ? snapshot.users.filter(
                  (user) =>
                    meeting.participantIds.includes(user.id) || user.id === meeting.hostId,
                )
              : call.participants;
          })()
        : call.participants
    : [];

  const incomingCalls = currentUser
    ? Object.entries(snapshot.activeCalls ?? {})
        .filter(
          ([key, userIds]) =>
            key !== callState.room &&
            !dismissedCalls[key] &&
            !key.startsWith("channel:") &&
            userIds.some((id) => id !== currentUser.id),
        )
        .map(([key, userIds]) => {
          const parsed = parseCallRoomKey(key);
          if (!parsed) {
            return null;
          }
          const names = userIds
            .filter((id) => id !== currentUser.id)
            .map((id) => snapshot.users.find((user) => user.id === id)?.fullName ?? "Someone")
            .join(", ");
          if (parsed.kind === "conversation") {
            const conversation = snapshot.conversations.find((item) => item.id === parsed.id);
            if (!conversation) {
              return null;
            }
            return {
              key,
              label: `${names} started a call in ${getConversationName(conversation, currentUser.id)}`,
            };
          }
          if (parsed.kind === "meeting") {
            const meeting = snapshot.meetings.find((item) => item.id === parsed.id);
            if (!meeting) {
              return null;
            }
            return { key, label: `${names} joined the meeting ${meeting.title}` };
          }
          return null;
        })
        .filter((item): item is { key: string; label: string } => Boolean(item))
    : [];

  return (
    <div
      className="app-shell"
      data-theme={settings.theme}
      data-density={settings.density}
      data-reduced-motion={settings.reducedMotion ? "true" : "false"}
      data-hide-badges={settings.showUnreadBadges ? "false" : "true"}
      style={{ "--chat-scale": settings.chatScale } as CSSProperties}
    >
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      {incomingCalls.length > 0 && (
        <div className="incoming-calls" role="region" aria-label="Incoming calls">
          {incomingCalls.map((item) => (
            <div key={item.key} className="incoming-call" role="status">
              <span className="incoming-call-text">{item.label}</span>
              <button
                type="button"
                className="incoming-call-join"
                onClick={() => joinIncomingCall(item.key)}
              >
                Join
              </button>
              <button
                type="button"
                className="incoming-call-dismiss"
                aria-label={`Dismiss call: ${item.label}`}
                onClick={() => setDismissedCalls((current) => ({ ...current, [item.key]: true }))}
              >
                Dismiss
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
      <div id="keyboard-shortcuts" className="sr-only">
        Keyboard shortcuts: Control Alt 1 moves to servers. Control Alt 2 moves to chats or channels.
        Control Alt 3 moves to messages. Control Alt 4 moves to utilities. Control Alt M moves to the message composer.
      </div>

      <ServerBar
        servers={servers}
        activeServerId={showExplore ? "__explore" : activeServerId}
        showExplore={showExplore}
        onGoHome={goHome}
        onSelectServer={selectServer}
        onCreateServer={() => setShowCreateServer(true)}
        onJoinServer={() => setShowJoinServer(true)}
        onShowExplore={openExplore}
      />

      <div className="workspace">
        <ChatSidebar
          mode={activeServerId ? "server" : "dm"}
          conversations={filteredConversations}
          channels={filteredChannels}
          activeId={activeChannelId ?? activeConversationId}
          currentUser={currentUser}
          searchQuery={searchQuery}
          serverName={activeServer?.name ?? ""}
          showFriends={showFriends}
          unread={unread}
          voice={snapshot.voice}
          voiceSessions={snapshot.voiceSessions}
          users={snapshot.users}
          voiceLabel={voiceLabel}
          mutedKeys={snapshot.mutes}
          showExplore={showExplore}
          onShowExplore={openExplore}
          onSearchChange={setSearchQuery}
          onSelectConversation={selectConversation}
          onShowFriends={() => {
            setShowFriends(true);
            setShowExplore(false);
            setActiveConversationId(null);
            setActiveChannelId(null);
            clearCallContext();
          }}
          onNewChat={() => setShowNewChat(true)}
          onInvite={() => {
            if (activeServer) {
              setInviteServerId(activeServer.id);
            }
          }}
          onCreateChannel={() => setShowCreateChannel(true)}
          micLevel={media.level}
          onStatusChange={setPresence}
          onActivityChange={setActivity}
          onOpenSettings={() => setShowSettings(true)}
          onLogout={handleLogout}
          onJoinVoice={joinVoice}
          onLeaveVoice={leaveVoiceRoom}
          onToggleMute={toggleVoiceMute}
          onToggleDeafen={toggleVoiceDeafen}
        />

        <main
          ref={mainRef}
          id="main-content"
          className="main-panel"
          tabIndex={-1}
          aria-describedby="keyboard-shortcuts"
        >
          {serverView && activeServer ? (
            inVoiceRoom && voiceChannel ? (
              <CallPanel
                title={`${activeServer.name} · ${voiceChannel.name}`}
                participants={voiceUsers}
                currentUserId={currentUser.id}
                muted={!media.micEnabled}
                cameraOn={media.cameraEnabled}
                sharing={media.screen === "live"}
                speaking={media.speaking}
                mediaError={media.error ?? callState.error}
                cameraStream={mediaStore.getCameraStream()}
                screenStream={mediaStore.getScreenStream()}
                remotePeers={callState.peers}
                voiceSessions={snapshot.voiceSessions}
                onToggleMute={toggleVoiceMute}
                onToggleCamera={toggleCamera}
                onToggleScreen={toggleScreen}
                onEnd={leaveVoiceRoom}
              />
            ) : (
              <MeetLobby
                serverName={activeServer.name}
                channelName={activeChannel?.name ?? null}
                maxParticipants={activeChannel?.maxParticipants ?? 0}
                people={channelVoiceUsers}
                onJoin={() => {
                  if (activeChannel) {
                    joinVoice(activeChannel.id);
                  }
                }}
              />
            )
          ) : call ? (
          <SkypeCallPanel
              title={call.title}
              kind={call.kind}
              participants={callParticipants}
              currentUserId={currentUser.id}
              muted={!media.micEnabled}
              cameraOn={media.cameraEnabled}
              sharing={media.screen === "live"}
              mediaError={media.error ?? callState.error}
              cameraStream={mediaStore.getCameraStream()}
              remotePeers={callState.peers}
              onToggleMute={toggleMediaMute}
              onToggleCamera={toggleCamera}
              onToggleScreen={toggleScreen}
              onEnd={() => {
                callStore.leave();
                setCall(null);
                mediaStore.releaseAll();
                if (snapshot.voice.channelId) {
                  void mediaStore.ensureMic();
                }
                setAnnouncement("Call ended.");
              }}
              onAddPeople={
                parsedCallRoom?.kind === "conversation" || parsedCallRoom?.kind === "meeting"
                  ? () => setShowAddPeople(true)
                  : undefined
              }
            />
          ) : showExplore ? (
            <ExploreView
              currentUser={currentUser}
              posts={snapshot.posts}
              communities={snapshot.communities}
              mutes={snapshot.mutes}
              onToggleMute={(key) => localStore.toggleMute(key)}
              onCreateCommunity={async (name, description) => {
                try {
                  await localStore.createCommunity(name, description);
                  setAnnouncement(`Created community ${name}.`);
                } catch (error) {
                  setAnnouncement(error instanceof Error ? error.message : "Could not create the community.");
                }
              }}
              onJoinCommunity={(communityId) => localStore.joinCommunity(communityId)}
              onLeaveCommunity={(communityId) => localStore.leaveCommunity(communityId)}
              onDeleteCommunity={(communityId) => localStore.deleteCommunity(communityId)}
              onCreatePost={(input) => localStore.createPost(input)}
              onDeletePost={(postId) => localStore.deletePost(postId)}
              onToggleLike={(postId) => localStore.togglePostLike(postId)}
              onAddComment={(postId, text) => localStore.addPostComment(postId, text)}
              onDeleteComment={(postId, commentId) => localStore.deletePostComment(postId, commentId)}
            />
          ) : showFriends ? (
            <FriendsView
              users={snapshot.users}
              friends={snapshot.friends}
              circles={snapshot.circles}
              currentUser={currentUser}
              onStartConversation={startDirectConversation}
              onCreateFriendRequest={(targetUser) => localStore.createFriendRequest(currentUser, targetUser)}
              onAcceptFriend={(friendId) => localStore.updateFriendStatus(friendId, "accepted")}
              onDeleteFriend={(friendId) => localStore.deleteFriend(friendId)}
              onCreateCircle={(name, memberIds) => {
                void localStore.createCircle(name, memberIds).catch((error: unknown) => {
                  setAnnouncement(error instanceof Error ? error.message : "Could not create the circle.");
                });
              }}
              onUpdateCircle={(circleId, memberIds) => localStore.updateCircle(circleId, { memberIds })}
              onDeleteCircle={(circleId) => localStore.deleteCircle(circleId)}
            />
          ) : (
            <MessageArea
              messages={messages}
              currentUserId={currentUser.id}
              chatTitle={chatTitle}
              chatSubtitle={chatSubtitle}
              participants={participants}
              replyTo={replyTarget}
              typingUserName={typingUserName}
              showStatus={activeConversation?.type === "direct"}
              onSendMessage={sendMessage}
              onCancelReply={() => setReplyTarget(null)}
              onReply={setReplyTarget}
              onReact={(messageId, emoji) =>
                localStore.toggleReaction(messageId, currentUser.id, emoji)
              }
              onTogglePin={(messageId) => localStore.togglePin(messageId)}
              onEdit={(messageId, content) =>
                localStore.editMessage(messageId, currentUser, content)
              }
              onDelete={(messageId) => localStore.unsendMessage(messageId, currentUser)}
              onStartVoiceCall={() => startChatCall("voice")}
              onStartVideoCall={() => startChatCall("video")}
              muted={mutedActiveTarget}
              onToggleMute={() => {
                if (activeTargetKey) {
                  localStore.toggleMute(activeTargetKey);
                }
              }}
              onUploadVoice={(blob, mime) => localStore.uploadVoice(blob, mime)}
              onSendVoice={(fileUrl, reply) => void sendVoiceMessage(fileUrl, reply)}
            />
          )}
        </main>

        {serverView && activeServer ? (
          <ServerRightPanel
            activeTab={serverTab}
            onChangeTab={setServerTab}
            serverName={activeServer.name}
            channelName={activeChannel?.name ?? null}
            chat={
              <MessageArea
                messages={messages}
                currentUserId={currentUser.id}
                chatTitle={chatTitle}
                chatSubtitle={chatSubtitle}
                participants={participants}
                replyTo={replyTarget}
                typingUserName={typingUserName}
                showStatus={false}
                onSendMessage={sendMessage}
                onCancelReply={() => setReplyTarget(null)}
                onReply={setReplyTarget}
                onReact={(messageId, emoji) =>
                  localStore.toggleReaction(messageId, currentUser.id, emoji)
                }
                onTogglePin={(messageId) => localStore.togglePin(messageId)}
                onEdit={(messageId, content) =>
                  localStore.editMessage(messageId, currentUser, content)
                }
                onDelete={(messageId) => localStore.unsendMessage(messageId, currentUser)}
                onStartVoiceCall={() => startChatCall("voice")}
                onStartVideoCall={() => startChatCall("video")}
                muted={mutedActiveTarget}
                onToggleMute={() => {
                  if (activeTargetKey) {
                    localStore.toggleMute(activeTargetKey);
                  }
                }}
                onUploadVoice={(blob, mime) => localStore.uploadVoice(blob, mime)}
                onSendVoice={(fileUrl, reply) => void sendVoiceMessage(fileUrl, reply)}
              />
            }
            files={channelFiles}
            members={participants}
            ownerId={activeServer.ownerId}
            currentUserId={currentUser.id}
            voiceSessions={snapshot.voiceSessions}
            channelNames={channelNames}
          />
        ) : (
          <RightSidebar
            activeTab={rightTab}
            notifications={notifications}
            meetings={snapshot.meetings}
            currentUserId={currentUser.id}
            onChangeTab={setRightTab}
            onCreateMeeting={createMeeting}
            onJoinMeeting={(meeting) => joinMeeting(meeting)}
            onDeleteMeeting={(meetingId) => localStore.deleteMeeting(meetingId)}
            onRsvpMeeting={(meetingId, response) => localStore.setMeetingRsvp(meetingId, response)}
          />
        )}
      </div>

      <footer className="app-footer">
        <span>Collideicator</span>
        <button type="button" onClick={resetLocalData}>
          Sign out
        </button>
      </footer>

      <CreateServerModal
        open={showCreateServer}
        onClose={() => setShowCreateServer(false)}
        onCreate={createServer}
      />
      <CreateChannelModal
        open={showCreateChannel && Boolean(activeServer)}
        serverName={activeServer?.name ?? ""}
        onClose={() => setShowCreateChannel(false)}
        onCreate={createChannel}
      />
      <JoinServerModal
        open={showJoinServer}
        onClose={() => setShowJoinServer(false)}
        onJoin={joinServerByInvite}
      />
      <InviteServerModal
        open={inviteServerId !== null}
        server={inviteServer}
        onClose={() => setInviteServerId(null)}
        onReset={() => {
          if (inviteServerId) {
            localStore.resetInviteCode(inviteServerId);
            setAnnouncement("Invite link reset.");
          }
        }}
      />
      <NewChatModal
        open={showNewChat}
        users={snapshot.users}
        circles={snapshot.circles}
        currentUser={currentUser}
        onClose={() => setShowNewChat(false)}
        onCreate={createConversation}
      />
      <AddPeopleModal
        open={showAddPeople && Boolean(call)}
        users={snapshot.users}
        excludeIds={callParticipants.map((user) => user.id)}
        onClose={() => setShowAddPeople(false)}
        onSubmit={async (userIds) => {
          if (!call) {
            return { ok: false, error: "No call is active." };
          }
          const result = await localStore.inviteToCall(call.room, userIds);
          if (result.ok) {
            setAnnouncement("Added people to the call.");
          }
          return result;
        }}
      />
      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        currentUser={currentUser}
        onStatusChange={setPresence}
        onActivityChange={setActivity}
        onLogout={handleLogout}
        onResetData={resetLocalData}
      />
    </div>
  );
}

const getConversationsForUser = (conversations: Conversation[], userId: string) =>
  conversations
    .filter((conversation) => conversation.participantIds.includes(userId))
    .sort((a, b) => (b.lastMessageTime ?? "").localeCompare(a.lastMessageTime ?? ""));

export default App;
