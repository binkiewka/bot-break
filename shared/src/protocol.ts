import { z } from 'zod';
import { ROOM_CODE_LENGTH } from './constants.js';

export const InputModeSchema = z.enum(['motion', 'trackpad', 'mouse']);
export type InputMode = z.infer<typeof InputModeSchema>;

export const ThemeIdSchema = z.enum(['depot', 'range']);

export const ArenaIdSchema = z.enum([
  'depot',
  'cryo',
  'foundry',
  'neon',
  'greenhouse',
  'orbital',
  'carnival',
  'saloon',
  'tactical',
  'haunted',
  'pirate',
  'holodeck',
]);

export const BotTypeSchema = z.enum([
  'runner',
  'skipper',
  'hover_drone',
  'armored_crate',
  'gold_return',
  'cryo_bot',
  'forge_bot',
  'cyber_orb',
  'sprout_bot',
  'cleaner',
  'depot_cat',
  'battery_bot',
  'boost_double',
  'boost_magnet',
  'boost_freeze',
  'mystery_box',
  'range_bullseye',
  'range_duck',
  'range_outlaw',
  'range_armored',
  'range_clay',
  'range_gold',
  'range_ghost',
  'range_pirate',
  'range_holo',
  'range_civilian',
  'range_mascot',
  'range_bomb',
]);
export type BotType = z.infer<typeof BotTypeSchema>;

export const StageEventKindSchema = z.enum([
  'belt_reverse',
  'cryo_gust',
  'overclock_fever',
  'neon_glitch',
  'pollen_bloom',
  'zero_g_drift',
  'time_freeze',
  'carnival_frenzy',
  'high_noon',
  'breach_drill',
  'midnight_haunt',
  'broadside_volley',
  'holo_overdrive',
]);
export type StageEventKind = z.infer<typeof StageEventKindSchema>;

export const StageEventSchema = z.object({
  kind: StageEventKindSchema,
  label: z.string(),
  endsAtMs: z.number().finite(),
});
export type StageEvent = z.infer<typeof StageEventSchema>;

export const BotStateSchema = z.enum([
  'active',
  'windup',
  'cracked',
  'recalled',
  'moping',
]);
export type BotState = z.infer<typeof BotStateSchema>;

export const MatchPhaseSchema = z.enum([
  'warmup',
  'countdown',
  'playing',
  'results',
]);
export type MatchPhase = z.infer<typeof MatchPhaseSchema>;

export const TagResultSchema = z.enum([
  'hit',
  'miss',
  'taken',
  'cooldown',
  'jammed',
  'rejected',
]);
export type TagResult = z.infer<typeof TagResultSchema>;

export const NormalizedCoordSchema = z.number().finite().min(0).max(1);

export const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .length(ROOM_CODE_LENGTH)
  .regex(/^[A-Z0-9]+$/);

export const NicknameSchema = z.string().trim().min(1).max(18);

export const PlayerIdentitySchema = z.object({
  id: z.number().int().min(0).max(5),
  name: z.string(),
  color: z.string(),
  glowColor: z.string(),
  shape: z.enum(['circle', 'diamond', 'triangle', 'square', 'hex', 'star']),
});

export const SeatStatsSchema = z.object({
  shots: z.number().int().min(0).optional(),
  successfulShots: z.number().int().min(0).optional(),
  hits: z.number().int().min(0),
  misses: z.number().int().min(0),
  cleanerHits: z.number().int().min(0),
  goldHits: z.number().int().min(0),
  catHits: z.number().int().min(0).default(0),
  empHits: z.number().int().min(0).default(0),
  armoredHits: z.number().int().min(0).default(0),
});
export type SeatStats = z.infer<typeof SeatStatsSchema>;

export const PublicSeatSchema = z.object({
  seatId: z.string(),
  nickname: z.string(),
  identity: PlayerIdentitySchema,
  inputMode: InputModeSchema,
  connected: z.boolean(),
  ready: z.boolean(),
  score: z.number().int().min(0),
  tournamentScore: z.number().int().min(0).optional(),
  jammedUntilMs: z.number().finite().optional(),
  doublePointsUntilMs: z.number().finite().optional(),
  rapidFireUntilMs: z.number().finite().optional(),
  graceExpiresAtMs: z.number().finite().optional(),
  stats: SeatStatsSchema,
});
export type PublicSeat = z.infer<typeof PublicSeatSchema>;

export const RoomOptionsSchema = z.object({
  themeId: ThemeIdSchema.default('depot'),
  phonesOnly: z.boolean(),
  arenaId: ArenaIdSchema,
  tournamentMode: z.boolean(),
});
export type RoomOptions = z.infer<typeof RoomOptionsSchema>;

export const PlayerResultSchema = z.object({
  seatId: z.string(),
  nickname: z.string(),
  identity: PlayerIdentitySchema,
  inputMode: InputModeSchema,
  score: z.number().int().min(0),
  rank: z.number().int().min(1),
  tied: z.boolean(),
  awardTitle: z.string().optional(),
  tournamentScore: z.number().int().min(0).optional(),
  tournamentRank: z.number().int().min(1).optional(),
  tournamentTied: z.boolean().optional(),
  stats: SeatStatsSchema,
});
export type PlayerResult = z.infer<typeof PlayerResultSchema>;

export const CalibrationTargetSchema = z.object({
  x: NormalizedCoordSchema,
  y: NormalizedCoordSchema,
  lastTaggedAtMs: z.number().finite().optional(),
});
export type CalibrationTarget = z.infer<typeof CalibrationTargetSchema>;

export const BotEntitySchema = z.object({
  id: z.string(),
  type: BotTypeSchema,
  laneId: z.number().int().min(0),
  x: z.number().finite(),
  y: NormalizedCoordSchema,
  targetY: NormalizedCoordSchema.optional(),
  vx: z.number().finite(),
  facing: z.union([z.literal(1), z.literal(-1)]),
  state: BotStateSchema,
  hp: z.number().int().min(0).optional(),
  maxHp: z.number().int().min(1).optional(),
  spawnSeq: z.number().int().nonnegative(),
  practice: z.boolean().optional(),
  recalledAtMs: z.number().finite().optional(),
  recalledBySeatId: z.string().optional(),
  slotId: z.number().int().min(0).optional(),
  popProgress: z.number().finite().min(0).max(1).optional(),
  popPhase: z.enum(['rising', 'exposed', 'ducking']).optional(),
  popDirection: z.enum(['up', 'left', 'right']).optional(),
  popScale: z.number().finite().optional(),
  depthLayer: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  arcVy: z.number().finite().optional(),
});
export type BotEntity = z.infer<typeof BotEntitySchema>;

export const CursorPositionSchema = z.object({
  seatId: z.string(),
  x: NormalizedCoordSchema,
  y: NormalizedCoordSchema,
  seq: z.number().int().nonnegative(),
});
export type CursorPosition = z.infer<typeof CursorPositionSchema>;

export const VoicePeerKindSchema = z.enum(['display', 'controller']);
export type VoicePeerKind = z.infer<typeof VoicePeerKindSchema>;

export const VoicePeerSchema = z.object({
  peerId: z.string(),
  label: z.string(),
  kind: VoicePeerKindSchema,
  seatId: z.string().optional(),
  pairedDisplayId: z.string().optional(),
  color: z.string().optional(),
  muted: z.boolean(),
  listenOnly: z.boolean().optional(),
  speaking: z.boolean().optional(),
});
export type VoicePeer = z.infer<typeof VoicePeerSchema>;

export const IceCandidatePayloadSchema = z.object({
  candidate: z.string().max(4096),
  sdpMid: z.string().max(64).nullable().optional(),
  sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
  usernameFragment: z.string().max(128).nullable().optional(),
});
export type IceCandidatePayload = z.infer<typeof IceCandidatePayloadSchema>;

// Client -> Server WS messages
export const HelloDisplayMsgSchema = z.object({
  type: z.literal('hello_display'),
  roomCode: RoomCodeSchema,
  hostToken: z.string().min(8).max(128).optional(),
});

export const JoinSeatMsgSchema = z.object({
  type: z.literal('join_seat'),
  roomCode: RoomCodeSchema,
  nickname: NicknameSchema,
  inputMode: InputModeSchema,
  seatToken: z.string().min(8).max(128).optional(),
});

export const UpdateInputModeMsgSchema = z.object({
  type: z.literal('update_input_mode'),
  inputMode: InputModeSchema,
  nickname: NicknameSchema.optional(),
});

export const SetReadyMsgSchema = z.object({
  type: z.literal('set_ready'),
  ready: z.boolean(),
});

export const SetRoomOptionsMsgSchema = z.object({
  type: z.literal('set_room_options'),
  themeId: ThemeIdSchema.optional(),
  phonesOnly: z.boolean().optional(),
  arenaId: ArenaIdSchema.optional(),
  tournamentMode: z.boolean().optional(),
});

export const StartMatchMsgSchema = z.object({
  type: z.literal('start_match'),
  solo: z.boolean().optional(),
});

export const NextShiftMsgSchema = z.object({
  type: z.literal('next_shift'),
});

export const RematchMsgSchema = z.object({
  type: z.literal('rematch'),
});

export const ReturnWarmupMsgSchema = z.object({
  type: z.literal('return_warmup'),
});

export const CreatePairTicketMsgSchema = z.object({
  type: z.literal('create_pair_ticket'),
  nickname: NicknameSchema.optional(),
});

export const ClaimPairTicketMsgSchema = z.object({
  type: z.literal('claim_pair_ticket'),
  roomCode: RoomCodeSchema,
  ticketId: z.string().min(8).max(128),
  nickname: NicknameSchema,
  inputMode: z.enum(['motion', 'trackpad']),
});

export const ConfirmPairTicketMsgSchema = z.object({
  type: z.literal('confirm_pair_ticket'),
  ticketId: z.string().min(8).max(128),
  approve: z.boolean(),
});

export const AimMsgSchema = z.object({
  type: z.literal('aim'),
  x: NormalizedCoordSchema,
  y: NormalizedCoordSchema,
  seq: z.number().int().nonnegative(),
  clientTs: z.number().finite().nonnegative(),
});

export const TagMsgSchema = z.object({
  type: z.literal('tag'),
  matchId: z.string().min(1).max(64),
  commandId: z.string().min(1).max(64),
  x: NormalizedCoordSchema,
  y: NormalizedCoordSchema,
  clientTs: z.number().finite().nonnegative(),
});

export const PingMsgSchema = z.object({
  type: z.literal('ping'),
  clientTs: z.number().finite().nonnegative(),
});

export const ResetSpikeMsgSchema = z.object({
  type: z.literal('reset_spike'),
});

export const VoiceJoinMsgSchema = z.object({
  type: z.literal('voice_join'),
  label: z.string().trim().min(1).max(24).optional(),
  muted: z.boolean().optional(),
  listenOnly: z.boolean().optional(),
});

export const VoiceLeaveMsgSchema = z.object({
  type: z.literal('voice_leave'),
});

export const VoiceStateMsgSchema = z.object({
  type: z.literal('voice_state'),
  muted: z.boolean().optional(),
  speaking: z.boolean().optional(),
  listenOnly: z.boolean().optional(),
});

export const VoiceSignalMsgSchema = z.object({
  type: z.literal('voice_signal'),
  toPeerId: z.string().min(1).max(64),
  signalType: z.enum(['offer', 'answer', 'ice']),
  sdp: z.string().max(32768).optional(),
  candidate: IceCandidatePayloadSchema.optional(),
});

export const ClientMessageSchema = z.discriminatedUnion('type', [
  HelloDisplayMsgSchema,
  JoinSeatMsgSchema,
  UpdateInputModeMsgSchema,
  SetReadyMsgSchema,
  SetRoomOptionsMsgSchema,
  StartMatchMsgSchema,
  NextShiftMsgSchema,
  RematchMsgSchema,
  ReturnWarmupMsgSchema,
  CreatePairTicketMsgSchema,
  ClaimPairTicketMsgSchema,
  ConfirmPairTicketMsgSchema,
  AimMsgSchema,
  TagMsgSchema,
  PingMsgSchema,
  ResetSpikeMsgSchema,
  VoiceJoinMsgSchema,
  VoiceLeaveMsgSchema,
  VoiceStateMsgSchema,
  VoiceSignalMsgSchema,
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

// Server -> Client WS messages
export const WelcomeDisplayMsgSchema = z.object({
  type: z.literal('welcome_display'),
  displayId: z.string(),
  roomCode: z.string(),
  matchId: z.string(),
  isHost: z.boolean(),
});

export const WelcomeSeatMsgSchema = z.object({
  type: z.literal('welcome_seat'),
  seatId: z.string(),
  seatToken: z.string(),
  identity: PlayerIdentitySchema,
  nickname: z.string(),
  roomCode: z.string(),
  matchId: z.string(),
  inputMode: InputModeSchema,
  ready: z.boolean(),
  score: z.number().int().min(0),
});

export const RoomStateMsgSchema = z.object({
  type: z.literal('room_state'),
  serverTs: z.number().finite().optional(),
  roomCode: z.string(),
  matchId: z.string(),
  phase: MatchPhaseSchema,
  phaseEndsAtMs: z.number().finite().optional(),
  remainingMs: z.number().int().min(0),
  wave: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  soloPractice: z.boolean(),
  arenaId: ArenaIdSchema,
  tournamentStage: z.number().int().min(0).max(6),
  tournamentTotalStages: z.number().int().min(1).max(6),
  options: RoomOptionsSchema,
  seats: z.array(PublicSeatSchema),
});
export type RoomStateMsg = z.infer<typeof RoomStateMsgSchema>;

export const SnapshotMsgSchema = z.object({
  type: z.literal('snapshot'),
  serverTs: z.number().finite(),
  matchId: z.string(),
  phase: MatchPhaseSchema,
  remainingMs: z.number().int().min(0),
  wave: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  soloPractice: z.boolean(),
  arenaId: ArenaIdSchema,
  tournamentStage: z.number().int().min(0).max(6),
  tournamentTotalStages: z.number().int().min(1).max(6),
  activeEvent: StageEventSchema.optional(),
  beltDirectionSign: z.union([z.literal(1), z.literal(-1)]),
  bots: z.array(BotEntitySchema),
  scores: z.record(z.string(), z.number().int().min(0)),
  calibrationTarget: CalibrationTargetSchema.optional(),
});

export const CursorBatchMsgSchema = z.object({
  type: z.literal('cursor_batch'),
  serverTs: z.number().finite(),
  cursors: z.array(CursorPositionSchema),
});

export const TagReceiptMsgSchema = z.object({
  type: z.literal('tag_receipt'),
  commandId: z.string(),
  seatId: z.string(),
  x: NormalizedCoordSchema,
  y: NormalizedCoordSchema,
  result: TagResultSchema,
  targetId: z.string().optional(),
  targetType: BotTypeSchema.optional(),
  pointsDelta: z.number().int(),
  newScore: z.number().int().min(0),
  cracked: z.boolean().optional(),
  jammedUntilMs: z.number().finite().optional(),
  boosterLabel: z.string().optional(),
  practice: z.boolean().optional(),
  serverTs: z.number().finite(),
});

export const PairTicketCreatedMsgSchema = z.object({
  type: z.literal('pair_ticket_created'),
  ticketId: z.string(),
  expiresAtMs: z.number().finite(),
});

export const PairConfirmationRequestedMsgSchema = z.object({
  type: z.literal('pair_confirmation_requested'),
  ticketId: z.string(),
  nickname: z.string(),
  inputMode: z.enum(['motion', 'trackpad']),
});

export const PairConfirmedMsgSchema = z.object({
  type: z.literal('pair_confirmed'),
  ticketId: z.string(),
  seatId: z.string().optional(),
  approved: z.boolean(),
});

export const PaAnnouncementMsgSchema = z.object({
  type: z.literal('pa_announcement'),
  text: z.string(),
  tone: z.enum(['info', 'priority', 'cleaner', 'emp', 'boost']),
  serverTs: z.number().finite(),
});

export const MatchResultsMsgSchema = z.object({
  type: z.literal('match_results'),
  matchId: z.string(),
  solo: z.boolean(),
  arenaId: ArenaIdSchema,
  tournamentMode: z.boolean(),
  tournamentStage: z.number().int().min(0).max(6),
  tournamentComplete: z.boolean(),
  nextArenaId: ArenaIdSchema.optional(),
  results: z.array(PlayerResultSchema),
});

export const PongMsgSchema = z.object({
  type: z.literal('pong'),
  clientTs: z.number().finite(),
  serverTs: z.number().finite(),
});

export const ErrorMsgSchema = z.object({
  type: z.literal('error'),
  code: z.string(),
  message: z.string(),
});

export const VoiceJoinedMsgSchema = z.object({
  type: z.literal('voice_joined'),
  peerId: z.string(),
  peers: z.array(VoicePeerSchema),
});

export const VoicePeersMsgSchema = z.object({
  type: z.literal('voice_peers'),
  peers: z.array(VoicePeerSchema),
});

export const VoiceSignalRelayMsgSchema = z.object({
  type: z.literal('voice_signal'),
  fromPeerId: z.string(),
  signalType: z.enum(['offer', 'answer', 'ice']),
  sdp: z.string().optional(),
  candidate: IceCandidatePayloadSchema.optional(),
});

export const ServerMessageSchema = z.discriminatedUnion('type', [
  WelcomeDisplayMsgSchema,
  WelcomeSeatMsgSchema,
  RoomStateMsgSchema,
  SnapshotMsgSchema,
  CursorBatchMsgSchema,
  TagReceiptMsgSchema,
  PairTicketCreatedMsgSchema,
  PairConfirmationRequestedMsgSchema,
  PairConfirmedMsgSchema,
  PaAnnouncementMsgSchema,
  MatchResultsMsgSchema,
  PongMsgSchema,
  ErrorMsgSchema,
  VoiceJoinedMsgSchema,
  VoicePeersMsgSchema,
  VoiceSignalRelayMsgSchema,
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

export const VoiceConfigResponseSchema = z.object({
  iceServers: z.array(
    z.object({
      urls: z.union([z.string(), z.array(z.string())]),
      username: z.string().optional(),
      credential: z.string().optional(),
    })
  ),
});
export type VoiceConfigResponse = z.infer<typeof VoiceConfigResponseSchema>;

export const CreateRoomResponseSchema = z.object({
  roomCode: z.string(),
  hostToken: z.string(),
  matchId: z.string(),
});
export type CreateRoomResponse = z.infer<typeof CreateRoomResponseSchema>;

export const RoomSummaryResponseSchema = z.object({
  roomCode: z.string(),
  playerCount: z.number().int().min(0),
  maxPlayers: z.number().int().min(1),
  phase: MatchPhaseSchema,
  phonesOnly: z.boolean(),
});
export type RoomSummaryResponse = z.infer<typeof RoomSummaryResponseSchema>;
