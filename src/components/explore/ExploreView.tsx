import {
  Bell,
  BellOff,
  Check,
  Compass,
  Image as ImageIcon,
  Link2,
  Plus,
  Repeat2,
  Send,
  ThumbsUp,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { MAX_MESSAGE_LENGTH } from "../../data/shared";
import type { NewPostInput } from "../../data/localStore";
import type { Community, Post, User } from "../../types";
import { relativeTime } from "../../utils/date";

type ExploreTab = "feed" | "communities" | "collections" | "photos";

interface ExploreViewProps {
  currentUser: User;
  posts: Post[];
  communities: Community[];
  mutes: string[];
  onToggleMute: (key: string) => void;
  onCreateCommunity: (name: string, description: string) => Promise<void>;
  onJoinCommunity: (communityId: string) => void;
  onLeaveCommunity: (communityId: string) => void;
  onDeleteCommunity: (communityId: string) => void;
  onCreatePost: (input: NewPostInput) => Promise<{ ok: boolean; error?: string }>;
  onDeletePost: (postId: string) => void;
  onToggleLike: (postId: string) => void;
  onAddComment: (postId: string, content: string) => void;
  onDeleteComment: (postId: string, commentId: string) => void;
}

const collectionKey = (collection: string) => `collection:${collection}`;

export function ExploreView({
  currentUser,
  posts,
  communities,
  mutes,
  onToggleMute,
  onCreateCommunity,
  onJoinCommunity,
  onLeaveCommunity,
  onDeleteCommunity,
  onCreatePost,
  onDeletePost,
  onToggleLike,
  onAddComment,
  onDeleteComment,
}: ExploreViewProps) {
  const [tab, setTab] = useState<ExploreTab>("feed");
  const [communityFilter, setCommunityFilter] = useState<string>("all");
  const [collectionFilter, setCollectionFilter] = useState<string | null>(null);
  const [showMuted, setShowMuted] = useState(false);
  const [content, setContent] = useState("");
  const [collection, setCollection] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [postCommunity, setPostCommunity] = useState("");
  const [reshareOf, setReshareOf] = useState<Post | null>(null);
  const [composerError, setComposerError] = useState("");
  const [newCommunity, setNewCommunity] = useState("");
  const [newCommunityDesc, setNewCommunityDesc] = useState("");

  const joinedCommunities = communities.filter((item) => item.memberIds.includes(currentUser.id));
  const isMuted = (key: string) => mutes.includes(key);

  const collections = useMemo(() => {
    const map = new Map<string, { name: string; count: number; images: number }>();
    for (const post of posts) {
      if (post.communityId && !joinedCommunities.some((item) => item.id === post.communityId) && post.authorId !== currentUser.id) {
        continue;
      }
      const entry = map.get(post.collection) ?? { name: post.collection, count: 0, images: 0 };
      entry.count += 1;
      if (post.imageUrl || post.reshareOf?.imageUrl) {
        entry.images += 1;
      }
      map.set(post.collection, entry);
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [posts, joinedCommunities, currentUser.id]);

  const visiblePosts = useMemo(() => {
    return posts.filter((post) => {
      if (communityFilter !== "all") {
        if (communityFilter === "public") {
          if (post.communityId !== null) {
            return false;
          }
        } else if (post.communityId !== communityFilter) {
          return false;
        }
      }
      if (collectionFilter && post.collection !== collectionFilter) {
        return false;
      }
      if (tab === "photos" && !post.imageUrl) {
        return false;
      }
      if (!showMuted && mutes.includes(collectionKey(post.collection)) && collectionFilter !== post.collection) {
        return false;
      }
      return true;
    });
  }, [posts, communityFilter, collectionFilter, tab, showMuted, mutes]);

  const submitPost = async (event: FormEvent) => {
    event.preventDefault();
    setComposerError("");
    const input: NewPostInput = {
      content: content.trim(),
      collection: collection.trim() || "General",
      communityId: postCommunity || null,
      imageUrl: imageUrl.trim(),
      linkUrl: linkUrl.trim(),
      reshareOfId: reshareOf?.id ?? null,
    };
    if (!input.content && !input.imageUrl && !input.linkUrl && !input.reshareOfId) {
      setComposerError("Write something, add a link, or reshare a post.");
      return;
    }
    const result = await onCreatePost(input);
    if (!result.ok) {
      setComposerError(result.error ?? "Could not publish the post.");
      return;
    }
    setContent("");
    setImageUrl("");
    setLinkUrl("");
    setReshareOf(null);
  };

  const startReshare = (post: Post) => {
    setReshareOf(post);
    setComposerError("");
    document.getElementById("post-composer")?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const openCollection = (name: string) => {
    setCollectionFilter(name);
    setTab("feed");
  };

  const submitCommunity = async (event: FormEvent) => {
    event.preventDefault();
    if (!newCommunity.trim()) {
      return;
    }
    await onCreateCommunity(newCommunity.trim(), newCommunityDesc.trim());
    setNewCommunity("");
    setNewCommunityDesc("");
  };

  const tabs: { id: ExploreTab; label: string }[] = [
    { id: "feed", label: "Feed" },
    { id: "communities", label: "Communities" },
    { id: "collections", label: "Collections" },
    { id: "photos", label: "Photos" },
  ];

  return (
    <section className="explore-view" aria-labelledby="explore-heading">
      <header className="chat-header">
        <div className="chat-heading-group">
          <Compass aria-hidden="true" size={20} />
          <h1 id="explore-heading">Explore</h1>
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="Explore views">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? "selected" : ""}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="explore-scroll">
        {tab === "feed" && (
          <>
            <form id="post-composer" className="post-composer" onSubmit={submitPost}>
              <label className="sr-only" htmlFor="post-content">
                Write a post
              </label>
              <textarea
                id="post-content"
                value={content}
                onChange={(event) => setContent(event.target.value.slice(0, MAX_MESSAGE_LENGTH))}
                rows={3}
                maxLength={MAX_MESSAGE_LENGTH}
                placeholder={`Share something, ${currentUser.fullName.split(" ")[0]}`}
              />
              {reshareOf && (
                <div className="reshare-note">
                  <Repeat2 aria-hidden="true" size={14} />
                  <span>
                    Resharing <strong>{reshareOf.authorName}</strong>: {reshareOf.content || "photo"}
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Cancel reshare"
                    onClick={() => setReshareOf(null)}
                  >
                    <X aria-hidden="true" size={14} />
                  </button>
                </div>
              )}
              <div className="post-composer-row">
                <label>
                  Collection
                  <input
                    value={collection}
                    onChange={(event) => setCollection(event.target.value.slice(0, 40))}
                    placeholder="General"
                  />
                </label>
                <label>
                  Post to
                  <select value={postCommunity} onChange={(event) => setPostCommunity(event.target.value)}>
                    <option value="">Public feed</option>
                    {joinedCommunities.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="post-composer-row">
                <label>
                  <ImageIcon aria-hidden="true" size={13} /> Image link
                  <input
                    value={imageUrl}
                    onChange={(event) => setImageUrl(event.target.value)}
                    placeholder="https://"
                    inputMode="url"
                  />
                </label>
                <label>
                  <Link2 aria-hidden="true" size={13} /> Link
                  <input
                    value={linkUrl}
                    onChange={(event) => setLinkUrl(event.target.value)}
                    placeholder="https://"
                    inputMode="url"
                  />
                </label>
              </div>
              {composerError && (
                <p className="auth-error" role="alert">
                  {composerError}
                </p>
              )}
              <button type="submit" className="post-submit">
                <Send aria-hidden="true" size={15} />
                {reshareOf ? "Reshare" : "Post"}
              </button>
            </form>

            <div className="explore-filters">
              <label>
                <span className="sr-only">Filter by community</span>
                <select value={communityFilter} onChange={(event) => setCommunityFilter(event.target.value)}>
                  <option value="all">All posts</option>
                  <option value="public">Public feed</option>
                  {communities.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.memberIds.includes(currentUser.id) ? "" : " (not joined)"}
                    </option>
                  ))}
                </select>
              </label>
              {collectionFilter && (
                <button type="button" className="chip-button" onClick={() => setCollectionFilter(null)}>
                  Collection: {collectionFilter} <X aria-hidden="true" size={12} />
                </button>
              )}
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={showMuted}
                  onChange={(event) => setShowMuted(event.target.checked)}
                />
                Show muted collections
              </label>
            </div>

            {visiblePosts.length === 0 ? (
              <p className="empty-note explore-empty">No posts yet. Write the first one.</p>
            ) : (
              visiblePosts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  currentUser={currentUser}
                  muted={isMuted(collectionKey(post.collection))}
                  onToggleMute={() => onToggleMute(collectionKey(post.collection))}
                  onReshare={() => startReshare(post)}
                  onToggleLike={() => onToggleLike(post.id)}
                  onDelete={() => onDeletePost(post.id)}
                  onAddComment={(text) => onAddComment(post.id, text)}
                  onDeleteComment={(commentId) => onDeleteComment(post.id, commentId)}
                />
              ))
            )}
          </>
        )}

        {tab === "communities" && (
          <div className="community-list">
            <form className="community-form" onSubmit={submitCommunity}>
              <h2>Start a community</h2>
              <label>
                Name
                <input
                  value={newCommunity}
                  onChange={(event) => setNewCommunity(event.target.value.slice(0, 60))}
                  placeholder="Community name"
                />
              </label>
              <label>
                Description
                <input
                  value={newCommunityDesc}
                  onChange={(event) => setNewCommunityDesc(event.target.value.slice(0, 300))}
                  placeholder="What is it about?"
                />
              </label>
              <button type="submit" disabled={!newCommunity.trim()}>
                <Plus aria-hidden="true" size={15} />
                Create community
              </button>
            </form>

            {communities.length === 0 ? (
              <p className="empty-note">No communities yet. Start the first one.</p>
            ) : (
              communities.map((community) => {
                const joined = community.memberIds.includes(currentUser.id);
                const isOwner = community.ownerId === currentUser.id;
                const postCount = posts.filter((post) => post.communityId === community.id).length;
                return (
                  <article key={community.id} className="community-card">
                    <div className="community-copy">
                      <strong>{community.name}</strong>
                      {community.description && <span>{community.description}</span>}
                      <span className="community-meta">
                        <Users aria-hidden="true" size={13} /> {community.memberIds.length}{" "}
                        {community.memberIds.length === 1 ? "member" : "members"} · {postCount}{" "}
                        {postCount === 1 ? "post" : "posts"}
                      </span>
                    </div>
                    <div className="community-actions">
                      {joined ? (
                        <>
                          <button
                            type="button"
                            className="chip-button"
                            onClick={() => {
                              setCommunityFilter(community.id);
                              setTab("feed");
                            }}
                          >
                            Open feed
                          </button>
                          {isOwner ? (
                            <button
                              type="button"
                              className="chip-button danger"
                              onClick={() => onDeleteCommunity(community.id)}
                            >
                              Delete
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="chip-button"
                              onClick={() => onLeaveCommunity(community.id)}
                            >
                              Leave
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          className="chip-button"
                          onClick={() => onJoinCommunity(community.id)}
                        >
                          Join
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {tab === "collections" && (
          <div className="collection-list">
            <p className="empty-note">
              Collections group posts by topic. Mute one to hide it from your feed and photos.
            </p>
            {collections.length === 0 ? (
              <p className="empty-note">No collections yet.</p>
            ) : (
              collections.map((item) => {
                const muted = isMuted(collectionKey(item.name));
                return (
                  <div key={item.name} className="collection-row">
                    <button type="button" className="collection-open" onClick={() => openCollection(item.name)}>
                      <strong>{item.name}</strong>
                      <span>
                        {item.count} {item.count === 1 ? "post" : "posts"} · {item.images} photos
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`icon-button ${muted ? "danger" : ""}`}
                      aria-label={muted ? `Unmute collection ${item.name}` : `Mute collection ${item.name}`}
                      aria-pressed={muted}
                      onClick={() => onToggleMute(collectionKey(item.name))}
                    >
                      {muted ? <BellOff aria-hidden="true" size={16} /> : <Bell aria-hidden="true" size={16} />}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === "photos" && (
          <div className="photo-albums">
            {visiblePosts.length === 0 ? (
              <p className="empty-note">No photos yet. Add an image link to a post.</p>
            ) : (
              <div className="photo-grid">
                {visiblePosts.map((post) => (
                  <figure key={post.id} className="photo-tile">
                    <img src={post.imageUrl} alt={`Photo from ${post.authorName}`} loading="lazy" />
                    <figcaption>
                      {post.collection} · {post.authorName}
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function PostCard({
  post,
  currentUser,
  muted,
  onToggleMute,
  onReshare,
  onToggleLike,
  onDelete,
  onAddComment,
  onDeleteComment,
}: {
  post: Post;
  currentUser: User;
  muted: boolean;
  onToggleMute: () => void;
  onReshare: () => void;
  onToggleLike: () => void;
  onDelete: () => void;
  onAddComment: (content: string) => void;
  onDeleteComment: (commentId: string) => void;
}) {
  const [comment, setComment] = useState("");
  const liked = post.likes.includes(currentUser.id);
  const isMine = post.authorId === currentUser.id;

  return (
    <article className="post-card" aria-label={`Post by ${post.authorName}`}>
      <header className="post-head">
        <span className="avatar" aria-hidden="true">
          {post.authorName.charAt(0).toUpperCase()}
        </span>
        <div className="post-head-copy">
          <strong>{post.authorName}</strong>
          <span>
            {relativeTime(post.createdAt)} · {post.collection}
            {post.communityName ? ` · ${post.communityName}` : " · Public"}
          </span>
        </div>
        <button
          type="button"
          className={`icon-button ${muted ? "danger" : ""}`}
          aria-label={muted ? `Unmute collection ${post.collection}` : `Mute collection ${post.collection}`}
          aria-pressed={muted}
          onClick={onToggleMute}
        >
          {muted ? <BellOff aria-hidden="true" size={15} /> : <Bell aria-hidden="true" size={15} />}
        </button>
        {isMine && (
          <button type="button" className="icon-button" aria-label="Delete post" onClick={onDelete}>
            <Trash2 aria-hidden="true" size={15} />
          </button>
        )}
      </header>

      {post.content && <p className="post-content">{post.content}</p>}
      {post.imageUrl && (
        <img className="post-image" src={post.imageUrl} alt={`Photo from ${post.authorName}`} loading="lazy" />
      )}
      {post.linkUrl && (
        <a className="post-link" href={post.linkUrl} target="_blank" rel="noreferrer noopener">
          <Link2 aria-hidden="true" size={14} />
          {post.linkUrl}
        </a>
      )}
      {post.reshareOf && (
        <div className="reshare-card">
          <span className="reshare-author">
            <Repeat2 aria-hidden="true" size={13} /> {post.reshareOf.authorName} · {post.reshareOf.collection}
          </span>
          {post.reshareOf.content && <p>{post.reshareOf.content}</p>}
          {post.reshareOf.imageUrl && (
            <img src={post.reshareOf.imageUrl} alt={`Reshared photo from ${post.reshareOf.authorName}`} loading="lazy" />
          )}
        </div>
      )}

      <div className="post-actions">
        <button
          type="button"
          className={`chip-button ${liked ? "active" : ""}`}
          aria-pressed={liked}
          aria-label={`+1, ${post.likes.length} ${post.likes.length === 1 ? "person" : "people"}`}
          onClick={onToggleLike}
        >
          <ThumbsUp aria-hidden="true" size={14} />
          +1 {post.likes.length > 0 ? post.likes.length : ""}
        </button>
        <button type="button" className="chip-button" onClick={onReshare}>
          <Repeat2 aria-hidden="true" size={14} />
          Reshare
        </button>
        {liked && (
          <span className="post-liked-note">
            <Check aria-hidden="true" size={13} /> You +1'd this
          </span>
        )}
      </div>

      <div className="post-comments">
        {post.comments.map((item) => (
          <p key={item.id} className="post-comment">
            <strong>{item.authorName}</strong> {item.content}
            {(item.authorId === currentUser.id || isMine) && (
              <button
                type="button"
                className="comment-delete"
                aria-label={`Delete comment by ${item.authorName}`}
                onClick={() => onDeleteComment(item.id)}
              >
                <X aria-hidden="true" size={12} />
              </button>
            )}
          </p>
        ))}
        <form
          className="comment-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!comment.trim()) {
              return;
            }
            onAddComment(comment);
            setComment("");
          }}
        >
          <label className="sr-only" htmlFor={`comment-${post.id}`}>
            Comment on {post.authorName}'s post
          </label>
          <input
            id={`comment-${post.id}`}
            value={comment}
            onChange={(event) => setComment(event.target.value.slice(0, 1000))}
            placeholder="Add a comment"
          />
          <button type="submit" disabled={!comment.trim()} aria-label="Send comment">
            <Send aria-hidden="true" size={14} />
          </button>
        </form>
      </div>
    </article>
  );
}
