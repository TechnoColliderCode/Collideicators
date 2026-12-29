import {
  Copy,
  Hand,
  LogOut,
  Mic,
  MicOff,
  MonitorUp,
  TriangleAlert,
  Video,
  VideoOff,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { RemotePeer } from "../../data/rtc";
import type { User, VoiceRoomSession } from "../../types";
import { RemoteAudio, StreamVideo } from "./StreamVideo";

interface CallPanelProps {
  title: string;
  participants: User[];
  currentUserId: string;
  muted: boolean;
  cameraOn: boolean;
  sharing: boolean;
  speaking: boolean;
  mediaError: string | null;
  cameraStream: MediaStream | null;
  screenStream: MediaStream | null;
  remotePeers: RemotePeer[];
  voiceSessions: VoiceRoomSession[];
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onToggleScreen: () => void;
  onEnd: () => void;
}

const formatDuration = (totalSeconds: number) => {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
};

/** Detects if a remote stream has sound, so their tile can show "Speaking" like ColliderTalk. */
function useIsSpeaking(stream: MediaStream | null, enabled: boolean) {
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (!stream || !enabled) {
      setSpeaking(false);
      return undefined;
    }
    const track = stream.getAudioTracks()[0];
    if (!track || typeof AudioContext === "undefined") {
      setSpeaking(false);
      return undefined;
    }

    let context: AudioContext;
    try {
      context = new AudioContext();
    } catch {
      setSpeaking(false);
      return undefined;
    }

    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    const source = context.createMediaStreamSource(new MediaStream([track]));
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);

    let frame = 0;
    let lastLoud = 0;
    let loud = false;
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let index = 0; index < data.length; index += 1) {
        const value = (data[index] - 128) / 128;
        sum += value * value;
      }
      const rms = Math.sqrt(sum / data.length);
      const now = performance.now();
      if (rms > 0.035) {
        lastLoud = now;
      }
      const next = now - lastLoud < 350;
      if (next !== loud) {
        loud = next;
        setSpeaking(next);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      void context.close().catch(() => undefined);
    };
  }, [stream, enabled]);

  return speaking;
}

interface PersonTileProps {
  name: string;
  isMe: boolean;
  status: User["status"];
  activity: string;
  muted: boolean;
  speaking: boolean;
  videoStream: MediaStream | null;
  videoMuted: boolean;
  videoLabel: string;
  audioStream?: MediaStream | null;
  presenting?: boolean;
  handRaised?: boolean;
  badge?: string;
}

/**
 * Person tile in the ColliderTalk style: round avatar with a state ring, name,
 * "Speaking / Muted / Online" line, status message, mode and mute icon.
 */
function PersonTile({
  name,
  isMe,
  status,
  activity,
  muted,
  speaking,
  videoStream,
  videoMuted,
  videoLabel,
  audioStream,
  presenting,
  handRaised,
  badge,
}: PersonTileProps) {
  const initial = name.charAt(0).toUpperCase() || "?";
  const modeLabel = status === "idle" ? "Idle" : status === "dnd" ? "Do not disturb" : "";
  const statusMessage = activity ? `Playing ${activity}` : "";
  const nameText = `${name}${isMe ? " (you)" : ""}${badge ? ` (${badge})` : ""}`;
  const stateClass = speaking ? "talking" : muted ? "muted" : "";

  if (videoStream) {
    return (
      <div
        className={`ct-tile ct-camera ${stateClass} ${presenting ? "presenting" : ""}`}
        aria-label={`${nameText}, ${speaking ? "speaking" : muted ? "muted" : "online"}`}
      >
        {statusMessage && <div className="ct-marquee">{statusMessage}</div>}
        <StreamVideo stream={videoStream} className="ct-video" label={videoLabel} muted={videoMuted} />
        <div className={`ct-name ct-camera-name ${isMe ? "me" : ""}`}>
          {nameText}
          {handRaised && <Hand aria-hidden="true" size={13} className="hand-icon" />}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`ct-tile ${stateClass} ${presenting ? "presenting" : ""}`}
      aria-label={`${nameText}, ${speaking ? "speaking" : muted ? "muted" : "online"}`}
    >
      {audioStream && <RemoteAudio stream={audioStream} />}
      <div className={`ct-avatar ${stateClass}`} aria-hidden="true">
        {initial}
      </div>
      <div className={`ct-name ${isMe ? "me" : ""}`}>
        {nameText}
        {handRaised && <Hand aria-hidden="true" size={13} className="hand-icon" />}
      </div>
      <div className={`ct-status ${stateClass}`}>
        {speaking ? "Speaking" : muted ? "Muted" : "Online"}
      </div>
      {statusMessage && <div className="ct-message">{statusMessage}</div>}
      {modeLabel && <div className="ct-mode">{modeLabel}</div>}
      {muted && (
        <div className="ct-mute-icon" aria-hidden="true">
          <MicOff size={14} />
        </div>
      )}
    </div>
  );
}

function RemotePersonTile({
  user,
  peer,
  voiceSessions,
}: {
  user: User;
  peer: RemotePeer | undefined;
  voiceSessions: VoiceRoomSession[];
}) {
  const stream = peer?.stream ?? null;
  const session = voiceSessions.find((item) => item.userId === user.id);
  const muted = Boolean(peer?.muted || session?.muted);
  const speaking = useIsSpeaking(stream, Boolean(stream) && !muted);
  const videoLive = Boolean(stream && (peer?.cameraOn || peer?.screenOn));

  return (
    <PersonTile
      name={user.fullName}
      isMe={false}
      status={user.status}
      activity={user.activity ?? ""}
      muted={muted}
      speaking={speaking}
      videoStream={videoLive ? stream : null}
      videoMuted={false}
      videoLabel={`${user.fullName}'s ${peer?.screenOn ? "shared screen" : "camera"}`}
      audioStream={stream}
      badge={peer?.screenOn ? "presenting" : undefined}
    />
  );
}

/** Google Meet styled voice room stage with tiles and a bottom control bar. */
export function CallPanel({
  title,
  participants,
  currentUserId,
  muted,
  cameraOn,
  sharing,
  speaking,
  mediaError,
  cameraStream,
  screenStream,
  remotePeers,
  voiceSessions,
  onToggleMute,
  onToggleCamera,
  onToggleScreen,
  onEnd,
}: CallPanelProps) {
  const [handRaised, setHandRaised] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const meetingCode = `col-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "call"}`;

  const copyLink = () => {
    void navigator.clipboard
      ?.writeText(`https://collideicator.app/${meetingCode}`)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => undefined);
  };

  const others = participants.filter((user) => user.id !== currentUserId);
  const me = participants.find((user) => user.id === currentUserId);
  const cameraLive = cameraOn && Boolean(cameraStream);

  return (
    <section className="call-panel meet-panel" aria-labelledby="call-heading">
      <header className="meet-header">
        <div className="meet-header-copy">
          <h1 id="call-heading">{title}</h1>
          <p>
            {others.length + 1} in call · {formatDuration(elapsed)}
          </p>
        </div>
        <button
          type="button"
          className="meet-link"
          onClick={copyLink}
          aria-label={`Copy meeting link ${meetingCode}`}
        >
          <Copy aria-hidden="true" size={14} />
          {copied ? "Copied" : meetingCode}
        </button>
      </header>

      <div className="call-stage meet-grid" aria-label="Participants">
        {sharing && me && (
          <PersonTile
            name={me.fullName}
            isMe
            status={me.status}
            activity={me.activity ?? ""}
            muted={muted}
            speaking={speaking}
            videoStream={screenStream}
            videoMuted
            videoLabel="Your shared screen"
            presenting
            badge="presenting"
          />
        )}

        {me && (
          <PersonTile
            name={me.fullName}
            isMe
            status={me.status}
            activity={me.activity ?? ""}
            muted={muted}
            speaking={speaking}
            videoStream={cameraLive ? cameraStream : null}
            videoMuted
            videoLabel="Your camera"
            handRaised={handRaised}
          />
        )}

        {others.map((user) => (
          <RemotePersonTile
            key={user.id}
            user={user}
            peer={remotePeers.find((item) => item.userId === user.id)}
            voiceSessions={voiceSessions}
          />
        ))}
      </div>

      {mediaError && (
        <p className="media-warning" role="alert">
          <TriangleAlert aria-hidden="true" size={15} />
          {mediaError}
        </p>
      )}

      <div className="call-controls" aria-label="Call controls">
        <div className="meet-control">
          <button
            type="button"
            className={`meet-control-btn ${muted ? "danger" : ""}`}
            aria-label={muted ? "Turn microphone on" : "Turn microphone off"}
            aria-pressed={!muted}
            onClick={onToggleMute}
          >
            {muted ? <MicOff aria-hidden="true" size={20} /> : <Mic aria-hidden="true" size={20} />}
          </button>
          <span aria-hidden="true">{muted ? "Unmute" : "Mute"}</span>
        </div>
        <div className="meet-control">
          <button
            type="button"
            className={`meet-control-btn ${cameraOn ? "" : "danger"}`}
            aria-label={cameraOn ? "Turn camera off" : "Turn camera on"}
            aria-pressed={!cameraOn}
            onClick={onToggleCamera}
          >
            {cameraOn ? <Video aria-hidden="true" size={20} /> : <VideoOff aria-hidden="true" size={20} />}
          </button>
          <span aria-hidden="true">{cameraOn ? "Camera" : "Camera off"}</span>
        </div>
        <div className="meet-control">
          <button
            type="button"
            className={`meet-control-btn ${sharing ? "active-tool" : ""}`}
            aria-label={sharing ? "Stop sharing screen" : "Share screen"}
            aria-pressed={sharing}
            onClick={onToggleScreen}
          >
            <MonitorUp aria-hidden="true" size={20} />
          </button>
          <span aria-hidden="true">{sharing ? "Stop" : "Present"}</span>
        </div>
        <div className="meet-control">
          <button
            type="button"
            className={`meet-control-btn ${handRaised ? "active-tool" : ""}`}
            aria-label={handRaised ? "Lower hand" : "Raise hand"}
            aria-pressed={handRaised}
            onClick={() => setHandRaised((value) => !value)}
          >
            <Hand aria-hidden="true" size={20} />
          </button>
          <span aria-hidden="true">{handRaised ? "Lower hand" : "Raise hand"}</span>
        </div>
        <button type="button" className="end-call" onClick={onEnd}>
          <LogOut aria-hidden="true" size={18} />
          Leave call
        </button>
      </div>
    </section>
  );
}
