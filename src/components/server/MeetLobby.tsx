import { Mic, Phone } from "lucide-react";
import type { User } from "../../types";

interface MeetLobbyProps {
  serverName: string;
  channelName: string | null;
  maxParticipants: number;
  people: User[];
  onJoin: () => void;
}

/** Middle stage shown when the user looks at a server but is not in its voice room. */
export function MeetLobby({ serverName, channelName, maxParticipants, people, onJoin }: MeetLobbyProps) {
  if (!channelName) {
    return (
      <section className="meet-lobby" aria-label={`${serverName} stage`}>
        <div className="meet-lobby-card">
          <span className="meet-lobby-badge">
            <Mic aria-hidden="true" size={15} />
            Voice channels
          </span>
          <h2>No channels yet</h2>
          <p>Use the plus button in the Channels panel to make a voice channel.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="meet-lobby" aria-label={`${channelName} voice channel`}>
      <div className="meet-lobby-card">
        <span className="meet-lobby-badge">
          <Mic aria-hidden="true" size={15} />
          Voice channel
        </span>
        <h2>{channelName}</h2>
        <p>
          {serverName} · {people.length} of {maxParticipants} people in the call
        </p>
        {people.length > 0 && (
          <div className="meet-lobby-people" aria-label="People in this call">
            {people.map((person) => (
              <span key={person.id} className="meet-lobby-person">
                <span className="avatar meet-lobby-avatar" aria-hidden="true">
                  {person.fullName.charAt(0).toUpperCase()}
                </span>
                {person.fullName}
              </span>
            ))}
          </div>
        )}
        <button type="button" className="join-call-btn" onClick={onJoin}>
          <Phone aria-hidden="true" size={16} />
          Join call
        </button>
      </div>
    </section>
  );
}
