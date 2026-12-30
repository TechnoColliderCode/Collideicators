import { MAX_MESSAGE_LENGTH } from "./shared";
import type {
  AppState,
  Channel,
  ChatTarget,
  Conversation,
  Friend,
  MeetingRsvp,
  Message,
  MessageKind,
  PresenceStatus,
  ReplyRef,
  Server,
  User,
  VoiceSession,
} from "../types";
import { activityLog } from "./activityLog";

export interface NewPostInput {
  content: string;
  collection?: string;
  communityId?: string | null;
  imageUrl?: string;
  linkUrl?: string;
  reshareOfId?: string | null;
}

export interface AuthResult {
  ok: boolean;
  error?: string;
  userId?: string;
}

export interface InviteResult {
  ok: boolean;
  error?: string;
  serverId?: string;
}

export interface CallEvent {
  type: string;
  [key: string]: unknown;
}

export const MAX_GROUP_PARTICIPANTS = 30;
const TOKEN_KEY = "collideicator_session_v1";
const LEGACY_LOCAL_KEYS = ["gsc_state_v1", "gsc_auth_throttle"];

interface StoreState extends AppState {
  hydrated: boolean;
  activeCalls: Record<string, string[]>;
}

interface WireMessageEvent {
  type: "message";
  message: Message;
  conversation?: Conversation;
}

interface WireVoiceSession {
  userId: string;
  channelId: string;
  muted: boolean;
  deafened: boolean;
}

type WireEvent =
  | WireMessageEvent
  | { type: "channel"; channel: Channel }
  | { type: "presence"; userId: string; status: PresenceStatus; activity?: string }
  | { type: "voice"; sessions: WireVoiceSession[] }
  | { type: "call:presence"; room: string; userIds: string[] }
  | { type: "refresh" }
  | { type: "ready" }
  | { type: "unknown" };

class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const emptyVoice = (): VoiceSession => ({
  channelId: null,
  participantIds: [],
  muted: false,
  deafened: false,
});

const emptyState = (hydrated: boolean): StoreState => ({
  hydrated,
  currentUserId: null,
  users: [],
  servers: [],
  channels: [],
  conversations: [],
  messages: [],
  friends: [],
  lastRead: {},
  voice: emptyVoice(),
  voiceSessions: [],
  meetings: [],
  circles: [],
  communities: [],
  posts: [],
  mutes: [],
  typing: {},
  activeCalls: {},
});

let state: StoreState = emptyState(false);
let listeners: Array<() => void> = [];

const notify = () => {
  listeners.forEach((listener) => listener());
};

const setState = (next: StoreState) => {
  state = next;
  notify();
};

const getToken = (): string | null => {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};

const setToken = (token: string | null) => {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Storage can be blocked in private modes; the session then lasts until reload.
  }
};

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const api = async <T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> => {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Cannot reach the server. Check your connection.");
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (response.status === 401) {
    handleUnauthorized();
  }

  if (!response.ok) {
    const message =
      typeof payload === "object" &&
      payload !== null &&
      typeof (payload as { error?: unknown }).error === "string"
        ? (payload as { error: string }).error
        : "Something went wrong.";
    throw new ApiError(response.status, message);
  }

  return payload as T;
};

// ---------------------------------------------------------------- realtime

let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;
let reconnectAttempts = 0;
let socketReady = false;
const readyWaiters: Array<(value: boolean) => void> = [];
const callListeners = new Set<(event: CallEvent) => void>();

const markSocketReady = (value: boolean) => {
  socketReady = value;
  if (value) {
    readyWaiters.splice(0).forEach((resolve) => resolve(true));
  }
};

export const callSignaling = {
  subscribe(listener: (event: CallEvent) => void) {
    callListeners.add(listener);
    return () => {
      callListeners.delete(listener);
    };
  },

  waitUntilReady(timeoutMs: number): Promise<boolean> {
    if (socket && socket.readyState === WebSocket.OPEN && socketReady) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(false);
      }, timeoutMs);
      readyWaiters.push((value) => {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timer);
        resolve(value);
      });
    });
  },

  send(op: Record<string, unknown>): boolean {
    if (!socket || socket.readyState !== WebSocket.OPEN || !socketReady) {
      return false;
    }
    socket.send(JSON.stringify(op));
    return true;
  },
};

export const apiGet = <T>(path: string): Promise<T> => api<T>(path);

const clearReconnect = () => {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
};

const closeSocket = () => {
  clearReconnect();
  markSocketReady(false);
  const current = socket;
  socket = null;
  if (current) {
    current.onclose = null;
    current.close();
  }
};

const socketUrl = () => `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws`;

const connectSocket = () => {
  const token = getToken();
  if (!token || socket || typeof WebSocket === "undefined") {
    return;
  }
  const current = new WebSocket(socketUrl());
  socket = current;

  current.onopen = () => {
    reconnectAttempts = 0;
    current.send(JSON.stringify({ op: "identify", token }));
  };

  current.onmessage = (event) => {
    try {
      const parsed = JSON.parse(String(event.data)) as { type?: unknown };
      const type = typeof parsed?.type === "string" ? parsed.type : "";
      if (type.startsWith("call:") && type !== "call:presence") {
        callListeners.forEach((listener) => listener(parsed as CallEvent));
        return;
      }
      handleEvent(parsed as WireEvent);
    } catch {
      // Ignore malformed events.
    }
  };

  current.onclose = () => {
    if (socket === current) {
      socket = null;
      markSocketReady(false);
    }
    if (!getToken()) {
      return;
    }
    clearReconnect();
    const delay = Math.min(1000 * 2 ** reconnectAttempts, 15_000);
    reconnectAttempts += 1;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connectSocket();
    }, delay);
  };

  current.onerror = () => {
    current.close();
  };
};

const upsertMessageIn = (current: StoreState, message: Message): StoreState => {
  const exists = current.messages.some((item) => item.id === message.id);
  const messages = exists
    ? current.messages.map((item) => (item.id === message.id ? message : item))
    : [...current.messages, message].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { ...current, messages };
};

const upsertConversationIn = (current: StoreState, conversation: Conversation): StoreState => {
  const exists = current.conversations.some((item) => item.id === conversation.id);
  const conversations = exists
    ? current.conversations.map((item) => (item.id === conversation.id ? conversation : item))
    : [conversation, ...current.conversations];
  return { ...current, conversations };
};

let refreshTimer: number | null = null;
const scheduleRefresh = () => {
  if (refreshTimer !== null) {
    return;
  }
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    void refreshState();
  }, 60);
};

const applyVoiceSessions = (sessions: WireVoiceSession[]): VoiceSession => {
  const mine = sessions.find((session) => session.userId === state.currentUserId);
  if (!mine) {
    return emptyVoice();
  }
  return {
    channelId: mine.channelId,
    muted: mine.muted,
    deafened: mine.deafened,
    participantIds: sessions
      .filter((session) => session.channelId === mine.channelId)
      .map((session) => session.userId),
  };
};

const handleEvent = (event: WireEvent) => {
  if (!event || typeof event !== "object") {
    return;
  }
  switch (event.type) {
    case "message": {
      let next = upsertMessageIn(state, event.message);
      if (event.conversation) {
        next = upsertConversationIn(next, event.conversation);
      }
      setState(next);
      if (event.message.senderId !== state.currentUserId) {
        const channel = event.message.channelId
          ? state.channels.find((item) => item.id === event.message.channelId)
          : null;
        const where = channel ? `#${channel.name}` : event.message.conversationId ? "a direct message" : "the chat";
        const isFile = event.message.type !== "text";
        activityLog.add(
          `${event.message.senderName} sent ${isFile ? "a file" : "a message"} in ${where}.`,
          isFile ? "file" : "message",
        );
      }
      return;
    }
    case "channel": {
      setState({
        ...state,
        channels: state.channels.map((channel) =>
          channel.id === event.channel.id ? event.channel : channel,
        ),
      });
      return;
    }
    case "presence": {
      setState({
        ...state,
        users: state.users.map((user) =>
          user.id === event.userId
            ? { ...user, status: event.status, ...(event.activity !== undefined ? { activity: event.activity } : {}) }
            : user,
        ),
      });
      return;
    }
    case "voice": {
      const nextVoice = applyVoiceSessions(event.sessions);
      const previous = state.voice;
      if (previous.channelId && previous.channelId === nextVoice.channelId) {
        const nameOf = (id: string) =>
          state.users.find((user) => user.id === id)?.fullName ?? "Someone";
        for (const id of nextVoice.participantIds) {
          if (id !== state.currentUserId && !previous.participantIds.includes(id)) {
            activityLog.add(`${nameOf(id)} joined the call.`, "voice");
          }
        }
        for (const id of previous.participantIds) {
          if (id !== state.currentUserId && !nextVoice.participantIds.includes(id)) {
            activityLog.add(`${nameOf(id)} left the call.`, "voice");
          }
        }
      }
      setState({ ...state, voice: nextVoice, voiceSessions: event.sessions });
      return;
    }
    case "call:presence": {
      const presence = event as unknown as { room: string; userIds: string[] };
      const activeCalls = { ...state.activeCalls };
      if (Array.isArray(presence.userIds) && presence.userIds.length > 0) {
        activeCalls[presence.room] = presence.userIds;
      } else {
        delete activeCalls[presence.room];
      }
      setState({ ...state, activeCalls });
      return;
    }
    case "refresh": {
      scheduleRefresh();
      return;
    }
    case "ready": {
      markSocketReady(true);
      void refreshState();
      return;
    }
    default:
      return;
  }
};

// ---------------------------------------------------------------- state sync

let refreshPromise: Promise<void> | null = null;

const handleUnauthorized = () => {
  closeSocket();
  setToken(null);
  if (state.currentUserId !== null || state.hydrated) {
    setState(emptyState(true));
  }
};

async function refreshState(): Promise<void> {
  if (!getToken()) {
    if (!state.hydrated || state.currentUserId !== null) {
      setState(emptyState(true));
    }
    return;
  }
  if (refreshPromise) {
    return refreshPromise;
  }
  refreshPromise = (async () => {
    try {
      const data = await api<AppState>("/api/state");
      setState({ ...data, hydrated: true, activeCalls: data.activeCalls ?? state.activeCalls });
      connectSocket();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        return;
      }
      console.warn("Could not load app state:", error);
      if (!state.hydrated) {
        setState({ ...state, hydrated: true });
      }
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

const runQuietly = (request: Promise<unknown>) => {
  request.catch((error: unknown) => {
    console.warn("Request failed:", error);
  });
};

const applyMessageResponse = (response: { message: Message; conversation?: Conversation }) => {
  let next = upsertMessageIn(state, response.message);
  if (response.conversation) {
    next = upsertConversationIn(next, response.conversation);
  }
  setState(next);
};

// ---------------------------------------------------------------- public store

export const localStore = {
  subscribe(listener: () => void) {
    listeners = [...listeners, listener];
    return () => {
      listeners = listeners.filter((item) => item !== listener);
    };
  },

  snapshot() {
    return state;
  },

  resetLocalData() {
    try {
      for (const key of LEGACY_LOCAL_KEYS) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore blocked storage.
    }
    this.logout();
  },

  async login(identifier: string, password: string): Promise<AuthResult> {
    try {
      const result = await api<{ ok: boolean; token: string; userId: string }>("/api/auth/login", {
        method: "POST",
        body: { identifier, password },
      });
      setToken(result.token);
      await refreshState();
      connectSocket();
      return { ok: true, userId: result.userId };
    } catch (error) {
      return { ok: false, error: errorMessage(error, "Could not log in.") };
    }
  },

  async register(username: string, email: string, password: string): Promise<AuthResult> {
    try {
      const result = await api<{ ok: boolean; token: string; userId: string }>("/api/auth/register", {
        method: "POST",
        body: { username, email, password },
      });
      setToken(result.token);
      await refreshState();
      connectSocket();
      return { ok: true, userId: result.userId };
    } catch (error) {
      return { ok: false, error: errorMessage(error, "Could not create the account.") };
    }
  },

  logout() {
    const token = getToken();
    closeSocket();
    setToken(null);
    setState(emptyState(true));
    if (token) {
      runQuietly(
        fetch("/api/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
    }
  },

  getCurrentUserId() {
    return state.currentUserId;
  },

  getCurrentUser() {
    return state.users.find((user) => user.id === state.currentUserId) ?? null;
  },

  getUsers() {
    return state.users;
  },

  getServersForUser(userId: string) {
    return state.servers.filter((server) => server.memberIds.includes(userId));
  },

  getChannels(serverId: string) {
    return state.channels.filter((channel) => channel.serverId === serverId);
  },

  getConversationsForUser(userId: string) {
    return state.conversations
      .filter((conversation) => conversation.participantIds.includes(userId))
      .sort((a, b) => (b.lastMessageTime ?? "").localeCompare(a.lastMessageTime ?? ""));
  },

  getMessages(target: ChatTarget | null) {
    if (!target) {
      return [];
    }
    return state.messages
      .filter((message) =>
        target.kind === "channel"
          ? message.channelId === target.id
          : message.conversationId === target.id,
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },

  async sendMessage(
    target: ChatTarget,
    _sender: User,
    content: string,
    type: MessageKind = "text",
    fileUrl = "",
    replyTo?: ReplyRef | null,
  ): Promise<Message> {
    const trimmed = content.trim();
    if (!trimmed) {
      throw new Error("Message content is required.");
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      throw new Error(`Message is too long. Use ${MAX_MESSAGE_LENGTH} characters or fewer.`);
    }

    const response = await api<{ message: Message; conversation?: Conversation }>("/api/messages", {
      method: "POST",
      body: {
        target,
        content: trimmed,
        type,
        fileUrl,
        replyToMessageId: replyTo?.messageId ?? null,
      },
    });
    applyMessageResponse(response);
    return response.message;
  },

  toggleReaction(messageId: string, _userId: string, emoji: string) {
    runQuietly(
      api<{ message: Message }>(`/api/messages/${encodeURIComponent(messageId)}/reactions`, {
        method: "POST",
        body: { emoji },
      }).then(applyMessageResponse),
    );
  },

  togglePin(messageId: string) {
    runQuietly(
      api<{ message: Message }>(`/api/messages/${encodeURIComponent(messageId)}/pin`, {
        method: "POST",
      }).then(applyMessageResponse),
    );
  },

  editMessage(messageId: string, _editor: User, content: string) {
    const trimmed = content.trim();
    if (!trimmed) {
      return;
    }
    runQuietly(
      api<{ message: Message }>(`/api/messages/${encodeURIComponent(messageId)}`, {
        method: "PATCH",
        body: { content: trimmed.slice(0, MAX_MESSAGE_LENGTH) },
      }).then(applyMessageResponse),
    );
  },

  unsendMessage(messageId: string, _requester: User) {
    runQuietly(
      api<{ message: Message }>(`/api/messages/${encodeURIComponent(messageId)}`, {
        method: "DELETE",
      }).then(applyMessageResponse),
    );
  },

  markRead(key: string) {
    runQuietly(
      api<{ at: string }>("/api/read", { method: "POST", body: { key } }).then((response) => {
        setState({ ...state, lastRead: { ...state.lastRead, [key]: response.at } });
      }),
    );
  },

  setTyping(key: string, userId: string | null) {
    const typing = { ...state.typing };
    if (userId) {
      typing[key] = userId;
    } else {
      delete typing[key];
    }
    setState({ ...state, typing });
  },

  updateUserStatus(_userId: string, status: PresenceStatus) {
    if (state.currentUserId) {
      setState({
        ...state,
        users: state.users.map((user) =>
          user.id === state.currentUserId ? { ...user, status } : user,
        ),
      });
    }
    runQuietly(api("/api/users/me", { method: "PATCH", body: { status } }));
  },

  updateUserActivity(activity: string) {
    const next = activity.trim().slice(0, 60);
    if (state.currentUserId) {
      setState({
        ...state,
        users: state.users.map((user) =>
          user.id === state.currentUserId ? { ...user, activity: next } : user,
        ),
      });
    }
    runQuietly(api("/api/users/me", { method: "PATCH", body: { activity: next } }));
  },

  joinVoice(channelId: string, userId: string) {
    const mine = state.voice.channelId;
    const participantIds =
      mine === channelId
        ? state.voice.participantIds.includes(userId)
          ? state.voice.participantIds
          : [...state.voice.participantIds, userId]
        : [userId];
    const voiceSessions = [
      ...state.voiceSessions.filter(
        (session) => session.channelId === channelId && session.userId !== userId,
      ),
      { userId, channelId, muted: false, deafened: false },
    ];
    setState({
      ...state,
      voice: {
        ...state.voice,
        channelId,
        participantIds,
        muted: mine === channelId ? state.voice.muted : false,
        deafened: mine === channelId ? state.voice.deafened : false,
      },
      voiceSessions,
    });
    runQuietly(api("/api/voice/join", { method: "POST", body: { channelId } }));
  },

  leaveVoice() {
    setState({
      ...state,
      voice: emptyVoice(),
      voiceSessions: state.voiceSessions.filter(
        (session) => session.userId !== state.currentUserId,
      ),
    });
    runQuietly(api("/api/voice/leave", { method: "POST" }));
  },

  setVoiceSetting(patch: Partial<Pick<VoiceSession, "muted" | "deafened">>) {
    setState({ ...state, voice: { ...state.voice, ...patch } });
    runQuietly(api("/api/voice", { method: "PATCH", body: patch }));
  },

  async createMeeting(_host: User, title: string, startsAt: string, participantIds: string[]) {
    try {
      await api("/api/meetings", {
        method: "POST",
        body: { title, startsAt, participantIds },
      });
      await refreshState();
    } catch (error) {
      console.warn("Could not create meeting:", error);
    }
  },

  deleteMeeting(meetingId: string) {
    runQuietly(
      api(`/api/meetings/${encodeURIComponent(meetingId)}`, { method: "DELETE" }).then(() =>
        refreshState(),
      ),
    );
  },

  setMeetingRsvp(meetingId: string, response: MeetingRsvp) {
    runQuietly(
      api(`/api/meetings/${encodeURIComponent(meetingId)}/rsvp`, {
        method: "PATCH",
        body: { response },
      }).then(() => refreshState()),
    );
  },

  async inviteToCall(room: string, userIds: string[]): Promise<{ ok: boolean; error?: string }> {
    try {
      await api("/api/calls/invite", { method: "POST", body: { room, userIds } });
      await refreshState();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error, "Could not add those people to the call.") };
    }
  },

  async createCircle(name: string, memberIds: string[]) {
    await api("/api/circles", { method: "POST", body: { name, memberIds } });
    await refreshState();
  },

  updateCircle(circleId: string, patch: { name?: string; memberIds?: string[] }) {
    runQuietly(
      api(`/api/circles/${encodeURIComponent(circleId)}`, { method: "PATCH", body: patch }).then(
        () => refreshState(),
      ),
    );
  },

  deleteCircle(circleId: string) {
    runQuietly(
      api(`/api/circles/${encodeURIComponent(circleId)}`, { method: "DELETE" }).then(() =>
        refreshState(),
      ),
    );
  },

  async createCommunity(name: string, description: string) {
    await api("/api/communities", { method: "POST", body: { name, description } });
    await refreshState();
  },

  joinCommunity(communityId: string) {
    runQuietly(
      api(`/api/communities/${encodeURIComponent(communityId)}/join`, { method: "POST" }).then(
        () => refreshState(),
      ),
    );
  },

  leaveCommunity(communityId: string) {
    runQuietly(
      api(`/api/communities/${encodeURIComponent(communityId)}/leave`, { method: "POST" }).then(
        () => refreshState(),
      ),
    );
  },

  deleteCommunity(communityId: string) {
    runQuietly(
      api(`/api/communities/${encodeURIComponent(communityId)}`, { method: "DELETE" }).then(
        () => refreshState(),
      ),
    );
  },

  async createPost(input: NewPostInput): Promise<{ ok: boolean; error?: string }> {
    try {
      await api("/api/posts", { method: "POST", body: input });
      await refreshState();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error, "Could not publish the post.") };
    }
  },

  deletePost(postId: string) {
    runQuietly(
      api(`/api/posts/${encodeURIComponent(postId)}`, { method: "DELETE" }).then(() =>
        refreshState(),
      ),
    );
  },

  togglePostLike(postId: string) {
    runQuietly(
      api(`/api/posts/${encodeURIComponent(postId)}/like`, { method: "POST" }).then(() =>
        refreshState(),
      ),
    );
  },

  addPostComment(postId: string, content: string) {
    const trimmed = content.trim();
    if (!trimmed) {
      return;
    }
    runQuietly(
      api(`/api/posts/${encodeURIComponent(postId)}/comments`, {
        method: "POST",
        body: { content: trimmed.slice(0, 1000) },
      }).then(() => refreshState()),
    );
  },

  deletePostComment(postId: string, commentId: string) {
    runQuietly(
      api(
        `/api/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
        { method: "DELETE" },
      ).then(() => refreshState()),
    );
  },

  toggleMute(key: string) {
    runQuietly(api("/api/mutes", { method: "POST", body: { key } }).then(() => refreshState()));
  },

  async createChannel(serverId: string, name: string, maxParticipants: number): Promise<Channel> {
    const result = await api<{ channel: Channel }>("/api/channels", {
      method: "POST",
      body: { serverId, name, maxParticipants },
    });
    await refreshState();
    return result.channel;
  },

  async uploadVoice(blob: Blob, mime: string): Promise<string> {
    const token = getToken();
    const response = await fetch("/api/uploads/audio", {
      method: "POST",
      headers: {
        "Content-Type": mime.split(";")[0].trim() || "audio/webm",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: blob,
    });
    if (response.status === 401) {
      handleUnauthorized();
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const message =
        typeof payload === "object" &&
        payload !== null &&
        typeof (payload as { error?: unknown }).error === "string"
          ? (payload as { error: string }).error
          : "Could not upload the voice message.";
      throw new Error(message);
    }
    return (payload as { fileUrl: string }).fileUrl;
  },

  async loadFileUrl(path: string): Promise<string> {
    const token = getToken();
    const response = await fetch(path, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (response.status === 401) {
      handleUnauthorized();
    }
    if (!response.ok) {
      throw new Error("Could not load the voice message.");
    }
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  },

  async createServer(_owner: User, name: string): Promise<{ server: Server; channels: Channel[] }> {
    const result = await api<{ server: Server; channels: Channel[] }>("/api/servers", {
      method: "POST",
      body: { name },
    });
    await refreshState();
    return result;
  },

  resetInviteCode(serverId: string) {
    runQuietly(
      api(`/api/servers/${encodeURIComponent(serverId)}/invite/reset`, { method: "POST" }).then(() =>
        refreshState(),
      ),
    );
  },

  async joinServerByInvite(_user: User, input: string): Promise<InviteResult> {
    try {
      const result = await api<InviteResult>("/api/servers/join", {
        method: "POST",
        body: { invite: input },
      });
      if (result.ok) {
        await refreshState();
      }
      return result;
    } catch (error) {
      return { ok: false, error: errorMessage(error, "That invite is invalid or has expired.") };
    }
  },

  async createConversation(
    _currentUser: User,
    selectedUsers: User[],
    name: string,
  ): Promise<Conversation> {
    const conversation = await api<Conversation>("/api/conversations", {
      method: "POST",
      body: { participantIds: selectedUsers.map((user) => user.id), name },
    });
    await refreshState();
    return conversation;
  },

  async getOrCreateDirectConversation(_currentUser: User, otherUserId: string): Promise<Conversation> {
    const conversation = await api<Conversation>("/api/conversations/direct", {
      method: "POST",
      body: { userId: otherUserId },
    });
    await refreshState();
    return conversation;
  },

  createFriendRequest(_currentUser: User, targetUser: User) {
    runQuietly(
      api("/api/friends/requests", { method: "POST", body: { targetUserId: targetUser.id } }).then(() =>
        refreshState(),
      ),
    );
  },

  updateFriendStatus(friendId: string, status: Friend["status"]) {
    runQuietly(
      api(`/api/friends/${encodeURIComponent(friendId)}`, {
        method: "PATCH",
        body: { status },
      }).then(() => refreshState()),
    );
  },

  deleteFriend(friendId: string) {
    runQuietly(
      api(`/api/friends/${encodeURIComponent(friendId)}`, { method: "DELETE" }).then(() =>
        refreshState(),
      ),
    );
  },
};

export const replyPayload = (message: Message): ReplyRef => ({
  messageId: message.id,
  senderName: message.senderName,
  content: message.unsent ? "Message unsent" : message.content,
});

if (typeof window !== "undefined") {
  try {
    for (const key of LEGACY_LOCAL_KEYS) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore blocked storage.
  }
  void refreshState();
  window.addEventListener("beforeunload", () => {
    closeSocket();
  });
}
