import { query, queryOne } from "./db.js";

export const ALLOWED_STATUSES = ["online", "idle", "dnd", "offline"] as const;

export interface MessageDTO {
  id: string;
  content: string;
  senderId: string;
  senderName: string;
  type: string;
  fileUrl: string;
  channelId?: string;
  conversationId?: string;
  createdAt: string;
  reactions: { emoji: string; userId: string }[];
  pinned: boolean;
  replyTo: { messageId: string; senderName: string; content: string } | null;
  editedAt: string | null;
  unsent: boolean;
  mentions: string[];
}

export interface VoiceSessionDTO {
  userId: string;
  channelId: string;
  muted: boolean;
  deafened: boolean;
}

export interface PostCommentDTO {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface PostDTO {
  id: string;
  authorId: string;
  authorName: string;
  communityId: string | null;
  communityName: string | null;
  collection: string;
  content: string;
  imageUrl: string;
  linkUrl: string;
  reshareOf: { id: string; authorName: string; content: string; imageUrl: string; collection: string } | null;
  likes: string[];
  comments: PostCommentDTO[];
  createdAt: string;
}

interface PostRow {
  id: string;
  author_id: string;
  author_name: string;
  community_id: string | null;
  community_name: string | null;
  collection: string;
  content: string;
  image_url: string;
  link_url: string;
  reshared_from: string | null;
  created_at: string;
  reshare_author: string | null;
  reshare_content: string | null;
  reshare_image: string | null;
  reshare_collection: string | null;
  reshare_community_id: string | null;
  reshare_author_id: string | null;
}

interface MessageRow {
  id: string;
  channel_id: string | null;
  conversation_id: string | null;
  sender_id: string;
  sender_name: string;
  content: string;
  type: string;
  file_url: string;
  created_at: string;
  edited_at: string | null;
  unsent: number;
  pinned: number;
  reply_to_message_id: string | null;
  mentions: string;
  reply_sender: string | null;
  reply_content: string | null;
  reply_unsent: number | null;
}

interface ReactionRow {
  message_id: string;
  emoji: string;
  user_id: string;
}

const MESSAGE_SELECT = `
  SELECT m.*, r.sender_name AS reply_sender, r.content AS reply_content, r.unsent AS reply_unsent
  FROM messages m
  LEFT JOIN messages r ON r.id = m.reply_to_message_id
`;

const parseMentions = (raw: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
};

const mapMessage = (row: MessageRow, reactions: ReactionRow[]): MessageDTO => ({
  id: row.id,
  content: row.content,
  senderId: row.sender_id,
  senderName: row.sender_name,
  type: row.type,
  fileUrl: row.file_url,
  ...(row.channel_id ? { channelId: row.channel_id } : { conversationId: row.conversation_id ?? "" }),
  createdAt: row.created_at,
  reactions: reactions.map((reaction) => ({ emoji: reaction.emoji, userId: reaction.user_id })),
  pinned: Boolean(row.pinned),
  replyTo: row.reply_to_message_id
    ? {
        messageId: row.reply_to_message_id,
        senderName: row.reply_sender ?? "",
        content: row.reply_unsent ? "Message unsent" : row.reply_content ?? "",
      }
    : null,
  editedAt: row.edited_at,
  unsent: Boolean(row.unsent),
  mentions: parseMentions(row.mentions),
});

export const loadMessage = (messageId: string): MessageDTO | null => {
  const row = queryOne<MessageRow>(`${MESSAGE_SELECT} WHERE m.id = ?`, [messageId]);
  if (!row) {
    return null;
  }
  const reactions = query<ReactionRow>(
    "SELECT message_id, emoji, user_id FROM message_reactions WHERE message_id = ? ORDER BY created_at ASC",
    [messageId],
  );
  return mapMessage(row, reactions);
};

export const serverMemberIds = (serverId: string): string[] =>
  query<{ user_id: string }>("SELECT user_id FROM server_members WHERE server_id = ?", [serverId]).map(
    (row) => row.user_id,
  );

export const conversationParticipantIds = (conversationId: string): string[] =>
  query<{ user_id: string }>(
    "SELECT user_id FROM conversation_participants WHERE conversation_id = ?",
    [conversationId],
  ).map((row) => row.user_id);

export const channelServerId = (channelId: string): string | null => {
  const row = queryOne<{ server_id: string }>("SELECT server_id FROM channels WHERE id = ?", [channelId]);
  return row?.server_id ?? null;
};

export const isServerMember = (serverId: string, userId: string): boolean =>
  Boolean(
    queryOne<{ ok: number }>("SELECT 1 AS ok FROM server_members WHERE server_id = ? AND user_id = ?", [
      serverId,
      userId,
    ]),
  );

export const isConversationParticipant = (conversationId: string, userId: string): boolean =>
  Boolean(
    queryOne<{ ok: number }>(
      "SELECT 1 AS ok FROM conversation_participants WHERE conversation_id = ? AND user_id = ?",
      [conversationId, userId],
    ),
  );

export const listVoiceSessions = (): VoiceSessionDTO[] =>
  query<{ user_id: string; channel_id: string; muted: number; deafened: number }>(
    "SELECT user_id, channel_id, muted, deafened FROM voice_sessions ORDER BY updated_at ASC",
  ).map((row) => ({
    userId: row.user_id,
    channelId: row.channel_id,
    muted: Boolean(row.muted),
    deafened: Boolean(row.deafened),
  }));

export const isCommunityMember = (communityId: string, userId: string): boolean =>
  Boolean(
    queryOne<{ ok: number }>(
      "SELECT 1 AS ok FROM community_members WHERE community_id = ? AND user_id = ?",
      [communityId, userId],
    ),
  );

export const communityMemberIds = (communityId: string): string[] =>
  query<{ user_id: string }>("SELECT user_id FROM community_members WHERE community_id = ?", [
    communityId,
  ]).map((row) => row.user_id);

export const canSeeCommunityPost = (communityId: string, userId: string): boolean =>
  isCommunityMember(communityId, userId) ||
  Boolean(
    queryOne<{ ok: number }>("SELECT 1 AS ok FROM communities WHERE id = ? AND owner_id = ?", [
      communityId,
      userId,
    ]),
  );

const POST_SELECT = `
  SELECT p.*, u.full_name AS author_name, c.name AS community_name,
    ru.full_name AS reshare_author, r.content AS reshare_content, r.image_url AS reshare_image,
    r.collection AS reshare_collection, r.community_id AS reshare_community_id,
    r.author_id AS reshare_author_id
  FROM posts p
  JOIN users u ON u.id = p.author_id
  LEFT JOIN communities c ON c.id = p.community_id
  LEFT JOIN posts r ON r.id = p.reshared_from
  LEFT JOIN users ru ON ru.id = r.author_id
`;

const mapPost = (row: PostRow, viewerId: string): PostDTO => {
  const reshareVisible =
    row.reshared_from &&
    row.reshare_author !== null &&
    row.reshare_content !== null &&
    (!row.reshare_community_id ||
      row.reshare_author_id === viewerId ||
      canSeeCommunityPost(row.reshare_community_id, viewerId));
  const comments = query<{ id: string; author_id: string; author_name: string; content: string; created_at: string }>(
    `SELECT pc.id, pc.author_id, u.full_name AS author_name, pc.content, pc.created_at
     FROM post_comments pc JOIN users u ON u.id = pc.author_id
     WHERE pc.post_id = ? ORDER BY pc.created_at ASC`,
    [row.id],
  ).map((comment) => ({
    id: comment.id,
    authorId: comment.author_id,
    authorName: comment.author_name,
    content: comment.content,
    createdAt: comment.created_at,
  }));
  return {
    id: row.id,
    authorId: row.author_id,
    authorName: row.author_name,
    communityId: row.community_id,
    communityName: row.community_name,
    collection: row.collection,
    content: row.content,
    imageUrl: row.image_url,
    linkUrl: row.link_url,
    reshareOf: reshareVisible
      ? {
          id: row.reshared_from as string,
          authorName: row.reshare_author as string,
          content: row.reshare_content as string,
          imageUrl: row.reshare_image ?? "",
          collection: row.reshare_collection ?? "General",
        }
      : null,
    likes: query<{ user_id: string }>(
      "SELECT user_id FROM post_likes WHERE post_id = ? ORDER BY created_at ASC",
      [row.id],
    ).map((like) => like.user_id),
    comments,
    createdAt: row.created_at,
  };
};

export const postVisibleTo = (postId: string, userId: string): boolean => {
  const row = queryOne<{ id: string; author_id: string; community_id: string | null }>(
    "SELECT id, author_id, community_id FROM posts WHERE id = ?",
    [postId],
  );
  if (!row) {
    return false;
  }
  if (row.community_id === null || row.author_id === userId) {
    return true;
  }
  return canSeeCommunityPost(row.community_id, userId);
};

export const loadPost = (postId: string, viewerId: string): PostDTO | null => {
  const row = queryOne<PostRow>(`${POST_SELECT} WHERE p.id = ?`, [postId]);
  return row ? mapPost(row, viewerId) : null;
};

export const listVisiblePosts = (viewerId: string): PostDTO[] =>
  query<PostRow>(
    `${POST_SELECT}
     WHERE p.community_id IS NULL
        OR p.author_id = ?
        OR p.community_id IN (SELECT community_id FROM community_members WHERE user_id = ?)
        OR p.community_id IN (SELECT id FROM communities WHERE owner_id = ?)
     ORDER BY p.created_at DESC`,
    [viewerId, viewerId, viewerId],
  ).map((row) => mapPost(row, viewerId));

export const buildState = (userId: string) => {
  const users = query<{ id: string; full_name: string; email: string; status: string; activity: string }>(
    "SELECT id, full_name, email, status, activity FROM users ORDER BY created_at ASC",
  ).map((row) => ({
    id: row.id,
    fullName: row.full_name,
    email: row.id === userId ? row.email : "",
    status: row.status,
    activity: row.activity ?? "",
  }));

  const serverRows = query<{
    id: string;
    name: string;
    color: string;
    owner_id: string;
    invite_code: string;
  }>(
    `SELECT s.id, s.name, s.color, s.owner_id, s.invite_code
     FROM servers s JOIN server_members sm ON sm.server_id = s.id
     WHERE sm.user_id = ? ORDER BY s.created_at ASC`,
    [userId],
  );
  const serverIds = serverRows.map((row) => row.id);
  const servers = serverRows.map((row) => ({
    id: row.id,
    name: row.name,
    color: row.color,
    ownerId: row.owner_id,
    memberIds: serverMemberIds(row.id),
    inviteCode: row.invite_code,
  }));

  const channels =
    serverIds.length === 0
      ? []
      : query<{
          id: string;
          server_id: string;
          name: string;
          type: string;
          description: string | null;
          max_participants: number;
          participant_count: number;
        }>(
          `SELECT c.id, c.server_id, c.name, c.type, c.description, c.max_participants,
             (SELECT COUNT(*) FROM voice_sessions v WHERE v.channel_id = c.id) AS participant_count
           FROM channels c
           WHERE c.server_id IN (${serverIds.map(() => "?").join(",")})
           ORDER BY c.created_at ASC`,
          serverIds,
        ).map((row) => ({
          id: row.id,
          serverId: row.server_id,
          name: row.name,
          type: row.type,
          ...(row.description ? { description: row.description } : {}),
          participantCount: Number(row.participant_count),
          maxParticipants: row.max_participants,
        }));

  const conversationRows = query<{
    id: string;
    name: string;
    type: string;
    last_message: string;
    last_message_time: string | null;
  }>(
    `SELECT c.id, c.name, c.type, c.last_message, c.last_message_time
     FROM conversations c JOIN conversation_participants cp ON cp.conversation_id = c.id
     WHERE cp.user_id = ? ORDER BY c.created_at DESC`,
    [userId],
  );
  const conversations = conversationRows.map((row) => {
    const participants = query<{ user_id: string; full_name: string }>(
      `SELECT cp.user_id, u.full_name FROM conversation_participants cp
       JOIN users u ON u.id = cp.user_id WHERE cp.conversation_id = ?`,
      [row.id],
    );
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      participantIds: participants.map((item) => item.user_id),
      participantNames: participants.map((item) => item.full_name),
      lastMessage: row.last_message,
      lastMessageTime: row.last_message_time,
    };
  });

  const messageRows = query<MessageRow>(
    `${MESSAGE_SELECT}
     WHERE m.channel_id IN (
         SELECT c.id FROM channels c JOIN server_members sm ON sm.server_id = c.server_id WHERE sm.user_id = ?
       )
       OR m.conversation_id IN (
         SELECT conversation_id FROM conversation_participants WHERE user_id = ?
       )
     ORDER BY m.created_at ASC`,
    [userId, userId],
  );
  const reactionRows = query<ReactionRow>(
    `SELECT mr.message_id, mr.emoji, mr.user_id FROM message_reactions mr
     JOIN messages m ON m.id = mr.message_id
     WHERE m.channel_id IN (
         SELECT c.id FROM channels c JOIN server_members sm ON sm.server_id = c.server_id WHERE sm.user_id = ?
       )
       OR m.conversation_id IN (
         SELECT conversation_id FROM conversation_participants WHERE user_id = ?
       )
     ORDER BY mr.created_at ASC`,
    [userId, userId],
  );
  const reactionsByMessage = new Map<string, ReactionRow[]>();
  for (const reaction of reactionRows) {
    const list = reactionsByMessage.get(reaction.message_id) ?? [];
    list.push(reaction);
    reactionsByMessage.set(reaction.message_id, list);
  }
  const messages = messageRows.map((row) => mapMessage(row, reactionsByMessage.get(row.id) ?? []));

  const friends = query<{
    id: string;
    requester_id: string;
    requester_name: string;
    target_id: string;
    target_name: string;
    status: string;
  }>(
    `SELECT f.id, f.requester_id, ru.full_name AS requester_name, f.target_id, tu.full_name AS target_name, f.status
     FROM friends f JOIN users ru ON ru.id = f.requester_id JOIN users tu ON tu.id = f.target_id
     WHERE f.requester_id = ? OR f.target_id = ? ORDER BY f.created_at ASC`,
    [userId, userId],
  ).map((row) => ({
    id: row.id,
    requesterId: row.requester_id,
    requesterName: row.requester_name,
    targetId: row.target_id,
    targetName: row.target_name,
    status: row.status,
  }));

  const meetings = query<{ id: string; title: string; starts_at: string; host_id: string }>(
    `SELECT DISTINCT m.id, m.title, m.starts_at, m.host_id FROM meetings m
     LEFT JOIN meeting_participants mp ON mp.meeting_id = m.id
     WHERE m.host_id = ? OR mp.user_id = ? ORDER BY m.created_at ASC`,
    [userId, userId],
  ).map((row) => ({
    id: row.id,
    title: row.title,
    startsAt: row.starts_at,
    hostId: row.host_id,
    participantIds: query<{ user_id: string }>(
      "SELECT user_id FROM meeting_participants WHERE meeting_id = ?",
      [row.id],
    ).map((item) => item.user_id),
    rsvps: query<{ user_id: string; response: string }>(
      "SELECT user_id, response FROM meeting_rsvps WHERE meeting_id = ? ORDER BY updated_at ASC",
      [row.id],
    ).map((item) => ({ userId: item.user_id, response: item.response })),
  }));

  const circles = query<{ id: string; name: string }>(
    "SELECT id, name FROM circles WHERE user_id = ? ORDER BY created_at ASC",
    [userId],
  ).map((row) => ({
    id: row.id,
    name: row.name,
    memberIds: query<{ user_id: string }>("SELECT user_id FROM circle_members WHERE circle_id = ?", [
      row.id,
    ]).map((item) => item.user_id),
  }));

  const communities = query<{ id: string; name: string; description: string; owner_id: string }>(
    "SELECT id, name, description, owner_id FROM communities ORDER BY created_at ASC",
  ).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    ownerId: row.owner_id,
    memberIds: communityMemberIds(row.id),
  }));

  const posts = listVisiblePosts(userId);

  const mutes = query<{ key: string }>("SELECT key FROM mutes WHERE user_id = ? ORDER BY created_at ASC", [
    userId,
  ]).map((row) => row.key);

  const lastRead: Record<string, string> = {};
  for (const row of query<{ key: string; at: string }>(
    "SELECT key, at FROM read_state WHERE user_id = ?",
    [userId],
  )) {
    lastRead[row.key] = row.at;
  }

  const ownVoice = queryOne<{ channel_id: string; muted: number; deafened: number }>(
    "SELECT channel_id, muted, deafened FROM voice_sessions WHERE user_id = ?",
    [userId],
  );
  const voice = ownVoice
    ? {
        channelId: ownVoice.channel_id,
        participantIds: query<{ user_id: string }>(
          "SELECT user_id FROM voice_sessions WHERE channel_id = ? ORDER BY updated_at ASC",
          [ownVoice.channel_id],
        ).map((row) => row.user_id),
        muted: Boolean(ownVoice.muted),
        deafened: Boolean(ownVoice.deafened),
      }
    : { channelId: null, participantIds: [], muted: false, deafened: false };

  return {
    currentUserId: userId,
    users,
    servers,
    channels,
    conversations,
    messages,
    friends,
    lastRead,
    voice,
    voiceSessions: listVoiceSessions(),
    meetings,
    circles,
    communities,
    posts,
    mutes,
    typing: {} as Record<string, string>,
  };
};
