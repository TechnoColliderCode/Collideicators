import { useEffect, useState } from "react";
import type { User } from "../../types";
import { Modal } from "./Modal";

interface AddPeopleModalProps {
  open: boolean;
  users: User[];
  excludeIds: string[];
  onClose: () => void;
  onSubmit: (userIds: string[]) => Promise<{ ok: boolean; error?: string }>;
}

export function AddPeopleModal({ open, users, excludeIds, onClose, onSubmit }: AddPeopleModalProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const available = users.filter((user) => !excludeIds.includes(user.id));

  useEffect(() => {
    if (!open) {
      setSelected([]);
      setError("");
      setBusy(false);
    }
  }, [open]);

  return (
    <Modal open={open} title="Add people to call" onClose={onClose}>
      <form
        className="modal-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (selected.length === 0 || busy) {
            return;
          }
          setBusy(true);
          setError("");
          const result = await onSubmit(selected);
          setBusy(false);
          if (!result.ok) {
            setError(result.error ?? "Could not add those people to the call.");
            return;
          }
          onClose();
        }}
      >
        <p className="empty-note">
          People you add join this chat and get an invite to the call. Up to 30 people can be in one chat.
        </p>
        <fieldset>
          <legend>Select people ({selected.length} selected)</legend>
          <div className="choice-list">
            {available.length === 0 && <p className="empty-note">Everyone is already here.</p>}
            {available.map((user) => {
              const isSelected = selected.includes(user.id);
              return (
                <label key={user.id} className="choice-row">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() =>
                      setSelected((current) =>
                        isSelected ? current.filter((id) => id !== user.id) : [...current, user.id],
                      )
                    }
                  />
                  <span>{user.fullName}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        {error && (
          <p className="modal-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={selected.length === 0 || busy}>
          {busy ? "Adding..." : "Add to call"}
        </button>
      </form>
    </Modal>
  );
}
