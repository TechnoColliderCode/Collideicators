export type PresenceStatus = "online" | "idle" | "dnd" | "offline";

export type MessageKind = "text" | "image" | "file" | "voice";

export type ChannelKind = "text" | "voice";

export type ConversationKind = "direct" | "group";

export type FriendStatus = "pending" | "accepted" | "declined";

export type MessageStatus = "sent" | "delivered" | "read";

export interface User {
  id: string;
  fullName: string;
  email: string;
  status: PresenceStatus;
  /** What the user is doing, for example "Minecraft". Empty when not set. */
  activity: string;
  passwordHash?: string;
}

export interface Server {
  id: string;
  name: string;
  color: string;
  ownerId: string;
  memberIds: string[];
  inviteCode: string;
}

export interface Channel {
  id: string;
  serverId: string;
  name: string;
  type: ChannelKind;
  description?: string;
  participantCount: number;
  maxParticipants: number;
}

export interface Conversation {
  id: string;
  name: string;
  type: ConversationKind;
  participantIds: string[];
  participantNames: string[];
  lastMessage: string;
  lastMessageTime: string | null;
}

export interface ReplyRef {
  messageId: string;
  senderName: string;
  content: string;
}

export interface Reaction {
  emoji: string;
  userId: string;
}

export interface Message {
  id: string;
  content: string;
  senderId: string;
  senderName: string;
  type: MessageKind;
  fileUrl: string;
  channelId?: string;
  conversationId?: string;
  createdAt: string;
  replyTo?: ReplyRef | null;
  reactions: Reaction[];
  pinned: boolean;
  editedAt?: string | null;
  unsent?: boolean;
  mentions?: string[];
}

export interface Friend {
  id: string;
  requesterId: string;
  requesterName: string;
  targetId: string;
  targetName: string;
  status: FriendStatus;
}

export interface VoiceSession {
  channelId: string | null;
  participantIds: string[];
  muted: boolean;
  deafened: boolean;
}

/** One person in a voice channel on any server. */
export interface VoiceRoomSession {
  userId: string;
  channelId: string;
  muted: boolean;
  deafened: boolean;
}

export type MeetingRsvp = "yes" | "no" | "maybe";

export interface Meeting {
  id: string;
  title: string;
  startsAt: string;
  hostId: string;
  participantIds: string[];
  rsvps: { userId: string; response: MeetingRsvp }[];
}

export interface Circle {
  id: string;
  name: string;
  memberIds: string[];
}

export interface Community {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  memberIds: string[];
}

export interface PostComment {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface ReshareRef {
  id: string;
  authorName: string;
  content: string;
  imageUrl: string;
  collection: string;
}

export interface Post {
  id: string;
  authorId: string;
  authorName: string;
  communityId: string | null;
  communityName: string | null;
  collection: string;
  content: string;
  imageUrl: string;
  linkUrl: string;
  reshareOf: ReshareRef | null;
  likes: string[];
  comments: PostComment[];
  createdAt: string;
}

export interface ChatTarget {
  kind: "channel" | "conversation";
  id: string;
}

export interface AppState {
  /** Set by the browser data layer once the server state has loaded. */
  hydrated?: boolean;
  currentUserId: string | null;
  users: User[];
  servers: Server[];
  channels: Channel[];
  conversations: Conversation[];
  messages: Message[];
  friends: Friend[];
  lastRead: Record<string, string>;
  voice: VoiceSession;
  /** Every voice channel session the user can see. */
  voiceSessions: VoiceRoomSession[];
  meetings: Meeting[];
  circles: Circle[];
  communities: Community[];
  posts: Post[];
  /** Muted keys: conversation:<id>, channel:<id>, user:<id>, collection:<name>. */
  mutes: string[];
  typing: Record<string, string>;
  /** Browser-only: room key -> user ids in that call. */
  activeCalls?: Record<string, string[]>;
}
