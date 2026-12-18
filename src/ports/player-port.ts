/** Host-neutral player, media inspection & floating subtitle overlay contract. */
export type WindowLevelMode = "floating" | "status";

export interface OverlayStyleOptions {
  fontSize: number;
  backgroundOpacity: number;
  clickThrough: boolean;
  windowLevel: WindowLevelMode;
}

export interface MediaMetadata {
  engine: string;
  playerVersion: string;
  title: string;
  author: string;
  album: string;
  durationSeconds: number;
  durationString: string;
  bitrate: string;
}

export interface PlayerSnapshot {
  state: "active" | "idle" | "closed";
  currentTime: number;
  playing: boolean;
  documentName?: string;
}

export interface TickDecision {
  action: "render" | "noop" | "stop";
  text: string;
  visible: boolean;
  reason?: string;
}

export interface LiveSessionRequest {
  videoPath: string | null;
  srtPath: string;
  pollIntervalMs: number;
  maxTicks?: number;
  overlay: OverlayStyleOptions;
  onTick: (snapshot: PlayerSnapshot) => TickDecision;
}

export interface LiveSessionSummary {
  ticks: number;
  renders: number;
  lastTimeSeconds: number;
  stopReason: string;
}

export interface PlayerPort {
  runLiveSession(request: LiveSessionRequest): LiveSessionSummary;
  inspectMedia?(videoPath: string): MediaMetadata | null;
}
