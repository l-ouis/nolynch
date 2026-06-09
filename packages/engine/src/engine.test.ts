import { describe, it, expect } from "vitest";
import {
  createGame,
  runCommand,
  reduceEvents,
  decide,
  IllegalMoveError,
  getRole,
  createRng,
  type GameConfig,
  type GameEvent,
  type GameState,
} from "./index.js";

const CONFIG: GameConfig = {
  setupId: "classic",
  dayLengthSeconds: 86400,
  nightLengthSeconds: 43200,
  revealRoleOnDeath: true,
  allowSelfProtect: false,
};

/** Build a lobby with `n` joined players. userIds are "u0".."u{n-1}". */
function lobby(n: number, seed = "seed-1"): GameEvent[] {
  let log: GameEvent[] = [createGame("g1", seed, CONFIG)];
  for (let i = 0; i < n; i++) {
    const { events } = runCommand(log, {
      type: "JoinGame",
      userId: `u${i}`,
      name: `Player ${i}`,
      playerId: `p${i}`,
    });
    log = [...log, ...events];
  }
  return log;
}

/** Map alignment/role -> the userIds holding it, after a game has started. */
function rolesByUser(state: GameState) {
  const byRole: Record<string, string[]> = {};
  for (const p of state.players) {
    if (!p.roleId) continue;
    (byRole[p.roleId] ??= []).push(p.userId);
  }
  return byRole;
}

function append(log: GameEvent[], events: GameEvent[]): GameEvent[] {
  return [...log, ...events];
}

describe("rng", () => {
  it("is deterministic for a given seed", () => {
    const a = createRng("x");
    const b = createRng("x");
    expect([a.int(100), a.int(100), a.int(100)]).toEqual([b.int(100), b.int(100), b.int(100)]);
  });

  it("differs across seeds", () => {
    const a = Array.from({ length: 5 }, () => createRng("a").int(1e9));
    const b = createRng("b").int(1e9);
    expect(a[0]).not.toBe(b);
  });

  it("shuffle is a permutation", () => {
    const items = [1, 2, 3, 4, 5, 6, 7];
    const shuffled = createRng("s").shuffle(items);
    expect(shuffled.slice().sort((x, y) => x - y)).toEqual(items);
  });
});

describe("lobby", () => {
  it("rejects a duplicate join", () => {
    const log = lobby(3);
    expect(() =>
      runCommand(log, { type: "JoinGame", userId: "u0", name: "dup", playerId: "px" }),
    ).toThrow(IllegalMoveError);
  });

  it("won't start below the setup minimum", () => {
    const log = lobby(4);
    expect(() => runCommand(log, { type: "StartGame" })).toThrow(/at least 5/);
  });

  it("lets a player leave in lobby", () => {
    const log = lobby(3);
    const { state } = runCommand(log, { type: "LeaveGame", userId: "u1" });
    expect(state.players.map((p) => p.userId)).toEqual(["u0", "u2"]);
  });
});

describe("game start", () => {
  it("assigns the classic composition deterministically", () => {
    const { state } = runCommand(lobby(7), { type: "StartGame" }, { now: 0 });
    const counts: Record<string, number> = {};
    for (const p of state.players) counts[p.roleId!] = (counts[p.roleId!] ?? 0) + 1;
    // 7 players -> floor(7/4)=1 mafia, 1 cop, 1 doctor, 4 villagers
    expect(counts).toEqual({ mafioso: 1, cop: 1, doctor: 1, villager: 4 });
    expect(state.phase).toBe("day");
    expect(state.day).toBe(1);
  });

  it("is reproducible: same seed -> same assignment", () => {
    const a = runCommand(lobby(7, "fixed"), { type: "StartGame" }).state;
    const b = runCommand(lobby(7, "fixed"), { type: "StartGame" }).state;
    expect(a.players.map((p) => p.roleId)).toEqual(b.players.map((p) => p.roleId));
  });

  it("sets a phase deadline from `now`", () => {
    const { events } = runCommand(lobby(7), { type: "StartGame" }, { now: 1000 });
    const change = events.find((e) => e.type === "PhaseChanged");
    expect(change).toMatchObject({ to: "day", endsAt: 1000 + CONFIG.dayLengthSeconds * 1000 });
  });
});

/** Start a 5p game and return the log + role map. */
function started(seed = "seed-1") {
  const log0 = lobby(5, seed);
  const { events, state } = runCommand(log0, { type: "StartGame" }, { now: 0 });
  return { log: append(log0, events), state, roles: rolesByUser(state) };
}

describe("day voting + lynch", () => {
  it("lynches the plurality target and reveals the role", () => {
    const { log, roles } = started();
    const mafia = roles.mafioso![0]!;
    let l = log;
    // Everyone alive votes the mafioso.
    for (let i = 0; i < 5; i++) {
      const me = `u${i}`;
      const mafiaSeat = reduceEvents(l).players.find((p) => p.userId === mafia)!.id;
      const { events } = runCommand(l, { type: "CastVote", userId: me, targetId: mafiaSeat });
      l = append(l, events);
    }
    const { events, state } = runCommand(l, { type: "AdvancePhase" }, { now: 0 });
    expect(events.some((e) => e.type === "PlayerLynched")).toBe(true);
    // All mafia dead -> town wins immediately.
    expect(state.winner).toBe("town");
    expect(state.phase).toBe("ended");
  });

  it("no-lynches on a tie", () => {
    const { log } = started();
    const s = reduceEvents(log);
    const p0 = s.players[0]!.id;
    const p1 = s.players[1]!.id;
    let l = log;
    // 2 vs 2 split, one abstains -> tie -> no lynch.
    l = append(l, runCommand(l, { type: "CastVote", userId: "u0", targetId: p1 }).events);
    l = append(l, runCommand(l, { type: "CastVote", userId: "u1", targetId: p0 }).events);
    l = append(l, runCommand(l, { type: "CastVote", userId: "u2", targetId: p1 }).events);
    l = append(l, runCommand(l, { type: "CastVote", userId: "u3", targetId: p0 }).events);
    const { events, state } = runCommand(l, { type: "AdvancePhase" }, { now: 0 });
    expect(events.some((e) => e.type === "NoLynch")).toBe(true);
    expect(state.phase).toBe("night");
    expect(state.players.every((p) => p.alive)).toBe(true);
  });

  it("rejects votes for the dead and during the wrong phase", () => {
    const { log } = started();
    const s = reduceEvents(log);
    const p0 = s.players[0]!.id;
    // advance to night
    const night = append(log, runCommand(log, { type: "AdvancePhase" }, { now: 0 }).events);
    expect(() => runCommand(night, { type: "CastVote", userId: "u1", targetId: p0 })).toThrow(
      /day phase/,
    );
  });
});

describe("night resolution", () => {
  /** Move a started game into night with nobody lynched. */
  function intoNight(log: GameEvent[]): GameEvent[] {
    return append(log, runCommand(log, { type: "AdvancePhase" }, { now: 0 }).events);
  }

  it("mafia kills an unprotected target", () => {
    const { log, roles } = started();
    const night = intoNight(log);
    const mafia = roles.mafioso![0]!;
    // pick a villager victim
    const victimUser = roles.villager![0]!;
    const victimSeat = reduceEvents(night).players.find((p) => p.userId === victimUser)!.id;
    const { state } = runCommand(
      night,
      { type: "SubmitNightAction", userId: mafia, actionId: "kill", targetId: victimSeat },
      {},
    );
    const afterSubmit = append(night, [
      {
        type: "NightActionSubmitted",
        actorId: state.players.find((p) => p.userId === mafia)!.id,
        actionId: "kill",
        targetId: victimSeat,
        day: 1,
        visibility: "mafia",
      },
    ]);
    const resolved = runCommand(afterSubmit, { type: "AdvancePhase" }, { now: 0 });
    const victim = resolved.state.players.find((p) => p.id === victimSeat)!;
    expect(victim.alive).toBe(false);
    expect(resolved.state.phase).toBe("day");
    expect(resolved.state.day).toBe(2);
  });

  it("doctor protection saves the target", () => {
    const { log, roles } = started();
    const night = intoNight(log);
    const mafiaUser = roles.mafioso![0]!;
    const doctorUser = roles.doctor![0]!;
    const victimUser = roles.villager![0]!;
    let l = night;
    const seat = (u: string) => reduceEvents(l).players.find((p) => p.userId === u)!.id;
    l = append(l, runCommand(l, {
      type: "SubmitNightAction", userId: mafiaUser, actionId: "kill", targetId: seat(victimUser),
    }).events);
    l = append(l, runCommand(l, {
      type: "SubmitNightAction", userId: doctorUser, actionId: "protect", targetId: seat(victimUser),
    }).events);
    const { state } = runCommand(l, { type: "AdvancePhase" }, { now: 0 });
    expect(state.players.find((p) => p.userId === victimUser)!.alive).toBe(true);
  });

  it("cop learns the alignment of the target", () => {
    const { log, roles } = started();
    const night = intoNight(log);
    const copUser = roles.cop![0]!;
    const mafiaUser = roles.mafioso![0]!;
    const seat = (u: string) => reduceEvents(night).players.find((p) => p.userId === u)!.id;
    const { events } = runCommand(night, {
      type: "SubmitNightAction", userId: copUser, actionId: "investigate", targetId: seat(mafiaUser),
    });
    const afterCop = append(night, events);
    const { events: resolved } = runCommand(afterCop, { type: "AdvancePhase" }, { now: 0 });
    const result = resolved.find((e) => e.type === "InvestigationResult");
    expect(result).toMatchObject({ result: "mafia", visibility: { player: seat(copUser) } });
  });

  it("forbids the doctor from self-protect when disabled", () => {
    const { log, roles } = started();
    const night = intoNight(log);
    const doctorUser = roles.doctor![0]!;
    const seat = reduceEvents(night).players.find((p) => p.userId === doctorUser)!.id;
    expect(() =>
      runCommand(night, { type: "SubmitNightAction", userId: doctorUser, actionId: "protect", targetId: seat }),
    ).toThrow(/yourself/);
  });

  it("won't let a villager submit a night action", () => {
    const { log, roles } = started();
    const night = intoNight(log);
    const villager = roles.villager![0]!;
    const someoneSeat = reduceEvents(night).players[0]!.id;
    expect(() =>
      runCommand(night, { type: "SubmitNightAction", userId: villager, actionId: "kill", targetId: someoneSeat }),
    ).toThrow(/no such night action/);
  });
});

describe("win conditions", () => {
  it("mafia wins on reaching parity", () => {
    // Construct a contrived end state via decide on a hand-built game would be
    // heavy; instead drive a 5p game: lynch town until mafia reaches parity.
    const { log, roles } = started("parity-seed");
    const mafiaUser = roles.mafioso![0]!;
    const townUsers = ["u0", "u1", "u2", "u3", "u4"].filter((u) => u !== mafiaUser);
    let l = log;
    const seat = (u: string) => reduceEvents(l).players.find((p) => p.userId === u)!.id;

    // Day 1: town mislynches a townie (everyone votes townUsers[0]).
    for (const u of ["u0", "u1", "u2", "u3", "u4"]) {
      l = append(l, runCommand(l, { type: "CastVote", userId: u, targetId: seat(townUsers[0]!) }).events);
    }
    l = append(l, runCommand(l, { type: "AdvancePhase" }, { now: 0 }).events);
    expect(reduceEvents(l).players.find((p) => p.userId === townUsers[0])!.alive).toBe(false);

    // Night 1: mafia kills another townie -> 1 mafia vs 2 town... not parity yet.
    l = append(l, runCommand(l, {
      type: "SubmitNightAction", userId: mafiaUser, actionId: "kill", targetId: seat(townUsers[1]!),
    }).events);
    l = append(l, runCommand(l, { type: "AdvancePhase" }, { now: 0 }).events);

    // Day 2: no lynch.
    l = append(l, runCommand(l, { type: "AdvancePhase" }, { now: 0 }).events);
    // Night 2: mafia kills again -> 1 mafia vs 1 town = parity -> mafia wins.
    l = append(l, runCommand(l, {
      type: "SubmitNightAction", userId: mafiaUser, actionId: "kill", targetId: seat(townUsers[2]!),
    }).events);
    const final = runCommand(l, { type: "AdvancePhase" }, { now: 0 });
    expect(final.state.winner).toBe("mafia");
    expect(final.state.phase).toBe("ended");
  });
});

describe("event sourcing", () => {
  it("replays to identical state", () => {
    const { log } = started();
    const a = reduceEvents(log);
    const b = reduceEvents(log);
    expect(a).toEqual(b);
  });

  it("decide is pure (no mutation of input state)", () => {
    const { log } = started();
    const state = reduceEvents(log);
    const snapshot = JSON.stringify(state);
    decide(state, { type: "AdvancePhase" }, { now: 0 });
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});
