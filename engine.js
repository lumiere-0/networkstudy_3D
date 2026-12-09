'use strict';
// 네트워크 엔진임. 화면과 상관없는 부분을 모두 여기 둠.
// 주소 계산, 장비 상태(world), 프레임과 패킷 전달(VLAN, MAC 학습, 라우팅), ping, tracert, DHCP, DNS, 웹 접속,
// 스위치와 라우터 CLI, 실습 진행 판정까지 담당함. 화면(app.js)은 NetEngine 이 내보낸 함수만 부름.
// DOM 을 쓰지 않으므로 Node 에서도 그대로 돌려서 실습 전체 흐름을 점검할 수 있음.
const NetEngine = (() => {
  const NATIVE_VLAN = 1;
  const MAX_HOPS = 16;
  const HOST_KINDS = new Set(['pc', 'server']);
  const isHost = device => HOST_KINDS.has(device.kind);
  // 무선 AP 는 전원이 들어와 있을 때만 유선과 무선 사이를 잇는 작은 스위치처럼 동작함
  const isBridge = device => (device.kind === 'switch' && !device.patchPairs) || (device.kind === 'ap' && device.powered);
  const hasPower = device => device.kind !== 'ap' || device.powered;
  const MANAGEMENT_PORT = 'Vlan1';
  // 실습 세계의 시계는 2026-12-07 09:00:00 KST 에서 시작하고, 사용자가 무엇인가 할 때마다 몇 초씩 흐름
  const WORLD_START_SECONDS = 9 * 3600;
  const SECONDS_PER_EVENT = 3;

  /* ---------- 1. 주소 계산 ---------- */

  function parseIpv4(text) {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(text ?? '').trim());
    if (!match) return null;
    const octets = match.slice(1).map(Number);
    if (octets.some(octet => octet > 255)) return null;
    return (octets[0] * 16777216 + octets[1] * 65536 + octets[2] * 256 + octets[3]) >>> 0;
  }

  function formatIpv4(value) {
    return [24, 16, 8, 0].map(shift => (value >>> shift) & 255).join('.');
  }

  function prefixLengthToMask(prefixLength) {
    return prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;
  }

  // 1 비트가 앞에서부터 연속되지 않은 마스크(예: 255.0.255.0)는 null 을 돌려줌
  function maskToPrefixLength(maskValue) {
    let prefixLength = 0;
    while (prefixLength < 32 && ((maskValue >>> (31 - prefixLength)) & 1)) prefixLength += 1;
    return prefixLengthToMask(prefixLength) === maskValue ? prefixLength : null;
  }

  // "255.255.255.0", "/24", "24" 를 모두 받아 점 표기 마스크로 정규화함
  function normalizeMask(text) {
    const trimmed = String(text ?? '').trim();
    const prefixMatch = /^\/?(\d{1,2})$/.exec(trimmed);
    if (prefixMatch) {
      const prefixLength = Number(prefixMatch[1]);
      return prefixLength <= 32 ? { mask: formatIpv4(prefixLengthToMask(prefixLength)), prefixLength } : null;
    }
    const maskValue = parseIpv4(trimmed);
    if (maskValue === null) return null;
    const prefixLength = maskToPrefixLength(maskValue);
    return prefixLength === null ? null : { mask: formatIpv4(maskValue), prefixLength };
  }

  function isSameNetwork(addressValue, otherAddressValue, maskValue) {
    if (addressValue === null || otherAddressValue === null || maskValue === null) return false;
    return ((addressValue & maskValue) >>> 0) === ((otherAddressValue & maskValue) >>> 0);
  }

  function networkOf(addressValue, maskValue) {
    return (addressValue & maskValue) >>> 0;
  }

  // PC 에 넣을 수 있는 주소인지 검사함. 문제가 없으면 빈 문자열을 돌려줌
  function validateHostAddress(addressText, maskText) {
    const addressValue = parseIpv4(addressText);
    if (addressValue === null) return 'IP 주소는 192.168.10.10 처럼 0~255 숫자 4개를 점으로 이어 적어야 합니다.';
    const normalizedMask = normalizeMask(maskText);
    if (!normalizedMask) return '서브넷 마스크는 255.255.255.0 또는 /24 처럼 적어 주세요.';
    if (normalizedMask.prefixLength <= 30) {
      const hostBits = ~parseIpv4(normalizedMask.mask) >>> 0;
      const hostPart = (addressValue & hostBits) >>> 0;
      if (hostPart === 0) return '이 주소는 네트워크 자체를 가리키는 네트워크 주소(Network Address)라서 PC 에 쓸 수 없습니다. /24 라면 마지막 칸을 1~254 로 바꿔 보세요.';
      if (hostPart === hostBits) return '이 주소는 네트워크 전체에 보내는 브로드캐스트 주소(Broadcast Address)라서 PC 에 쓸 수 없습니다. /24 라면 마지막 칸을 1~254 로 바꿔 보세요.';
    }
    return '';
  }

  function macToCisco(mac) {
    const hex = mac.replace(/-/g, '').toLowerCase();
    return `${hex.slice(0, 4)}.${hex.slice(4, 8)}.${hex.slice(8, 12)}`;
  }

  // 스위치, 라우터는 포트마다 MAC 이 다르므로 장비 MAC 의 다섯 번째 바이트를 포트 번호로 바꿔 만듦
  function deriveMac(baseMac, portIndex) {
    const octets = baseMac.split('-');
    octets[4] = (portIndex + 1).toString(16).padStart(2, '0').toUpperCase();
    return octets.join('-');
  }

  /* ---------- 2. 공통 상태(world) ---------- */

  const emptyHostIp = mode => ({ mode, address: '', mask: '', gateway: '', dns: '', dhcpServer: '', apipa: false, linkSeen: false });

  function createWorld(topology) {
    const world = {
      topology, devices: {}, cables: {}, events: [], eventSequence: 0,
      time: WORLD_START_SECONDS, syslog: [], lastTrace: null, linkSnapshot: null, counters: {}, echoCounter: 0,
      stp: null, stpSignature: '', etherChannels: { memberState: new Map(), channels: [] },
      documentation: (topology.docLinks ?? []).map(link => ({ ...link, ends: link.ends.map(end => ({ ...end })) })),
    };
    for (const definition of topology.devices) {
      const device = {
        ...definition,
        ports: definition.ports.map((port, index) => ({ ...port, mac: isHost(definition) ? definition.mac : deriveMac(definition.mac, index) })),
      };
      if (isHost(device)) device.ip = emptyHostIp('static');
      device.arpCache = {};
      device.logBuffer = [];
      device.clockOffset = definition.clockOffset ?? 0;
      device.globalConfig = { cdp: definition.cdp ?? true, lldp: definition.lldp ?? false, ntpServer: '', ntpSynced: false, loggingHost: '' };
      if (device.kind === 'switch' || device.kind === 'ap') {
        device.switchConfig = { vlans: { [NATIVE_VLAN]: 'default' }, ports: {}, macTable: [] };
        for (const port of device.ports) {
          device.switchConfig.ports[port.name] = { mode: 'access', accessVlan: NATIVE_VLAN, shutdown: false, description: '', speed: 'auto', duplex: 'auto', poe: 'auto', channelGroup: null };
        }
      }
      if (device.kind === 'switch') {
        device.stpPriority = 32768;
        device.poeGrants = [];
        device.poeDenied = [];
      }
      if (device.kind === 'ap') device.powered = Boolean(definition.localPower);
      if (device.kind === 'router') {
        device.routerConfig = { interfaces: {}, staticRoutes: [], dhcpPools: [], leases: [] };
        // 실제 라우터처럼 인터페이스는 꺼진(shutdown) 상태로 시작함
        for (const port of device.ports) device.routerConfig.interfaces[port.name] = { address: '', mask: '', shutdown: true, description: '' };
      }
      world.devices[device.id] = device;
    }
    for (const cable of topology.cables) world.cables[cable.id] = { ...cable, ends: [null, null] };
    return world;
  }

  function recordEvent(world, type, detail = {}) {
    world.eventSequence += 1;
    world.time += SECONDS_PER_EVENT;
    world.events.push({ type, sequence: world.eventSequence, ...detail });
  }

  function findCableAt(world, deviceId, portName) {
    for (const cable of Object.values(world.cables)) {
      for (let endIndex = 0; endIndex < 2; endIndex += 1) {
        const end = cable.ends[endIndex];
        if (end && end.deviceId === deviceId && end.portName === portName) return { cable, endIndex };
      }
    }
    return null;
  }

  // 랜선 양 끝이 서로 다른 장비에 꽂혀 있으면 반대편 끝을 돌려줌 (포트가 꺼져 있는지는 보지 않음)
  function linkPeer(world, deviceId, portName) {
    const found = findCableAt(world, deviceId, portName);
    if (!found) return null;
    const otherEnd = found.cable.ends[1 - found.endIndex];
    if (!otherEnd || otherEnd.deviceId === deviceId) return null;
    return otherEnd;
  }

  function portConfigOf(device, portName) {
    if (device.kind === 'switch') return device.switchConfig.ports[portName];
    if (device.kind === 'router') return device.routerConfig.interfaces[portName];
    return null;
  }

  function isPortShutdown(world, deviceId, portName) {
    return Boolean(portConfigOf(world.devices[deviceId], portName)?.shutdown);
  }

  // 선이 이어져 있고 양쪽 포트가 모두 켜져 있어야 링크가 올라옴. 올라왔으면 반대편 끝을 돌려줌
  // 전원이 없는 AP, 양쪽 속도를 서로 다르게 고정한 포트도 링크가 올라오지 않음
  function physicalPeer(world, deviceId, portName) {
    const visited = new Set();
    while (true) {
      const key = `${deviceId}|${portName}`;
      if (visited.has(key)) return null;
      visited.add(key);
      const peer = linkPeer(world, deviceId, portName);
      if (!peer) return null;
      const through = world.devices[peer.deviceId].patchPairs?.[peer.portName];
      if (!through) return peer;
      ({ deviceId } = peer);
      portName = through;
    }
  }

  function isLinkUp(world, deviceId, portName) {
    if (portName === MANAGEMENT_PORT) return managementVlanUp(world, deviceId) ? { deviceId, portName } : null;
    const peer = linkPeer(world, deviceId, portName);
    const through = world.devices[deviceId].patchPairs?.[portName];
    const opposite = physicalPeer(world, deviceId, portName);
    const local = through ? physicalPeer(world, deviceId, through) : { deviceId, portName };
    if (!peer || !opposite || !local || isPortShutdown(world, local.deviceId, local.portName) || isPortShutdown(world, opposite.deviceId, opposite.portName)) return null;
    if (!hasPower(world.devices[local.deviceId]) || !hasPower(world.devices[opposite.deviceId])) return null;
    if (linkMedia(world, deviceId, portName).speedMismatch) return null;
    return peer;
  }

  // 스위치 관리 주소(Vlan1 SVI)는 VLAN 1 포트 하나라도 링크가 있으면 올라옴
  function managementVlanUp(world, switchId) {
    const device = world.devices[switchId];
    if (!device.management) return false;
    return device.ports.some(port => {
      const config = device.switchConfig.ports[port.name];
      return (config.mode === 'trunk' || config.accessVlan === NATIVE_VLAN) && isLinkUp(world, switchId, port.name);
    });
  }

  /* 속도와 듀플렉스 협상 */

  function portMediaSetting(world, deviceId, portName) {
    const config = world.devices[deviceId].kind === 'switch' ? world.devices[deviceId].switchConfig.ports[portName] : null;
    return { speed: config?.speed ?? 'auto', duplex: config?.duplex ?? 'auto' };
  }

  // 속도와 듀플렉스가 모두 auto 인 포트만 자동 협상을 함. 한쪽만 고정하면 auto 쪽은 속도는 알아채지만 듀플렉스는 half 로 떨어짐
  function linkMedia(world, deviceId, portName) {
    const peer = physicalPeer(world, deviceId, portName);
    const through = world.devices[deviceId].patchPairs?.[portName];
    const local = through ? physicalPeer(world, deviceId, through) : { deviceId, portName };
    const mine = local ? portMediaSetting(world, local.deviceId, local.portName) : { speed: 'auto', duplex: 'auto' };
    if (!peer) return { speed: null, duplex: null, auto: mine.speed === 'auto' && mine.duplex === 'auto', peerDuplex: null, speedMismatch: false };
    const theirs = portMediaSetting(world, peer.deviceId, peer.portName);
    const negotiates = setting => setting.speed === 'auto' && setting.duplex === 'auto';
    const fixedSpeed = setting => (setting.speed === 'auto' ? 100 : Number(setting.speed));
    const fixedDuplex = setting => (setting.duplex === 'auto' ? 'half' : setting.duplex);
    if (negotiates(mine) && negotiates(theirs)) return { speed: 100, duplex: 'full', auto: true, peerDuplex: 'full', speedMismatch: false };
    const mySpeed = negotiates(mine) ? fixedSpeed(theirs) : fixedSpeed(mine);
    const theirSpeed = negotiates(theirs) ? fixedSpeed(mine) : fixedSpeed(theirs);
    return {
      speed: mySpeed,
      duplex: negotiates(mine) ? 'half' : fixedDuplex(mine),
      auto: negotiates(mine),
      peerDuplex: negotiates(theirs) ? 'half' : fixedDuplex(theirs),
      speedMismatch: mySpeed !== theirSpeed,
    };
  }

  function deviceHasLink(world, deviceId) {
    return world.devices[deviceId].ports.some(port => isLinkUp(world, deviceId, port.name));
  }

  function plugCable(world, cableId, endIndex, deviceId, portName) {
    const cable = world.cables[cableId];
    const device = world.devices[deviceId];
    if (!cable || !device || !device.ports.some(port => port.name === portName)) return { ok: false, message: '없는 랜선이나 포트입니다.' };
    if (findCableAt(world, deviceId, portName)) return { ok: false, message: '이미 랜선이 꽂힌 포트입니다. 꽂힌 커넥터를 클릭하면 뽑을 수 있습니다.' };
    cable.ends[endIndex] = { deviceId, portName };
    recordEvent(world, 'plug', { cableId, endIndex, deviceId, portName });
    let linkText = '반대쪽 끝이 아직 장비에 꽂혀 있지 않아 링크는 없습니다.';
    if (isLinkUp(world, deviceId, portName)) linkText = '양쪽이 모두 꽂혀 링크가 올라왔습니다 (LED 켜짐).';
    else if (linkPeer(world, deviceId, portName)) linkText = '랜선 두 끝이 꽂혔지만 링크는 꺼져 있습니다. 경로의 나머지 배선과 포트 상태를 확인하세요.';
    return { ok: true, message: `${cable.name} 끝 ${endIndex + 1} 을(를) ${device.name} ${portName} 에 꽂았습니다. ${linkText}` };
  }

  function unplugCable(world, cableId, endIndex) {
    const cable = world.cables[cableId];
    const end = cable.ends[endIndex];
    if (!end) return null;
    cable.ends[endIndex] = null;
    recordEvent(world, 'unplug', { cableId, endIndex, deviceId: end.deviceId, portName: end.portName });
    return end;
  }

  function setStaticIp(world, deviceId, address, mask, gateway = '', dns = '') {
    world.devices[deviceId].ip = { ...emptyHostIp('static'), address, mask, gateway, dns };
    recordEvent(world, 'ip-change', { deviceId, mode: 'static', address, mask, gateway, dns });
  }

  function setApChannel(world, apId, channel) {
    world.devices[apId].channel = channel;
    recordEvent(world, 'ap-channel', { deviceId: apId, channel });
  }

  // 구성도(문서)에 적힌 포트를 고침. 실제 배선은 그대로이고 문서만 바뀜
  function setDocumentedPort(world, linkId, endIndex, portName) {
    const link = world.documentation.find(item => item.id === linkId);
    link.ends[endIndex] = { ...link.ends[endIndex], portName };
    recordEvent(world, 'doc-edit', { linkId, endIndex, portName });
  }

  function setDhcpMode(world, deviceId) {
    world.devices[deviceId].ip = emptyHostIp('dhcp');
    recordEvent(world, 'ip-change', { deviceId, mode: 'dhcp' });
    refreshNetworkState(world);
  }

  /* ---------- 3. 프레임 전달 (스위치, VLAN, MAC 학습) ---------- */

  // 한 장비 포트에서 브로드캐스트 프레임을 보냈을 때 닿는 범위를 찾음.
  // 결과: 끝점(호스트, 라우터 포트) 목록과, 프레임이 들어간 스위치 포트 목록(MAC 학습 위치)
  function exploreSegment(world, startDeviceId, startPortName) {
    ensureSpanningTree(world);
    const endpoints = [];
    const switchIngress = [];
    const visited = new Set();
    const queue = [];
    // trail: 프레임이 지나간 랜선 구간 목록 ({ from, to }). 구성도에 경로를 그리고 포트 카운터를 올릴 때 씀
    const arrive = (peer, taggedVlan, trail) => {
      const device = world.devices[peer.deviceId];
      if (device.patchPairs) {
        const portName = device.patchPairs[peer.portName];
        const key = `${device.id}|${portName}`;
        const next = portName && isLinkUp(world, device.id, portName);
        if (!next || visited.has(key)) return;
        visited.add(key);
        arrive(next, taggedVlan, [...trail, { from: { deviceId: device.id, portName }, to: next }]);
        return;
      }
      if (!isBridge(device)) {
        // shortcut: 라우터 서브인터페이스(802.1Q)가 없어서 태그 달린 프레임은 호스트, 라우터가 버림. 라우터 온어스틱 실습을 넣을 때 확장함
        if (taggedVlan === null && !(peer.deviceId === startDeviceId && peer.portName === startPortName)) {
          endpoints.push({ deviceId: peer.deviceId, portName: peer.portName, trail });
        }
        return;
      }
      // STP 가 막은(BLK) 포트로 들어온 프레임은 버림
      if (isStpBlocked(world, peer.deviceId, peer.portName)) return;
      const portConfig = device.switchConfig.ports[peer.portName];
      let vlan;
      if (portConfig.mode === 'trunk') vlan = taggedVlan ?? NATIVE_VLAN;
      else if (taggedVlan === null) vlan = portConfig.accessVlan;
      else return;
      // 스위치에 없는 VLAN 의 프레임은 버림
      if (!device.switchConfig.vlans[vlan]) return;
      const key = `${peer.deviceId}|${vlan}`;
      if (visited.has(key)) return;
      visited.add(key);
      switchIngress.push({ switchId: peer.deviceId, portName: peer.portName, vlan });
      // 스위치 관리 주소(SVI)도 같은 VLAN 의 끝점임
      if (device.management && vlan === NATIVE_VLAN && peer.deviceId !== startDeviceId) endpoints.push({ deviceId: peer.deviceId, portName: MANAGEMENT_PORT, trail });
      queue.push({ switchId: peer.deviceId, vlan, ingressPortName: peer.portName, trail });
    };
    if (startPortName === MANAGEMENT_PORT) {
      visited.add(`${startDeviceId}|${NATIVE_VLAN}`);
      queue.push({ switchId: startDeviceId, vlan: NATIVE_VLAN, ingressPortName: null, trail: [] });
    } else {
      const firstPeer = isLinkUp(world, startDeviceId, startPortName);
      if (firstPeer) arrive(firstPeer, null, [{ from: { deviceId: startDeviceId, portName: startPortName }, to: firstPeer }]);
    }
    while (queue.length) {
      const { switchId, vlan, ingressPortName, trail } = queue.shift();
      const device = world.devices[switchId];
      for (const port of device.ports) {
        if (port.name === ingressPortName) continue;
        const peer = isLinkUp(world, switchId, port.name);
        if (!peer || isStpBlocked(world, switchId, port.name)) continue;
        const nextTrail = [...trail, { from: { deviceId: switchId, portName: port.name }, to: peer }];
        const portConfig = device.switchConfig.ports[port.name];
        if (portConfig.mode === 'trunk') arrive(peer, vlan === NATIVE_VLAN ? null : vlan, nextTrail);
        else if (portConfig.accessVlan === vlan) arrive(peer, null, nextTrail);
      }
    }
    return { endpoints, switchIngress };
  }

  function learnMac(world, switchIngress, mac) {
    for (const { switchId, portName, vlan } of switchIngress) {
      const switchConfig = world.devices[switchId].switchConfig;
      switchConfig.macTable = switchConfig.macTable.filter(entry => !(entry.vlan === vlan && entry.mac === mac));
      switchConfig.macTable.push({ vlan, mac, portName });
    }
  }

  function portMac(world, deviceId, portName) {
    const device = world.devices[deviceId];
    if (portName === MANAGEMENT_PORT) return device.mac;
    return device.ports.find(port => port.name === portName).mac;
  }

  /* ---------- 4. 패킷 전달 (IP, 라우팅) ---------- */

  // 포트에 붙은 IP 인터페이스. 꺼진 라우터 인터페이스나 주소 없는 포트는 null
  function interfaceOn(world, deviceId, portName) {
    const device = world.devices[deviceId];
    if (device.kind === 'switch') {
      return portName === MANAGEMENT_PORT && device.management ? { portName, address: device.management.address, mask: device.management.mask } : null;
    }
    if (device.kind === 'router') {
      const config = device.routerConfig.interfaces[portName];
      return config && config.address && !config.shutdown ? { portName, address: config.address, mask: config.mask } : null;
    }
    if (isHost(device) && device.ip.address && device.ports[0].name === portName) {
      return { portName, address: device.ip.address, mask: device.ip.mask };
    }
    return null;
  }

  function layer3Interfaces(world, deviceId) {
    const device = world.devices[deviceId];
    if (device.kind === 'switch') return [interfaceOn(world, deviceId, MANAGEMENT_PORT)].filter(Boolean);
    return device.ports.map(port => interfaceOn(world, deviceId, port.name)).filter(Boolean);
  }

  function ownsAddress(world, deviceId, addressValue) {
    return layer3Interfaces(world, deviceId).some(item => parseIpv4(item.address) === addressValue);
  }

  // 목적지로 보낼 출구 포트와 다음 홉을 찾음. 직접 연결 네트워크가 먼저이고, 그다음 정적 경로(호스트는 기본 게이트웨이)임
  function lookupRoute(world, deviceId, destinationValue, requiredPrefix = null) {
    if (destinationValue === null) return null;
    const device = world.devices[deviceId];
    const connected = layer3Interfaces(world, deviceId).filter(item => isLinkUp(world, deviceId, item.portName));
    let best = null;
    for (const item of connected) {
      const maskValue = parseIpv4(item.mask);
      const prefixLength = maskToPrefixLength(maskValue);
      if ((requiredPrefix === null || prefixLength === requiredPrefix) && isSameNetwork(parseIpv4(item.address), destinationValue, maskValue) && (!best || prefixLength > best.prefixLength)) {
        best = { portName: item.portName, nextHop: destinationValue, prefixLength, distance: 0, kind: 'connected' };
      }
    }
    const candidates = [];
    if (device.kind === 'router') {
      for (const route of device.routerConfig.staticRoutes) {
        candidates.push({ networkValue: parseIpv4(route.network), maskValue: parseIpv4(route.mask), nextHop: parseIpv4(route.nextHop), distance: route.distance ?? 1 });
      }
    } else if (device.ip?.gateway) {
      candidates.push({ networkValue: 0, maskValue: 0, nextHop: parseIpv4(device.ip.gateway), distance: 1 });
    }
    for (const candidate of candidates) {
      if (networkOf(destinationValue, candidate.maskValue) !== networkOf(candidate.networkValue, candidate.maskValue)) continue;
      const prefixLength = maskToPrefixLength(candidate.maskValue);
      if (requiredPrefix !== null && prefixLength !== requiredPrefix) continue;
      if (best && (best.prefixLength > prefixLength || (best.prefixLength === prefixLength && best.distance <= candidate.distance))) continue;
      const exit = connected.find(item => isSameNetwork(parseIpv4(item.address), candidate.nextHop, parseIpv4(item.mask)));
      if (exit) best = { portName: exit.portName, nextHop: candidate.nextHop, prefixLength, distance: candidate.distance, kind: 'static' };
    }
    return best;
  }

  /* ---------- 4-1. NAT, PAT (라우터의 주소 변환) ---------- */
  // 라우터 설정: 인터페이스마다 natRole('inside' | 'outside'), accessLists(표준 ACL, NAT 대상 고르기용),
  // nat.overload({ list, interface }: PAT), nat.statics([{ local, global }]: 정적 NAT), nat.translations(변환 표)

  function natOf(device) {
    if (device.kind !== 'router') return null;
    device.routerConfig.accessLists ??= {};
    device.routerConfig.nat ??= { overload: null, statics: [], translations: [] };
    return device.routerConfig.nat;
  }

  const natRoleOf = (device, portName) => device.routerConfig?.interfaces[portName]?.natRole ?? '';

  // 표준 ACL 을 위에서부터 보고 처음 맞는 줄로 정함. 맞는 줄이 없으면 보이지 않는 deny any 에 걸림
  function aclPermits(device, listId, addressValue) {
    for (const entry of device.routerConfig.accessLists?.[listId] ?? []) {
      const wildcardValue = entry.any ? 0xffffffff : parseIpv4(entry.wildcard);
      if ((((addressValue ^ parseIpv4(entry.network ?? '0.0.0.0')) & ~wildcardValue) >>> 0) === 0) return entry.action === 'permit';
    }
    return false;
  }

  // 정적 NAT 의 바깥 주소는 라우터 인터페이스 주소가 아니어도 바깥(outside) 포트에서 대신 ARP 에 답함
  function ownsStaticGlobal(world, deviceId, portName, addressValue) {
    const device = world.devices[deviceId];
    if (device.kind !== 'router' || (portName && natRoleOf(device, portName) !== 'outside')) return false;
    return (natOf(device).statics ?? []).some(entry => parseIpv4(entry.global) === addressValue);
  }

  const PRIVATE_RANGES = [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]];
  const isPrivateAddress = value => PRIVATE_RANGES.some(([network, prefixLength]) => isSameNetwork(value, parseIpv4(network), prefixLengthToMask(prefixLength)));
  const endpointText = (value, port) => `${formatIpv4(value)}:${port}`;
  const flowAddressText = (value, port, protocol) => (protocol === 'icmp' ? formatIpv4(value) : endpointText(value, port));

  function nextEphemeralPort(device) {
    device.nextPort = (device.nextPort ?? 49151) + 1;
    return device.nextPort;
  }

  // 안쪽(inside) 포트로 들어와 바깥(outside) 포트로 나가는 패킷의 보내는 주소를 바꿈
  function translateOutbound(world, device, ingressPortName, egressPortName, flow, learn, journal) {
    const nat = natOf(device);
    if (!nat || natRoleOf(device, ingressPortName) !== 'inside' || natRoleOf(device, egressPortName) !== 'outside') return;
    const before = endpointText(flow.sourceValue, flow.sourcePort);
    const staticEntry = nat.statics.find(entry => parseIpv4(entry.local) === flow.sourceValue);
    let rule;
    if (staticEntry) {
      flow.sourceValue = parseIpv4(staticEntry.global);
      rule = `정적 NAT ${staticEntry.local} ↔ ${staticEntry.global}`;
    } else if (nat.overload && aclPermits(device, nat.overload.list, flow.sourceValue)) {
      const outside = interfaceOn(world, device.id, nat.overload.interface);
      if (!outside) return;
      const local = formatIpv4(flow.sourceValue);
      let entry = nat.translations.find(item => item.protocol === flow.protocol && item.insideLocal === local && item.localPort === flow.sourcePort);
      if (!entry) {
        // PAT: 바깥 주소 하나를 같이 쓰므로 다른 PC 가 이미 쓰는 바깥 포트면 다음 번호를 줌
        let globalPort = flow.sourcePort;
        while (nat.translations.some(item => item.protocol === flow.protocol && item.insideGlobal === outside.address && item.globalPort === globalPort)) globalPort += 1;
        entry = { protocol: flow.protocol, insideLocal: local, localPort: flow.sourcePort, insideGlobal: outside.address, globalPort, outsideAddress: formatIpv4(flow.destinationValue), outsidePort: flow.destinationPort };
        if (learn) nat.translations.push(entry);
      }
      flow.sourceValue = parseIpv4(entry.insideGlobal);
      flow.sourcePort = entry.globalPort;
      rule = `PAT (access-list ${nat.overload.list}, ${nat.overload.interface} 주소로 overload)`;
    } else {
      return;
    }
    if (journal && learn) journal.frames.push({ kind: 'nat', from: device.id, to: device.id, trail: [], direction: 'out', before, after: endpointText(flow.sourceValue, flow.sourcePort), rule });
  }

  // 바깥(outside) 포트로 들어온 패킷의 받는 주소를 변환 표나 정적 NAT 로 안쪽 주소로 되돌림
  function translateInbound(device, ingressPortName, flow, learn, journal) {
    const nat = natOf(device);
    if (!nat || natRoleOf(device, ingressPortName) !== 'outside') return false;
    const destination = formatIpv4(flow.destinationValue);
    const before = endpointText(flow.destinationValue, flow.destinationPort);
    // ICMP 오류(도달할 수 없음, TTL 만료)는 원래 패킷을 담고 있어서 보낸 라우터 주소가 달라도 같은 줄로 되돌림
    const entry = nat.translations.find(item => item.protocol === flow.protocol && item.insideGlobal === destination && item.globalPort === flow.destinationPort
      && (flow.icmpError || item.outsideAddress === formatIpv4(flow.sourceValue)));
    let rule;
    if (entry) {
      flow.destinationValue = parseIpv4(entry.insideLocal);
      flow.destinationPort = entry.localPort;
      rule = '변환 표에 있는 줄';
    } else {
      const staticEntry = nat.statics.find(item => item.global === destination);
      if (!staticEntry) return false;
      flow.destinationValue = parseIpv4(staticEntry.local);
      rule = `정적 NAT ${staticEntry.local} ↔ ${staticEntry.global}`;
    }
    if (journal && learn) journal.frames.push({ kind: 'nat', from: device.id, to: device.id, trail: [], direction: 'in', before, after: endpointText(flow.destinationValue, flow.destinationPort), rule });
    return true;
  }

  /* ---------- 4-2. 캡처 (패킷 분석 실습실) ---------- */
  // world.capture = { running, point: { deviceId, portName }, packets, clock, id }
  // 프레임이 실제로 지나간 랜선 구간(crossing) 중 하나라도 캡처 지점 포트에서 나가거나 들어오면 그 지점에서 보인 것으로 기록함

  const isCapturePoint = (end, point) => end.deviceId === point.deviceId && end.portName === point.portName;

  // 시뮬레이션 시계: 프레임 하나에 0.000137 초, 테스트 한 번(ping 한 번, 웹 접속 한 번)에 1 초씩 감
  function advanceCaptureClock(world, seconds) {
    if (world.capture) world.capture.clock += seconds;
  }

  function captureWire(world, crossings, wire) {
    const capture = world.capture;
    if (!capture) return;
    capture.clock += 0.000137;
    if (!capture.running) return;
    const crossing = crossings.find(item => isCapturePoint(item.from, capture.point) || isCapturePoint(item.to, capture.point));
    if (!crossing) return;
    capture.packets.push({
      number: capture.packets.length + 1, clock: capture.clock, point: { ...capture.point }, direction: isCapturePoint(crossing.from, capture.point) ? 'out' : 'in',
      crossing: { from: { ...crossing.from }, to: { ...crossing.to } }, ...JSON.parse(JSON.stringify(wire)),
    });
  }

  function arpWire(kind, senderMac, senderIp, targetMac, targetIp) {
    return {
      kind, eth: { source: senderMac, destination: kind === 'arp-request' ? 'FF-FF-FF-FF-FF-FF' : targetMac, type: 'ARP' },
      arp: { opcode: kind === 'arp-request' ? 1 : 2, senderMac, senderIp, targetMac: kind === 'arp-request' ? '00-00-00-00-00-00' : targetMac, targetIp },
    };
  }

  // IP 패킷 한 장. 주소와 포트는 NAT 를 지난 뒤의 flow, 나머지(ICMP 종류, TCP 플래그, HTTP)는 보낸 쪽이 준 packet 에서 가져옴
  function dataWire(flow, packet, sourceMac, destinationMac, ttl) {
    const isIcmp = packet.icmpType !== undefined || flow.protocol === 'icmp';
    const protocol = isIcmp ? 'icmp' : flow.protocol;
    const wire = {
      kind: packet.kind ?? protocol, eth: { source: sourceMac, destination: destinationMac, type: 'IPv4' },
      ip: { source: formatIpv4(flow.sourceValue), destination: formatIpv4(flow.destinationValue), ttl, protocol, ...(packet.ipLength ? { length: packet.ipLength, dontFragment: packet.dontFragment } : {}) },
    };
    if (isIcmp) wire.icmp = { type: packet.icmpType ?? 8, code: packet.icmpCode ?? 0, identifier: flow.icmpError ? null : flow.protocol === 'icmp' ? flow.sourcePort : null, sequence: packet.icmpSequence ?? null, ...(packet.nextHopMtu ? { nextHopMtu: packet.nextHopMtu } : {}) };
    if (protocol === 'tcp') {
      wire.tcp = { sourcePort: flow.sourcePort, destinationPort: flow.destinationPort, flags: packet.tcpFlags ?? ['SYN'], seq: packet.tcpSeq ?? 0, ack: packet.tcpAck ?? 0, length: packet.payloadLength ?? 0, window: (packet.tcpFlags ?? []).includes('RST') ? 0 : 64240 };
      if (packet.http) wire.http = packet.http;
    }
    if (protocol === 'udp') {
      wire.udp = { sourcePort: flow.sourcePort, destinationPort: flow.destinationPort };
      if (packet.dns) wire.dns = packet.dns;
    }
    return wire;
  }

  // 응답 패킷: 받은 패킷의 주소와 포트를 뒤집은 것
  const replyPacketOf = (flow, icmpError = false) => ({ sourceValue: flow.destinationValue, protocol: flow.protocol, sourcePort: flow.destinationPort, destinationPort: flow.sourcePort, icmpError });

  // 패킷 하나를 홉 단위로 목적지까지 보냄. learn 이 true 면 실제로 보낸 것이라 스위치 MAC 학습과 ARP 캐시, NAT 변환 표가 바뀜
  // journal 을 주면 오간 프레임(ARP 요청/응답, 데이터, NAT)과 지나간 랜선 구간을 기록함. 구성도의 "마지막 통신"과 오류 카운터가 이걸 씀
  // packet 은 { sourceValue, protocol, sourcePort, destinationPort }. 결과의 flow 는 마지막 장비가 본 주소와 포트임 (NAT 를 지나면 바뀜)
  function forwardPacket(world, sourceId, destinationValue, learn, journal = null, packet = {}) {
    let currentId = sourceId;
    let ingressPortName = null;
    const hops = [];
    const flow = { sourceValue: packet.sourceValue ?? null, destinationValue, protocol: packet.protocol ?? 'icmp', sourcePort: packet.sourcePort ?? 1, destinationPort: packet.destinationPort ?? 1, icmpError: Boolean(packet.icmpError) };
    const arrivedHere = () => ownsAddress(world, currentId, flow.destinationValue) || ownsStaticGlobal(world, currentId, ingressPortName, flow.destinationValue);
    let ttl = initialTtl(world.devices[sourceId]);
    for (let hopCount = 0; hopCount < MAX_HOPS; hopCount += 1) {
      if (hopCount > 0) ttl -= 1;
      if (arrivedHere()) {
        const current = world.devices[currentId];
        // NAT 라우터의 바깥 주소로 온 패킷이면 안쪽 주소로 바꿔서 계속 보냄
        // hops 의 마지막 줄은 도착한 장비 자신이므로 뺌
        if (!(hopCount > 0 && translateInbound(current, ingressPortName, flow, learn, journal))) return { delivered: true, deviceId: currentId, hops: hops.slice(0, hopCount > 0 ? -1 : hops.length), flow };
      }
      if (hopCount > 0 && world.devices[currentId].kind !== 'router') return { delivered: false, failure: 'not-router', atDeviceId: currentId, hops, flow };
      const route = lookupRoute(world, currentId, flow.destinationValue);
      if (!route) return { delivered: false, failure: 'no-route', atDeviceId: currentId, hops, flow };
      const current = world.devices[currentId];
      const senderAddress = interfaceOn(world, currentId, route.portName).address;
      flow.sourceValue ??= parseIpv4(senderAddress);
      const mtu = current.routerConfig?.interfaces[route.portName]?.mtu ?? 1500;
      if (packet.dontFragment && packet.ipLength > mtu) {
        return { delivered: false, failure: 'mtu', atDeviceId: currentId, portName: route.portName, mtu, hops, flow };
      }
      if (hopCount > 0) translateOutbound(world, current, ingressPortName, route.portName, flow, learn, journal);
      const segment = exploreSegment(world, currentId, route.portName);
      if (learn) learnMac(world, segment.switchIngress, portMac(world, currentId, route.portName));
      const next = segment.endpoints.find(endpoint => parseIpv4(interfaceOn(world, endpoint.deviceId, endpoint.portName)?.address) === route.nextHop
        || ownsStaticGlobal(world, endpoint.deviceId, endpoint.portName, route.nextHop));
      const nextHopText = formatIpv4(route.nextHop);
      const needsArp = !current.arpCache[nextHopText];
      if (needsArp && learn) {
        captureWire(world, segment.endpoints.flatMap(endpoint => endpoint.trail), arpWire('arp-request', portMac(world, currentId, route.portName), senderAddress, null, nextHopText));
      }
      if (needsArp && learn && journal) {
        journal.frames.push({
          kind: 'arp-request', from: currentId, target: nextHopText, sender: senderAddress, answered: Boolean(next),
          reached: segment.endpoints.map(endpoint => endpoint.deviceId), trails: segment.endpoints.map(endpoint => endpoint.trail),
        });
      }
      if (!next) return { delivered: false, failure: 'no-arp', atDeviceId: currentId, hops, arpTarget: nextHopText, flow };
      // shortcut: ARP 응답은 경로 위 스위치만 배워야 하지만 같은 VLAN 전체가 배우는 것으로 단순화함, 스위치 세 대 이상 실습을 넣을 때 경로만 학습하도록 바꿈
      if (learn) {
        learnMac(world, exploreSegment(world, next.deviceId, next.portName).switchIngress, portMac(world, next.deviceId, next.portName));
        // ARP 요청에는 보낸 쪽 주소가 들어 있어서 받은 쪽도 보낸 쪽 MAC 을 함께 배움
        current.arpCache[nextHopText] = portMac(world, next.deviceId, next.portName);
        world.devices[next.deviceId].arpCache[senderAddress] = portMac(world, currentId, route.portName);
      }
      if (needsArp && learn) {
        captureWire(world, reverseTrail(next.trail), arpWire('arp-reply', portMac(world, next.deviceId, next.portName), nextHopText, portMac(world, currentId, route.portName), senderAddress));
      }
      if (needsArp && learn && journal) journal.frames.push({ kind: 'arp-reply', from: next.deviceId, to: currentId, target: nextHopText, trail: reverseTrail(next.trail) });
      if (learn) captureWire(world, next.trail, dataWire(flow, packet, portMac(world, currentId, route.portName), portMac(world, next.deviceId, next.portName), ttl));
      if (journal) {
        journal.frames.push({
          kind: journal.label, from: currentId, to: next.deviceId, trail: next.trail,
          source: flowAddressText(flow.sourceValue, flow.sourcePort, flow.protocol), destination: flowAddressText(flow.destinationValue, flow.destinationPort, flow.protocol),
        });
        journal.crossings.push(...next.trail);
      }
      currentId = next.deviceId;
      ingressPortName = next.portName;
      hops.push({ deviceId: currentId, ingressAddress: interfaceOn(world, next.deviceId, next.portName)?.address ?? nextHopText });
    }
    return { delivered: false, failure: 'ttl', atDeviceId: currentId, hops, flow };
  }

  const reverseTrail = trail => [...trail].reverse().map(crossing => ({ from: crossing.to, to: crossing.from }));

  // 처음 TTL: 라우터, 스위치 255, 리눅스 64, Windows 128
  const initialTtl = device => (device.kind === 'router' || device.kind === 'switch' ? 255 : device.os === 'linux' ? 64 : 128);

  const ICMP_ECHO_PACKET = { protocol: 'icmp', sourcePort: 1, destinationPort: 1 };

  // ping 한 번의 결과를 실제 상태로 판정함. packet 을 주면 TCP, UDP 연결 확인에도 씀 (NAT 변환 표의 줄이 달라짐)
  // reason: self, no-ip, no-link, no-route(일반 오류), no-reply(요청 시간 만료), unreachable(라우터가 길 없음 응답), reply-blocked(응답이 못 돌아옴), ok
  function pingOutcome(world, sourceId, destinationValue, journal = null, packet = ICMP_ECHO_PACKET) {
    const source = world.devices[sourceId];
    if (ownsAddress(world, sourceId, destinationValue)) return { reason: 'self', success: true, ttl: initialTtl(source), responderId: sourceId };
    if (isHost(source)) {
      if (!source.ip.address) return { reason: 'no-ip', success: false };
      if (!deviceHasLink(world, sourceId)) return { reason: 'no-link', success: false };
    }
    const route = lookupRoute(world, sourceId, destinationValue);
    if (!route) return { reason: 'no-route', success: false };
    const sourceAddressValue = parseIpv4(interfaceOn(world, sourceId, route.portName).address);
    if (journal) journal.label = 'request';
    // 캡처에 보일 종류: ICMP 는 Echo 요청 8, 응답 0 과 순번, TCP 는 SYN 과 SYN/ACK, DNS 는 질의와 응답
    let replyExtras = {};
    if (packet.protocol === 'icmp') {
      source.icmpSequence = (source.icmpSequence ?? 0) + 1;
      packet = { ...packet, kind: 'icmp-echo', icmpType: 8, icmpSequence: source.icmpSequence };
      replyExtras = { kind: 'icmp-reply', icmpType: 0, icmpSequence: source.icmpSequence };
    } else if (packet.protocol === 'tcp') {
      packet = { kind: 'tcp-syn', tcpFlags: ['SYN'], ...packet };
      replyExtras = { kind: 'tcp-syn-ack', tcpFlags: ['SYN', 'ACK'], tcpAck: 1 };
    } else if (packet.dns) {
      packet = { kind: 'dns-query', ...packet };
    }
    const forward = forwardPacket(world, sourceId, destinationValue, true, journal, { ...packet, sourceValue: sourceAddressValue });
    const translatedSourceValue = forward.flow.sourceValue;
    if (!forward.delivered) {
      if (forward.failure === 'mtu') {
        const { atDeviceId, mtu, portName } = forward;
        journal?.frames.push({ kind: 'stop', from: atDeviceId, code: 'mtu', title: `${world.devices[atDeviceId].name} ${portName}: IPv4 ${packet.ipLength}바이트, MTU ${mtu}, 분할 금지` });
        if (atDeviceId !== sourceId) {
          if (journal) journal.label = 'icmp-unreachable';
          forwardPacket(world, atDeviceId, translatedSourceValue, true, journal, {
            ...replyPacketOf(forward.flow, true), sourceValue: null, kind: 'icmp-unreachable', icmpType: 3, icmpCode: 4, nextHopMtu: mtu,
          });
        }
        return { reason: 'mtu', success: false, mtu, atDeviceId };
      }
      if (forward.failure === 'no-route' && forward.atDeviceId !== sourceId) {
        const reportingHop = forward.hops[forward.hops.length - 1];
        if (journal) journal.label = 'reply';
        const notice = forwardPacket(world, forward.atDeviceId, translatedSourceValue, true, journal, { ...replyPacketOf(forward.flow, true), sourceValue: null, kind: 'icmp-unreachable', icmpType: 3, icmpCode: 0 });
        if (notice.delivered && reportingHop) return { reason: 'unreachable', success: false, reporter: reportingHop.ingressAddress, sourceAddressValue, translatedSourceValue };
      }
      return { reason: 'no-reply', success: false, sourceAddressValue, translatedSourceValue, failure: forward.failure };
    }
    if (packet.print && !world.devices[forward.deviceId].services?.print) return { reason: 'no-reply', success: false };
    if (packet.dns) {
      const service = world.devices[forward.deviceId].services?.dns;
      if (!service || service.running === false) return { reason: 'no-reply', success: false };
      const address = dnsRecord(service, packet.dns.name);
      replyExtras = { kind: 'dns-response', dns: { ...packet.dns, response: true, rcode: address ? 0 : 3, address } };
    }
    if (journal) journal.label = 'reply';
    const reply = forwardPacket(world, forward.deviceId, translatedSourceValue, true, journal, { ...replyPacketOf(forward.flow), ...replyExtras });
    if (!reply.delivered) return { reason: 'reply-blocked', success: false, sourceAddressValue, translatedSourceValue };
    return { reason: 'ok', success: true, ttl: initialTtl(world.devices[forward.deviceId]) - reply.hops.length, responderId: forward.deviceId, sourceAddressValue, translatedSourceValue };
  }

  const LOCAL_FAILURE_REASONS = new Set(['no-ip', 'no-link', 'no-route']);

  /* ---------- 5. DNS, 웹 ---------- */

  // 출발 장비의 DNS 서버 설정으로 이름을 IP 로 바꿈. 통신 가능 여부는 ping 과 같은 경로 판정을 씀
  const dnsRecord = (service, name) => Object.hasOwn(service.records, name) ? service.records[name] : null;

  function resolveName(world, sourceId, nameText, dnsText = world.devices[sourceId].ip?.dns) {
    const name = String(nameText ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (!dnsText) return { ok: false, kind: 'no-dns-server', name };
    const outcome = pingOutcome(world, sourceId, parseIpv4(dnsText), null, { protocol: 'udp', sourcePort: nextEphemeralPort(world.devices[sourceId]), destinationPort: 53, dns: { name } });
    const dnsService = outcome.success ? world.devices[outcome.responderId].services?.dns : null;
    if (!dnsService || dnsService.running === false) return { ok: false, kind: 'timeout', name, serverAddress: dnsText };
    const address = dnsRecord(dnsService, name);
    return address
      ? { ok: true, name, address, serverAddress: dnsText, serverName: dnsService.serverName }
      : { ok: false, kind: 'nxdomain', name, serverAddress: dnsText, serverName: dnsService.serverName };
  }

  function nslookupLines(world, sourceId, nameText, server) {
    const result = resolveName(world, sourceId, nameText, server);
    const timedOut = ['DNS request timed out.', '    timeout was 2 seconds.'];
    if (result.kind === 'no-dns-server') return { result, lines: ['*** 기본 서버를 사용할 수 없습니다. 이 PC 에 DNS 서버가 설정되어 있지 않습니다.'] };
    if (result.kind === 'timeout') {
      return { result, lines: [...timedOut, '서버:    UnKnown', `Address:  ${result.serverAddress}`, '', ...timedOut, '*** UnKnown에 대한 요청 시간이 초과되었습니다.'] };
    }
    const serverLines = [`서버:    ${result.serverName}`, `Address:  ${result.serverAddress}`, ''];
    if (result.kind === 'nxdomain') return { result, lines: [...serverLines, `*** ${result.serverName}이(가) ${result.name}을(를) 찾을 수 없습니다: Non-existent domain`] };
    return { result, lines: [...serverLines, `이름:    ${result.name}`, `Address:  ${result.address}`] };
  }

  function browse(world, sourceId, urlText) {
    const host = String(urlText ?? '').trim().replace(/^[a-z]+:\/\//i, '').split(/[/?#:]/)[0].toLowerCase();
    if (!host) return { success: false, byName: false, host, errorCode: 'ERR_INVALID_URL', errorText: '주소창에 접속할 주소를 입력하세요. 예: http://192.168.10.100' };
    let addressValue = parseIpv4(host);
    const byName = addressValue === null;
    let page;
    if (byName) {
      const resolved = resolveName(world, sourceId, host);
      if (!resolved.ok) {
        page = resolved.kind === 'nxdomain'
          ? { success: false, errorCode: 'DNS_PROBE_FINISHED_NXDOMAIN', errorText: `${host} 의 서버 IP 주소를 찾을 수 없습니다. DNS 서버가 그런 이름은 없다고 답했습니다.` }
          : { success: false, errorCode: 'DNS_PROBE_FINISHED_BAD_CONFIG', errorText: `${host} 의 서버 IP 주소를 찾을 수 없습니다. DNS 서버에서 응답이 없습니다.` };
      } else {
        addressValue = parseIpv4(resolved.address);
      }
    }
    if (!page) {
      const trace = traceConnection(world, sourceId, formatIpv4(addressValue), 'web', { record: false, host });
      const code = trace.stop?.code;
      const localFailure = ['no-ip', 'no-link', 'no-gateway', 'gateway-unreachable'].includes(code) || (code === 'router-no-route' && trace.stop.deviceId === sourceId);
      if (trace.success) {
        page = { success: true, title: trace.page.title, body: trace.page.body };
      } else if (code === 'no-web-service') {
        page = { success: false, errorCode: 'ERR_CONNECTION_REFUSED', errorText: `${host} 에서 연결을 거부했습니다. 그 장비에는 웹 서버가 없습니다.` };
      } else if (code === 'not-listening-address') {
        page = { success: false, errorCode: 'ERR_CONNECTION_REFUSED', errorText: `${host} 주소의 80번 포트가 연결을 받지 않습니다.` };
      } else if (code === 'service-off') {
        page = { success: false, errorCode: 'ERR_CONNECTION_REFUSED', errorText: `${host} 에서 연결을 거부했습니다. 그 서버의 웹 서비스가 꺼져 있습니다.` };
      } else {
        page = localFailure
          ? { success: false, errorCode: 'ERR_ADDRESS_UNREACHABLE', errorText: `${host} 에 연결할 수 없습니다. 이 PC 에서 그 주소로 가는 길이 없습니다.` }
          : { success: false, errorCode: 'ERR_CONNECTION_TIMED_OUT', errorText: `${host} 에서 응답하는 데 시간이 너무 오래 걸립니다.` };
      }
    }
    const result = { ...page, byName, host, address: addressValue === null ? '' : formatIpv4(addressValue) };
    recordEvent(world, 'browse', { deviceId: sourceId, host, byName, success: result.success });
    return result;
  }

  /* ---------- 5-1. 통신 추적 (자유 실습실의 ping, 웹 접속 테스트) ---------- */
  // 미리 정해 둔 순서가 없음. 지금 연결과 설정으로 패킷을 실제로 보내 보고, 오간 프레임과 멈춘 곳을 기록함

  const prefixText = (address, mask) => `${formatIpv4(networkOf(parseIpv4(address), parseIpv4(mask)))}/${maskToPrefixLength(parseIpv4(mask))}`;

  // 장비가 아는 경로 목록. 멈춘 이유의 근거로 보여 줌
  function knownRoutes(world, deviceId) {
    const device = world.devices[deviceId];
    const lines = layer3Interfaces(world, deviceId)
      .map(item => `${isLinkUp(world, deviceId, item.portName) ? '직접 연결' : '직접 연결이지만 링크 꺼짐'} ${prefixText(item.address, item.mask)} (${item.portName})`);
    if (device.kind === 'router') {
      for (const route of device.routerConfig.staticRoutes) lines.push(`정적 경로 ${prefixText(route.network, route.mask)} → 다음 홉 ${route.nextHop}`);
    } else if (device.ip?.gateway) {
      lines.push(`기본 게이트웨이 ${device.ip.gateway}`);
    }
    return lines.length ? lines : ['아는 경로가 하나도 없음'];
  }

  function linkProblemText(world, deviceId, portName) {
    const peer = linkPeer(world, deviceId, portName);
    if (!peer) return `${portName} 에 랜선이 꽂혀 있지 않거나 반대쪽 끝이 빠져 있음`;
    const peerName = `${world.devices[peer.deviceId].name} ${peer.portName}`;
    if (isPortShutdown(world, deviceId, portName)) return `${portName} 이(가) 꺼져(shutdown) 있음`;
    if (isPortShutdown(world, peer.deviceId, peer.portName)) return `상대 포트 ${peerName} 이(가) 꺼져(shutdown) 있음`;
    return `${peerName} 와(과) 연결되어 있지만 링크가 올라오지 않음`;
  }

  // forwardPacket 이 실패한 곳에서 그 장비가 왜 더 보내지 못했는지 근거를 만듦
  function explainForwardFailure(world, forward, destinationText, direction) {
    const deviceId = forward.atDeviceId;
    const device = world.devices[deviceId];
    const prefix = direction === 'reply' ? '응답이 돌아오는 길: ' : '';
    const stop = { deviceId, direction };
    if (forward.failure === 'no-route') {
      if (device.kind === 'router') {
        const evidence = [`${device.name} 이(가) 아는 경로:`, ...knownRoutes(world, deviceId), `이 중 ${destinationText} 에 맞는 줄이 없어서 패킷을 버림`];
        if (isPrivateAddress(parseIpv4(destinationText))) {
          evidence.push(`${destinationText} 은(는) 사설 주소(10.x, 172.16~31.x, 192.168.x)라서 인터넷 쪽 라우터는 경로를 모름`, '사무실 공유기에서 NAT(PAT) 로 보내는 주소를 공인 주소로 바꿔 내보내야 응답이 돌아옴');
        }
        return { ...stop, code: 'router-no-route', title: `${prefix}${device.name} 에 ${destinationText} 로 가는 경로가 없음`, evidence };
      }
      if (!device.ip?.gateway) {
        return { ...stop, code: 'no-gateway', title: `${prefix}${device.name} 에 기본 게이트웨이가 없음`, evidence: [`${destinationText} 은(는) ${device.name} 의 네트워크(${prefixText(device.ip.address, device.ip.mask)}) 밖에 있음`, '다른 네트워크로 보내려면 기본 게이트웨이가 있어야 함'] };
      }
      return { ...stop, code: 'gateway-unreachable', title: `${prefix}${device.name} 의 기본 게이트웨이 ${device.ip.gateway} 로 보낼 수 없음`, evidence: [`${device.name} 의 네트워크는 ${prefixText(device.ip.address, device.ip.mask)} 임`, `게이트웨이 ${device.ip.gateway} 이(가) 이 네트워크 안에 없거나, ${device.name} 의 링크가 꺼져 있음`] };
    }
    if (forward.failure === 'no-arp') {
      const route = lookupRoute(world, deviceId, parseIpv4(destinationText));
      // ARP 표에 예전 MAC 이 남아 있으면 ARP 를 다시 묻지 않고 보냈다가 받는 장비가 없어 사라짐
      if (device.arpCache[forward.arpTarget]) {
        return {
          ...stop, portName: route?.portName, code: 'next-hop-gone', title: `${prefix}${device.name} 이(가) 다음 홉 ${forward.arpTarget} 로 보냈지만 받는 장비가 없음`,
          evidence: [`${device.name} 의 ARP 표에는 ${forward.arpTarget} 의 MAC 이 남아 있어서 ${route?.portName ?? ''} 로 그대로 보냄`, `그 구간에서 ${forward.arpTarget} 을(를) 쓰는 장비의 링크나 인터페이스가 지금은 꺼져 있음`],
        };
      }
      return {
        ...stop, portName: route?.portName, code: 'arp-no-reply', title: `${prefix}${device.name} 이(가) ARP 로 ${forward.arpTarget} 을(를) 찾았지만 대답이 없음`,
        evidence: [`${device.name} ${route?.portName ?? ''} 에서 "${forward.arpTarget} 쓰는 장비, MAC 알려 주세요"를 보냄`, `같은 구간에 ${forward.arpTarget} 을(를) 쓰는 장비가 없거나, 그 장비의 링크나 인터페이스가 꺼져 있음`],
      };
    }
    if (forward.failure === 'ttl') {
      return { ...stop, code: 'ttl-expired', title: `${prefix}패킷이 라우터 사이를 맴돌다 TTL 이 다 됨`, evidence: [`지나간 라우터: ${forward.hops.map(hop => world.devices[hop.deviceId].name).join(' → ')}`, '두 라우터의 경로가 서로를 가리키면 생김'] };
    }
    return { ...stop, code: 'not-router', title: `${prefix}${device.name} 은(는) 라우터가 아니라서 남의 패킷을 넘기지 않음`, evidence: [`${device.name} 을(를) 게이트웨이나 다음 홉으로 적은 설정을 확인해야 함`] };
  }

  // traceConnection 의 단계 이름별로 캡처에 보일 ICMP 종류와 TCP 플래그, 상대 Seq, Ack
  const WIRE_EXTRAS = {
    'icmp-echo': { icmpType: 8 }, 'icmp-reply': { icmpType: 0 }, 'icmp-unreachable': { icmpType: 3, icmpCode: 0 },
    'tcp-syn': { tcpFlags: ['SYN'], tcpSeq: 0, tcpAck: 0 }, 'tcp-syn-ack': { tcpFlags: ['SYN', 'ACK'], tcpSeq: 0, tcpAck: 1 },
    'tcp-ack': { tcpFlags: ['ACK'], tcpSeq: 1, tcpAck: 1 }, 'http-get': { tcpFlags: ['PSH', 'ACK'], tcpSeq: 1, tcpAck: 1 },
    'http-response': { tcpFlags: ['PSH', 'ACK'], tcpSeq: 1 }, 'tcp-rst': { tcpFlags: ['RST', 'ACK'], tcpSeq: 1, tcpAck: 1 },
  };

  // kind 'ping' 은 ICMP Echo 요청과 응답, 'web' 은 TCP 3-way handshake 와 HTTP 요청, 응답을 보냄
  // 결과의 frames 는 구성도에서 한 단계씩 보는 목록이고, 멈춘 곳에는 kind 'stop' 프레임이 들어감
  // options.record 가 false 면 구성도의 "마지막 통신"과 사건 기록을 남기지 않음 (PC 웹 브라우저가 씀). options.host 는 HTTP Host 줄
  const webAccepts = (web, address) => Boolean(web && web.running !== false && (!web.listenAddress || web.listenAddress === '0.0.0.0' || web.listenAddress === address));

  function traceConnection(world, sourceId, targetText, kind, options = {}) {
    const source = world.devices[sourceId];
    advanceCaptureClock(world, 1);
    const destinationValue = parseIpv4(String(targetText ?? '').trim());
    const target = destinationValue === null ? String(targetText ?? '').trim() : formatIpv4(destinationValue);
    const frames = [];
    const journal = { label: '', frames, crossings: [] };
    const send = (label, fromId, toValue, packet) => {
      journal.label = label;
      return forwardPacket(world, fromId, toValue, true, journal, { ...packet, ...WIRE_EXTRAS[label], kind: label, ...(label.startsWith('icmp-') ? { icmpSequence } : {}) });
    };
    // HTTP 요청과 응답 내용. 길이는 TCP Seq, Ack 계산에 씀
    const httpRequest = { request: true, method: 'GET', uri: '/', version: 'HTTP/1.1', host: options.host ?? String(targetText ?? '').trim() };
    const requestLength = `GET / HTTP/1.1\r\nHost: ${httpRequest.host}\r\n\r\n`.length;
    const pushStop = stop => frames.push({ kind: 'stop', from: stop.deviceId, ...stop });
    const finish = (success, stop, extra = {}) => {
      const command = kind === 'web' ? `웹 접속 http://${target}` : `ping ${target}`;
      if (options.record === false) return { kind, sourceId, target, command, success, stop, frames, ...extra };
      world.lastTrace = { sourceId, target, command, frames, sequence: world.eventSequence + 1, stop, success };
      recordEvent(world, 'free-test', { sourceId, target, testKind: kind, success, code: stop?.code ?? 'ok', responderId: extra.responderId ?? null });
      return { kind, sourceId, target, command, success, stop, frames, ...extra };
    };

    if (destinationValue === null) {
      return finish(false, { deviceId: sourceId, code: 'bad-target', title: `목적지 ${target || '(빈칸)'} 은(는) IPv4 주소가 아님`, evidence: ['예: 192.168.0.12'] });
    }
    if (ownsAddress(world, sourceId, destinationValue) || (kind === 'web' && target === '127.0.0.1' && isHost(source))) {
      if (kind !== 'web') return finish(true, null, { responderId: sourceId });
      const web = source.services?.web;
      if (webAccepts(web, target)) {
        return finish(true, null, { responderId: sourceId, page: { title: web.title, body: web.body } });
      }
      const stop = {
        deviceId: sourceId,
        code: web ? (web.running === false ? 'service-off' : 'not-listening-address') : 'no-web-service',
        title: `${source.name}의 로컬 웹 서비스가 응답하지 않음`,
        evidence: ['이 장비 자신의 주소이며 TCP 80번에 응답하는 웹 서비스가 없음'],
      };
      pushStop(stop);
      return finish(false, stop, { responderId: sourceId });
    }
    if (isHost(source)) {
      if (!source.ip.address) {
        const stop = { deviceId: sourceId, code: 'no-ip', title: `${source.name} 에 IP 주소가 없음`, evidence: ['IP 주소가 없으면 패킷의 보내는 주소를 채울 수 없음'] };
        pushStop(stop);
        return finish(false, stop);
      }
      if (!deviceHasLink(world, sourceId)) {
        const portName = source.ports[0].name;
        const stop = { deviceId: sourceId, portName, code: 'no-link', title: `${source.name} 의 링크가 꺼져 있음`, evidence: [linkProblemText(world, sourceId, portName)] };
        pushStop(stop);
        return finish(false, stop);
      }
    }

    const route = lookupRoute(world, sourceId, destinationValue);
    if (!route) {
      const stop = explainForwardFailure(world, { atDeviceId: sourceId, failure: 'no-route', hops: [] }, target, 'request');
      pushStop(stop);
      return finish(false, stop);
    }
    const icmpSequence = kind === 'ping' ? (source.icmpSequence = (source.icmpSequence ?? 0) + 1) : null;
    const request = {
      sourceValue: parseIpv4(interfaceOn(world, sourceId, route.portName).address),
      ...(kind === 'web' ? { protocol: 'tcp', sourcePort: nextEphemeralPort(source), destinationPort: 80 } : ICMP_ECHO_PACKET),
    };
    const outbound = send(kind === 'web' ? 'tcp-syn' : 'icmp-echo', sourceId, destinationValue, request);
    // 응답은 받은 쪽이 본 주소로 돌아감. 공유기가 NAT 로 바꿨으면 공유기의 바깥 주소임
    const replyTo = outbound.flow.sourceValue;
    const replyPacket = replyPacketOf(outbound.flow);
    if (!outbound.delivered) {
      const stop = explainForwardFailure(world, outbound, formatIpv4(outbound.flow.destinationValue), 'request');
      pushStop(stop);
      // 경로가 없는 라우터는 출발지로 "도달할 수 없음"을 알려 줌
      if (outbound.failure === 'no-route' && outbound.atDeviceId !== sourceId) send('icmp-unreachable', outbound.atDeviceId, replyTo, { ...replyPacketOf(outbound.flow, true), sourceValue: null });
      return finish(false, stop);
    }
    const responderId = outbound.deviceId;
    const responder = world.devices[responderId];
    const web = responder.services?.web;
    if (kind === 'web' && !webAccepts(web, formatIpv4(outbound.flow.destinationValue))) {
      const stop = web && web.running !== false
        ? { deviceId: responderId, code: 'not-listening-address', title: 'TCP 80번이 이 주소에서 대기하지 않음', evidence: [`수신 주소: ${web.listenAddress}`, '목적지에서 TCP RST로 거부함'] }
        : web
        ? { deviceId: responderId, code: 'service-off', title: `${responder.name} 의 웹 서비스가 꺼져 있음`, evidence: [`TCP SYN 은 ${responder.name} (${target}) 까지 도착함. 네트워크 경로는 정상임`, '80번 포트에서 기다리는 웹 서비스가 없어서 TCP RST 로 연결을 거절함'] }
        : { deviceId: responderId, code: 'no-web-service', title: `${responder.name} 에는 웹 서비스가 없음`, evidence: [`TCP SYN 은 ${responder.name} (${target}) 까지 도착함`, '이 장비는 웹 서버가 아니라서 TCP RST 로 거절함'] };
      pushStop(stop);
      send('tcp-rst', responderId, replyTo, replyPacket);
      return finish(false, stop, { responderId });
    }
    const back = send(kind === 'web' ? 'tcp-syn-ack' : 'icmp-reply', responderId, replyTo, replyPacket);
    if (!back.delivered) {
      const stop = explainForwardFailure(world, back, formatIpv4(back.flow.destinationValue), 'reply');
      pushStop(stop);
      return finish(false, stop, { responderId });
    }
    if (kind === 'web') {
      // shortcut: 바로 앞에서 같은 길이 양방향으로 오간 것을 확인했으므로 나머지 세 프레임은 실패를 따로 보지 않음
      const body = `<html><head><title>${web.title}</title></head><body>${web.body}</body></html>`;
      send('tcp-ack', sourceId, destinationValue, request);
      send('http-get', sourceId, destinationValue, { ...request, payloadLength: requestLength, http: httpRequest });
      send('http-response', responderId, replyTo, { ...replyPacket, tcpAck: 1 + requestLength, payloadLength: body.length, http: { request: false, version: 'HTTP/1.1', code: 200, phrase: 'OK', contentType: 'text/html', title: web.title, bodyLength: body.length } });
      return finish(true, null, { responderId, page: { title: web.title, body: web.body } });
    }
    return finish(true, null, { responderId });
  }

  /* ---------- 6. DHCP ---------- */

  function leaseAddress(router, pool, host) {
    const reserved = pool.reservations?.[macToCisco(host.mac)];
    const leases = router.routerConfig.leases;
    const existing = leases.find(lease => lease.mac === host.mac && lease.poolName === pool.name);
    if (reserved) {
      if (existing) existing.address = reserved;
      else leases.push({ address: reserved, mac: host.mac, deviceId: host.id, poolName: pool.name });
      return reserved;
    }
    if (existing) return existing.address;
    const maskValue = parseIpv4(pool.mask);
    const networkValue = networkOf(parseIpv4(pool.network), maskValue);
    const broadcastValue = (networkValue | ~maskValue) >>> 0;
    const used = new Set([
      ...router.routerConfig.leases.map(lease => lease.address),
      ...Object.values(router.routerConfig.interfaces).map(item => item.address),
      pool.defaultRouter, pool.dnsServer, ...Object.values(pool.reservations ?? {}),
    ]);
    // 고정 IP 장비와 겹치지 않도록 큰 네트워크는 101번부터 나눠 줌 (실무의 excluded-address 를 미리 둔 셈임)
    const startOffset = broadcastValue - networkValue > 200 ? 101 : 1;
    for (let value = networkValue + startOffset; value < broadcastValue; value += 1) {
      const address = formatIpv4(value);
      if (used.has(address)) continue;
      router.routerConfig.leases.push({ address, mac: host.mac, deviceId: host.id, poolName: pool.name });
      return address;
    }
    return null;
  }

  // DHCP Discover 를 브로드캐스트해서 같은 VLAN 안의 라우터 DHCP 풀에서 주소를 받음. 못 받으면 169.254 자동 구성 주소를 씀
  function requestDhcpLease(world, hostId) {
    const host = world.devices[hostId];
    const portName = host.ports[0].name;
    host.ip = { ...emptyHostIp('dhcp'), linkSeen: deviceHasLink(world, hostId) };
    if (!host.ip.linkSeen) return { kind: 'no-link' };
    const segment = exploreSegment(world, hostId, portName);
    learnMac(world, segment.switchIngress, host.mac);
    for (const endpoint of segment.endpoints) {
      const router = world.devices[endpoint.deviceId];
      if (router.kind !== 'router') continue;
      const serverInterface = interfaceOn(world, endpoint.deviceId, endpoint.portName);
      if (!serverInterface) continue;
      const pool = router.routerConfig.dhcpPools.find(item =>
        parseIpv4(item.network) !== null && parseIpv4(item.mask) !== null &&
        isSameNetwork(parseIpv4(serverInterface.address), parseIpv4(item.network), parseIpv4(item.mask)));
      if (!pool) continue;
      const address = leaseAddress(router, pool, host);
      if (!address) continue;
      learnMac(world, exploreSegment(world, endpoint.deviceId, endpoint.portName).switchIngress, portMac(world, endpoint.deviceId, endpoint.portName));
      Object.assign(host.ip, { address, mask: pool.mask, gateway: pool.defaultRouter, dns: pool.dnsServer, dhcpServer: serverInterface.address });
      recordEvent(world, 'dhcp', { deviceId: hostId, success: true, address });
      return { kind: 'lease', address };
    }
    const macBytes = host.mac.split('-').map(part => parseInt(part, 16));
    const address = `169.254.${macBytes[4]}.${Math.min(254, Math.max(1, macBytes[5]))}`;
    Object.assign(host.ip, { address, mask: '255.255.0.0', apipa: true });
    recordEvent(world, 'dhcp', { deviceId: hostId, success: false, address });
    return { kind: 'apipa', address };
  }

  function releaseDhcpLease(world, hostId) {
    const host = world.devices[hostId];
    for (const device of Object.values(world.devices)) {
      if (device.kind === 'router') device.routerConfig.leases = device.routerConfig.leases.filter(lease => lease.mac !== host.mac);
    }
    host.ip = { ...emptyHostIp('dhcp'), linkSeen: true };
  }

  function restartPrinter(world, deviceId) {
    const device = world.devices[deviceId];
    const previousAddress = device.ip.address;
    if (device.ip.mode === 'dhcp') {
      releaseDhcpLease(world, deviceId);
      requestDhcpLease(world, deviceId);
    }
    device.arpCache = {};
    recordEvent(world, 'printer-restart', { deviceId, previousAddress, address: device.ip.address });
  }

  function testPrint(world, deviceId, target) {
    const destination = parseIpv4(target);
    if (destination === null) return { lines: ['사용법: test-print <프린터 IPv4 주소>'] };
    const result = pingOutcome(world, deviceId, destination, null, {
      protocol: 'tcp', sourcePort: nextEphemeralPort(world.devices[deviceId]), destinationPort: 9100, print: true,
    });
    const printer = result.success ? world.devices[result.responderId] : null;
    const success = Boolean(printer?.services?.print);
    recordEvent(world, 'test-print', { deviceId, target: formatIpv4(destination), printerId: printer?.id, success });
    return { lines: [success ? `테스트 페이지를 ${printer.name} (${target})에서 받았습니다.` : `${target} 에서 테스트 인쇄를 받지 못했습니다.`] };
  }

  // 링크, 포트 설정이 바뀐 뒤 따라 바뀌어야 하는 상태를 맞춤. 화면은 상태를 바꿀 때마다 이 함수를 부름
  //   1. 링크가 끊겼거나 VLAN 이 바뀐 포트에서 배운 MAC 항목을 지움
  //   2. DHCP 를 쓰는 PC 는 링크가 올라오면 주소를 다시 요청하고, 링크가 끊기면 주소를 잃음 (Windows 동작)
  /* ---------- 6-1. 스위치 이중화: EtherChannel(LACP), STP ---------- */

  // LACP 는 active 쪽이 먼저 말을 걸어야 묶임. passive 끼리는 아무도 시작하지 않아 묶이지 않음(I). on 과 LACP 를 섞으면 suspended(s)
  function computeEtherChannels(world) {
    const memberState = new Map();
    const channels = [];
    for (const device of Object.values(world.devices)) {
      if (device.kind !== 'switch') continue;
      const groups = new Map();
      for (const port of device.ports) {
        const group = device.switchConfig.ports[port.name].channelGroup;
        if (!group) continue;
        if (!groups.has(group.id)) groups.set(group.id, []);
        groups.get(group.id).push(port.name);
      }
      for (const [groupId, portNames] of groups) {
        const members = portNames.map(portName => {
          const mine = device.switchConfig.ports[portName].channelGroup.mode;
          const peer = isLinkUp(world, device.id, portName);
          let flag;
          if (!peer) flag = 'D';
          else {
            const peerDevice = world.devices[peer.deviceId];
            const peerMode = peerDevice.kind === 'switch' ? peerDevice.switchConfig.ports[peer.portName].channelGroup?.mode : null;
            if (!peerMode) flag = mine === 'on' ? 'P' : 'I';
            else if ((mine === 'on') !== (peerMode === 'on')) flag = 's';
            else if (mine === 'passive' && peerMode === 'passive') flag = 'I';
            else flag = 'P';
          }
          memberState.set(`${device.id}|${portName}`, { flag, group: groupId });
          return { portName, flag };
        });
        const mode = device.switchConfig.ports[portNames[0]].channelGroup.mode;
        channels.push({ switchId: device.id, group: groupId, protocol: mode === 'on' ? '-' : 'LACP', members, inUse: members.some(member => member.flag === 'P') });
      }
    }
    return { memberState, channels };
  }

  const compareBridgeId = (a, b) => a.priority - b.priority || (a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0);

  // Rapid PVST+ 의 역할 계산을 한 번에 함: 루트 브리지 → 각 스위치 루트 포트 → 구간마다 지정 포트 → 나머지는 대체(Altn, BLK)
  // shortcut: VLAN 마다 따로 계산하지 않고 VLAN 1 결과를 모든 VLAN 에 씀, VLAN 별 루트를 나누는 실습을 넣을 때 VLAN 별로 계산함
  function computeSpanningTree(world, etherChannels) {
    const switches = Object.values(world.devices).filter(device => device.kind === 'switch');
    const bridgeOf = {};
    const logicalPorts = {};
    for (const device of switches) {
      bridgeOf[device.id] = { priority: device.stpPriority + NATIVE_VLAN, mac: macToCisco(device.mac) };
      const ports = new Map();
      device.ports.forEach((port, index) => {
        const peer = isLinkUp(world, device.id, port.name);
        if (!peer) return;
        const member = etherChannels.memberState.get(`${device.id}|${port.name}`);
        if (member?.flag === 's') return;
        const bundled = member?.flag === 'P';
        const name = bundled ? `Po${member.group}` : port.name;
        const peerDevice = world.devices[peer.deviceId];
        let peerPort = null;
        if (peerDevice.kind === 'switch') {
          const peerMember = etherChannels.memberState.get(`${peer.deviceId}|${peer.portName}`);
          const peerIndex = peerDevice.ports.findIndex(item => item.name === peer.portName);
          peerPort = peerMember?.flag === 'P'
            ? { switchId: peer.deviceId, name: `Po${peerMember.group}`, number: 64 + peerMember.group }
            : { switchId: peer.deviceId, name: peer.portName, number: peerIndex + 1 };
        }
        if (!ports.has(name)) ports.set(name, { name, members: [], number: bundled ? 64 + member.group : index + 1, peer: peerPort });
        ports.get(name).members.push(port.name);
      });
      for (const logical of ports.values()) {
        if (logical.name.startsWith('Po')) logical.cost = logical.members.length >= 2 ? 12 : 19;
        else logical.cost = logical.name.startsWith('Gi') ? 4 : 19;
      }
      logicalPorts[device.id] = ports;
    }
    // 연결된 스위치 묶음마다 루트를 따로 정함
    const rootCost = {};
    const rootOf = {};
    const unvisited = new Set(switches.map(device => device.id));
    while (unvisited.size) {
      const component = [];
      const queue = [unvisited.values().next().value];
      unvisited.delete(queue[0]);
      while (queue.length) {
        const switchId = queue.shift();
        component.push(switchId);
        for (const logical of logicalPorts[switchId].values()) {
          if (logical.peer && unvisited.has(logical.peer.switchId)) {
            unvisited.delete(logical.peer.switchId);
            queue.push(logical.peer.switchId);
          }
        }
      }
      const rootId = component.reduce((best, switchId) => (compareBridgeId(bridgeOf[switchId], bridgeOf[best]) < 0 ? switchId : best));
      const done = new Set();
      rootCost[rootId] = 0;
      while (done.size < component.length) {
        const current = component.filter(switchId => !done.has(switchId) && rootCost[switchId] !== undefined)
          .sort((a, b) => rootCost[a] - rootCost[b] || compareBridgeId(bridgeOf[a], bridgeOf[b]))[0];
        if (current === undefined) break;
        done.add(current);
        for (const logical of logicalPorts[current].values()) {
          if (!logical.peer) continue;
          const peerLogical = logicalPorts[logical.peer.switchId].get(logical.peer.name);
          const candidate = rootCost[current] + peerLogical.cost;
          if (rootCost[logical.peer.switchId] === undefined || candidate < rootCost[logical.peer.switchId]) rootCost[logical.peer.switchId] = candidate;
        }
      }
      for (const switchId of component) rootOf[switchId] = rootId;
    }
    const result = { bySwitch: {}, portState: new Map() };
    for (const device of switches) {
      const isRoot = rootOf[device.id] === device.id;
      let rootPort = null;
      if (!isRoot) {
        const candidates = [...logicalPorts[device.id].values()].filter(logical => logical.peer).map(logical => ({
          logical,
          key: [rootCost[logical.peer.switchId] + logical.cost, bridgeOf[logical.peer.switchId], logical.peer.number, logical.number],
        }));
        candidates.sort((a, b) => a.key[0] - b.key[0] || compareBridgeId(a.key[1], b.key[1]) || a.key[2] - b.key[2] || a.key[3] - b.key[3]);
        rootPort = candidates[0]?.logical.name ?? null;
      }
      const ports = [...logicalPorts[device.id].values()].map(logical => {
        let role = 'Desg';
        if (logical.name === rootPort) role = 'Root';
        else if (logical.peer) {
          const mine = [rootCost[device.id], bridgeOf[device.id], logical.number];
          const theirs = [rootCost[logical.peer.switchId], bridgeOf[logical.peer.switchId], logical.peer.number];
          const iWin = mine[0] - theirs[0] || compareBridgeId(mine[1], theirs[1]) || mine[2] - theirs[2];
          if (iWin > 0) role = 'Altn';
        }
        const state = role === 'Altn' ? 'BLK' : 'FWD';
        for (const member of logical.members) result.portState.set(`${device.id}|${member}`, state);
        return { name: logical.name, members: logical.members, number: logical.number, cost: logical.cost, role, state, toSwitch: Boolean(logical.peer) };
      });
      result.bySwitch[device.id] = {
        bridge: bridgeOf[device.id], root: bridgeOf[rootOf[device.id]], rootId: rootOf[device.id], isRoot,
        rootCost: rootCost[device.id] ?? 0, rootPort, ports,
      };
    }
    for (const [key, member] of etherChannels.memberState) if (member.flag === 's') result.portState.set(key, 'BLK');
    return result;
  }

  function spanningTreeSignature(world) {
    const parts = Object.values(world.cables).map(cable => cable.ends.map(end => (end ? `${end.deviceId}.${end.portName}` : '-')).join('='));
    for (const device of Object.values(world.devices)) {
      if (device.kind === 'switch') {
        parts.push(`${device.id}:${device.stpPriority}`);
        for (const port of device.ports) {
          const config = device.switchConfig.ports[port.name];
          parts.push(`${config.shutdown ? 1 : 0}${config.speed}${config.duplex}${config.channelGroup ? `${config.channelGroup.id}${config.channelGroup.mode}` : ''}`);
        }
      }
      if (device.kind === 'ap' || device.kind === 'router') parts.push(`${device.id}:${device.powered ?? ''}:${Object.values(device.routerConfig?.interfaces ?? {}).map(item => (item.shutdown ? 1 : 0)).join('')}`);
    }
    return parts.join('|');
  }

  // 배선이나 설정이 바뀌었을 때만 다시 계산함. 포트 역할이 바뀌면 Rapid STP 처럼 배운 MAC 을 비움
  function ensureSpanningTree(world) {
    const signature = spanningTreeSignature(world);
    if (world.stp && signature === world.stpSignature) return;
    world.stpSignature = signature;
    // 계산 중에는 막힌 포트가 없다고 보고 링크만 셈
    world.stp = null;
    world.etherChannels = computeEtherChannels(world);
    const previous = world.previousPortState;
    world.stp = computeSpanningTree(world, world.etherChannels);
    const nextState = JSON.stringify([...world.stp.portState]);
    if (previous !== undefined && previous !== nextState) {
      for (const device of Object.values(world.devices)) if (device.kind === 'switch') device.switchConfig.macTable = [];
    }
    world.previousPortState = nextState;
  }

  const isStpBlocked = (world, deviceId, portName) => world.stp?.portState.get(`${deviceId}|${portName}`) === 'BLK';

  /* ---------- 6-2. PoE ---------- */

  // 먼저 전력을 받은 포트가 계속 받고, 새 장비는 남은 전력이 요구량보다 많을 때만 받음
  function updatePoe(world) {
    const poweredAps = new Set();
    for (const device of Object.values(world.devices)) {
      if (device.kind !== 'switch' || !device.poeBudget) continue;
      device.poeGrants = device.poeGrants.filter(grant => {
        const config = device.switchConfig.ports[grant.portName];
        const peer = linkPeer(world, device.id, grant.portName);
        return peer && peer.deviceId === grant.deviceId && config.poe !== 'never' && !config.shutdown;
      });
      const previousDenied = new Set(device.poeDenied);
      device.poeDenied = [];
      for (const port of device.ports) {
        const config = device.switchConfig.ports[port.name];
        if (config.poe === 'never' || config.shutdown) continue;
        const peer = linkPeer(world, device.id, port.name);
        const peerDevice = peer ? world.devices[peer.deviceId] : null;
        if (!peerDevice?.powerWatts || peerDevice.localPower) continue;
        if (device.poeGrants.some(grant => grant.portName === port.name)) continue;
        const used = device.poeGrants.reduce((sum, grant) => sum + grant.watts, 0);
        if (device.poeBudget - used >= peerDevice.powerWatts) {
          device.poeGrants.push({ portName: port.name, deviceId: peerDevice.id, watts: peerDevice.powerWatts });
          logMessage(world, device, `%ILPOWER-7-DETECT: Interface ${port.name}: Power Device detected: IEEE PD`);
        } else {
          device.poeDenied.push(port.name);
          if (!previousDenied.has(port.name)) logMessage(world, device, `%ILPOWER-5-ILPOWER_POWER_DENY: Interface ${port.name}: inline power denied. Reason: insufficient power`);
        }
      }
      for (const grant of device.poeGrants) poweredAps.add(grant.deviceId);
    }
    for (const device of Object.values(world.devices)) {
      if (device.kind === 'ap') device.powered = Boolean(device.localPower) || poweredAps.has(device.id);
    }
  }

  function poeStatus(world, switchId) {
    const device = world.devices[switchId];
    if (!device.poeBudget) return null;
    const used = device.poeGrants.reduce((sum, grant) => sum + grant.watts, 0);
    return { budget: device.poeBudget, used, remaining: device.poeBudget - used, grants: device.poeGrants.map(grant => ({ ...grant })), denied: [...device.poeDenied] };
  }

  /* ---------- 6-3. 시계, NTP, 로그(Syslog) ---------- */

  const deviceClock = (world, device, trueTime = world.time) => trueTime + device.clockOffset;
  const pad2 = number => String(number).padStart(2, '0');

  function clockParts(seconds) {
    const total = Math.floor(seconds);
    const day = 7 + Math.floor(total / 86400);
    const inDay = ((total % 86400) + 86400) % 86400;
    return { day, hh: pad2(Math.floor(inDay / 3600)), mm: pad2(Math.floor((inDay % 3600) / 60)), ss: pad2(inDay % 60) };
  }

  // IOS 로그 시각 앞의 * 는 "이 시계는 믿을 수 없음(동기화 안 됨)" 표시임
  function logTimestamp(entry) {
    const { day, hh, mm, ss } = clockParts(entry.deviceTime);
    return `${entry.synced ? '' : '*'}Dec ${String(day).padStart(2)} ${hh}:${mm}:${ss}.000`;
  }

  const formatLogLine = entry => `${logTimestamp(entry)}: ${entry.message}`;

  // 관리 주소에서 그 서버까지 실제 경로가 있고, 서버가 그 서비스를 하는지 봄
  function serviceReachable(world, deviceId, addressText, service) {
    const addressValue = parseIpv4(addressText);
    if (addressValue === null) return false;
    const result = forwardPacket(world, deviceId, addressValue, false);
    return result.delivered && Boolean(world.devices[result.deviceId].services?.[service]);
  }

  function logMessage(world, device, message, delaySeconds = 0) {
    const trueTime = world.time + delaySeconds;
    const entry = { trueTime, deviceTime: deviceClock(world, device, trueTime), synced: device.globalConfig.ntpSynced, message, hostName: device.hostName };
    device.logBuffer.push(entry);
    const host = device.globalConfig.loggingHost;
    if (host && serviceReachable(world, device.id, host, 'syslog')) world.syslog.push({ ...entry, fromAddress: device.management?.address ?? '' });
  }

  function updateNtp(world) {
    for (const device of Object.values(world.devices)) {
      const server = device.globalConfig.ntpServer;
      if (!server) {
        device.globalConfig.ntpSynced = false;
        continue;
      }
      const reachable = serviceReachable(world, device.id, server, 'ntp');
      if (reachable && !device.globalConfig.ntpSynced) {
        // shortcut: 실제 NTP 는 몇 분에 걸쳐 맞추지만 바로 맞춤, 동기화 과정을 보여 주는 실습을 넣을 때 단계를 나눔
        device.clockOffset = 0;
        device.globalConfig.ntpSynced = true;
        logMessage(world, device, `%NTP-5-PEERSYNC: NTP synced to peer ${server}`);
      } else if (!reachable && device.globalConfig.ntpSynced) {
        device.globalConfig.ntpSynced = false;
        logMessage(world, device, `%NTP-4-PEERUNREACH: Peer ${server} is unreachable`);
      }
    }
  }

  // 포트 상태가 바뀐 것을 찾아 장비 로그로 남김. 관리자가 끈 포트가 먼저, 그 때문에 내려간 반대편은 1초 뒤에 남음
  function logLinkChanges(world) {
    const snapshot = {};
    for (const device of Object.values(world.devices)) {
      if (device.kind !== 'switch' && device.kind !== 'router') continue;
      for (const port of device.ports) {
        snapshot[`${device.id}|${port.name}`] = isPortShutdown(world, device.id, port.name) ? 'admin' : isLinkUp(world, device.id, port.name) ? 'up' : 'down';
      }
    }
    const previous = world.linkSnapshot;
    world.linkSnapshot = snapshot;
    if (!previous) return;
    const changes = Object.entries(snapshot).filter(([key, state]) => previous[key] !== undefined && previous[key] !== state);
    changes.sort((a, b) => (a[1] === 'admin' ? 0 : 1) - (b[1] === 'admin' ? 0 : 1));
    for (const [key, state] of changes) {
      const [deviceId, portName] = key.split('|');
      const device = world.devices[deviceId];
      const longName = longInterfaceName(portName);
      if (state === 'admin') {
        logMessage(world, device, `%LINK-5-CHANGED: Interface ${longName}, changed state to administratively down`);
        logMessage(world, device, `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${longName}, changed state to down`);
      } else {
        logMessage(world, device, `%LINK-3-UPDOWN: Interface ${longName}, changed state to ${state}`, 1);
        logMessage(world, device, `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${longName}, changed state to ${state}`, 1);
      }
    }
  }

  /* ---------- 6-4. 이웃 장비 찾기 (CDP, LLDP) ---------- */

  const DISCOVERY_PLATFORM = { switch: 'WS-C2960', router: 'ISR4331', ap: 'AIR-AP2802' };
  const CDP_CAPABILITY = { switch: 'S I', router: 'R B S I', ap: 'T B I' };
  const LLDP_CAPABILITY = { switch: 'B', router: 'R', ap: 'W' };
  const shortCdpPort = portName => portName.replace(/^Fa/, 'Fas ').replace(/^Gi/, 'Gig ');

  function discoveryNeighbors(world, device, protocol) {
    if (!device.globalConfig[protocol]) return null;
    return device.ports.flatMap(port => {
      const peer = isLinkUp(world, device.id, port.name);
      if (!peer) return [];
      const peerDevice = world.devices[peer.deviceId];
      if (!DISCOVERY_PLATFORM[peerDevice.kind] || !peerDevice.globalConfig[protocol]) return [];
      return [{ localPort: port.name, peerDevice, peerPort: peer.portName }];
    });
  }

  function refreshNetworkState(world) {
    updatePoe(world);
    ensureSpanningTree(world);
    for (const device of Object.values(world.devices)) {
      if (device.kind === 'switch') {
        const switchConfig = device.switchConfig;
        switchConfig.macTable = switchConfig.macTable.filter(entry => {
          const portConfig = switchConfig.ports[entry.portName];
          if (!isLinkUp(world, device.id, entry.portName)) return false;
          return portConfig.mode === 'trunk' || portConfig.accessVlan === entry.vlan;
        });
      }
      if (isHost(device) && device.ip.mode === 'dhcp') {
        const linkUp = deviceHasLink(world, device.id);
        if (linkUp && !device.ip.linkSeen) requestDhcpLease(world, device.id);
        else if (!linkUp && device.ip.linkSeen) device.ip = emptyHostIp('dhcp');
      }
    }
    updateNtp(world);
    logLinkChanges(world);
  }

  /* ---------- 7. PC 명령 프롬프트 ---------- */

  function ipconfigLines(world, deviceId, showAll) {
    const device = world.devices[deviceId];
    const ip = device.ip;
    const lines = ['', 'Windows IP 구성', ''];
    if (showAll) lines.splice(2, 0, `   호스트 이름 . . . . . . . . : ${device.hostName}`);
    lines.push(device.wireless ? '무선 LAN 어댑터 Wi-Fi:' : '이더넷 어댑터 이더넷:', '');
    const detailLines = showAll ? [`   물리적 주소 . . . . . . . . : ${device.mac}`, `   DHCP 사용 . . . . . . . . . : ${ip.mode === 'dhcp' ? '예' : '아니요'}`] : [];
    if (!deviceHasLink(world, deviceId)) {
      lines.push('   미디어 상태 . . . . . . . . : 미디어 연결 끊김', ...detailLines);
      return lines;
    }
    lines.push(...detailLines);
    lines.push(
      `   ${ip.apipa ? '자동 구성 IPv4 주소 . . . . .' : 'IPv4 주소 . . . . . . . . .'} : ${ip.address || '(설정 안 됨)'}`,
      `   서브넷 마스크 . . . . . . . : ${ip.mask || '(설정 안 됨)'}`,
      `   기본 게이트웨이 . . . . . . : ${ip.gateway}`,
    );
    if (showAll) {
      if (ip.mode === 'dhcp' && ip.dhcpServer) lines.push(`   DHCP 서버 . . . . . . . . . : ${ip.dhcpServer}`);
      lines.push(`   DNS 서버. . . . . . . . . . : ${ip.dns}`);
    }
    return lines;
  }

  /* 회선 품질: 듀플렉스 불일치, 무선 채널 혼잡이 손실과 지연을 만듦 */

  // 2.4GHz 는 채널 간격이 5 미만이면 주파수가 겹침. 거리가 0 이면 같은 채널
  const CHANNEL_OVERLAP = [1, 0.75, 0.5, 0.25, 0.1];

  // 그 AP 채널에 겹치는 주변 AP 들의 사용량(공중 점유)을 더해 0~0.9 로 돌려줌
  function channelBusy(world, apId, channel = world.devices[apId].channel) {
    let busy = 0;
    for (const other of Object.values(world.devices)) {
      if (other.kind !== 'ap' || other.id === apId || !other.powered || !other.channel) continue;
      const distance = Math.abs(other.channel - channel);
      if (distance >= CHANNEL_OVERLAP.length) continue;
      busy += CHANNEL_OVERLAP[distance] * (other.load ?? 0) * ((other.signal ?? 50) / 100);
    }
    return Math.min(0.9, busy);
  }

  function crossingCable(world, crossing) {
    return findCableAt(world, crossing.from.deviceId, crossing.from.portName)?.cable ?? null;
  }

  function pathQuality(world, crossings) {
    let lossRate = 0;
    let extraMs = 0;
    for (const crossing of crossings) {
      const media = linkMedia(world, crossing.from.deviceId, crossing.from.portName);
      if (media.duplex && media.peerDuplex && media.duplex !== media.peerDuplex) {
        lossRate += 0.15;
        extraMs += 12;
      }
      if (crossingCable(world, crossing)?.wireless) {
        const apEnd = [crossing.from, crossing.to].find(end => world.devices[end.deviceId].kind === 'ap');
        const busy = apEnd ? channelBusy(world, apEnd.deviceId) : 0;
        lossRate += Math.max(0, busy - 0.1) * 0.3;
        extraMs += 1 + busy * 80;
      }
    }
    return { lossRate: Math.min(0.8, lossRate), extraMs };
  }

  const emptyCounters = () => ({ input: 0, output: 0, crc: 0, runts: 0, collisions: 0, lateCollisions: 0, clearedAt: null });
  const counterKey = (deviceId, portName) => `${deviceId}|${portName}`;
  function countersOf(world, deviceId, portName) {
    world.counters[counterKey(deviceId, portName)] ??= emptyCounters();
    return world.counters[counterKey(deviceId, portName)];
  }

  // 프레임이 지나간 구간마다 포트 카운터를 올림. 듀플렉스가 어긋난 구간은 full 쪽에 CRC/runt, half 쪽에 late collision 이 쌓임
  function countTraffic(world, crossings) {
    for (const crossing of crossings) {
      countersOf(world, crossing.from.deviceId, crossing.from.portName).output += 1;
      const receiver = countersOf(world, crossing.to.deviceId, crossing.to.portName);
      receiver.input += 1;
      const media = linkMedia(world, crossing.from.deviceId, crossing.from.portName);
      if (!media.duplex || media.duplex === media.peerDuplex) continue;
      const fullEnd = media.duplex === 'full' ? crossing.from : crossing.to;
      const halfEnd = media.duplex === 'full' ? crossing.to : crossing.from;
      const fullCounters = countersOf(world, fullEnd.deviceId, fullEnd.portName);
      fullCounters.crc += 2;
      fullCounters.runts += 1;
      const halfCounters = countersOf(world, halfEnd.deviceId, halfEnd.portName);
      halfCounters.collisions += 2;
      halfCounters.lateCollisions += 1;
    }
  }

  // Echo 하나를 실제로 보냄. 손실은 무작위 대신 황금비 수열로 정해서 같은 조작이면 같은 결과가 나옴
  function sendEcho(world, sourceId, destinationValue, options) {
    advanceCaptureClock(world, 1);
    const journal = { label: 'request', frames: [], crossings: [] };
    const outcome = pingOutcome(world, sourceId, destinationValue, journal, { ...ICMP_ECHO_PACKET, ...options });
    countTraffic(world, journal.crossings);
    let lost = false;
    let timeMs = 1;
    if (outcome.success) {
      const quality = pathQuality(world, journal.crossings);
      world.echoCounter += 1;
      lost = (world.echoCounter * 0.6180339887) % 1 < quality.lossRate;
      timeMs = Math.max(1, Math.round(1 + quality.extraMs * (0.6 + 0.8 * ((world.echoCounter * 0.7548776662) % 1))));
    }
    return { outcome, lost, timeMs, journal };
  }

  function rememberTrace(world, sourceId, target, command, frames) {
    world.lastTrace = { sourceId, target, command, frames, sequence: world.eventSequence + 1 };
  }

  // 같은 목적지로 Echo 를 count 번 보내고 통계를 냄. 첫 Echo 의 프레임 기록은 구성도의 "마지막 통신"이 됨
  function sendEchoes(world, sourceId, targetValue, count, command, options) {
    const echoes = [];
    for (let index = 0; index < count; index += 1) echoes.push(sendEcho(world, sourceId, targetValue, options));
    rememberTrace(world, sourceId, formatIpv4(targetValue), command, echoes[0].journal.frames);
    const answered = echoes.filter(echo => echo.outcome.success && !echo.lost);
    const times = answered.map(echo => echo.timeMs);
    return {
      echoes,
      outcome: echoes[0].outcome,
      received: answered.length,
      minMs: times.length ? Math.min(...times) : 0,
      maxMs: times.length ? Math.max(...times) : 0,
      avgMs: times.length ? Math.round(times.reduce((sum, value) => sum + value, 0) / times.length) : 0,
    };
  }

  function simulatePing(world, sourceId, targetText, count = 4, size = 32, dontFragment = false) {
    let targetValue = parseIpv4(targetText);
    let displayName = null;
    if (targetValue === null) {
      const resolved = resolveName(world, sourceId, targetText);
      if (!resolved.ok) {
        return { success: false, reason: 'bad-target', target: targetText, byName: true, sent: count, received: 0, lines: [`Ping 요청에서 ${targetText} 호스트를 찾을 수 없습니다. 이름을 확인하고 다시 시도하십시오.`] };
      }
      targetValue = parseIpv4(resolved.address);
      displayName = targetText;
    }
    const target = formatIpv4(targetValue);
    const result = sendEchoes(world, sourceId, targetValue, count, `ping ${dontFragment ? '-f ' : ''}${size === 32 ? '' : `-l ${size} `}${target}`, { ipLength: size + 28, dontFragment });
    const { outcome } = result;
    const replyLines = result.echoes.map(echo => {
      if (echo.outcome.success && !echo.lost) return `${target}의 응답: 바이트=${size} ${echo.timeMs <= 1 ? '시간<1ms' : `시간=${echo.timeMs}ms`} TTL=${echo.outcome.ttl}`;
      if (echo.outcome.reason === 'mtu') return `분할이 필요하지만 DF가 설정되어 있습니다. (다음 홉 MTU ${echo.outcome.mtu})`;
      if (echo.outcome.reason === 'unreachable') return `${echo.outcome.reporter}의 응답: 대상 호스트에 연결할 수 없습니다.`;
      if (LOCAL_FAILURE_REASONS.has(echo.outcome.reason)) return 'PING: 전송하지 못했습니다. 일반 오류입니다.';
      return '요청 시간이 만료되었습니다.';
    });
    // Windows 는 "연결할 수 없습니다" 응답도 받은 것으로 셈
    const receivedCount = outcome.reason === 'unreachable' ? count : result.received;
    const lossCount = count - receivedCount;
    const lines = [
      '',
      `Ping ${displayName ? `${displayName} [${target}]` : target} ${size}바이트 데이터 사용:`,
      ...replyLines,
      '',
      `${target}에 대한 Ping 통계:`,
      `    패킷: 보냄 = ${count}, 받음 = ${receivedCount}, 손실 = ${lossCount} (${Math.round((lossCount / count) * 100)}% 손실),`,
    ];
    if (result.received) lines.push('왕복 시간(밀리초):', `    최소 = ${result.minMs <= 1 ? 0 : result.minMs}ms, 최대 = ${result.maxMs <= 1 ? 0 : result.maxMs}ms, 평균 = ${result.avgMs <= 1 ? 0 : result.avgMs}ms`);
    return {
      success: outcome.success && result.received > 0, reason: outcome.reason, target, byName: Boolean(displayName), lines,
      sent: count, received: result.received, avgMs: result.avgMs, maxMs: result.maxMs,
    };
  }

  function simulateTracert(world, sourceId, targetText) {
    let targetValue = parseIpv4(targetText);
    let label = targetText;
    if (targetValue === null) {
      const resolved = resolveName(world, sourceId, targetText);
      if (!resolved.ok) return { success: false, target: targetText, lines: ['', `대상 시스템 이름 ${targetText}을(를) 확인할 수 없습니다.`] };
      targetValue = parseIpv4(resolved.address);
      label = `${targetText} [${resolved.address}]`;
    }
    const target = formatIpv4(targetValue);
    const pad = number => String(number).padStart(3, ' ');
    const okLine = (number, address) => `${pad(number)}    <1 ms    <1 ms    <1 ms  ${address}`;
    const timeoutLine = number => `${pad(number)}     *        *        *     요청 시간이 만료되었습니다.`;
    const lines = ['', '최대 30홉 이상의', `${label}(으)로 가는 경로 추적:`, ''];
    const outcome = pingOutcome(world, sourceId, targetValue);
    if (LOCAL_FAILURE_REASONS.has(outcome.reason)) {
      lines.push('  1     전송 실패. 일반 오류입니다.', '', '추적을 완료했습니다.');
      return { success: false, target, lines };
    }
    const journal = { label: 'request', frames: [], crossings: [] };
    const forward = forwardPacket(world, sourceId, targetValue, false, journal);
    rememberTrace(world, sourceId, target, `tracert ${target}`, journal.frames);
    forward.hops.forEach((hop, index) => {
      const canReport = [outcome.sourceAddressValue, outcome.translatedSourceValue]
        .some(value => value !== undefined && forwardPacket(world, hop.deviceId, value, false, null, { ...replyPacketOf(ICMP_ECHO_PACKET, true), sourceValue: null }).delivered);
      lines.push(canReport ? okLine(index + 1, hop.ingressAddress) : timeoutLine(index + 1));
    });
    const nextNumber = forward.hops.length + 1;
    if (outcome.success) lines.push(okLine(nextNumber, target));
    else if (outcome.reason === 'unreachable') lines.push(`${pad(nextNumber)}  ${outcome.reporter} 보고: 대상 호스트에 연결할 수 없습니다.`);
    // shortcut: 실제 tracert 는 30홉까지 기다리지만 3줄만 찍고 멈춤, 긴 경로 실습을 넣을 때 늘림
    else for (let offset = 0; offset < 3; offset += 1) lines.push(timeoutLine(nextNumber + offset));
    lines.push('', '추적을 완료했습니다.');
    return { success: outcome.success, target, lines };
  }

  const HOST_HELP_LINES = [
    '사용할 수 있는 명령',
    '  ipconfig              내 IP 주소, 서브넷 마스크, 기본 게이트웨이, 링크 상태를 봅니다.',
    '  ipconfig /all         위 내용과 물리적 주소(MAC), DHCP, DNS 서버까지 봅니다.',
    '  ipconfig /renew       DHCP 서버에게 주소를 다시 받습니다.',
    '  ipconfig /release     DHCP 로 받은 주소를 돌려줍니다.',
    '  ping [-n 횟수] [-f] [-l 바이트] <IP 또는 이름>   Echo 응답을 확인합니다. -f는 IPv4 분할 금지입니다.',
    '  tracert <IP 또는 이름> 목적지까지 거쳐 가는 라우터를 차례로 보여 줍니다.',
    '  nslookup <이름> [서버 IP]   DNS 서버에 이름을 물어봅니다.',
    '  test-print <프린터 IP>     가상 프린터에 테스트 페이지를 보냅니다.',
    '  ping -n 20 <IP>       ping 을 20 번 보냅니다 (손실률, 지연 비교용).',
    '  arp -a                ARP 표(이 PC 가 알아낸 IP 와 MAC 짝)를 봅니다.',
    '  arp -d                ARP 표를 지웁니다.',
    '  netsh wlan show networks mode=bssid   주변 Wi-Fi 의 신호, 채널을 봅니다 (무선 PC).',
    '  cls                   화면을 지웁니다.',
    '  방향키 위/아래        이전에 입력한 명령을 다시 불러옵니다.',
  ];

  function arpTableLines(world, deviceId) {
    const device = world.devices[deviceId];
    const entries = Object.entries(device.arpCache).sort((a, b) => parseIpv4(a[0]) - parseIpv4(b[0]));
    if (!device.ip.address) return ['ARP 항목이 없습니다.'];
    const broadcast = formatIpv4((networkOf(parseIpv4(device.ip.address), parseIpv4(device.ip.mask)) | ~parseIpv4(device.ip.mask)) >>> 0);
    return [
      '',
      `인터페이스: ${device.ip.address} --- 0x3`,
      '  인터넷 주소           물리적 주소           유형',
      ...entries.map(([address, mac]) => `  ${address.padEnd(22)}${mac.toLowerCase().padEnd(22)}동적`),
      `  ${broadcast.padEnd(22)}${'ff-ff-ff-ff-ff-ff'.padEnd(22)}정적`,
      `  ${'224.0.0.22'.padEnd(22)}${'01-00-5e-00-00-16'.padEnd(22)}정적`,
    ];
  }

  function wirelessSurveyLines(world, deviceId) {
    const aps = Object.values(world.devices).filter(device => device.kind === 'ap' && device.powered && device.channel)
      .sort((a, b) => (b.signal ?? 0) - (a.signal ?? 0));
    const lines = ['', '인터페이스 이름 : Wi-Fi', `현재 표시되는 네트워크는 ${aps.length}개입니다.`, ''];
    aps.forEach((ap, index) => {
      lines.push(
        `SSID ${index + 1} : ${ap.ssid}`,
        '    네트워크 종류            : 인프라',
        `    인증                     : ${ap.security ?? 'WPA2-개인'}`,
        `    BSSID 1                  : ${macToCisco(ap.mac).replace(/\./g, '').replace(/(..)(?=.)/g, '$1:')}`,
        `         신호                : ${ap.signal}%`,
        '         무선 유형           : 802.11n',
        '         밴드                : 2.4GHz',
        `         채널                : ${ap.channel}`,
        '',
      );
    });
    return lines;
  }

  // PC, 서버의 명령 하나를 실행함. animate 범위의 줄은 화면이 실제 ping 처럼 천천히 찍음
  function runHostCommand(world, deviceId, commandText) {
    const trimmed = String(commandText ?? '').trim();
    const [commandName = '', ...commandArguments] = trimmed.split(/\s+/);
    const command = commandName.toLowerCase();
    const option = commandArguments[0]?.toLowerCase() ?? '';
    const device = world.devices[deviceId];
    if (!command) return { lines: [] };
    if (command === 'help' || command === '도움말' || command === '?') return { lines: HOST_HELP_LINES };
    if (command === 'cls' || command === 'clear') return { lines: [], clear: true };
    if (command === 'ipconfig') {
      if (option === '/renew' || option === '/release') {
        recordEvent(world, 'ipconfig', { deviceId, option: option.slice(1) });
        if (device.ip.mode !== 'dhcp') return { lines: ['', 'Windows IP 구성', '', '이더넷 어댑터 이더넷에서 작업하는 동안 오류가 발생했습니다: 이 어댑터는 DHCP 를 쓰지 않고 수동(고정) IP 를 씁니다.'] };
        if (!deviceHasLink(world, deviceId)) return { lines: ['', 'Windows IP 구성', '', '미디어 연결이 끊어져 있으므로 이더넷 어댑터 이더넷에서 작업을 수행할 수 없습니다.'] };
        if (option === '/release') {
          releaseDhcpLease(world, deviceId);
          return { lines: ipconfigLines(world, deviceId, false) };
        }
        const result = requestDhcpLease(world, deviceId);
        const lines = ipconfigLines(world, deviceId, false);
        if (result.kind === 'apipa') lines.splice(3, 0, '이더넷 어댑터 이더넷의 DHCP 서버에 연결하는 동안 오류가 발생했습니다: 제한 시간이 만료되었습니다.', '');
        return { lines };
      }
      const showAll = option === '/all';
      recordEvent(world, 'ipconfig', { deviceId, option: showAll ? 'all' : null });
      return { lines: ipconfigLines(world, deviceId, showAll) };
    }
    if (command === 'ping') {
      // ping -n 20 192.168.10.1 처럼 보낼 횟수를 바꿀 수 있음 (Windows 와 같이 -n 앞뒤 어디든)
      const words = [...commandArguments];
      let count = 4;
      const countIndex = words.findIndex(word => word.toLowerCase() === '-n');
      if (countIndex !== -1) {
        count = Number(words[countIndex + 1]);
        if (!Number.isInteger(count) || count < 1 || count > 50) return { lines: ['-n 뒤에는 1 부터 50 사이의 횟수를 적으세요.    예) ping -n 20 192.168.10.1'] };
        words.splice(countIndex, 2);
      }
      if (!words[0]) return { lines: ['사용법: ping [-n 횟수] <IP주소 또는 이름>    예) ping 192.168.10.20, ping -n 20 192.168.10.1'] };
      const dfIndex = words.findIndex(word => word.toLowerCase() === '-f');
      const dontFragment = dfIndex !== -1;
      if (dontFragment) words.splice(dfIndex, 1);
      const sizeIndex = words.findIndex(word => word.toLowerCase() === '-l');
      const size = sizeIndex === -1 ? 32 : Number(words[sizeIndex + 1]);
      if (!Number.isInteger(size) || size < 0 || size > 1472) return { lines: ['-l에는 0~1472 바이트를 입력하세요.'] };
      if (sizeIndex !== -1) words.splice(sizeIndex, 2);
      if (words.length !== 1) return { lines: ['사용법: ping [-n 횟수] [-f] [-l 바이트] <IPv4 또는 이름>'] };
      const result = simulatePing(world, deviceId, words[0], count, size, dontFragment);
      recordEvent(world, 'ping', { deviceId, target: result.target, success: result.success, reason: result.reason, size, dontFragment, byName: result.byName, sent: result.sent, received: result.received, avgMs: result.avgMs, maxMs: result.maxMs });
      return { lines: result.lines, animateFrom: 2, animateTo: 1 + count };
    }
    if (command === 'arp') {
      if (option === '-d') {
        device.arpCache = {};
        recordEvent(world, 'arp', { deviceId, option: 'd' });
        return { lines: ['ARP 캐시의 항목을 모두 지웠습니다.'] };
      }
      if (option !== '-a' && option !== '-g') return { lines: ['사용법: arp -a (ARP 표 보기), arp -d (ARP 표 지우기)'] };
      recordEvent(world, 'arp', { deviceId, option: 'a', entries: Object.keys(device.arpCache) });
      return { lines: arpTableLines(world, deviceId) };
    }
    if (command === 'netsh') {
      const joined = commandArguments.join(' ').toLowerCase();
      if (!/^wlan\s+show\s+networks?(\s+mode=bssid)?$/.test(joined)) return { lines: ['사용법: netsh wlan show networks mode=bssid    (주변 Wi-Fi 와 채널을 봅니다)'] };
      if (!device.wireless) return { lines: ['무선 LAN 인터페이스가 시스템에 없습니다.', '(이 PC 는 유선 랜카드만 있습니다)'] };
      recordEvent(world, 'wlan-survey', { deviceId });
      return { lines: wirelessSurveyLines(world, deviceId) };
    }
    if (command === 'tracert') {
      if (!commandArguments[0]) return { lines: ['사용법: tracert <IP주소 또는 이름>    예) tracert 192.168.20.10'] };
      const result = simulateTracert(world, deviceId, commandArguments[0]);
      recordEvent(world, 'tracert', { deviceId, target: result.target, success: result.success });
      return { lines: result.lines, animateFrom: 4, animateTo: result.lines.length - 3 };
    }
    if (command === 'test-print') return testPrint(world, deviceId, commandArguments[0]);
    if (command === 'nslookup') {
      const [name, server] = commandArguments;
      if (!name || (server && parseIpv4(server) === null)) return { lines: ['사용법: nslookup <이름> [서버 IP]'] };
      const { result, lines } = nslookupLines(world, deviceId, name, server);
      recordEvent(world, 'nslookup', { deviceId, name: result.name, serverAddress: result.serverAddress, result: result.kind ?? 'ok', success: result.ok });
      return { lines };
    }
    return { lines: [`'${commandName}'은(는) 내부 또는 외부 명령, 실행할 수 있는 프로그램, 또는 배치 파일이 아닙니다.`, 'help 를 입력하면 사용할 수 있는 명령을 볼 수 있습니다.'] };
  }

  /* ---------- 8. 스위치, 라우터 CLI ---------- */

  const MODE_PROMPTS = { user: '>', enable: '#', config: '(config)#', 'config-if': '(config-if)#', 'config-vlan': '(config-vlan)#', 'dhcp-config': '(dhcp-config)#' };
  const MODE_NAMES = {
    user: '사용자 모드(>). 상태 보기만 됩니다. enable 로 관리자 모드에 들어가세요.',
    enable: '관리자 모드(#). show 명령과 configure terminal 을 쓸 수 있습니다.',
    config: '전역 설정 모드((config)#). 장비 전체 설정을 바꿉니다.',
    'config-if': '인터페이스 설정 모드((config-if)#). 고른 포트의 설정을 바꿉니다.',
    'config-vlan': 'VLAN 설정 모드((config-vlan)#). 고른 VLAN 의 이름을 정합니다.',
    'dhcp-config': 'DHCP 풀 설정 모드((dhcp-config)#). 나눠 줄 주소 범위와 게이트웨이, DNS 를 정합니다.',
  };
  const EXEC_MODES = ['user', 'enable'];
  const CONFIG_MODES = ['config', 'config-if', 'config-vlan', 'dhcp-config'];
  const ALL_MODES = [...EXEC_MODES, ...CONFIG_MODES];

  const createCliSession = () => ({ mode: 'user', interfaceName: null, interfaceRange: null, vlanId: null, poolName: null });
  const cliPrompt = (device, session) => `${device.hostName}${MODE_PROMPTS[session.mode]}`;
  const longInterfaceName = portName => portName.replace(/^Fa/, 'FastEthernet').replace(/^Gi/, 'GigabitEthernet');

  function cliFail(...lines) {
    const error = new Error(lines[0]);
    error.cliLines = lines;
    throw error;
  }

  function normalizeInterfaceName(device, text) {
    const match = /^([a-z-]+)(\d+\/\d+)$/i.exec(text);
    if (!match) return null;
    const typeText = match[1].toLowerCase();
    let prefix = null;
    if ('fastethernet'.startsWith(typeText)) prefix = 'Fa';
    else if ('gigabitethernet'.startsWith(typeText)) prefix = 'Gi';
    const portName = prefix ? `${prefix}${match[2]}` : null;
    return device.ports.some(port => port.name === portName) ? portName : null;
  }

  function parseVlanId(text) {
    const vlanId = /^\d{1,4}$/.test(text) ? Number(text) : NaN;
    return vlanId >= 1 && vlanId <= 4094 ? vlanId : null;
  }

  const defaultVlanName = vlanId => `VLAN${String(vlanId).padStart(4, '0')}`;

  function sortedPorts(device, portNames) {
    const order = new Map(device.ports.map((port, index) => [port.name, index]));
    return [...portNames].sort((a, b) => order.get(a) - order.get(b));
  }

  /* show 명령 출력 */

  function showIpInterfaceBrief(world, device) {
    const header = `${'Interface'.padEnd(23)}${'IP-Address'.padEnd(16)}OK? Method ${'Status'.padEnd(22)}Protocol`;
    const rows = device.ports.map(port => {
      const config = portConfigOf(device, port.name);
      const address = device.kind === 'router' && config.address ? config.address : 'unassigned';
      const method = address === 'unassigned' ? 'unset' : 'manual';
      const linkUp = Boolean(isLinkUp(world, device.id, port.name));
      const status = config.shutdown ? 'administratively down' : linkUp ? 'up' : 'down';
      return `${longInterfaceName(port.name).padEnd(23)}${address.padEnd(16)}YES ${method.padEnd(7)}${status.padEnd(22)}${linkUp ? 'up' : 'down'}`;
    });
    if (device.kind === 'switch' && device.management) {
      const up = managementVlanUp(world, device.id);
      rows.push(`${'Vlan1'.padEnd(23)}${device.management.address.padEnd(16)}YES manual ${(up ? 'up' : 'down').padEnd(22)}${up ? 'up' : 'down'}`);
    }
    return [header, ...rows];
  }

  function showIpRoute(world, device, args = []) {
    if (args.length) return showRouteEntry(world, device, args[0]);
    const entries = [];
    let gatewayLine = 'Gateway of last resort is not set';
    for (const item of layer3Interfaces(world, device.id)) {
      if (!isLinkUp(world, device.id, item.portName)) continue;
      const maskValue = parseIpv4(item.mask);
      const networkValue = networkOf(parseIpv4(item.address), maskValue);
      const longName = longInterfaceName(item.portName);
      entries.push({ sortKey: networkValue, order: 0, text: `C        ${formatIpv4(networkValue)}/${maskToPrefixLength(maskValue)} is directly connected, ${longName}` });
      entries.push({ sortKey: parseIpv4(item.address), order: 1, text: `L        ${item.address}/32 is directly connected, ${longName}` });
    }
    for (const route of device.routerConfig.staticRoutes) {
      const selected = lookupRoute(world, device.id, parseIpv4(route.network), maskToPrefixLength(parseIpv4(route.mask)));
      if (selected?.kind !== 'static' || selected.nextHop !== parseIpv4(route.nextHop) || selected.prefixLength !== maskToPrefixLength(parseIpv4(route.mask))) continue;
      const prefixLength = maskToPrefixLength(parseIpv4(route.mask));
      const isDefault = prefixLength === 0;
      if (isDefault) gatewayLine = `Gateway of last resort is ${route.nextHop} to network 0.0.0.0`;
      entries.push({ sortKey: parseIpv4(route.network), order: 2, text: `${isDefault ? 'S*' : 'S '}       ${route.network}/${prefixLength} [${route.distance ?? 1}/0] via ${route.nextHop}` });
    }
    entries.sort((a, b) => a.sortKey - b.sortKey || a.order - b.order);
    return ['Codes: L - local, C - connected, S - static, * - candidate default', '', gatewayLine, '', ...entries.map(entry => entry.text)];
  }

  function showMacAddressTable(device) {
    const portOrder = new Map(device.ports.map((port, index) => [port.name, index]));
    const entries = [...device.switchConfig.macTable].sort((a, b) => a.vlan - b.vlan || portOrder.get(a.portName) - portOrder.get(b.portName));
    return [
      '          Mac Address Table',
      '-------------------------------------------',
      '',
      'Vlan    Mac Address       Type        Ports',
      '----    -----------       --------    -----',
      ...entries.map(entry => `${String(entry.vlan).padStart(4)}    ${macToCisco(entry.mac)}    DYNAMIC     ${entry.portName}`),
      `Total Mac Addresses for this criterion: ${entries.length}`,
    ];
  }

  function showVlanBrief(device) {
    const { vlans, ports } = device.switchConfig;
    const lines = ['', 'VLAN Name                             Status    Ports', '---- -------------------------------- --------- -------------------------------'];
    for (const vlanId of Object.keys(vlans).map(Number).sort((a, b) => a - b)) {
      const memberPorts = device.ports.filter(port => ports[port.name].mode === 'access' && ports[port.name].accessVlan === vlanId).map(port => port.name);
      const chunks = [];
      for (let index = 0; index < memberPorts.length; index += 4) chunks.push(memberPorts.slice(index, index + 4).join(', '));
      lines.push(`${String(vlanId).padEnd(5)}${vlans[vlanId].padEnd(33)}active    ${chunks[0] ?? ''}`.trimEnd());
      for (const chunk of chunks.slice(1)) lines.push(`${' '.repeat(48)}${chunk}`);
    }
    return lines;
  }

  function showInterfacesTrunk(world, device) {
    const trunks = device.ports.filter(port => device.switchConfig.ports[port.name].mode === 'trunk' && isLinkUp(world, device.id, port.name));
    if (!trunks.length) return [''];
    const activeVlans = Object.keys(device.switchConfig.vlans).map(Number).sort((a, b) => a - b).join(',');
    return [
      '',
      'Port        Mode             Encapsulation  Status        Native vlan',
      ...trunks.map(port => `${port.name.padEnd(12)}on               802.1q         trunking      ${NATIVE_VLAN}`),
      '',
      'Port        Vlans allowed on trunk',
      ...trunks.map(port => `${port.name.padEnd(12)}1-4094`),
      '',
      'Port        Vlans allowed and active in management domain',
      ...trunks.map(port => `${port.name.padEnd(12)}${activeVlans}`),
    ];
  }

  function showInterfacesStatus(world, device) {
    const rows = device.ports.map(port => {
      const config = device.switchConfig.ports[port.name];
      const linkUp = Boolean(isLinkUp(world, device.id, port.name));
      const status = config.shutdown ? 'disabled' : linkUp ? 'connected' : 'notconnect';
      const vlanText = config.mode === 'trunk' ? 'trunk' : String(config.accessVlan);
      const media = linkUp ? linkMedia(world, device.id, port.name) : null;
      const duplexText = media ? `${media.auto ? 'a-' : ''}${media.duplex}` : config.duplex;
      const speedText = media ? `${media.auto ? 'a-' : ''}${media.speed}` : config.speed;
      return `${port.name.padEnd(10)}${config.description.slice(0, 18).padEnd(19)}${status.padEnd(13)}${vlanText.padEnd(11)}${duplexText.padStart(6)} ${speedText.padStart(6)} 10/100BaseTX`;
    });
    return [`${'Port'.padEnd(10)}${'Name'.padEnd(19)}${'Status'.padEnd(13)}${'Vlan'.padEnd(11)}${'Duplex'.padStart(6)} ${'Speed'.padStart(6)} Type`, ...rows];
  }

  function showIpDhcpBinding(device) {
    return [
      'Bindings from all pools not associated with VRF:',
      'IP address          Client-ID/              Lease expiration        Type',
      '                    Hardware address/',
      '                    User name',
      ...device.routerConfig.leases.map(lease => `${lease.address.padEnd(20)}${macToCisco(lease.mac).padEnd(24)}${'Infinite'.padEnd(24)}Automatic`),
    ];
  }

  function showRunningConfig(device) {
    const lines = ['Building configuration...', '', 'Current configuration:', '!', `hostname ${device.hostName}`, '!'];
    const global = device.globalConfig;
    if (!global.cdp) lines.push('no cdp run', '!');
    if (global.lldp) lines.push('lldp run', '!');
    if (device.kind === 'switch') {
      lines.push('spanning-tree mode rapid-pvst');
      if (device.stpPriority !== 32768) lines.push(`spanning-tree vlan 1 priority ${device.stpPriority}`);
      lines.push('!');
    }
    if (device.kind === 'router') {
      for (const pool of device.routerConfig.dhcpPools) {
        lines.push(`ip dhcp pool ${pool.name}`);
        if (pool.network) lines.push(` network ${pool.network} ${pool.mask}`);
        if (pool.defaultRouter) lines.push(` default-router ${pool.defaultRouter}`);
        if (pool.dnsServer) lines.push(` dns-server ${pool.dnsServer}`);
        lines.push('!');
      }
    }
    for (const port of device.ports) {
      const config = portConfigOf(device, port.name);
      lines.push(`interface ${longInterfaceName(port.name)}`);
      if (config.description) lines.push(` description ${config.description}`);
      if (device.kind === 'switch') {
        if (config.mode === 'trunk') lines.push(' switchport mode trunk');
        else if (config.accessVlan !== NATIVE_VLAN) lines.push(` switchport access vlan ${config.accessVlan}`, ' switchport mode access');
        if (config.speed !== 'auto') lines.push(` speed ${config.speed}`);
        if (config.duplex !== 'auto') lines.push(` duplex ${config.duplex}`);
        if (config.poe === 'never') lines.push(' power inline never');
        if (config.channelGroup) lines.push(` channel-group ${config.channelGroup.id} mode ${config.channelGroup.mode}`);
      } else {
        lines.push(config.address ? ` ip address ${config.address} ${config.mask}` : ' no ip address');
        if (config.natRole) lines.push(` ip nat ${config.natRole}`);
      }
      if (config.shutdown) lines.push(' shutdown');
      lines.push('!');
    }
    if (device.kind === 'switch' && device.management) lines.push('interface Vlan1', ` ip address ${device.management.address} ${device.management.mask}`, '!');
    if (device.kind === 'router') {
      for (const route of device.routerConfig.staticRoutes) lines.push(`ip route ${route.network} ${route.mask} ${route.nextHop}${(route.distance ?? 1) === 1 ? '' : ` ${route.distance}`}`);
      if (device.routerConfig.staticRoutes.length) lines.push('!');
      const nat = natOf(device);
      if (nat.overload) lines.push(`ip nat inside source list ${nat.overload.list} interface ${longInterfaceName(nat.overload.interface)} overload`);
      for (const entry of nat.statics) lines.push(`ip nat inside source static ${entry.local} ${entry.global}`);
      for (const [listId, entries] of Object.entries(device.routerConfig.accessLists)) {
        for (const entry of entries) lines.push(`access-list ${listId} ${entry.action} ${aclEntryText(entry)}`);
      }
      if (nat.overload || nat.statics.length || Object.keys(device.routerConfig.accessLists).length) lines.push('!');
    }
    if (global.loggingHost) lines.push(`logging host ${global.loggingHost}`);
    if (global.ntpServer) lines.push(`ntp server ${global.ntpServer}`);
    lines.push('end');
    return lines;
  }

  // show ip route <주소>: 그 주소에 실제로 쓰이는 경로 한 줄을 자세히 보여 줌 (최장 접두사 일치 결과)
  function showRouteEntry(world, device, addressText) {
    const addressValue = parseIpv4(addressText);
    if (addressValue === null) cliFail('% Invalid input detected.');
    const route = lookupRoute(world, device.id, addressValue);
    if (!route) return ['% Network not in table'];
    let networkValue;
    let prefixLength = route.prefixLength;
    if (route.kind === 'connected') {
      const item = layer3Interfaces(world, device.id).find(entry => entry.portName === route.portName);
      networkValue = networkOf(parseIpv4(item.address), parseIpv4(item.mask));
      return [`Routing entry for ${formatIpv4(networkValue)}/${prefixLength}`, '  Known via "connected", distance 0, metric 0 (connected, via interface)', '  Routing Descriptor Blocks:', `  * directly connected, via ${longInterfaceName(route.portName)}`, '      Route metric is 0, traffic share count is 1'];
    }
    networkValue = networkOf(addressValue, prefixLengthToMask(prefixLength));
    return [
      `Routing entry for ${formatIpv4(networkValue)}/${prefixLength}${prefixLength === 0 ? ', supernet' : ''}`,
      `  Known via "static", distance ${route.distance}, metric 0`,
      '  Routing Descriptor Blocks:',
      `  * ${formatIpv4(route.nextHop)}`,
      '      Route metric is 0, traffic share count is 1',
    ];
  }

  function showInterfaceDetail(world, device, portName) {
    const config = portConfigOf(device, portName);
    const linkUp = Boolean(isLinkUp(world, device.id, portName));
    const status = config.shutdown ? 'administratively down' : linkUp ? 'up' : 'down';
    const counters = countersOf(world, device.id, portName);
    const media = linkUp ? linkMedia(world, device.id, portName) : null;
    const isGigabit = portName.startsWith('Gi');
    const settingSpeed = device.kind === 'switch' ? config.speed : 'auto';
    const settingDuplex = device.kind === 'switch' ? config.duplex : 'auto';
    const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1);
    const mediaText = media
      ? `${capitalize(media.duplex)}-duplex, ${isGigabit && media.auto ? 1000 : media.speed}Mb/s`
      : `${settingDuplex === 'auto' ? 'Auto' : capitalize(settingDuplex)}-duplex, ${settingSpeed === 'auto' ? 'Auto-speed' : `${settingSpeed}Mb/s`}`;
    const portMacText = macToCisco(device.ports.find(port => port.name === portName).mac);
    const inputErrors = counters.crc + counters.runts;
    return [
      `${longInterfaceName(portName)} is ${status}, line protocol is ${linkUp ? 'up' : 'down'}${device.kind === 'switch' ? (linkUp ? ' (connected)' : ' (notconnect)') : ''}`,
      `  Hardware is ${isGigabit ? 'Gigabit Ethernet' : 'Fast Ethernet'}, address is ${portMacText} (bia ${portMacText})`,
      `  MTU ${config.mtu ?? 1500} bytes, BW ${isGigabit ? 1000000 : 100000} Kbit/sec, DLY ${isGigabit ? 10 : 100} usec,`,
      `  ${mediaText}, media type is ${isGigabit ? 'RJ45' : '10/100BaseTX'}`,
      `  Last clearing of "show interface" counters ${counters.clearedAt === null ? 'never' : `${pad2(Math.floor((world.time - counters.clearedAt) / 60))}:${pad2((world.time - counters.clearedAt) % 60)} ago`}`,
      `     ${counters.input} packets input, ${counters.input * 74} bytes, 0 no buffer`,
      `     ${counters.runts} runts, 0 giants, 0 throttles`,
      `     ${inputErrors} input errors, ${counters.crc} CRC, 0 frame, 0 overrun, 0 ignored`,
      `     ${counters.output} packets output, ${counters.output * 74} bytes, 0 underruns`,
      `     ${counters.lateCollisions} output errors, ${counters.collisions} collisions, 0 interface resets`,
      `     0 babbles, ${counters.lateCollisions} late collision, 0 deferred`,
    ];
  }

  function showCdpNeighbors(world, device) {
    const neighbors = discoveryNeighbors(world, device, 'cdp');
    if (!neighbors) return ['% CDP is not enabled'];
    return [
      'Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge',
      '                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone',
      '',
      'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID',
      ...neighbors.map((item, index) => `${item.peerDevice.hostName.padEnd(17)}${shortCdpPort(item.localPort).padEnd(18)}${String(170 - ((index * 7 + world.eventSequence) % 30)).padEnd(11)}${CDP_CAPABILITY[item.peerDevice.kind].padEnd(12)}${DISCOVERY_PLATFORM[item.peerDevice.kind].padEnd(10)}${shortCdpPort(item.peerPort)}`),
      '',
      `Total cdp entries displayed : ${neighbors.length}`,
    ];
  }

  function showLldpNeighbors(world, device) {
    const neighbors = discoveryNeighbors(world, device, 'lldp');
    if (!neighbors) return ['% LLDP is not enabled'];
    return [
      'Capability codes:',
      '    (R) Router, (B) Bridge, (T) Telephone, (C) DOCSIS Cable Device',
      '    (W) WLAN Access Point, (P) Repeater, (S) Station, (O) Other',
      '',
      'Device ID           Local Intf     Hold-time  Capability      Port ID',
      ...neighbors.map(item => `${item.peerDevice.hostName.padEnd(20)}${item.localPort.padEnd(15)}${'120'.padEnd(11)}${LLDP_CAPABILITY[item.peerDevice.kind].padEnd(16)}${item.peerPort}`),
      '',
      `Total entries displayed: ${neighbors.length}`,
    ];
  }

  function showPowerInline(world, device) {
    const status = poeStatus(world, device.id);
    if (!status) return ['% This switch does not support Power over Ethernet (PoE)', '  (PoE 를 지원하지 않는 스위치입니다)'];
    const watts = value => value.toFixed(1);
    const rows = device.ports.map(port => {
      const config = device.switchConfig.ports[port.name];
      const grant = status.grants.find(item => item.portName === port.name);
      const peer = linkPeer(world, device.id, port.name);
      const peerDevice = peer ? world.devices[peer.deviceId] : null;
      const oper = config.poe === 'never' ? 'off' : grant ? 'on' : status.denied.includes(port.name) ? 'power-deny' : 'off';
      const model = grant || oper === 'power-deny' ? peerDevice.model ?? 'Ieee PD' : 'n/a';
      const powerClass = grant || oper === 'power-deny' ? String(peerDevice.powerClass ?? 'n/a') : 'n/a';
      return `${port.name.padEnd(10)}${(config.poe === 'never' ? 'off' : 'auto').padEnd(7)}${oper.padEnd(11)}${watts(grant ? grant.watts : 0).padStart(5)}   ${model.padEnd(20)}${powerClass.padEnd(6)}30.0`;
    });
    return [
      'Module   Available     Used     Remaining',
      '          (Watts)     (Watts)    (Watts)',
      '------   ---------   --------   ---------',
      `1         ${watts(status.budget).padStart(7)}    ${watts(status.used).padStart(7)}     ${watts(status.remaining).padStart(7)}`,
      'Interface Admin  Oper       Power   Device              Class Max',
      '                            (Watts)',
      '--------- ------ ---------- ------- ------------------- ----- ----',
      ...rows,
    ];
  }

  function showSpanningTree(world, device) {
    ensureSpanningTree(world);
    const info = world.stp.bySwitch[device.id];
    const lines = ['', 'VLAN0001', '  Spanning tree enabled protocol rstp'];
    lines.push(`  Root ID    Priority    ${info.root.priority}`, `             Address     ${info.root.mac}`);
    if (info.isRoot) lines.push('             This bridge is the root');
    else {
      const rootPort = info.ports.find(port => port.name === info.rootPort);
      lines.push(`             Cost        ${info.rootCost}`, `             Port        ${rootPort.number} (${rootPort.name.startsWith('Po') ? `Port-channel${rootPort.name.slice(2)}` : longInterfaceName(rootPort.name)})`);
    }
    lines.push('             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec', '');
    lines.push(`  Bridge ID  Priority    ${info.bridge.priority}  (priority ${device.stpPriority} sys-id-ext 1)`, `             Address     ${info.bridge.mac}`);
    lines.push('             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec', '             Aging Time  300 sec', '');
    lines.push('Interface           Role Sts Cost      Prio.Nbr Type', '------------------- ---- --- --------- -------- --------------------------------');
    for (const port of info.ports) lines.push(`${port.name.padEnd(20)}${port.role} ${port.state} ${String(port.cost).padEnd(10)}128.${String(port.number).padEnd(5)}P2p`);
    return lines;
  }

  function showEtherchannelSummary(world, device) {
    ensureSpanningTree(world);
    const channels = world.etherChannels.channels.filter(channel => channel.switchId === device.id);
    return [
      'Flags:  D - down        P - bundled in port-channel',
      '        I - stand-alone s - suspended',
      '        H - Hot-standby (LACP only)',
      '        R - Layer3      S - Layer2',
      '        U - in use      N - not in use, no aggregation',
      '',
      `Number of channel-groups in use: ${channels.length}`,
      `Number of aggregators:           ${channels.length}`,
      '',
      'Group  Port-channel  Protocol    Ports',
      '------+-------------+-----------+-----------------------------------------------',
      ...channels.map(channel => `${String(channel.group).padEnd(7)}${`Po${channel.group}(${channel.inUse ? 'SU' : 'SD'})`.padEnd(14)}${channel.protocol.padEnd(12)}${channel.members.map(member => `${member.portName}(${member.flag})`).join('   ')}`),
    ];
  }

  const WEEKDAY = 'Mon';
  function showClock(world, device) {
    const { day, hh, mm, ss } = clockParts(deviceClock(world, device));
    return [`${device.globalConfig.ntpSynced ? '' : '*'}${hh}:${mm}:${ss}.000 KST ${WEEKDAY} Dec ${day} 2026`];
  }

  function showLogging(world, device) {
    const host = device.globalConfig.loggingHost;
    const count = device.logBuffer.length;
    const lines = [
      'Syslog logging: enabled (0 messages dropped, 0 flushes, 0 overruns, xml disabled, filtering disabled)',
      `    Console logging: level debugging, ${count} messages logged`,
      `    Buffer logging:  level debugging, ${count} messages logged`,
      `    Trap logging: level informational, ${count} message lines logged`,
    ];
    if (host) lines.push(`        Logging to ${host}  (udp port 514, audit disabled, link ${serviceReachable(world, device.id, host, 'syslog') ? 'up' : 'down'}), ${count} message lines logged`);
    lines.push('', 'Log Buffer (4096 bytes):', ...device.logBuffer.map(formatLogLine));
    return lines;
  }

  function showNtpStatus(world, device) {
    if (!device.globalConfig.ntpServer) return ['%NTP is not enabled.'];
    if (!device.globalConfig.ntpSynced) return ['Clock is unsynchronized, stratum 16, no reference clock', 'nominal freq is 250.0000 Hz, actual freq is 250.0000 Hz, precision is 2**18'];
    const { day, hh, mm, ss } = clockParts(world.time);
    return [
      `Clock is synchronized, stratum 2, reference is ${device.globalConfig.ntpServer}`,
      'nominal freq is 250.0000 Hz, actual freq is 250.0000 Hz, precision is 2**18',
      `reference time is ${hh}:${mm}:${ss}.000 KST ${WEEKDAY} Dec ${day} 2026`,
      'clock offset is 0.5120 msec, root delay is 1.02 msec',
    ];
  }

  function showNtpAssociations(world, device) {
    const server = device.globalConfig.ntpServer;
    if (!server) return ['%NTP is not enabled.'];
    const synced = device.globalConfig.ntpSynced;
    return [
      '  address         ref clock       st   when   poll reach  delay  offset   disp',
      `${synced ? '*~' : ' ~'}${server.padEnd(16)}${(synced ? '.GPS.' : '.INIT.').padEnd(16)}${(synced ? '1' : '16').padStart(2)}   ${synced ? '  12' : '   -'}     64   ${synced ? '377' : '  0'}  ${synced ? '1.024' : '0.000'}   ${synced ? '0.512' : '0.000'}  ${synced ? '0.94' : '15937.'}`,
      ' * sys.peer, # selected, + candidate, - outlyer, x falseticker, ~ configured',
    ];
  }

  function showIpArp(world, device) {
    const own = layer3Interfaces(world, device.id).map(item => ({ address: item.address, mac: portMac(world, device.id, item.portName), age: '-', portName: item.portName }));
    const learned = Object.entries(device.arpCache).map(([address, mac]) => ({ address, mac, age: '0', portName: lookupRoute(world, device.id, parseIpv4(address))?.portName ?? '' }));
    return [
      'Protocol  Address          Age (min)  Hardware Addr   Type   Interface',
      ...[...own, ...learned].sort((a, b) => parseIpv4(a.address) - parseIpv4(b.address))
        .map(entry => `Internet  ${entry.address.padEnd(17)}${entry.age.padStart(5)}      ${macToCisco(entry.mac)}  ARPA   ${longInterfaceName(entry.portName)}`),
    ];
  }

  // interface range fa0/7 - 8, fa0/1 같은 범위를 포트 이름 목록으로 바꿈
  function parseInterfaceRange(device, text) {
    const names = [];
    for (const part of text.replace(/\s+/g, '').split(',')) {
      const match = /^([a-z]+)(\d+)\/(\d+)(?:-(\d+))?$/i.exec(part);
      if (!match) return null;
      const first = Number(match[3]);
      const last = match[4] === undefined ? first : Number(match[4]);
      if (last < first) return null;
      for (let number = first; number <= last; number += 1) {
        const portName = normalizeInterfaceName(device, `${match[1]}${match[2]}/${number}`);
        if (!portName) return null;
        names.push(portName);
      }
    }
    return names.length ? names : null;
  }

  function routerPing(world, device, targetText) {
    const targetValue = parseIpv4(targetText);
    if (targetValue === null) cliFail('% Unrecognized host or address, or protocol not running.');
    const target = formatIpv4(targetValue);
    const result = sendEchoes(world, device.id, targetValue, 5, `ping ${target}`);
    const { outcome } = result;
    const marks = result.echoes.map(echo => (echo.outcome.success && !echo.lost ? '!' : echo.outcome.reason === 'unreachable' ? 'U' : '.')).join('');
    recordEvent(world, 'ping', { deviceId: device.id, target, success: result.received > 0, reason: outcome.reason, byName: false, sent: 5, received: result.received, avgMs: result.avgMs });
    return [
      'Type escape sequence to abort.',
      `Sending 5, 100-byte ICMP Echos to ${target}, timeout is 2 seconds:`,
      marks,
      `Success rate is ${result.received * 20} percent (${result.received}/5)${result.received ? `, round-trip min/avg/max = ${result.minMs}/${result.avgMs}/${result.maxMs} ms` : ''}`,
    ];
  }

  /* 명령 목록. words 는 줄여 써도 되는 단어, minArgs 는 뒤에 붙는 값 개수, usage 와 help 는 "?" 도움말에 보임 */

  const exitMode = ({ session }) => {
    session.interfaceRange = null;
    if (session.mode === 'config') session.mode = 'enable';
    else if (CONFIG_MODES.includes(session.mode)) session.mode = 'config';
    else if (session.mode === 'enable') session.mode = 'user';
  };

  function setPortShutdown(world, device, portName, shutdown) {
    const config = portConfigOf(device, portName);
    const longName = longInterfaceName(portName);
    if (config.shutdown === shutdown) return [];
    config.shutdown = shutdown;
    if (shutdown) return [`%LINK-5-CHANGED: Interface ${longName}, changed state to administratively down`, `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${longName}, changed state to down`];
    if (isLinkUp(world, device.id, portName)) return [`%LINK-3-UPDOWN: Interface ${longName}, changed state to up`, `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${longName}, changed state to up`];
    return [`%LINK-3-UPDOWN: Interface ${longName}, changed state to down`];
  }

  function parseAddressArgument(context, argIndex) {
    const value = parseIpv4(context.args[argIndex]);
    if (value === null) context.invalidAt(argIndex);
    return value;
  }

  function parseMaskArgument(context, argIndex) {
    const value = parseIpv4(context.args[argIndex]);
    if (value === null || maskToPrefixLength(value) === null) context.invalidAt(argIndex);
    return value;
  }

  // ACL 대상: any, host <주소>, <주소> [<와일드카드>] (와일드카드를 빼면 host 와 같음)
  function parseAclTarget(context, argIndex) {
    const word = (context.args[argIndex] ?? '').toLowerCase();
    if (!word) context.invalidAt(argIndex);
    if ('any'.startsWith(word) && word.length >= 2) return { any: true };
    if ('host'.startsWith(word) && word.length >= 2) {
      if (context.args.length <= argIndex + 1) cliFail('% Incomplete command.');
      return { network: formatIpv4(parseAddressArgument(context, argIndex + 1)), wildcard: '0.0.0.0' };
    }
    const addressValue = parseAddressArgument(context, argIndex);
    const wildcardValue = context.args.length > argIndex + 1 ? parseAddressArgument(context, argIndex + 1) : 0;
    // IOS 처럼 와일드카드로 가려지는 자리는 0 으로 맞춰 저장함
    return { network: formatIpv4((addressValue & ~wildcardValue) >>> 0), wildcard: formatIpv4(wildcardValue) };
  }

  const aclEntryText = entry => (entry.any ? 'any' : entry.wildcard === '0.0.0.0' ? entry.network : `${entry.network} ${entry.wildcard}`);

  function setNatOverload(context) {
    const [listText, interfaceWord, ...rest] = context.args;
    const listId = Number(listText);
    if (!Number.isInteger(listId) || listId < 1 || listId > 99) context.invalidAt(0);
    if (!'interface'.startsWith(interfaceWord.toLowerCase())) context.invalidAt(1, '  (이 실습실은 interface 방식 PAT 만 씁니다. 주소 풀은 이후 추가 예정입니다)');
    const portName = normalizeInterfaceName(context.device, rest[0] ?? '');
    if (!portName) context.invalidAt(2, `  (이 장비의 포트: ${context.device.ports.map(port => port.name).join(', ')})`);
    if (!(rest[1] ?? '').toLowerCase().startsWith('o')) cliFail('% Incomplete command.', '  (끝에 overload 를 붙여야 여러 PC 가 바깥 주소 하나를 같이 씁니다)');
    natOf(context.device).overload = { list: String(listId), interface: portName };
  }

  function showIpNatTranslations(device) {
    const nat = natOf(device);
    const lines = ['Pro  Inside global         Inside local          Outside local         Outside global'];
    for (const entry of nat.translations) {
      const outside = `${entry.outsideAddress}:${entry.outsidePort}`;
      lines.push(`${entry.protocol.padEnd(5)}${`${entry.insideGlobal}:${entry.globalPort}`.padEnd(22)}${`${entry.insideLocal}:${entry.localPort}`.padEnd(22)}${outside.padEnd(22)}${outside}`);
    }
    for (const entry of nat.statics) lines.push(`${'---'.padEnd(5)}${entry.global.padEnd(22)}${entry.local.padEnd(22)}${'---'.padEnd(22)}---`);
    if (lines.length === 1) lines.push('', '  (변환 줄이 아직 없습니다. 안쪽 PC 에서 바깥으로 ping 이나 웹 접속을 해 보세요)');
    return lines;
  }

  function showAccessLists(device) {
    const lines = [];
    for (const [listId, entries] of Object.entries(device.routerConfig.accessLists ?? {})) {
      lines.push(`Standard IP access list ${listId}`);
      entries.forEach((entry, index) => lines.push(`    ${(index + 1) * 10} ${entry.action} ${entry.any ? 'any' : entry.wildcard === '0.0.0.0' ? entry.network : `${entry.network}, wildcard bits ${entry.wildcard}`}`));
    }
    return lines;
  }

  const CLI_COMMANDS = [
    { words: ['enable'], modes: ['user'], help: '관리자 모드(#)로 들어갑니다.', run: ({ session }) => { session.mode = 'enable'; } },
    { words: ['disable'], modes: ['enable'], help: '사용자 모드(>)로 돌아갑니다.', run: ({ session }) => { session.mode = 'user'; } },
    {
      words: ['configure', 'terminal'], modes: ['enable'], help: '설정 모드로 들어갑니다. 줄여서 conf t.',
      run: ({ session }) => { session.mode = 'config'; return ['Enter configuration commands, one per line.  End with CNTL/Z.']; },
    },
    { words: ['exit'], modes: ALL_MODES, help: '한 단계 위 모드로 나갑니다.', run: exitMode },
    { words: ['end'], modes: CONFIG_MODES, help: '설정을 끝내고 관리자 모드(#)로 바로 나갑니다.', run: ({ session }) => { session.mode = 'enable'; session.interfaceRange = null; } },
    {
      words: ['interface'], minArgs: 1, usage: '<포트>', modes: ['config', 'config-if'], help: '설정할 포트를 고릅니다. 예: interface fa0/1, interface g0/0',
      run: context => {
        const portName = normalizeInterfaceName(context.device, context.args.join(''));
        if (!portName) context.invalidAt(0, `  (이 장비의 포트: ${context.device.ports.map(port => port.name).join(', ')})`);
        context.session.mode = 'config-if';
        context.session.interfaceName = portName;
        context.session.interfaceRange = null;
      },
    },
    {
      words: ['interface', 'range'], minArgs: 1, usage: '<포트 범위>', modes: ['config', 'config-if'], kinds: ['switch'], help: '여러 포트를 한 번에 고릅니다. 예: interface range fa0/7 - 8',
      run: context => {
        const portNames = parseInterfaceRange(context.device, context.args.join(''));
        if (!portNames) context.invalidAt(0, `  (예: interface range fa0/7 - 8. 이 장비의 포트: ${context.device.ports.map(port => port.name).join(', ')})`);
        context.session.mode = 'config-if';
        context.session.interfaceName = portNames[0];
        context.session.interfaceRange = portNames;
      },
    },
    { words: ['shutdown'], modes: ['config-if'], help: '이 포트를 끕니다. 링크가 내려갑니다.', run: ({ world, device, session }) => setPortShutdown(world, device, session.interfaceName, true) },
    { words: ['no', 'shutdown'], modes: ['config-if'], help: '이 포트를 켭니다.', run: ({ world, device, session }) => setPortShutdown(world, device, session.interfaceName, false) },
    {
      words: ['description'], minArgs: 1, usage: '<설명>', modes: ['config-if'], help: '포트에 메모를 붙입니다.',
      run: ({ device, session, args }) => { portConfigOf(device, session.interfaceName).description = args.join(' '); },
    },
    {
      words: ['ip', 'mtu'], minArgs: 1, usage: '<68~1500>', modes: ['config-if'], kinds: ['router'],
      help: 'IPv4 전송 MTU를 지정합니다.',
      run: ({ device, session, args, invalidAt }) => {
        const mtu = Number(args[0]);
        if (!Number.isInteger(mtu) || mtu < 68 || mtu > 1500) invalidAt(0);
        device.routerConfig.interfaces[session.interfaceName].mtu = mtu;
      },
    },
    {
      words: ['ip', 'address'], minArgs: 2, usage: '<IP> <마스크>', modes: ['config-if'], kinds: ['router'], help: '이 인터페이스에 IP 주소를 줍니다. 예: ip address 192.168.10.1 255.255.255.0',
      run: context => {
        const addressValue = parseAddressArgument(context, 0);
        const maskValue = parseMaskArgument(context, 1);
        const address = formatIpv4(addressValue);
        const mask = formatIpv4(maskValue);
        if (validateHostAddress(address, mask)) cliFail(`Bad mask /${maskToPrefixLength(maskValue)} for address ${address}`, '  (네트워크 주소나 브로드캐스트 주소는 인터페이스에 쓸 수 없습니다)');
        const { device, session } = context;
        for (const [otherName, other] of Object.entries(device.routerConfig.interfaces)) {
          if (otherName === session.interfaceName || !other.address) continue;
          const otherMaskValue = parseIpv4(other.mask);
          const overlapMask = Math.min(maskToPrefixLength(maskValue), maskToPrefixLength(otherMaskValue));
          if (isSameNetwork(addressValue, parseIpv4(other.address), prefixLengthToMask(overlapMask))) {
            cliFail(`% ${formatIpv4(networkOf(addressValue, maskValue))} overlaps with ${longInterfaceName(otherName)}`);
          }
        }
        Object.assign(device.routerConfig.interfaces[session.interfaceName], { address, mask });
      },
    },
    {
      words: ['no', 'ip', 'address'], modes: ['config-if'], kinds: ['router'], help: '이 인터페이스의 IP 주소를 지웁니다.',
      run: ({ device, session }) => { Object.assign(device.routerConfig.interfaces[session.interfaceName], { address: '', mask: '' }); },
    },
    {
      words: ['switchport', 'mode'], minArgs: 1, usage: 'access | trunk', modes: ['config-if'], kinds: ['switch'], help: 'PC 용 액세스 포트 또는 스위치 연결용 트렁크 포트로 정합니다.',
      run: context => {
        const choice = ['access', 'trunk'].find(word => word.startsWith(context.args[0].toLowerCase()));
        if (!choice) context.invalidAt(0);
        context.device.switchConfig.ports[context.session.interfaceName].mode = choice;
      },
    },
    {
      words: ['switchport', 'access', 'vlan'], minArgs: 1, usage: '<VLAN 번호>', modes: ['config-if'], kinds: ['switch'], help: '이 액세스 포트를 VLAN 에 넣습니다. 예: switchport access vlan 10',
      run: context => {
        const vlanId = parseVlanId(context.args[0]);
        if (vlanId === null) context.invalidAt(0);
        const { switchConfig } = context.device;
        const lines = [];
        if (!switchConfig.vlans[vlanId]) {
          switchConfig.vlans[vlanId] = defaultVlanName(vlanId);
          lines.push(`% Access VLAN does not exist. Creating vlan ${vlanId}`);
        }
        switchConfig.ports[context.session.interfaceName].accessVlan = vlanId;
        return lines;
      },
    },
    {
      words: ['vlan'], minArgs: 1, usage: '<VLAN 번호>', modes: ['config', 'config-vlan'], kinds: ['switch'], help: 'VLAN 을 만들거나 고릅니다. 예: vlan 10',
      run: context => {
        const vlanId = parseVlanId(context.args[0]);
        if (vlanId === null) context.invalidAt(0);
        context.device.switchConfig.vlans[vlanId] ??= defaultVlanName(vlanId);
        context.session.mode = 'config-vlan';
        context.session.vlanId = vlanId;
      },
    },
    {
      words: ['no', 'vlan'], minArgs: 1, usage: '<VLAN 번호>', modes: ['config'], kinds: ['switch'], help: 'VLAN 을 지웁니다. 그 VLAN 의 포트는 통신하지 못하게 됩니다.',
      run: context => {
        const vlanId = parseVlanId(context.args[0]);
        if (vlanId === null) context.invalidAt(0);
        if (vlanId === NATIVE_VLAN) cliFail('%Default VLAN 1 may not be deleted.');
        delete context.device.switchConfig.vlans[vlanId];
      },
    },
    {
      words: ['name'], minArgs: 1, usage: '<이름>', modes: ['config-vlan'], kinds: ['switch'], help: '지금 고른 VLAN 에 이름을 붙입니다. 예: name SALES',
      run: ({ device, session, args }) => {
        if (session.vlanId === NATIVE_VLAN) cliFail('%Default VLAN 1 may not have its name changed.');
        device.switchConfig.vlans[session.vlanId] = args.join(' ').slice(0, 32);
      },
    },
    {
      words: ['ip', 'route'], minArgs: 3, usage: '<목적지 네트워크> <마스크> <다음 홉> [관리 거리]', modes: ['config'], kinds: ['router'], help: '정적 경로를 넣습니다. 예: ip route 192.168.20.0 255.255.255.0 10.0.12.2',
      run: context => {
        const networkValue = parseAddressArgument(context, 0);
        const maskValue = parseMaskArgument(context, 1);
        const nextHopValue = parseAddressArgument(context, 2);
        if (networkOf(networkValue, maskValue) !== networkValue) cliFail('%Inconsistent address and mask', '  (목적지는 네트워크 주소로 적어야 합니다. 예: 192.168.20.0)');
        const distance = Number(context.args[3] ?? 1);
        if (!Number.isInteger(distance) || distance < 1 || distance > 254 || context.args.length > 4) context.invalidAt(3);
        const route = { network: formatIpv4(networkValue), mask: formatIpv4(maskValue), nextHop: formatIpv4(nextHopValue), distance };
        const routes = context.device.routerConfig.staticRoutes;
        const existing = routes.find(item => item.network === route.network && item.mask === route.mask && item.nextHop === route.nextHop);
        if (existing) existing.distance = distance;
        else routes.push(route);
      },
    },
    {
      words: ['no', 'ip', 'route'], minArgs: 3, usage: '<목적지 네트워크> <마스크> <다음 홉>', modes: ['config'], kinds: ['router'], help: '정적 경로를 지웁니다.',
      run: context => {
        const network = formatIpv4(parseAddressArgument(context, 0));
        const mask = formatIpv4(parseMaskArgument(context, 1));
        const nextHop = formatIpv4(parseAddressArgument(context, 2));
        const routes = context.device.routerConfig.staticRoutes;
        const remaining = routes.filter(item => !(item.network === network && item.mask === mask && item.nextHop === nextHop));
        if (remaining.length === routes.length) cliFail('%No matching route to delete');
        context.device.routerConfig.staticRoutes = remaining;
      },
    },
    {
      words: ['access-list'], minArgs: 2, usage: '<1~99> permit | deny <주소> [<와일드카드>] | any | host <주소>', modes: ['config'], kinds: ['router'],
      help: '표준 ACL 한 줄을 넣습니다. NAT 대상 고르기에 씁니다. 예: access-list 1 permit 192.168.0.0 0.0.0.255',
      run: context => {
        const listId = Number(context.args[0]);
        if (!Number.isInteger(listId) || listId < 1 || listId > 99) context.invalidAt(0, '  (이 실습실은 표준 ACL 1~99 만 씁니다)');
        const action = ['permit', 'deny'].find(word => word.startsWith(context.args[1].toLowerCase()));
        if (!action) context.invalidAt(1);
        const entry = parseAclTarget(context, 2);
        const entries = (context.device.routerConfig.accessLists ??= {})[listId] ??= [];
        entries.push({ action, ...entry });
      },
    },
    {
      words: ['no', 'access-list'], minArgs: 1, usage: '<1~99>', modes: ['config'], kinds: ['router'], help: 'ACL 번호 하나를 통째로 지웁니다.',
      run: context => { delete (context.device.routerConfig.accessLists ?? {})[Number(context.args[0])]; },
    },
    {
      words: ['ip', 'nat', 'inside'], modes: ['config-if'], kinds: ['router'], help: '이 인터페이스를 NAT 안쪽(사설 주소 쪽)으로 정합니다.',
      run: ({ device, session }) => { portConfigOf(device, session.interfaceName).natRole = 'inside'; },
    },
    {
      words: ['ip', 'nat', 'outside'], modes: ['config-if'], kinds: ['router'], help: '이 인터페이스를 NAT 바깥(인터넷 쪽)으로 정합니다.',
      run: ({ device, session }) => { portConfigOf(device, session.interfaceName).natRole = 'outside'; },
    },
    {
      words: ['no', 'ip', 'nat', 'inside'], modes: ['config-if'], kinds: ['router'], help: '이 인터페이스의 NAT 안쪽 표시를 지웁니다.',
      run: ({ device, session }) => { portConfigOf(device, session.interfaceName).natRole = ''; },
    },
    {
      words: ['no', 'ip', 'nat', 'outside'], modes: ['config-if'], kinds: ['router'], help: '이 인터페이스의 NAT 바깥 표시를 지웁니다.',
      run: ({ device, session }) => { portConfigOf(device, session.interfaceName).natRole = ''; },
    },
    {
      words: ['ip', 'nat', 'inside', 'source', 'list'], minArgs: 4, usage: '<ACL 번호> interface <바깥 포트> overload', modes: ['config'], kinds: ['router'],
      help: 'PAT: ACL 에 맞는 안쪽 주소를 바깥 포트 주소 하나로 바꿔 내보냅니다. 예: ip nat inside source list 1 interface g0/1 overload',
      run: context => setNatOverload(context),
    },
    {
      words: ['no', 'ip', 'nat', 'inside', 'source', 'list'], minArgs: 1, usage: '<ACL 번호> [interface <포트> overload]', modes: ['config'], kinds: ['router'], help: 'PAT 설정을 지웁니다.',
      run: ({ device }) => { natOf(device).overload = null; },
    },
    {
      words: ['ip', 'nat', 'inside', 'source', 'static'], minArgs: 2, usage: '<안쪽 주소> <바깥 주소>', modes: ['config'], kinds: ['router'],
      help: '정적 NAT: 안쪽 장비 하나를 바깥 주소 하나에 고정해서 묶습니다. 예: ip nat inside source static 192.168.0.50 203.0.113.20',
      run: context => {
        const local = formatIpv4(parseAddressArgument(context, 0));
        const global = formatIpv4(parseAddressArgument(context, 1));
        const nat = natOf(context.device);
        if (nat.statics.some(entry => entry.local === local || entry.global === global)) cliFail(`% ${local} 또는 ${global} 은(는) 이미 다른 정적 NAT 에 쓰고 있습니다.`);
        nat.statics.push({ local, global });
      },
    },
    {
      words: ['no', 'ip', 'nat', 'inside', 'source', 'static'], minArgs: 2, usage: '<안쪽 주소> <바깥 주소>', modes: ['config'], kinds: ['router'], help: '정적 NAT 한 줄을 지웁니다.',
      run: context => {
        const local = formatIpv4(parseAddressArgument(context, 0));
        const global = formatIpv4(parseAddressArgument(context, 1));
        const nat = natOf(context.device);
        const remaining = nat.statics.filter(entry => !(entry.local === local && entry.global === global));
        if (remaining.length === nat.statics.length) cliFail('%Translation not found');
        nat.statics = remaining;
      },
    },
    {
      words: ['ip', 'dhcp', 'pool'], minArgs: 1, usage: '<풀 이름>', modes: ['config'], kinds: ['router'], help: 'DHCP 로 나눠 줄 주소 묶음(풀)을 만들거나 고릅니다.',
      run: ({ device, session, args }) => {
        const pools = device.routerConfig.dhcpPools;
        if (!pools.some(pool => pool.name === args[0])) pools.push({ name: args[0], network: '', mask: '', defaultRouter: '', dnsServer: '' });
        session.mode = 'dhcp-config';
        session.poolName = args[0];
      },
    },
    {
      words: ['network'], minArgs: 2, usage: '<네트워크> <마스크>', modes: ['dhcp-config'], kinds: ['router'], help: '나눠 줄 주소 범위를 정합니다. 예: network 192.168.10.0 255.255.255.0',
      run: context => {
        const networkValue = parseAddressArgument(context, 0);
        const normalized = normalizeMask(context.args[1]);
        if (!normalized) context.invalidAt(1);
        const pool = context.device.routerConfig.dhcpPools.find(item => item.name === context.session.poolName);
        Object.assign(pool, { network: formatIpv4(networkOf(networkValue, parseIpv4(normalized.mask))), mask: normalized.mask });
      },
    },
    {
      words: ['default-router'], minArgs: 1, usage: '<게이트웨이 IP>', modes: ['dhcp-config'], kinds: ['router'], help: 'PC 에 알려 줄 기본 게이트웨이를 정합니다.',
      run: context => {
        const value = parseAddressArgument(context, 0);
        context.device.routerConfig.dhcpPools.find(item => item.name === context.session.poolName).defaultRouter = formatIpv4(value);
      },
    },
    {
      words: ['dns-server'], minArgs: 1, usage: '<DNS 서버 IP>', modes: ['dhcp-config'], kinds: ['router'], help: 'PC 에 알려 줄 DNS 서버를 정합니다.',
      run: context => {
        const value = parseAddressArgument(context, 0);
        context.device.routerConfig.dhcpPools.find(item => item.name === context.session.poolName).dnsServer = formatIpv4(value);
      },
    },
    { words: ['show', 'running-config'], modes: ['enable'], doAllowed: true, help: '지금 적용된 설정 전체를 봅니다.', run: ({ device }) => showRunningConfig(device) },
    { words: ['show', 'ip', 'interface', 'brief'], modes: EXEC_MODES, doAllowed: true, help: '포트별 IP 와 상태(up/down)를 한 줄씩 봅니다.', run: ({ world, device }) => showIpInterfaceBrief(world, device) },
    {
      words: ['reservation'], minArgs: 2, usage: '<MAC 주소> <예약 IP>', modes: ['dhcp-config'], kinds: ['router'],
      help: '실습용 명령입니다. 이 DHCP 풀에서 장비 MAC 한 개에 주소를 예약합니다.',
      run: ({ world, device, session, args }) => {
        const rawMac = args[0];
        if (!/^(?:[a-f0-9]{12}|(?:[a-f0-9]{2}[-:]){5}[a-f0-9]{2}|(?:[a-f0-9]{4}\.){2}[a-f0-9]{4})$/i.test(rawMac)) cliFail('% 올바른 MAC 주소를 입력하세요.');
        const mac = macToCisco(rawMac.replace(/[-:.]/g, ''));
        const pool = device.routerConfig.dhcpPools.find(item => item.name === session.poolName);
        const addressValue = parseIpv4(args[1]);
        const mask = parseIpv4(pool.mask);
        if (addressValue === null || mask === null || parseIpv4(pool.network) === null
            || !isSameNetwork(addressValue, parseIpv4(pool.network), mask) || validateHostAddress(args[1], pool.mask)) {
          cliFail('% DHCP 풀 안의 호스트 주소와 올바른 MAC 주소를 입력하세요.');
        }
        const address = formatIpv4(addressValue);
        const reservedByOther = Object.entries(pool.reservations ?? {}).some(([owner, ip]) => owner !== mac && ip === address);
        const inUse = Object.values(world.devices).some(item => macToCisco(item.mac) !== mac
          && layer3Interfaces(world, item.id).some(port => port.address === address));
        if (reservedByOther || inUse || [pool.defaultRouter, pool.dnsServer].includes(address) || device.routerConfig.leases.some(item => macToCisco(item.mac) !== mac && item.address === address)) {
          cliFail('% 다른 장비에서 사용 중인 주소입니다.');
        }
        pool.reservations ??= {};
        pool.reservations[mac] = address;
        return [`DHCP 예약: ${mac} → ${address}`];
      },
    },
    { words: ['show', 'ip', 'route'], modes: EXEC_MODES, kinds: ['router'], doAllowed: true, help: '라우팅 테이블을 봅니다.', run: ({ world, device, args }) => showIpRoute(world, device, args) },
    { words: ['show', 'ip', 'nat', 'translations'], modes: EXEC_MODES, kinds: ['router'], doAllowed: true, help: 'NAT 변환 표(안쪽 주소가 어떤 바깥 주소, 포트로 바뀌었는지)를 봅니다.', run: ({ device }) => showIpNatTranslations(device) },
    { words: ['show', 'access-lists'], modes: EXEC_MODES, kinds: ['router'], doAllowed: true, help: 'ACL 목록을 봅니다.', run: ({ device }) => showAccessLists(device) },
    {
      words: ['clear', 'ip', 'nat', 'translation'], minArgs: 1, usage: '*', modes: ['enable'], kinds: ['router'], doAllowed: true, help: '배운 NAT 변환 줄을 모두 지웁니다. 정적 NAT 는 남습니다.',
      run: context => { if (context.args[0] !== '*') context.invalidAt(0); natOf(context.device).translations = []; },
    },
    { words: ['show', 'ip', 'dhcp', 'pool'], modes: EXEC_MODES, kinds: ['router'], doAllowed: true, help: 'DHCP 풀과 임대 수를 확인합니다.', run: ({ device }) =>
      device.routerConfig.dhcpPools.flatMap(pool => [
        `Pool ${pool.name}: ${pool.network || '(network 미설정)'} ${pool.mask}`,
        `  Default router: ${pool.defaultRouter || '-'}  Leased: ${device.routerConfig.leases.filter(lease => lease.poolName === pool.name).length}`,
      ]) },
    { words: ['show', 'ip', 'dhcp', 'binding'], modes: EXEC_MODES, kinds: ['router'], doAllowed: true, help: 'DHCP 로 빌려준 주소 목록을 봅니다.', run: ({ device }) => showIpDhcpBinding(device) },
    {
      words: ['show', 'mac', 'address-table'], modes: EXEC_MODES, kinds: ['switch'], doAllowed: true, help: 'MAC 주소 테이블(어떤 MAC 이 어느 포트에 있는지)을 봅니다.',
      run: context => {
        context.eventDetail.macEntries = context.device.switchConfig.macTable.map(entry => ({ ...entry }));
        return showMacAddressTable(context.device);
      },
    },
    { words: ['show', 'vlan', 'brief'], modes: EXEC_MODES, kinds: ['switch'], doAllowed: true, help: 'VLAN 목록과 각 VLAN 에 속한 포트를 봅니다.', run: ({ device }) => showVlanBrief(device) },
    { words: ['show', 'interfaces', 'trunk'], modes: EXEC_MODES, kinds: ['switch'], doAllowed: true, help: '트렁크로 동작 중인 포트를 봅니다.', run: ({ world, device }) => showInterfacesTrunk(world, device) },
    { words: ['show', 'interfaces', 'status'], modes: EXEC_MODES, kinds: ['switch'], doAllowed: true, help: '포트별 연결 상태와 VLAN 을 봅니다.', run: ({ world, device }) => showInterfacesStatus(world, device) },
    {
      words: ['clear', 'mac', 'address-table', 'dynamic'], modes: ['enable'], kinds: ['switch'], doAllowed: true, help: '배운 MAC 주소를 모두 지웁니다.',
      run: ({ device }) => { device.switchConfig.macTable = []; },
    },
    {
      words: ['speed'], minArgs: 1, usage: '10 | 100 | auto', modes: ['config-if'], kinds: ['switch'], help: '포트 속도를 고정하거나 자동(auto)으로 둡니다.',
      run: context => {
        const choice = ['10', '100', 'auto'].find(word => word === context.args[0].toLowerCase());
        if (!choice) context.invalidAt(0);
        context.device.switchConfig.ports[context.session.interfaceName].speed = choice;
      },
    },
    {
      words: ['duplex'], minArgs: 1, usage: 'full | half | auto', modes: ['config-if'], kinds: ['switch'], help: '듀플렉스(전이중 full, 반이중 half)를 고정하거나 자동(auto)으로 둡니다.',
      run: context => {
        const choice = ['full', 'half', 'auto'].find(word => word.startsWith(context.args[0].toLowerCase()));
        if (!choice) context.invalidAt(0);
        context.device.switchConfig.ports[context.session.interfaceName].duplex = choice;
      },
    },
    {
      words: ['power', 'inline'], minArgs: 1, usage: 'auto | never', modes: ['config-if'], kinds: ['switch'], help: '이 포트로 PoE 전력을 줄지(auto) 말지(never) 정합니다.',
      run: context => {
        const choice = ['auto', 'never'].find(word => word.startsWith(context.args[0].toLowerCase()));
        if (!choice) context.invalidAt(0);
        if (!context.device.poeBudget) cliFail('% Power over Ethernet not supported on this interface');
        context.device.switchConfig.ports[context.session.interfaceName].poe = choice;
      },
    },
    {
      words: ['channel-group'], minArgs: 3, usage: '<번호> mode active | passive | on', modes: ['config-if'], kinds: ['switch'], help: '이 포트를 EtherChannel 묶음에 넣습니다. 예: channel-group 1 mode active',
      run: context => {
        const groupId = /^\d{1,2}$/.test(context.args[0]) ? Number(context.args[0]) : NaN;
        if (!(groupId >= 1 && groupId <= 48)) context.invalidAt(0);
        if (!'mode'.startsWith(context.args[1].toLowerCase())) context.invalidAt(1);
        const mode = ['active', 'passive', 'on'].find(word => word === context.args[2].toLowerCase() || (context.args[2].length > 1 && word.startsWith(context.args[2].toLowerCase())));
        if (!mode) context.invalidAt(2);
        const { device, session } = context;
        const existing = Object.values(device.switchConfig.ports).find(config => config.channelGroup?.id === groupId);
        const lines = [];
        if (existing && existing.channelGroup.mode !== mode && (existing.channelGroup.mode === 'on') !== (mode === 'on')) cliFail('Command rejected (Channel protocol mismatch for interface ' + session.interfaceName + ' in group ' + groupId + '): the interface can not be added to the channel group');
        if (!existing) lines.push(`Creating a port-channel interface Port-channel ${groupId}`);
        device.switchConfig.ports[session.interfaceName].channelGroup = { id: groupId, mode };
        return lines;
      },
    },
    { words: ['no', 'channel-group'], modes: ['config-if'], kinds: ['switch'], help: '이 포트를 EtherChannel 묶음에서 뺍니다.', run: ({ device, session }) => { device.switchConfig.ports[session.interfaceName].channelGroup = null; } },
    { words: ['cdp', 'run'], modes: ['config'], help: 'CDP(시스코 이웃 찾기)를 켭니다.', run: ({ device }) => { device.globalConfig.cdp = true; } },
    { words: ['no', 'cdp', 'run'], modes: ['config'], help: 'CDP 를 끕니다.', run: ({ device }) => { device.globalConfig.cdp = false; } },
    { words: ['lldp', 'run'], modes: ['config'], help: 'LLDP(표준 이웃 찾기)를 켭니다. 시스코 장비는 처음에 꺼져 있습니다.', run: ({ device }) => { device.globalConfig.lldp = true; } },
    { words: ['no', 'lldp', 'run'], modes: ['config'], help: 'LLDP 를 끕니다.', run: ({ device }) => { device.globalConfig.lldp = false; } },
    {
      words: ['ntp', 'server'], minArgs: 1, usage: '<NTP 서버 IP>', modes: ['config'], help: '시간을 맞출 NTP 서버를 정합니다. 예: ntp server 192.168.10.100',
      run: context => { context.device.globalConfig.ntpServer = formatIpv4(parseAddressArgument(context, 0)); context.device.globalConfig.ntpSynced = false; },
    },
    {
      words: ['no', 'ntp', 'server'], minArgs: 1, usage: '<NTP 서버 IP>', modes: ['config'], help: 'NTP 서버 설정을 지웁니다.',
      run: context => {
        const address = formatIpv4(parseAddressArgument(context, 0));
        if (context.device.globalConfig.ntpServer !== address) cliFail('%NTP: peer not configured');
        Object.assign(context.device.globalConfig, { ntpServer: '', ntpSynced: false });
      },
    },
    {
      words: ['logging', 'host'], minArgs: 1, usage: '<Syslog 서버 IP>', modes: ['config'], help: '로그를 중앙 Syslog 서버로도 보냅니다. 예: logging host 192.168.10.100',
      run: context => { context.device.globalConfig.loggingHost = formatIpv4(parseAddressArgument(context, 0)); },
    },
    {
      words: ['no', 'logging', 'host'], minArgs: 1, usage: '<Syslog 서버 IP>', modes: ['config'], help: '중앙 Syslog 서버로 보내지 않습니다.',
      run: context => { parseAddressArgument(context, 0); context.device.globalConfig.loggingHost = ''; },
    },
    {
      words: ['spanning-tree', 'vlan'], minArgs: 3, usage: '<VLAN> priority <숫자> | <VLAN> root primary', modes: ['config'], kinds: ['switch'], help: 'STP 브리지 우선순위를 바꿉니다. 낮을수록 루트가 됩니다. 예: spanning-tree vlan 1 root primary',
      run: context => {
        if (parseVlanId(context.args[0]) === null) context.invalidAt(0);
        const keyword = context.args[1].toLowerCase();
        const { world, device } = context;
        if ('priority'.startsWith(keyword) && keyword.length > 1) {
          const priority = Number(context.args[2]);
          if (!(Number.isInteger(priority) && priority >= 0 && priority <= 61440)) context.invalidAt(2);
          if (priority % 4096 !== 0) cliFail('% Bridge Priority must be in increments of 4096.', '% Allowed values are:', '  0     4096  8192  12288 16384 20480 24576 28672', '  32768 36864 40960 45056 49152 53248 57344 61440');
          device.stpPriority = priority;
          return [];
        }
        if ('root'.startsWith(keyword) && keyword.length > 1 && 'primary'.startsWith(context.args[2].toLowerCase())) {
          ensureSpanningTree(world);
          const info = world.stp.bySwitch[device.id];
          // IOS 처럼 24576 으로 내리고, 그래도 지금 루트보다 높으면 지금 루트보다 4096 낮게 정함
          let priority = 24576;
          if (!info.isRoot && info.root.priority - NATIVE_VLAN <= priority) priority = Math.max(0, info.root.priority - NATIVE_VLAN - 4096);
          device.stpPriority = info.isRoot ? Math.min(device.stpPriority, 24576) : priority;
          return [];
        }
        context.invalidAt(1);
        return [];
      },
    },
    {
      words: ['no', 'spanning-tree', 'vlan'], minArgs: 2, usage: '<VLAN> priority', modes: ['config'], kinds: ['switch'], help: 'STP 우선순위를 기본값(32768)으로 되돌립니다.',
      run: context => { if (parseVlanId(context.args[0]) === null) context.invalidAt(0); context.device.stpPriority = 32768; },
    },
    { words: ['spanning-tree', 'mode', 'rapid-pvst'], modes: ['config'], kinds: ['switch'], help: 'Rapid PVST+ 모드를 씁니다 (이 실습실 스위치는 처음부터 이 모드입니다).', run: () => [] },
    {
      words: ['show', 'interfaces'], minArgs: 1, usage: '<포트>', modes: EXEC_MODES, doAllowed: true, help: '포트 하나의 자세한 상태(속도, 듀플렉스, 오류 카운터)를 봅니다. 예: show interfaces fa0/8',
      run: context => {
        const portName = normalizeInterfaceName(context.device, context.args.join(''));
        if (!portName) context.invalidAt(0, `  (이 장비의 포트: ${context.device.ports.map(port => port.name).join(', ')})`);
        context.eventDetail.portName = portName;
        return showInterfaceDetail(context.world, context.device, portName);
      },
    },
    {
      words: ['show', 'cdp', 'neighbors'], modes: EXEC_MODES, doAllowed: true, help: 'CDP 로 찾은 이웃 장비(이름, 내 포트, 상대 포트)를 봅니다.',
      run: context => {
        context.eventDetail.neighborCount = discoveryNeighbors(context.world, context.device, 'cdp')?.length ?? 0;
        return showCdpNeighbors(context.world, context.device);
      },
    },
    {
      words: ['show', 'lldp', 'neighbors'], modes: EXEC_MODES, doAllowed: true, help: 'LLDP 로 찾은 이웃 장비를 봅니다.',
      run: context => {
        context.eventDetail.neighborCount = discoveryNeighbors(context.world, context.device, 'lldp')?.length ?? 0;
        return showLldpNeighbors(context.world, context.device);
      },
    },
    { words: ['show', 'power', 'inline'], modes: EXEC_MODES, kinds: ['switch'], doAllowed: true, help: 'PoE 전력 예산(전체, 사용 중, 남은 전력)과 포트별 공급 상태를 봅니다.', run: ({ world, device }) => showPowerInline(world, device) },
    { words: ['show', 'spanning-tree'], modes: EXEC_MODES, kinds: ['switch'], doAllowed: true, help: 'STP 루트 브리지와 포트별 역할(Root, Desg, Altn), 상태(FWD, BLK)를 봅니다.', run: ({ world, device }) => showSpanningTree(world, device) },
    { words: ['show', 'etherchannel', 'summary'], modes: EXEC_MODES, kinds: ['switch'], doAllowed: true, help: 'EtherChannel 묶음과 포트별 상태(P 묶임, D 꺼짐, I 혼자)를 봅니다.', run: ({ world, device }) => showEtherchannelSummary(world, device) },
    { words: ['show', 'clock'], modes: EXEC_MODES, doAllowed: true, help: '장비 시계를 봅니다. 앞에 * 가 붙으면 동기화되지 않은 시계입니다.', run: ({ world, device }) => showClock(world, device) },
    { words: ['show', 'logging'], modes: EXEC_MODES, doAllowed: true, help: '장비에 쌓인 로그와 Syslog 서버 전송 설정을 봅니다.', run: ({ world, device }) => showLogging(world, device) },
    { words: ['show', 'ntp', 'status'], modes: EXEC_MODES, doAllowed: true, help: 'NTP 로 시계가 맞춰졌는지(synchronized) 봅니다.', run: ({ world, device }) => showNtpStatus(world, device) },
    { words: ['show', 'ntp', 'associations'], modes: EXEC_MODES, doAllowed: true, help: '설정한 NTP 서버와의 연결 상태를 봅니다.', run: ({ world, device }) => showNtpAssociations(world, device) },
    { words: ['show', 'ip', 'arp'], modes: EXEC_MODES, kinds: ['router'], doAllowed: true, help: '라우터의 ARP 표(IP 와 MAC 짝)를 봅니다.', run: ({ world, device }) => showIpArp(world, device) },
    {
      words: ['clear', 'counters'], modes: ['enable'], doAllowed: true, help: '모든 포트의 오류, 패킷 카운터를 0 으로 돌립니다. 고친 뒤 새 오류만 보려고 씁니다.',
      run: ({ world, device }) => {
        for (const port of device.ports) world.counters[counterKey(device.id, port.name)] = { ...emptyCounters(), clearedAt: world.time };
        return ['Clear "show interface" counters on all interfaces [confirm]', ''];
      },
    },
    { words: ['ping'], minArgs: 1, usage: '<IP>', modes: EXEC_MODES, doAllowed: true, help: '장비에서 직접 ping 을 보냅니다. ! 는 성공, . 는 응답 없음, U 는 길 없음입니다.', run: ({ world, device, args }) => routerPing(world, device, args[0]) },
    { words: ['write', 'memory'], modes: ['enable'], doAllowed: true, help: '설정을 저장합니다 (재부팅해도 남게).', run: () => ['Building configuration...', '[OK]'] },
    { words: ['help'], modes: ALL_MODES, help: '지금 쓸 수 있는 명령을 봅니다. ? 를 입력해도 됩니다.', run: ({ device, session }) => cliHelpLines(device, session, []) },
  ];

  const allowedCommands = (device, mode, viaDo) =>
    CLI_COMMANDS.filter(spec => spec.modes.includes(mode) && (!spec.kinds || spec.kinds.includes(device.kind)) && (!viaDo || spec.doAllowed));

  function cliHelpLines(device, session, prefixTokens) {
    const matching = allowedCommands(device, session.mode, false).filter(spec =>
      prefixTokens.every((token, index) => spec.words[index]?.startsWith(token.toLowerCase())));
    // 한글은 고정폭 글꼴에서도 폭이 달라 열 맞춤이 깨지므로 명령과 설명을 두 줄로 나눔
    const rows = matching.flatMap(spec => [`  ${[...spec.words, spec.usage ?? ''].join(' ').trim()}`, `      ${spec.help}`]);
    return [`지금은 ${MODE_NAMES[session.mode]}`, ...(rows.length ? rows : ['  이 모드에서 그렇게 시작하는 명령은 없습니다.'])];
  }

  // IOS 처럼 각 단어를 앞부분만 적어도 알아듣고, 겹치면 Ambiguous, 모자라면 Incomplete 로 답함
  function resolveCommand(allowed, tokens) {
    let candidates = allowed;
    let consumed = 0;
    while (consumed < tokens.length) {
      const longer = candidates.filter(spec => spec.words.length > consumed);
      if (!longer.length) break;
      const token = tokens[consumed].toLowerCase();
      const matchingWords = [...new Set(longer.map(spec => spec.words[consumed]).filter(word => word.startsWith(token)))];
      const finished = candidates.filter(spec => spec.words.length === consumed);
      if (!matchingWords.length) {
        if (finished.length) break;
        return { error: 'invalid', position: consumed };
      }
      const chosenWord = matchingWords.length === 1 ? matchingWords[0] : matchingWords.find(word => word === token);
      if (!chosenWord) return { error: 'ambiguous', position: consumed };
      candidates = longer.filter(spec => spec.words[consumed] === chosenWord);
      consumed += 1;
    }
    const exact = candidates.filter(spec => spec.words.length === consumed);
    if (!exact.length) return { error: 'incomplete' };
    return { spec: exact[0], args: tokens.slice(consumed), argStart: consumed };
  }

  // CLI 한 줄을 실행하고 화면에 찍을 줄들(입력한 줄 포함)을 돌려줌
  function runCliCommand(world, deviceId, session, inputText) {
    const device = world.devices[deviceId];
    const prompt = cliPrompt(device, session);
    const text = String(inputText ?? '');
    const output = [`${prompt}${text}`];
    let tokens = [...text.matchAll(/\S+/g)].map(match => ({ text: match[0], offset: match.index }));
    if (!tokens.length) return output;
    if (text.trim().endsWith('?')) {
      const prefixTokens = text.trim().slice(0, -1).split(/\s+/).filter(Boolean);
      output.push(...cliHelpLines(device, session, prefixTokens));
      return output;
    }
    let mode = session.mode;
    let viaDo = false;
    if (CONFIG_MODES.includes(mode) && tokens[0].text.toLowerCase() === 'do') {
      tokens = tokens.slice(1);
      mode = 'enable';
      viaDo = true;
      if (!tokens.length) return [...output, '% Incomplete command.'];
    }
    const caretLine = tokenIndex => `${' '.repeat(prompt.length + tokens[tokenIndex].offset)}^`;
    const tokenTexts = tokens.map(token => token.text);
    let resolved = resolveCommand(allowedCommands(device, mode, viaDo), tokenTexts);
    // IOS 처럼 하위 설정 모드에서 전역 설정 명령(interface, vlan 등)을 치면 전역 모드로 나가서 실행함
    if (resolved.error && !viaDo && CONFIG_MODES.includes(mode) && mode !== 'config') {
      const globalResolved = resolveCommand(allowedCommands(device, 'config', false), tokenTexts);
      if (!globalResolved.error) {
        session.mode = 'config';
        resolved = globalResolved;
      }
    }
    if (resolved.error === 'invalid') return [...output, caretLine(resolved.position), "% Invalid input detected at '^' marker.", '  (? 를 입력하면 지금 쓸 수 있는 명령이 보입니다)'];
    if (resolved.error === 'ambiguous') return [...output, `% Ambiguous command:  "${text.trim()}"`, '  (줄임말이 여러 명령과 겹칩니다. 몇 글자 더 적어 주세요)'];
    if (resolved.error === 'incomplete') return [...output, '% Incomplete command.'];
    const { spec, args, argStart } = resolved;
    if (args.length < (spec.minArgs ?? 0)) return [...output, '% Incomplete command.', `  (사용법: ${[...spec.words, spec.usage ?? ''].join(' ').trim()})`];
    const context = {
      world, device, session, args, eventDetail: {},
      invalidAt: (argIndex, ...extraLines) => cliFail(caretLine(argStart + argIndex), "% Invalid input detected at '^' marker.", ...extraLines),
    };
    try {
      // interface range 로 고른 포트가 여러 개면 포트 설정 명령을 포트마다 한 번씩 실행함
      const range = session.interfaceRange;
      const perPort = mode === 'config-if' && range && !viaDo && spec.modes.includes('config-if') && !['exit', 'end', 'help', 'interface'].includes(spec.words[0]);
      if (perPort) {
        for (const portName of range) {
          session.interfaceName = portName;
          output.push(...(spec.run(context) ?? []));
        }
        session.interfaceName = range[0];
      } else {
        output.push(...(spec.run(context) ?? []));
      }
    } catch (error) {
      if (!error.cliLines) throw error;
      return [...output, ...error.cliLines];
    }
    recordEvent(world, 'cli', { deviceId, command: spec.words.join(' '), args: [...args], ...context.eventDetail });
    return output;
  }

  /* ---------- 9. 실습 진행 판정 ---------- */

  function createSetupApi(world) {
    return {
      plug(cableId, endIndex, deviceId, portName) {
        const result = plugCable(world, cableId, endIndex, deviceId, portName);
        if (!result.ok) throw new Error(`실습 초기 설정 오류: ${result.message}`);
      },
      unplug(cableId, endIndex) { unplugCable(world, cableId, endIndex); },
      setIp(deviceId, address, mask, options = {}) { setStaticIp(world, deviceId, address, mask, options.gateway ?? '', options.dns ?? ''); },
      setDhcp(deviceId) { setDhcpMode(world, deviceId); },
      configureInterface(routerId, portName, address, mask) {
        Object.assign(world.devices[routerId].routerConfig.interfaces[portName], { address, mask, shutdown: false });
      },
      addStaticRoute(routerId, network, mask, nextHop, distance = 1) { world.devices[routerId].routerConfig.staticRoutes.push({ network, mask, nextHop, distance }); },
      addDhcpPool(routerId, pool) {
        world.devices[routerId].routerConfig.dhcpPools.push({ network: '', mask: '', defaultRouter: '', dnsServer: '', ...pool });
      },
      createVlan(switchId, vlanId, name) { world.devices[switchId].switchConfig.vlans[vlanId] = name; },
      setSwitchPort(switchId, portName, settings) { Object.assign(world.devices[switchId].switchConfig.ports[portName], settings); },
      setRouterInterface(routerId, portName, settings) { Object.assign(world.devices[routerId].routerConfig.interfaces[portName], settings); },
      removeStaticRoute(routerId, network, mask) {
        const config = world.devices[routerId].routerConfig;
        config.staticRoutes = config.staticRoutes.filter(route => !(route.network === network && route.mask === mask));
      },
      setStpPriority(switchId, priority) { world.devices[switchId].stpPriority = priority; },
      // cdp, lldp, ntpServer, loggingHost 같은 장비 전체 설정
      setGlobal(deviceId, settings) { Object.assign(world.devices[deviceId].globalConfig, settings); },
      setClockOffset(deviceId, seconds) { world.devices[deviceId].clockOffset = seconds; },
      setDevice(deviceId, settings) { Object.assign(world.devices[deviceId], settings); },
      // 실습 시작 전에 이미 있었던 사건 로그를 넣음. 그 장비의 (틀린) 시계로 시각이 찍히고, 중앙 Syslog 에도 그대로 감
      addLog(deviceId, secondsAgo, message) {
        const device = world.devices[deviceId];
        const trueTime = world.time - secondsAgo;
        const entry = { trueTime, deviceTime: deviceClock(world, device, trueTime), synced: device.globalConfig.ntpSynced, message, hostName: device.hostName };
        device.logBuffer.push(entry);
        if (device.globalConfig.loggingHost) world.syslog.push({ ...entry, fromAddress: device.management?.address ?? '' });
      },
      setDocumentation(linkId, ends) { Object.assign(world.documentation.find(link => link.id === linkId), { ends: ends.map(end => ({ ...end })) }); },
    };
  }

  function createCheckContext(world, enteredSequence) {
    const ipOf = deviceId => ({ ...world.devices[deviceId].ip });
    const switchLinkOf = deviceId => {
      for (const port of world.devices[deviceId].ports) {
        const peer = isLinkUp(world, deviceId, port.name);
        if (peer && world.devices[peer.deviceId].kind === 'switch') return { deviceId: peer.deviceId, portName: peer.portName };
      }
      return null;
    };
    const eventsSinceStep = type => world.events.filter(event => event.type === type && event.sequence > enteredSequence);
    return {
      switchLinkOf,
      switchPortOf: deviceId => switchLinkOf(deviceId)?.portName ?? null,
      hasIp(deviceId, address, mask) {
        const ip = world.devices[deviceId].ip;
        return ip.address === address && ip.mask === mask;
      },
      ipOf,
      dhcpReservation: (routerId, poolName, deviceId) => world.devices[routerId].routerConfig.dhcpPools
        .find(pool => pool.name === poolName)?.reservations?.[macToCisco(world.devices[deviceId].mac)],
      inSameNetwork(deviceIdA, deviceIdB) {
        const ipA = ipOf(deviceIdA);
        const ipB = ipOf(deviceIdB);
        const addressA = parseIpv4(ipA.address);
        const addressB = parseIpv4(ipB.address);
        return isSameNetwork(addressA, addressB, parseIpv4(ipA.mask)) && isSameNetwork(addressB, addressA, parseIpv4(ipB.mask));
      },
      isUsableHost(deviceId) {
        const ip = ipOf(deviceId);
        return validateHostAddress(ip.address, ip.mask) === '';
      },
      hostOnRouterNetwork(hostId) {
        const host = world.devices[hostId];
        const peer = isLinkUp(world, hostId, host.ports[0].name);
        if (!peer || world.devices[peer.deviceId].kind !== 'router' || !host.ip.address) return false;
        const routerInterface = interfaceOn(world, peer.deviceId, peer.portName);
        return Boolean(routerInterface) && isSameNetwork(parseIpv4(host.ip.address), parseIpv4(routerInterface.address), parseIpv4(routerInterface.mask));
      },
      switchPortConfig(switchId, portName) {
        return portName ? { ...world.devices[switchId].switchConfig.ports[portName] } : {};
      },
      vlanExists: (switchId, vlanId) => Boolean(world.devices[switchId].switchConfig.vlans[vlanId]),
      linksBetween(deviceIdA, deviceIdB) {
        const links = [];
        for (const cable of Object.values(world.cables)) {
          const [endA, endB] = cable.ends;
          if (!endA || !endB) continue;
          const ordered = endA.deviceId === deviceIdA && endB.deviceId === deviceIdB ? [endA, endB]
            : endB.deviceId === deviceIdA && endA.deviceId === deviceIdB ? [endB, endA] : null;
          if (ordered && isLinkUp(world, ordered[0].deviceId, ordered[0].portName)) links.push({ portA: ordered[0].portName, portB: ordered[1].portName });
        }
        return links;
      },
      macOf: deviceId => world.devices[deviceId].mac,
      hasRoute: (routerId, addressText) => Boolean(lookupRoute(world, routerId, parseIpv4(addressText))),
      eventsSinceStep,
      eventsOfType: type => world.events.filter(event => event.type === type),
      capture: () => world.capture ?? null,
      linuxShell: deviceId => world.linux?.[deviceId] ?? null,
      hostNameOf: deviceId => world.devices[deviceId]?.hostName ?? null,
      configOfRouterPort: (routerId, portName) => ({ ...world.devices[routerId].routerConfig.interfaces[portName] }),
      listenAddress: deviceId => world.devices[deviceId]?.services?.web?.listenAddress ?? '0.0.0.0',
      webServiceRunning: deviceId => Boolean(world.devices[deviceId]?.services?.web) && world.devices[deviceId].services.web.running !== false,
      hiddenFault: () => world.hiddenFault ?? null,
      cliSinceStep: (deviceIds, commands) => eventsSinceStep('cli').some(event => deviceIds.includes(event.deviceId) && commands.includes(event.command)),
      cliEventsSinceStep: (deviceIds, command) => eventsSinceStep('cli').filter(event => deviceIds.includes(event.deviceId) && event.command === command),
      linkUp: (deviceId, portName) => Boolean(isLinkUp(world, deviceId, portName)),
      portShutdown: (deviceId, portName) => isPortShutdown(world, deviceId, portName),
      peerOf: (deviceId, portName) => linkPeer(world, deviceId, portName),
      mediaOf: (deviceId, portName) => linkMedia(world, deviceId, portName),
      countersOf: (deviceId, portName) => ({ ...countersOf(world, deviceId, portName) }),
      stpOf(switchId) {
        ensureSpanningTree(world);
        return world.stp.bySwitch[switchId];
      },
      stpRole(switchId, portName) {
        ensureSpanningTree(world);
        const port = world.stp.bySwitch[switchId]?.ports.find(item => item.name === portName || item.members.includes(portName));
        return port ? `${port.role} ${port.state}` : null;
      },
      etherChannel(switchId, group) {
        ensureSpanningTree(world);
        return world.etherChannels.channels.find(channel => channel.switchId === switchId && channel.group === group) ?? null;
      },
      poeOf: switchId => poeStatus(world, switchId),
      powered: deviceId => Boolean(world.devices[deviceId].powered),
      arpCacheOf: deviceId => ({ ...world.devices[deviceId].arpCache }),
      lastTrace: () => world.lastTrace,
      apChannel: apId => world.devices[apId].channel,
      channelBusy: (apId, channel) => channelBusy(world, apId, channel),
      ntpSynced: deviceId => world.devices[deviceId].globalConfig.ntpSynced,
      globalOf: deviceId => ({ ...world.devices[deviceId].globalConfig }),
      syslog: () => world.syslog.map(entry => ({ ...entry })),
      documentationMatches(linkId) {
        const link = world.documentation.find(item => item.id === linkId);
        const [endA, endB] = link.ends;
        const peer = linkPeer(world, endA.deviceId, endA.portName);
        return Boolean(peer) && peer.deviceId === endB.deviceId && peer.portName === endB.portName;
      },
      routeFor(routerId, addressText) {
        const route = lookupRoute(world, routerId, parseIpv4(addressText));
        return route ? { ...route, nextHop: formatIpv4(route.nextHop) } : null;
      },
      staticRoutesOf: routerId => world.devices[routerId].routerConfig.staticRoutes.map(route => ({ ...route })),
      stpPriorityOf: switchId => world.devices[switchId].stpPriority,
      // 자유 실습실 판정용: 웹 서비스 상태('on', 'off', 'none')와 한쪽이라도 빠진 랜선 수
      webServiceOf(deviceId) {
        const web = world.devices[deviceId]?.services?.web;
        return !web ? 'none' : web.running === false ? 'off' : 'on';
      },
      natRoleOf: (routerId, portName) => natRoleOf(world.devices[routerId], portName),
      natOverload: routerId => natOf(world.devices[routerId])?.overload ?? null,
      // PAT 가 켜져 있고 그 ACL 이 이 주소를 고르는지
      natPermits(routerId, addressText) {
        const device = world.devices[routerId];
        const overload = natOf(device)?.overload;
        return Boolean(overload) && aclPermits(device, overload.list, parseIpv4(addressText));
      },
      natTranslations: routerId => natOf(world.devices[routerId])?.translations ?? [],
      unpluggedCableCount: () => Object.values(world.cables).filter(cable => !cable.wireless && cable.ends.some(end => !end)).length,
    };
  }

  // 예상 문제 단계는 check 가 없으면 "그 단계에서 정답을 골랐는지"로 판정함
  // 예상하기 문제(acceptAny)는 무엇을 골라도 기록만 하고 넘어감. 다음 단계에서 직접 확인함
  function stepCheckOf(step) {
    return step.check ?? (context => context.eventsSinceStep('quiz').some(event => event.stepId === step.id && (event.correct || step.quiz.acceptAny)));
  }

  function runStepCheck(step, world, enteredSequence) {
    try {
      return Boolean(stepCheckOf(step)(createCheckContext(world, enteredSequence)));
    } catch (error) {
      console.error(`단계 판정 오류 (${step.id})`, error);
      return false;
    }
  }

  function resolveText(value, world, enteredSequence) {
    return typeof value === 'function' ? value(createCheckContext(world, enteredSequence)) : value;
  }

  function createProgress(world) {
    return { stepIndex: 0, enteredSequence: world.eventSequence, hintLevel: 0, lastCompletedIndex: null };
  }

  // 실제 상태를 보고 진행 단계를 앞으로 옮기거나, 끝낸 live 단계의 조건이 깨졌으면 그 단계로 되돌림
  function advanceProgress(lab, world, progress) {
    const steps = lab.steps;
    const result = { regressed: false, finishedNow: false };
    // 실습을 다 끝낸 뒤에는 자유롭게 바꿔 보도록 진행 상태를 고정함
    if (progress.stepIndex >= steps.length) return result;
    for (let index = 0; index < progress.stepIndex; index += 1) {
      if (steps[index].live && !runStepCheck(steps[index], world, progress.enteredSequence)) {
        Object.assign(progress, { stepIndex: index, enteredSequence: world.eventSequence, hintLevel: 0, lastCompletedIndex: null });
        result.regressed = true;
        break;
      }
    }
    while (progress.stepIndex < steps.length && runStepCheck(steps[progress.stepIndex], world, progress.enteredSequence)) {
      progress.lastCompletedIndex = progress.stepIndex;
      progress.stepIndex += 1;
      progress.hintLevel = 0;
      const nextStep = steps[progress.stepIndex];
      if (nextStep?.onEnter) {
        nextStep.onEnter(createSetupApi(world));
        refreshNetworkState(world);
      }
      progress.enteredSequence = world.eventSequence;
    }
    result.finishedNow = progress.stepIndex >= steps.length;
    return result;
  }

  function quizOptions(step, world, enteredSequence) {
    return resolveText(step.quiz.options, world, enteredSequence).map(String);
  }

  function answerQuiz(world, step, enteredSequence, optionText) {
    const correctAnswer = String(resolveText(step.quiz.answer, world, enteredSequence));
    const correct = optionText === correctAnswer;
    recordEvent(world, 'quiz', { stepId: step.id, answer: optionText, correct });
    return correct;
  }

  // 구성도 탭을 볼 때 남기는 기록: 지금 보이는 "마지막 통신"이 언제 것이고 어떤 프레임이 있었는지
  function diagramViewDetail(world) {
    const frames = world.lastTrace?.frames ?? [];
    return {
      traceAt: world.lastTrace?.sequence ?? 0,
      traceKinds: [...new Set(frames.map(frame => frame.kind))],
      unansweredArp: frames.some(frame => frame.kind === 'arp-request' && !frame.answered),
    };
  }

  function startLabWorld(lab) {
    const world = createWorld(lab.topology);
    lab.setup(createSetupApi(world));
    refreshNetworkState(world);
    return world;
  }

  /* ---------- 10. 자체 점검 ---------- */

  // 엔진 핵심 판정이 기대대로인지 확인함. 실패하면 console.assert 가 콘솔에 남김
  function runSelfChecks(topologies) {
    console.assert(parseIpv4('192.168.10.10') !== null && parseIpv4('256.1.1.1') === null && parseIpv4('1.2.3') === null, 'parseIpv4');
    console.assert(normalizeMask('/24')?.mask === '255.255.255.0' && normalizeMask('24')?.prefixLength === 24, 'normalizeMask prefix');
    console.assert(normalizeMask('255.0.255.0') === null && normalizeMask('255.255.255.128')?.prefixLength === 25, 'normalizeMask dotted');
    console.assert(validateHostAddress('192.168.10.0', '/24') !== '' && validateHostAddress('192.168.10.255', '/24') !== '', 'network and broadcast rejected');
    console.assert(macToCisco('00-1A-2B-3C-4D-0B') === '001a.2b3c.4d0b', 'macToCisco');

    // 스위치 하나 (실습 1~4)
    const switchWorld = createWorld(topologies.classroom);
    const switchApi = createSetupApi(switchWorld);
    switchApi.setIp('pcA', '192.168.10.10', '255.255.255.0');
    switchApi.setIp('pcB', '192.168.10.20', '255.255.255.0');
    console.assert(simulatePing(switchWorld, 'pcA', '192.168.10.20').reason === 'no-link', 'ping without cable');
    switchApi.plug('cable1', 0, 'pcA', 'eth0');
    switchApi.plug('cable1', 1, 'sw1', 'Fa0/5');
    switchApi.plug('cable2', 0, 'pcB', 'eth0');
    console.assert(simulatePing(switchWorld, 'pcA', '192.168.10.20').reason === 'no-reply', 'ping with one cable end missing');
    switchApi.plug('cable2', 1, 'sw1', 'Fa0/8');
    console.assert(simulatePing(switchWorld, 'pcA', '192.168.10.20').success, 'ping on any switch ports');
    console.assert(switchWorld.devices.sw1.switchConfig.macTable.length === 2, 'mac learned from ping');
    switchApi.setIp('pcB', '192.168.20.20', '255.255.255.0');
    console.assert(simulatePing(switchWorld, 'pcA', '192.168.10.20').reason === 'no-reply', 'ping after pc b moved network');
    console.assert(simulatePing(switchWorld, 'pcA', '192.168.20.20').reason === 'no-route', 'ping to other network without gateway');
    switchApi.setIp('pcB', '192.168.10.30', '255.255.0.0');
    console.assert(simulatePing(switchWorld, 'pcA', '192.168.10.30').success, 'mask mismatch that still overlaps');
    const switchContext = createCheckContext(switchWorld, 0);
    console.assert(switchContext.switchPortOf('pcA') === 'Fa0/5' && switchContext.switchPortOf('pcB') === 'Fa0/8', 'switchPortOf');

    // CLI 줄임말, VLAN 분리
    const session = createCliSession();
    runCliCommand(switchWorld, 'sw1', session, 'en');
    runCliCommand(switchWorld, 'sw1', session, 'conf t');
    console.assert(session.mode === 'config', 'conf t');
    console.assert(runCliCommand(switchWorld, 'sw1', session, 'e').some(line => line.startsWith('% Ambiguous')), 'ambiguous e');
    runCliCommand(switchWorld, 'sw1', session, 'int fa0/8');
    runCliCommand(switchWorld, 'sw1', session, 'sw acc vlan 20');
    console.assert(switchWorld.devices.sw1.switchConfig.ports['Fa0/8'].accessVlan === 20, 'switchport access vlan');
    console.assert(runCliCommand(switchWorld, 'sw1', session, 'do sh vlan br').some(line => line.startsWith('20   VLAN0020')), 'do show vlan brief');
    refreshNetworkState(switchWorld);
    console.assert(simulatePing(switchWorld, 'pcA', '192.168.10.30').reason === 'no-reply', 'different vlan blocks ping');
    console.assert(runCliCommand(switchWorld, 'sw1', session, 'shw').some(line => line.includes('Invalid input')), 'invalid command');

    // 라우터, 정적 경로 (실습 5, 10)
    const routedWorld = createWorld(topologies.staticRouting);
    const routedApi = createSetupApi(routedWorld);
    routedApi.configureInterface('r1', 'Gi0/0', '192.168.10.1', '255.255.255.0');
    routedApi.configureInterface('r1', 'Gi0/1', '10.0.12.1', '255.255.255.252');
    routedApi.configureInterface('r2', 'Gi0/0', '192.168.20.1', '255.255.255.0');
    routedApi.configureInterface('r2', 'Gi0/1', '10.0.12.2', '255.255.255.252');
    routedApi.plug('cable1', 0, 'pcA', 'eth0');
    routedApi.plug('cable1', 1, 'r1', 'Gi0/0');
    routedApi.plug('cable2', 0, 'pcB', 'eth0');
    routedApi.plug('cable2', 1, 'r2', 'Gi0/0');
    routedApi.plug('cable3', 0, 'r1', 'Gi0/1');
    routedApi.plug('cable3', 1, 'r2', 'Gi0/1');
    routedApi.setIp('pcA', '192.168.10.10', '255.255.255.0', { gateway: '192.168.10.1' });
    routedApi.setIp('pcB', '192.168.20.10', '255.255.255.0', { gateway: '192.168.20.1' });
    console.assert(simulatePing(routedWorld, 'pcA', '192.168.20.10').reason === 'unreachable', 'r1 has no route');
    routedApi.addStaticRoute('r1', '192.168.20.0', '255.255.255.0', '10.0.12.2');
    console.assert(simulatePing(routedWorld, 'pcA', '192.168.20.10').reason === 'reply-blocked', 'r2 has no return route');
    routedApi.addStaticRoute('r2', '192.168.10.0', '255.255.255.0', '10.0.12.1');
    const routedPing = simulatePing(routedWorld, 'pcA', '192.168.20.10');
    console.assert(routedPing.success && routedPing.lines[2].endsWith('TTL=126'), 'ping across two routers');
    console.assert(simulateTracert(routedWorld, 'pcA', '192.168.20.10').lines.filter(line => line.includes('<1 ms')).length === 3, 'tracert three lines');

    // DHCP, DNS (실습 7, 8)
    const serviceWorld = createWorld(topologies.dhcp);
    const serviceApi = createSetupApi(serviceWorld);
    serviceApi.configureInterface('r1', 'Gi0/0', '192.168.10.1', '255.255.255.0');
    serviceApi.addDhcpPool('r1', { name: 'LAB', network: '192.168.10.0', mask: '255.255.255.0', defaultRouter: '192.168.10.1', dnsServer: '192.168.10.1' });
    serviceApi.plug('cable3', 0, 'r1', 'Gi0/0');
    serviceApi.plug('cable3', 1, 'sw1', 'Fa0/8');
    serviceApi.plug('cable1', 0, 'pcA', 'eth0');
    serviceApi.plug('cable1', 1, 'sw1', 'Fa0/1');
    serviceApi.setDhcp('pcA');
    console.assert(serviceWorld.devices.pcA.ip.address === '192.168.10.101' && serviceWorld.devices.pcA.ip.gateway === '192.168.10.1', 'dhcp lease');
    serviceApi.plug('cable2', 0, 'pcB', 'eth0');
    serviceApi.setDhcp('pcB');
    console.assert(serviceWorld.devices.pcB.ip.address === '', 'dhcp without link waits');
    serviceApi.plug('cable2', 1, 'sw1', 'Fa0/2');
    refreshNetworkState(serviceWorld);
    console.assert(serviceWorld.devices.pcB.ip.address === '192.168.10.102', 'dhcp after link up');

    const dnsWorld = createWorld(topologies.dns);
    const dnsApi = createSetupApi(dnsWorld);
    dnsApi.plug('cable1', 0, 'pcA', 'eth0');
    dnsApi.plug('cable1', 1, 'sw1', 'Fa0/1');
    dnsApi.plug('cable2', 0, 'srv1', 'eth0');
    dnsApi.plug('cable2', 1, 'sw1', 'Fa0/2');
    dnsApi.setIp('srv1', '192.168.10.100', '255.255.255.0');
    dnsApi.setIp('pcA', '192.168.10.10', '255.255.255.0', { dns: '192.168.10.200' });
    console.assert(browse(dnsWorld, 'pcA', 'http://192.168.10.100').success, 'browse by ip');
    console.assert(browse(dnsWorld, 'pcA', 'www.netlab.local').errorCode === 'DNS_PROBE_FINISHED_BAD_CONFIG', 'browse with wrong dns');
    dnsApi.setIp('pcA', '192.168.10.10', '255.255.255.0', { dns: '192.168.10.100' });
    console.assert(browse(dnsWorld, 'pcA', 'http://www.netlab.local/').success, 'browse by name');
    console.assert(browse(dnsWorld, 'pcA', 'nope.netlab.local').errorCode === 'DNS_PROBE_FINISHED_NXDOMAIN', 'unknown name');
  }

  return {
    NATIVE_VLAN,
    parseIpv4, formatIpv4, normalizeMask, maskToPrefixLength, isSameNetwork, validateHostAddress, macToCisco, longInterfaceName,
    createWorld, recordEvent, findCableAt, linkPeer, isLinkUp, isPortShutdown, deviceHasLink, plugCable, unplugCable,
    setStaticIp, setDhcpMode, restartPrinter, refreshNetworkState, interfaceOn, lookupRoute,
    linkMedia, poeStatus, channelBusy, formatLogLine, isStpBlocked, ensureSpanningTree, setApChannel, setDocumentedPort, diagramViewDetail, CHANNEL_OVERLAP, traceConnection, knownRoutes,
    runHostCommand, browse, createCliSession, cliPrompt, runCliCommand, sendEchoes, resolveName,
    createSetupApi, createCheckContext, runStepCheck, resolveText, createProgress, advanceProgress, quizOptions, answerQuiz, startLabWorld,
    runSelfChecks,
  };
})();
