import { apiGet, callSignaling } from "./localStore";
import type { CallEvent } from "./localStore";
import { mediaStore } from "./media";

export type CallRoomKind = "channel" | "conversation" | "meeting";

export const callRoomKey = (kind: CallRoomKind, id: string) => `${kind}:${id}`;

export const parseCallRoomKey = (key: string): { kind: CallRoomKind; id: string } | null => {
  const index = key.indexOf(":");
  if (index < 0) {
    return null;
  }
  const kind = key.slice(0, index);
  const id = key.slice(index + 1);
  if (kind !== "channel" && kind !== "conversation" && kind !== "meeting") {
    return null;
  }
  return { kind, id };
};

export interface RemotePeer {
  sessionId: string;
  userId: string;
  stream: MediaStream | null;
  cameraOn: boolean;
  screenOn: boolean;
  muted: boolean;
  connected: boolean;
}

export interface CallSnapshot {
  room: string | null;
  status: "idle" | "joining" | "connected" | "error";
  selfSessionId: string | null;
  peers: RemotePeer[];
  error: string | null;
}

interface PeerInfo {
  sessionId: string;
  userId: string;
}

interface SignalData {
  description?: { type: RTCSdpType; sdp: string };
  candidate?: RTCIceCandidateInit;
}

interface CallStateMessage {
  cameraOn?: boolean;
  screenOn?: boolean;
  muted?: boolean;
}

interface PeerRecord {
  sessionId: string;
  userId: string;
  pc: RTCPeerConnection;
  audioSender: RTCRtpSender;
  videoSender: RTCRtpSender;
  stream: MediaStream;
  cameraOn: boolean;
  screenOn: boolean;
  muted: boolean;
  connected: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  remoteDescriptionSet: boolean;
}

const listeners = new Set<() => void>();

let snapshot: CallSnapshot = {
  room: null,
  status: "idle",
  selfSessionId: null,
  peers: [],
  error: null,
};

const notify = () => {
  listeners.forEach((listener) => listener());
};

const setSnapshot = (patch: Partial<CallSnapshot>) => {
  snapshot = { ...snapshot, ...patch };
  notify();
};

const peers = new Map<string, PeerRecord>();
let currentRoom: string | null = null;
let iceServers: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
let unsubscribeSignaling: (() => void) | null = null;
let unsubscribeMedia: (() => void) | null = null;
let joinToken = 0;
let lastAudioTrack: MediaStreamTrack | null = null;
let lastVideoTrack: MediaStreamTrack | null = null;
let lastSentState: { cameraOn: boolean; screenOn: boolean; muted: boolean } | null = null;

const currentMediaState = () => {
  const media = mediaStore.getSnapshot();
  return {
    muted: !media.micEnabled,
    cameraOn: media.cameraEnabled && Boolean(mediaStore.getCameraStream()?.active),
    screenOn: media.screen === "live" && Boolean(mediaStore.getScreenStream()?.active),
  };
};

const activeAudioTrack = (): MediaStreamTrack | null =>
  mediaStore.getMicStream()?.getAudioTracks()[0] ?? null;

const activeVideoTrack = (): MediaStreamTrack | null => {
  const media = mediaStore.getSnapshot();
  if (media.screen === "live") {
    const screenTrack = mediaStore.getScreenStream()?.getVideoTracks()[0];
    if (screenTrack) {
      return screenTrack;
    }
  }
  if (media.cameraEnabled) {
    const cameraTrack = mediaStore.getCameraStream()?.getVideoTracks()[0];
    if (cameraTrack) {
      return cameraTrack;
    }
  }
  return null;
};

const publishPeers = () => {
  setSnapshot({
    peers: [...peers.values()].map((record) => ({
      sessionId: record.sessionId,
      userId: record.userId,
      stream: record.stream,
      cameraOn: record.cameraOn,
      screenOn: record.screenOn,
      muted: record.muted,
      connected: record.connected,
    })),
  });
};

const announceState = () => {
  const state = currentMediaState();
  if (
    lastSentState &&
    lastSentState.cameraOn === state.cameraOn &&
    lastSentState.screenOn === state.screenOn &&
    lastSentState.muted === state.muted
  ) {
    return;
  }
  lastSentState = state;
  callSignaling.send({ op: "call:state", state });
};

const applyTracksToPeer = (record: PeerRecord) => {
  const audio = activeAudioTrack();
  const video = activeVideoTrack();
  record.audioSender.replaceTrack(audio).catch(() => undefined);
  record.videoSender.replaceTrack(video).catch(() => undefined);
};

const syncMedia = () => {
  const audio = activeAudioTrack();
  const video = activeVideoTrack();
  if (audio !== lastAudioTrack || video !== lastVideoTrack) {
    lastAudioTrack = audio;
    lastVideoTrack = video;
    for (const record of peers.values()) {
      applyTracksToPeer(record);
    }
  }
  announceState();
};

const sendDescription = (record: PeerRecord) => {
  const description = record.pc.localDescription;
  if (!description?.sdp) {
    return;
  }
  callSignaling.send({
    op: "call:signal",
    to: record.sessionId,
    data: {
      description: {
        type: description.type,
        sdp: description.sdp,
      },
    },
  });
};

const removePeer = (sessionId: string) => {
  const record = peers.get(sessionId);
  if (!record) {
    return;
  }
  peers.delete(sessionId);
  record.pc.onicecandidate = null;
  record.pc.ontrack = null;
  record.pc.onconnectionstatechange = null;
  record.pc.close();
  publishPeers();
};

const createPeer = (sessionId: string, userId: string, initiator: boolean): PeerRecord => {
  const audioTransceiver = (pc: RTCPeerConnection) =>
    pc.addTransceiver("audio", { direction: "sendrecv" });
  const pc = new RTCPeerConnection({ iceServers });
  const audio = audioTransceiver(pc);
  const video = pc.addTransceiver("video", { direction: "sendrecv" });
  const stream = new MediaStream();
  const record: PeerRecord = {
    sessionId,
    userId,
    pc,
    audioSender: audio.sender,
    videoSender: video.sender,
    stream,
    cameraOn: false,
    screenOn: false,
    muted: false,
    connected: false,
    pendingCandidates: [],
    remoteDescriptionSet: false,
  };
  peers.set(sessionId, record);

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      callSignaling.send({
        op: "call:signal",
        to: sessionId,
        data: { candidate: event.candidate.toJSON() },
      });
    }
  };

  pc.ontrack = (event) => {
    if (!record.stream.getTracks().includes(event.track)) {
      record.stream.addTrack(event.track);
    }
    publishPeers();
  };

  pc.onconnectionstatechange = () => {
    record.connected = pc.connectionState === "connected";
    publishPeers();
  };

  applyTracksToPeer(record);
  publishPeers();

  if (initiator) {
    void (async () => {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendDescription(record);
      } catch (error) {
        console.warn("Could not create the call offer:", error);
      }
    })();
  }

  return record;
};

const handleSignal = async (from: string, userId: string, rawData: unknown) => {
  const data = (rawData ?? {}) as SignalData;
  let record = peers.get(from);
  if (!record) {
    if (!data.description) {
      return;
    }
    record = createPeer(from, userId, false);
  }
  const pc = record.pc;
  try {
    if (data.description) {
      if (data.description.type !== "offer" && data.description.type !== "answer") {
        return;
      }
      await pc.setRemoteDescription({ type: data.description.type, sdp: data.description.sdp });
      record.remoteDescriptionSet = true;
      for (const candidate of record.pendingCandidates.splice(0)) {
        await pc.addIceCandidate(candidate).catch(() => undefined);
      }
      if (data.description.type === "offer") {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendDescription(record);
      }
    } else if (data.candidate) {
      if (record.remoteDescriptionSet) {
        await pc.addIceCandidate(data.candidate).catch(() => undefined);
      } else {
        record.pendingCandidates.push(data.candidate);
      }
    }
  } catch (error) {
    console.warn("Call signal failed:", error);
  }
};

const handleCallEvent = (event: CallEvent) => {
  switch (event.type) {
    case "call:peers": {
      const self = typeof event.self === "string" ? event.self : null;
      const list = Array.isArray(event.peers) ? (event.peers as PeerInfo[]) : [];
      setSnapshot({ selfSessionId: self, status: "connected" });
      for (const peer of list) {
        if (peer?.sessionId && peer.userId && !peers.has(peer.sessionId)) {
          createPeer(peer.sessionId, peer.userId, true);
        }
      }
      syncMedia();
      return;
    }
    case "call:peer-joined": {
      const peer = event.peer as PeerInfo | undefined;
      if (peer?.sessionId && peer.userId && !peers.has(peer.sessionId)) {
        createPeer(peer.sessionId, peer.userId, false);
        syncMedia();
      }
      return;
    }
    case "call:signal": {
      const from = typeof event.from === "string" ? event.from : "";
      const userId = typeof event.userId === "string" ? event.userId : "";
      if (from && userId) {
        void handleSignal(from, userId, event.data);
      }
      return;
    }
    case "call:state": {
      const from = typeof event.from === "string" ? event.from : "";
      const record = peers.get(from);
      const state = (event.state ?? {}) as CallStateMessage;
      if (record) {
        record.cameraOn = Boolean(state.cameraOn);
        record.screenOn = Boolean(state.screenOn);
        record.muted = Boolean(state.muted);
        publishPeers();
      }
      return;
    }
    case "call:peer-left": {
      const sessionId = typeof event.sessionId === "string" ? event.sessionId : "";
      if (sessionId) {
        removePeer(sessionId);
      }
      return;
    }
    case "call:error": {
      setSnapshot({
        status: "error",
        error: typeof event.error === "string" ? event.error : "Could not join the call.",
      });
      return;
    }
    default:
      return;
  }
};

const closeAllPeers = () => {
  for (const record of peers.values()) {
    record.pc.onicecandidate = null;
    record.pc.ontrack = null;
    record.pc.onconnectionstatechange = null;
    record.pc.close();
  }
  peers.clear();
};

const stopCall = (tellServer: boolean) => {
  joinToken += 1;
  if (tellServer && currentRoom) {
    callSignaling.send({ op: "call:leave" });
  }
  unsubscribeSignaling?.();
  unsubscribeSignaling = null;
  unsubscribeMedia?.();
  unsubscribeMedia = null;
  closeAllPeers();
  currentRoom = null;
  lastAudioTrack = null;
  lastVideoTrack = null;
  lastSentState = null;
  if (snapshot.status !== "idle" || snapshot.room !== null || snapshot.peers.length > 0) {
    setSnapshot({ room: null, status: "idle", selfSessionId: null, peers: [], error: null });
  }
};

const join = async (room: string, options: { video: boolean }): Promise<void> => {
  if (currentRoom === room && (snapshot.status === "joining" || snapshot.status === "connected")) {
    if (options.video) {
      void mediaStore.ensureCamera();
    }
    return;
  }

  if (currentRoom) {
    stopCall(true);
  }
  const token = ++joinToken;
  currentRoom = room;
  lastAudioTrack = null;
  lastVideoTrack = null;
  lastSentState = null;
  setSnapshot({ room, status: "joining", selfSessionId: null, peers: [], error: null });
  unsubscribeSignaling = callSignaling.subscribe(handleCallEvent);
  unsubscribeMedia = mediaStore.subscribe(syncMedia);

  try {
    const result = await apiGet<{ iceServers: RTCIceServer[] }>("/api/voice/ice");
    if (Array.isArray(result.iceServers) && result.iceServers.length > 0) {
      iceServers = result.iceServers;
    }
  } catch {
    // Keep the default STUN server.
  }
  if (token !== joinToken) {
    return;
  }

  // Do not wait for media before joining: the permission prompt can stay open for a long
  // time. Transceivers start empty and get tracks as soon as the media is ready.
  void mediaStore.ensureMic();
  if (options.video) {
    void mediaStore.ensureCamera();
  }
  syncMedia();
  const ready = await callSignaling.waitUntilReady(6000);
  if (token !== joinToken) {
    return;
  }
  if (!ready) {
    setSnapshot({ status: "error", error: "Cannot reach the call service. Check your connection." });
    return;
  }
  callSignaling.send({ op: "call:join", room });
};

export const callStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot(): CallSnapshot {
    return snapshot;
  },

  join,

  leave() {
    stopCall(true);
  },
};
