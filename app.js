'use strict';
// 3D 네트워크 실습실 화면임. 네트워크 동작은 engine.js(NetEngine), 실습 내용은 labs.js 가 맡고 여기서는 그리기와 조작만 함.
// 흐름: 3D 무대 -> 화면(UI) 렌더링 -> 조작 처리 -> 시작 순서임.
// 3D, LED, 터미널, 체크리스트는 모두 world 하나만 읽어서 그리므로, 상태를 바꾼 뒤 commit() 한 번이면 전부 갱신됨.
{
  const {
    parseIpv4, formatIpv4, normalizeMask, isSameNetwork, validateHostAddress,
    recordEvent, findCableAt, linkPeer, isLinkUp, isPortShutdown, deviceHasLink, plugCable, unplugCable,
    setStaticIp, setDhcpMode, restartPrinter, refreshNetworkState,
    runHostCommand, browse, createCliSession, cliPrompt, runCliCommand,
    resolveText, createProgress, advanceProgress, quizOptions, answerQuiz, startLabWorld, runSelfChecks,
    diagramViewDetail, setApChannel, setDocumentedPort, channelBusy, poeStatus, formatLogLine, isStpBlocked, traceConnection,
  } = NetEngine;

  const DESK_TOP_HEIGHT = 0.75;
  const GEAR_STACK_HEIGHT = 0.1;
  const SCENE_FONT = 'system-ui, "Segoe UI", "Malgun Gothic", sans-serif';
  const SCENE_MONO = 'ui-monospace, Consolas, "D2Coding", monospace';
  const STORAGE_KEY = 'netlab3d.progress.v1';
  const SESSION_KEY = 'netlab3d.session.v1';
  const THEME_KEY = 'netlab3d.theme';
  const LAB_PANEL_WIDTH_KEY = 'netlab3d.lab-panel-width';
  const DIAGRAM_PANEL_WIDTH_KEY = 'netlab3d.diagram-panel-width';
  const LAB_NOTE_KEY = 'netlab3d.note.';
  const labNoteDrafts = new Map();
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isHostKind = kind => kind === 'pc' || kind === 'server';
  const isGearKind = kind => kind === 'switch' || kind === 'router';

  /* ---------- 1. 3D 무대 ---------- */

  // 스위치와 라우터 모양 차이는 이 표로만 정함
  const GEAR_MODELS = {
    switch: { width: 0.9, color: '#353e45', faceColor: '#303942', portStartX: -0.16, portStepX: 0.076, subtitle: 'ETHERNET SWITCH' },
    router: { width: 0.6, color: '#4c555b', faceColor: '#404a51', portStartX: 0.04, portStepX: 0.115, subtitle: 'IP ROUTER' },
    ap: { width: 0.4, color: '#4f5964', faceColor: '#47515b', portStartX: 0.1, portStepX: 0.1, subtitle: '무선 AP' },
  };

  function createStage3D(container, callbacks) {
    if (typeof THREE === 'undefined' || typeof THREE.OrbitControls === 'undefined') return null;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (error) {
      console.error('WebGL 초기화 실패', error);
      return null;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#9e9e9e');
    const camera = new THREE.PerspectiveCamera(42, 1, 0.03, 40);
    const homeView = { position: new THREE.Vector3(0.12, 1.53, 2.7), target: new THREE.Vector3(0, 0.95, 0.02) };
    camera.position.copy(homeView.position);
    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.target.copy(homeView.target);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.minDistance = 0.3;
    controls.maxDistance = 6;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.screenSpacePanning = true;

    // 조명은 무채색 환경광 하나와 방향광 하나만 둠
    scene.add(new THREE.HemisphereLight('#ffffff', '#707070', 1.1));
    const sunLight = new THREE.DirectionalLight('#ffffff', 0.56);
    sunLight.position.set(1.6, 3.4, 2.4);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    Object.assign(sunLight.shadow.camera, { left: -3, right: 3, top: 2, bottom: -2, near: 0.5, far: 8 });
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    const pickableMeshes = [];
    const portAnchors = new Map();
    const ledMeshes = new Map();
    const screenPainters = new Map();
    const focusViews = new Map();
    const cableVisuals = new Map();
    const deviceLayer = new THREE.Group();
    scene.add(deviceLayer);
    let builtTopology = null;
    let lastWorld = null;
    let selectedEnd = null;
    let hoveredMesh = null;
    let focusGoal = null;
    let deskHalfWidth = 1.75;

    function createBox(width, height, depth, color, options = {}) {
      const material = new THREE.MeshStandardMaterial({ color, roughness: options.roughness ?? 0.7, metalness: options.metalness ?? 0.05 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
      mesh.castShadow = options.castShadow ?? true;
      mesh.receiveShadow = true;
      return mesh;
    }

    // 커넥터, 포트처럼 작은 물체는 보이지 않는 큰 상자를 붙여 클릭이 빗나가지 않게 함
    const hitProxyMaterial = new THREE.MeshBasicMaterial({ visible: false });
    function makePickable(mesh, pick, hitSize = null) {
      mesh.userData.pick = pick;
      pickableMeshes.push(mesh);
      if (hitSize) {
        const proxy = new THREE.Mesh(new THREE.BoxGeometry(...hitSize), hitProxyMaterial);
        proxy.userData.pick = pick;
        proxy.userData.visualMesh = mesh;
        mesh.add(proxy);
        pickableMeshes.push(proxy);
      }
      return mesh;
    }

    function createCanvasTexture(width, height) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const texture = new THREE.CanvasTexture(canvas);
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
      return { canvas, context: canvas.getContext('2d'), texture };
    }

    function createLabelSprite(text, scale = 1) {
      const { context, texture } = createCanvasTexture(512, 128);
      context.font = `700 54px ${SCENE_FONT}`;
      const boxWidth = Math.min(500, context.measureText(text).width + 64);
      // 이름표는 불투명한 사각 라벨로 그림
      context.fillStyle = '#2b2b2b';
      context.fillRect((512 - boxWidth) / 2, 22, boxWidth, 84);
      context.fillStyle = '#ffffff';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(text, 256, 66, 436);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
      sprite.scale.set(0.34 * scale, 0.085 * scale, 1);
      sprite.renderOrder = 10;
      return sprite;
    }

    // 화이트보드에는 지금 할 일(체크리스트 현재 단계)을 크게 적어 둠
    const BOARD_WIDTH = 1280;
    const BOARD_HEIGHT = 560;
    const BOARD_TEXT_WIDTH = BOARD_WIDTH - 120;
    const board = createCanvasTexture(BOARD_WIDTH, BOARD_HEIGHT);
    let boardContent = { caption: '', title: '', text: '', lines: [] };

    // 띄어쓰기 단위로 줄을 나누고, 한 어절이 줄보다 길면 글자 단위로 자름
    function wrapBoardText(context, value, maxWidth) {
      const lines = [];
      let line = '';
      for (const word of value.split(/\s+/).filter(Boolean)) {
        const candidate = line ? `${line} ${word}` : word;
        if (context.measureText(candidate).width <= maxWidth) { line = candidate; continue; }
        if (line) lines.push(line);
        line = '';
        for (const character of word) {
          if (context.measureText(line + character).width > maxWidth) { lines.push(line); line = ''; }
          line += character;
        }
      }
      if (line) lines.push(line);
      return lines;
    }

    function paintBoard() {
      const boardContext = board.context;
      boardContext.fillStyle = '#fbfbf8';
      boardContext.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
      boardContext.fillStyle = '#6a6a6a';
      boardContext.font = `600 30px ${SCENE_FONT}`;
      boardContext.fillText(boardContent.caption, 60, 62, BOARD_TEXT_WIDTH);
      boardContext.fillStyle = '#1d5fa8';
      boardContext.font = `700 64px ${SCENE_FONT}`;
      boardContext.fillText(boardContent.title, 60, 138, BOARD_TEXT_WIDTH);
      boardContext.strokeStyle = '#777777';
      boardContext.lineWidth = 4;
      boardContext.beginPath();
      boardContext.moveTo(60, 170);
      boardContext.lineTo(BOARD_WIDTH - 60, 170);
      boardContext.stroke();
      boardContext.fillStyle = '#202020';
      boardContext.font = `500 54px ${SCENE_FONT}`;
      const maximumLines = 4;
      let lines = boardContent.text ? wrapBoardText(boardContext, boardContent.text, BOARD_TEXT_WIDTH) : boardContent.lines;
      if (lines.length > maximumLines) lines = [...lines.slice(0, maximumLines - 1), `${lines[maximumLines - 1]} …`];
      lines.forEach((line, index) => boardContext.fillText(line, 60, 252 + index * 76, BOARD_TEXT_WIDTH));
      board.texture.needsUpdate = true;
    }

    function buildRoom() {
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), new THREE.MeshStandardMaterial({ color: '#8c8c8c', roughness: 0.95 }));
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);
      // 바닥 그리드는 0.5 단위 눈금이며 그림자가 비치도록 바닥 바로 위에 얹음
      const floorGrid = new THREE.GridHelper(16, 32, '#6e6e6e', '#7c7c7c');
      floorGrid.position.y = 0.002;
      scene.add(floorGrid);
      const wallMaterial = new THREE.MeshStandardMaterial({ color: '#cbcbcb', roughness: 1 });
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 6), wallMaterial);
      wall.position.set(0, 3, -1.75);
      scene.add(wall);
      // 방향키로 걸어 다닐 때 방 밖 빈 공간이 보이지 않도록 옆벽과 뒷벽을 둘러 막음
      for (const side of [-1, 1]) {
        const sideWall = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 6), wallMaterial);
        sideWall.rotation.y = -side * Math.PI / 2;
        sideWall.position.set(side * 7.6, 3, 3);
        scene.add(sideWall);
      }
      const backWall = new THREE.Mesh(new THREE.PlaneGeometry(16, 6), wallMaterial);
      backWall.rotation.y = Math.PI;
      backWall.position.set(0, 3, 7.6);
      scene.add(backWall);
      const baseboard = createBox(15, 0.1, 0.035, '#737373', { castShadow: false });
      baseboard.position.set(0, 0.05, -1.72);
      scene.add(baseboard);
      // 벽면 화이트보드는 왼쪽 위(장비에 가리지 않는 높이), 사무실 창은 오른쪽에 둠
      const windowX = 1.3;
      const windowFrame = createBox(1.7, 1.28, 0.045, '#787878');
      const daylight = createBox(1.61, 1.18, 0.012, '#b9bcbd', { castShadow: false });
      windowFrame.position.set(windowX, 1.79, -1.71);
      daylight.position.set(windowX, 1.79, -1.68);
      scene.add(windowFrame, daylight);
      for (const offset of [-0.27, 0.27]) {
        const mullion = createBox(0.025, 1.18, 0.026, '#787878', { castShadow: false });
        mullion.position.set(windowX + offset, 1.79, -1.66);
        scene.add(mullion);
      }
      const boardX = -1.75;
      const boardY = 1.95;
      const boardFrame = createBox(2.2, 1.0, 0.03, '#8a8a8a', { castShadow: false });
      boardFrame.position.set(boardX, boardY, -1.73);
      scene.add(boardFrame);
      const boardSurface = new THREE.Mesh(new THREE.PlaneGeometry(2.12, 0.93), new THREE.MeshStandardMaterial({ map: board.texture, roughness: 0.4 }));
      boardSurface.position.set(boardX, boardY, -1.71);
      scene.add(boardSurface);
    }

    function buildDesk(width) {
      const deskTop = createBox(width, 0.04, 1.4, '#b3b1ad', { roughness: 0.88 });
      deskTop.position.set(0, DESK_TOP_HEIGHT - 0.02, 0);
      deviceLayer.add(deskTop);
      const modestyPanel = createBox(width - 0.25, 0.32, 0.035, '#6f6f6f', { roughness: 0.85 });
      modestyPanel.position.set(0, 0.52, -0.59);
      deviceLayer.add(modestyPanel);
      for (const legX of [-(width / 2 - 0.07), width / 2 - 0.07]) {
        for (const legZ of [-0.64, 0.64]) {
          const leg = createBox(0.05, DESK_TOP_HEIGHT - 0.04, 0.05, '#4a4a4a', { metalness: 0.4 });
          leg.position.set(legX, (DESK_TOP_HEIGHT - 0.04) / 2, legZ);
          deviceLayer.add(leg);
        }
      }
    }

    function addPort(group, device, port, localPosition, ledOffset) {
      const pick = { kind: 'port', deviceId: device.id, portName: port.name };
      const socket = makePickable(createBox(0.036, 0.027, 0.008, '#14191d', { castShadow: false }), pick, [0.048, 0.039, 0.016]);
      socket.position.copy(localPosition);
      group.add(socket);
      // RJ45 테두리와 걸쇠 홈, 안쪽의 여덟 접점을 포트 좌표를 기준으로 조립함
      for (const direction of [-1, 1]) {
        const side = createBox(0.004, 0.034, 0.009, '#8c979d', { castShadow: false });
        const edge = createBox(0.046, 0.003, 0.009, '#8c979d', { castShadow: false });
        side.position.set(direction * 0.021, 0, 0.004);
        edge.position.set(0, direction * 0.016, 0.004);
        socket.add(side, edge);
      }
      const latch = createBox(0.017, 0.005, 0.003, '#0a0d10', { castShadow: false });
      latch.position.set(0, -0.012, 0.0045);
      socket.add(latch);
      for (let pin = 0; pin < 8; pin += 1) {
        const contact = createBox(0.0018, 0.006, 0.001, '#b8a16b', { castShadow: false });
        contact.position.set((pin - 3.5) * 0.0035, 0.007, 0.0045);
        socket.add(contact);
      }
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.008, 0.004), new THREE.MeshStandardMaterial({ color: '#30363a', emissive: '#000000' }));
      led.position.set(localPosition.x + ledOffset.x, localPosition.y + ledOffset.y, localPosition.z);
      group.add(led);
      const key = `${device.id}|${port.name}`;
      ledMeshes.set(key, led);
      // 포트 입구의 월드 좌표는 그룹 배치가 끝난 뒤 계산함
      portAnchors.set(key, socket);
    }

    function buildPc(device) {
      const group = new THREE.Group();
      const [positionX, positionZ] = device.position;
      group.position.set(positionX, DESK_TOP_HEIGHT, positionZ);
      const devicePick = { kind: 'device', deviceId: device.id };

      const monitorBase = makePickable(createBox(0.22, 0.015, 0.14, '#2b2e30'), devicePick);
      monitorBase.position.set(0, 0.0075, -0.02);
      const monitorNeck = makePickable(createBox(0.05, 0.18, 0.03, '#2b2e30'), devicePick);
      monitorNeck.position.set(0, 0.1, -0.04);
      const monitorBody = makePickable(createBox(0.6, 0.38, 0.035, '#222527'), devicePick);
      monitorBody.position.set(0, 0.37, -0.02);
      const screenPainter = createCanvasTexture(512, 320);
      const screen = makePickable(new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.34), new THREE.MeshBasicMaterial({ map: screenPainter.texture })), { kind: 'screen', deviceId: device.id });
      screen.position.set(0, 0.37, -0.002);
      const keyboard = makePickable(createBox(0.42, 0.018, 0.13, '#3a3d40'), devicePick);
      keyboard.position.set(0, 0.009, 0.24);
      group.add(monitorBase, monitorNeck, monitorBody, screen, keyboard);
      screenPainters.set(device.id, screenPainter);

      const towerX = device.towerSide * 0.47;
      const tower = makePickable(createBox(0.2, 0.42, 0.42, '#d8dbde', { roughness: 0.5 }), devicePick);
      tower.position.set(towerX, 0.21, 0.02);
      group.add(tower);
      const powerButton = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.006, 20), new THREE.MeshStandardMaterial({ color: '#767676' }));
      powerButton.rotation.x = Math.PI / 2;
      powerButton.position.set(towerX, 0.36, 0.232);
      const driveBay = createBox(0.15, 0.03, 0.004, '#b9bec2', { castShadow: false });
      driveBay.position.set(towerX, 0.3, 0.231);
      group.add(powerButton, driveBay);
      if (!device.ports[0].wireless) {
        addPort(group, device, device.ports[0], new THREE.Vector3(towerX - 0.02, 0.11, 0.233), new THREE.Vector3(0.042, 0, 0));
        const portLabel = createCanvasTexture(256, 64);
        portLabel.context.fillStyle = '#343f46';
        portLabel.context.font = `700 39px ${SCENE_MONO}`;
        portLabel.context.textAlign = 'center';
        portLabel.context.fillText(device.ports[0].name, 128, 47);
        const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.098, 0.025), new THREE.MeshBasicMaterial({ map: portLabel.texture, transparent: true }));
        plate.position.set(towerX - 0.02, 0.153, 0.234);
        group.add(plate);
      }

      const label = createLabelSprite(device.name);
      label.position.set(0, 0.66, -0.02);
      group.add(label);
      deviceLayer.add(group);
      group.updateMatrixWorld(true);

      const anchor = portAnchors.get(`${device.id}|${device.ports[0].name}`);
      const portPosition = anchor ? anchor.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(positionX + towerX, DESK_TOP_HEIGHT + 0.11, positionZ + 0.233);
      // 포트가 있는 본체 앞면을 화면 가운데 두고, 모니터 화면도 함께 보이게 비스듬히 바라봄
      const focusTarget = new THREE.Vector3(portPosition.x * 0.9 + positionX * 0.1, DESK_TOP_HEIGHT + 0.2, portPosition.z - 0.05);
      const sideOffset = -device.towerSide * 0.35;
      focusViews.set(device.id, { target: focusTarget, position: focusTarget.clone().add(new THREE.Vector3(sideOffset, 0.34, 1.05)) });
    }

    function buildServer(device) {
      const group = new THREE.Group();
      const [positionX, positionZ] = device.position;
      group.position.set(positionX, DESK_TOP_HEIGHT, positionZ);
      const devicePick = { kind: 'device', deviceId: device.id };
      const bodyHeight = 0.58;
      const bodyDepth = 0.5;
      const frontZ = bodyDepth / 2;
      const body = makePickable(createBox(0.26, bodyHeight, bodyDepth, '#2c3238', { metalness: 0.35, roughness: 0.45 }), devicePick);
      body.position.set(0, bodyHeight / 2, 0);
      group.add(body);
      // 앞면 통풍구 줄무늬
      for (let index = 0; index < 5; index += 1) {
        const vent = createBox(0.2, 0.008, 0.004, '#1b1f23', { castShadow: false });
        vent.position.set(0, 0.2 + index * 0.03, frontZ + 0.002);
        group.add(vent);
      }
      const screenPainter = createCanvasTexture(320, 200);
      const screen = makePickable(new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.125), new THREE.MeshBasicMaterial({ map: screenPainter.texture })), { kind: 'screen', deviceId: device.id });
      screen.position.set(0, 0.47, frontZ + 0.003);
      group.add(screen);
      screenPainters.set(device.id, screenPainter);
      addPort(group, device, device.ports[0], new THREE.Vector3(-0.02, 0.09, frontZ + 0.006), new THREE.Vector3(0.042, 0, 0));

      const label = createLabelSprite(device.name);
      label.position.set(0, bodyHeight + 0.1, 0);
      group.add(label);
      deviceLayer.add(group);
      group.updateMatrixWorld(true);

      const focusTarget = new THREE.Vector3(positionX, DESK_TOP_HEIGHT + 0.28, positionZ + frontZ);
      focusViews.set(device.id, { target: focusTarget, position: focusTarget.clone().add(new THREE.Vector3(-0.3, 0.3, 1.0)) });
    }

    function buildGear(device) {
      const model = GEAR_MODELS[device.kind];
      const group = new THREE.Group();
      const [positionX, positionZ, level = 0] = device.position;
      const rackMounted = isGearKind(device.kind);
      const baseY = DESK_TOP_HEIGHT + level * GEAR_STACK_HEIGHT + (rackMounted ? 0.035 : 0);
      group.position.set(positionX, baseY, positionZ);
      const devicePick = { kind: 'device', deviceId: device.id };
      const bodyHeight = 0.09;
      const bodyDepth = 0.42;
      const frontZ = bodyDepth / 2;
      const body = makePickable(createBox(model.width, bodyHeight, bodyDepth, model.color, { metalness: 0.08, roughness: 0.88 }), devicePick);
      body.position.set(0, bodyHeight / 2, 0);
      group.add(body);

      const portY = 0.04;
      const wiredPorts = device.ports.filter(port => !port.wireless);
      // 앞면 글자가 가로로 눌리지 않게 캔버스 가로 길이를 본체 비율에 맞춤
      const canvasWidth = Math.round(1024 * model.width / 0.9);
      const facePainter = createCanvasTexture(canvasWidth, 102);
      const faceContext = facePainter.context;
      faceContext.fillStyle = model.faceColor;
      faceContext.fillRect(0, 0, canvasWidth, 102);
      faceContext.fillStyle = '#e8eef2';
      faceContext.font = `700 28px ${SCENE_FONT}`;
      faceContext.fillText(device.hostName, 34, 44);
      faceContext.font = `400 18px ${SCENE_FONT}`;
      faceContext.fillText(device.patchPairs ? 'PASSIVE PATCH PANEL' : model.subtitle, 34, 74);
      faceContext.font = `700 20px ${SCENE_MONO}`;
      faceContext.textAlign = 'center';
      wiredPorts.forEach((port, index) => {
        const canvasX = ((model.portStartX + index * model.portStepX + model.width / 2) / model.width) * canvasWidth;
        faceContext.fillText(port.name, canvasX, 24);
      });
      const face = makePickable(new THREE.Mesh(new THREE.PlaneGeometry(model.width, bodyHeight), new THREE.MeshStandardMaterial({ map: facePainter.texture, roughness: 0.6 })), devicePick);
      face.position.set(0, bodyHeight / 2, frontZ + 0.001);
      group.add(face);

      wiredPorts.forEach((port, index) => {
        addPort(group, device, port, new THREE.Vector3(model.portStartX + index * model.portStepX, portY, frontZ + 0.006), new THREE.Vector3(0.032, 0.008, 0));
      });
      if (rackMounted) {
        for (const side of [-1, 1]) {
          const rail = createBox(0.021, bodyHeight + 0.018, 0.021, '#262e34');
          const ear = createBox(0.039, 0.074, 0.008, '#566169');
          rail.position.set(side * (model.width / 2 + 0.017), bodyHeight / 2, frontZ - 0.011);
          ear.position.set(side * (model.width / 2 + 0.006), bodyHeight / 2, frontZ + 0.005);
          group.add(rail, ear);
          for (const y of [0.022, 0.069]) {
            const screw = createBox(0.009, 0.009, 0.004, '#abb4b8', { castShadow: false });
            screw.position.set(ear.position.x, y, frontZ + 0.011);
            group.add(screw);
          }
        }
        const shelf = createBox(model.width + 0.06, 0.023, bodyDepth + 0.025, '#252e34');
        shelf.position.set(0, -0.018, 0);
        group.add(shelf);
      }
      if (device.kind === 'ap') {
        // AP 윗면 전원 LED: PoE 나 어댑터로 전기를 받으면 켜짐
        const powerLed = new THREE.Mesh(new THREE.SphereGeometry(0.011, 14, 10), new THREE.MeshStandardMaterial({ color: '#30363a', emissive: '#000000' }));
        powerLed.position.set(0, bodyHeight + 0.004, frontZ - 0.06);
        group.add(powerLed);
        ledMeshes.set(`${device.id}|power`, powerLed);
      }

      // 장비를 위아래로 쌓을 수 있으므로 이름표는 오른쪽 옆에 둠
      if (!rackMounted) {
        const label = createLabelSprite(device.name, 0.78);
        label.position.set(model.width / 2 + 0.16, bodyHeight / 2, frontZ);
        group.add(label);
      }
      deviceLayer.add(group);
      group.updateMatrixWorld(true);

      const focusTarget = new THREE.Vector3(positionX, baseY + 0.05, positionZ + frontZ);
      focusViews.set(device.id, { target: focusTarget, position: focusTarget.clone().add(new THREE.Vector3(0, 0.11, 0.83)) });
    }

    function buildRacks(devices) {
      const stacks = new Map();
      for (const device of devices.filter(item => isGearKind(item.kind))) {
        const [x, z, level = 0] = device.position;
        const key = `${x}|${z}`;
        const stack = stacks.get(key) ?? { x, z, width: 0, level: 0 };
        stack.width = Math.max(stack.width, GEAR_MODELS[device.kind].width);
        stack.level = Math.max(stack.level, level);
        stacks.set(key, stack);
      }
      for (const { x, z, width, level } of stacks.values()) {
        const height = Math.max(0.29, (level + 1) * GEAR_STACK_HEIGHT + 0.075);
        const postOffset = width / 2 + 0.04;
        for (const side of [-1, 1]) {
          const upright = createBox(0.027, height, 0.035, '#28333a');
          upright.position.set(x + side * postOffset, DESK_TOP_HEIGHT + height / 2, z + 0.16);
          const rear = createBox(0.027, height, 0.035, '#303a40');
          rear.position.set(x + side * postOffset, upright.position.y, z - 0.22);
          const sideBrace = createBox(0.027, 0.022, 0.415, '#303a40');
          sideBrace.position.set(upright.position.x, DESK_TOP_HEIGHT + height - 0.011, z - 0.03);
          deviceLayer.add(upright, rear, sideBrace);
        }
        const rearBrace = createBox(width + 0.107, 0.027, 0.027, '#303a40');
        rearBrace.position.set(x, DESK_TOP_HEIGHT + height - 0.014, z - 0.22);
        deviceLayer.add(rearBrace);
      }
    }

    function buildCables(topology) {
      for (const cable of topology.cables) {
        if (cable.wireless) continue;
        const tubeMaterial = new THREE.MeshStandardMaterial({ color: cable.color, roughness: 0.55 });
        const tube = new THREE.Mesh(new THREE.BufferGeometry(), tubeMaterial);
        tube.castShadow = true;
        deviceLayer.add(tube);
        const connectorColor = new THREE.Color(cable.color).lerp(new THREE.Color('#ffffff'), 0.35);
        const connectors = [0, 1].map(endIndex => {
          const connector = makePickable(createBox(0.032, 0.024, 0.036, connectorColor, { roughness: 0.9 }), { kind: 'connector', cableId: cable.id, endIndex }, [0.043, 0.036, 0.065]);
          const nose = createBox(0.027, 0.019, 0.022, '#667178', { castShadow: false });
          nose.position.z = -0.024;
          const clip = createBox(0.013, 0.004, 0.028, '#a5afb6', { castShadow: false });
          clip.position.set(0, 0.013, -0.008);
          connector.add(nose, clip);
          deviceLayer.add(connector);
          return connector;
        });
        cableVisuals.set(cable.id, { tube, connectors });
      }
    }

    function buildTopology(topology) {
      deviceLayer.clear();
      pickableMeshes.length = 0;
      [portAnchors, ledMeshes, screenPainters, focusViews, cableVisuals].forEach(map => map.clear());
      buildDesk(topology.deskWidth);
      deskHalfWidth = topology.deskWidth / 2;
      buildRacks(topology.devices);
      for (const device of topology.devices) {
        if (device.kind === 'pc') buildPc(device);
        else if (device.kind === 'server') buildServer(device);
        else buildGear(device);
      }
      buildCables(topology);
      builtTopology = topology;
      applyHomeView();
    }

    function cableEndPose(cable, endIndex) {
      const end = cable.ends[endIndex];
      const floorHeight = DESK_TOP_HEIGHT + 0.013;
      if (end) {
        const anchor = portAnchors.get(`${end.deviceId}|${end.portName}`).getWorldPosition(new THREE.Vector3());
        const lead = anchor.clone().add(new THREE.Vector3(0, -0.03, 0.15));
        lead.y = Math.max(lead.y, floorHeight);
        return { plugged: true, connector: anchor.clone().add(new THREE.Vector3(0, 0, 0.033)), tail: anchor.clone().add(new THREE.Vector3(0, 0, 0.051)), lead };
      }
      const [homeX, homeZ] = cable.homes[endIndex];
      const home = new THREE.Vector3(homeX, floorHeight, homeZ);
      return { plugged: false, connector: home, tail: home.clone().add(new THREE.Vector3(0, 0, -0.03)), lead: home.clone().add(new THREE.Vector3(0, 0, -0.11)) };
    }

    function updateCable(cable) {
      const visual = cableVisuals.get(cable.id);
      const poses = [cableEndPose(cable, 0), cableEndPose(cable, 1)];
      const middle = poses[0].lead.clone().add(poses[1].lead).multiplyScalar(0.5);
      middle.y = DESK_TOP_HEIGHT + 0.012;
      middle.z = Math.min(0.62, Math.max(poses[0].lead.z, poses[1].lead.z) + (poses[0].plugged || poses[1].plugged ? 0.1 : -0.06));
      const curve = new THREE.CatmullRomCurve3([poses[0].tail, poses[0].lead, middle, poses[1].lead, poses[1].tail]);
      visual.tube.geometry.dispose();
      visual.tube.geometry = new THREE.TubeGeometry(curve, 72, 0.0065, 8, false);
      poses.forEach((pose, endIndex) => {
        const connector = visual.connectors[endIndex];
        connector.position.copy(pose.connector);
        connector.rotation.y = pose.plugged ? 0 : Math.PI;
      });
    }

    function paintPcScreen(device, linkUp) {
      const { context, texture } = screenPainters.get(device.id);
      context.fillStyle = '#2c2c2c';
      context.fillRect(0, 0, 512, 320);
      context.fillStyle = '#ffffff';
      context.font = `700 38px ${SCENE_FONT}`;
      context.fillText(device.name, 32, 58);
      if (device.ip.mode === 'dhcp') {
        context.font = `600 20px ${SCENE_FONT}`;
        context.fillText('DHCP 자동', 360, 56);
      }
      context.font = `400 23px ${SCENE_MONO}`;
      context.fillText(`IP 주소     ${device.ip.address || '없음'}`, 32, 108);
      context.fillText(`마스크       ${device.ip.mask || '없음'}`, 32, 142);
      context.fillText(`게이트웨이  ${device.ip.gateway || '없음'}`, 32, 176);
      context.font = `400 19px ${SCENE_FONT}`;
      context.fillStyle = 'rgba(255,255,255,0.8)';
      context.fillText('화면을 클릭하면 IP 설정, 명령 프롬프트, 웹 브라우저', 32, 222);
      context.fillStyle = 'rgba(8, 16, 24, 0.82)';
      context.fillRect(0, 262, 512, 58);
      context.fillStyle = linkUp ? '#43d17a' : '#ff6b5e';
      context.beginPath();
      context.arc(36, 291, 10, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#ffffff';
      context.font = `500 22px ${SCENE_FONT}`;
      context.fillText(linkUp ? '네트워크 링크 켜짐' : '네트워크 링크 꺼짐', 58, 299);
      texture.needsUpdate = true;
    }

    function paintServerScreen(device, linkUp) {
      const { context, texture } = screenPainters.get(device.id);
      context.fillStyle = '#202020';
      context.fillRect(0, 0, 320, 200);
      context.fillStyle = '#e0e0e0';
      context.font = `700 32px ${SCENE_MONO}`;
      context.fillText(device.hostName, 18, 44);
      context.font = `500 24px ${SCENE_MONO}`;
      context.fillText(device.ip.address || 'NO IP', 18, 88);
      context.font = `500 22px ${SCENE_FONT}`;
      context.fillText(device.screenText ?? '웹, DNS 서비스', 18, 128);
      context.fillStyle = linkUp ? '#43d17a' : '#ff6b5e';
      context.fillText(linkUp ? 'LINK UP' : 'LINK DOWN', 18, 172);
      texture.needsUpdate = true;
    }

    function sync(world, nextSelectedEnd) {
      if (builtTopology !== world.topology) buildTopology(world.topology);
      lastWorld = world;
      selectedEnd = nextSelectedEnd;
      for (const [key, led] of ledMeshes) {
        const [deviceId, portName] = key.split('|');
        const linkUp = portName === 'power' ? Boolean(world.devices[deviceId].powered) : Boolean(isLinkUp(world, deviceId, portName));
        led.material.color.set(linkUp ? '#47e07c' : '#30363a');
        led.material.emissive.set(linkUp ? '#22b553' : '#000000');
      }
      for (const device of Object.values(world.devices)) {
        if (device.kind === 'pc') paintPcScreen(device, deviceHasLink(world, device.id));
        else if (device.kind === 'server') paintServerScreen(device, deviceHasLink(world, device.id));
      }
      for (const cable of Object.values(world.cables)) if (cableVisuals.has(cable.id)) updateCable(cable);
    }

    function goTo(view) {
      if (prefersReducedMotion) {
        camera.position.copy(view.position);
        controls.target.copy(view.target);
        focusGoal = null;
      } else {
        focusGoal = { position: view.position.clone(), target: view.target.clone() };
      }
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    function pickAt(clientX, clientY) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(pickableMeshes, false)[0];
      return hit ? hit.object : null;
    }

    const canvasElement = renderer.domElement;
    let pointerDownPosition = null;
    canvasElement.addEventListener('pointerdown', event => {
      pointerDownPosition = { x: event.clientX, y: event.clientY };
    });
    canvasElement.addEventListener('pointerup', event => {
      if (!pointerDownPosition) return;
      const movedDistance = Math.hypot(event.clientX - pointerDownPosition.x, event.clientY - pointerDownPosition.y);
      pointerDownPosition = null;
      if (movedDistance > 6) return;
      const mesh = pickAt(event.clientX, event.clientY);
      callbacks.onPick(mesh ? mesh.userData.pick : null);
    });
    canvasElement.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse' || event.buttons) return;
      hoveredMesh = pickAt(event.clientX, event.clientY);
      canvasElement.style.cursor = hoveredMesh ? 'pointer' : 'grab';
      callbacks.onHover(hoveredMesh ? hoveredMesh.userData.pick : null, event.clientX, event.clientY);
    });
    canvasElement.addEventListener('pointerleave', () => {
      hoveredMesh = null;
      callbacks.onHover(null);
    });
    controls.addEventListener('start', () => { focusGoal = null; });

    // 좁은 화면이나 넓은 책상에서도 책상 양 끝이 보이도록 전체 보기 거리를 화면 비율과 책상 폭에 맞춤
    const homeDirection = homeView.position.clone().sub(homeView.target);
    const baseHomeDistance = homeDirection.length();
    homeDirection.normalize();
    let isAtHomeView = true;
    controls.addEventListener('start', () => { isAtHomeView = false; });
    function applyHomeView() {
      if (!camera.aspect) return;
      const horizontalHalfTangent = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
      // 책상 앞쪽 PC 본체는 카메라에 더 가까워 넓게 보이므로 책상 반폭에 여유를 더 줌
      const requiredDistance = Math.max(baseHomeDistance, (deskHalfWidth * 1.12 + 0.1) / horizontalHalfTangent);
      homeView.position.copy(homeView.target).addScaledVector(homeDirection, requiredDistance);
      // 줌 아웃 한계가 전체 보기 거리보다 짧으면 OrbitControls 가 카메라를 끌어당겨 양 끝이 잘림
      controls.maxDistance = Math.max(6, requiredDistance + 1);
      // 전체 보기로 가는 중에 크기가 바뀌면 옛 목표로 끌려가지 않도록 바로 새 위치에 둠
      if (isAtHomeView) {
        camera.position.copy(homeView.position);
        controls.target.copy(homeView.target);
        focusGoal = null;
      }
    }
    const resizeObserver = new ResizeObserver(() => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      applyHomeView();
    });
    resizeObserver.observe(container);

    // 방향키와 WASD 로 1인칭처럼 걸어 다님. 위아래 방향키는 앞뒤, 좌우 방향키는 제자리 회전, A/D 는 옆걸음,
    // Q/E(또는 PageDown/PageUp)는 눈높이 내리기/올리기, R/F 는 위/아래 보기임
    const WALK_SPEED = 1.3;
    const TURN_SPEED = Math.PI * 0.55;
    const PITCH_SPEED = Math.PI * 0.4;
    const RISE_SPEED = 0.9;
    // 앉은 사람 눈높이쯤. 책상(0.75m) 위 장비를 내려다보기 좋게 낮춤
    const DEFAULT_EYE_HEIGHT = 1.2;
    const EYE_HEIGHT_LIMIT = { min: 0.35, max: 2.6 };
    const PITCH_LIMIT = { min: -THREE.MathUtils.degToRad(80), max: THREE.MathUtils.degToRad(60) };
    // shortcut: 방 경계만 막고 책상이나 장비와의 충돌은 검사하지 않음, 장비 사이를 걷는 시나리오가 생기면 충돌 상자를 추가함
    const ROOM_LIMIT = { minX: -7, maxX: 7, minZ: -1.45, maxZ: 7 };
    const WALK_KEYS = {
      ArrowUp: 'forward', KeyW: 'forward', ArrowDown: 'back', KeyS: 'back',
      ArrowLeft: 'turn-left', ArrowRight: 'turn-right', KeyA: 'strafe-left', KeyD: 'strafe-right',
      KeyQ: 'lower', PageDown: 'lower', KeyE: 'raise', PageUp: 'raise', KeyR: 'look-up', KeyF: 'look-down',
    };
    const heldWalkKeys = new Set();
    const upAxis = new THREE.Vector3(0, 1, 0);
    const ORBIT_MAX_POLAR = controls.maxPolarAngle;
    let walkEyeHeight = DEFAULT_EYE_HEIGHT;
    let isWalking = false;
    window.addEventListener('keydown', event => {
      const action = WALK_KEYS[event.code];
      if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target.closest?.('input, textarea, select, [contenteditable="true"], [role="separator"]')) return;
      // 회사 구성도 화면처럼 3D 무대가 숨어 있으면 키를 가로채지 않음
      if (!container.offsetParent) return;
      event.preventDefault();
      heldWalkKeys.add(action);
    });
    window.addEventListener('keyup', event => heldWalkKeys.delete(WALK_KEYS[event.code]));
    window.addEventListener('blur', () => heldWalkKeys.clear());

    // 걷기를 멈추고 전체 보기나 장비 보기로 가면 원래 궤도 조작 제한으로 되돌림
    function stopWalking() {
      isWalking = false;
      walkEyeHeight = DEFAULT_EYE_HEIGHT;
      controls.maxPolarAngle = ORBIT_MAX_POLAR;
    }

    function moveCameraAndTarget(offset) {
      camera.position.add(offset);
      controls.target.add(offset);
    }

    function walkByKeys(frameSeconds) {
      if (!isWalking) {
        isWalking = true;
        // 위를 올려다보면 카메라가 바라보는 점보다 낮아지므로 궤도 조작의 아래쪽 제한을 풂
        controls.maxPolarAngle = Math.PI * 0.95;
      }
      const lookOffset = controls.target.clone().sub(camera.position);
      const facing = lookOffset.clone().setY(0);
      if (facing.lengthSq() < 1e-8) return;
      facing.normalize();
      const rightSide = new THREE.Vector3(-facing.z, 0, facing.x);

      const turnDirection = (heldWalkKeys.has('turn-left') ? 1 : 0) - (heldWalkKeys.has('turn-right') ? 1 : 0);
      if (turnDirection) lookOffset.applyAxisAngle(upAxis, turnDirection * TURN_SPEED * frameSeconds);
      const pitchDirection = (heldWalkKeys.has('look-up') ? 1 : 0) - (heldWalkKeys.has('look-down') ? 1 : 0);
      if (pitchDirection) {
        const currentPitch = Math.asin(THREE.MathUtils.clamp(lookOffset.y / lookOffset.length(), -1, 1));
        const nextPitch = THREE.MathUtils.clamp(currentPitch + pitchDirection * PITCH_SPEED * frameSeconds, PITCH_LIMIT.min, PITCH_LIMIT.max);
        lookOffset.applyAxisAngle(rightSide, nextPitch - currentPitch);
      }
      controls.target.copy(camera.position).add(lookOffset);

      const riseDirection = (heldWalkKeys.has('raise') ? 1 : 0) - (heldWalkKeys.has('lower') ? 1 : 0);
      if (riseDirection) {
        walkEyeHeight = THREE.MathUtils.clamp(camera.position.y + riseDirection * RISE_SPEED * frameSeconds, EYE_HEIGHT_LIMIT.min, EYE_HEIGHT_LIMIT.max);
      }
      // 처음 걷기 시작하면 높은 전체 보기 위치에서 눈높이까지 부드럽게 내려옴
      const heightBlend = riseDirection ? 1 : 1 - Math.exp(-frameSeconds * 4);
      moveCameraAndTarget(new THREE.Vector3(0, (walkEyeHeight - camera.position.y) * heightBlend, 0));

      const move = new THREE.Vector3();
      if (heldWalkKeys.has('forward')) move.add(facing);
      if (heldWalkKeys.has('back')) move.sub(facing);
      if (heldWalkKeys.has('strafe-right')) move.add(rightSide);
      if (heldWalkKeys.has('strafe-left')) move.sub(rightSide);
      if (move.lengthSq() > 0) {
        move.normalize().multiplyScalar(WALK_SPEED * frameSeconds);
        const nextPosition = camera.position.clone().add(move);
        nextPosition.x = THREE.MathUtils.clamp(nextPosition.x, ROOM_LIMIT.minX, ROOM_LIMIT.maxX);
        nextPosition.z = THREE.MathUtils.clamp(nextPosition.z, ROOM_LIMIT.minZ, ROOM_LIMIT.maxZ);
        // 바라보는 점도 같이 옮겨야 OrbitControls 가 카메라를 원래 자리로 끌어당기지 않음
        moveCameraAndTarget(nextPosition.sub(camera.position));
      }
      focusGoal = null;
      isAtHomeView = false;
    }

    const clock = new THREE.Clock();
    function animate() {
      requestAnimationFrame(animate);
      const frameSeconds = Math.min(clock.getDelta(), 0.1);
      if (focusGoal) {
        // 프레임 속도와 상관없이 약 0.6초 안에 목표에 도달하도록 시간 기준으로 보간함
        const blend = 1 - Math.exp(-frameSeconds * 7);
        camera.position.lerp(focusGoal.position, blend);
        controls.target.lerp(focusGoal.target, blend);
        if (camera.position.distanceTo(focusGoal.position) < 0.003) focusGoal = null;
      }
      if (heldWalkKeys.size) walkByKeys(frameSeconds);
      controls.update();
      const hoveredVisualMesh = hoveredMesh?.userData.visualMesh ?? hoveredMesh;
      for (const mesh of pickableMeshes) {
        const pick = mesh.userData.pick;
        if (mesh.userData.visualMesh || (pick.kind !== 'port' && pick.kind !== 'connector')) continue;
        const isSelected = pick.kind === 'connector' && selectedEnd && selectedEnd.cableId === pick.cableId && selectedEnd.endIndex === pick.endIndex;
        if (isSelected) {
          // 선택은 깜빡이는 발광 대신 강조색 고정 표시, hover 는 살짝 밝게만 함
          mesh.material.emissive.set('#1d5fa8');
          mesh.material.emissiveIntensity = 0.8;
        } else if (mesh === hoveredVisualMesh) {
          mesh.material.emissive.set('#ffffff');
          mesh.material.emissiveIntensity = 0.25;
        } else {
          mesh.material.emissive.set('#000000');
        }
      }
      if (container.offsetParent) renderer.render(scene, camera);
    }

    buildRoom();
    animate();

    return {
      sync,
      setBoard(content) {
        boardContent = { caption: '', title: '', text: '', lines: [], ...content };
        paintBoard();
      },
      focusDevice(deviceId) {
        const view = focusViews.get(deviceId);
        if (!view) return;
        isAtHomeView = false;
        stopWalking();
        const fit = Math.max(1, 1.45 / camera.aspect);
        const position = view.position.clone().sub(view.target).multiplyScalar(fit).add(view.target);
        goTo({ target: view.target, position });
      },
      resetView() {
        isAtHomeView = true;
        stopWalking();
        goTo(homeView);
      },
      repaint() {
        paintBoard();
        if (lastWorld) sync(lastWorld, selectedEnd);
      },
    };
  }

  /* ---------- 2. 화면(UI) ---------- */

  const byId = id => document.getElementById(id);
  const elements = {
    scene: byId('scene'),
    labSelect: byId('lab-select'),
    resetButton: byId('reset-lab'),
    viewAllButton: byId('view-all'),
    actionCard: byId('action-card'),
    deviceCard: byId('device-card'),
    selectionBar: byId('selection-bar'),
    toast: byId('toast'),
    tooltip: byId('tooltip'),
    lessonTab: byId('tab-lesson'),
    devicesTab: byId('tab-devices'),
    diagramTab: byId('tab-diagram'),
    pcWindow: byId('pc-window'),
    pcWindowTitle: byId('pc-window-title'),
    pcWindowKind: byId('pc-window-kind'),
    closePcWindow: byId('close-pc-window'),
    viewButtons: [...document.querySelectorAll('[data-pc-view]')],
    ipForm: byId('ip-form'),
    ipModeInputs: [...document.querySelectorAll('input[name="ip-mode"]')],
    staticFields: byId('static-fields'),
    ipAddressInput: byId('ip-address'),
    subnetMaskInput: byId('subnet-mask'),
    gatewayInput: byId('default-gateway'),
    dnsInput: byId('dns-server'),
    ipFormMessage: byId('ip-form-message'),
    currentConfig: byId('current-config'),
    terminal: byId('terminal'),
    terminalOutput: byId('terminal-output'),
    terminalForm: byId('terminal-form'),
    terminalInput: byId('terminal-input'),
    terminalPrompt: byId('terminal-prompt'),
    browserView: byId('browser'),
    browserForm: byId('browser-form'),
    browserAddress: byId('browser-address'),
    browserPage: byId('browser-page'),
    captureWindow: byId('capture-window'),
    captureBody: byId('capture-body'),
  };

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

  const labsById = new Map(LAB_DEFINITIONS.map(lab => [lab.id, lab]));
  const course = courseGroups(LAB_DEFINITIONS);
  const orderedLabs = course.flatMap(section => section.labs);
  const displayNumbers = new Map(orderedLabs.map((lab, index) => [lab.id, index + 1]));
  const stageFor = lab => course.find(section => section.labs.includes(lab));
  let pageMode = 'home';
  const uiState = {
    activeTab: 'lesson',
    selectedEnd: null,
    deviceCardId: null,
    pcWindow: { deviceId: null, view: 'ip' },
    terminalBusy: false,
    toastTimer: null,
    labMode: 'guided',
    traceIndex: 0,
    viewedTraceAt: null,
    captureOpen: false,
    capturePacket: null,
    captureField: null,
    captureDraft: '',
    captureClosedLayers: new Set(['frame']),
  };
  let world = null;
  // baseLab 은 목록에서 고른 실습, currentLab 은 지금 진행하는 실습(복습 모드면 복습용으로 바꾼 것)
  let baseLab = null;
  let currentLab = null;
  let progress = null;
  let terminalSessions = {};
  let browserPages = {};
  const savedProgress = loadSavedProgress();
  let storedSession = readSession();

  function loadSavedProgress() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return { completedLabIds: new Set(Array.isArray(parsed.completedLabIds) ? parsed.completedLabIds : []), lastLabId: parsed.lastLabId };
    } catch (error) {
      return { completedLabIds: new Set(), lastLabId: null };
    }
  }

  // 샌드박스 iframe 처럼 저장소 접근 자체가 막힌 곳에서는 null 을 돌려줌
  function browserStorage() {
    try {
      return window.localStorage;
    } catch (error) {
      return null;
    }
  }

  function readSession() {
    try {
      const saved = JSON.parse(browserStorage()?.getItem(SESSION_KEY) ?? 'null');
      const lab = labsById.get(saved?.labId);
      if (lab && saved.world?.devices && saved.world?.cables && saved.world?.topology
          && Array.isArray(saved.world.events) && Number.isInteger(saved.progress?.stepIndex)) return saved;
    } catch (error) {
      // 진행 기록은 별도 키에 있으므로 마지막 작업만 새로 시작할 수 있음
    }
    return null;
  }

  function storeProgress() {
    savedProgress.lastLabId = baseLab.id;
    try {
      const storage = browserStorage();
      if (!storage) return;
      storage.setItem(STORAGE_KEY, JSON.stringify({ completedLabIds: [...savedProgress.completedLabIds], lastLabId: baseLab.id }));
      // 뷰에서 다시 계산하는 STP/포트 채널 Map을 제외하고 시뮬레이션과 콘솔 상태를 저장함
      const { stp, stpSignature, etherChannels, ...snapshot } = world;
      storage.setItem(SESSION_KEY, JSON.stringify({
        labId: baseLab.id, mode: uiState.labMode, world: snapshot, progress, terminalSessions, browserPages,
        activeTab: uiState.activeTab, selectedEnd: uiState.selectedEnd, traceIndex: uiState.traceIndex,
        captureOpen: uiState.captureOpen,
      }));
    } catch (error) {
      // 저장소를 쓸 수 없는 환경이면 진행 기록 없이 계속함
    }
  }

  function showToast(message, tone = '') {
    elements.toast.textContent = message;
    elements.toast.className = `toast show ${tone}`;
    clearTimeout(uiState.toastTimer);
    uiState.toastTimer = setTimeout(() => { elements.toast.className = 'toast'; }, 3600);
  }

  /* 실습 시작과 진행 */

  function startLab(labId, mode = 'guided', options = {}) {
    closeLabNote();
    storedSession = null;
    baseLab = labsById.get(labId) ?? LAB_DEFINITIONS[0];
    uiState.labMode = mode === 'review' && baseLab.review ? 'review' : 'guided';
    currentLab = uiState.labMode === 'review' ? reviewLabOf(baseLab) : baseLab;
    // 자유 실습실은 빈 구성도나 소규모 사무실 복제에서 시작함. options.start 로 고를 수 있음
    world = currentLab.free ? FreeLab.createStartWorld(options.start ?? currentLab.start) : startLabWorld(currentLab);
    freeState.lastResult = null;
    progress = createProgress(world);
    terminalSessions = {};
    resetTerminalInput();
    browserPages = {};
    uiState.selectedEnd = null;
    uiState.deviceCardId = null;
    uiState.traceIndex = 0;
    uiState.viewedTraceAt = null;
    // 패킷 분석 실습은 캡처 창을 열어 둔 채 시작함. 다른 자유 실습실은 안내 탭 버튼으로 엶
    if (currentLab.free) PacketLab.ensureCapture(world, currentLab);
    uiState.captureOpen = Boolean(currentLab.packet);
    uiState.capturePacket = null;
    uiState.captureField = null;
    uiState.captureDraft = world.capture?.filterText ?? '';
    if (currentLab.trafficTarget) Object.assign(freeState.form, { sourceId: currentLab.trafficTarget.sourceId, targetAddress: currentLab.trafficTarget.address });
    closePcWindow();
    updateBoard();
    stage?.resetView();
    commit();
    writePageHash();
  }

  function restoreSession(saved) {
    baseLab = labsById.get(saved.labId);
    uiState.labMode = saved.mode === 'review' && baseLab.review ? 'review' : 'guided';
    currentLab = uiState.labMode === 'review' ? reviewLabOf(baseLab) : baseLab;
    world = { ...saved.world, stp: null, stpSignature: '' };
    progress = saved.progress;
    terminalSessions = saved.terminalSessions ?? {};
    browserPages = saved.browserPages ?? {};
    uiState.selectedEnd = saved.selectedEnd;
    uiState.traceIndex = saved.traceIndex ?? 0;
    uiState.captureOpen = Boolean(saved.captureOpen);
    uiState.captureDraft = world.capture?.filterText ?? '';
    uiState.viewedTraceAt = world.lastTrace?.sequence ?? 0;
    if (currentLab.free) PacketLab.ensureCapture(world, currentLab);
    updateBoard();
    selectTab(['diagram', 'devices'].includes(saved.activeTab) ? saved.activeTab : 'lesson', false);
    storedSession = null;
    commit();
  }

  function resetLab() {
    startLab(baseLab.id, uiState.labMode);
    showToast('실습을 초기화했습니다.');
  }

  function commit() {
    refreshNetworkState(world);
    // 구성도 탭을 보고 있는 동안 새 통신이 생기면 "봤다"는 기록도 함께 남김
    if (uiState.activeTab === 'diagram' && (world.lastTrace?.sequence ?? 0) !== uiState.viewedTraceAt) recordDiagramView(false);
    const result = advanceProgress(currentLab, world, progress);
    if (result.regressed) showToast('완료 조건이 충족되지 않습니다. 체크리스트를 확인하세요.', 'bad');
    if (result.finishedNow && !savedProgress.completedLabIds.has(currentLab.id)) {
      savedProgress.completedLabIds.add(currentLab.id);
      showToast(`${labProgressLabel(currentLab)} 통과 (${currentLab.steps.length}/${currentLab.steps.length}).`, 'ok');
    }
    stage?.sync(world, uiState.selectedEnd);
    renderLabSelect();
    renderActionCard();
    renderLessonTab();
    renderDevicesTab();
    renderDiagramTab();
    renderSelectionBar();
    renderDeviceCard();
    renderPcWindowConfig();
    renderCaptureWindow();
    storeProgress();
  }

  // 한 단계씩 보기에서 연 프레임을 기록함. 멈춘 단계를 열었는지가 자유 실습실 시연 예제의 판정 근거임
  function recordTraceView() {
    const frames = world.lastTrace?.frames ?? [];
    const index = Math.max(0, Math.min(frames.length - 1, uiState.traceIndex));
    const frame = frames[index];
    if (currentLab.free && frame) recordEvent(world, 'free-trace-view', { index, frameKind: frame.kind, code: frame.kind === 'stop' ? frame.code : null });
    recordDiagramView(true);
  }

  function recordDiagramView(withCommit) {
    recordEvent(world, 'view-diagram', diagramViewDetail(world));
    uiState.viewedTraceAt = world.lastTrace?.sequence ?? 0;
    if (withCommit) commit();
  }

  const textOf = value => resolveText(value, world, progress.enteredSequence);
  const displayTitle = lab => lab.title.replace(/^(리눅스|패킷 분석) \d+:\s*|^시연:\s*/u, '');
  const displayNumber = lab => displayNumbers.get(lab.baseId ?? lab.id);
  const labHeading = lab => displayNumber(lab) ? `실습 ${displayNumber(lab)}. ${displayTitle(lab)}` : displayTitle(lab);
  const labProgressLabel = lab => `실습 ${displayNumber(lab)}${lab.isReview ? ' 복습' : ''}`;

  /* 상태 설명 문구 */

  function describePort(deviceId, portName) {
    const peer = linkPeer(world, deviceId, portName);
    if (peer) {
      const peerText = `${world.devices[peer.deviceId].name} ${peer.portName}`;
      return isLinkUp(world, deviceId, portName)
        ? { linkUp: true, text: `링크 켜짐, ${peerText} 와 연결` }
        : { linkUp: false, text: `링크 꺼짐, ${peerText} 와 배선 연결됨. ${isPortShutdown(world, deviceId, portName) || isPortShutdown(world, peer.deviceId, peer.portName) ? '포트 관리 상태를 확인하세요.' : '경로의 배선, 전원, 포트 속도를 확인하세요.'}` };
    }
    const found = findCableAt(world, deviceId, portName);
    if (found) return { linkUp: false, text: `${found.cable.name} 꽂힘, 반대쪽 끝이 다른 장비에 꽂혀 있지 않아 링크 꺼짐` };
    return { linkUp: false, text: '비어 있음' };
  }

  // 스위치 포트는 VLAN, 트렁크 여부, 라우터 포트는 IP 를 짧게 보여 줌
  function portSettingText(device, portName) {
    if (device.patchPairs) return `패시브 연결 → ${device.patchPairs[portName]}`;
    if (device.kind === 'switch') {
      const config = device.switchConfig.ports[portName];
      const modeText = config.mode === 'trunk' ? '트렁크' : `VLAN ${config.accessVlan}`;
      return config.shutdown ? `${modeText}, 꺼짐(shutdown)` : modeText;
    }
    if (device.kind === 'router') {
      const config = device.routerConfig.interfaces[portName];
      const addressText = config.address ? `${config.address}/${normalizeMask(config.mask)?.prefixLength ?? ''}` : 'IP 없음';
      return config.shutdown ? `${addressText}, 꺼짐(shutdown)` : addressText;
    }
    return '';
  }

  function describeCableEnd(cable, endIndex) {
    const end = cable.ends[endIndex];
    return end ? `${world.devices[end.deviceId].name} ${end.portName}` : '책상 위 (빠져 있음)';
  }

  function formatIp(device) {
    const ip = device.ip;
    if (!ip.address) return ip.mode === 'dhcp' ? 'DHCP 자동, 아직 주소 없음' : 'IP 미설정';
    const prefixLength = normalizeMask(ip.mask)?.prefixLength;
    const parts = [`${ip.address}${prefixLength !== undefined ? `/${prefixLength}` : ''}${ip.mode === 'dhcp' ? ' (DHCP)' : ''}`];
    if (ip.gateway) parts.push(`게이트웨이 ${ip.gateway}`);
    if (ip.dns) parts.push(`DNS ${ip.dns}`);
    return parts.join(', ');
  }

  function deviceButtons(device, primaryFirst) {
    if (device.kind === 'ap' || device.patchPairs) return '';
    if (isGearKind(device.kind)) {
      return `<button type="button" class="small${primaryFirst ? ' primary' : ''}" data-action="open-pc" data-device="${device.id}" data-view="terminal">콘솔 열기 (CLI)</button>`;
    }
    return `<button type="button" class="small${primaryFirst ? ' primary' : ''}" data-action="open-pc" data-device="${device.id}" data-view="ip">IP 설정</button>
      <button type="button" class="small" data-action="open-pc" data-device="${device.id}" data-view="terminal">${LinuxLab.isLinux(world, device.id) ? '터미널 (리눅스)' : '명령 프롬프트'}</button>
      <button type="button" class="small" data-action="open-pc" data-device="${device.id}" data-view="browser">웹 브라우저</button>
      ${device.services?.print ? `<button type="button" class="small" data-action="restart-printer" data-device="${device.id}">프린터 재시작</button>` : ''}`;
  }

  /* 상단 실습 선택 */

  function renderLabSelect() {
    const groups = new Map();
    for (const lab of [...orderedLabs, labsById.get('free-sandbox')]) {
      const doneText = savedProgress.completedLabIds.has(lab.id) ? ' (완료)' : '';
      const reviewText = savedProgress.completedLabIds.has(`${lab.id}#review`) ? ' (복습 완료)' : '';
      const option = `<option value="${escapeHtml(lab.id)}"${lab === baseLab ? ' selected' : ''}>${displayNumber(lab) ? `${displayNumber(lab)}. ` : ''}${escapeHtml(displayTitle(lab))}${doneText}${reviewText}</option>`;
      const group = stageFor(lab)?.title ?? '자유 실습실';
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(option);
    }
    const groupHtml = [...groups].map(([group, options]) => `<optgroup label="${escapeHtml(group)}">${options.join('')}</optgroup>`).join('');
    const roadmapOptions = LAB_ROADMAP.map(item => `<option disabled>${item.number}. ${escapeHtml(item.title)} (준비 중)</option>`);
    elements.labSelect.innerHTML = groupHtml + roadmapOptions.join('');
  }

  function homeSelection() {
    const active = baseLab ?? labsById.get(storedSession?.labId);
    if (active) {
      const activeProgress = progress ?? storedSession.progress;
      const review = currentLab?.isReview ?? storedSession?.mode === 'review';
      const steps = review ? active.review.steps : active.steps;
      if (!steps.length || activeProgress.stepIndex < steps.length) {
        return { lab: active, step: steps[activeProgress.stepIndex], index: activeProgress.stepIndex, total: steps.length, resume: true, review };
      }
    }
    return { lab: orderedLabs[0], resume: false };
  }

  function renderHome() {
    const { lab, step, index, total, resume, review } = homeSelection();
    const stageLine = resume ? (step ? `진행 중 (${index + 1}/${total}단계)` : '저장된 작업대') : '난이도 기초';
    const task = step ? step.instruction : resume ? '마지막 작업대의 장비와 배선을 엽니다.' : '두 PC를 스위치에 연결하고, 링크 LED를 확인한 뒤 Ping을 보내세요.';
    byId('home-topology').hidden = resume;
    byId('home-task').innerHTML = `
      <div class="home-task-copy">
        ${resume ? '' : '<p class="home-eyebrow">첫 실습</p>'}
        <h2 id="home-heading" tabindex="-1">${escapeHtml(displayTitle(lab))}${review ? ' 복습' : ''}</h2>
        <p class="home-step">${stageLine}</p><p class="home-task-description">${task}</p>
      </div>
      <button type="button" class="${resume ? 'home-resume-action' : 'primary'}" data-action="${resume ? 'resume-lab' : 'workbook-open'}" data-option="${escapeHtml(lab.id)}">${resume ? '이어서 하기' : '랜선 연결 실습 시작'}</button>`;
  }

  function renderWorkbook() {
    const filter = byId('workbook-topic');
    const topic = filter.value;
    const ccnaOnly = byId('workbook-ccna').checked;
    const kind = byId('workbook-kind').value;
    const previouslyOpen = new Set([...byId('workbook-list').querySelectorAll('details[open]')].map(section => section.id));
    const entries = orderedLabs.map(lab => ({ lab, ...workbookDetails(lab) }));
    const topics = [...new Set(entries.map(entry => entry.topic))];
    filter.innerHTML = '<option value="">전체 주제</option>' + topics.map(name => `<option>${escapeHtml(name)}</option>`).join('');
    filter.value = topic;
    const done = lab => savedProgress.completedLabIds.has(lab.id);
    const filtered = entries.filter(entry => (!topic || entry.topic === topic) && (!ccnaOnly || entry.lab.ccna?.length) && (!kind || entry.lab[kind]));
    byId('workbook-progress').textContent = `완료 ${filtered.filter(({ lab }) => done(lab)).length} / ${filtered.length}개`;
    const sections = course.map((section, index) => ({
      ...section, index, rows: filtered.filter(({ lab }) => section.labs.includes(lab)),
    })).filter(section => section.rows.length);
    byId('workbook-list').innerHTML = sections.map((section, index) => {
      const id = `course-${section.id}`;
      const open = kind || topic || ccnaOnly || previouslyOpen.has(id) || (!previouslyOpen.size && index === 0);
      return `<details class="workbook-stage" id="${id}"${open ? ' open' : ''}>
        <summary><strong>${section.index + 1}. ${section.title}</strong><small>${section.rows.length}개</small></summary>
        <p>${section.goal}</p>
        <ol class="workbook-list">${section.rows.map(({ lab, topic, level }) => {
          const label = done(lab) ? '다시 풀기' : '열기';
          const review = savedProgress.completedLabIds.has(`${lab.id}#review`) ? '<span>복습 완료</span>' : '';
          return `<li class="workbook-row"><div>
            <h4>${escapeHtml(labHeading(lab))}</h4><p>${escapeHtml(lab.learning ?? lab.goal)}</p>
            <div class="workbook-meta"><span>${escapeHtml(topic)}</span><span>${escapeHtml(level)}</span>
              ${lab.ccna?.length ? '<span class="ccna-tag">CCNA</span>' : ''}<span>${done(lab) ? '완료' : '미완료'}</span>${review}</div>
          </div><button type="button" class="small" data-action="workbook-open" data-option="${escapeHtml(lab.id)}" aria-label="${escapeHtml(labHeading(lab) + ' ' + label)}">${label}</button></li>`;
        }).join('')}</ol></details>`;
    }).join('') || '<p>조건에 맞는 실습이 없습니다.</p>';
  }

  /* CCNA 실습 공통 조각: 상황, 명령 안내, 정리 보고서, 시험 범위 */

  const DEFAULT_REPORT_LABELS = { symptom: '증상', evidence: '확인한 증거', cause: '원인', fix: '해결 방법' };

  function situationHtml() {
    if (!currentLab.situation) return '';
    return `<div class="situation"><b>${currentLab.isReview ? '복습 상황' : currentLab.number === 1 ? '업무 요청' : '회사 상황'}</b>${escapeHtml(currentLab.situation)}</div>`;
  }

  function commandGuideHtml(guide) {
    const osLabel = { ios: 'Cisco IOS 명령', linux: '리눅스 셸 명령' }[guide.os] ?? 'PC 명령 (Windows)';
    const badge = ['ios', 'linux'].includes(guide.os) ? guide.os : 'pc';
    return `<div class="cmd-guide"><p><span class="os-badge ${badge}">${osLabel}</span> <b>어디서</b> ${escapeHtml(guide.where)}</p>
      <code>${escapeHtml(guide.text)}</code>${guide.what ? `<p><b>하는 일</b> ${escapeHtml(guide.what)}</p>` : ''}<p><b>출력에서 볼 곳</b> ${escapeHtml(guide.look)}</p></div>`;
  }

  function reportHtml() {
    if (!currentLab.report) return '';
    const labels = { ...DEFAULT_REPORT_LABELS, ...(currentLab.reportLabels ?? {}) };
    const rows = Object.keys(DEFAULT_REPORT_LABELS)
      .map(key => `<tr><th scope="row">${escapeHtml(labels[key])}</th><td>${escapeHtml(textOf(currentLab.report[key]))}</td></tr>`)
      .join('');
    return `<table class="report"><caption>정리 보고서</caption><tbody>${rows}</tbody></table>`;
  }

  function modeToggleHtml() {
    if (!baseLab.review) return '';
    const button = (mode, label) => `<button type="button" class="small" data-action="set-mode" data-view="${mode}" aria-pressed="${uiState.labMode === mode}">${label}</button>`;
    return `<div class="mode-toggle" role="group" aria-label="실습 방식">${button('guided', '따라 하기')}${button('review', '복습 (새 장애)')}</div>`;
  }

  function ccnaHtml() {
    const topics = baseLab.ccna ?? [];
    if (!topics.length && !baseLab.support) return '';
    const rows = topics.map(item => {
      const badge = item.v11 && item.v20 ? '<span class="badge both">공통</span>' : item.v11 ? '<span class="badge v11">v1.1 에만</span>' : '<span class="badge v20">v2.0 에만</span>';
      return `<tr><td>${escapeHtml(item.topic)} ${badge}</td><td>${escapeHtml(item.v11 ?? '없음')}</td><td>${escapeHtml(item.v20 ?? '없음')}</td></tr>`;
    }).join('');
    const previous = elements.lessonTab.querySelector(".ccna");
    const isOpen = previous?.dataset.lab === currentLab.id && previous.open;
    return `<details class="ccna" data-lab="${escapeHtml(currentLab.id)}"${isOpen ? " open" : ""}><summary>CCNA 200-301 시험 범위 연결</summary>
      ${topics.length ? `<table class="ccna-table"><thead><tr><th>주제</th><th>v1.1</th><th>v2.0</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
      ${baseLab.support ? `<p class="support-note"><b>참고</b>${escapeHtml(baseLab.support)}</p>` : ''}
      <p class="muted small-note">항목 번호는 Cisco 공식 시험 주제 PDF 기준입니다 (${escapeHtml(CCNA_EXAM_INFO.checkedOn)} 확인). ${escapeHtml(CCNA_EXAM_INFO.note)}</p></details>`;
  }

  /* 지금 할 일 카드 */

  // 벽 칠판에 지금 할 단계 번호와 지시문을 적음. 단계가 없는 자유 실습은 실습 구성을 적음
  function updateBoard() {
    if (!stage) return;
    const steps = currentLab.steps;
    if (!steps.length) {
      stage.setBoard({ title: labHeading(currentLab), lines: world.topology.boardLines ?? [] });
      return;
    }
    const caption = labHeading(currentLab);
    if (progress.stepIndex >= steps.length) {
      stage.setBoard({ caption, title: `실습 완료 (${steps.length} / ${steps.length})`, text: '모든 단계를 마쳤습니다. 오른쪽 안내에서 정리 보고서를 확인하세요.' });
      return;
    }
    const holder = document.createElement('div');
    holder.innerHTML = steps[progress.stepIndex].instruction;
    stage.setBoard({ caption, title: `지금 할 일  ${progress.stepIndex + 1} / ${steps.length}`, text: holder.textContent.trim() });
  }

  function renderActionCard() {
    const steps = currentLab.steps;
    updateBoard();
    if (currentLab.free && !steps.length) {
      elements.actionCard.innerHTML = freeActionCardHtml();
      return;
    }
    let html = '';
    if (progress.lastCompletedIndex !== null) {
      const doneStep = steps[progress.lastCompletedIndex];
      html += `<details class="just-done"${progress.stepIndex >= steps.length ? '' : ' open'}><summary>완료 근거</summary><p>${textOf(doneStep.explanation)}</p></details>`;
    }
    if (progress.stepIndex >= steps.length) {
      const nextLab = orderedLabs[orderedLabs.indexOf(baseLab) + 1];
      const reviewButton = baseLab.review && !currentLab.isReview
        ? '<button type="button" class="primary" data-action="set-mode" data-view="review">복습</button>' : '';
      html += `<p class="card-label">${escapeHtml(labProgressLabel(currentLab))} 완료</p>
        <p class="instruction">완료 조건 ${steps.length}/${steps.length} 충족.</p>
        <p>${currentLab.summary}</p>${reportHtml()}
        <div class="hint-row">${reviewButton}${nextLab ? `<button type="button"${reviewButton ? '' : ' class="primary"'} data-action="next-lab">다음 <span class="next-lab-name">${escapeHtml(labHeading(nextLab))}</span></button>` : `<span>${baseLab.free ? '현재 구성을 유지합니다.' : '과정의 마지막 실습입니다.'}</span>`}
        <button type="button" data-action="go-home">홈으로</button><button type="button" data-action="reset-lab">초기화</button></div>`;
    } else {
      const step = steps[progress.stepIndex];
      const hintLabels = ['힌트 1: 확인 위치', '힌트 2: 확인 방법', '정답 보기'];
      html += `<div class="card-head-row"><p class="card-label">${escapeHtml(labProgressLabel(currentLab))} 지금 할 일 (${progress.stepIndex + 1}/${steps.length})</p>${modeToggleHtml()}</div>
        ${progress.stepIndex === 0 ? situationHtml() : ''}<p class="instruction">${step.instruction}</p>`;
      // 따라 하기는 명령 안내를 바로 보여 주고, 복습은 힌트 2 에서만 보여 줌
      if (step.command && (!currentLab.isReview || progress.hintLevel >= 2)) html += commandGuideHtml(step.command);
      if (step.quiz) {
        const options = quizOptions(step, world, progress.enteredSequence);
        html += `<p class="quiz-question"><b>${step.quiz.acceptAny ? '예상 기록' : '예상 문제'}</b>${textOf(step.quiz.question)}</p>
          <div class="quiz-options">${options.map(option => `<button type="button" data-action="quiz-answer" data-option="${escapeHtml(option)}">${escapeHtml(option)}</button>`).join('')}</div>`;
      }
      const shortcut = step.shortcut;
      if (shortcut) html += `<button type="button" class="small primary" data-action="open-pc" data-device="${escapeHtml(shortcut.deviceId)}" data-view="terminal">${escapeHtml(shortcut.label)}</button>`;
      else if (currentLab.number === 1 && progress.stepIndex < 2) html += '<button type="button" class="small" data-action="open-device-list">장비 목록</button>';
      html += `<div class="hint-row">${progress.hintLevel < 3 ? `<button type="button" class="small" data-action="hint">${hintLabels[progress.hintLevel]}</button>` : ''}</div>`;
      if (progress.hintLevel >= 1) html += `<p class="hint-text"><b>힌트 1: 확인 위치</b>${textOf(step.hints[0])}</p>`;
      if (progress.hintLevel >= 2) html += `<p class="hint-text"><b>힌트 2: 확인 방법</b>${textOf(step.hints[1])}</p>`;
      if (progress.hintLevel >= 3) html += `<p class="hint-text"><b>정답</b>${textOf(step.answer)}</p>`;
    }
    elements.actionCard.innerHTML = html;
  }

  /* 실습 안내 탭 */

  function renderLessonTab() {
    if (currentLab.free) {
      renderFreeLabTab();
      return;
    }
    const steps = currentLab.steps;
    const complete = progress.stepIndex >= steps.length;
    const terms = currentLab.terms
      .map(term => `<dt>${escapeHtml(term.term)} <span>(${escapeHtml(term.english)})</span></dt><dd>${term.meaning}</dd>`)
      .join('');
    const hostStatus = Object.values(world.devices)
      .filter(device => isHostKind(device.kind))
      .map(device => {
        const port = device.ports[0];
        const portState = describePort(device.id, port.name);
        return `<li><span class="dot${portState.linkUp ? ' on' : ''}"></span><div><strong>${escapeHtml(device.name)} ${escapeHtml(port.name)}</strong>
          <small>${escapeHtml(portState.text)}</small><small>${escapeHtml(formatIp(device))}</small></div></li>`;
      })
      .join('');
    const stepItems = steps
      .map((step, index) => {
        const state = index < progress.stepIndex ? 'done' : index === progress.stepIndex ? 'current' : 'pending';
        const why = state === 'done' ? `<p class="why"><b>판정 근거</b> ${textOf(step.explanation)}</p>` : '';
        return `<li class="${state}"><span class="mark" aria-label="${state === 'done' ? '완료' : state === 'current' ? '진행 중' : '대기'}">${state === 'done' ? '✓' : index + 1}</span>
          <div>${step.instruction}${why}</div></li>`;
      })
      .join('');
    elements.lessonTab.innerHTML = `
      <p class="group-label">${escapeHtml(stageFor(baseLab)?.title ?? baseLab.group)}${currentLab.isReview ? ' / 복습 모드' : ''}</p>
      <h2>${escapeHtml(labHeading(currentLab))}</h2>
      <p class="goal"><strong>목표</strong> ${escapeHtml(currentLab.goal)}</p>
      ${currentLab.number === 1 ? '' : situationHtml()}
      <details class="terms" open><summary>처음 보는 용어</summary><dl>${terms}</dl></details>
      <h3>지금 장비 상태</h3>
      <ul class="status-list">${hostStatus}</ul>
      <h3>체크리스트 (${Math.min(progress.stepIndex, steps.length)}/${steps.length})</h3>
      <ol class="steps">${stepItems}</ol>
      ${complete ? `<div class="summary"><strong>정리</strong><p>${currentLab.summary}</p>${reportHtml()}</div>` : ''}
      <div class="panel-actions"><button type="button" data-action="reset-lab">초기화</button></div>
      ${ccnaHtml()}`;
  }

  /* 장비 목록 탭 */

  function renderDevicesTab() {
    const deviceBlocks = Object.values(world.devices).map(device => {
      const portRows = device.ports.map(port => {
        const portState = describePort(device.id, port.name);
        const settingText = portSettingText(device, port.name);
        const found = findCableAt(world, device.id, port.name);
        let actionButton = '';
        if (port.wireless) {
          actionButton = '';
        } else if (found) {
          actionButton = `<button type="button" class="small" data-action="unplug" data-cable="${found.cable.id}" data-end="${found.endIndex}">뽑기</button>`;
        } else if (uiState.selectedEnd) {
          actionButton = `<button type="button" class="small primary" data-action="plug-here" data-device="${device.id}" data-port="${escapeHtml(port.name)}">여기에 꽂기</button>`;
        }
        return `<tr><td><span class="port-name"><span class="dot${portState.linkUp ? ' on' : ''}"></span>${escapeHtml(port.name)}</span></td>
          <td>${settingText ? `<b>${escapeHtml(settingText)}</b><br>` : ''}${escapeHtml(portState.text)}</td><td>${actionButton}</td></tr>`;
      }).join('');
      return `<article class="device-block">
        <h3>${escapeHtml(device.name)}</h3>
        <p class="muted">${escapeHtml(device.description)}${isHostKind(device.kind) ? ` 현재 ${escapeHtml(formatIp(device))}` : ''}</p>
        <div class="button-row"><button type="button" class="small" data-action="inspect" data-view="stage" data-device="${device.id}">3D에서 보기</button>${deviceButtons(device, false)}</div>
        <table class="port-table"><tbody>${portRows}</tbody></table></article>`;
    }).join('');

    const cableBlocks = Object.values(world.cables).map(cable => {
      if (cable.wireless) {
        return `<article class="device-block"><h3>${escapeHtml(cable.name)} (전파)</h3>
          <p class="muted">${escapeHtml(describeCableEnd(cable, 0))} ↔ ${escapeHtml(describeCableEnd(cable, 1))}. 랜선이 아니라서 뽑을 수 없습니다.</p></article>`;
      }
      const endRows = [0, 1].map(endIndex => {
        const isSelected = uiState.selectedEnd?.cableId === cable.id && uiState.selectedEnd?.endIndex === endIndex;
        const actionButton = cable.ends[endIndex]
          ? `<button type="button" class="small" data-action="unplug" data-cable="${cable.id}" data-end="${endIndex}">뽑기</button>`
          : `<button type="button" class="small${isSelected ? ' primary' : ''}" data-action="select-end" data-cable="${cable.id}" data-end="${endIndex}">${isSelected ? '선택 취소' : '집기'}</button>`;
        return `<tr><td>끝 ${endIndex + 1}</td><td>${escapeHtml(describeCableEnd(cable, endIndex))}</td><td>${actionButton}</td></tr>`;
      }).join('');
      return `<article class="device-block"><h3><span class="swatch" style="background:${escapeHtml(cable.color)}"></span>${escapeHtml(cable.name)} (${escapeHtml(cable.colorName)})</h3>
        <table class="port-table"><tbody>${endRows}</tbody></table></article>`;
    }).join('');

    elements.devicesTab.innerHTML = `
      <p class="goal">랜선 목록에서 끝을 집고 연결할 포트에서 꽂으세요.</p>
      <h3>랜선</h3>${cableBlocks}<h3>장비</h3>${deviceBlocks}`;
  }

  /* 구성도 탭: 같은 world 를 2D 로 그림. 문서(docLinks)가 있으면 그 연결은 문서에 적힌 포트로 보여 줌 */

  const FRAME_LABELS = {
    'arp-request': 'ARP 요청', 'arp-reply': 'ARP 응답', request: 'Echo 요청', reply: 'Echo 응답',
    'icmp-echo': 'ICMP Echo 요청', 'icmp-reply': 'ICMP Echo 응답', 'icmp-unreachable': 'ICMP 도달할 수 없음',
    'tcp-syn': 'TCP SYN (연결 요청)', 'tcp-syn-ack': 'TCP SYN-ACK (연결 수락)', 'tcp-ack': 'TCP ACK (연결 완료)', 'tcp-rst': 'TCP RST (연결 거절)',
    'http-get': 'HTTP GET (페이지 요청)', 'http-response': 'HTTP 200 OK (페이지 응답)', nat: 'NAT 주소 바꿈',
  };
  const shortNameOf = deviceId => world.devices[deviceId]?.hostName ?? deviceId;

  function diagramLayout(topology) {
    if (topology.diagram) return topology.diagram;
    // 좌표가 없는 실습(1~11)은 장비를 위, PC 와 서버를 아래 줄에 고르게 놓음
    const byX = (a, b) => a.position[0] - b.position[0] || (a.position[2] ?? 0) - (b.position[2] ?? 0);
    const gear = topology.devices.filter(device => !isHostKind(device.kind)).sort(byX);
    const hosts = topology.devices.filter(device => isHostKind(device.kind)).sort(byX);
    const nodes = {};
    const width = Math.max(640, (Math.max(gear.length, hosts.length) + 1) * 128);
    const spread = (list, y) => list.forEach((device, index) => { nodes[device.id] = [Math.round(((index + 1) / (list.length + 1)) * width), y]; });
    spread(gear, 90);
    spread(hosts, 220);
    return { width, height: 290, nodes };
  }

  // 실습마다 적어 둔 좌표를 그대로 쓰되, 같은 줄의 장비 상자(폭 120)가 겹치거나 붙으면 가로 간격을 넓히고,
  // 그림 크기는 장비가 실제로 놓인 범위에 맞춰 잘리거나 한쪽으로 쏠리지 않게 함
  const DIAGRAM_NODE_GAP = 140;
  function fitDiagram(layout) {
    const points = Object.values(layout.nodes);
    if (!points.length) return { nodes: {}, left: 0, top: 0, width: layout.width, height: layout.height };
    let scale = 1;
    points.forEach(([x1, y1], index) => points.slice(index + 1).forEach(([x2, y2]) => {
      const dx = Math.abs(x1 - x2);
      if (Math.abs(y1 - y2) < 44 && dx > 0 && dx < DIAGRAM_NODE_GAP) scale = Math.max(scale, DIAGRAM_NODE_GAP / dx);
    }));
    const nodes = Object.fromEntries(Object.entries(layout.nodes).map(([id, [x, y]]) => [id, [Math.round(x * scale), y]]));
    const xs = Object.values(nodes).map(([x]) => x);
    const ys = Object.values(nodes).map(([, y]) => y);
    const left = Math.min(...xs) - 84;
    const top = Math.min(...ys) - 44;
    return { nodes, left, top, width: Math.max(...xs) + 84 - left, height: Math.max(...ys) + 52 - top };
  }

  function diagramLinks() {
    const links = [];
    for (const cable of Object.values(world.cables)) {
      const [endA, endB] = cable.ends;
      if (!endA || !endB) continue;
      links.push({ ends: [endA, endB], up: Boolean(isLinkUp(world, endA.deviceId, endA.portName)), wireless: Boolean(cable.wireless), documented: false });
    }
    // 문서에 적힌 연결은 같은 두 장비 사이 실제 랜선 대신 그림. 상태 색은 실제 링크를 따름
    const pairKey = ends => ends.map(end => end.deviceId).sort().join('|');
    for (const doc of world.documentation ?? []) {
      const key = pairKey(doc.ends);
      const actual = links.filter(link => !link.documented && pairKey(link.ends) === key);
      for (const link of actual) links.splice(links.indexOf(link), 1);
      links.push({ ends: doc.ends, up: actual.some(link => link.up), wireless: false, documented: true, label: doc.label });
    }
    // 같은 두 장비 사이 선이 여럿이면 옆으로 벌려 그림
    const counts = new Map();
    for (const link of links) counts.set(pairKey(link.ends), (counts.get(pairKey(link.ends)) ?? 0) + 1);
    const seen = new Map();
    for (const link of links) {
      const key = pairKey(link.ends);
      const index = seen.get(key) ?? 0;
      seen.set(key, index + 1);
      link.offset = (index - (counts.get(key) - 1) / 2) * 16;
    }
    return links;
  }

  function linkGeometry(link, nodes) {
    const [x1, y1] = nodes[link.ends[0].deviceId];
    const [x2, y2] = nodes[link.ends[1].deviceId];
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    const normalX = (-(y2 - y1) / length) * link.offset;
    const normalY = ((x2 - x1) / length) * link.offset;
    return { x1: x1 + normalX, y1: y1 + normalY, x2: x2 + normalX, y2: y2 + normalY };
  }

  const pointAlong = (geometry, ratio) => ({ x: geometry.x1 + (geometry.x2 - geometry.x1) * ratio, y: geometry.y1 + (geometry.y2 - geometry.y1) * ratio });

  // 프레임이 지나간 구간(crossing)을 그림 위 선과 맞춤. 문서 선으로 바뀐 구간은 장비 쌍으로 찾음
  function crossingSegments(frame, links, nodes) {
    const crossings = frame.kind === 'arp-request' ? (frame.trails ?? []).flat() : (frame.trail ?? []);
    const segments = [];
    for (const crossing of crossings) {
      const sameEnd = (end, point) => end.deviceId === point.deviceId && end.portName === point.portName;
      let link = links.find(item => !item.documented && ((sameEnd(item.ends[0], crossing.from) && sameEnd(item.ends[1], crossing.to)) || (sameEnd(item.ends[1], crossing.from) && sameEnd(item.ends[0], crossing.to))));
      link ??= links.find(item => [item.ends[0].deviceId, item.ends[1].deviceId].sort().join('|') === [crossing.from.deviceId, crossing.to.deviceId].sort().join('|'));
      if (!link || !nodes[crossing.from.deviceId] || !nodes[crossing.to.deviceId]) continue;
      const geometry = linkGeometry(link, nodes);
      const forward = link.ends[0].deviceId === crossing.from.deviceId;
      const key = `${crossing.from.deviceId}>${crossing.to.deviceId}|${link.offset}`;
      if (!segments.some(segment => segment.key === key)) {
        segments.push({ key, ...(forward ? geometry : { x1: geometry.x2, y1: geometry.y2, x2: geometry.x1, y2: geometry.y1 }) });
      }
    }
    return segments;
  }

  function frameText(frame) {
    if (frame.kind === 'arp-request') {
      return `${shortNameOf(frame.from)} → 모두 (브로드캐스트): "${frame.target} 쓰는 장비, MAC 알려 주세요"${frame.answered ? '' : ' / 대답 없음'}`;
    }
    if (frame.kind === 'arp-reply') return `${shortNameOf(frame.from)} → ${shortNameOf(frame.to)}: "${frame.target} 은 저예요" (1:1)`;
    if (frame.kind === 'stop') return `여기서 멈춤 (${shortNameOf(frame.from)}): ${frame.title}`;
    if (frame.kind === 'nat') return `NAT 주소 바꿈 (${shortNameOf(frame.from)}): ${frame.direction === 'out' ? '보내는' : '받는'} 주소 ${frame.before} → ${frame.after}`;
    const addresses = frame.source ? ` [${frame.source} → ${frame.destination}]` : '';
    return `${FRAME_LABELS[frame.kind] ?? frame.kind}: ${shortNameOf(frame.from)} → ${shortNameOf(frame.to)}${addresses}`;
  }

  const crossingText = crossing => `${shortNameOf(crossing.from.deviceId)} ${crossing.from.portName} → ${shortNameOf(crossing.to.deviceId)} ${crossing.to.portName}`;

  // 지금 고른 단계에서 프레임이 지나간 장비와 포트, 멈춘 단계면 그 장비의 판단 근거
  function frameDetailHtml(frame, index) {
    if (frame.kind === 'stop') {
      return `<div class="stop-box"><b>${index + 1}단계: 여기서 멈춤, ${escapeHtml(world.devices[frame.from]?.name ?? frame.from)}${frame.portName ? ` ${escapeHtml(frame.portName)}` : ''}</b>
        <p>${escapeHtml(frame.title)}</p><p class="muted">판단 근거</p><ul>${frame.evidence.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul></div>`;
    }
    if (frame.kind === 'nat') {
      return `<div class="frame-detail"><b>${index + 1}단계: ${escapeHtml(world.devices[frame.from]?.name ?? frame.from)} 에서 주소를 바꿈</b>
        <p>${frame.direction === 'out' ? '안쪽(inside)에서 바깥(outside)으로 나가는 패킷의 보내는 주소' : '바깥(outside)에서 들어온 응답의 받는 주소'}: <code>${escapeHtml(frame.before)}</code> → <code>${escapeHtml(frame.after)}</code></p>
        <p class="muted">적용한 규칙: ${escapeHtml(frame.rule)}. 바꾼 내용은 공유기의 NAT 변환 표(show ip nat translations)에 남습니다.</p></div>`;
    }
    const crossings = frame.kind === 'arp-request' ? (frame.trails ?? []).flat() : (frame.trail ?? []);
    const unique = [...new Map(crossings.map(crossing => [crossingText(crossing), crossing])).values()];
    const extra = frame.kind === 'arp-request'
      ? `<p>받은 장비: ${escapeHtml(frame.reached.map(shortNameOf).join(', ') || '없음')}. ${frame.answered ? `${escapeHtml(frame.target)} 을 쓰는 장비가 대답합니다.` : '대답한 장비가 없습니다.'}</p>`
      : frame.source ? `<p>보내는 주소 <code>${escapeHtml(frame.source)}</code>, 받는 주소 <code>${escapeHtml(frame.destination)}</code></p>` : '';
    return `<div class="frame-detail"><b>${index + 1}단계에서 지나간 장비와 포트</b>
      ${unique.length ? `<ol>${unique.map(crossing => `<li>${escapeHtml(crossingText(crossing))}</li>`).join('')}</ol>` : '<p>같은 장비 안에서 처리했습니다.</p>'}${extra}</div>`;
  }

  function renderDiagramTab() {
    const previousScrollBox = elements.diagramTab.querySelector('.lab-diagram-scroll');
    // 같은 실습을 다시 그릴 때만 가로 스크롤을 유지하고, 실습이 바뀌면 가운데부터 보여 줌
    const keepScroll = previousScrollBox?.dataset.lab === currentLab.id && !previousScrollBox.dataset.center ? previousScrollBox.scrollLeft : null;
    const layout = fitDiagram(diagramLayout(world.topology));
    const nodes = layout.nodes;
    const links = diagramLinks().filter(link => nodes[link.ends[0].deviceId] && nodes[link.ends[1].deviceId]);
    const showStp = world.events.some(event => event.type === 'cli' && event.command === 'show spanning-tree');
    const frames = world.lastTrace?.frames ?? [];
    uiState.traceIndex = Math.max(0, Math.min(frames.length - 1, uiState.traceIndex));
    const frame = frames[uiState.traceIndex] ?? null;
    const capture = currentLab.free ? world.capture : null;
    const capturePacket = selectedCapturePacket();
    const isCapturePort = end => capture?.point && capture.point.deviceId === end.deviceId && capture.point.portName === end.portName;
    let captureRing = '';

    const linkSvg = links.map(link => {
      const geometry = linkGeometry(link, nodes);
      const stateClass = link.wireless ? 'wireless' : link.up ? 'up' : 'down';
      // 포트 이름은 장비 상자에 가리지 않도록 상자 가장자리 바깥, 장비 중심에서 일정 거리에 둠
      const length = Math.hypot(geometry.x2 - geometry.x1, geometry.y2 - geometry.y1) || 1;
      const labelRatio = Math.min(0.42, 64 / length);
      const horizontal = Math.abs(geometry.y2 - geometry.y1) < 24;
      const labelSvg = link.wireless ? '' : link.ends.map((end, endIndex) => {
        const point = pointAlong(geometry, endIndex === 0 ? labelRatio : 1 - labelRatio);
        const labelY = point.y + (horizontal ? (endIndex === 0 ? -24 : 34) : -5);
        const blocked = showStp && !link.documented && isStpBlocked(world, end.deviceId, end.portName);
        // 자유 실습실에서는 실제 배선의 포트 이름을 눌러 캡처 지점을 고름
        const pickable = capture && !link.documented;
        if (pickable && isCapturePort(end)) captureRing = `<circle class="cap-ring" cx="${point.x.toFixed(1)}" cy="${(labelY - 4).toFixed(1)}" r="13"/>`;
        const captureAttributes = pickable ? ` data-action="capture-point" data-device="${escapeHtml(end.deviceId)}" data-port="${escapeHtml(end.portName)}" role="button" tabindex="0" aria-label="${escapeHtml(`${shortNameOf(end.deviceId)} ${end.portName} 에서 캡처`)}"` : '';
        const labelClass = `port-label${link.documented ? ' doc' : ''}${pickable ? ' cap-pick' : ''}${pickable && isCapturePort(end) ? ' cap-point' : ''}`;
        return `<text class="${labelClass}"${captureAttributes} x="${point.x.toFixed(1)}" y="${labelY.toFixed(1)}">${escapeHtml(end.portName)}</text>${blocked ? `<text class="blk" x="${point.x.toFixed(1)}" y="${(labelY + 18).toFixed(1)}">BLK</text>` : ''}`;
      }).join('');
      const docMark = link.documented ? (() => { const middle = pointAlong(geometry, 0.5); return `<text class="doc-mark" x="${middle.x.toFixed(1)}" y="${(middle.y + 15).toFixed(1)}">문서</text>`; })() : '';
      return `<line class="link ${stateClass}${link.documented ? ' documented' : ''}" x1="${geometry.x1.toFixed(1)}" y1="${geometry.y1.toFixed(1)}" x2="${geometry.x2.toFixed(1)}" y2="${geometry.y2.toFixed(1)}"/>${labelSvg}${docMark}`;
    }).join('');

    let traceSvg = '';
    if (capturePacket) {
      // 선택한 캡처 패킷이 있으면 그 패킷이 캡처 지점에서 지난 한 구간만 그림
      traceSvg = crossingSegments({ trail: [capturePacket.crossing] }, links, nodes)
        .map(segment => `<line class="trace capture" marker-end="url(#trace-arrow-capture)" x1="${segment.x1.toFixed(1)}" y1="${segment.y1.toFixed(1)}" x2="${pointAlong(segment, 0.82).x.toFixed(1)}" y2="${pointAlong(segment, 0.82).y.toFixed(1)}"/>`)
        .join('');
    } else if (frame) {
      const kindClass = frame.kind === 'arp-request' ? 'arp' : frame.kind === 'arp-reply' ? 'arp-reply' : 'data';
      traceSvg = crossingSegments(frame, links, nodes)
        .map(segment => `<line class="trace ${kindClass}" marker-end="url(#trace-arrow-${kindClass})" x1="${segment.x1.toFixed(1)}" y1="${segment.y1.toFixed(1)}" x2="${pointAlong(segment, 0.82).x.toFixed(1)}" y2="${pointAlong(segment, 0.82).y.toFixed(1)}"/>`)
        .join('');
    }
    const reached = new Set(!capturePacket && frame?.kind === 'arp-request' ? frame.reached ?? [] : []);

    const nodeSvg = Object.entries(nodes).map(([deviceId, [x, y]]) => {
      const device = world.devices[deviceId];
      if (!device) return '';
      const detail = isHostKind(device.kind) ? device.ip.address || 'IP 없음'
        : device.kind === 'ap' ? (device.powered ? `채널 ${device.channel ?? '-'}` : '전원 꺼짐')
          : device.management?.address ?? (device.patchPairs ? '패시브 패치' : device.kind === 'router' ? '라우터' : '스위치');
      const classes = [`node`, `kind-${device.kind}`];
      if (device.kind === 'ap' && !device.powered) classes.push('off');
      if (reached.has(deviceId)) classes.push(frame.answered && frame.target && interfaceAddresses(deviceId).includes(frame.target) ? 'answered' : 'reached');
      if (!capturePacket && frame?.kind === 'stop' && frame.from === deviceId) classes.push('stopped');
      if (!capturePacket && frame?.kind === 'nat' && frame.from === deviceId) classes.push('answered');
      // 리눅스 장비는 누르면 바로 그 장비의 터미널이 열림
      const isLinux = LinuxLab.isLinux(world, deviceId);
      if (isLinux) classes.push('linux');
      const action = isLinux ? 'data-action="open-pc" data-view="terminal"' : 'data-action="inspect"';
      return `<g class="${classes.join(' ')}" ${action} data-device="${deviceId}" tabindex="0" role="button" aria-label="${escapeHtml(device.name)} ${isLinux ? '터미널 열기' : '보기'}">
        <rect x="${x - 60}" y="${y - 20}" width="120" height="40" rx="2"/>
        <text class="node-name" x="${x}" y="${y - 3}">${escapeHtml(device.hostName ?? device.name)}</text>
        <text class="node-detail" x="${x}" y="${y + 12}">${escapeHtml(detail)}</text></g>`;
    }).join('');

    const captureLegend = capture
      ? `<p class="diagram-legend capture-legend"><span class="key capture"></span>캡처 지점: <b>${capture.point ? escapeHtml(`${shortNameOf(capture.point.deviceId)} ${capture.point.portName}`) : '없음'}</b>${capture.running ? ' (캡처 중)' : ''}. 포트 이름을 누르면 캡처 지점이 바뀝니다.${capturePacket ? ` 지금 그림은 캡처 ${capture.id} 의 ${capturePacket.number}번 패킷이 ${escapeHtml(`${shortNameOf(capturePacket.point.deviceId)} ${capturePacket.point.portName}`)} 에서 ${capturePacket.direction === 'out' ? '나간' : '들어온'} 구간입니다.` : ''}</p>`
      : '';
    const legend = captureLegend + `<p class="diagram-legend"><span class="key up"></span>링크 켜짐 <span class="key down"></span>꺼짐 <span class="key wireless"></span>무선${showStp ? ' <b class="blk-key">BLK</b> STP 가 막은 포트' : ''}${(world.documentation ?? []).length ? ' <span class="key documented"></span>문서에 적힌 연결' : ''}${Object.keys(world.devices).some(id => LinuxLab.isLinux(world, id)) ? ' <span class="key linux"></span>리눅스 장비 (누르면 터미널)' : ''}</p>`;

    const traceList = frames.length
      ? `<div class="trace-box"><h3>마지막 통신 <code>${escapeHtml(world.lastTrace.command)}</code> ${'success' in world.lastTrace ? (world.lastTrace.success ? '성공' : '실패') : '(첫 번째 Echo 기준)'}</h3>
        <p class="muted small-note">단계를 누르거나 이전, 다음 단계 버튼으로 하나씩 넘기면 그림에 그 단계의 길이 표시됩니다.</p>
        <ol class="trace-list">${frames.map((item, index) => `<li class="${[index === uiState.traceIndex ? 'current' : '', item.kind === 'stop' ? 'stop' : ''].join(' ').trim()}"><button type="button" class="link-button" data-action="trace-frame" data-option="${index}">${index + 1}. ${escapeHtml(frameText(item))}</button></li>`).join('')}</ol>
        <div class="button-row"><button type="button" class="small" data-action="trace-step" data-view="-1"${uiState.traceIndex <= 0 ? ' disabled' : ''}>이전</button>
        <button type="button" class="small" data-action="trace-step" data-view="1"${uiState.traceIndex >= frames.length - 1 ? ' disabled' : ''}>다음</button></div>
        ${frame ? frameDetailHtml(frame, uiState.traceIndex) : ''}</div>`
      : `<p class="muted">아직 통신 기록이 없습니다. ${currentLab.free ? '실습 안내 탭의 통신 테스트를 하면' : 'PC 에서 ping 이나 tracert 를 하면'} 구성도에 프레임 경로가 표시됩니다.</p>`;

    const docForms = (world.documentation ?? []).map(doc => {
      const selects = doc.ends.map((end, endIndex) => {
        const device = world.devices[end.deviceId];
        const options = device.ports.filter(port => !port.wireless)
          .map(port => `<option${port.name === end.portName ? ' selected' : ''}>${escapeHtml(port.name)}</option>`).join('');
        return `<label>${escapeHtml(device.hostName)} 쪽 포트 <select data-doc="${escapeHtml(doc.id)}" data-end="${endIndex}">${options}</select></label>`;
      }).join('');
      return `<div class="doc-fix"><p><b>구성도 고치기: ${escapeHtml(doc.label)}</b> 지금 문서: ${doc.ends.map(end => `${escapeHtml(shortNameOf(end.deviceId))} ${escapeHtml(end.portName)}`).join(' ↔ ')}</p>
        <div class="doc-selects">${selects}</div><button type="button" class="small primary" data-action="doc-apply" data-cable="${escapeHtml(doc.id)}">구성도에 반영</button></div>`;
    }).join('');

    elements.diagramTab.innerHTML = `<p class="goal">지금 실습의 연결을 그린 구성도입니다. 장비를 누르면 3D 에서 그 장비를 보여 줍니다.${(world.documentation ?? []).length ? ' "문서" 표시 선은 사람이 적어 둔 포트라서 실제 배선과 다를 수 있습니다.' : ''}</p>
      <div class="lab-diagram-scroll" data-lab="${escapeHtml(currentLab.id)}" tabindex="0" role="region" aria-label="실습 구성도 스크롤"><svg class="lab-diagram" width="${layout.width}" height="${layout.height}" style="max-width:${layout.width}px;min-width:${Math.round(layout.width * 0.8)}px" viewBox="${layout.left} ${layout.top} ${layout.width} ${layout.height}" role="img" aria-label="실습 구성도">
        <defs>${['arp', 'arp-reply', 'data', 'capture'].map(kind => `<marker id="trace-arrow-${kind}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path class="arrow-${kind}" d="M0 0L10 5L0 10z"/></marker>`).join('')}</defs>
        ${linkSvg}${traceSvg}${nodeSvg}${captureRing}</svg></div>
      ${legend}${traceList}${docForms}`;
    const scroll = elements.diagramTab.querySelector('.lab-diagram-scroll');
    if (keepScroll === null) centerDiagramScroll(scroll);
    else scroll.scrollLeft = keepScroll;
  }

  // 숨은 탭에서는 폭이 0 이라 가운데를 못 잡으므로 표시해 두었다가 구성도 탭을 열 때 맞춤
  function centerDiagramScroll(scrollBox) {
    if (!scrollBox.clientWidth) {
      scrollBox.dataset.center = 'pending';
      return;
    }
    scrollBox.scrollLeft = (scrollBox.scrollWidth - scrollBox.clientWidth) / 2;
    delete scrollBox.dataset.center;
  }

  // 장비가 가진 IP 주소 목록 (PC, 서버 IP, 라우터 인터페이스, 스위치 관리 주소)
  function interfaceAddresses(deviceId) {
    const device = world.devices[deviceId];
    if (isHostKind(device.kind)) return [device.ip.address];
    if (device.kind === 'router') return Object.values(device.routerConfig.interfaces).map(item => item.address);
    return device.management ? [device.management.address] : [];
  }

  function applyDocumentation(linkId) {
    const doc = world.documentation.find(item => item.id === linkId);
    let changed = 0;
    for (const select of elements.diagramTab.querySelectorAll(`select[data-doc="${linkId}"]`)) {
      const endIndex = Number(select.dataset.end);
      if (doc.ends[endIndex].portName !== select.value) {
        setDocumentedPort(world, linkId, endIndex, select.value);
        changed += 1;
      }
    }
    showToast(changed ? '구성도를 고쳤습니다. 실제 배선은 그대로이고 문서만 바뀝니다.' : '바뀐 포트가 없습니다.', changed ? 'ok' : '');
    commit();
  }


  /* 자유 실습실: 실습 안내 탭이 편집 패널이 됨. 모든 조작은 FreeLab 함수로 world 를 바꾸고 commit() 한 번으로 그림 */

  const freeState = {
    saves: [],
    lastResult: null,
    form: { sourceId: '', targetAddress: '', deviceA: '', portA: '', deviceB: '', portB: '', routerId: '', routerPort: '' },
  };

  // 장비, 랜선이 바뀌어 world 를 새로 만든 경우. 사라진 장비를 보던 창과 카드는 닫음
  function replaceWorld(nextWorld) {
    if (world !== nextWorld) resetTerminalInput();
    world = nextWorld;
    if (uiState.deviceCardId && !world.devices[uiState.deviceCardId]) uiState.deviceCardId = null;
    if (uiState.pcWindow.deviceId && !world.devices[uiState.pcWindow.deviceId]) closePcWindow();
    if (uiState.selectedEnd && !world.cables[uiState.selectedEnd.cableId]) uiState.selectedEnd = null;
    for (const deviceId of Object.keys(terminalSessions)) if (!world.devices[deviceId]) delete terminalSessions[deviceId];
    updateBoard();
    commit();
  }

  function applyFreeResult(outcome) {
    if (!outcome.ok) {
      showToast(outcome.message, 'bad');
      return;
    }
    if (outcome.world) replaceWorld(outcome.world);
    else commit();
    if (outcome.message) showToast(outcome.message, 'ok');
  }

  // 장비가 가진 주소 목록 (테스트 목적지 고르기용)
  function addressChoices() {
    const choices = [];
    for (const device of Object.values(world.devices)) {
      if (isHostKind(device.kind)) {
        if (device.ip.address) choices.push({ deviceId: device.id, address: device.ip.address, label: `${device.name} (${device.ip.address})` });
      } else if (device.kind === 'router') {
        for (const [portName, config] of Object.entries(device.routerConfig.interfaces)) {
          if (config.address) choices.push({ deviceId: device.id, address: config.address, label: `${device.name} ${portName} (${config.address})` });
        }
      } else if (device.management?.address) {
        choices.push({ deviceId: device.id, address: device.management.address, label: `${device.name} 관리 주소 (${device.management.address})` });
      }
    }
    return choices;
  }

  // 통신 테스트 목적지 후보. 실습이 정한 목적지는 그 주소를 쓰는 장비가 없어도 넣음 (복습에서 주소가 틀린 장비를 찾을 때 필요함)
  // 이름표에 "장비 없음"을 쓰면 복습의 답을 알려 주게 되므로 중립 문구만 붙임
  function targetChoices(sourceId) {
    const targets = addressChoices().filter(choice => choice.deviceId !== sourceId);
    const labTarget = currentLab?.trafficTarget?.address;
    if (labTarget && !addressChoices().some(choice => choice.address === labTarget)) targets.push({ deviceId: null, address: labTarget, label: `${labTarget} (실습 목적지)` });
    return targets;
  }

  // 지운 장비나 바뀐 주소 때문에 고른 값이 사라졌으면 쓸 수 있는 첫 값으로 바꿈
  function settleFreeForm() {
    const form = freeState.form;
    const devices = Object.values(world.devices);
    const hosts = devices.filter(device => isHostKind(device.kind));
    const routers = devices.filter(device => device.kind === 'router');
    const pick = (current, list, fallback = '') => (list.includes(current) ? current : list[0] ?? fallback);
    form.sourceId = pick(form.sourceId, hosts.map(device => device.id));
    const targets = targetChoices(form.sourceId);
    const preferred = targets.find(choice => world.devices[choice.deviceId]?.services?.web) ?? targets[0];
    form.targetAddress = targets.some(choice => choice.address === form.targetAddress) ? form.targetAddress : preferred?.address ?? '';
    // 빈 포트가 남은 장비만 연결 후보로 둠. 하나도 없으면 전체를 보여 주고 포트 칸에 "빈 포트 없음"이 나옴
    const allIds = devices.map(device => device.id);
    const withFreePorts = allIds.filter(id => FreeLab.freePortsOf(world, id).length);
    const ids = withFreePorts.length >= 2 ? withFreePorts : allIds;
    form.deviceA = pick(form.deviceA, ids);
    form.deviceB = pick(form.deviceB, ids.filter(id => id !== form.deviceA));
    form.portA = pick(form.portA, FreeLab.freePortsOf(world, form.deviceA));
    form.portB = pick(form.portB, FreeLab.freePortsOf(world, form.deviceB));
    form.routerId = pick(form.routerId, routers.map(device => device.id));
    form.routerPort = pick(form.routerPort, form.routerId ? world.devices[form.routerId].ports.map(port => port.name) : []);
  }

  const optionList = (items, selected) => items.map(item => `<option value="${escapeHtml(item.value)}"${item.value === selected ? ' selected' : ''}>${escapeHtml(item.label)}</option>`).join('');

  function freeTestHtml() {
    const form = freeState.form;
    const hosts = Object.values(world.devices).filter(device => isHostKind(device.kind));
    if (!hosts.length) return '<p class="muted">테스트 대상이 없습니다. PC나 서버를 추가하고 IP를 설정하세요.</p>';
    const targets = targetChoices(form.sourceId);
    const result = freeState.lastResult;
    let resultHtml = '';
    if (result) {
      const stopDevice = result.stop ? world.devices[result.stop.deviceId] : null;
      resultHtml = result.success
        ? `<div class="test-result ok"><b>성공</b> ${escapeHtml(result.command)} (${escapeHtml(world.devices[result.sourceId]?.name ?? result.sourceId)} 출발)${result.page ? `<p>받은 페이지: ${escapeHtml(result.page.title)}</p>` : ''}</div>`
        : `<div class="test-result bad"><b>실패</b> ${escapeHtml(result.command)}<p class="stop-title">멈춘 곳: ${escapeHtml(stopDevice?.name ?? result.stop.deviceId)}${result.stop.portName ? ` ${escapeHtml(result.stop.portName)}` : ''}</p>
          <p>${escapeHtml(result.stop.title)}</p><ul class="evidence">${result.stop.evidence.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul></div>`;
      if (result.frames.length) resultHtml += `<button type="button" class="small primary" data-free="trace-open">한 단계씩 보기 (${result.frames.length}단계)</button>`;
    }
    return `<div class="free-form">
        <label>출발지 <select data-free-field="sourceId">${optionList(hosts.map(device => ({ value: device.id, label: `${device.name}${device.ip.address ? ` (${device.ip.address})` : ' (IP 없음)'}` })), form.sourceId)}</select></label>
        <label>목적지 <select data-free-field="targetAddress">${targets.length ? optionList(targets.map(choice => ({ value: choice.address, label: choice.label })), form.targetAddress) : '<option value="">주소가 있는 다른 장비가 없습니다</option>'}</select></label>
      </div>
      <div class="button-row"><button type="button" class="small" data-free="test" data-view="ping"${form.targetAddress ? '' : ' disabled'}>ping 테스트</button>
        <button type="button" class="small" data-free="test" data-view="web"${form.targetAddress ? '' : ' disabled'}>웹 접속 테스트</button></div>
      ${resultHtml}`;
  }

  function freeDeviceSummary(device) {
    if (isHostKind(device.kind)) {
      const web = FreeLab.webServiceOf(world, device.id);
      return `${device.ip.address ? `${device.ip.address} ${device.ip.mask}, 게이트웨이 ${device.ip.gateway || '없음'}` : 'IP 없음'}${web === 'none' ? '' : `, 웹 서비스 ${web === 'on' ? '켜짐' : '꺼짐'}`}`;
    }
    if (device.kind === 'router') {
      const parts = Object.entries(device.routerConfig.interfaces).filter(([, config]) => config.address).map(([portName, config]) => `${portName} ${config.address}${config.shutdown ? ' (꺼짐)' : ''}`);
      return parts.length ? parts.join(', ') : '인터페이스 주소 없음';
    }
    const used = device.ports.filter(port => findCableAt(world, device.id, port.name)).length;
    return `포트 ${device.ports.length}개 중 ${used}개 사용`;
  }

  function freeDevicesHtml() {
    const rows = Object.values(world.devices).map(device => {
      const web = FreeLab.webServiceOf(world, device.id);
      const webButton = device.kind === 'server' && web !== 'none'
        ? `<button type="button" class="small${web === 'on' ? '' : ' primary'}" data-free="web" data-device="${device.id}" data-view="${web === 'on' ? 'off' : 'on'}">웹 서비스 ${web === 'on' ? '끄기' : '켜기'}</button>` : '';
      return `<li><div><strong>${escapeHtml(device.name)}</strong> <small>${escapeHtml(FreeLab.KIND_LABELS[device.kind] ?? device.kind)}</small><small>${escapeHtml(freeDeviceSummary(device))}</small></div>
        <div class="button-row">${deviceButtons(device, false)}${webButton}<button type="button" class="small" data-free="remove-device" data-device="${device.id}">지우기</button></div></li>`;
    }).join('');
    return `<div class="button-row">${FreeLab.DEVICE_KINDS.map(kind => `<button type="button" class="small" data-free="add" data-view="${kind}">${escapeHtml(FreeLab.KIND_LABELS[kind])} 추가</button>`).join('')}</div>
      ${rows ? `<ul class="free-list">${rows}</ul>` : '<p class="muted">아직 장비가 없습니다. 위 버튼으로 추가하세요.</p>'}`;
  }

  function freeCablesHtml() {
    const form = freeState.form;
    const devices = Object.values(world.devices);
    const deviceOptions = selected => optionList(devices.map(device => ({ value: device.id, label: device.name })), selected);
    const portOptions = (deviceId, selected) => {
      const ports = FreeLab.freePortsOf(world, deviceId);
      return ports.length ? optionList(ports.map(name => ({ value: name, label: name })), selected) : '<option value="">빈 포트 없음</option>';
    };
    const cableRows = Object.values(world.cables).map(cable => {
      const [endA, endB] = cable.ends;
      const endText = end => (end ? `${shortNameOf(end.deviceId)} ${end.portName}` : '(빠짐)');
      const up = endA && endB && isLinkUp(world, endA.deviceId, endA.portName);
      return `<li><span class="dot${up ? ' on' : ''}"></span><div><strong>${escapeHtml(cable.name)}</strong> <small>${escapeHtml(endText(endA))} ↔ ${escapeHtml(endText(endB))}${up ? '' : ', 링크 꺼짐'}</small></div>
        <button type="button" class="small" data-free="remove-cable" data-cable="${cable.id}">치우기</button></li>`;
    }).join('');
    if (devices.length < 2) return '<p class="muted">연결 대상이 부족합니다. 이 작업대에 장비를 두 대 이상 배치하세요.</p>';
    return `<div class="free-form">
        <label>장비 1 <select data-free-field="deviceA">${deviceOptions(form.deviceA)}</select></label>
        <label>포트 <select data-free-field="portA">${portOptions(form.deviceA, form.portA)}</select></label>
        <label>장비 2 <select data-free-field="deviceB">${deviceOptions(form.deviceB)}</select></label>
        <label>포트 <select data-free-field="portB">${portOptions(form.deviceB, form.portB)}</select></label>
      </div>
      <div class="button-row"><button type="button" class="small primary" data-free="connect">이 두 포트를 랜선으로 연결</button></div>
      ${cableRows ? `<ul class="free-list">${cableRows}</ul>` : ''}
      <p class="muted small-note">꽂힌 랜선을 잠깐 뽑았다 다시 꽂으려면 장비 목록 탭의 "뽑기"나 3D 커넥터를 쓰세요. "치우기"는 랜선을 아예 없앱니다.</p>`;
  }

  function freeRouterHtml() {
    const form = freeState.form;
    const routers = Object.values(world.devices).filter(device => device.kind === 'router');
    if (!routers.length) return '<p class="muted">설정할 라우터가 없습니다. 장비 추가에서 라우터를 선택하세요.</p>';
    const router = world.devices[form.routerId];
    const config = router.routerConfig.interfaces[form.routerPort];
    const routes = router.routerConfig.staticRoutes.map((route, index) => `<li><code>${escapeHtml(`${route.network} ${route.mask} → ${route.nextHop}`)}</code> <button type="button" class="small" data-free="remove-route" data-device="${router.id}" data-option="${index}">지우기</button></li>`).join('');
    return `<div class="free-form">
        <label>라우터 <select data-free-field="routerId">${optionList(routers.map(device => ({ value: device.id, label: device.name })), form.routerId)}</select></label>
        <label>인터페이스 <select data-free-field="routerPort">${optionList(router.ports.map(port => ({ value: port.name, label: port.name })), form.routerPort)}</select></label>
        <label>IPv4 주소 <input id="free-if-address" value="${escapeHtml(config.address)}" placeholder="예: 192.168.0.1" autocomplete="off"></label>
        <label>서브넷 마스크 <input id="free-if-mask" value="${escapeHtml(config.mask)}" placeholder="예: 255.255.255.0" autocomplete="off"></label>
        <label>NAT 역할 <select id="free-if-nat">${optionList([{ value: '', label: '없음' }, { value: 'inside', label: '안쪽 (ip nat inside)' }, { value: 'outside', label: '바깥 (ip nat outside)' }], config.natRole ?? '')}</select></label>
        <label class="check"><input type="checkbox" id="free-if-enabled"${config.shutdown ? '' : ' checked'}> 켜기 (no shutdown)</label>
      </div>
      <div class="button-row"><button type="button" class="small primary" data-free="router-interface">인터페이스에 적용</button></div>
      <h4>${escapeHtml(router.hostName)} 정적 경로</h4>
      ${routes ? `<ul class="plain-list">${routes}</ul>` : '<p class="muted">정적 경로가 없습니다.</p>'}
      <div class="free-form">
        <label>목적지 네트워크 <input id="free-route-network" placeholder="예: 0.0.0.0" autocomplete="off"></label>
        <label>마스크 <input id="free-route-mask" placeholder="예: 0.0.0.0" autocomplete="off"></label>
        <label>다음 홉 <input id="free-route-next" placeholder="예: 203.0.113.1" autocomplete="off"></label>
      </div>
      <div class="button-row"><button type="button" class="small" data-free="add-route" data-device="${router.id}">경로 넣기</button></div>
      ${freeNatHtml(router)}`;
  }

  // 공유기 NAT: PAT 한 줄, 정적 NAT 목록, 지금 변환 표. 콘솔의 ip nat 명령과 같은 설정을 고침
  function freeNatHtml(router) {
    const nat = router.routerConfig.nat ?? { overload: null, statics: [], translations: [] };
    const roles = router.ports.map(port => `${port.name} ${router.routerConfig.interfaces[port.name].natRole || '-'}`).join(', ');
    const patEntry = nat.overload ? router.routerConfig.accessLists?.[nat.overload.list]?.[0] : null;
    const patText = nat.overload
      ? `켜짐: access-list ${nat.overload.list} 에 맞는 주소를 ${nat.overload.interface} 주소로 바꿈${patEntry && !patEntry.any ? ` (${patEntry.network} ${patEntry.wildcard})` : ''}`
      : '꺼짐';
    const statics = nat.statics.map((entry, index) => `<li><code>${escapeHtml(`${entry.local} ↔ ${entry.global}`)}</code> <button type="button" class="small" data-free="remove-static-nat" data-device="${router.id}" data-option="${index}">지우기</button></li>`).join('');
    const translations = nat.translations.map(entry => `<li><code>${escapeHtml(`${entry.protocol} ${entry.insideLocal}:${entry.localPort} → ${entry.insideGlobal}:${entry.globalPort} (상대 ${entry.outsideAddress}:${entry.outsidePort})`)}</code></li>`).join('');
    return `<h4>${escapeHtml(router.hostName)} NAT, PAT</h4>
      <p class="muted small-note">NAT 역할(인터페이스 폼에서 고름): ${escapeHtml(roles)}. 안쪽(inside)으로 들어와 바깥(outside)으로 나가는 패킷만 주소가 바뀝니다.</p>
      <p>PAT: ${escapeHtml(patText)}</p>
      <div class="free-form">
        <label>안쪽 네트워크 <input id="free-pat-network" value="${escapeHtml(patEntry?.network ?? '')}" placeholder="예: 192.168.0.0" autocomplete="off"></label>
        <label>마스크 <input id="free-pat-mask" placeholder="예: 255.255.255.0 또는 /24" autocomplete="off"></label>
        <label>바깥 포트 <select id="free-pat-port">${optionList(router.ports.map(port => ({ value: port.name, label: port.name })), nat.overload?.interface ?? router.ports.find(port => router.routerConfig.interfaces[port.name].natRole === 'outside')?.name ?? '')}</select></label>
      </div>
      <div class="button-row"><button type="button" class="small" data-free="pat-on" data-device="${router.id}">PAT 켜기</button><button type="button" class="small" data-free="pat-off" data-device="${router.id}"${nat.overload ? '' : ' disabled'}>PAT 끄기</button></div>
      <p>정적 NAT</p>
      ${statics ? `<ul class="plain-list">${statics}</ul>` : '<p class="muted">정적 NAT 가 없습니다.</p>'}
      <div class="free-form">
        <label>안쪽 주소 <input id="free-static-local" placeholder="예: 192.168.0.50" autocomplete="off"></label>
        <label>바깥 주소 <input id="free-static-global" placeholder="예: 203.0.113.20" autocomplete="off"></label>
      </div>
      <div class="button-row"><button type="button" class="small" data-free="add-static-nat" data-device="${router.id}">정적 NAT 넣기</button></div>
      <p>변환 표 (show ip nat translations)</p>
      ${translations ? `<ul class="plain-list">${translations}</ul>` : '<p class="muted">아직 바뀐 패킷이 없습니다. 안쪽 PC 에서 바깥으로 테스트하면 줄이 생깁니다.</p>'}
      <div class="button-row"><button type="button" class="small" data-free="clear-nat" data-device="${router.id}"${nat.translations.length ? '' : ' disabled'}>변환 표 비우기</button></div>`;
  }

  function freeSavesHtml() {
    const rows = freeState.saves.map(save => `<li><div><strong>${escapeHtml(save.name)}</strong> <small>${escapeHtml(new Date(save.savedAt).toLocaleString('ko-KR'))}, 장비 ${save.snapshot.devices.length}대, 랜선 ${save.snapshot.cables.length}개</small></div>
      <div class="button-row"><button type="button" class="small" data-free="open-save" data-option="${escapeHtml(save.id)}">열기</button><button type="button" class="small" data-free="delete-save" data-option="${escapeHtml(save.id)}">지우기</button></div></li>`).join('');
    return `<div class="free-form"><label>저장 이름 <input id="free-save-name" placeholder="비워 두면 자동 이름" autocomplete="off"></label></div>
      <div class="button-row"><button type="button" class="small primary" data-free="save">지금 상태 저장</button>
        <button type="button" class="small" data-free="revert"${freeState.saves.length ? '' : ' disabled'}>마지막 저장으로 되돌리기</button></div>
      ${rows ? `<ul class="free-list">${rows}</ul>` : '<p class="muted">저장본 없음. 저장본은 이 브라우저에 보관됩니다.</p>'}`;
  }

  function renderFreeLabTab() {
    settleFreeForm();
    const steps = currentLab.steps;
    const stepItems = steps.map((step, index) => {
      const state = index < progress.stepIndex ? 'done' : index === progress.stepIndex ? 'current' : 'pending';
      return `<li class="${state}"><span class="mark">${state === 'done' ? '✓' : index + 1}</span><div>${step.instruction}</div></li>`;
    }).join('');
    const terms = currentLab.terms.map(term => `<dt>${escapeHtml(term.term)} <span>(${escapeHtml(term.english)})</span></dt><dd>${term.meaning}</dd>`).join('');
    elements.lessonTab.innerHTML = `
      <p class="group-label">${escapeHtml(stageFor(baseLab)?.title ?? '자유 실습실')}${currentLab.isReview ? ' / 복습 모드' : ''}</p>
      <h2>${escapeHtml(labHeading(currentLab))}</h2>
      <p class="goal"><strong>목표</strong> ${escapeHtml(currentLab.goal)}</p>
      ${situationHtml()}
      ${steps.length ? `<h3>체크리스트 (${Math.min(progress.stepIndex, steps.length)}/${steps.length})</h3><ol class="steps">${stepItems}</ol>` : ''}
      ${progress.stepIndex >= steps.length && steps.length ? `<div class="summary"><strong>정리</strong><p>${currentLab.summary}</p>${reportHtml()}</div>` : ''}
      <section class="free-section"><h3>통신 테스트</h3>${freeTestHtml()}</section>
      <section class="free-section"><h3>패킷 캡처 (Wireshark 연습)</h3>${captureSummaryHtml()}</section>
      <section class="free-section"><h3>장비</h3>${freeDevicesHtml()}</section>
      <section class="free-section"><h3>랜선 연결 (포트 고르기)</h3>${freeCablesHtml()}</section>
      <section class="free-section"><h3>라우터 인터페이스, 경로, NAT</h3>${freeRouterHtml()}</section>
      <section class="free-section"><h3>저장과 되돌리기</h3>${freeSavesHtml()}</section>
      <section class="free-section"><h3>새로 시작</h3><p class="muted small-note">저장하지 않은 변경은 사라집니다. 저장 목록은 그대로 남습니다.</p>
        <div class="button-row">${currentLab.packet || currentLab.linux ? '<button type="button" class="small primary" data-action="reset-lab">이 실습 처음 구성으로</button>' : ''}<button type="button" class="small" data-free="start" data-view="empty">빈 구성도로 새로 시작</button><button type="button" class="small" data-free="start" data-view="office">소규모 사무실 복제로 새로 시작</button></div></section>
      <details class="terms"><summary>처음 보는 용어</summary><dl>${terms}</dl></details>`;
  }

  function freeActionCardHtml() {
    const deviceCount = Object.keys(world.devices).length;
    return `<p class="card-label">자유 실습실</p>
      <p class="instruction">${deviceCount ? `장비 ${deviceCount}대, 랜선 ${Object.keys(world.cables).length}개로 실험 중입니다.` : '빈 책상입니다. 오른쪽 실습 안내 탭에서 장비를 추가하세요.'}</p>
      <ol class="free-guide"><li>장비를 추가하고, 포트를 골라 랜선으로 연결합니다.</li><li>PC 는 "IP 설정", 라우터는 인터페이스 폼이나 콘솔로 주소를 넣습니다.</li>
        <li>통신 테스트에서 출발지와 목적지를 골라 ping, 웹 접속을 해 봅니다.</li><li>"한 단계씩 보기"로 ARP, ICMP, TCP 가 어느 포트를 지났는지, 어디서 왜 멈췄는지 봅니다.</li></ol>
      <p class="muted small-note">현재 배선과 설정으로 통신을 계산합니다. 변경 전 구성은 저장본에 남습니다.</p>`;
  }

  function handleFreeAction(button) {
    const { free: action, device, view, cable, option } = button.dataset;
    const form = freeState.form;
    switch (action) {
      case 'test': {
        if (!form.sourceId || !form.targetAddress) return;
        freeState.lastResult = traceConnection(world, form.sourceId, form.targetAddress, view);
        uiState.traceIndex = 0;
        commit();
        break;
      }
      case 'trace-open': {
        uiState.traceIndex = 0;
        selectTab('diagram');
        break;
      }
      case 'add': applyFreeResult(FreeLab.addDevice(world, view)); break;
      case 'remove-device': applyFreeResult(FreeLab.removeDevice(world, device)); break;
      case 'web': applyFreeResult(FreeLab.setWebService(world, device, view === 'on')); break;
      case 'connect': applyFreeResult(FreeLab.connectPorts(world, form.deviceA, form.portA, form.deviceB, form.portB)); break;
      case 'remove-cable': applyFreeResult(FreeLab.removeCable(world, cable)); break;
      case 'router-interface':
        FreeLab.setNatRole(world, form.routerId, form.routerPort, byId('free-if-nat').value);
        applyFreeResult(FreeLab.setRouterInterface(world, form.routerId, form.routerPort, byId('free-if-address').value, byId('free-if-mask').value, byId('free-if-enabled').checked));
        break;
      case 'pat-on': applyFreeResult(FreeLab.setPat(world, device, byId('free-pat-network').value, byId('free-pat-mask').value, byId('free-pat-port').value)); break;
      case 'pat-off': applyFreeResult(FreeLab.setPat(world, device, '', '', '')); break;
      case 'add-static-nat': applyFreeResult(FreeLab.addStaticNat(world, device, byId('free-static-local').value, byId('free-static-global').value)); break;
      case 'remove-static-nat': applyFreeResult(FreeLab.removeStaticNat(world, device, Number(option))); break;
      case 'clear-nat': applyFreeResult(FreeLab.clearNatTranslations(world, device)); break;
      case 'add-route':
        applyFreeResult(FreeLab.addStaticRoute(world, device, byId('free-route-network').value, byId('free-route-mask').value, byId('free-route-next').value));
        break;
      case 'remove-route': applyFreeResult(FreeLab.removeStaticRoute(world, device, Number(option))); break;
      case 'save': {
        const { save, saves } = FreeLab.saveWorld(world, freeState.saves, byId('free-save-name').value);
        freeState.saves = saves;
        const stored = FreeLab.writeSaves(browserStorage(), saves);
        commit();
        showToast(stored ? `"${save.name}" 으로 저장했습니다.` : `"${save.name}" 을(를) 이 화면에만 저장했습니다. 브라우저 저장소를 쓸 수 없습니다.`, stored ? 'ok' : 'bad');
        break;
      }
      case 'revert': applyFreeResult(FreeLab.restoreSave(world, freeState.saves[0])); break;
      case 'open-save': applyFreeResult(FreeLab.restoreSave(world, freeState.saves.find(save => save.id === option))); break;
      case 'delete-save': {
        const removed = freeState.saves.find(save => save.id === option);
        freeState.saves = freeState.saves.filter(save => save.id !== option);
        FreeLab.writeSaves(browserStorage(), freeState.saves);
        commit();
        if (removed) showToast(`"${removed.name}" 저장을 지웠습니다.`);
        break;
      }
      case 'start':
        startLab(baseLab.id, 'guided', { start: view });
        showToast(view === 'office' ? '소규모 사무실을 복제해서 새로 시작했습니다.' : '빈 구성도로 새로 시작했습니다.');
        break;
      default: break;
    }
  }

  function handleFreeFieldChange(event) {
    const field = event.target.closest('[data-free-field]')?.dataset.freeField;
    if (!field || !currentLab?.free) return;
    freeState.form[field] = event.target.value;
    // 장비를 바꾸면 그 장비의 빈 포트부터 다시 고름
    if (field === 'deviceA') freeState.form.portA = '';
    if (field === 'deviceB') freeState.form.portB = '';
    if (field === 'routerId') freeState.form.routerPort = '';
    renderFreeLabTab();
  }

  /* 패킷 캡처 창: 지점 고르기, 시작과 중지, 표시 필터, 패킷 목록, 계층과 필드, 복습 답하기 */

  // 지금 캡처에서 고른 패킷. 새 캡처를 시작하면 번호가 다시 1부터라서 예전 선택은 버림
  function selectedCapturePacket() {
    const chosen = uiState.capturePacket;
    if (!currentLab?.free || !chosen || !world.capture || chosen.captureId !== world.capture.id) return null;
    return PacketLab.packetOf(world, chosen.number);
  }

  function selectCapturePacket(number) {
    const packet = PacketLab.selectPacket(world, number);
    if (!packet) return;
    uiState.capturePacket = { captureId: world.capture.id, number: packet.number };
    uiState.captureField = null;
    commit();
  }

  function applyCaptureFilter() {
    const outcome = PacketLab.applyFilter(world, currentLab, uiState.captureDraft);
    showToast(outcome.message, outcome.ok ? '' : 'bad');
    commit();
  }

  const packetRowClass = kind => (kind.startsWith('arp') ? 'p-arp' : kind.startsWith('icmp') ? 'p-icmp' : kind === 'tcp-rst' ? 'p-rst' : kind.startsWith('http') ? 'p-http' : kind.startsWith('dns') ? 'p-dns' : 'p-tcp');
  const pointText = point => (point ? `${world.devices[point.deviceId]?.name ?? point.deviceId} ${point.portName}` : '없음');

  // 안내 탭의 짧은 캡처 상태와 창 열기 버튼
  function captureSummaryHtml() {
    const capture = world.capture;
    const state = !capture?.id ? '아직 캡처하지 않았습니다.' : capture.running ? `캡처 ${capture.id} 진행 중, 패킷 ${capture.packets.length}개` : `캡처 ${capture.id} 멈춤, 패킷 ${capture.packets.length}개`;
    return `<p>관찰 지점 <b>${escapeHtml(pointText(capture?.point))}</b>. ${escapeHtml(state)}</p>
      <p class="muted small-note">선택한 포트를 지난 프레임만 기록합니다. 구성도에서 캡처 포트를 선택합니다.</p>
      <div class="button-row"><button type="button" class="small${uiState.captureOpen ? '' : ' primary'}" data-action="capture-open">캡처 창 열기</button></div>`;
  }

  function captureToolbarHtml(capture) {
    const points = PacketLab.capturePoints(world);
    const selectedValue = capture.point ? `${capture.point.deviceId}|${capture.point.portName}` : '';
    const pointOptions = points.length ? optionList(points.map(point => ({ value: `${point.deviceId}|${point.portName}`, label: point.label })), selectedValue) : '<option value="">랜선이 꽂힌 포트가 없습니다</option>';
    return `<label>관찰 지점 (장비, 포트) <select id="capture-point"${capture.running ? ' disabled' : ''}>${pointOptions}</select></label>
        <button type="button" class="small${capture.running ? '' : ' primary'}" data-action="capture-toggle"${capture.point ? '' : ' disabled'}>${capture.running ? '캡처 중지' : '캡처 시작'}</button>`;
  }

  function captureStatusText(capture) {
    if (capture.running) return `캡처 ${capture.id} 진행 중: ${pointText(capture.point)}, 패킷 ${capture.packets.length}개`;
    return capture.id ? `캡처 ${capture.id} 멈춤: ${pointText(capture.packets[0]?.point ?? capture.point)}, 패킷 ${capture.packets.length}개` : '캡처 전: 지점을 고르고 캡처 시작을 누르세요.';
  }

  // 통신 테스트와 같은 출발지, 목적지를 씀. PC 명령 프롬프트에서 보낸 통신도 똑같이 캡처됨
  function captureTrafficHtml() {
    const form = freeState.form;
    const hosts = Object.values(world.devices).filter(device => isHostKind(device.kind));
    const targets = targetChoices(form.sourceId);
    if (!hosts.length) return '';
    return `<label>출발지 <select data-free-field="sourceId">${optionList(hosts.map(device => ({ value: device.id, label: `${device.name}${device.ip.address ? ` (${device.ip.address})` : ''}` })), form.sourceId)}</select></label>
        <label>목적지 <select data-free-field="targetAddress">${targets.length ? optionList(targets.map(choice => ({ value: choice.address, label: choice.label })), form.targetAddress) : '<option value="">주소가 있는 다른 장비가 없습니다</option>'}</select></label>
        <button type="button" class="small" data-action="capture-traffic" data-view="ping"${form.targetAddress ? '' : ' disabled'}>ping 보내기</button>
        <button type="button" class="small" data-action="capture-traffic" data-view="web"${form.targetAddress ? '' : ' disabled'}>웹 접속</button>`;
  }

  function captureFilterHtml(capture) {
    const draft = uiState.captureDraft;
    const draftClass = draft.trim() ? (PacketLab.compileFilter(draft).ok ? 'valid' : 'invalid') : '';
    const shown = PacketLab.visiblePackets(world).length;
    const examples = PacketLab.FILTER_EXAMPLES.map(example => `<button type="button" data-action="capture-example" data-option="${escapeHtml(example.text)}" title="${escapeHtml(example.meaning)}">${escapeHtml(example.text)}</button>`).join('');
    return `<form class="filter-form" id="capture-filter-form" role="search">
        <input id="capture-filter-input" class="${draftClass}" value="${escapeHtml(draft)}" placeholder="표시 필터 (예: arp, icmp, tcp.port == 80)" autocomplete="off" spellcheck="false" aria-label="표시 필터">
        <button type="submit" class="small primary">적용</button>
        <button type="button" class="small" data-action="capture-clear"${capture.filterText || draft ? '' : ' disabled'}>지우기</button>
      </form>
      <div class="filter-examples" aria-label="필터 예제">${examples}</div>
      <p class="capture-note">${capture.filterText ? `적용된 필터 <code>${escapeHtml(capture.filterText)}</code>: 전체 ${capture.packets.length}개 중 ${shown}개 표시. 나머지는 지운 게 아니라 숨긴 것입니다.` : `필터 없음: 전체 ${capture.packets.length}개 표시. 칸이 초록이면 필터 문법이 맞고, 빨강이면 틀린 것입니다.`}</p>`;
  }

  function packetTableHtml(capture, selected) {
    const visible = PacketLab.visiblePackets(world);
    if (!capture.packets.length) {
      return `<p class="muted">${capture.running ? '이 포트의 프레임 기록이 없습니다. 해당 포트를 지나는 통신을 보내세요.' : '패킷 기록이 없습니다. 캡처를 시작하고 대상 장비로 통신을 보내세요.'}</p>`;
    }
    if (!visible.length) return '<p class="muted">필터에 맞는 패킷이 없습니다. "지우기"를 누르면 숨겨진 패킷이 다시 보입니다.</p>';
    const rows = visible.map(packet => {
      const row = PacketLab.rowOf(capture, packet);
      const isSelected = selected?.number === packet.number;
      return `<tr class="${packetRowClass(packet.kind)}${isSelected ? ' selected' : ''}" data-action="capture-select" data-option="${packet.number}" tabindex="0" aria-selected="${isSelected}">
        <td>${row.number}</td><td>${row.time}</td><td>${escapeHtml(row.source)}</td><td>${escapeHtml(row.destination)}</td><td>${escapeHtml(row.protocol)}</td><td class="info">${escapeHtml(row.info)}</td></tr>`;
    }).join('');
    return `<div class="packet-list"><table><thead><tr><th>No.</th><th>Time</th><th>Source</th><th>Destination</th><th>Protocol</th><th>Info</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function packetDetailHtml(capture, packet) {
    if (!packet) return '<p class="capture-note">패킷 목록에서 행을 선택하면 계층과 필드가 표시됩니다.</p>';
    const evidence = world.captureEvidence ?? [];
    const read = uiState.captureField;
    const layers = PacketLab.layersOf(world, capture, packet).map(layer => {
      const fields = layer.fields.map(item => {
        const isRead = read?.captureId === capture.id && read.number === packet.number && read.fieldId === item.id;
        const isEvidence = evidence.some(entry => entry.captureId === capture.id && entry.number === packet.number && entry.fieldId === item.id);
        return `<li><button type="button" class="field-row${isRead ? ' read' : ''}${isEvidence ? ' evidence' : ''}" data-action="capture-field" data-option="${packet.number}" data-view="${escapeHtml(item.id)}">
          <span>${escapeHtml(item.label.trim())}: <b>${escapeHtml(item.text)}</b>${isEvidence ? ' (증거)' : ''}</span><code>${escapeHtml(item.id)}</code></button></li>`;
      }).join('');
      return `<details data-layer="${escapeHtml(layer.id)}"${uiState.captureClosedLayers.has(layer.id) ? '' : ' open'}><summary>${escapeHtml(layer.title)}</summary><ul class="field-list">${fields}</ul></details>`;
    }).join('');
    const readField = read?.captureId === capture.id && read.number === packet.number ? layersFieldText(capture, packet, read.fieldId) : '';
    return `<div class="packet-detail"><p class="capture-note">${packet.number}번 패킷: ${escapeHtml(pointText(packet.point))} 에서 ${packet.direction === 'out' ? '나가는' : '들어오는'} 프레임 <button type="button" class="small" data-action="capture-diagram">구성도에서 보기</button> ${currentLab.isReview ? '근거가 되는 필드를 누르면 증거로 담깁니다.' : '필드를 누르면 읽은 것으로 기록됩니다. 오른쪽 이름은 표시 필터에 쓰는 필드 이름입니다.'}</p>
      ${layers}${readField ? `<p class="capture-note">읽은 필드: ${readField}</p>` : ''}</div>`;
  }

  function layersFieldText(capture, packet, fieldId) {
    for (const layer of PacketLab.layersOf(world, capture, packet)) {
      const found = layer.fields.find(item => item.id === fieldId);
      if (found) return `<code>${escapeHtml(fieldId)}</code> = ${escapeHtml(found.text)}`;
    }
    return '';
  }

  // 복습: 장애 이름은 숨기고, 담은 증거(패킷 번호와 필드)와 원인을 함께 답함
  function captureReviewHtml() {
    if (!currentLab.isReview || !currentLab.causes) return '';
    const evidence = world.captureEvidence ?? [];
    const items = evidence.map((entry, index) => `<li>캡처 ${entry.captureId} (${escapeHtml(pointText(entry))}) ${entry.number}번 ${escapeHtml(PacketLab.KIND_LABELS[entry.kind] ?? entry.kind)}: <code>${escapeHtml(entry.fieldId)}</code> = ${escapeHtml(entry.text)}
      <button type="button" class="small" data-action="capture-remove-evidence" data-option="${index}">빼기</button></li>`).join('');
    const answer = world.captureAnswer;
    return `<section class="capture-review" aria-label="복습 답하기"><h4>증거와 원인 (복습)</h4>
      ${items ? `<ul>${items}</ul>` : '<p class="capture-note">아직 담은 증거가 없습니다. 패킷을 고르고 근거가 되는 필드를 누르세요.</p>'}
      <div class="capture-row"><label>원인 <select id="capture-cause"><option value="">원인 고르기</option>${optionList(currentLab.causes.map(cause => ({ value: cause.id, label: cause.label })), answer?.causeId ?? '')}</select></label>
        <button type="button" class="small primary" data-action="capture-answer">답하기</button></div>
      ${answer ? `<p class="capture-answer ${answer.correct && answer.enough ? 'ok' : 'bad'}" role="status">${escapeHtml(answer.message)}</p>` : ''}
      <p class="capture-note">응답이 안 보인다는 것만으로는 원인을 확정할 수 없습니다. 다른 지점에서 다시 캡처해 요청이 어떻게 나갔는지, 누가 무엇을 보냈는지를 증거로 담으세요.</p></section>`;
  }

  function renderCaptureWindow() {
    const open = Boolean(currentLab?.free && uiState.captureOpen && world.capture);
    elements.captureWindow.hidden = !open;
    if (!open) return;
    const capture = world.capture;
    const body = elements.captureBody;
    // 다시 그려도 스크롤 위치와 필터 칸 입력 위치는 그대로 둠
    const listScroll = body.querySelector('.packet-list')?.scrollTop ?? 0;
    const bodyScroll = body.scrollTop;
    const filterFocused = document.activeElement?.id === 'capture-filter-input';
    const selected = selectedCapturePacket();
    if (uiState.capturePacket && !selected) uiState.capturePacket = null;
    const title = byId('capture-window-title');
    title.innerHTML = `패킷 캡처 <span class="capture-status${capture.running ? ' live' : ''}" role="status">${escapeHtml(captureStatusText(capture))}</span>`;
    body.innerHTML = `<div class="capture-row">${captureToolbarHtml(capture)}${captureTrafficHtml()}</div>${captureFilterHtml(capture)}
      ${packetTableHtml(capture, selected)}
      ${packetDetailHtml(capture, selected)}
      <p class="capture-note">목록에는 고른 포트를 실제로 지난 프레임만 있습니다. 여기 없다고 해서 네트워크 어디에도 없었다는 뜻은 아닙니다.</p>${captureReviewHtml()}`;
    const list = body.querySelector('.packet-list');
    if (list) list.scrollTop = listScroll;
    body.scrollTop = bodyScroll;
    if (filterFocused) {
      const input = byId('capture-filter-input');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }

  function bindCaptureEvents() {
    const body = elements.captureBody;
    body.addEventListener('submit', event => {
      if (event.target.id !== 'capture-filter-form') return;
      event.preventDefault();
      uiState.captureDraft = byId('capture-filter-input').value;
      applyCaptureFilter();
    });
    // 입력하는 동안은 다시 그리지 않고 칸 색만 바꿈 (초록: 문법 맞음, 빨강: 틀림)
    body.addEventListener('input', event => {
      if (event.target.id !== 'capture-filter-input') return;
      uiState.captureDraft = event.target.value;
      const text = event.target.value.trim();
      event.target.className = text ? (PacketLab.compileFilter(text).ok ? 'valid' : 'invalid') : '';
    });
    body.addEventListener('change', event => {
      if (event.target.id === 'capture-point') {
        const [deviceId, portName] = event.target.value.split('|');
        const outcome = PacketLab.setPoint(world, currentLab, deviceId, portName);
        showToast(outcome.message, outcome.ok ? 'ok' : 'bad');
        commit();
        return;
      }
      const field = event.target.closest('[data-free-field]')?.dataset.freeField;
      if (!field) return;
      freeState.form[field] = event.target.value;
      commit();
    });
    // 펼침 상태를 기억해서 다시 그려도 사용자가 접은 계층은 접힌 채로 둠. toggle 은 버블링이 없어서 캡처 단계에서 받음
    body.addEventListener('toggle', event => {
      const layerId = event.target.dataset?.layer;
      if (!layerId) return;
      if (event.target.open) uiState.captureClosedLayers.delete(layerId);
      else uiState.captureClosedLayers.add(layerId);
    }, true);
    // 행과 구성도 포트 이름은 Enter, Space 로도 고를 수 있음
    document.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = event.target.closest?.('tr[data-action="capture-select"], text[data-action="capture-point"]');
      if (!target) return;
      event.preventDefault();
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  }

  /* 3D 위 보조 표시 */

  function renderSelectionBar() {
    const selected = uiState.selectedEnd;
    if (!selected) {
      elements.selectionBar.hidden = true;
      return;
    }
    const cable = world.cables[selected.cableId];
    elements.selectionBar.hidden = false;
    elements.selectionBar.innerHTML = `<span><span class="swatch" style="background:${escapeHtml(cable.color)}"></span>${escapeHtml(cable.name)} 끝 ${selected.endIndex + 1} 선택. 반대쪽 끝: ${escapeHtml(describeCableEnd(cable, 1 - selected.endIndex))}. 꽂을 포트를 고르세요.</span>
      <button type="button" class="small" data-action="cancel-select">취소</button>`;
  }

  function renderDeviceCard() {
    const device = uiState.deviceCardId ? world.devices[uiState.deviceCardId] : null;
    if (!device) {
      elements.deviceCard.hidden = true;
      return;
    }
    const portLines = device.ports.map(port => {
      const portState = describePort(device.id, port.name);
      const settingText = portSettingText(device, port.name);
      const found = findCableAt(world, device.id, port.name);
      const action = port.wireless ? '' : found
        ? `<button type="button" class="small" data-action="unplug" data-cable="${found.cable.id}" data-end="${found.endIndex}" aria-label="${escapeHtml(port.name)} 랜선 뽑기">뽑기</button>`
        : uiState.selectedEnd ? `<button type="button" class="small primary" data-action="plug-here" data-device="${device.id}" data-port="${escapeHtml(port.name)}" aria-label="${escapeHtml(port.name)}에 꽂기">꽂기</button>` : '';
      return `<li><span class="dot${portState.linkUp ? ' on' : ''}"></span><strong>${escapeHtml(port.name)}</strong>
        <small>${escapeHtml(portState.text)}${settingText ? ` (${escapeHtml(settingText)})` : ''}</small>${action}</li>`;
    }).join('');
    const firstPort = device.ports[0];
    elements.deviceCard.hidden = false;
    elements.deviceCard.innerHTML = `<div class="card-head"><h3>${escapeHtml(device.name)}</h3><button type="button" class="small close" data-action="close-device-card" aria-label="장비 정보 닫기">닫기</button></div>
      <ul class="port-lines quick-ports" aria-label="확대 장비 포트 목록">${portLines}</ul><div class="button-row">${deviceButtons(device, true)}</div>
      ${device.kind === 'ap' ? apDetailHtml(device) : ''}${device.services?.syslog ? syslogHtml(device) : ''}
      <details class="device-details"><summary>장비 설명</summary><p>${escapeHtml(device.description)}</p>
      <p><strong>${escapeHtml(firstPort?.label ?? '')}</strong> ${escapeHtml(firstPort?.role ?? '')}</p></details>`;
  }

  const clockText = seconds => {
    const inDay = ((Math.floor(seconds) % 86400) + 86400) % 86400;
    return [Math.floor(inDay / 3600), Math.floor((inDay % 3600) / 60), inDay % 60].map(part => String(part).padStart(2, '0')).join(':');
  };

  function apDetailHtml(device) {
    const grant = Object.values(world.devices)
      .filter(item => item.kind === 'switch')
      .flatMap(item => (poeStatus(world, item.id)?.grants ?? []).map(entry => ({ ...entry, switchName: item.hostName })))
      .find(entry => entry.deviceId === device.id);
    const powerText = !device.powered ? '꺼짐 (전기를 받지 못함)'
      : device.localPower ? '켜짐 (전원 어댑터)' : `켜짐 (PoE: ${grant ? `${grant.switchName} ${grant.portName} 에서 ${grant.watts.toFixed(1)}W` : '스위치'})`;
    const rows = [`<li><b>전원</b> <span class="${device.powered ? 'ok-text' : 'bad-text'}">${escapeHtml(powerText)}</span></li>`];
    if (device.powerWatts) rows.push(`<li><b>필요 전력</b> ${device.powerWatts.toFixed(1)}W (Class ${device.powerClass}, ${device.powerWatts > 15.4 ? 'PoE+ 802.3at 필요' : 'PoE 802.3af'})${device.model ? `, 모델 ${escapeHtml(device.model)}` : ''}</li>`);
    if (device.ssid) rows.push(`<li><b>SSID</b> ${escapeHtml(device.ssid)}, 채널 ${device.channel}, 신호 ${device.signal}%</li>`);
    let html = `<ul class="ap-facts">${rows.join('')}</ul>`;
    if (device.managed) {
      const channels = [...new Set([1, 6, 11, device.channel])].sort((a, b) => a - b);
      const bars = channels.map(channel => {
        const percent = Math.round(channelBusy(world, device.id, channel) * 100);
        return `<tr${channel === device.channel ? ' class="current"' : ''}><th scope="row">채널 ${channel}${channel === device.channel ? ' (지금)' : ''}</th>
          <td><span class="rf-bar"><span style="width:${Math.max(2, percent)}%"></span></span></td><td>${percent}%</td></tr>`;
      }).join('');
      const neighbors = Object.values(world.devices)
        .filter(item => item.kind === 'ap' && item.id !== device.id && item.powered && item.channel)
        .map(item => `<li>${escapeHtml(item.ssid)}: 채널 ${item.channel}, 신호 ${item.signal}%, 사용량 ${Math.round((item.load ?? 0) * 100)}%</li>`).join('');
      const options = Array.from({ length: 13 }, (_, index) => index + 1)
        .map(channel => `<option value="${channel}"${channel === device.channel ? ' selected' : ''}>${channel}</option>`).join('');
      html += `<p class="rf-title"><b>채널 사용률 (주변 AP 가 그 채널 전파를 차지하는 정도)</b></p><table class="rf-table"><tbody>${bars}</tbody></table>
        <details><summary>주변에서 들리는 AP</summary><ul class="neighbor-list">${neighbors}</ul></details>
        <div class="channel-form"><label for="ap-channel-select">채널</label><select id="ap-channel-select">${options}</select>
        <button type="button" class="small primary" data-action="ap-channel" data-device="${device.id}">채널 바꾸기</button></div>`;
    }
    return html;
  }

  function syslogHtml(device) {
    // 장비가 찍은 시각 순서로 보여 줌. 시계가 틀리면 순서도 틀려 보임
    const entries = world.syslog.slice().sort((a, b) => a.deviceTime - b.deviceTime);
    const rows = entries.map(entry => `<tr><td>${escapeHtml(entry.hostName)}</td><td><code>${escapeHtml(formatLogLine(entry))}</code></td></tr>`).join('');
    return `<p class="clock-line"><b>기준 시각${device.services.ntp ? ' (이 서버가 NTP 서버)' : ''}</b> <code>${clockText(world.time)}</code></p>
      <p class="rf-title"><b>중앙 Syslog (${entries.length}줄, 장비가 찍은 시각 순)</b></p>
      ${entries.length ? `<div class="syslog-wrap"><table class="syslog"><tbody>${rows}</tbody></table></div>` : '<p class="muted">아직 받은 로그가 없습니다.</p>'}`;
  }

  function hoverText(pick) {
    if (pick.kind === 'port') {
      const device = world.devices[pick.deviceId];
      const port = device.ports.find(item => item.name === pick.portName);
      const action = uiState.selectedEnd ? '클릭하면 들고 있는 랜선을 꽂습니다.' : '';
      const settingText = portSettingText(device, port.name);
      return `${device.name} ${port.name} (${port.label})${settingText ? `\n${settingText}` : ''}\n${describePort(pick.deviceId, pick.portName).text}\n${action}`;
    }
    if (pick.kind === 'connector') {
      const cable = world.cables[pick.cableId];
      const plugged = Boolean(cable.ends[pick.endIndex]);
      return `${cable.name} 끝 ${pick.endIndex + 1}: ${describeCableEnd(cable, pick.endIndex)}\n클릭하면 ${plugged ? '뽑아서 손에 듭니다' : '집어 듭니다'}.`;
    }
    const device = world.devices[pick.deviceId];
    if (pick.kind === 'screen') return `${device.name} 화면\n클릭하면 IP 설정, 명령 프롬프트, 웹 브라우저가 열립니다.`;
    return `${device.name}\n클릭하면 가까이 보고 포트 정보를 엽니다.${isGearKind(device.kind) ? ' 콘솔(CLI)도 열 수 있습니다.' : ''}`;
  }

  /* 조작 처리 */

  function inspectDevice(deviceId, shouldFocus = true) {
    recordEvent(world, 'inspect', { deviceId });
    uiState.deviceCardId = deviceId;
    if (shouldFocus) stage?.focusDevice(deviceId);
    commit();
  }

  function selectCableEnd(cableId, endIndex) {
    const selected = uiState.selectedEnd;
    uiState.selectedEnd = selected && selected.cableId === cableId && selected.endIndex === endIndex ? null : { cableId, endIndex };
    commit();
  }

  function unplugEnd(cableId, endIndex, keepInHand) {
    const cable = world.cables[cableId];
    const removedEnd = unplugCable(world, cableId, endIndex);
    if (removedEnd) {
      const handText = keepInHand ? ' 손에 들고 있으니 다른 포트를 클릭하면 바로 꽂힙니다.' : '';
      showToast(`${cable.name} 끝 ${endIndex + 1} 을(를) ${world.devices[removedEnd.deviceId].name} ${removedEnd.portName} 에서 뽑았습니다. 링크가 꺼집니다.${handText}`);
    }
    uiState.selectedEnd = keepInHand ? { cableId, endIndex } : null;
    commit();
  }

  function plugSelectedInto(deviceId, portName) {
    const selected = uiState.selectedEnd;
    if (!selected) return;
    const result = plugCable(world, selected.cableId, selected.endIndex, deviceId, portName);
    if (result.ok) uiState.selectedEnd = null;
    showToast(result.message, result.ok ? 'ok' : 'bad');
    commit();
  }

  function handlePick(pick) {
    handleHover(null);
    if (!pick) return;
    if (pick.kind === 'connector') {
      const isPlugged = Boolean(world.cables[pick.cableId].ends[pick.endIndex]);
      const holdsOtherEnd = uiState.selectedEnd && (uiState.selectedEnd.cableId !== pick.cableId || uiState.selectedEnd.endIndex !== pick.endIndex);
      // 랜선을 든 채 이미 꽂힌 포트를 누르면 기존 랜선을 뽑지 않고 안내만 함
      if (isPlugged && holdsOtherEnd) showToast('이미 랜선이 꽂힌 포트입니다. 빈 포트를 고르거나, 취소한 뒤 꽂힌 커넥터를 눌러 뽑으세요.', 'bad');
      else if (isPlugged) unplugEnd(pick.cableId, pick.endIndex, true);
      else selectCableEnd(pick.cableId, pick.endIndex);
      return;
    }
    if (pick.kind === 'port') {
      if (uiState.selectedEnd) {
        plugSelectedInto(pick.deviceId, pick.portName);
        return;
      }
      const found = findCableAt(world, pick.deviceId, pick.portName);
      showToast(found ? '포트에 꽂힌 커넥터를 눌러 랜선을 뽑으세요.' : '랜선 끝(커넥터)을 먼저 클릭해 집은 뒤 이 포트를 클릭하세요.');
      inspectDevice(pick.deviceId, false);
      return;
    }
    if (pick.kind === 'screen') {
      inspectDevice(pick.deviceId);
      openPcWindow(pick.deviceId, 'ip');
      return;
    }
    inspectDevice(pick.deviceId);
  }

  function handleHover(pick, clientX, clientY) {
    if (!pick) {
      elements.tooltip.hidden = true;
      return;
    }
    elements.tooltip.textContent = hoverText(pick).trim();
    elements.tooltip.style.whiteSpace = 'pre-line';
    elements.tooltip.hidden = false;
    const left = Math.min(clientX + 16, window.innerWidth - elements.tooltip.offsetWidth - 8);
    const top = Math.min(clientY + 16, window.innerHeight - elements.tooltip.offsetHeight - 8);
    elements.tooltip.style.left = `${left}px`;
    elements.tooltip.style.top = `${top}px`;
  }

  function handleQuizAnswer(optionText) {
    const step = currentLab.steps[progress.stepIndex];
    if (!step?.quiz) return;
    const correct = answerQuiz(world, step, progress.enteredSequence, optionText);
    if (step.quiz.acceptAny) showToast(`예상 기록: ${optionText}.`, 'ok');
    else showToast(correct ? '통과.' : `오답: "${optionText}". 현재 단계의 힌트를 확인하세요.`, correct ? 'ok' : 'bad');
    commit();
  }

  // 3D 카드, 탭, 선택 바의 버튼은 data-action 하나로 모두 처리함
  function handleActionClick(event) {
    const freeButton = event.target.closest('[data-free]');
    if (freeButton && currentLab?.free) {
      handleFreeAction(freeButton);
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, device, view, cable, end, port, option } = button.dataset;
    const endIndex = Number(end);
    switch (action) {
      case 'hint': progress.hintLevel = Math.min(3, progress.hintLevel + 1); commit(); break;
      case 'quiz-answer': handleQuizAnswer(option); break;
      case 'next-lab': launchLab(orderedLabs[orderedLabs.indexOf(baseLab) + 1].id); break;
      case 'reset-lab': resetLab(); break;
      case 'restart-printer': restartPrinter(world, device); commit(); showToast(`프린터 재시작 후 주소 ${world.devices[device].ip.address || '없음'}`, 'ok'); break;
      case 'workbook-open': launchLab(option); break;
      case 'resume-lab': resumeLab(); break;
      case 'open-free': launchLab('free-sandbox', 'guided', { start: option }); break;
      case 'open-device-list': selectTab('devices'); elements.devicesTab.scrollIntoView({ block: 'start' }); break;
      case 'go-home': setMode('home'); break;
      case 'open-company': setMode('diagram'); break;
      case 'open-course': openCourse(option); break;
      case 'set-mode':
        startLab(baseLab.id, view);
        showToast(view === 'review' ? '복습 모드: 같은 개념에 새 장애가 들어 있습니다. 명령 안내는 힌트 2 에서 보입니다.' : '따라 하기 모드로 바꿨습니다.');
        break;
      case 'trace-frame': uiState.traceIndex = Number(option); recordTraceView(); break;
      case 'trace-step': uiState.traceIndex += Number(view); recordTraceView(); break;
      case 'doc-apply': applyDocumentation(cable); break;
      case 'ap-channel': {
        const channel = Number(byId('ap-channel-select').value);
        setApChannel(world, device, channel);
        showToast(`${world.devices[device].name} 채널을 ${channel} 로 바꿨습니다.`, 'ok');
        commit();
        break;
      }
      case 'inspect':
        inspectDevice(device);
        if (view === 'stage') elements.scene.scrollIntoView({ block: 'nearest' });
        break;
      case 'open-pc': openPcWindow(device, view); break;
      case 'unplug': unplugEnd(cable, endIndex, false); break;
      case 'select-end': selectCableEnd(cable, endIndex); break;
      case 'plug-here': plugSelectedInto(device, port); break;
      case 'cancel-select': uiState.selectedEnd = null; commit(); break;
      case 'close-device-card': uiState.deviceCardId = null; commit(); break;
      case 'capture-open': uiState.captureOpen = true; renderCaptureWindow(); elements.captureWindow.querySelector('button')?.focus(); break;
      case 'capture-close': uiState.captureOpen = false; renderCaptureWindow(); break;
      case 'capture-toggle': {
        const outcome = world.capture?.running ? PacketLab.stopCapture(world) : PacketLab.startCapture(world, currentLab);
        if (outcome.ok && world.capture.running) { uiState.capturePacket = null; uiState.captureField = null; }
        showToast(outcome.message, outcome.ok ? 'ok' : 'bad');
        commit();
        break;
      }
      case 'capture-point': {
        const outcome = PacketLab.setPoint(world, currentLab, device, port);
        showToast(outcome.message, outcome.ok ? 'ok' : 'bad');
        commit();
        break;
      }
      case 'capture-traffic': {
        const form = freeState.form;
        if (!form.sourceId || !form.targetAddress) return;
        freeState.lastResult = traceConnection(world, form.sourceId, form.targetAddress, view);
        uiState.traceIndex = 0;
        if (!world.capture?.running) showToast('캡처가 멈춰 있어서 이번 통신은 목록에 남지 않습니다. 먼저 캡처 시작을 누르세요.', 'bad');
        commit();
        break;
      }
      case 'capture-example': uiState.captureDraft = option; applyCaptureFilter(); break;
      case 'capture-clear': uiState.captureDraft = ''; applyCaptureFilter(); break;
      case 'capture-select': selectCapturePacket(option); break;
      case 'capture-field': {
        PacketLab.chooseField(world, option, view, Boolean(currentLab.isReview));
        uiState.captureField = { captureId: world.capture.id, number: Number(option), fieldId: view };
        commit();
        break;
      }
      case 'capture-remove-evidence': PacketLab.removeEvidence(world, Number(option)); commit(); break;
      case 'capture-answer': {
        const causeId = byId('capture-cause')?.value;
        if (!causeId) { showToast('원인을 하나 고르세요.', 'bad'); return; }
        const outcome = PacketLab.answerCause(world, currentLab, causeId);
        showToast(outcome.correct && outcome.enough ? '통과. 캡처 증거와 원인이 일치합니다.' : outcome.correct ? '캡처 증거가 부족합니다. 선택한 패킷의 필드를 확인하세요.' : '선택한 원인이 틀렸습니다. 기록한 패킷의 응답을 확인하세요.', outcome.correct && outcome.enough ? 'ok' : 'bad');
        commit();
        break;
      }
      case 'capture-diagram': selectTab('diagram'); break;
      default: break;
    }
  }

  /* 장비 창 (PC, 서버: IP 설정, 명령 프롬프트, 웹 브라우저 / 스위치, 라우터: 콘솔) */

  function terminalSessionFor(deviceId) {
    const device = world.devices[deviceId];
    if (LinuxLab.isLinux(world, deviceId)) {
      terminalSessions[deviceId] ??= { lines: LinuxLab.welcomeLines(world, deviceId), history: [], historyIndex: 0, cli: null };
    }
    terminalSessions[deviceId] ??= isGearKind(device.kind)
      ? {
        lines: [`${device.name} 콘솔에 연결했습니다. (콘솔 케이블로 연결했다고 가정함)`, '? 를 입력하면 지금 쓸 수 있는 명령이 보입니다. 설정은 enable, configure terminal 순서로 들어갑니다.', ''],
        history: [], historyIndex: 0, cli: createCliSession(),
      }
      : { lines: ['Microsoft Windows [실습용 시뮬레이터]', '사용할 수 있는 명령을 보려면 help 를 입력하세요.', ''], history: [], historyIndex: 0, cli: null };
    return terminalSessions[deviceId];
  }

  function terminalPromptFor(deviceId) {
    const device = world.devices[deviceId];
    const session = terminalSessionFor(deviceId);
    if (session.cli) return cliPrompt(device, session.cli);
    return LinuxLab.isLinux(world, deviceId) ? LinuxLab.prompt(world, deviceId) : `C:\\Users\\${device.hostName}>`;
  }

  function openPcWindow(deviceId, view) {
    const device = world.devices[deviceId];
    const isGear = isGearKind(device.kind);
    const nextView = isGear ? 'terminal' : view;
    uiState.pcWindow = { deviceId, view: nextView };
    uiState.deviceCardId = null;
    elements.pcWindow.hidden = false;
    const isLinux = LinuxLab.isLinux(world, deviceId);
    elements.pcWindowTitle.textContent = isGear ? `${device.name} 콘솔` : `${device.name} (${device.hostName})`;
    // 리눅스 셸과 Cisco IOS, Windows 명령 프롬프트를 헷갈리지 않게 터미널 종류를 제목 옆에 표시함
    const kind = isGear ? ['ios', 'Cisco IOS CLI'] : isLinux ? ['linux', '리눅스 셸 (bash)'] : ['pc', 'Windows 명령 프롬프트'];
    elements.pcWindowKind.className = `os-badge ${kind[0]}`;
    elements.pcWindowKind.textContent = kind[1];
    for (const button of elements.viewButtons) {
      button.hidden = isGear && button.dataset.pcView !== 'terminal';
      if (button.dataset.pcView === 'terminal') button.textContent = isGear ? '콘솔 (CLI)' : isLinux ? '터미널' : '명령 프롬프트';
    }
    if (!isGear) fillIpForm(device);
    elements.ipFormMessage.textContent = '';
    elements.ipFormMessage.className = 'form-message';
    renderDeviceCard();
    renderPcWindowConfig();
    renderBrowser();
    switchPcView(nextView);
  }

  function closePcWindow() {
    uiState.pcWindow = { deviceId: null, view: 'ip' };
    elements.pcWindow.hidden = true;
  }

  function switchPcView(view) {
    uiState.pcWindow.view = view;
    elements.viewButtons.forEach(button => button.setAttribute('aria-selected', String(button.dataset.pcView === view)));
    elements.ipForm.hidden = view !== 'ip';
    elements.terminal.hidden = view !== 'terminal';
    elements.browserView.hidden = view !== 'browser';
    if (view === 'terminal') {
      renderTerminal();
      elements.terminalInput.focus();
    } else if (view === 'browser') {
      elements.browserAddress.focus();
    } else {
      elements.ipAddressInput.focus();
    }
  }

  function selectedIpMode() {
    return elements.ipModeInputs.find(input => input.checked)?.value ?? 'static';
  }

  function applyIpModeToForm() {
    const isDhcp = selectedIpMode() === 'dhcp';
    elements.staticFields.disabled = isDhcp;
  }

  function fillIpForm(device) {
    elements.ipModeInputs.forEach(input => { input.checked = input.value === device.ip.mode; });
    elements.ipAddressInput.value = device.ip.address;
    elements.subnetMaskInput.value = device.ip.mask;
    elements.gatewayInput.value = device.ip.gateway;
    elements.dnsInput.value = device.ip.dns;
    applyIpModeToForm();
  }

  function renderPcWindowConfig() {
    const deviceId = uiState.pcWindow.deviceId;
    if (!deviceId) return;
    const device = world.devices[deviceId];
    if (isHostKind(device.kind)) {
      elements.currentConfig.textContent = `지금 적용된 설정: ${device.ip.mode === 'dhcp' ? '자동(DHCP)' : '수동'}, ${formatIp(device)}`;
      // DHCP 로 받은 값은 바뀔 수 있으므로 입력칸도 따라 갱신함
      if (device.ip.mode === 'dhcp' && selectedIpMode() === 'dhcp') fillIpForm(device);
    }
    elements.terminalPrompt.textContent = terminalPromptFor(deviceId);
  }

  function renderTerminal() {
    const deviceId = uiState.pcWindow.deviceId;
    if (!deviceId) return;
    elements.terminalOutput.textContent = terminalSessionFor(deviceId).lines.join('\n');
    elements.terminalOutput.scrollTop = elements.terminalOutput.scrollHeight;
    elements.terminalPrompt.textContent = terminalPromptFor(deviceId);
  }

  function showFormMessage(text, tone) {
    elements.ipFormMessage.textContent = text;
    elements.ipFormMessage.className = `form-message ${tone}`;
  }

  function handleIpSubmit(event) {
    event.preventDefault();
    const deviceId = uiState.pcWindow.deviceId;
    if (selectedIpMode() === 'dhcp') {
      setDhcpMode(world, deviceId);
      commit();
      const ip = world.devices[deviceId].ip;
      if (!ip.address) showFormMessage('자동(DHCP)으로 바꿨습니다. 랜선이 연결되지 않아 아직 주소를 받지 못했습니다.', 'bad');
      else if (ip.apipa) showFormMessage(`자동(DHCP)으로 바꿨지만 DHCP 임대를 받지 못해 자동 구성 주소 ${ip.address} 가 붙었습니다.`, 'bad');
      else showFormMessage(`DHCP 서버(${ip.dhcpServer})에게서 ${ip.address} 를 받았습니다.`, 'ok');
      fillIpForm(world.devices[deviceId]);
      return;
    }
    const addressText = elements.ipAddressInput.value.trim();
    const errorMessage = validateHostAddress(addressText, elements.subnetMaskInput.value);
    if (errorMessage) {
      showFormMessage(errorMessage, 'bad');
      return;
    }
    const normalizedMask = normalizeMask(elements.subnetMaskInput.value);
    const addressValue = parseIpv4(addressText);
    const normalizedAddress = formatIpv4(addressValue);
    const gatewayText = elements.gatewayInput.value.trim();
    const dnsText = elements.dnsInput.value.trim();
    const gatewayValue = gatewayText ? parseIpv4(gatewayText) : null;
    if (gatewayText && gatewayValue === null) return showFormMessage('기본 게이트웨이는 192.168.10.1 처럼 IP 주소로 적거나 비워 두세요.', 'bad');
    if (gatewayValue !== null && !isSameNetwork(addressValue, gatewayValue, parseIpv4(normalizedMask.mask))) {
      return showFormMessage('기본 게이트웨이는 내 IP 와 같은 네트워크에 있어야 합니다. 보통 같은 네트워크의 라우터 주소(예: .1)를 씁니다.', 'bad');
    }
    if (gatewayValue === addressValue) return showFormMessage('기본 게이트웨이에 내 IP 와 같은 주소를 넣을 수는 없습니다.', 'bad');
    if (dnsText && parseIpv4(dnsText) === null) return showFormMessage('DNS 서버는 IP 주소로 적거나 비워 두세요.', 'bad');
    const gateway = gatewayValue === null ? '' : formatIpv4(gatewayValue);
    const dns = dnsText ? formatIpv4(parseIpv4(dnsText)) : '';
    setStaticIp(world, deviceId, normalizedAddress, normalizedMask.mask, gateway, dns);
    fillIpForm(world.devices[deviceId]);
    showFormMessage(`적용했습니다. ${normalizedAddress}/${normalizedMask.prefixLength} (마스크 ${normalizedMask.mask})${gateway ? `, 게이트웨이 ${gateway}` : ''}${dns ? `, DNS ${dns}` : ''}`, 'ok');
    commit();
  }

  function renderBrowser() {
    const deviceId = uiState.pcWindow.deviceId;
    const page = deviceId ? browserPages[deviceId] : null;
    if (!page) {
      elements.browserAddress.value = '';
      elements.browserPage.innerHTML = '<p class="muted">주소창에 http://192.168.10.100 처럼 주소를 입력하고 Enter 를 누르세요.</p>';
      return;
    }
    elements.browserAddress.value = page.urlText;
    elements.browserPage.innerHTML = page.success
      ? `<article class="web-page"><h4>${escapeHtml(page.title)}</h4><p>${escapeHtml(page.body)}</p><small>접속한 서버 ${escapeHtml(page.address)}${page.byName ? ` (이름 ${escapeHtml(page.host)} 을 DNS 로 찾음)` : ''}</small></article>`
      : `<div class="web-error"><h4>사이트에 연결할 수 없음</h4><p>${escapeHtml(page.errorText)}</p><code>${escapeHtml(page.errorCode)}</code></div>`;
  }

  function handleBrowse(event) {
    event.preventDefault();
    const deviceId = uiState.pcWindow.deviceId;
    const urlText = elements.browserAddress.value.trim();
    browserPages[deviceId] = { ...browse(world, deviceId, urlText), urlText };
    renderBrowser();
    commit();
  }

  const waitMilliseconds = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

  function resetTerminalInput() {
    uiState.terminalBusy = false;
    elements.terminalInput.disabled = false;
    elements.terminalInput.value = '';
  }

  async function runTerminalCommand(deviceId, commandText) {
    const commandWorld = world;
    const session = terminalSessionFor(deviceId);
    const trimmed = commandText.trim();
    if (trimmed) {
      session.history.push(trimmed);
      session.historyIndex = session.history.length;
    }
    if (session.cli) {
      session.lines.push(...runCliCommand(world, deviceId, session.cli, commandText));
    } else {
      session.lines.push(`${terminalPromptFor(deviceId)}${trimmed}`);
      // 리눅스 장비는 앱 안의 셸 시뮬레이터로 보냄. 실제 컴퓨터에서는 아무것도 실행하지 않음
      const result = LinuxLab.isLinux(world, deviceId) ? LinuxLab.runCommand(world, deviceId, trimmed) : runHostCommand(world, deviceId, trimmed);
      if (result.clear) session.lines = [];
      uiState.terminalBusy = true;
      elements.terminalInput.disabled = true;
      // ping, tracert 응답 줄은 실제처럼 한 줄씩 늦게 찍음
      for (const [lineIndex, line] of result.lines.entries()) {
        session.lines.push(line);
        if (uiState.pcWindow.deviceId === deviceId) renderTerminal();
        const isAnimated = result.animateFrom !== undefined && lineIndex >= result.animateFrom && lineIndex <= result.animateTo;
        if (!prefersReducedMotion && isAnimated) {
          await waitMilliseconds(result.lines.length > 14 ? 90 : 260);
          if (world !== commandWorld) return;
        }
      }
      uiState.terminalBusy = false;
      elements.terminalInput.disabled = false;
      if (!result.clear) session.lines.push('');
    }
    if (uiState.pcWindow.deviceId === deviceId) renderTerminal();
    commit();
    if (uiState.pcWindow.deviceId === deviceId) elements.terminalInput.focus();
  }

  function handleTerminalKeys(event) {
    const deviceId = uiState.pcWindow.deviceId;
    if (!deviceId || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    const session = terminalSessionFor(deviceId);
    if (!session.history.length) return;
    event.preventDefault();
    const direction = event.key === 'ArrowUp' ? -1 : 1;
    session.historyIndex = Math.max(0, Math.min(session.history.length, session.historyIndex + direction));
    elements.terminalInput.value = session.history[session.historyIndex] ?? '';
  }

  /* ---------- 3. 시작 ---------- */

  let stage = null;

  // 3D 실습과 회사 구성도의 오른쪽 사이드바 너비를 드래그와 방향키로 조절함
  function bindPanelDivider({ pageId, dividerId, panelId, storageKey, defaultWidth }) {
    const page = byId(pageId);
    const divider = byId(dividerId);
    const panel = byId(panelId);
    const minimumWidth = 300;
    const maximumWidth = () => Math.max(minimumWidth, page.clientWidth - 332);
    const panelWidth = () => Math.round(panel.getBoundingClientRect().width);
    let drag = null;

    function updateRange() {
      if (!divider.offsetWidth) return;
      divider.setAttribute('aria-valuemin', minimumWidth);
      divider.setAttribute('aria-valuemax', maximumWidth());
      divider.setAttribute('aria-valuenow', panelWidth());
    }

    function resize(width) {
      page.style.setProperty('--panel-width', `${Math.min(maximumWidth(), Math.max(minimumWidth, width))}px`);
      updateRange();
    }

    function saveWidth() {
      try { browserStorage()?.setItem(storageKey, String(panelWidth())); } catch (error) { /* private storage */ }
    }

    try {
      const savedWidth = Number(browserStorage()?.getItem(storageKey));
      if (Number.isFinite(savedWidth) && savedWidth >= minimumWidth) page.style.setProperty('--panel-width', `${savedWidth}px`);
    } catch (error) { /* private storage */ }
    new ResizeObserver(updateRange).observe(panel);

    divider.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      drag = { pointerId: event.pointerId, x: event.clientX, width: panelWidth() };
      divider.setPointerCapture(event.pointerId);
      page.classList.add('is-resizing');
    });
    divider.addEventListener('pointermove', event => {
      if (drag?.pointerId === event.pointerId) resize(drag.width + drag.x - event.clientX);
    });
    divider.addEventListener('lostpointercapture', event => {
      if (drag?.pointerId !== event.pointerId) return;
      drag = null;
      page.classList.remove('is-resizing');
      if (divider.offsetWidth) saveWidth();
    });
    divider.addEventListener('keydown', event => {
      const amount = event.shiftKey ? 48 : 16;
      const targets = { ArrowLeft: panelWidth() + amount, ArrowRight: panelWidth() - amount, Home: minimumWidth, End: maximumWidth() };
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      resize(targets[event.key]);
      saveWidth();
    });
    divider.addEventListener('dblclick', () => { resize(defaultWidth); saveWidth(); });
  }

  function closeLabNote(restoreFocus = false) {
    byId('lab-note').hidden = true;
    const toggle = byId('lab-note-toggle');
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus();
  }

  function bindLabNoteResize(panel) {
    const handle = byId('lab-note-resize');
    let drag = null;

    function resize(width, height) {
      const stage = panel.parentElement;
      const maxWidth = stage.clientWidth - 24;
      const maxHeight = stage.clientHeight - 76;
      panel.style.setProperty('--note-width', `${Math.min(maxWidth, Math.max(220, width))}px`);
      panel.style.setProperty('--note-height', `${Math.min(maxHeight, Math.max(155, height))}px`);
    }

    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      const { width, height } = panel.getBoundingClientRect();
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, width, height };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (drag?.id === event.pointerId) resize(drag.width + event.clientX - drag.x, drag.height + drag.y - event.clientY);
    });
    handle.addEventListener('lostpointercapture', event => {
      if (drag?.id === event.pointerId) drag = null;
    });
    handle.addEventListener('keydown', event => {
      const { width, height } = panel.getBoundingClientRect();
      const size = {
        ArrowLeft: [width - 16, height], ArrowRight: [width + 16, height],
        ArrowUp: [width, height + 16], ArrowDown: [width, height - 16],
      };
      if (!Object.hasOwn(size, event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      resize(...size[event.key]);
    });
  }

  function bindLabNote() {
    const panel = byId('lab-note');
    bindLabNoteResize(panel);
    const toggle = byId('lab-note-toggle');
    const input = byId('lab-note-input');
    const status = byId('lab-note-status');
    const savedMessage = '이 브라우저에 자동 저장됩니다.';
    const draftMessage = '이 탭이 열려 있는 동안 메모가 유지됩니다.';

    toggle.addEventListener('click', () => {
      if (!baseLab) return;
      if (!panel.hidden) {
        closeLabNote(true);
        return;
      }
      const key = LAB_NOTE_KEY + baseLab.id;
      status.textContent = savedMessage;
      let saved = '';
      try {
        const storage = browserStorage();
        if (storage) saved = storage.getItem(key) ?? '';
        else status.textContent = draftMessage;
      } catch (error) {
        status.textContent = draftMessage;
      }
      input.value = labNoteDrafts.get(key) ?? saved;
      panel.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      input.focus();
    });
    input.addEventListener('input', () => {
      const key = LAB_NOTE_KEY + baseLab.id;
      labNoteDrafts.set(key, input.value);
      try {
        const storage = browserStorage();
        if (storage) {
          storage.setItem(key, input.value);
          labNoteDrafts.delete(key);
        }
        status.textContent = storage ? savedMessage : draftMessage;
      } catch (error) {
        status.textContent = draftMessage;
      }
    });
    byId('lab-note-close').addEventListener('click', () => closeLabNote(true));
  }

  function bindEvents() {
    bindPanelDivider({ pageId: 'lab-page', dividerId: 'lab-divider', panelId: 'lab-side-panel', storageKey: LAB_PANEL_WIDTH_KEY, defaultWidth: 420 });
    bindPanelDivider({ pageId: 'diagram-page', dividerId: 'diagram-divider', panelId: 'diagram-side-panel', storageKey: DIAGRAM_PANEL_WIDTH_KEY, defaultWidth: 380 });
    bindLabNote();
    document.addEventListener('click', handleActionClick);
    bindCaptureEvents();
    elements.labSelect.addEventListener('change', () => startLab(elements.labSelect.value));
    elements.resetButton.addEventListener('click', resetLab);
    byId('workbook-topic').addEventListener('change', renderWorkbook);
    byId('workbook-ccna').addEventListener('change', renderWorkbook);
    byId('workbook-kind').addEventListener('change', () => { renderWorkbook(); writePageHash(); });
    byId('theme-select').addEventListener('change', event => applyTheme(event.target.value, true));
    elements.viewAllButton.addEventListener('click', () => stage?.resetView());
    elements.closePcWindow.addEventListener('click', closePcWindow);
    elements.viewButtons.forEach(button => button.addEventListener('click', () => switchPcView(button.dataset.pcView)));
    elements.ipModeInputs.forEach(input => input.addEventListener('change', applyIpModeToForm));
    elements.ipForm.addEventListener('submit', handleIpSubmit);
    elements.browserForm.addEventListener('submit', handleBrowse);
    elements.terminalForm.addEventListener('submit', event => {
      event.preventDefault();
      if (uiState.terminalBusy || !uiState.pcWindow.deviceId) return;
      const commandText = elements.terminalInput.value;
      elements.terminalInput.value = '';
      runTerminalCommand(uiState.pcWindow.deviceId, commandText);
    });
    elements.terminalInput.addEventListener('keydown', handleTerminalKeys);
    elements.terminal.addEventListener('click', () => elements.terminalInput.focus());
    document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => selectTab(button.dataset.tab)));
    elements.lessonTab.addEventListener('change', handleFreeFieldChange);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!elements.pcWindow.hidden) closePcWindow();
      else if (pageMode === 'lab' && !byId('lab-note').hidden) closeLabNote(true);
      else if (world && uiState.selectedEnd && pageMode === 'lab') { uiState.selectedEnd = null; commit(); }
    });
  }

  function selectTab(tab, record = true) {
    uiState.activeTab = tab;
    document.querySelectorAll('[data-tab]').forEach(tabButton => tabButton.setAttribute('aria-selected', String(tabButton.dataset.tab === tab)));
    elements.lessonTab.hidden = tab !== 'lesson';
    elements.devicesTab.hidden = tab !== 'devices';
    elements.diagramTab.hidden = tab !== 'diagram';
    const pendingScroll = elements.diagramTab.querySelector('.lab-diagram-scroll[data-center]');
    if (tab === 'diagram' && pendingScroll) centerDiagramScroll(pendingScroll);
    if (tab === 'diagram' && record) {
      recordDiagramView(true);
      elements.diagramTab.scrollIntoView?.({ block: 'nearest' });
    }
  }

  function applyTheme(theme, save = false) {
    const chosen = theme === 'dark' ? 'dark' : 'light';
    byId('theme-select').value = chosen;
    document.documentElement.dataset.theme = pageMode === 'lab' ? 'light' : chosen;
    if (save) { try { browserStorage()?.setItem(THEME_KEY, chosen); } catch (error) { /* private storage */ } }
  }

  function writePageHash() {
    const hash = pageMode === 'home' ? '' : pageMode === 'lab' && baseLab
      ? `#lab/${baseLab.id}${uiState.labMode === 'review' ? '/review' : ''}`
      : pageMode === 'workbook' && byId('workbook-kind').value ? `#workbook/${byId('workbook-kind').value}` : `#${pageMode}`;
    try { history.replaceState(null, '', location.pathname + location.search + hash); } catch (error) { /* embedded preview */ }
  }

  function launchLab(labId, mode = 'guided', options = {}) {
    setMode('lab', false);
    selectTab('lesson');
    startLab(labId, mode, options);
    elements.labSelect.focus();
  }

  function resumeLab() {
    if (!world && !storedSession) {
      launchLab(homeSelection().lab.id);
      return;
    }
    setMode('lab', false);
    if (!world) restoreSession(storedSession);
    writePageHash();
    window.scrollTo(0, 0);
  }

  function openCourse(kind = '', writeHash = true) {
    byId('workbook-topic').value = '';
    byId('workbook-ccna').checked = false;
    byId('workbook-kind').value = kind;
    byId('workbook-list').replaceChildren();
    setMode('workbook', writeHash);
  }

  function setMode(mode, writeHash = true) {
    pageMode = mode;
    if (mode !== 'lab') closeLabNote();
    handleHover(null);
    const isDiagram = mode === 'diagram';
    byId('diagram-page').hidden = !isDiagram;
    const isWorkbook = mode === 'workbook';
    byId('lab-page').hidden = mode !== 'lab';
    byId('workbook-page').hidden = !isWorkbook;
    byId('home-page').hidden = mode !== 'home';
    byId('theme-control').hidden = mode === 'lab';
    applyTheme(byId('theme-select').value);
    if (mode === 'home') {
      if (world) storeProgress();
      renderHome();
      byId('home-heading').focus();
    }
    byId('diagram-controls').hidden = !isDiagram;
    byId('lab-controls').hidden = mode !== 'lab';
    if (isWorkbook) {
      renderWorkbook();
      byId('workbook-heading').focus();
    }
    document.querySelectorAll('[data-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
    if (writeHash) writePageHash();
    window.scrollTo(0, 0);
  }

  function initialize() {
    byId('home-link').addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      setMode('home');
    });
    document.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => {
      if (button.dataset.mode === 'lab') resumeLab();
      else if (button.dataset.mode === 'workbook') openCourse();
      else setMode(button.dataset.mode);
    }));
    try { applyTheme(browserStorage()?.getItem(THEME_KEY)); } catch (error) { applyTheme('light'); }
    new ResizeObserver(([entry]) => document.documentElement.style.setProperty('--header-height', `${entry.target.offsetHeight}px`)).observe(document.querySelector('.top'));
    if (typeof createDiagramView === 'function') {
      try {
        createDiagramView({
          onOpenLab: labId => launchLab(labId),
          onOpenFreeLab: start => launchLab('free-sandbox', 'guided', { start }),
        });
      } catch (error) {
        console.error('회사 구성도 초기화 실패', error);
      }
    }
    try {
      runSelfChecks({ classroom: CLASSROOM_TOPOLOGY, staticRouting: STATIC_ROUTING_TOPOLOGY, dhcp: DHCP_TOPOLOGY, dns: DNS_TOPOLOGY });
    } catch (error) {
      console.error('자체 점검 실패', error);
    }
    stage = createStage3D(elements.scene, { onPick: handlePick, onHover: handleHover });
    if (!stage) {
      elements.scene.innerHTML = '<p class="no-3d">3D 화면을 불러오지 못했습니다. 오른쪽 장비 목록에서 실습을 진행하세요.</p>';
    }
    bindEvents();
    freeState.saves = FreeLab.readSaves(browserStorage());
    const openRoute = () => {
      const [, labId, mode] = location.hash.split('/');
      if (location.hash.startsWith('#diagram')) setMode('diagram', false);
      else if (['#workbook', '#workbook/linux', '#workbook/packet'].includes(location.hash)) openCourse(labId, false);
      else if (location.hash.startsWith('#lab/') && labsById.has(labId)) {
        const wantedMode = mode === 'review' ? 'review' : 'guided';
        const savedId = baseLab?.id ?? storedSession?.labId;
        const savedMode = baseLab ? uiState.labMode : storedSession?.mode;
        if (savedId === labId && savedMode === wantedMode) resumeLab();
        else launchLab(labId, wantedMode);
      } else if (location.hash === '#lab') resumeLab();
      else setMode('home', false);
    };
    window.addEventListener('hashchange', openRoute);
    openRoute();
  }

  initialize();
  // 웹 폰트가 늦게 도착하면 3D 화면 글자를 다시 그림
  document.fonts?.ready.then(() => stage?.repaint());
}
