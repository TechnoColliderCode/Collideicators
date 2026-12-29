import { useEffect, useState } from "react";
import { Modal } from "./Modal";

interface CreateChannelModalProps {
  open: boolean;
  serverName: string;
  onClose: () => void;
  onCreate: (name: string, maxParticipants: number) => Promise<void>;
}

export function CreateChannelModal({ open, serverName, onClose, onCreate }: CreateChannelModalProps) {
  const [name, setName] = useState("");
  const [maxParticipants, setMaxParticipants] = useState("25");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setName("");
      setMaxParticipants("25");
      setError("");
      setBusy(false);
    }
  }, [open]);

  return (
    <Modal open={open} title="New voice channel" onClose={onClose}>
      <form
        className="modal-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const limit = Number(maxParticipants);
          if (!name.trim() || busy) {
            return;
          }
          if (!Number.isInteger(limit) || limit < 2 || limit > 50) {
            setError("A channel can hold between 2 and 50 people.");
            return;
          }
          setBusy(true);
          setError("");
          try {
            await onCreate(name.trim(), limit);
            onClose();
          } catch (createError) {
            setError(createError instanceof Error ? createError.message : "Could not create the channel.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="empty-note">Add a voice channel to {serverName || "this server"}.</p>
        <label>
          Channel name
          <input
            value={name}
            onChange={(event) => setName(event.target.value.slice(0, 40))}
            placeholder="For example: Gaming VC"
            autoFocus
          />
        </label>
        <label>
          Max people
          <input
            type="number"
            min={2}
            max={50}
            value={maxParticipants}
            onChange={(event) => setMaxParticipants(event.target.value)}
          />
        </label>
        {error && (
          <p className="modal-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={!name.trim() || busy}>
          {busy ? "Creating..." : "Create channel"}
        </button>
      </form>
    </Modal>
  );
}
