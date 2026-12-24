const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

async function startGameAtGameOver(page, { name = 'FinalLife', score = 3 } = {}) {
  await page.route('**/rest/v1/**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: '[]',
  }));
  await page.goto('/');
  await page.getByText('Set leaderboard name').click();
  await page.getByLabel('Name on the leaderboard').fill(name);
  await page.getByRole('button', { name: 'Play', exact: true }).click();

  await expect.poll(async () => page.evaluate(() => Boolean(window._game))).toBe(true);

  await page.evaluate((finalScore) => {
    window.leaderboardEntries = [
      { name: 'Ada', score: 7 },
      { name: 'Grace', score: 5 },
    ];
    const scene = window._game.scene.getScene('Game');
    scene.score = finalScore;
    scene.lives = 1;
    scene.updateHUD();
    scene.onHit();
  }, score);

  await expect.poll(async () => page.evaluate(() => {
    const scene = window._game.scene.getScene('Game');
    return scene.goContainer.visible && scene.canReplay;
  })).toBe(true);
}

test('shows the illustrated title and starts a guest game', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/');

  await expect(page).toHaveTitle('Newt Crosser');
  await expect(page.getByRole('heading', { name: 'Newt Crosser', level: 1 })).toBeVisible();
  await expect.poll(() => page.locator('.cover-art').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByLabel('Name on the leaderboard')).toBeHidden();
  await expect(page.getByRole('button', { name: 'How to play' })).toBeVisible();
  await expect(page.getByRole('link', { name: /real newt crossing/i })).toHaveAttribute('href', /bioblitz/);

  await page.getByRole('button', { name: 'Play', exact: true }).click();

  await expect.poll(async () => page.evaluate(() => {
    const splash = document.getElementById('splash');
    return {
      splashOpacity: splash ? getComputedStyle(splash).opacity : null,
      splashPointerEvents: splash ? getComputedStyle(splash).pointerEvents : null,
      canvasCount: document.querySelectorAll('#game-wrapper canvas').length,
      hasGame: Boolean(window._game),
    };
  })).toEqual({
    splashOpacity: '0',
    splashPointerEvents: 'none',
    canvasCount: 1,
    hasGame: true,
  });

  await expect(page.locator('#game-wrapper canvas')).toHaveCount(1);
  await expect(page.locator('#tutorial')).toBeHidden();
  expect(await page.evaluate(() => playerName)).toBe('');
  expect(pageErrors).toEqual([]);
});

test('newt walks through its poses only after moving and rests on respawn', async ({ page }) => {
  await page.route('**/rest/v1/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: '[]',
  }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window._game?.scene.getScene('Game').newt))).toBe(true);

  expect(await page.evaluate(() => window._game.scene.getScene('Game').newt.anims.isPlaying)).toBe(false);
  const startX = await page.evaluate(() => {
    const scene = window._game.scene.getScene('Game');
    window.walkFrames = [];
    scene.newt.on('animationupdate', (_animation, frame) => window.walkFrames.push(frame.textureFrame));
    return scene.newt.x;
  });
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.evaluate(() => window._game.scene.getScene('Game').newt.x)).toBeGreaterThan(startX);
  await expect.poll(() => page.evaluate(() => window._game.scene.getScene('Game').newt.anims.isPlaying)).toBe(false);
  expect(await page.evaluate(() => new Set(window.walkFrames).size)).toBeGreaterThanOrEqual(7);
  expect(await page.evaluate(() => window._game.scene.getScene('Game').newt.frame.name)).toBe(0);

  await page.keyboard.press('ArrowLeft');
  expect(await page.evaluate(() => window._game.scene.getScene('Game').newt.anims.isPlaying)).toBe(true);
  await page.evaluate(() => window._game.scene.getScene('Game').resetNewt());
  expect(await page.evaluate(() => {
    const newt = window._game.scene.getScene('Game').newt;
    return { walking: newt.anims.isPlaying, frame: newt.frame.name, angle: newt.angle };
  })).toEqual({ walking: false, frame: 0, angle: 0 });
});

test('shows explicit Play Again and Home actions after the final life', async ({ page }) => {
  await startGameAtGameOver(page);

  await expect.poll(async () => page.evaluate(() => {
    const scene = window._game.scene.getScene('Game');
    const gameOverTexts = scene.goContainer.list
      .filter((child) => child.text)
      .map((child) => child.text);

    return {
      isOver: scene.isOver,
      lives: scene.lives,
      score: scene.score,
      gameOverVisible: scene.goContainer.visible,
      hasGameOverTitle: gameOverTexts.includes('GAME OVER'),
      hasLeaderboardTitle: gameOverTexts.includes('TOP SCORES'),
      hasPlayAgain: gameOverTexts.includes('PLAY AGAIN'),
      hasHome: gameOverTexts.includes('HOME'),
    };
  })).toEqual({
    isOver: true,
    lives: 0,
    score: 3,
    gameOverVisible: true,
    hasGameOverTitle: true,
    hasLeaderboardTitle: true,
    hasPlayAgain: true,
    hasHome: true,
  });
});

test('Play Again starts a fresh run from the end screen', async ({ page }) => {
  await startGameAtGameOver(page, { score: 3 });

  await page.evaluate(() => {
    const scene = window._game.scene.getScene('Game');
    scene.playAgainButton.emit('pointerdown', { event: { stopPropagation() {} } });
  });

  await expect.poll(async () => page.evaluate(() => {
    const scene = window._game.scene.getScene('Game');
    return { score: scene.score, lives: scene.lives, isOver: scene.isOver };
  })).toEqual({ score: 0, lives: 3, isOver: false });
});

test('Home returns to the splash screen from the end screen', async ({ page }) => {
  await startGameAtGameOver(page);

  await page.evaluate(() => {
    const scene = window._game.scene.getScene('Game');
    scene.homeButton.emit('pointerdown', { event: { stopPropagation() {} } });
  });

  await expect.poll(async () => page.evaluate(() => {
    const splash = document.getElementById('splash');
    return {
      opacity: getComputedStyle(splash).opacity,
      pointerEvents: getComputedStyle(splash).pointerEvents,
    };
  })).toEqual({ opacity: '1', pointerEvents: 'auto' });
  await page.getByRole('button', { name: 'How to play' }).click();
  await expect(page.locator('#tutTitle')).toHaveText('Move forward');
  await expect(page.locator('#game-wrapper canvas')).toHaveCount(1);
});

test('score submissions use the atomic personal-best endpoint', async ({ page }) => {
  const requests = [];
  await page.route('**/rest/v1/**', async (route) => {
    const request = route.request();
    requests.push({ url: request.url(), method: request.method(), body: request.postDataJSON() });
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });

  await page.goto('/');
  await page.evaluate(async () => {
    playerName = 'RepeatPlayer';
    await submitScore(11);
  });

  expect(requests).toEqual(expect.arrayContaining([
    expect.objectContaining({
      url: expect.stringContaining('/rest/v1/rpc/submit_alma_bridge_newt_crosser_score'),
      method: 'POST',
      body: { player_name: 'RepeatPlayer', player_score: 11 },
    }),
  ]));
});

test('leaderboard migration keeps one case-insensitive personal best per name', () => {
  const migrationPath = path.join(__dirname, '..', 'supabase', 'migrations', '20260730_keep_highest_score_per_name.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');

  expect(sql).toMatch(/unique index[\s\S]*lower\s*\(\s*btrim\s*\(\s*name\s*\)\s*\)/i);
  expect(sql).toMatch(/on conflict\s*\(\s*\(\s*lower\s*\(\s*btrim\s*\(\s*name\s*\)\s*\)\s*\)\s*\)/i);
  expect(sql).toMatch(/greatest\s*\(/i);
});

test('practices steering and waiting for traffic before crossing', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'How to play' }).click();

  await expect(page.locator('#tutorial')).toBeVisible();
  await expect(page.locator('#tutTitle')).toHaveText('Move forward');
  await expect(page.locator('#tutProgress')).toHaveText('Practice · 1 of 4');
  expect(await page.evaluate(() => window._game.scene.getScene('Game').newt.texture.key)).toBe('newt_sheet');

  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#tutTitle')).toHaveText('Steer left and right');

  await page.waitForTimeout(120);
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#tutTitle')).toHaveText('Steer left and right');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#tutTitle')).toHaveText('Wait for a gap');
  await expect(page.locator('#tutTitle')).toHaveText('Reach the reservoir');

  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(120);
  }

  await expect(page.locator('#tutTitle')).toHaveText('Crossing complete');
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.locator('#tutorial')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window._game.scene.getScene('Game').vehicles.getLength())).toBeGreaterThan(1);
});

test('allows skipping practice into normal traffic', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'How to play' }).click();
  await page.getByRole('button', { name: 'Skip practice' }).click();

  await expect(page.locator('#tutorial')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window._game.scene.getScene('Game').vehicles.getLength())).toBeGreaterThan(1);
});

test.describe('touch play', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  async function touchDriver(page) {
    const session = await page.context().newCDPSession(page);
    return (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  }

  async function arrowCenter(page, direction) {
    const box = await page.getByRole('button', { name: 'Move ' + direction }).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  test('keeps the newt, practice instructions and thumb controls apart on small phones', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await page.getByRole('button', { name: 'How to play' }).tap();
    await expect(page.locator('#touchControls')).toBeVisible();
    const up = await arrowCenter(page, 'up');
    const down = await arrowCenter(page, 'down');
    const left = await arrowCenter(page, 'left');
    const right = await arrowCenter(page, 'right');
    expect(up.x).toBe(down.x);
    expect(up.y).toBeLessThan(down.y);
    expect(left.y).toBe(right.y);
    expect(left.x).toBeLessThan(right.x);
    expect(right.x).toBeLessThan(160);
    expect(up.x).toBeGreaterThan(160);
    const bounds = await page.evaluate(() => {
      const s = window._game.scene.getScene('Game');
      return { road: s.ROAD_TOP, newt: s.newt.getBounds().bottom };
    });
    const card = await page.locator('#tutorial').boundingBox();
    expect(card.y + card.height).toBeLessThan(bounds.road);
    for (const button of await page.locator('#touchControls button').all()) {
      const box = await button.boundingBox();
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
      expect(box.y).toBeGreaterThan(bounds.newt);
      expect(box.y + box.height).toBeLessThan(550);
    }
  });

  test('moves during a swipe, consumes it once and ignores a cancelled tap', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Play', exact: true }).tap();
    await expect(page.locator('#touchControls')).toBeVisible();
    const touch = await touchDriver(page);
    const steps = () => page.evaluate(() => {
      const s = window._game.scene.getScene('Game');
      return (s.SPAWN_Y - s.newt.y) / s.TS;
    });
    await touch('touchStart', { x: 195, y: 730 });
    await touch('touchMove', { x: 195, y: 690 });
    await expect.poll(steps).toBeCloseTo(1);
    await touch('touchMove', { x: 195, y: 620 });
    await touch('touchEnd');
    await touch('touchStart', { x: 195, y: 300 });
    await touch('touchCancel');
    await page.waitForFunction(() => {
      const s = window._game.scene.getScene('Game');
      return s.time.now - s.lastStep > 350;
    });
    expect(await steps()).toBeCloseTo(1);
  });

  test('holds to cross, stops on cancellation and waits for a new press after scoring', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Play', exact: true }).tap();
    await expect(page.locator('#touchControls')).toBeVisible();
    await page.evaluate(() => window._game.scene.getScene('Game').vehicles.clear(true, true));
    const touch = await touchDriver(page);
    const up = await arrowCenter(page, 'up');
    await touch('touchStart', up);
    await page.waitForFunction(() => {
      const s = window._game.scene.getScene('Game');
      return s.newt.y <= s.ROAD_BOT;
    });
    await touch('touchCancel');
    await page.waitForFunction(() => {
      const s = window._game.scene.getScene('Game');
      return s.time.now - s.lastStep > 350;
    });
    expect(await page.evaluate(() => window._game.scene.getScene('Game').score)).toBe(0);
    await touch('touchStart', up);
    await page.waitForFunction(() => {
      const s = window._game.scene.getScene('Game');
      return s.score === 1 && s.time.now - s.lastStep > 350;
    });
    await touch('touchEnd');
    expect(await page.evaluate(() => {
      const s = window._game.scene.getScene('Game');
      return s.newt.y === s.SPAWN_Y;
    })).toBe(true);
  });

  test('switches thumbs without dropping the next step or resuming the first hold', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Play', exact: true }).tap();
    await expect(page.locator('#touchControls')).toBeVisible();
    const touch = await touchDriver(page);
    const up = { ...await arrowCenter(page, 'up'), id: 1 };
    const left = { ...await arrowCenter(page, 'left'), id: 2 };
    await touch('touchStart', up);
    await touch('touchStart', up, left);
    await touch('touchMove', up, { ...left, x: 195 });
    await page.waitForFunction(() => {
      const s = window._game.scene.getScene('Game');
      return Number.isFinite(s.lastStep) && s.time.now - s.lastStep > 400;
    });
    await touch('touchEnd');
    const offset = await page.evaluate(() => {
      const s = window._game.scene.getScene('Game');
      return [(s.newt.x - s.boardWidth / 2) / s.TS, (s.newt.y - s.SPAWN_Y) / s.TS];
    });
    expect(offset[0]).toBeCloseTo(-1);
    expect(offset[1]).toBeCloseTo(-1);
  });

  test('supports portrait touch controls and keeps the crossing on rotation', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Newt Crosser', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Play', exact: true }).tap();
    const controls = page.getByRole('group', { name: 'Move the newt' });
    await expect(controls).toBeVisible();

    const boardState = () => page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      return {
        width: scene.boardWidth,
        height: scene.boardHeight,
        score: scene.score,
        lives: scene.lives,
        lanes: scene.lanes.length,
        progress: (scene.newt.y - scene.ROAD_BOT) / (scene.SPAWN_Y - scene.ROAD_BOT)
      };
    });
    expect(await boardState()).toMatchObject({ width: 390, height: 844, lanes: 2, progress: 1 });
    await controls.getByRole('button', { name: 'Move up' }).tap();
    await expect.poll(async () => (await boardState()).progress).toBeCloseTo(0.5);
    await page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      scene.score = 6;
      scene.lives = 2;
      scene.updateHUD();
    });

    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(boardState).toMatchObject({ width: 844, height: 390, score: 6, lives: 2, lanes: 2 });
    expect((await boardState()).progress).toBeCloseTo(0.5);
    await expect(controls).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(boardState).toMatchObject({ width: 390, height: 844, score: 6, lives: 2 });
    expect((await boardState()).progress).toBeCloseTo(0.5);
  });

  test('plays practice in portrait and accepts a swipe after rotating', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'How to play' }).tap();
    await expect(page.locator('#tutTitle')).toHaveText('Move forward');
    await page.getByRole('button', { name: 'Move up' }).tap();
    await expect(page.locator('#tutTitle')).toHaveText('Steer left and right');

    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(() => page.evaluate(() => window._game.scene.getScene('Game').boardWidth)).toBe(844);
    await expect.poll(() => page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      return scene.time.now - scene.lastStep;
    })).toBeGreaterThan(85);
    const touch = await touchDriver(page);
    await touch('touchStart', { x: 400, y: 326 });
    await touch('touchMove', { x: 340, y: 326 });
    await touch('touchEnd');

    await expect(page.locator('#tutTitle')).toHaveText('Wait for a gap');
    await expect(page.locator('#tutTitle')).toHaveText('Reach the reservoir');
  });
});

test('volunteer waits on the shoulder for a truck and keeps a clear path back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => window._game?.scene.getScene('Game')?.newt);
  const result = await page.evaluate(() => {
    const s = window._game.scene.getScene('Game');
    const { TS, lanes, cleanerSp: worker } = s;
    s.vehicles.clear(true, true);
    const x = s.boardWidth * .32;
    const car = (lane, center, speed) => {
      const v = s.createVehicle(center, lane, 'truck_red', TS * 3.8);
      Object.assign(v, { dir: lane.dir, baseSpd: speed, wm: 3.8 });
      s.vehicles.add(v);
      return v;
    };
    const truck = car(lanes[0], x, 0);
    const next = car(lanes[0], x + 6 * TS, 0);
    const passing = car(lanes[1], 0, .5);
    s.newt.setPosition(x, lanes[0].y);
    s.onHit();
    const states = new Set();
    let unsafe = false, yielded = false;
    const tick = () => {
      // Advance both the scene and Phaser's clock-driven kneeling animation.
      worker.anims.update(0, 1000 / 60);
      s.update(0, 1000 / 60);
      states.add(s.cleanerState);
      if (s.cleanerState === 'cleaning' && next.spd === 0) yielded = true;
      if (worker.visible && worker.y >= s.ROAD_TOP) {
        for (const v of [truck, next]) {
          if (Math.abs(v.x - worker.x) < v.displayWidth / 2 + TS * .6) unsafe = true;
        }
      }
    };
    for (let i = 0; i < 360; i++) tick();
    const waiting = { state: s.cleanerState, onShoulder: worker.y < s.ROAD_TOP,
      standing: worker.frame.name, untouched: s.splats[0]?.sprite.active };
    truck.baseSpd = 1;
    next.baseSpd = 1.5;
    for (let i = 0; i < 1200 && s.cleanerState !== 'idle'; i++) tick();
    return { waiting, unsafe, yielded, states: [...states], cleared: !s.splats.length,
      released: next.spd > 0, otherLaneMoving: passing.spd > 0 };
  });
  expect(result.waiting).toEqual({ state: 'waiting', onShoulder: true, standing: 8, untouched: true });
  expect(result.states).toEqual(['entering', 'waiting', 'approaching', 'cleaning', 'returning', 'exiting', 'idle']);
  expect(result).toMatchObject({ unsafe: false, yielded: true, cleared: true, released: true, otherLaneMoving: true });
});

test('rotation and new traffic keep the lower lane clear during a pickup', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => window._game?.scene.getScene('Game')?.newt);
  const result = await page.evaluate(() => {
    const s = window._game.scene.getScene('Game');
    s.vehicles.clear(true, true);
    s.newt.setPosition(s.boardWidth * .65, s.lanes[1].y);
    s.onHit();
    for (let i = 0; i < 300 && s.cleanerState !== 'cleaning'; i++) s.updateCleaner(.05);
    const lane = s.lanes[1];
    const queue = [0, 5, 10].map(offset => {
      const car = s.createVehicle(offset * s.TS, lane, 'truck_img', s.TS * 3.5);
      Object.assign(car, { dir: lane.dir, baseSpd: 1, wm: 3.5 });
      s.vehicles.add(car);
      return car;
    });
    s.scale.resize(390, 844);
    const pickupX = s.cleanerTarget.sprite.x;
    s.score = 1;
    s.onCross();
    const retained = queue.every(v => v.active);
    let clear = true;
    for (let i = 0; i < 150 && s.cleanerState !== 'exiting'; i++) {
      clear &&= queue.every(v => v.x + v.displayWidth / 2 < pickupX);
      s.cleanerSp.anims.update(0, 50);
      s.update(0, 50);
    }
    return { retained, clear, replaced: queue.every(v => !v.active), state: s.cleanerState };
  });
  expect(result).toEqual({ retained: true, clear: true, replaced: true, state: 'exiting' });
});

test('volunteer stride follows travel distance and slows to a planted stop', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => window._game?.scene.getScene('Game')?.newt);
  const walk = await page.evaluate(() => {
    const scene = window._game.scene.getScene('Game');
    scene.vehicles.clear(true, true);
    scene.newt.setPosition(scene.boardWidth * .4, scene.lanes[0].y);
    scene.onHit();
    const worker = scene.cleanerSp;
    const steps = [], poses = [];
    const start = { x: worker.x, y: worker.y };
    for (let tick = 0; tick < 1000 && scene.cleanerState === 'entering'; tick++) {
      const { x, y, frame } = worker;
      scene.updateCleaner(1 / 60);
      steps.push(Math.hypot(worker.x - x, worker.y - y) / scene.TS);
      if (worker.frame !== frame) {
        poses.push({ frame: frame.name, distance: Math.hypot(worker.x - start.x, worker.y - start.y) / scene.TS });
      }
    }
    return { steps, poses, state: scene.cleanerState };
  });
  expect(walk.state).toBe('waiting');
  expect(walk.poses.at(-1).frame).toBe(2);
  expect(walk.steps.at(-1)).toBeLessThan(walk.steps[30] / 2);
  expect(Math.max(...walk.steps)).toBeLessThanOrEqual(1.8 / 60 + .00001);
  const contacts = walk.poses.filter(pose => pose.frame === 0);
  expect(contacts.length).toBeGreaterThanOrEqual(2);
  expect(contacts[1].distance - contacts[0].distance).toBeCloseTo(1.65, 1);
});

for (const side of ['left', 'right']) {
  test(`volunteer walks from the ${side}, kneels and carries the newt away`, async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Play', exact: true }).click();

    await expect.poll(async () => page.evaluate(() => Boolean(window._game))).toBe(true);

    expect(await page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      return { texture: scene.cleanerSp.texture.key, frames: scene.cleanerSp.texture.getFrameNames().length };
    })).toEqual({ texture: 'volunteer_sheet', frames: 16 });

    const bootSpans = await page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 80;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      return scene.anims.get('volunteer_walk').frames.map(pose => {
        const frame = scene.textures.getFrame(pose.textureKey, pose.textureFrame);
        context.clearRect(0, 0, 80, 80);
        context.drawImage(frame.source.image, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, 80, 80);
        const pixels = context.getImageData(0, 56, 80, 24).data;
        let left = 80, right = 0;
        for (let y = 0; y < 24; y++) for (let x = 0; x < 80; x++) {
          if (pixels[(y * 80 + x) * 4 + 3] >= 128) {
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
        }
        return right - left + 1;
      });
    });
    expect(Math.max(...bootSpans) / Math.min(...bootSpans)).toBeGreaterThan(1.6);

    await page.evaluate((side) => {
      const scene = window._game.scene.getScene('Game');
      scene.lives = 3;
      scene.vehicles.clear(true, true);
      scene.updateHUD();
      scene.newt.setPosition(side === 'left' ? 100 : scene.scale.width - 100, scene.lanes[0].y);
      scene.onHit();
      window.cleanupFrames = [];
      window.walkFrames = [];
      scene.cleanerSp.on('animationupdate', (animation, frame) => {
        if (animation.key === 'volunteer_peel') {
          window.cleanupFrames.push({ frame: frame.textureFrame, splatActive: scene.cleanerTarget.sprite.active });
        }
        if (animation.key === 'volunteer_walk') window.walkFrames.push(frame.textureFrame);
      });
    }, side);

    await expect.poll(async () => page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      return {
        splatCount: scene.splats.length,
        cleanerState: scene.cleanerState,
        animation: scene.cleanerSp.anims?.currentAnim?.key,
        walking: scene.cleanerSp.anims?.isPlaying
      };
    })).toEqual({
      splatCount: 1,
      cleanerState: 'entering',
      animation: 'volunteer_walk',
      walking: true
    });
    expect(await page.evaluate(() => window._game.scene.getScene('Game').cleanerSp.flipX)).toBe(side === 'right');

    await expect.poll(() => page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      return { state: scene.cleanerState, animation: scene.cleanerSp.anims?.currentAnim?.key };
    })).toEqual({ state: 'cleaning', animation: 'volunteer_peel' });
    expect(await page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      return scene.cleanerSp.displayHeight / scene.TS;
    })).toBeCloseTo(2);

    await expect.poll(async () => page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      return {
        splatCount: scene.splats.length,
        cleanerState: scene.cleanerState
      };
    }), { timeout: 15000 }).toEqual({
      splatCount: 0,
      cleanerState: 'exiting'
    });
    expect(await page.evaluate(() => window.cleanupFrames.some(({ frame, splatActive }) => frame === 12 && splatActive))).toBe(true);
    expect(await page.evaluate(() => window.cleanupFrames.some(({ frame, splatActive }) => frame === 14 && !splatActive))).toBe(true);
    expect(await page.evaluate(() => window._game.scene.getScene('Game').cleanerSp.anims.currentAnim.key)).toBe('volunteer_carry');
    expect(await page.evaluate(() => window._game.scene.getScene('Game').cleanerSp.flipX)).toBe(side === 'left');
    expect(await page.evaluate(() => new Set(window.walkFrames).size)).toBeGreaterThanOrEqual(7);
    expect(await page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      return scene.cleanerSp.displayHeight / scene.TS;
    })).toBeCloseTo(2);
    await expect.poll(() => page.evaluate(() => {
      const scene = window._game.scene.getScene('Game');
      return { state: scene.cleanerState, visible: scene.cleanerSp.visible, walking: scene.cleanerSp.anims.isPlaying };
    })).toEqual({ state: 'idle', visible: false, walking: false });
  });
}

test('renders Alma Bridge Road text markings on the road itself', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => Boolean(window._game))).toBe(true);

  const roadTextExists = await page.evaluate(() => {
    const scene = window._game.scene.getScene('Game');
    const texts = scene.children.list
      .filter(child => child.type === 'Text')
      .map(child => child.text);
    return texts.includes('ALMA BRIDGE ROAD');
  });

  expect(roadTextExists).toBe(true);
});

