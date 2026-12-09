import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

interface LevelShape {
  type: 'rect' | 'capsule';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hw: number;
}

interface Gate {
  anchorX: number;
  anchorY: number;
  targetX: number;
  targetY: number;
  speed: number;
  phase: number;
  thickness: number;
}

interface Level {
  id: number;
  name: string;
  subtitle: string;
  color: string;
  start: { x: number; y: number; r: number };
  end: { x: number; y: number; r: number };
  shapes: LevelShape[];
  gates: Gate[];
}

interface TargetSpec {
  id: string;
  clicksNeeded: number;
  button: number;
  points: number;
  color: string;
  label: string;
}

interface DockBay {
  id: string;
  label: string;
  shape: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface OrbitLevel {
  id: number;
  name: string;
  subtitle: string;
  pattern: string;
  speed: number;
  captureRadius: number;
  duration: number;
  wheelEnabled: boolean;
  wheelFreq: number;
  color: string;
}

interface MovingEntity {
  x: number;
  y: number;
  vx: number;
  vy: number;
  turnTimer?: number;
}

interface Engine {
  CANVAS_WIDTH: number;
  CANVAS_HEIGHT: number;
  MODES: Record<string, { id: string; orbRadius: number; corridorBonus: number }>;
  LEVELS: Level[];
  signedDistToCorridor: (px: number, py: number, level: Level, modeId: string) => number;
  computeGateSegment: (gate: Gate, elapsedSec: number, modeId: string) => { active: boolean; x1: number; y1: number; x2: number; y2: number };
  checkSweptCollision: (x0: number, y0: number, x1: number, y1: number, level: Level, modeId: string, elapsedSec: number) => { hit: boolean; reason: string | null };
  computeHardTimeLimit: (level: Level) => number;
  formatTime: (seconds: number) => string;
  DOUBLE_CLICK_WINDOW_SEC: number;
  TARGET_TYPES: Record<string, TargetSpec>;
  evaluateTargetClick: (
    targetTypeId: string,
    buttonUsed: number,
    currentClicks: number,
    elapsedSinceFirstClickSec?: number,
    maxDoubleWindowSec?: number
  ) => { status: 'hit' | 'progress' | 'wrong' | 'too_slow'; nextClicks: number };
  computeTargetScore: (basePoints: number, combo: number) => number;
  DOCK_BAYS: DockBay[];
  stepMovingEntity: (ent: MovingEntity, dt: number, minX: number, maxX: number, minY: number, maxY: number, jitterFn?: () => number) => MovingEntity;
  findHoveredDock: (x: number, y: number, bays?: DockBay[]) => DockBay | null;
  checkDropMatch: (moduleColorId: string, dock: DockBay | null) => boolean;
  ORBIT_LEVELS: OrbitLevel[];
  computeOrbiterPosition: (timeSec: number, difficultyId: string, levelIndex?: number) => { x: number; y: number };
  clampWheelRadius: (currentR: number, deltaY: number, minR: number, maxR: number) => number;
  isWheelAligned: (currentR: number, targetR: number, tolerance: number) => boolean;
  RUNNER_GROUND_Y: number;
  RUNNER_PLAYER_X: number;
  RUNNER_MODES: Record<string, { id: string; label: string; speed: number; spacing: number; cueRange: number; showFloorMarks: boolean; endless: boolean; lives: number; obstacleCount: number }>;
  RUNNER_OBSTACLES: Record<string, { id: string; requiredAction: string; cueLabel: string; width: number; height: number; gapBottom?: number; gapTop?: number; clearanceBottom: number; floorMarkLead: number; floorMarkWidth: number }>;
  createRunnerPlayer: () => { y: number; vy: number; onGround: boolean; jumpsUsed: number; slideTimer: number; actionType: string };
  evaluateRunnerInput: (player: { y: number; vy: number; onGround: boolean; jumpsUsed: number; slideTimer: number; actionType: string }, button: number, nowSec?: number) => string;
  stepRunnerPlayer: (player: { y: number; vy: number; onGround: boolean; jumpsUsed: number; slideTimer: number; actionType: string }, dt: number) => { y: number; vy: number; onGround: boolean; jumpsUsed: number; slideTimer: number };
  checkRunnerObstacleCollision: (player: { y: number; vy: number; onGround: boolean; jumpsUsed: number; slideTimer: number; actionType: string }, obs: { typeId: string; x: number }, groundY?: number) => boolean;
  nextEndlessObstacleType: (index: number) => string;
  computeRunnerStepSpacing: (modeId: string, currentSpeed?: number) => number;
  buildRunnerTrack: (modeId: string) => { obstacles: Array<{ id: number; typeId: string; worldX: number; x: number }>; finishWorldX: number; totalDistance: number };
}

function loadEngine(): Engine {
  const htmlPath = path.resolve(process.cwd(), 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const startMarker = '/* === PURE_GAME_LOGIC_START === */';
  const endMarker = '/* === PURE_GAME_LOGIC_END === */';
  const startIdx = html.indexOf(startMarker);
  const endIdx = html.indexOf(endMarker);
  assert.ok(startIdx !== -1 && endIdx !== -1, 'Pure game logic markers must exist in index.html');

  const snippet = html.slice(startIdx + startMarker.length, endIdx);
  const exportsObj: Record<string, unknown> = {};
  const wrapped = `
    ${snippet}
    __EXPORTS__.CANVAS_WIDTH = CANVAS_WIDTH;
    __EXPORTS__.CANVAS_HEIGHT = CANVAS_HEIGHT;
    __EXPORTS__.MODES = MODES;
    __EXPORTS__.LEVELS = LEVELS;
    __EXPORTS__.signedDistToCorridor = signedDistToCorridor;
    __EXPORTS__.computeGateSegment = computeGateSegment;
    __EXPORTS__.checkSweptCollision = checkSweptCollision;
    __EXPORTS__.computeHardTimeLimit = computeHardTimeLimit;
    __EXPORTS__.formatTime = formatTime;
    __EXPORTS__.DOUBLE_CLICK_WINDOW_SEC = DOUBLE_CLICK_WINDOW_SEC;
    __EXPORTS__.TARGET_TYPES = TARGET_TYPES;
    __EXPORTS__.evaluateTargetClick = evaluateTargetClick;
    __EXPORTS__.computeTargetScore = computeTargetScore;
    __EXPORTS__.DOCK_BAYS = DOCK_BAYS;
    __EXPORTS__.stepMovingEntity = stepMovingEntity;
    __EXPORTS__.findHoveredDock = findHoveredDock;
    __EXPORTS__.checkDropMatch = checkDropMatch;
    __EXPORTS__.ORBIT_LEVELS = ORBIT_LEVELS;
    __EXPORTS__.computeOrbiterPosition = computeOrbiterPosition;
    __EXPORTS__.clampWheelRadius = clampWheelRadius;
    __EXPORTS__.isWheelAligned = isWheelAligned;
    __EXPORTS__.RUNNER_GROUND_Y = RUNNER_GROUND_Y;
    __EXPORTS__.RUNNER_PLAYER_X = RUNNER_PLAYER_X;
    __EXPORTS__.RUNNER_MODES = RUNNER_MODES;
    __EXPORTS__.RUNNER_OBSTACLES = RUNNER_OBSTACLES;
    __EXPORTS__.createRunnerPlayer = createRunnerPlayer;
    __EXPORTS__.evaluateRunnerInput = evaluateRunnerInput;
    __EXPORTS__.stepRunnerPlayer = stepRunnerPlayer;
    __EXPORTS__.checkRunnerObstacleCollision = checkRunnerObstacleCollision;
    __EXPORTS__.nextEndlessObstacleType = nextEndlessObstacleType;
    __EXPORTS__.computeRunnerStepSpacing = computeRunnerStepSpacing;
    __EXPORTS__.buildRunnerTrack = buildRunnerTrack;
  `;
  vm.runInNewContext(wrapped, { __EXPORTS__: exportsObj, Math });
  return exportsObj as unknown as Engine;
}

const engine = loadEngine();

test('30 progressive levels are defined with valid French metadata', () => {
  assert.equal(engine.LEVELS.length, 30);
  engine.LEVELS.forEach((lvl, idx) => {
    assert.equal(lvl.id, idx + 1);
    assert.ok(lvl.name.length > 0);
    assert.ok(lvl.subtitle.length > 0);
    assert.ok(lvl.shapes.length >= 2);
  });
});

test('all 30 levels are solvable and non-merging across Easy, Normal, and Hard modes', () => {
  const modes = ['easy', 'normal', 'hard'];
  for (const modeId of modes) {
    const orbR = engine.MODES[modeId].orbRadius;
    for (const lvl of engine.LEVELS) {
      const sdStart = engine.signedDistToCorridor(lvl.start.x, lvl.start.y, lvl, modeId);
      const sdEnd = engine.signedDistToCorridor(lvl.end.x, lvl.end.y, lvl, modeId);
      assert.ok(sdStart <= -orbR, `Level ${lvl.id} (${modeId}) start must be safely inside corridor (sd=${sdStart})`);
      assert.ok(sdEnd <= -orbR, `Level ${lvl.id} (${modeId}) end must be safely inside corridor (sd=${sdEnd})`);

      // Verify every centerline segment is connected and unobstructed
      for (const s of lvl.shapes) {
        const res = engine.checkSweptCollision(s.x1, s.y1, s.x2, s.y2, lvl, modeId, 9999);
        const midX = (s.x1 + s.x2) * 0.5;
        const midY = (s.y1 + s.y2) * 0.5;
        const sdMid = engine.signedDistToCorridor(midX, midY, lvl, modeId);
        assert.ok(sdMid <= -orbR, `Level ${lvl.id} (${modeId}) midpoint (${midX},${midY}) must be inside corridor`);
        if (lvl.gates.length === 0) {
          assert.equal(res.hit, false, `Level ${lvl.id} (${modeId}) centerline should be collision-free`);
        }
      }
    }
  }
});

test('Level 8 and Level 29 spirals maintain solid walls between concentric rings even in Mode Facile', () => {
  const lvl8 = engine.LEVELS[7];
  const sdWall = engine.signedDistToCorridor(450, 145, lvl8, 'easy');
  assert.ok(sdWall > 10, `Spiral wall at (450,145) must remain thick in Mode Facile (sd=${sdWall})`);
  const sdLeftWall = engine.signedDistToCorridor(150, 300, lvl8, 'easy');
  assert.ok(sdLeftWall > 10, `Spiral wall at (150,300) must remain thick in Mode Facile (sd=${sdLeftWall})`);

  const lvl29 = engine.LEVELS[28];
  const sdWall29A = engine.signedDistToCorridor(450, 132, lvl29, 'easy');
  const sdWall29B = engine.signedDistToCorridor(450, 237, lvl29, 'easy');
  assert.ok(sdWall29A > 10, `Level 29 outer spiral wall must remain thick in Mode Facile (sd=${sdWall29A})`);
  assert.ok(sdWall29B > 10, `Level 29 inner spiral wall must remain thick in Mode Facile (sd=${sdWall29B})`);
});

test('swept raycast prevents fast mouse tunneling across walls', () => {
  const lvl1 = engine.LEVELS[0];
  const shortcut = engine.checkSweptCollision(130, 150, 740, 460, lvl1, 'normal', 0);
  assert.equal(shortcut.hit, true);
  assert.equal(shortcut.reason, 'wall');

  const validMove = engine.checkSweptCollision(130, 150, 740, 150, lvl1, 'normal', 0);
  assert.equal(validMove.hit, false);
});

test('moving laser gates block when extended and allow passage when retracted', () => {
  const lvl7 = engine.LEVELS[6];
  const gate = lvl7.gates[0];

  let closedTime = -1;
  let openTime = -1;
  for (let t = 0; t < 10; t += 0.05) {
    const seg = engine.computeGateSegment(gate, t, 'normal');
    if (seg.active && Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1) > 40 && closedTime < 0) {
      closedTime = t;
    }
    if (!seg.active && openTime < 0) {
      openTime = t;
    }
  }

  assert.ok(closedTime >= 0, 'Gate should close during cycle');
  assert.ok(openTime >= 0, 'Gate should open during cycle');

  const hitClosed = engine.checkSweptCollision(350, 260, 350, 340, lvl7, 'normal', closedTime);
  assert.equal(hitClosed.hit, true);
  assert.equal(hitClosed.reason, 'gate');

  const passOpen = engine.checkSweptCollision(350, 260, 350, 340, lvl7, 'normal', openTime);
  assert.equal(passOpen.hit, false);
});

test('hard mode countdown scales reasonably across 30 levels and formats cleanly', () => {
  const t1 = engine.computeHardTimeLimit(engine.LEVELS[0]);
  const t29 = engine.computeHardTimeLimit(engine.LEVELS[28]);
  const t30 = engine.computeHardTimeLimit(engine.LEVELS[29]);
  assert.ok(t1 >= 12 && t1 <= 20, `Level 1 time limit should be fair (got ${t1})`);
  assert.ok(t29 > t1 && t30 > t1, `Late level time limits (${t29}, ${t30}) should exceed Level 1 (${t1})`);
  assert.equal(engine.formatTime(0), '00:00.0');
  assert.equal(engine.formatTime(65.43), '01:05.4');
});

test('Cibles Laser enforces rapid double-click window and handles simple, double, and right clicks', () => {
  assert.deepEqual({ ...engine.evaluateTargetClick('left', 0, 0) }, { status: 'hit', nextClicks: 1 });
  assert.deepEqual({ ...engine.evaluateTargetClick('left', 2, 0) }, { status: 'wrong', nextClicks: 0 });
  assert.deepEqual({ ...engine.evaluateTargetClick('double', 0, 0, 0) }, { status: 'progress', nextClicks: 1 });
  assert.deepEqual({ ...engine.evaluateTargetClick('double', 0, 1, 0.25, 0.52) }, { status: 'hit', nextClicks: 2 });
  assert.deepEqual({ ...engine.evaluateTargetClick('double', 0, 1, 0.80, 0.52) }, { status: 'too_slow', nextClicks: 1 });
  assert.deepEqual({ ...engine.evaluateTargetClick('right', 2, 0) }, { status: 'hit', nextClicks: 1 });
  assert.deepEqual({ ...engine.evaluateTargetClick('right', 0, 0) }, { status: 'wrong', nextClicks: 0 });
  assert.equal(engine.computeTargetScore(100, 0), 100);
  assert.equal(engine.computeTargetScore(100, 4), 160);
});

test('Tri Cyber dock hover detection, color/shape matching, and random entity movement work accurately', () => {
  const cyanDock = engine.findHoveredDock(200, 500, engine.DOCK_BAYS);
  assert.ok(cyanDock);
  assert.equal(cyanDock.id, 'cyan');
  assert.equal(engine.checkDropMatch('cyan', cyanDock), true);
  assert.equal(engine.checkDropMatch('magenta', cyanDock), false);
  assert.equal(engine.findHoveredDock(50, 50, engine.DOCK_BAYS), null);
  assert.equal(engine.checkDropMatch('cyan', null), false);

  const staticEnt = engine.stepMovingEntity({ x: 100, y: 100, vx: 0, vy: 0 }, 0.5, 50, 850, 50, 550);
  assert.equal(staticEnt.x, 100);
  assert.equal(staticEnt.y, 100);

  const movingEnt = engine.stepMovingEntity({ x: 845, y: 100, vx: 120, vy: -80, turnTimer: 1.0 }, 0.1, 50, 850, 50, 550, () => 0.5);
  assert.ok(movingEnt.x <= 850 && movingEnt.x >= 50);
  assert.ok(movingEnt.vx < 0, 'Entity hitting right wall must bounce leftward');
});

test('Orbite Stable defines 20 progressive levels with bounded trajectories and deterministic wheel math', () => {
  assert.equal(engine.ORBIT_LEVELS.length, 20);
  engine.ORBIT_LEVELS.forEach((lvl, idx) => {
    assert.equal(lvl.id, idx + 1);
    assert.ok(lvl.name.length > 0);
    assert.ok(lvl.subtitle.length > 0);
    for (let t = 0; t < 16; t += 0.4) {
      const p = engine.computeOrbiterPosition(t, 'hard', idx);
      assert.ok(p.x >= 100 && p.x <= 800, `Orbit level ${lvl.id} X out of safe bounds: ${p.x}`);
      assert.ok(p.y >= 88 && p.y <= 525, `Orbit level ${lvl.id} Y out of safe bounds: ${p.y}`);
    }
  });
  assert.equal(engine.clampWheelRadius(30, -100, 18, 86), 36);
  assert.equal(engine.clampWheelRadius(20, 100, 18, 86), 18);
  assert.equal(engine.clampWheelRadius(84, -100, 18, 86), 86);
  assert.equal(engine.isWheelAligned(55, 60, 8), true);
  assert.equal(engine.isWheelAligned(45, 60, 8), false);
});

test('Sprint Néon enforces wall-with-hole single jump vs double jump vs right-click slide and 3 difficulties', () => {
  const holeObs = { typeId: 'hole', x: engine.RUNNER_PLAYER_X - 10 };
  const wallObs = { typeId: 'wall', x: engine.RUNNER_PLAYER_X - 10 };
  const barrierObs = { typeId: 'barrier', x: engine.RUNNER_PLAYER_X - 10 };

  // Standing player collides with all 3 obstacles (including lower section of hole wall)
  const standing = engine.createRunnerPlayer();
  assert.equal(engine.checkRunnerObstacleCollision(standing, holeObs), true);
  assert.equal(engine.checkRunnerObstacleCollision(standing, wallObs), true);
  assert.equal(engine.checkRunnerObstacleCollision(standing, barrierObs), true);

  // Sliding player still collides with lower wall of hole and tall wall
  const sliderAtHole = engine.createRunnerPlayer();
  assert.equal(engine.evaluateRunnerInput(sliderAtHole, 2, 0), 'right');
  assert.equal(engine.checkRunnerObstacleCollision(sliderAtHole, holeObs), true, 'Slide must hit lower wall of hole');
  assert.equal(engine.checkRunnerObstacleCollision(sliderAtHole, wallObs), true, 'Slide must hit tall wall');
  assert.equal(engine.checkRunnerObstacleCollision(sliderAtHole, barrierObs), false, 'Right-click slide must pass beneath barrier');

  // Single left click passes cleanly through the hole opening at peak, but hits tall wall & barrier
  const jumper = engine.createRunnerPlayer();
  assert.equal(engine.evaluateRunnerInput(jumper, 0, 0), 'left');
  let singleMinY = 0;
  for (let i = 0; i < 60; i++) {
    engine.stepRunnerPlayer(jumper, 0.016);
    if (jumper.y < singleMinY) singleMinY = jumper.y;
  }
  const peakSingle = { ...engine.createRunnerPlayer(), y: singleMinY, onGround: false };
  assert.equal(engine.checkRunnerObstacleCollision(peakSingle, holeObs), false, 'Single jump must pass through the wall hole');
  assert.equal(engine.checkRunnerObstacleCollision(peakSingle, wallObs), true, 'Single jump must not clear tall wall');
  assert.equal(engine.checkRunnerObstacleCollision(peakSingle, barrierObs), true, 'Single jump must hit hanging barrier');

  // Double click clears tall wall, but hits the UPPER solid section of the wall-with-hole
  const doubleJumper = engine.createRunnerPlayer();
  assert.equal(engine.evaluateRunnerInput(doubleJumper, 0, 0), 'left');
  engine.stepRunnerPlayer(doubleJumper, 0.04);
  assert.equal(engine.evaluateRunnerInput(doubleJumper, 0, 0.04), 'double');
  let doubleMinY = 0;
  for (let i = 0; i < 80; i++) {
    engine.stepRunnerPlayer(doubleJumper, 0.016);
    if (doubleJumper.y < doubleMinY) doubleMinY = doubleJumper.y;
  }
  const peakDouble = { ...engine.createRunnerPlayer(), y: doubleMinY, onGround: false };
  assert.equal(engine.checkRunnerObstacleCollision(peakDouble, holeObs), true, 'Double click must hit upper wall of hole obstacle');
  assert.equal(engine.checkRunnerObstacleCollision(peakDouble, wallObs), false, 'Double click must clear tall wall');

  // Three difficulty modes: Facile (floor marks), Normal (no marks), Difficile (endless, 5 lives)
  assert.equal(engine.RUNNER_MODES.easy.showFloorMarks, true);
  assert.equal(engine.RUNNER_MODES.easy.endless, false);
  assert.equal(engine.RUNNER_MODES.normal.showFloorMarks, false);
  assert.equal(engine.RUNNER_MODES.normal.endless, false);
  assert.equal(engine.RUNNER_MODES.hard.showFloorMarks, false);
  assert.equal(engine.RUNNER_MODES.hard.endless, true);
  assert.equal(engine.RUNNER_MODES.hard.lives, 5);
  assert.ok(engine.RUNNER_MODES.easy.spacing > engine.RUNNER_MODES.normal.spacing);
  assert.ok(engine.RUNNER_MODES.normal.speed > engine.RUNNER_MODES.easy.speed);
  assert.ok(engine.RUNNER_MODES.hard.speed > engine.RUNNER_MODES.normal.speed);

  const easyTrack = engine.buildRunnerTrack('easy');
  const normalTrack = engine.buildRunnerTrack('normal');
  const hardTrack = engine.buildRunnerTrack('hard');
  assert.equal(easyTrack.obstacles.length, 12);
  assert.equal(normalTrack.obstacles.length, 18);
  assert.equal(hardTrack.finishWorldX, Infinity);
  assert.equal(hardTrack.totalDistance, Infinity);
  assert.ok(['hole', 'wall', 'barrier'].includes(engine.nextEndlessObstacleType(0)));
  assert.ok(['hole', 'wall', 'barrier'].includes(engine.nextEndlessObstacleType(14)));

  // Spacing scales with speed so endless mode never forces an impossible transition
  assert.equal(engine.computeRunnerStepSpacing('easy'), 520);
  assert.equal(engine.computeRunnerStepSpacing('normal'), 490);
  assert.ok(engine.computeRunnerStepSpacing('hard', 325) >= 520);
  assert.ok(engine.computeRunnerStepSpacing('hard', 455) >= Math.round(455 * 1.55));
  for (let i = 1; i < hardTrack.obstacles.length; i++) {
    const gap = hardTrack.obstacles[i].worldX - hardTrack.obstacles[i - 1].worldX;
    assert.ok(gap >= 520, `Hard obstacle gap must stay wide (${gap})`);
  }

  assert.equal(engine.RUNNER_OBSTACLES.hole.cueLabel, 'CLIC GAUCHE');
  assert.equal(engine.RUNNER_OBSTACLES.wall.cueLabel, 'DOUBLE CLIC');
  assert.equal(engine.RUNNER_OBSTACLES.barrier.cueLabel, 'CLIC DROIT');
});

test('Sprint Néon Facile floor markings guarantee clearance anywhere inside each pad and leave safe recovery gaps', () => {
  const speed = engine.RUNNER_MODES.easy.speed;
  const dt = 1 / 60;

  const simulateFromPad = (typeId: 'hole' | 'wall' | 'barrier', padRatio: number) => {
    const spec = engine.RUNNER_OBSTACLES[typeId];
    const lead = spec.floorMarkLead - spec.floorMarkWidth * padRatio;
    let obsX = engine.RUNNER_PLAYER_X + lead;
    const p = engine.createRunnerPlayer();

    if (typeId === 'hole') {
      engine.evaluateRunnerInput(p, 0, 0);
    } else if (typeId === 'wall') {
      engine.evaluateRunnerInput(p, 0, 0);
      // Simulate human 0.11s second click delay
      for (let s = 0; s < 7; s++) {
        engine.stepRunnerPlayer(p, dt);
        obsX -= speed * dt;
        if (engine.checkRunnerObstacleCollision(p, { typeId, x: obsX })) return false;
      }
      engine.evaluateRunnerInput(p, 0, 0.116);
    } else {
      engine.evaluateRunnerInput(p, 2, 0);
    }

    for (let step = 0; step < 120; step++) {
      engine.stepRunnerPlayer(p, dt);
      obsX -= speed * dt;
      if (engine.checkRunnerObstacleCollision(p, { typeId, x: obsX })) return false;
      if (obsX + spec.width < engine.RUNNER_PLAYER_X - 30) return true;
    }
    return false;
  };

  for (const typeId of ['hole', 'wall', 'barrier'] as const) {
    for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
      assert.equal(
        simulateFromPad(typeId, ratio),
        true,
        `Clicking at ratio=${ratio} inside ${typeId} floor pad must clear obstacle cleanly`
      );
    }
  }

  // Verify double-jump recovery at max endless speed (455 px/s) leaves grounded margin before next obstacle
  const maxHardSpeed = 455;
  const maxHardGap = engine.computeRunnerStepSpacing('hard', maxHardSpeed);
  const p = engine.createRunnerPlayer();
  engine.evaluateRunnerInput(p, 0, 0);
  let elapsed = 0;
  for (let s = 0; s < 8; s++) {
    engine.stepRunnerPlayer(p, dt);
    elapsed += dt;
  }
  engine.evaluateRunnerInput(p, 0, elapsed);
  let peakTime = elapsed;
  let minY = 0;
  let landTime = elapsed;
  while (!p.onGround && elapsed < 2.0) {
    engine.stepRunnerPlayer(p, dt);
    elapsed += dt;
    if (p.y < minY) {
      minY = p.y;
      peakTime = elapsed;
    }
    if (p.onGround) {
      landTime = elapsed;
      break;
    }
  }
  const postPeakAirDist = (landTime - peakTime) * maxHardSpeed;
  const remainingGapOnGround = maxHardGap - postPeakAirDist;
  assert.ok(remainingGapOnGround >= 420, `Player must have generous grounded gap after landing at max speed (got ${remainingGapOnGround}px)`);
});

