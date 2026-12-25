export interface ChaosModifiers {
  blackout?: boolean;
  turboStart?: boolean;
}

let activeChaos: Required<ChaosModifiers> = {
  blackout: false,
  turboStart: false,
};

export function setActiveChaosModifiers(mods?: ChaosModifiers | null): void {
  activeChaos = {
    blackout: Boolean(mods?.blackout),
    turboStart: Boolean(mods?.turboStart),
  };
}

export function getActiveChaosModifiers(): Required<ChaosModifiers> {
  return activeChaos;
}

export function resetChaosModifiers(): void {
  activeChaos = { blackout: false, turboStart: false };
}
