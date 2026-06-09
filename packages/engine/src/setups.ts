/**
 * Setups describe a game's role composition. A setup turns a player count into
 * a concrete list of role ids, which the engine then shuffles and assigns.
 * Adding a setup is declarative — register a new entry below.
 */
export interface Setup {
  id: string;
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  /** Returns exactly `n` role ids. Throws if n is out of range. */
  rolesFor(n: number): string[];
}

const classic: Setup = {
  id: "classic",
  name: "Classic",
  description:
    "The timeless setup: a Mafia faction hidden among Townsfolk, with a Cop and a Doctor to even the odds.",
  minPlayers: 5,
  maxPlayers: 20,
  rolesFor(n) {
    if (n < this.minPlayers || n > this.maxPlayers)
      throw new Error(`classic supports ${this.minPlayers}-${this.maxPlayers} players, got ${n}`);
    const mafiaCount = Math.max(1, Math.floor(n / 4));
    const roles: string[] = [];
    for (let i = 0; i < mafiaCount; i++) roles.push("mafioso");
    roles.push("cop");
    roles.push("doctor");
    while (roles.length < n) roles.push("villager");
    return roles;
  },
};

export const SETUP_REGISTRY: Record<string, Setup> = {
  [classic.id]: classic,
};

export function getSetup(id: string): Setup | undefined {
  return SETUP_REGISTRY[id];
}
