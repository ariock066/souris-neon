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
