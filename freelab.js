'use strict';
// 자유 실습실 모델임. DOM 을 쓰지 않으므로 Node 에서도 그대로 불러 점검할 수 있음.
// 구성(장비, 랜선, 설정)은 스냅샷 하나로 표현함. 장비나 랜선을 더하거나 빼면 스냅샷을 고친 뒤 world 를 새로 만들고,
// 사건 기록(events)과 시계는 이어 받아서 체크리스트 판정이 끊기지 않게 함. 저장과 되돌리기도 같은 스냅샷을 씀.
// 3D, 2D 구성도, 가상 터미널은 모두 여기서 만든 world 하나를 읽음.

const FreeLab = (() => {
  const { createWorld, recordEvent, findCableAt, refreshNetworkState, createSetupApi, parseIpv4, formatIpv4, normalizeMask, isSameNetwork } = NetEngine;

  const SAVE_STORAGE_KEY = 'netlab3d.freelab.saves.v1';
  const MAX_SAVES = 20;
  const DEVICE_KINDS = ['pc', 'switch', 'router', 'server'];
  const KIND_LABELS = { pc: 'PC', switch: '스위치', router: '라우터', server: '서버' };
  const DEFINITION_KEYS = ['id', 'kind', 'name', 'hostName', 'mac', 'description', 'services', 'screenText', 'diagram', 'os'];
  const STATE_KEYS = ['ip', 'routerConfig', 'switchConfig', 'management', 'stpPriority', 'globalConfig', 'clockOffset', 'arpCache'];
  const DIAGRAM_ROW_Y = { gear: 90, host: 220 };

  const clone = value => JSON.parse(JSON.stringify(value));
  const hexByte = number => (number % 256).toString(16).padStart(2, '0').toUpperCase();
  const isHostKind = kind => kind === 'pc' || kind === 'server';

  /* ---------- 1. 장비 만들기 ---------- */

  const PORT_LISTS = {
    pc: () => [{ name: 'eth0', label: '이더넷 포트 (Ethernet)', role: PC_PORT_ROLE }],
    server: () => [{ name: 'eth0', label: '이더넷 포트 (Ethernet)', role: '서버의 랜카드 포트입니다. 서버는 주소가 바뀌면 안 되므로 보통 고정 IP 를 씁니다.' }],
    switch: () => Array.from({ length: 8 }, (_, index) => ({ name: `Fa0/${index + 1}`, label: `FastEthernet 0/${index + 1}`, role: SWITCH_PORT_ROLE })),
    router: () => ['Gi0/0', 'Gi0/1', 'Gi0/2'].map(portName => ({ name: portName, label: `GigabitEthernet ${portName.slice(2)}`, role: ROUTER_PORT_ROLE })),
  };

  const DESCRIPTIONS = {
    pc: '자유 실습실 PC 입니다. 화면을 클릭하면 IP 설정, 명령 프롬프트, 웹 브라우저를 열 수 있습니다.',
    server: '자유 실습실 서버입니다. 웹 서비스를 켜고 끌 수 있습니다.',
    switch: '8포트 스위치입니다. 같은 네트워크 안의 장비끼리 데이터를 전달합니다. "콘솔 열기"로 명령을 입력할 수 있습니다.',
    router: '3포트 라우터입니다. 포트마다 다른 네트워크의 IP 를 가집니다. "콘솔 열기"로 명령을 입력할 수 있습니다.',
  };

  const ID_PREFIXES = { pc: 'pc', switch: 'sw', router: 'r', server: 'srv' };
  const HOST_NAME_PREFIXES = { pc: 'PC', switch: 'SW', router: 'R', server: 'SRV' };
  const MAC_KIND_BYTES = { pc: '50', server: '51', switch: '52', router: '53' };

  const defaultWebService = hostName => ({ title: `${hostName} 웹 페이지`, body: `${hostName} 의 웹 서버에 접속했습니다. 이 페이지가 보이면 통신도, 웹 서비스도 정상입니다.`, running: true });

  function makeDefinition(kind, number, overrides = {}) {
    const hostName = overrides.hostName ?? `${HOST_NAME_PREFIXES[kind]}${number}`;
    return {
      id: `${ID_PREFIXES[kind]}${number}`,
      kind,
      name: kind === 'pc' ? hostName : `${KIND_LABELS[kind]} ${hostName}`,
      hostName,
      mac: `00-1A-2B-${MAC_KIND_BYTES[kind]}-00-${hexByte(number)}`,
      description: DESCRIPTIONS[kind],
      ports: PORT_LISTS[kind](),
      ...(kind === 'server' ? { services: { web: defaultWebService(hostName) }, screenText: '웹 서버' } : {}),
      ...overrides,
    };
  }

  /* ---------- 2. 배치 (3D 책상, 2D 구성도) ---------- */

  // PC, 서버는 책상 왼쪽과 오른쪽에 번갈아 놓고, 스위치와 라우터는 가운데에 쌓음
  function layoutDefinitions(definitions) {
    const hosts = definitions.filter(definition => isHostKind(definition.kind));
    const gear = definitions.filter(definition => !isHostKind(definition.kind));
    hosts.forEach((definition, index) => {
      const side = index % 2 === 0 ? -1 : 1;
      const slot = Math.floor(index / 2);
      definition.position = [side * (0.95 + slot * 1.0), definition.kind === 'server' ? -0.1 : -0.12];
      definition.towerSide = side;
    });
    gear.forEach((definition, level) => { definition.position = [0, -0.05, level]; });
    const slots = Math.ceil(hosts.length / 2);
    return Math.max(3.5, 2 * (0.95 + Math.max(0, slots - 1) * 1.0) + 1.6);
  }

  function nextDiagramPosition(definitions, kind) {
    const rowY = isHostKind(kind) ? DIAGRAM_ROW_Y.host : DIAGRAM_ROW_Y.gear;
    const rowX = definitions.filter(definition => definition.diagram?.[1] === rowY).map(definition => definition.diagram[0]);
    return [rowX.length ? Math.max(...rowX) + 110 : 70, rowY];
  }

  function diagramOf(definitions) {
    const nodes = {};
    for (const definition of definitions) nodes[definition.id] = definition.diagram;
    const maxX = Math.max(0, ...definitions.map(definition => definition.diagram[0]));
    return { width: Math.max(640, maxX + 70), height: 290, nodes };
  }

  // 뽑힌 랜선 끝이 놓일 책상 위 자리. 원래 꽂혀 있던 장비 앞쪽에 둠
  function cableHomes(cable, definitions, index) {
    const offset = ((index % 6) - 2.5) * 0.08;
    return cable.ends.map((end, endIndex) => {
      const definition = definitions.find(item => item.id === end?.deviceId);
      const x = definition ? definition.position[0] * 0.75 : 0;
      return [x + offset, 0.44 + endIndex * 0.04];
    });
  }

  /* ---------- 3. 스냅샷과 world ---------- */

  function snapshotWorld(world) {
    const devices = Object.values(world.devices).map(device => {
      const definition = {};
      for (const key of DEFINITION_KEYS) if (device[key] !== undefined) definition[key] = device[key];
      definition.ports = device.ports.map(port => ({ name: port.name, label: port.label, role: port.role }));
      const state = {};
      for (const key of STATE_KEYS) if (device[key] !== undefined) state[key] = device[key];
      return { definition, state };
    });
    const cables = Object.values(world.cables).map(cable => ({ id: cable.id, name: cable.name, color: cable.color, colorName: cable.colorName, ends: cable.ends }));
    return clone({ version: 1, devices, cables });
  }

  // 스냅샷으로 world 를 새로 만듦. previousWorld 가 있으면 사건 기록, 시계, 마지막 통신을 이어 받음
  function buildWorld(snapshot, previousWorld = null) {
    const data = clone(snapshot);
    const definitions = data.devices.map(item => item.definition);
    for (const definition of definitions) definition.diagram ??= nextDiagramPosition(definitions.filter(other => other.diagram), definition.kind);
    const deskWidth = layoutDefinitions(definitions);
    const topology = {
      id: 'free-lab',
      deskWidth,
      boardLines: ['자유 실습실', `장비 ${definitions.length}대, 랜선 ${data.cables.length}개`],
      devices: definitions,
      cables: data.cables.map((cable, index) => ({ id: cable.id, name: cable.name, color: cable.color, colorName: cable.colorName, homes: cableHomes(cable, definitions, index) })),
      diagram: diagramOf(definitions),
    };
    const world = createWorld(topology);
    for (const { definition, state } of data.devices) {
      const device = world.devices[definition.id];
      for (const key of STATE_KEYS) if (state?.[key] !== undefined) device[key] = state[key];
    }
    for (const cable of data.cables) world.cables[cable.id].ends = cable.ends.map(end => (end ? { deviceId: end.deviceId, portName: end.portName } : null));
    if (previousWorld) {
      for (const key of ['events', 'eventSequence', 'time', 'lastTrace', 'syslog', 'echoCounter', 'counters', 'capture', 'hiddenFault', 'captureEvidence', 'captureAnswer', 'linux']) world[key] = previousWorld[key];
    }
    refreshNetworkState(world);
    return world;
  }

  // 스냅샷을 고치는 조작을 한 번에 처리함: 지금 world 를 스냅샷으로 떠서 고친 뒤 새 world 를 만듦
  function rebuildWith(world, change) {
    const snapshot = snapshotWorld(world);
    const outcome = change(snapshot);
    if (outcome && outcome.ok === false) return outcome;
    return { ok: true, world: buildWorld(snapshot, world), ...(outcome ?? {}) };
  }

  /* ---------- 4. 편집 ---------- */

  function addDevice(world, kind) {
    if (!DEVICE_KINDS.includes(kind)) return { ok: false, message: '추가할 수 없는 장비 종류입니다.' };
    return rebuildWith(world, snapshot => {
      const usedIds = new Set(snapshot.devices.map(item => item.definition.id));
      let number = 1;
      while (usedIds.has(`${ID_PREFIXES[kind]}${number}`)) number += 1;
      const definition = makeDefinition(kind, number);
      definition.diagram = nextDiagramPosition(snapshot.devices.map(item => item.definition), kind);
      snapshot.devices.push({ definition, state: {} });
      recordEvent(world, 'free-add', { deviceId: definition.id, kind });
      return { deviceId: definition.id, message: `${definition.name} 을(를) 추가했습니다.` };
    });
  }

  function removeDevice(world, deviceId) {
    if (!world.devices[deviceId]) return { ok: false, message: '없는 장비입니다.' };
    const name = world.devices[deviceId].name;
    return rebuildWith(world, snapshot => {
      snapshot.devices = snapshot.devices.filter(item => item.definition.id !== deviceId);
      // 지운 장비에 꽂혀 있던 랜선도 함께 치움
      snapshot.cables = snapshot.cables.filter(cable => !cable.ends.some(end => end?.deviceId === deviceId));
      recordEvent(world, 'free-remove', { deviceId });
      return { message: `${name} 을(를) 지웠습니다. 꽂혀 있던 랜선도 함께 치웠습니다.` };
    });
  }

  function freePortsOf(world, deviceId) {
    const device = world.devices[deviceId];
    return device ? device.ports.filter(port => !port.wireless && !findCableAt(world, deviceId, port.name)).map(port => port.name) : [];
  }

  function connectPorts(world, deviceIdA, portNameA, deviceIdB, portNameB) {
    if (!world.devices[deviceIdA] || !world.devices[deviceIdB]) return { ok: false, message: '연결할 장비 두 개를 고르세요.' };
    if (deviceIdA === deviceIdB) return { ok: false, message: '같은 장비의 포트끼리는 연결할 수 없습니다. 서로 다른 장비를 고르세요.' };
    for (const [deviceId, portName] of [[deviceIdA, portNameA], [deviceIdB, portNameB]]) {
      if (!freePortsOf(world, deviceId).includes(portName)) return { ok: false, message: `${world.devices[deviceId].name} ${portName || '(포트 없음)'} 은(는) 비어 있는 포트가 아닙니다.` };
    }
    return rebuildWith(world, snapshot => {
      const usedIds = new Set(snapshot.cables.map(cable => cable.id));
      let number = 1;
      while (usedIds.has(`cable${number}`)) number += 1;
      const color = CABLE_COLORS[(number - 1) % CABLE_COLORS.length];
      snapshot.cables.push({ id: `cable${number}`, name: `랜선 ${number}`, ...color, ends: [{ deviceId: deviceIdA, portName: portNameA }, { deviceId: deviceIdB, portName: portNameB }] });
      recordEvent(world, 'free-connect', { cableId: `cable${number}`, ends: [deviceIdA, portNameA, deviceIdB, portNameB] });
      return { cableId: `cable${number}`, message: `${world.devices[deviceIdA].hostName} ${portNameA} ↔ ${world.devices[deviceIdB].hostName} ${portNameB} 를 랜선 ${number} 로 연결했습니다.` };
    });
  }

  function removeCable(world, cableId) {
    if (!world.cables[cableId]) return { ok: false, message: '없는 랜선입니다.' };
    return rebuildWith(world, snapshot => {
      snapshot.cables = snapshot.cables.filter(cable => cable.id !== cableId);
      recordEvent(world, 'free-disconnect', { cableId });
      return { message: `${world.cables[cableId].name} 을(를) 치웠습니다.` };
    });
  }

  /* ---------- 5. 설정 (world 를 그대로 고침) ---------- */

  function webServiceOf(world, deviceId) {
    const web = world.devices[deviceId]?.services?.web;
    if (!web) return 'none';
    return web.running === false ? 'off' : 'on';
  }

  function setWebService(world, deviceId, running) {
    const device = world.devices[deviceId];
    if (!device || device.kind !== 'server') return { ok: false, message: '웹 서비스는 서버에서만 켜고 끌 수 있습니다.' };
    device.services = { ...(device.services ?? {}) };
    device.services.web = { ...(device.services.web ?? defaultWebService(device.hostName)), running };
    recordEvent(world, 'free-service', { deviceId, service: 'web', running });
    return { ok: true, message: `${device.name} 의 웹 서비스를 ${running ? '켰습니다' : '껐습니다'}.` };
  }

  // 라우터 인터페이스 주소와 켜기, 끄기. 주소를 비우면 주소만 지움
  function setRouterInterface(world, routerId, portName, addressText, maskText, enabled) {
    const device = world.devices[routerId];
    const config = device?.routerConfig?.interfaces[portName];
    if (!config) return { ok: false, message: '라우터와 인터페이스를 고르세요.' };
    const address = String(addressText ?? '').trim();
    let mask = '';
    if (address) {
      if (parseIpv4(address) === null) return { ok: false, message: `${address} 은(는) IPv4 주소 형식이 아닙니다. 예: 192.168.0.1` };
      mask = normalizeMask(maskText)?.mask ?? '';
      if (!mask) return { ok: false, message: '서브넷 마스크 형식이 아닙니다. 예: 255.255.255.0 또는 /24' };
      const clash = Object.entries(device.routerConfig.interfaces)
        .find(([otherName, other]) => otherName !== portName && other.address && isSameNetwork(parseIpv4(other.address), parseIpv4(address), parseIpv4(mask)));
      if (clash) return { ok: false, message: `${clash[0]} (${clash[1].address}) 와 같은 네트워크입니다. 라우터 인터페이스는 서로 다른 네트워크여야 합니다.` };
    }
    Object.assign(config, { address, mask, shutdown: !enabled });
    recordEvent(world, 'free-router-interface', { deviceId: routerId, portName, address, mask, enabled });
    return { ok: true, message: `${device.hostName} ${portName}: ${address ? `${address} ${mask}` : '주소 없음'}, ${enabled ? '켜짐 (no shutdown)' : '꺼짐 (shutdown)'}` };
  }

  function addStaticRoute(world, routerId, networkText, maskText, nextHopText) {
    const device = world.devices[routerId];
    if (device?.kind !== 'router') return { ok: false, message: '라우터를 고르세요.' };
    const network = String(networkText ?? '').trim();
    const nextHop = String(nextHopText ?? '').trim();
    const mask = normalizeMask(maskText)?.mask ?? '';
    if (parseIpv4(network) === null || !mask || parseIpv4(nextHop) === null) return { ok: false, message: '목적지 네트워크, 마스크, 다음 홉을 모두 IPv4 형식으로 적으세요. 예: 0.0.0.0 0.0.0.0 203.0.113.1' };
    if (device.routerConfig.staticRoutes.some(route => route.network === network && route.mask === mask)) return { ok: false, message: '같은 목적지 경로가 이미 있습니다. 먼저 지우고 다시 넣으세요.' };
    device.routerConfig.staticRoutes.push({ network, mask, nextHop });
    recordEvent(world, 'free-route', { deviceId: routerId, network, mask, nextHop, added: true });
    return { ok: true, message: `${device.hostName} 에 경로 ${network} ${mask} → ${nextHop} 를 넣었습니다.` };
  }

  function removeStaticRoute(world, routerId, routeIndex) {
    const routes = world.devices[routerId]?.routerConfig?.staticRoutes;
    const route = routes?.[routeIndex];
    if (!route) return { ok: false, message: '없는 경로입니다.' };
    routes.splice(routeIndex, 1);
    recordEvent(world, 'free-route', { deviceId: routerId, ...route, added: false });
    return { ok: true, message: `${world.devices[routerId].hostName} 에서 경로 ${route.network} ${route.mask} 를 지웠습니다.` };
  }

  /* ---------- 5-1. NAT 설정 (콘솔의 ip nat 명령과 같은 칸을 고침) ---------- */

  const NAT_ROLES = ['', 'inside', 'outside'];
  const PAT_ACL = '1';

  function natConfigOf(device) {
    device.routerConfig.accessLists ??= {};
    device.routerConfig.nat ??= { overload: null, statics: [], translations: [] };
    return device.routerConfig.nat;
  }

  function setNatRole(world, routerId, portName, role) {
    const config = world.devices[routerId]?.routerConfig?.interfaces[portName];
    if (!config || !NAT_ROLES.includes(role)) return { ok: false, message: '라우터, 인터페이스, NAT 역할을 고르세요.' };
    config.natRole = role;
    recordEvent(world, 'free-nat', { deviceId: routerId, setting: 'role', portName, role });
    return { ok: true, message: `${world.devices[routerId].hostName} ${portName}: ${role ? `ip nat ${role}` : 'NAT 역할 없음'}` };
  }

  // PAT: access-list 1 에 안쪽 네트워크 한 줄을 넣고, 바깥 포트 주소 하나로 바꿔 내보냄. networkText 를 비우면 PAT 를 끔
  function setPat(world, routerId, networkText, maskText, outsidePortName) {
    const device = world.devices[routerId];
    if (device?.kind !== 'router') return { ok: false, message: '라우터를 고르세요.' };
    const nat = natConfigOf(device);
    const network = String(networkText ?? '').trim();
    if (!network) {
      nat.overload = null;
      delete device.routerConfig.accessLists[PAT_ACL];
      recordEvent(world, 'free-nat', { deviceId: routerId, setting: 'pat', enabled: false });
      return { ok: true, message: `${device.hostName} 의 PAT 를 껐습니다.` };
    }
    const mask = normalizeMask(maskText)?.mask ?? '';
    if (parseIpv4(network) === null || !mask) return { ok: false, message: '안쪽 네트워크와 마스크를 IPv4 형식으로 적으세요. 예: 192.168.0.0 /24' };
    if (!device.routerConfig.interfaces[outsidePortName]) return { ok: false, message: '바깥 포트를 고르세요.' };
    const wildcardValue = (~parseIpv4(mask)) >>> 0;
    const networkValue = (parseIpv4(network) & parseIpv4(mask)) >>> 0;
    device.routerConfig.accessLists[PAT_ACL] = [{ action: 'permit', network: formatIpv4(networkValue), wildcard: formatIpv4(wildcardValue) }];
    nat.overload = { list: PAT_ACL, interface: outsidePortName };
    recordEvent(world, 'free-nat', { deviceId: routerId, setting: 'pat', enabled: true, network: formatIpv4(networkValue), outsidePortName });
    return { ok: true, message: `${device.hostName}: access-list ${PAT_ACL} permit ${formatIpv4(networkValue)} ${formatIpv4(wildcardValue)}, ip nat inside source list ${PAT_ACL} interface ${outsidePortName} overload` };
  }

  function addStaticNat(world, routerId, localText, globalText) {
    const device = world.devices[routerId];
    if (device?.kind !== 'router') return { ok: false, message: '라우터를 고르세요.' };
    const local = String(localText ?? '').trim();
    const global = String(globalText ?? '').trim();
    if (parseIpv4(local) === null || parseIpv4(global) === null) return { ok: false, message: '안쪽 주소와 바깥 주소를 IPv4 형식으로 적으세요. 예: 192.168.0.50 203.0.113.20' };
    const nat = natConfigOf(device);
    if (nat.statics.some(entry => entry.local === local || entry.global === global)) return { ok: false, message: '그 주소는 이미 다른 정적 NAT 에 쓰고 있습니다.' };
    nat.statics.push({ local, global });
    recordEvent(world, 'free-nat', { deviceId: routerId, setting: 'static', added: true, local, global });
    return { ok: true, message: `${device.hostName}: ip nat inside source static ${local} ${global}` };
  }

  function removeStaticNat(world, routerId, index) {
    const nat = world.devices[routerId]?.routerConfig?.nat;
    const entry = nat?.statics[index];
    if (!entry) return { ok: false, message: '없는 정적 NAT 입니다.' };
    nat.statics.splice(index, 1);
    recordEvent(world, 'free-nat', { deviceId: routerId, setting: 'static', added: false, ...entry });
    return { ok: true, message: `${world.devices[routerId].hostName} 에서 정적 NAT ${entry.local} ↔ ${entry.global} 를 지웠습니다.` };
  }

  function clearNatTranslations(world, routerId) {
    const nat = world.devices[routerId]?.routerConfig?.nat;
    if (!nat) return { ok: false, message: 'NAT 설정이 없는 장비입니다.' };
    nat.translations = [];
    recordEvent(world, 'free-nat', { deviceId: routerId, setting: 'clear' });
    return { ok: true, message: `${world.devices[routerId].hostName} 의 NAT 변환 표를 비웠습니다. (clear ip nat translation *)` };
  }

  /* ---------- 6. 시작 구성 ---------- */

  function emptyWorld() {
    return buildWorld({ version: 1, devices: [], cables: [] });
  }

  // 회사 구성도의 "소규모 사무실"을 3D 로 옮긴 것. 무선 AP 와 노트북은 자유 실습실에서 아직 못 만들어 뺐음
  // withNat 가 false 면 공유기 NAT 를 뺀 상태로 만듦 (NAT 시연 예제의 시작점)
  function officeWorld({ withNat = true } = {}) {
    const definitions = [
      makeDefinition('pc', 1, { name: '직원 PC 1', diagram: [60, 220] }),
      makeDefinition('pc', 2, { name: '직원 PC 2', diagram: [160, 220] }),
      makeDefinition('server', 1, { id: 'printer', hostName: 'PRINTER', name: '프린터', description: '사무실 프린터입니다. 웹 서비스는 없습니다.', services: {}, screenText: '프린터', diagram: [260, 220] }),
      makeDefinition('switch', 1, { name: '스위치 SW1', diagram: [160, 90] }),
      makeDefinition('router', 1, { name: '인터넷 공유기 R1', description: '사무실과 인터넷 사이의 관문입니다. Gi0/0 은 사무실, Gi0/1 은 통신사 쪽입니다.', diagram: [330, 90] }),
      makeDefinition('router', 2, { id: 'isp', hostName: 'ISP', name: '통신사 라우터 ISP', description: '인터넷(통신사망)을 라우터 한 대로 줄여 놓은 것입니다. Gi0/1 쪽에 외부 웹 서버가 있습니다.', diagram: [500, 90] }),
      makeDefinition('server', 2, { id: 'web', hostName: 'WEB', name: '외부 웹 서버', screenText: '웹 서버', services: { web: { title: 'www.example.com', body: '외부 웹 서버에 접속했습니다. 이 페이지가 보이면 PC 에서 인터넷 서버까지 통신도, 웹 서비스도 정상입니다.', running: true } }, diagram: [500, 220] }),
    ];
    const cable = (number, a, aPort, b, bPort) => ({ id: `cable${number}`, name: `랜선 ${number}`, ...CABLE_COLORS[(number - 1) % CABLE_COLORS.length], ends: [{ deviceId: a, portName: aPort }, { deviceId: b, portName: bPort }] });
    const cables = [
      cable(1, 'pc1', 'eth0', 'sw1', 'Fa0/1'), cable(2, 'pc2', 'eth0', 'sw1', 'Fa0/2'), cable(3, 'printer', 'eth0', 'sw1', 'Fa0/3'),
      cable(4, 'sw1', 'Fa0/8', 'r1', 'Gi0/0'), cable(5, 'r1', 'Gi0/1', 'isp', 'Gi0/0'), cable(6, 'isp', 'Gi0/1', 'web', 'eth0'),
    ];
    const world = buildWorld({ version: 1, devices: definitions.map(definition => ({ definition, state: {} })), cables });
    const api = createSetupApi(world);
    api.setIp('pc1', '192.168.0.11', '255.255.255.0', { gateway: '192.168.0.1' });
    api.setIp('pc2', '192.168.0.12', '255.255.255.0', { gateway: '192.168.0.1' });
    api.setIp('printer', '192.168.0.50', '255.255.255.0', { gateway: '192.168.0.1' });
    api.setIp('web', '198.51.100.20', '255.255.255.0', { gateway: '198.51.100.1' });
    api.configureInterface('r1', 'Gi0/0', '192.168.0.1', '255.255.255.0');
    api.configureInterface('r1', 'Gi0/1', '203.0.113.10', '255.255.255.0');
    api.addStaticRoute('r1', '0.0.0.0', '0.0.0.0', '203.0.113.1');
    api.configureInterface('isp', 'Gi0/0', '203.0.113.1', '255.255.255.0');
    api.configureInterface('isp', 'Gi0/1', '198.51.100.1', '255.255.255.0');
    // 통신사 라우터는 사무실 사설 주소(192.168.0.0/24)로 가는 경로를 모름. 공유기 PAT 가 바깥 주소 203.0.113.10 으로 바꿔 내보냄
    if (withNat) {
      setNatRole(world, 'r1', 'Gi0/0', 'inside');
      setNatRole(world, 'r1', 'Gi0/1', 'outside');
      setPat(world, 'r1', '192.168.0.0', '255.255.255.0', 'Gi0/1');
      world.events = [];
    }
    refreshNetworkState(world);
    return world;
  }

  // 다른 파일(capture.js)이 시작 구성을 더할 수 있음. "이름:변형" 으로 부르면 변형을 넘김 (복습 장애를 고정할 때 씀)
  const extraStarts = {};
  const registerStart = (name, factory) => { extraStarts[name] = factory; };

  function createStartWorld(start) {
    const [baseName, variant] = String(start ?? '').split(':');
    if (extraStarts[baseName]) return extraStarts[baseName](variant);
    if (start === 'office') return officeWorld();
    if (start === 'office-no-nat') return officeWorld({ withNat: false });
    return emptyWorld();
  }

  /* ---------- 7. 저장 (localStorage 같은 storage 를 받음) ---------- */

  // 저장소에서 읽은 값은 사용자가 고칠 수도 있으므로 모양을 확인한 뒤에만 씀
  function isValidSnapshot(snapshot) {
    if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.devices) || !Array.isArray(snapshot.cables)) return false;
    const ports = new Map();
    for (const item of snapshot.devices) {
      const definition = item?.definition;
      if (!definition || typeof definition.id !== 'string' || !DEVICE_KINDS.includes(definition.kind) || !Array.isArray(definition.ports)) return false;
      if (ports.has(definition.id)) return false;
      ports.set(definition.id, new Set(definition.ports.map(port => port?.name)));
    }
    return snapshot.cables.every(cable => typeof cable?.id === 'string' && Array.isArray(cable.ends) && cable.ends.length === 2
      && cable.ends.every(end => end === null || ports.get(end?.deviceId)?.has(end.portName)));
  }

  function readSaves(storage) {
    try {
      const parsed = JSON.parse(storage?.getItem(SAVE_STORAGE_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter(save => typeof save?.id === 'string' && isValidSnapshot(save.snapshot)) : [];
    } catch (error) {
      return [];
    }
  }

  function writeSaves(storage, saves) {
    try {
      storage?.setItem(SAVE_STORAGE_KEY, JSON.stringify(saves.slice(0, MAX_SAVES)));
      return true;
    } catch (error) {
      // 저장소가 꽉 찼거나 쓸 수 없는 환경이면 화면 안에서만 기억함
      return false;
    }
  }

  // 새 저장을 맨 앞에 넣은 목록과 그 저장을 돌려줌. 저장 시각은 실제 시계를 씀
  function saveWorld(world, saves, name, now = new Date()) {
    const save = { id: `save-${now.getTime()}-${saves.length}`, name: String(name ?? '').trim() || `저장 ${saves.length + 1}`, savedAt: now.toISOString(), snapshot: snapshotWorld(world) };
    recordEvent(world, 'free-save', { saveId: save.id });
    return { save, saves: [save, ...saves].slice(0, MAX_SAVES) };
  }

  function restoreSave(world, save) {
    if (!isValidSnapshot(save?.snapshot)) return { ok: false, message: '저장 내용이 손상되어 열 수 없습니다.' };
    const restored = buildWorld(save.snapshot, world);
    recordEvent(restored, 'free-restore', { saveId: save.id });
    return { ok: true, world: restored, message: `"${save.name}" 저장 시점으로 되돌렸습니다. 연결과 설정, 서비스 상태가 그때로 돌아갔습니다.` };
  }

  return {
    SAVE_STORAGE_KEY, DEVICE_KINDS, KIND_LABELS,
    snapshotWorld, buildWorld, createStartWorld, registerStart, officeWorld, emptyWorld,
    addDevice, removeDevice, freePortsOf, connectPorts, removeCable,
    webServiceOf, setWebService, setRouterInterface, addStaticRoute, removeStaticRoute,
    setNatRole, setPat, addStaticNat, removeStaticNat, clearNatTranslations,
    isValidSnapshot, readSaves, writeSaves, saveWorld, restoreSave,
  };
})();

/* ---------- 자유 실습실 실습 목록 (실습 선택 목록의 "자유 실습실" 묶음) ---------- */

const FREE_LAB_TERMS = [
  { term: 'ARP', english: 'Address Resolution Protocol', meaning: '같은 네트워크 안에서 IP 주소로 MAC 주소를 묻는 방송입니다. 예: "192.168.0.1 쓰는 장비, MAC 알려 주세요"' },
  { term: 'ICMP Echo', english: 'ping', meaning: 'ping 이 보내는 확인 패킷입니다. 상대가 Echo 응답을 돌려주면 IP 통신이 되는 것입니다.' },
  { term: 'TCP 연결', english: '3-way handshake', meaning: '웹 접속 전에 SYN, SYN-ACK, ACK 세 번을 주고받아 연결을 엽니다. 서버에 서비스가 없으면 RST 로 거절합니다.' },
  { term: '포트 80', english: 'HTTP', meaning: '웹 서비스가 기다리는 번호입니다. 서버가 켜져 있어도 웹 서비스가 꺼져 있으면 이 번호로 오는 연결을 받지 않습니다.' },
];

const freeWebTestSinceStep = (context, success, code = null) => context.eventsSinceStep('free-test')
  .some(event => event.testKind === 'web' && event.success === success && (code === null || event.code === code) && (event.responderId === 'web' || event.target === '198.51.100.20'));
const freePingOkSinceStep = context => context.eventsSinceStep('free-test')
  .some(event => event.testKind === 'ping' && event.success && event.responderId === 'web');

const FREE_SANDBOX_LAB = {
  id: 'free-sandbox',
  number: null,
  free: true,
  start: 'empty',
  group: '자유 실습실',
  title: '자유 실습실 (직접 꾸미기)',
  goal: '장비를 놓고 포트를 골라 연결하고, 주소를 바꿔 가며 ping 과 웹 접속이 어떻게 달라지는지 직접 실험합니다.',
  situation: '',
  terms: FREE_LAB_TERMS,
  steps: [],
  summary: '',
};

const FREE_DEMO_LAB = {
  id: 'free-demo-web',
  number: null,
  free: true,
  start: 'office',
  group: '자유 실습실',
  title: '시연: ping 은 되는데 웹페이지가 안 열려요',
  goal: '같은 구성에서 서버의 웹 서비스만 꺼 보고, ping 과 웹 접속이 다른 결과를 내는 이유를 한 단계씩 확인합니다. 저장한 시점으로 되돌리면 서비스와 연결이 함께 복구되는지도 봅니다.',
  situation: '영업팀: "인터넷은 되는 것 같은데 www.example.com 이 안 열려요. ping 은 잘 가요."',
  terms: FREE_LAB_TERMS,
  steps: [
    {
      id: 'save-first',
      instruction: '먼저 지금 정상 상태를 저장하세요. 실습 안내 탭의 <strong>저장과 되돌리기</strong>에서 "지금 상태 저장"을 누릅니다.',
      check: context => context.eventsSinceStep('free-save').length > 0,
      hints: ['실습 안내 탭 아래쪽 "저장과 되돌리기" 칸을 보세요.', '이름은 비워 둬도 됩니다. 저장 목록에 시각과 함께 한 줄이 생깁니다.'],
      answer: '"지금 상태 저장" 버튼을 누릅니다.',
      explanation: '실험하기 전에 정상 상태를 저장해 두면, 무엇을 바꿨든 그 시점으로 한 번에 돌아올 수 있습니다.',
    },
    {
      id: 'ping-ok',
      instruction: '<strong>통신 테스트</strong>에서 출발지 직원 PC 1, 목적지 외부 웹 서버를 고르고 "ping 테스트"를 누르세요.',
      check: freePingOkSinceStep,
      hints: ['실습 안내 탭 맨 위 "통신 테스트" 칸입니다.', '목적지 목록에서 "외부 웹 서버 (198.51.100.20)"를 고릅니다.'],
      answer: '출발지 직원 PC 1, 목적지 외부 웹 서버, ping 테스트.',
      explanation: 'ICMP Echo 요청이 공유기 R1, 통신사 라우터 ISP 를 지나 웹 서버까지 갔다가 응답이 돌아왔습니다. 경로와 주소 설정이 정상이라는 뜻입니다.',
    },
    {
      id: 'web-ok',
      instruction: '같은 출발지와 목적지로 "웹 접속 테스트"를 누르세요.',
      check: context => freeWebTestSinceStep(context, true),
      hints: ['ping 테스트 버튼 옆에 있습니다.', '성공하면 TCP SYN, SYN-ACK, ACK 다음에 HTTP 요청과 응답이 보입니다.'],
      answer: '웹 접속 테스트를 누릅니다.',
      explanation: '웹 접속은 TCP 로 연결을 먼저 엽니다. SYN, SYN-ACK, ACK 세 번이 오간 뒤 HTTP GET 과 응답이 갔습니다.',
    },
    {
      id: 'service-off',
      instruction: '이제 장애를 만듭니다. <strong>장비</strong> 목록에서 외부 웹 서버의 "웹 서비스 끄기"를 누르세요.',
      check: context => context.webServiceOf('web') === 'off',
      hints: ['실습 안내 탭의 "장비" 칸에서 외부 웹 서버 줄을 찾습니다.', '서버 줄에 웹 서비스 켜기, 끄기 버튼이 있습니다.'],
      answer: '외부 웹 서버 줄의 "웹 서비스 끄기"를 누릅니다.',
      explanation: '서버 전원과 랜선은 그대로이고, 80번 포트에서 기다리던 웹 서비스만 멈췄습니다.',
    },
    {
      id: 'compare',
      instruction: '같은 출발지와 목적지로 ping 테스트와 웹 접속 테스트를 둘 다 다시 해 보세요. 결과가 어떻게 다른가요?',
      check: context => freePingOkSinceStep(context) && freeWebTestSinceStep(context, false, 'service-off'),
      hints: ['두 테스트를 모두 해야 넘어갑니다.', 'ping 은 성공하고 웹 접속은 "웹 서비스가 꺼져 있음"으로 멈춥니다.'],
      answer: 'ping 테스트 한 번, 웹 접속 테스트 한 번.',
      explanation: 'ping 은 서버의 IP 계층이 답하므로 웹 서비스와 상관없이 성공합니다. 웹 접속은 TCP SYN 이 서버까지 갔지만 웹 서비스가 없어서 RST 로 거절당했습니다.',
    },
    {
      id: 'view-stop',
      instruction: '"한 단계씩 보기"를 눌러 구성도 탭에서 단계를 넘겨 보세요. 빨간 <strong>여기서 멈춤</strong> 단계에서 판단 근거를 확인합니다.',
      check: context => context.eventsSinceStep('free-trace-view').some(event => event.code === 'service-off'),
      hints: ['통신 테스트 결과 아래 "한 단계씩 보기" 버튼이 있습니다.', '다음 단계 버튼으로 넘기거나 목록에서 "여기서 멈춤" 줄을 바로 누릅니다.'],
      answer: '한 단계씩 보기 → "여기서 멈춤: 외부 웹 서버의 웹 서비스가 꺼져 있음" 단계를 엽니다.',
      explanation: '멈춘 곳은 라우터가 아니라 서버입니다. 네트워크 경로 문제였다면 라우터나 PC 에서 멈췄을 것입니다.',
    },
    {
      id: 'service-on',
      instruction: '웹 서비스를 다시 켜고 웹 접속 테스트를 해 보세요.',
      check: context => context.webServiceOf('web') === 'on' && freeWebTestSinceStep(context, true),
      hints: ['장비 칸에서 외부 웹 서버의 "웹 서비스 켜기"를 누릅니다.', '켠 다음 웹 접속 테스트를 다시 합니다.'],
      answer: '웹 서비스 켜기 → 웹 접속 테스트.',
      explanation: '웹 서비스가 다시 80번 포트에서 기다리므로 SYN 에 SYN-ACK 로 답하고 페이지를 보냅니다.',
    },
    {
      id: 'break-more',
      instruction: '이번에는 두 가지를 한꺼번에 망가뜨립니다. 웹 서비스를 끄고, 랜선 하나를 뽑은 뒤(장비 목록 탭의 "뽑기"나 3D 커넥터 클릭) 웹 접속 테스트를 하세요.',
      check: context => context.webServiceOf('web') === 'off' && context.unpluggedCableCount() > 0 && freeWebTestSinceStep(context, false),
      hints: ['웹 서비스 끄기는 실습 안내 탭, 랜선 뽑기는 장비 목록 탭에 있습니다.', '어느 랜선이든 됩니다. 웹 서버 쪽 랜선(랜선 6)을 뽑으면 이번에는 서버가 아니라 다른 곳에서 멈춥니다.'],
      answer: '웹 서비스 끄기 → 장비 목록 탭에서 랜선 6 "뽑기" → 웹 접속 테스트.',
      explanation: '랜선이 빠지면 TCP SYN 이 서버까지 가지도 못합니다. 웹 서버 쪽 랜선이면 통신사 라우터의 Gi0/1 링크가 꺼져서 그쪽 직접 연결 경로가 사라지고, "라우터에 경로 없음"으로 멈춥니다. 웹 서비스가 꺼져 있다는 사실은 이 테스트로는 아직 보이지 않습니다.',
    },
    {
      id: 'restore',
      instruction: '처음에 저장한 시점으로 되돌리세요. 저장 목록에서 첫 저장의 "열기"나 "마지막 저장으로 되돌리기"를 누릅니다.',
      check: context => context.eventsSinceStep('free-restore').length > 0 && context.webServiceOf('web') === 'on' && context.unpluggedCableCount() === 0,
      hints: ['실습 안내 탭의 "저장과 되돌리기" 칸입니다.', '1단계에서 만든 저장을 엽니다. 되돌리면 웹 서비스와 랜선이 둘 다 돌아와야 넘어갑니다.'],
      answer: '저장 목록에서 1단계 저장의 "열기"를 누릅니다.',
      explanation: '저장에는 장비, 랜선, 주소, 경로, 서비스 상태가 모두 들어 있습니다. 그래서 랜선과 웹 서비스가 함께 저장 시점으로 돌아왔습니다.',
    },
    {
      id: 'verify',
      instruction: '마지막으로 웹 접속 테스트를 해서 복구됐는지 확인하세요.',
      check: context => freeWebTestSinceStep(context, true),
      hints: ['통신 테스트 칸에서 웹 접속 테스트를 누릅니다.', '출발지 직원 PC 1, 목적지 외부 웹 서버입니다.'],
      answer: '웹 접속 테스트를 누릅니다.',
      explanation: '되돌린 구성으로 다시 계산해도 TCP 연결과 HTTP 응답까지 모두 성공합니다.',
    },
  ],
  summary: 'ping 성공은 "IP 로 서버까지 갈 수 있다"는 뜻일 뿐, 그 위의 서비스가 살아 있다는 뜻은 아닙니다. 웹 접속이 안 되면 어디서 멈췄는지(라우터인지, 서버인지)부터 나눠 봅니다.',
  report: {
    symptom: 'ping 은 성공하는데 웹페이지가 열리지 않음',
    evidence: 'TCP SYN 이 외부 웹 서버까지 도착했고, 서버가 RST 로 거절함. 멈춘 곳은 라우터가 아니라 서버였음',
    cause: '외부 웹 서버의 웹 서비스(80번 포트)가 꺼져 있었음',
    fix: '웹 서비스를 다시 켜거나 저장 시점으로 되돌린 뒤 웹 접속 테스트로 확인함',
  },
};

const NAT_LAB_TERMS = [
  { term: '사설 주소', english: 'private address', meaning: '10.x, 172.16~31.x, 192.168.x 처럼 회사, 집 안에서만 쓰는 주소입니다. 인터넷 라우터는 이 주소로 가는 경로를 모릅니다.' },
  { term: 'NAT', english: 'Network Address Translation', meaning: '공유기가 패킷의 주소를 바꿔 주는 기능입니다. 안쪽 사설 주소를 바깥 공인 주소로 바꿔 내보내고, 응답이 오면 되돌립니다.' },
  { term: 'PAT', english: 'Port Address Translation, overload', meaning: '공인 주소 하나를 여러 PC 가 같이 쓰는 NAT 입니다. PC 마다 바깥 포트 번호를 다르게 붙여 구별합니다.' },
  { term: 'inside, outside', english: 'ip nat inside / outside', meaning: '공유기 인터페이스가 안쪽(사무실)인지 바깥(인터넷)인지 표시합니다. 안쪽으로 들어와 바깥으로 나가는 패킷만 주소가 바뀝니다.' },
  { term: '표준 ACL', english: 'access-list 1~99', meaning: '보내는 주소로 패킷을 고르는 목록입니다. NAT 에서는 "어떤 주소를 바꿀지" 고르는 데 씁니다. 와일드카드 0.0.0.255 는 마지막 칸은 아무거나라는 뜻입니다.' },
  { term: '변환 표', english: 'NAT translation table', meaning: '누가 어떤 바깥 주소와 포트로 바뀌었는지 적어 둔 표입니다. 응답이 오면 이 표를 보고 원래 PC 로 돌려보냅니다.' },
];

const natPingSinceStep = (context, sourceId, success) => context.eventsSinceStep('free-test')
  .some(event => event.testKind === 'ping' && event.sourceId === sourceId && event.target === '198.51.100.20' && event.success === success);

const FREE_NAT_LAB = {
  id: 'free-demo-nat',
  number: null,
  free: true,
  start: 'office-no-nat',
  group: '자유 실습실',
  title: '시연: 사무실 PC 가 인터넷에 못 나가요 (NAT/PAT)',
  goal: '공유기에 NAT 가 없을 때 응답이 어디서 멈추는지 보고, PAT(overload) 를 설정해서 사무실 PC 여러 대가 공인 주소 하나로 인터넷을 쓰게 만듭니다.',
  situation: '새로 들인 공유기 R1 이 설정이 덜 된 상태입니다. 총무팀: "PC 에서 외부 웹 서버로 ping 을 하면 응답이 하나도 안 와요."',
  terms: NAT_LAB_TERMS,
  steps: [
    {
      id: 'nat-broken',
      instruction: '<strong>통신 테스트</strong>에서 출발지 직원 PC 1, 목적지 외부 웹 서버(198.51.100.20)로 "ping 테스트"를 누르세요.',
      check: context => natPingSinceStep(context, 'pc1', false),
      hints: ['실습 안내 탭 맨 위 "통신 테스트" 칸입니다.', '목적지 목록에서 "외부 웹 서버 (198.51.100.20)"를 고릅니다.'],
      answer: '출발지 직원 PC 1, 목적지 외부 웹 서버, ping 테스트.',
      explanation: '실패했습니다. 어디서 멈췄는지는 다음 단계에서 봅니다.',
    },
    {
      id: 'nat-view-stop',
      instruction: '"한 단계씩 보기"로 구성도 탭을 열고, 요청이 웹 서버까지 갔는지, 빨간 <strong>여기서 멈춤</strong>이 어느 장비인지 확인하세요.',
      check: context => context.eventsSinceStep('free-trace-view').some(event => event.code === 'router-no-route'),
      hints: ['단계 목록에서 "ICMP Echo 요청: ISP → WEB" 줄과 마지막 "여기서 멈춤" 줄을 봅니다.', '멈춘 곳은 통신사 라우터 ISP 이고, 방향은 "응답이 돌아오는 길"입니다.'],
      answer: '"여기서 멈춤 (ISP): 응답이 돌아오는 길: 통신사 라우터 ISP 에 192.168.0.11 로 가는 경로가 없음" 단계를 엽니다.',
      explanation: '요청은 웹 서버까지 갔습니다. 그런데 보내는 주소가 사설 주소 192.168.0.11 이라서, 웹 서버의 응답을 받은 통신사 라우터가 192.168.0.11 로 가는 길을 모릅니다. 인터넷 라우터는 사설 주소 경로를 갖지 않습니다.',
    },
    {
      id: 'nat-roles',
      instruction: 'R1 에서 안쪽과 바깥을 정하세요. R1 콘솔에서 <code>conf t</code>, <code>interface g0/0</code>, <code>ip nat inside</code>, <code>interface g0/1</code>, <code>ip nat outside</code> 를 입력합니다. (실습 안내 탭 라우터 폼의 "NAT 역할"로 해도 됩니다)',
      check: context => context.natRoleOf('r1', 'Gi0/0') === 'inside' && context.natRoleOf('r1', 'Gi0/1') === 'outside',
      hints: ['Gi0/0 은 사무실 스위치 쪽, Gi0/1 은 통신사 쪽입니다.', '반대로 넣으면 주소가 바뀌지 않습니다. 사무실 쪽이 inside 입니다.'],
      answer: 'enable → conf t → interface g0/0 → ip nat inside → interface g0/1 → ip nat outside → end',
      explanation: '공유기는 안쪽(inside)으로 들어와 바깥(outside)으로 나가는 패킷만 주소를 바꿉니다. 방향 표시가 있어야 NAT 가 동작합니다.',
    },
    {
      id: 'nat-overload',
      instruction: '바꿀 주소를 고르고 PAT 를 켜세요. R1 설정 모드에서 <code>access-list 1 permit 192.168.0.0 0.0.0.255</code>, <code>ip nat inside source list 1 interface g0/1 overload</code> 를 입력합니다.',
      check: context => context.natOverload('r1')?.interface === 'Gi0/1' && context.natPermits('r1', '192.168.0.11') && context.natPermits('r1', '192.168.0.12'),
      hints: ['access-list 1 은 "192.168.0.x 로 시작하는 주소"를 고르는 목록입니다. 0.0.0.255 는 마지막 칸은 아무거나라는 뜻입니다.', 'overload 를 빼면 PC 여러 대가 공인 주소 하나를 같이 쓸 수 없습니다.'],
      answer: 'conf t → access-list 1 permit 192.168.0.0 0.0.0.255 → ip nat inside source list 1 interface g0/1 overload → end',
      explanation: '이제 사무실 주소(access-list 1)에서 온 패킷은 Gi0/1 의 공인 주소 203.0.113.10 으로 바뀌어 나갑니다. 여러 PC 가 이 주소 하나를 같이 쓰므로 PAT(overload) 라고 부릅니다.',
    },
    {
      id: 'nat-ping-ok',
      instruction: '다시 직원 PC 1 에서 외부 웹 서버로 ping 테스트를 하세요.',
      check: context => natPingSinceStep(context, 'pc1', true),
      hints: ['통신 테스트 칸에서 같은 출발지, 목적지로 ping 테스트를 누릅니다.', '그래도 안 되면 R1 콘솔에서 show running-config 로 ip nat inside, outside 와 access-list 를 확인하세요.'],
      answer: '출발지 직원 PC 1, 목적지 외부 웹 서버, ping 테스트.',
      explanation: '성공했습니다. 통신사 라우터는 203.0.113.10 으로 가는 길은 알기 때문에 응답을 R1 까지 돌려보냅니다.',
    },
    {
      id: 'nat-view-step',
      instruction: '"한 단계씩 보기"에서 <strong>NAT 주소 바꿈</strong> 단계를 열어 보내는 주소가 어떻게 바뀌었는지 보세요.',
      check: context => context.eventsSinceStep('free-trace-view').some(event => event.frameKind === 'nat'),
      hints: ['단계 목록에서 "NAT 주소 바꿈 (R1)" 줄을 누릅니다.', 'R1 앞뒤 단계의 [보내는 주소 → 받는 주소] 도 비교해 보세요.'],
      answer: '"NAT 주소 바꿈 (R1): 보내는 주소 192.168.0.11:1 → 203.0.113.10:1" 단계를 엽니다.',
      explanation: 'R1 안쪽 구간에서는 보내는 주소가 192.168.0.11, 바깥 구간에서는 203.0.113.10 입니다. 응답이 돌아오면 R1 이 변환 표를 보고 받는 주소를 다시 192.168.0.11 로 되돌립니다.',
    },
    {
      id: 'nat-second-pc',
      instruction: '이번에는 출발지를 직원 PC 2 로 바꿔 같은 웹 서버로 ping 테스트를 하세요.',
      check: context => natPingSinceStep(context, 'pc2', true) && context.natTranslations('r1').some(entry => entry.insideLocal === '192.168.0.12'),
      hints: ['통신 테스트 칸의 출발지 목록에서 직원 PC 2 를 고릅니다.', '공인 주소는 하나뿐인데 두 PC 가 같이 쓸 수 있는지 보는 단계입니다.'],
      answer: '출발지 직원 PC 2, 목적지 외부 웹 서버, ping 테스트.',
      explanation: '두 번째 PC 도 같은 공인 주소 203.0.113.10 으로 나갔습니다. 그런데 PC 1 이 이미 바깥 번호 1 을 쓰고 있어서, PC 2 는 바깥 번호 2 를 받았습니다.',
    },
    {
      id: 'nat-table',
      instruction: 'R1 콘솔에서 <code>show ip nat translations</code> 로 변환 표를 확인하세요.',
      check: context => context.cliSinceStep(['r1'], ['show ip nat translations']),
      hints: ['R1 콘솔을 열고 enable 다음에 입력합니다. 줄여서 sh ip nat tr 도 됩니다.', '실습 안내 탭의 라우터 칸 아래 "변환 표"에서도 같은 내용을 볼 수 있습니다.'],
      answer: 'enable → show ip nat translations',
      explanation: 'Inside local 은 PC 의 진짜 주소, Inside global 은 바뀐 공인 주소입니다. 203.0.113.10:1 은 PC 1, 203.0.113.10:2 는 PC 2 로 구별합니다. 응답이 오면 이 줄을 보고 원래 PC 로 되돌립니다.',
    },
  ],
  summary: '사설 주소는 인터넷에서 길이 없어서, 요청은 나가도 응답이 돌아오지 못합니다. 공유기에서 inside, outside 를 정하고 ACL 로 고른 주소를 PAT(overload) 로 공인 주소 하나에 바꿔 내보내면 응답이 돌아옵니다. 여러 PC 는 바깥 포트 번호로 구별합니다.',
  report: {
    symptom: '사무실 PC 에서 외부 서버로 ping 응답이 오지 않음',
    evidence: '요청은 외부 웹 서버까지 도착했지만, 응답이 통신사 라우터에서 "사설 주소 192.168.0.11 로 가는 경로 없음"으로 멈춤',
    cause: '공유기 R1 에 NAT 설정이 없어서 사설 주소 그대로 인터넷에 나갔음',
    fix: 'ip nat inside, outside, access-list 1, ip nat inside source list 1 interface g0/1 overload 를 넣고 ping 과 변환 표로 확인함',
  },
};

LAB_DEFINITIONS.push(FREE_SANDBOX_LAB, FREE_DEMO_LAB, FREE_NAT_LAB);
