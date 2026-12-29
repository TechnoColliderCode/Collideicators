import { useEffect, useRef } from "react";

interface StreamVideoProps {
  stream: MediaStream | null;
  className?: string;
  label: string;
  muted?: boolean;
}

export function StreamVideo({ stream, className, label, muted = true }: StreamVideoProps) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) {
      return;
    }
    video.srcObject = stream;
    if (stream) {
      void video.play().catch(() => undefined);
    }
  }, [stream]);

  return (
    <video
      ref={ref}
      className={className}
      aria-label={label}
      autoPlay
      muted={muted}
      playsInline
    />
  );
}

/** Plays the audio of a remote peer when their video is not shown. */
export function RemoteAudio({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const audio = ref.current;
    if (!audio) {
      return;
    }
    audio.srcObject = stream;
    if (stream) {
      void audio.play().catch(() => undefined);
    }
  }, [stream]);

  if (!stream) {
    return null;
  }

  return <audio ref={ref} autoPlay playsInline />;
}
