import { COMPANION_WALK_STRIDE, type CompanionMode } from '../src/lib/map-companion';

// The approved logo's original profile, lower face, hat, and three colors.
const P = '#6A0DAD',
  C = '#FFF5D6',
  Y = '#FFD700';
const path = (d: string, fill = P) => `<path d="${d}" fill="${fill}"/>`;
const limb = (points: number[][], width: number) =>
  `<polyline points="${points.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${P}" stroke-width="${width}" stroke-linejoin="bevel"/>`;

export function gauteMapArt(pose: CompanionMode, frame: number) {
  const boating = pose.startsWith('boat') || pose === 'board' || pose === 'disembark';
  const mode = (
    pose.startsWith('boat-') ? pose.slice(5) : boating ? 'idle' : pose
  ) as CompanionMode;
  const phase = (frame / 8) * Math.PI * 2;
  const boarding = pose === 'board',
    leaving = pose === 'disembark';
  const boatAmount = boarding ? frame / 7 : leaving ? 1 - frame / 7 : 1;
  const moving = mode === 'walk' || mode === 'run';
  const run = mode === 'run',
    inspecting = mode === 'inspect',
    flip = mode === 'flip',
    balancing = mode === 'balance';
  const rocketing = mode === 'rocket',
    parachuting = mode === 'parachute';
  const jumping = mode === 'jump' || rocketing || parachuting,
    climbing = mode === 'climb',
    sliding = mode === 'slide';
  const jumpTuck = rocketing
    ? 0.75 + Math.sin(phase) * 0.2
    : parachuting
      ? 0.35 + Math.sin(phase) * 0.12
      : jumping
        ? Math.sin((frame / 7) * Math.PI)
        : 0;
  const bob = boating
    ? boarding || leaving
      ? -Math.sin((frame / 7) * Math.PI) * 18
      : Math.sin(phase) * 2
    : moving
      ? -Math.abs(Math.sin(phase)) * (run ? 5 : 2)
      : sliding
        ? 12 + Math.sin(phase)
        : jumping
          ? frame === 0 || frame === 6
            ? 4
            : 0
          : 0;
  const lean = run ? 12 : sliding ? -18 : jumping ? 4 : inspecting ? 8 + Math.sin(phase) : 0;
  const point = (x: number, y: number) => {
    const a = (lean * Math.PI) / 180;
    return [
      112 + (x - 112) * Math.cos(a) - (y - 185) * Math.sin(a),
      185 + (x - 112) * Math.sin(a) + (y - 185) * Math.cos(a) + bob,
    ];
  };
  const leg = (offset: number, hipX: number) => {
    const cycle = phase + offset;
    const ankle = moving
      ? [
          112 + Math.cos(cycle) * (run ? 30 : COMPANION_WALK_STRIDE),
          214 - Math.max(0, -Math.sin(cycle)) * (run ? 22 : 12),
        ]
      : climbing
        ? [158 + Math.cos(cycle) * 10, 192 + Math.sin(cycle) * 18]
        : [hipX + (hipX < 112 ? -8 : 9), 214 - jumpTuck * 24];
    const hip = point(hipX, 180);
    // A forward bending knee, grounded stance, then a raised foot on the return.
    const dx = ankle[0] - hip[0],
      dy = ankle[1] - hip[1],
      length = Math.hypot(dx, dy);
    const bend =
      moving || jumping || climbing ? Math.sqrt(Math.max(0, 20 * 20 - (length / 2) ** 2)) : 0;
    const knee = [
      (hip[0] + ankle[0]) / 2 + (dy / length) * bend,
      (hip[1] + ankle[1]) / 2 - (dx / length) * bend,
    ];
    const lift = moving ? Math.max(0, -Math.sin(cycle)) : 0;
    return (
      limb([hip, knee, ankle], 15) +
      `<g transform="translate(${ankle}) rotate(${-lift * 16})">${path('M-8-3h21l6 7v6H-8z')}</g>`
    );
  };
  let art = sliding
    ? limb(
        [
          [48 + (frame % 3) * 5, 217],
          [72, 217],
        ],
        3,
      ) +
      limb(
        [
          [55, 211],
          [69, 211],
        ],
        3,
      ) +
      limb([point(103, 180), [129, 202], [117, 214]], 15) +
      path('M109 211h22l5 7v6h-27z') +
      limb([point(123, 180), [151, 205], [180, 214]], 15) +
      path('M172 211h22l5 7v6h-27z')
    : leg(Math.PI, 103) + leg(0, 123);
  if (boating) art = `<g opacity="${1 - boatAmount}">${art}</g>`;
  const waving = mode === 'wave';
  if (climbing) {
    art += limb([point(88, 139), [178, 116], [215, 87 + Math.sin(phase) * 15]], 13);
    art += path(`M209 ${82 + Math.sin(phase) * 15}h12v10h-12z`, C);
  } else if (waving) art += limb([point(88, 139), [60, 118], [63 + Math.sin(phase) * 9, 82]], 13);
  else if (inspecting) {
    const handY = 108 + Math.sin(phase) * 1.5;
    art += limb([point(88, 139), [161, 124], [201, handY]], 13);
    art += path(`M198 ${handY - 4}h9v8h-9z M204 ${handY - 2}h6v4h-6z`, C);
  }
  art +=
    `<g transform="translate(0 ${bob}) rotate(${lean} 112 185)">` +
    (waving || inspecting || climbing
      ? ''
      : path('M84 136l-19 10v21l19 12 8-12-14-9v-7l16-9z') + path('M78 158l11 7-6 9-11-7z', C)) +
    path('M82 164v-34l31-18 36 18v53H82z') +
    path('M88 89h49v16l13 12-13 5-26 26-23-26z', C) +
    path('M88 111l23 13 26-3-26 35-23-34z') +
    path('M80 92l10-35h42l13 35z') +
    path('M108 62h6v26h-6z', C) +
    path(mode === 'idle' && frame >= 5 ? 'M125 101h5v1h-5z' : 'M125 99h5v5h-5z') +
    '</g>';
  if (waving) art += path(`M${58 + Math.sin(phase) * 9} 77h10v10h-10z`, C);
  const hand = climbing
    ? [151, 163]
    : inspecting
      ? [174, 170]
      : flip
        ? [184, 158]
        : balancing
          ? [184, 145]
          : sliding
            ? [185, 123 + bob]
            : run
              ? [181 + Math.sin(phase) * 5, 122 + bob]
              : [185, 107 + bob];
  const elbow = inspecting
    ? [153, 178]
    : flip
      ? [162, 167]
      : balancing
        ? [163, 165]
        : [164, 145 + bob];
  art += limb([point(140, 139), elbow, [hand[0], hand[1] - 7]], 16);
  art += path(
    balancing
      ? `M${hand[0] - 3} ${hand[1] - 5}h6v10h-6z`
      : `M${hand[0] - 6} ${hand[1] - 9}h12v9h-12z`,
    C,
  );
  const toss = frame / 7;
  const glass = flip
    ? [184 + Math.sin(toss * Math.PI) * 8, 137 - Math.sin(toss * Math.PI) * 62]
    : [hand[0], hand[1] - 21];
  const angle = flip
    ? toss * 360
    : balancing
      ? Math.sin(phase) * 12
      : inspecting
        ? 8
        : moving
          ? Math.sin(phase) * 3
          : 0;
  art +=
    `<g transform="translate(${glass}) ${flip ? `rotate(${angle}) translate(0 21)` : `translate(0 21) rotate(${angle})`}">` +
    `<path d="M-18-49H19L13 0h-25z" fill="${C}" stroke="${P}" stroke-width="3"/>` +
    path('M-13-37H14L9-5H-8z', Y) +
    path('M-11-34h4l2 24h-4z', C) +
    path('M-19-49h39v10h-39z', C) +
    `<circle cx="-12" cy="-49" r="5" fill="${C}"/><circle cx="0" cy="-51" r="6" fill="${C}"/><circle cx="13" cy="-49" r="5" fill="${C}"/>` +
    '</g>';
  if (rocketing) {
    art =
      `<g><path d="M46 116h36v60H46z" fill="${Y}" stroke="${C}" stroke-width="4"/>` +
      `<path d="M52 124h9v36h-9z M68 124h8v36h-8z" fill="${P}"/>` +
      `<path d="M48 176l16 ${35 + Math.sin(phase) * 10} 16-${35 + Math.sin(phase) * 10}z" fill="${Y}"/>` +
      `<path d="M55 175l9 ${24 + Math.cos(phase) * 7} 9-${24 + Math.cos(phase) * 7}z" fill="${C}"/>` +
      `<path d="M44 164h40v10H44z" fill="${C}"/>` +
      art +
      '</g>';
  }
  if (parachuting) {
    art =
      `<path d="M54-7L88 138M202-7L147 138M98-16L103 135M157-16L138 135" stroke="${C}" stroke-width="3" fill="none"/>` +
      `<g transform="translate(0 -85)">` +
      `<path d="M48 80Q128 6 208 80Q194 69 181 80Q167 67 154 80Q141 66 128 80Q113 66 101 80Q88 68 75 80Q60 69 48 80Z" fill="${Y}" stroke="${C}" stroke-width="4"/>` +
      `<path d="M128 43Q105 55 101 79M128 43Q151 55 154 79" fill="none" stroke="${P}" stroke-width="4"/>` +
      '</g>' +
      art;
  }
  if (boating) {
    // Exact hull and stripe paths from assets/logo.svg. Keep the character's
    // normal scale and anchor; only the logo's wider hull is fitted to the cell.
    const rock = boarding || leaving ? 0 : Math.sin(phase) * 2;
    const paddle =
      inspecting || mode === 'wave'
        ? ''
        : `<g transform="rotate(${Math.sin(phase) * 12} 76 150)" opacity="${boatAmount}"><path d="M76 147L50 206" stroke="${C}" stroke-width="5"/><path d="M48 198l9 4-6 20-12-5z" fill="${Y}" stroke="${P}" stroke-width="2"/></g>`;
    art =
      paddle +
      art +
      `<g opacity="${boatAmount}" transform="rotate(${rock} 125 213)"><g transform="translate(19 45) scale(.85)">` +
      path('M28 151l39 19h118l37-19-37 57H66z') +
      path('M73 181h103l-7 7H80z', C) +
      '</g></g>' +
      `<path d="M47 225h24m80 0h25" stroke="${C}" stroke-width="2" opacity="${boatAmount * 0.45}"/>`;
  }
  if (pose === 'squash') {
    // Bake compression into pixels instead of shrinking a composited texture.
    art = `<g transform="translate(0 224) scale(1 .2) translate(0 -224)">${art}</g>`;
  }
  // The held squash is shown at 64px instead of the normal 42px. Compensate
  // its outline before rasterizing so the cream edge keeps the same screen width.
  const outlineRadius = pose === 'squash' ? (1.8 * 42) / 64 : 1.8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="192" viewBox="32 -60 192 288"><defs><filter id="edge" x="-20%" y="-20%" width="140%" height="140%"><feMorphology in="SourceAlpha" operator="dilate" radius="${outlineRadius}" result="outline"/><feFlood flood-color="${C}"/><feComposite in2="outline" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><g filter="url(#edge)">${art}</g></svg>`;
}
