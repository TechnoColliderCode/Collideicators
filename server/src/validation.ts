export const LIMITS = {
  minPassword: 8,
  maxPassword: 128,
  minUsername: 2,
  maxUsername: 32,
  maxEmail: 254,
  maxMessage: 4000,
  maxGroupParticipants: 30,
  maxServerName: 60,
  maxGroupName: 80,
  maxMeetingTitle: 80,
  maxReadKey: 200,
  maxEmojiLength: 16,
  maxFileUrl: 2048,
  maxInviteInput: 400,
  maxStartsAt: 64,
  maxCircleName: 40,
  maxCommunityName: 60,
  maxCommunityDesc: 300,
  maxCollection: 40,
  maxPost: 4000,
  maxComment: 1000,
  maxPostUrl: 2048,
  maxMuteKey: 120,
  maxActivity: 60,
  maxChannelName: 40,
} as const;

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export const badRequest = (message: string) => new HttpError(400, message);
export const forbidden = (message = "You do not have access to that.") => new HttpError(403, message);
export const notFound = (message = "Not found.") => new HttpError(404, message);

export const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z]+_[A-Za-z0-9]{4,80}$/.test(value);

export const requireString = (value: unknown, min: number, max: number, label: string): string => {
  if (typeof value !== "string") {
    throw badRequest(`${label} is required.`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min) {
    throw badRequest(min <= 1 ? `${label} is required.` : `${label} must be at least ${min} characters.`);
  }
  if (trimmed.length > max) {
    throw badRequest(`${label} must be ${max} characters or fewer.`);
  }
  return trimmed;
};

export const optionalString = (value: unknown, max: number, label: string): string => {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw badRequest(`${label} must be text.`);
  }
  if (value.length > max) {
    throw badRequest(`${label} must be ${max} characters or fewer.`);
  }
  return value;
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
