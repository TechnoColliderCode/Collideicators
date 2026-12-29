import { Mic, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { localStore } from "../../data/localStore";

interface VoiceNoteProps {
  fileUrl: string;
  senderName: string;
}

/** Plays a voice message. The audio is fetched with the session token, then played from a local URL. */
export function VoiceNote({ fileUrl, senderName }: VoiceNoteProps) {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
      }
    };
  }, []);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const url = await localStore.loadFileUrl(fileUrl);
      urlRef.current = url;
      setAudioUrl(url);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load the voice message.");
    } finally {
      setLoading(false);
    }
  };

  if (audioUrl) {
    return (
      <div className="voice-note">
        <span className="voice-note-label">
          <Mic aria-hidden="true" size={14} />
          Voice message
        </span>
        <audio controls autoPlay src={audioUrl} aria-label={`Voice message from ${senderName}`} />
      </div>
    );
  }

  return (
    <div className="voice-note">
      <button type="button" className="voice-note-play" onClick={() => void load()} disabled={loading}>
        <Play aria-hidden="true" size={14} />
        {loading ? "Loading..." : "Play voice message"}
      </button>
      {error && (
        <span className="voice-note-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
