import type {
  AppState,
  Channel,
  ChatTarget,
  Conversation,
  ConversationKind,
  Friend,
  Message,
  MessageKind,
  Meeting,
  PresenceStatus,
  ReplyRef,
  Server,
  User,
  VoiceSession,
} from "../types";
import { extractMentions } from "../utils/chat";

const STORAGE_KEY = "gsc_state_v1";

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

const now = () => new Date().toISOString();

const createId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const createInviteCode = () =>
  `${Math.random().toString(36).slice(2, 6)}${Date.now().toString(36).slice(-4)}`;

const extractInviteCode = (input: string) => {
  const cleaned = input.trim().split(/[?#]/)[0].replace(/\/+$/, "");
  const marker = cleaned.toLowerCase().indexOf("/invite/");
  const tail = marker >= 0 ? cleaned.slice(marker + "/invite/".length) : cleaned;
  return (tail.split("/").pop() ?? "").trim();
};

const PASSWORD_HASH_PREFIX = "pbkdf2_sha256";
const PASSWORD_ITERATIONS = 210_000;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const MIN_USERNAME_LENGTH = 2;
const MAX_USERNAME_LENGTH = 32;
const MAX_MESSAGE_LENGTH = 4000;
export const MAX_GROUP_PARTICIPANTS = 30;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 60_000;
const THROTTLE_KEY = "gsc_auth_throttle";

const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwertyui",
  "qwerty123",
  "abc12345",
  "letmein1",
  "iloveyou",
  "welcome1",
  "admin123",
  "football",
  "monkey12",
  "dragon12",
  "sunshine",
  "princess",
  "trustno1",
  "changeme",
]);

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
};

const base64ToBytes = (value: string) => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

const deriveHash = async (password: string, salt: Uint8Array, iterations: number) => {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as unknown as BufferSource, iterations, hash: "SHA-256" },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
};

const hashPassword = async (password: string) => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await deriveHash(password, salt, PASSWORD_ITERATIONS);
  return `${PASSWORD_HASH_PREFIX}$${PASSWORD_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(hash)}`;
};

const verifyPassword = async (password: string, stored: string) => {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== PASSWORD_HASH_PREFIX) {
    return false;
  }
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 100_000) {
    return false;
  }
  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = base64ToBytes(parts[2]);
    expected = base64ToBytes(parts[3]);
  } catch {
    return false;
  }
  const actual = await deriveHash(password, salt, iterations);
  if (actual.length !== expected.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) {
    difference |= actual[index] ^ expected[index];
  }
  return difference === 0;
};

interface ThrottleEntry {
  failures: number;
  lockedUntil: number;
}

const readThrottle = (): Record<string, ThrottleEntry> => {
  try {
    const raw = window.localStorage.getItem(THROTTLE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, ThrottleEntry>) : {};
  } catch {
    return {};
  }
};

const writeThrottle = (value: Record<string, ThrottleEntry>) => {
  window.localStorage.setItem(THROTTLE_KEY, JSON.stringify(value));
};

const throttleKey = (identifier: string) => identifier.trim().toLowerCase();

const lockoutMessage = (remainingMs: number) => {
  const seconds = Math.ceil(remainingMs / 1000);
  return `Too many failed attempts. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
};

const checkLockout = (key: string) => {
  const entry = readThrottle()[key];
  if (!entry) {
    return null;
  }
  const remaining = entry.lockedUntil - Date.now();
  return entry.failures >= MAX_FAILED_ATTEMPTS && remaining > 0 ? lockoutMessage(remaining) : null;
};

const recordFailure = (key: string) => {
  const throttle = readThrottle();
  const entry = throttle[key] ?? { failures: 0, lockedUntil: 0 };
  const expired = entry.lockedUntil > 0 && entry.lockedUntil <= Date.now();
  const failures = expired ? 1 : entry.failures + 1;
  throttle[key] = {
    failures,
    lockedUntil: failures >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0,
  };
  writeThrottle(throttle);
};

const clearFailures = (key: string) => {
  const throttle = readThrottle();
  if (throttle[key]) {
    delete throttle[key];
    writeThrottle(throttle);
  }
};

const passwordProblem = (password: string): string | null => {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must be ${MAX_PASSWORD_LENGTH} characters or fewer.`;
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return "That password is too common. Pick a stronger one.";
  }
  return null;
};

const emptyVoice = (): VoiceSession => ({
  channelId: null,
  participantIds: [],
  muted: false,
  deafened: false,
});

const seedState = (): AppState => ({
  currentUserId: null,
  users: [],
  servers: [],
  channels: [],
  conversations: [],
  messages: [],
  friends: [],
  lastRead: {},
  voice: emptyVoice(),
  meetings: [],
  typing: {},
});

const asArray = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/** Old local builds used a different shape (named fields like displayName, dms, readState). */
const isCurrentFormat = (parsed: Partial<AppState>): boolean =>
  Array.isArray(parsed.users) &&
  parsed.users.every(
    (user) =>
      user &&
      typeof user.fullName === "string" &&
      typeof user.email === "string" &&
      typeof user.passwordHash === "string" &&
      user.passwordHash.startsWith(`${PASSWORD_HASH_PREFIX}$`),
  ) &&
  (parsed.friends === undefined || Array.isArray(parsed.friends));

const normalizeState = (parsed: Partial<AppState>): AppState => ({
  currentUserId: parsed.currentUserId ?? null,
  users: asArray<User>(parsed.users),
  servers: asArray<Server>(parsed.servers).map((server) =>
    server.inviteCode
      ? server
      : { ...server, inviteCode: createInviteCode() },
  ),
  channels: asArray<Channel>(parsed.channels),
  conversations: asArray<Conversation>(parsed.conversations),
  messages: asArray<Message>(parsed.messages).map((message) => ({
    ...message,
    reactions: message.reactions ?? [],
    pinned: message.pinned ?? false,
    replyTo: message.replyTo ?? null,
    mentions: message.mentions ?? [],
    editedAt: message.editedAt ?? null,
    unsent: message.unsent ?? false,
  })),
  friends: asArray<Friend>(parsed.friends),
  lastRead: parsed.lastRead ?? {},
  voice: parsed.voice ?? emptyVoice(),
  meetings: asArray<Meeting>(parsed.meetings),
  typing: {},
});

let listeners: Array<() => void> = [];
let cachedState: AppState | null = null;

const readState = (): AppState => {
  if (cachedState) {
    return cachedState;
  }

  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (!stored) {
    const seeded = seedState();
    writeState(seeded, false);
    return seeded;
  }

  try {
    const parsed = JSON.parse(stored) as Partial<AppState>;
    if (!isCurrentFormat(parsed)) {
      const seeded = seedState();
      writeState(seeded, false);
      return seeded;
    }
    const normalized = normalizeState(parsed);
    if (parsed.servers?.some((server) => !server.inviteCode)) {
      writeState(normalized, false);
    } else {
      cachedState = normalized;
    }
    return normalized;
  } catch {
    const seeded = seedState();
    writeState(seeded, false);
    return seeded;
  }
};

const writeState = (state: AppState, notify = true) => {
  cachedState = state;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, typing: {} }));
  if (notify) {
    listeners.forEach((listener) => listener());
  }
};

const sortByCreatedAt = (messages: Message[]) =>
  [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

const requireMessage = (state: AppState, messageId: string) => {
  const message = state.messages.find((item) => item.id === messageId);
  if (!message) {
    throw new Error("Could not find that message.");
  }
  return message;
};

const replyPayload = (message: Message): ReplyRef => ({
  messageId: message.id,
  senderName: message.senderName,
  content: message.unsent ? "Message unsent" : message.content,
});

export const localStore = {
  subscribe(listener: () => void) {
    listeners = [...listeners, listener];
    return () => {
      listeners = listeners.filter((item) => item !== listener);
    };
  },

  snapshot() {
    return readState();
  },

  resetLocalData() {
    window.localStorage.removeItem(THROTTLE_KEY);
    const previous = readState();
    const account = previous.users.find((user) => user.id === previous.currentUserId) ?? null;
    const cleared = seedState();
    if (account) {
      cleared.users = [account];
      cleared.currentUserId = account.id;
    }
    writeState(cleared);
  },

  async login(identifier: string, password: string): Promise<AuthResult> {
    const query = identifier.trim().toLowerCase();
    if (!query || !password) {
      return { ok: false, error: "Enter your email and password." };
    }

    const key = throttleKey(query);
    const locked = checkLockout(key);
    if (locked) {
      return { ok: false, error: locked };
    }

    const state = readState();
    const user = state.users.find(
      (candidate) =>
        candidate.email.toLowerCase() === query || candidate.fullName.toLowerCase() === query,
    );

    if (!user || !user.passwordHash) {
      // Do the same work as a real check so a missing account is not faster to test.
      await deriveHash(password, new Uint8Array(16), PASSWORD_ITERATIONS);
      recordFailure(key);
      return { ok: false, error: "Incorrect email or password." };
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      recordFailure(key);
      return { ok: false, error: "Incorrect email or password." };
    }

    clearFailures(key);
    writeState({ ...state, currentUserId: user.id });
    return { ok: true, userId: user.id };
  },

  async register(username: string, email: string, password: string): Promise<AuthResult> {
    const name = username.trim();
    const mail = email.trim().toLowerCase();

    if (name.length < MIN_USERNAME_LENGTH || name.length > MAX_USERNAME_LENGTH) {
      return {
        ok: false,
        error: `Username must be ${MIN_USERNAME_LENGTH} to ${MAX_USERNAME_LENGTH} characters.`,
      };
    }
    if (!/^[A-Za-z0-9 _-]+$/.test(name)) {
      return { ok: false, error: "Username can only use letters, numbers, spaces, _ and -." };
    }
    if (mail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
      return { ok: false, error: "Enter a valid email address." };
    }
    const problem = passwordProblem(password);
    if (problem) {
      return { ok: false, error: problem };
    }

    const state = readState();
    if (state.users.some((candidate) => candidate.email.toLowerCase() === mail)) {
      return { ok: false, error: "That email is already registered." };
    }
    if (state.users.some((candidate) => candidate.fullName.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: "That username is already taken." };
    }

    const passwordHash = await hashPassword(password);
    const user: User = {
      id: createId("user"),
      fullName: name,
      email: mail,
      status: "online",
      passwordHash,
    };

    writeState({
      ...state,
      users: [...state.users, user],
      currentUserId: user.id,
    });
    return { ok: true, userId: user.id };
  },

  logout() {
    const state = readState();
    writeState({ ...state, currentUserId: null, typing: {} });
  },

  getCurrentUserId() {
    return readState().currentUserId;
  },

  getCurrentUser() {
    return readState().users.find((user) => user.id === readState().currentUserId) ?? null;
  },

  getUsers() {
    return readState().users;
  },

  getServersForUser(userId: string) {
    return readState().servers.filter((server) => server.memberIds.includes(userId));
  },

  getChannels(serverId: string) {
    return readState().channels.filter((channel) => channel.serverId === serverId);
  },

  getConversationsForUser(userId: string) {
    return readState()
      .conversations
      .filter((conversation) => conversation.participantIds.includes(userId))
      .sort((a, b) => {
        const aTime = a.lastMessageTime ?? "";
        const bTime = b.lastMessageTime ?? "";
        return bTime.localeCompare(aTime);
      });
  },

  getMessages(target: ChatTarget | null) {
    if (!target) {
      return [];
    }

    const messages = readState().messages.filter((message) =>
      target.kind === "channel"
        ? message.channelId === target.id
        : message.conversationId === target.id,
    );
    return sortByCreatedAt(messages);
  },

  sendMessage(
    target: ChatTarget,
    sender: User,
    content: string,
    type: MessageKind = "text",
    fileUrl = "",
    replyTo?: ReplyRef | null,
  ) {
    const trimmed = content.trim();
    if (!trimmed) {
      throw new Error("Message content is required.");
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      throw new Error(`Message is too long. Use ${MAX_MESSAGE_LENGTH} characters or fewer.`);
    }

    const state = readState();
    const message: Message = {
      id: createId("message"),
      content: trimmed,
      senderId: sender.id,
      senderName: sender.fullName,
      type,
      fileUrl,
      createdAt: now(),
      reactions: [],
      pinned: false,
      replyTo: replyTo ?? null,
      editedAt: null,
      unsent: false,
      mentions: extractMentions(trimmed, state.users),
      ...(target.kind === "channel" ? { channelId: target.id } : { conversationId: target.id }),
    };

    const conversations =
      target.kind === "conversation"
        ? state.conversations.map((conversation) =>
            conversation.id === target.id
              ? {
                  ...conversation,
                  lastMessage: trimmed,
                  lastMessageTime: message.createdAt,
                }
              : conversation,
          )
        : state.conversations;

    writeState({ ...state, messages: [...state.messages, message], conversations });
    return message;
  },

  toggleReaction(messageId: string, userId: string, emoji: string) {
    const state = readState();
    const message = requireMessage(state, messageId);
    const hasReaction = message.reactions.some(
      (reaction) => reaction.emoji === emoji && reaction.userId === userId,
    );

    const reactions = hasReaction
      ? message.reactions.filter(
          (reaction) => !(reaction.emoji === emoji && reaction.userId === userId),
        )
      : [...message.reactions.filter((reaction) => reaction.userId !== userId), { emoji, userId }];

    writeState({
      ...state,
      messages: state.messages.map((item) =>
        item.id === messageId ? { ...item, reactions } : item,
      ),
    });
  },

  togglePin(messageId: string) {
    const state = readState();
    const message = requireMessage(state, messageId);
    writeState({
      ...state,
      messages: state.messages.map((item) =>
        item.id === messageId ? { ...item, pinned: !message.pinned } : item,
      ),
    });
  },

  editMessage(messageId: string, editor: User, content: string) {
    const trimmed = content.trim();
    if (!trimmed) {
      throw new Error("Message content is required.");
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      throw new Error(`Message is too long. Use ${MAX_MESSAGE_LENGTH} characters or fewer.`);
    }

    const state = readState();
    const message = requireMessage(state, messageId);
    if (message.senderId !== editor.id) {
      throw new Error("You can only edit your own messages.");
    }

    writeState({
      ...state,
      messages: state.messages.map((item) =>
        item.id === messageId
          ? {
              ...item,
              content: trimmed,
              editedAt: now(),
              mentions: extractMentions(trimmed, state.users),
            }
          : item,
      ),
    });
  },

  unsendMessage(messageId: string, requester: User) {
    const state = readState();
    const message = requireMessage(state, messageId);
    if (message.senderId !== requester.id) {
      throw new Error("You can only unsend your own messages.");
    }

    writeState({
      ...state,
      messages: state.messages.map((item) =>
        item.id === messageId
          ? { ...item, unsent: true, reactions: [], editedAt: null }
          : item,
      ),
    });
  },

  markRead(key: string) {
    const state = readState();
    writeState({ ...state, lastRead: { ...state.lastRead, [key]: now() } });
  },

  setTyping(key: string, userId: string | null) {
    const state = readState();
    const typing = { ...state.typing };
    if (userId) {
      typing[key] = userId;
    } else {
      delete typing[key];
    }
    writeState({ ...state, typing });
  },

  updateUserStatus(userId: string, status: PresenceStatus) {
    const state = readState();
    writeState({
      ...state,
      users: state.users.map((user) => (user.id === userId ? { ...user, status } : user)),
    });
  },

  joinVoice(channelId: string, userId: string) {
    const state = readState();
    const participantIds = state.voice.channelId === channelId
      ? state.voice.participantIds
      : [userId];

    writeState({
      ...state,
      voice: { ...state.voice, channelId, participantIds },
    });
  },

  leaveVoice() {
    const state = readState();
    writeState({ ...state, voice: emptyVoice() });
  },

  addVoiceParticipant(userId: string) {
    const state = readState();
    if (!state.voice.channelId || state.voice.participantIds.includes(userId)) {
      return;
    }
    writeState({
      ...state,
      voice: {
        ...state.voice,
        participantIds: [...state.voice.participantIds, userId],
      },
    });
  },

  setVoiceSetting(patch: Partial<Pick<VoiceSession, "muted" | "deafened">>) {
    const state = readState();
    writeState({ ...state, voice: { ...state.voice, ...patch } });
  },

  createMeeting(host: User, title: string, startsAt: string, participantIds: string[]) {
    const state = readState();
    const meeting: Meeting = {
      id: createId("meeting"),
      title: title.trim() || "Quick meeting",
      startsAt,
      hostId: host.id,
      participantIds: participantIds.includes(host.id)
        ? participantIds
        : [host.id, ...participantIds],
    };
    writeState({ ...state, meetings: [...state.meetings, meeting] });
    return meeting;
  },

  deleteMeeting(meetingId: string) {
    const state = readState();
    writeState({ ...state, meetings: state.meetings.filter((item) => item.id !== meetingId) });
  },

  createServer(owner: User, name: string) {
    const state = readState();
    const server: Server = {
      id: createId("server"),
      name,
      color: "#6366f1",
      ownerId: owner.id,
      memberIds: [owner.id],
      inviteCode: createInviteCode(),
    };
    const channels: Channel[] = [
      {
        id: createId("channel"),
        serverId: server.id,
        name: "general",
        type: "voice",
        participantCount: 0,
        maxParticipants: 25,
      },
      {
        id: createId("channel"),
        serverId: server.id,
        name: "lounge",
        type: "voice",
        participantCount: 0,
        maxParticipants: 15,
      },
    ];

    writeState({
      ...state,
      servers: [...state.servers, server],
      channels: [...state.channels, ...channels],
    });

    return { server, channels };
  },

  resetInviteCode(serverId: string) {
    const state = readState();
    writeState({
      ...state,
      servers: state.servers.map((server) =>
        server.id === serverId ? { ...server, inviteCode: createInviteCode() } : server,
      ),
    });
  },

  joinServerByInvite(user: User, input: string): InviteResult {
    const code = extractInviteCode(input);
    if (!code) {
      return { ok: false, error: "Enter an invite link or code." };
    }

    const state = readState();
    const server = state.servers.find(
      (candidate) => candidate.inviteCode.toLowerCase() === code.toLowerCase(),
    );
    if (!server) {
      return { ok: false, error: "That invite is invalid or has expired." };
    }
    if (server.memberIds.includes(user.id)) {
      return { ok: false, error: "You are already in that server." };
    }

    writeState({
      ...state,
      servers: state.servers.map((candidate) =>
        candidate.id === server.id
          ? { ...candidate, memberIds: [...candidate.memberIds, user.id] }
          : candidate,
      ),
    });
    return { ok: true, serverId: server.id };
  },

  createConversation(currentUser: User, selectedUsers: User[], name: string) {
    const state = readState();
    const participants = [currentUser, ...selectedUsers];
    const type: ConversationKind = selectedUsers.length > 1 ? "group" : "direct";
    if (type === "group" && participants.length > MAX_GROUP_PARTICIPANTS) {
      throw new Error(`Group chats can have up to ${MAX_GROUP_PARTICIPANTS} members.`);
    }
    const conversation: Conversation = {
      id: createId("conversation"),
      name: type === "group" ? name.trim() || selectedUsers.map((user) => user.fullName).join(", ") : "",
      type,
      participantIds: participants.map((user) => user.id),
      participantNames: participants.map((user) => user.fullName),
      lastMessage: "",
      lastMessageTime: null,
    };

    writeState({ ...state, conversations: [conversation, ...state.conversations] });
    return conversation;
  },

  getOrCreateDirectConversation(currentUser: User, otherUserId: string) {
    const state = readState();
    const otherUser = state.users.find((user) => user.id === otherUserId);
    if (!otherUser) {
      throw new Error("Could not find that user.");
    }

    const existing = state.conversations.find(
      (conversation) =>
        conversation.type === "direct" &&
        conversation.participantIds.length === 2 &&
        conversation.participantIds.includes(currentUser.id) &&
        conversation.participantIds.includes(otherUser.id),
    );
    if (existing) {
      return existing;
    }

    return this.createConversation(currentUser, [otherUser], "");
  },

  createFriendRequest(currentUser: User, targetUser: User) {
    const state = readState();
    const existing = state.friends.find(
      (friend) =>
        (friend.requesterId === currentUser.id && friend.targetId === targetUser.id) ||
        (friend.requesterId === targetUser.id && friend.targetId === currentUser.id),
    );
    if (existing) {
      return existing;
    }

    const friend: Friend = {
      id: createId("friend"),
      requesterId: currentUser.id,
      requesterName: currentUser.fullName,
      targetId: targetUser.id,
      targetName: targetUser.fullName,
      status: "pending",
    };
    writeState({ ...state, friends: [...state.friends, friend] });
    return friend;
  },

  updateFriendStatus(friendId: string, status: Friend["status"]) {
    const state = readState();
    const friends = state.friends.map((friend) =>
      friend.id === friendId ? { ...friend, status } : friend,
    );
    writeState({ ...state, friends });
  },

  deleteFriend(friendId: string) {
    const state = readState();
    writeState({ ...state, friends: state.friends.filter((friend) => friend.id !== friendId) });
  },
};

export { replyPayload };
