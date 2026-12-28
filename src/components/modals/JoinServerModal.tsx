import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Modal } from "./Modal";

interface JoinServerModalProps {
  open: boolean;
  onClose: () => void;
  onJoin: (input: string) => Promise<{ ok: boolean; error?: string }>;
}

export function JoinServerModal({ open, onClose, onJoin }: JoinServerModalProps) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setValue("");
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      const result = await onJoin(value);
      if (!result.ok) {
        setError(result.error ?? "That invite is invalid or has expired.");
        return;
      }
      setValue("");
      setError(null);
    } catch {
      setError("Could not join the server. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title="Join a server" onClose={onClose}>
      <form
        className="modal-form"
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <label>
          Invite link or code
          <input
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            placeholder="Paste an invite link or code"
            autoFocus
          />
        </label>
        {error && (
          <p className="modal-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={!value.trim() || busy}>
          {busy ? "Joining..." : "Join server"}
        </button>
      </form>
    </Modal>
  );
}
