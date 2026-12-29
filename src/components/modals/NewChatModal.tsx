import { useEffect, useState } from "react";
import { MAX_GROUP_PARTICIPANTS } from "../../data/localStore";
import type { Circle, User } from "../../types";
import { Modal } from "./Modal";

interface NewChatModalProps {
  open: boolean;
  users: User[];
  circles?: Circle[];
  currentUser: User;
  onClose: () => void;
  onCreate: (selectedUsers: User[], groupName: string) => void;
}

export function NewChatModal({
  open,
  users,
  circles = [],
  currentUser,
  onClose,
  onCreate,
}: NewChatModalProps) {
  const [selected, setSelected] = useState<User[]>([]);
  const [groupName, setGroupName] = useState("");
  const otherUsers = users.filter((user) => user.id !== currentUser.id);
  const maxOthers = MAX_GROUP_PARTICIPANTS - 1;
  const atLimit = selected.length >= maxOthers;

  useEffect(() => {
    if (!open) {
      setSelected([]);
      setGroupName("");
    }
  }, [open]);

  return (
    <Modal open={open} title="New conversation" onClose={onClose}>
      <form
        className="modal-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (selected.length === 0) {
            return;
          }
          onCreate(selected, groupName);
        }}
      >
        {selected.length > 1 && (
          <label>
            Group name
            <input value={groupName} onChange={(event) => setGroupName(event.target.value)} />
          </label>
        )}
        {circles.length > 0 && (
          <fieldset>
            <legend>Pick a circle</legend>
            <div className="circle-chips">
              {circles.map((circle) => {
                const members = circle.memberIds
                  .filter((id) => id !== currentUser.id)
                  .map((id) => otherUsers.find((user) => user.id === id))
                  .filter((user): user is User => Boolean(user));
                return (
                  <button
                    key={circle.id}
                    type="button"
                    className="chip-button"
                    disabled={members.length === 0}
                    onClick={() =>
                      setSelected((current) => {
                        const next = [...current];
                        for (const member of members) {
                          if (next.length >= maxOthers) {
                            break;
                          }
                          if (!next.some((item) => item.id === member.id)) {
                            next.push(member);
                          }
                        }
                        return next;
                      })
                    }
                  >
                    {circle.name} ({members.length})
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
        <fieldset>
          <legend>
            Select people ({selected.length + 1} of {MAX_GROUP_PARTICIPANTS})
          </legend>
          <p className="empty-note">
            Group chats can have up to {MAX_GROUP_PARTICIPANTS} members, including you.
          </p>
          <div className="choice-list">
            {otherUsers.length === 0 && (
              <p className="empty-note">No other accounts yet.</p>
            )}
            {otherUsers.map((user) => {
              const isSelected = selected.some((item) => item.id === user.id);
              return (
                <label key={user.id} className="choice-row">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    disabled={!isSelected && atLimit}
                    onChange={() =>
                      setSelected((current) =>
                        isSelected
                          ? current.filter((item) => item.id !== user.id)
                          : current.length >= maxOthers
                            ? current
                            : [...current, user],
                      )
                    }
                  />
                  <span>{user.fullName}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <button type="submit" disabled={selected.length === 0}>
          {selected.length > 1 ? "Create group chat" : "Start chat"}
        </button>
      </form>
    </Modal>
  );
}
