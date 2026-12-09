'use strict';
// 패킷 분석 실습실 모델임. Wireshark 처럼 캡처하고, 표시 필터로 거르고, 계층과 필드를 펼쳐 읽는 연습을 함.
// DOM 을 쓰지 않으므로 Node 에서도 그대로 불러 점검할 수 있음. engine.js, freelab.js 다음에 불러옴.
// 패킷은 engine.js 의 forwardPacket 이 실제로 보낸 프레임 중 캡처 지점 포트를 지난 것만 world.capture.packets 에 쌓임.

const PacketLab = (() => {
  const { recordEvent, parseIpv4, isSameNetwork, normalizeMask } = NetEngine;

  /* ---------- 1. 캡처 시작, 중지, 지점 ---------- */

  // 랜선이 꽂힌 포트 목록. PC 와 서버 포트를 먼저 보여 줌
  function capturePoints(world) {
    const points = [];
    for (const cable of Object.values(world.cables)) {
      for (const end of cable.ends) {
        if (!end || cable.wireless) continue;
        const device = world.devices[end.deviceId];
        points.push({ deviceId: end.deviceId, portName: end.portName, label: `${device.name} ${end.portName}`, host: device.kind === 'pc' || device.kind === 'server' });
      }
    }
    return points.sort((a, b) => Number(b.host) - Number(a.host) || a.label.localeCompare(b.label, 'ko'));
  }

  // 처음 고를 지점: 실습이 정한 클라이언트 포트, 없으면 첫 PC 의 포트
  function defaultPoint(world, lab) {
    const points = capturePoints(world);
    const wanted = lab?.capturePoint;
    if (wanted && points.some(point => point.deviceId === wanted.deviceId && point.portName === wanted.portName)) return { ...wanted };
    const first = points.find(point => world.devices[point.deviceId].kind === 'pc') ?? points[0];
    return first ? { deviceId: first.deviceId, portName: first.portName } : null;
  }

  // 캡처 상태가 없으면 멈춘 상태로 만듦. 지점은 실습의 기본 지점
  function ensureCapture(world, lab) {
    world.capture ??= { running: false, point: defaultPoint(world, lab), packets: [], clock: 0, id: 0, filterText: '' };
    return world.capture;
  }

  function setPoint(world, lab, deviceId, portName) {
    const capture = ensureCapture(world, lab);
    if (capture.running) return { ok: false, message: '캡처 중에는 지점을 바꿀 수 없습니다. 먼저 캡처를 멈추세요.' };
    if (!capturePoints(world).some(point => point.deviceId === deviceId && point.portName === portName)) return { ok: false, message: '랜선이 꽂힌 포트만 캡처할 수 있습니다.' };
    capture.point = { deviceId, portName };
    recordEvent(world, 'capture-point', { deviceId, portName });
    return { ok: true, message: `캡처 지점: ${world.devices[deviceId].name} ${portName}` };
  }

  // 시작할 때마다 새 캡처(번호 1부터)를 만듦. 표시 필터 글자는 Wireshark 처럼 그대로 둠
  function startCapture(world, lab) {
    const capture = ensureCapture(world, lab);
    if (!capture.point) return { ok: false, message: '캡처할 포트가 없습니다. 장비를 랜선으로 먼저 연결하세요.' };
    Object.assign(capture, { running: true, packets: [], id: capture.id + 1 });
    recordEvent(world, 'capture-start', { captureId: capture.id, ...capture.point });
    return { ok: true, message: `${world.devices[capture.point.deviceId].name} ${capture.point.portName} 에서 캡처를 시작했습니다. 이제 ping 이나 웹 접속을 해 보세요.` };
  }

  function stopCapture(world) {
    const capture = world.capture;
    if (!capture?.running) return { ok: false, message: '캡처 중이 아닙니다.' };
    capture.running = false;
    recordEvent(world, 'capture-stop', { captureId: capture.id, count: capture.packets.length });
    return { ok: true, message: `캡처를 멈췄습니다. 패킷 ${capture.packets.length}개를 기록했습니다.` };
  }

  /* ---------- 2. 패킷 풀어 보기 (목록 한 줄, 계층, 필드) ---------- */

  const macText = mac => String(mac ?? '').toLowerCase().replace(/-/g, ':');
  const isBroadcast = mac => macText(mac) === 'ff:ff:ff:ff:ff:ff';
  const hex = (value, width) => `0x${value.toString(16).padStart(width, '0')}`;
  const TCP_FLAG_BITS = { FIN: 0x01, SYN: 0x02, RST: 0x04, PSH: 0x08, ACK: 0x10 };
  const flagValue = flags => flags.reduce((sum, flag) => sum + (TCP_FLAG_BITS[flag] ?? 0), 0);
  const IP_PROTOCOL_NUMBERS = { icmp: 1, tcp: 6, udp: 17 };
  const ICMP_TYPE_NAMES = { 0: 'Echo (ping) reply', 3: 'Destination unreachable', 8: 'Echo (ping) request' };

  const KIND_LABELS = {
    'arp-request': 'ARP 요청', 'arp-reply': 'ARP 응답', 'icmp-echo': 'ICMP Echo 요청', 'icmp-reply': 'ICMP Echo 응답', 'icmp-unreachable': 'ICMP 도달할 수 없음',
    'tcp-syn': 'TCP SYN', 'tcp-syn-ack': 'TCP SYN, ACK', 'tcp-ack': 'TCP ACK', 'tcp-rst': 'TCP RST, ACK', 'http-get': 'HTTP 요청', 'http-response': 'HTTP 응답',
    'dns-query': 'DNS 질의', 'dns-response': 'DNS 응답',
  };

  const relativeTime = (capture, packet) => (packet.clock - capture.packets[0].clock).toFixed(6);

  function protocolOf(packet) {
    if (packet.arp) return 'ARP';
    if (packet.http) return 'HTTP';
    if (packet.dns) return 'DNS';
    if (packet.icmp) return 'ICMP';
    return packet.tcp ? 'TCP' : 'UDP';
  }

  function infoOf(packet) {
    if (packet.arp) return packet.arp.opcode === 1 ? `Who has ${packet.arp.targetIp}? Tell ${packet.arp.senderIp}` : `${packet.arp.senderIp} is at ${macText(packet.arp.senderMac)}`;
    if (packet.http) return packet.http.request ? `${packet.http.method} ${packet.http.uri} ${packet.http.version}` : `${packet.http.version} ${packet.http.code} ${packet.http.phrase}  (${packet.http.contentType})`;
    if (packet.dns) return `Standard query${packet.dns.response ? ' response' : ''} A ${packet.dns.name}${packet.dns.rcode === 3 ? ' NXDOMAIN' : packet.dns.address ? ` → ${packet.dns.address}` : ''}`;
    if (packet.icmp) {
      const { type, identifier, sequence } = packet.icmp;
      if (type === 3) return packet.icmp.code === 4 ? 'Fragmentation needed (DF set)' : 'Destination unreachable (Network unreachable)';
      return `${ICMP_TYPE_NAMES[type]}  id=${hex(identifier ?? 1, 4)}, seq=${sequence ?? 1}/${(sequence ?? 1) * 256}, ttl=${packet.ip.ttl}`;
    }
    if (packet.tcp) {
      const { sourcePort, destinationPort, flags, seq, ack, window, length } = packet.tcp;
      return `${sourcePort} → ${destinationPort} [${flags.join(', ')}] Seq=${seq}${flags.includes('ACK') ? ` Ack=${ack}` : ''} Win=${window} Len=${length}`;
    }
    return `${packet.udp.sourcePort} → ${packet.udp.destinationPort}`;
  }

  // 목록 한 줄 (번호, 상대 시간, 출발지, 목적지, 프로토콜, 요약)
  function rowOf(capture, packet) {
    return {
      number: packet.number, time: relativeTime(capture, packet),
      source: packet.arp ? macText(packet.eth.source) : packet.ip.source,
      destination: packet.arp ? (isBroadcast(packet.eth.destination) ? 'Broadcast' : macText(packet.eth.destination)) : packet.ip.destination,
      protocol: protocolOf(packet), info: infoOf(packet), kind: packet.kind,
    };
  }

  // 필드 하나: id 는 표시 필터 이름, value 는 필터 비교용 값, text 는 화면에 보일 글자
  const field = (id, label, value, text = String(value)) => ({ id, label, value, text });

  // 패킷에 실제로 들어 있는 계층만 만듦
  function layersOf(world, capture, packet) {
    const pointText = `${world.devices[packet.point.deviceId]?.name ?? packet.point.deviceId} ${packet.point.portName} 에서 ${packet.direction === 'out' ? '나가는 프레임' : '들어오는 프레임'}`;
    const layers = [{
      id: 'frame', title: `Frame ${packet.number}: 캡처 지점에서 ${packet.direction === 'out' ? '나가는' : '들어오는'} 프레임`,
      fields: [field('frame.number', '프레임 번호', packet.number), field('frame.time_relative', '첫 패킷 뒤 시간(초)', Number(relativeTime(capture, packet)), relativeTime(capture, packet)), field('frame.point', '관찰한 곳', pointText)],
    }];
    const eth = packet.eth;
    layers.push({
      id: 'eth', title: `Ethernet II, Src: ${macText(eth.source)}, Dst: ${isBroadcast(eth.destination) ? 'Broadcast (ff:ff:ff:ff:ff:ff)' : macText(eth.destination)}`,
      fields: [
        field('eth.dst', '목적지 MAC (Destination)', macText(eth.destination), isBroadcast(eth.destination) ? 'ff:ff:ff:ff:ff:ff (브로드캐스트: 같은 네트워크 모두)' : macText(eth.destination)),
        field('eth.src', '출발지 MAC (Source)', macText(eth.source)),
        field('eth.type', '다음 계층 종류 (Type)', eth.type === 'ARP' ? 0x0806 : 0x0800, eth.type === 'ARP' ? 'ARP (0x0806)' : 'IPv4 (0x0800)'),
      ],
    });
    if (packet.arp) {
      const arp = packet.arp;
      layers.push({
        id: 'arp', title: `Address Resolution Protocol (${arp.opcode === 1 ? 'request' : 'reply'})`,
        fields: [
          field('arp.opcode', '동작 (Opcode)', arp.opcode, arp.opcode === 1 ? 'request (1): MAC 을 묻는 요청' : 'reply (2): MAC 을 알려 주는 응답'),
          field('arp.src.hw_mac', '보낸 장비 MAC (Sender MAC)', macText(arp.senderMac)),
          field('arp.src.proto_ipv4', '보낸 장비 IP (Sender IP)', arp.senderIp),
          field('arp.dst.hw_mac', '찾는 장비 MAC (Target MAC)', macText(arp.targetMac), arp.opcode === 1 ? '00:00:00:00:00:00 (아직 모름)' : macText(arp.targetMac)),
          field('arp.dst.proto_ipv4', '찾는 장비 IP (Target IP)', arp.targetIp),
        ],
      });
      return layers;
    }
    const ip = packet.ip;
    layers.push({
      id: 'ip', title: `Internet Protocol Version 4, Src: ${ip.source}, Dst: ${ip.destination}`,
      fields: [
        field('ip.version', '버전', 4),
        field('ip.ttl', 'TTL (라우터를 지날 때마다 1 씩 줄어듦)', ip.ttl),
        field('ip.proto', '다음 계층 (Protocol)', IP_PROTOCOL_NUMBERS[ip.protocol], `${ip.protocol.toUpperCase()} (${IP_PROTOCOL_NUMBERS[ip.protocol]})`),
        field('ip.src', '출발지 IP (Source)', ip.source),
        field('ip.dst', '목적지 IP (Destination)', ip.destination),
      ],
    });
    if (packet.icmp) {
      const icmp = packet.icmp;
      const fields = [
        field('icmp.type', '종류 (Type)', icmp.type, `${icmp.type} (${ICMP_TYPE_NAMES[icmp.type]})`),
        field('icmp.code', '코드 (Code)', icmp.code, icmp.code === 4 && icmp.type === 3 ? '4 (Fragmentation needed)' : icmp.type === 3 ? `${icmp.code} (Network unreachable: 라우터에 경로가 없음)` : String(icmp.code)),
        ...(icmp.nextHopMtu ? [field('icmp.mtu', '다음 홉 MTU', icmp.nextHopMtu)] : []),
      ];
      if (icmp.identifier !== null) fields.push(field('icmp.ident', '식별자 (Identifier)', icmp.identifier, `${icmp.identifier} (${hex(icmp.identifier, 4)})`));
      if (icmp.sequence !== null) fields.push(field('icmp.seq', '순번 (Sequence)', icmp.sequence));
      layers.push({ id: 'icmp', title: 'Internet Control Message Protocol', fields });
    }
    if (packet.tcp) {
      const tcp = packet.tcp;
      const bits = flagValue(tcp.flags);
      layers.push({
        id: 'tcp', title: `Transmission Control Protocol, Src Port: ${tcp.sourcePort}, Dst Port: ${tcp.destinationPort}, Seq: ${tcp.seq}${tcp.flags.includes('ACK') ? `, Ack: ${tcp.ack}` : ''}, Len: ${tcp.length}`,
        fields: [
          field('tcp.srcport', '출발지 포트', tcp.sourcePort),
          field('tcp.dstport', '목적지 포트', tcp.destinationPort, `${tcp.destinationPort}${tcp.destinationPort === 80 ? ' (HTTP)' : ''}`),
          field('tcp.seq', '순서 번호 (Seq, 상대값)', tcp.seq),
          field('tcp.ack', '확인 번호 (Ack, 상대값)', tcp.ack, tcp.flags.includes('ACK') ? String(tcp.ack) : '0 (ACK 플래그가 없어서 의미 없음)'),
          field('tcp.flags', '플래그 (Flags)', bits, `${hex(bits, 3)} (${tcp.flags.join(', ')})`),
          field('tcp.flags.syn', '  SYN: 연결 요청', bits & 0x02 ? 1 : 0, bits & 0x02 ? 'Set (1)' : 'Not set (0)'),
          field('tcp.flags.ack', '  ACK: 받았음 확인', bits & 0x10 ? 1 : 0, bits & 0x10 ? 'Set (1)' : 'Not set (0)'),
          field('tcp.flags.reset', '  RST: 연결 거절, 끊기', bits & 0x04 ? 1 : 0, bits & 0x04 ? 'Set (1)' : 'Not set (0)'),
          field('tcp.window_size', '받을 수 있는 크기 (Window)', tcp.window),
          field('tcp.len', '데이터 길이 (Len)', tcp.length),
        ],
      });
    }
    if (packet.udp) {
      layers.push({ id: 'udp', title: `User Datagram Protocol, Src Port: ${packet.udp.sourcePort}, Dst Port: ${packet.udp.destinationPort}`, fields: [field('udp.srcport', '출발지 포트', packet.udp.sourcePort), field('udp.dstport', '목적지 포트', packet.udp.destinationPort)] });
    }
    if (packet.dns) {
      layers.push({ id: 'dns', title: `Domain Name System (${packet.dns.response ? 'response' : 'query'})`, fields: [field('dns.qry.name', '물어본 이름', packet.dns.name), field('dns.flags.response', '응답인가', packet.dns.response ? 1 : 0, packet.dns.response ? 'Message is a response (1)' : 'Message is a query (0)'), ...(packet.dns.response ? [field('dns.flags.rcode', '응답 코드', packet.dns.rcode, packet.dns.rcode === 3 ? 'NXDOMAIN (3)' : 'NOERROR (0)')] : [])] });
    }
    if (packet.http) {
      const http = packet.http;
      const fields = http.request
        ? [field('http.request.method', '요청 방법 (Method)', http.method), field('http.request.uri', '요청 주소 (URI)', http.uri), field('http.request.version', '버전', http.version), field('http.host', 'Host', http.host)]
        : [field('http.response.code', '상태 코드', http.code, `${http.code} (${http.phrase})`), field('http.response.phrase', '상태 문구', http.phrase), field('http.content_type', '내용 종류', http.contentType), field('http.title', '페이지 제목', http.title)];
      layers.push({ id: 'http', title: `Hypertext Transfer Protocol (${http.request ? `${http.method} ${http.uri}` : `${http.code} ${http.phrase}`})`, fields });
    }
    return layers;
  }

  /* ---------- 3. 표시 필터 (Wireshark 문법의 작은 부분) ---------- */

  // 필드 이름과 값 종류. proto 는 이름만 써서 "그 계층이 있는가"를 봄
  const FIELD_TYPES = {
    frame: 'proto', 'frame.number': 'number', eth: 'proto', 'eth.src': 'mac', 'eth.dst': 'mac', 'eth.addr': 'mac', 'eth.type': 'number',
    arp: 'proto', 'arp.opcode': 'number', 'arp.src.hw_mac': 'mac', 'arp.dst.hw_mac': 'mac', 'arp.src.proto_ipv4': 'ip', 'arp.dst.proto_ipv4': 'ip',
    ip: 'proto', 'ip.src': 'ip', 'ip.dst': 'ip', 'ip.addr': 'ip', 'ip.ttl': 'number', 'ip.proto': 'number',
    icmp: 'proto', 'icmp.type': 'number', 'icmp.code': 'number', 'icmp.seq': 'number', 'icmp.ident': 'number',
    tcp: 'proto', 'tcp.srcport': 'number', 'tcp.dstport': 'number', 'tcp.port': 'number', 'tcp.seq': 'number', 'tcp.ack': 'number', 'tcp.len': 'number', 'tcp.window_size': 'number',
    'tcp.flags': 'number', 'tcp.flags.syn': 'number', 'tcp.flags.ack': 'number', 'tcp.flags.reset': 'number', 'tcp.flags.fin': 'number', 'tcp.flags.push': 'number',
    udp: 'proto', 'udp.srcport': 'number', 'udp.dstport': 'number', 'udp.port': 'number',
    http: 'proto', 'http.request': 'proto', 'http.response': 'proto', 'http.request.method': 'string', 'http.request.uri': 'string', 'http.host': 'string', 'http.response.code': 'number',
    dns: 'proto', 'dns.qry.name': 'string', 'dns.flags.rcode': 'number',
  };

  // 필터 비교에 쓰는 값. 여러 값이 있는 필드(ip.addr 처럼 출발지, 목적지 둘 다)는 배열
  function filterValues(packet) {
    const values = { frame: [true], 'frame.number': [packet.number], eth: [true], 'eth.src': [macText(packet.eth.source)], 'eth.dst': [macText(packet.eth.destination)], 'eth.type': [packet.arp ? 0x0806 : 0x0800] };
    values['eth.addr'] = [...values['eth.src'], ...values['eth.dst']];
    if (packet.arp) {
      Object.assign(values, { arp: [true], 'arp.opcode': [packet.arp.opcode], 'arp.src.hw_mac': [macText(packet.arp.senderMac)], 'arp.dst.hw_mac': [macText(packet.arp.targetMac)], 'arp.src.proto_ipv4': [packet.arp.senderIp], 'arp.dst.proto_ipv4': [packet.arp.targetIp] });
      return values;
    }
    Object.assign(values, { ip: [true], 'ip.src': [packet.ip.source], 'ip.dst': [packet.ip.destination], 'ip.addr': [packet.ip.source, packet.ip.destination], 'ip.ttl': [packet.ip.ttl], 'ip.proto': [IP_PROTOCOL_NUMBERS[packet.ip.protocol]] });
    if (packet.icmp) Object.assign(values, { icmp: [true], 'icmp.type': [packet.icmp.type], 'icmp.code': [packet.icmp.code], 'icmp.seq': packet.icmp.sequence === null ? [] : [packet.icmp.sequence], 'icmp.ident': packet.icmp.identifier === null ? [] : [packet.icmp.identifier] });
    if (packet.tcp) {
      const bits = flagValue(packet.tcp.flags);
      Object.assign(values, {
        tcp: [true], 'tcp.srcport': [packet.tcp.sourcePort], 'tcp.dstport': [packet.tcp.destinationPort], 'tcp.port': [packet.tcp.sourcePort, packet.tcp.destinationPort],
        'tcp.seq': [packet.tcp.seq], 'tcp.ack': [packet.tcp.ack], 'tcp.len': [packet.tcp.length], 'tcp.window_size': [packet.tcp.window], 'tcp.flags': [bits],
        'tcp.flags.syn': [bits & 0x02 ? 1 : 0], 'tcp.flags.ack': [bits & 0x10 ? 1 : 0], 'tcp.flags.reset': [bits & 0x04 ? 1 : 0], 'tcp.flags.fin': [bits & 0x01 ? 1 : 0], 'tcp.flags.push': [bits & 0x08 ? 1 : 0],
      });
    }
    if (packet.udp) Object.assign(values, { udp: [true], 'udp.srcport': [packet.udp.sourcePort], 'udp.dstport': [packet.udp.destinationPort], 'udp.port': [packet.udp.sourcePort, packet.udp.destinationPort] });
    if (packet.dns) Object.assign(values, { dns: [true], 'dns.qry.name': [packet.dns.name], ...(packet.dns.response ? { 'dns.flags.rcode': [packet.dns.rcode] } : {}) });
    if (packet.http) {
      values.http = [true];
      if (packet.http.request) Object.assign(values, { 'http.request': [true], 'http.request.method': [packet.http.method], 'http.request.uri': [packet.http.uri], 'http.host': [packet.http.host] });
      else Object.assign(values, { 'http.response': [true], 'http.response.code': [packet.http.code] });
    }
    return values;
  }

  const OPERATOR_WORDS = { eq: '==', ne: '!=', gt: '>', lt: '<', ge: '>=', le: '<=', and: '&&', or: '||', not: '!' };

  function tokenize(text) {
    const tokens = [];
    const pattern = /\s*(==|!=|>=|<=|&&|\|\||[()!<>]|"[^"]*"|[A-Za-z0-9_.:\-/]+)/y;
    let index = 0;
    while (index < text.length) {
      if (/^\s*$/.test(text.slice(index))) break;
      pattern.lastIndex = index;
      const match = pattern.exec(text);
      if (!match) throw new Error(`${index + 1}번째 글자 "${text[index]}" 를 읽을 수 없습니다.`);
      const word = match[1];
      tokens.push(OPERATOR_WORDS[word.toLowerCase()] ?? word);
      index = pattern.lastIndex;
    }
    return tokens;
  }

  // 비교할 값을 필드 종류에 맞게 바꿈. 잘못된 값이면 예외로 알려 줌
  function literalOf(fieldName, raw) {
    const type = FIELD_TYPES[fieldName];
    const text = raw.startsWith('"') ? raw.slice(1, -1) : raw;
    if (type === 'number') {
      const value = /^0x[0-9a-f]+$/i.test(text) ? parseInt(text, 16) : /^\d+$/.test(text) ? Number(text) : NaN;
      if (Number.isNaN(value)) throw new Error(`${fieldName} 에는 숫자를 씁니다. 예: ${fieldName} == 80`);
      return { kind: 'number', value };
    }
    if (type === 'ip') {
      const [addressText, prefixText] = text.split('/');
      const address = parseIpv4(addressText);
      const mask = prefixText === undefined ? '255.255.255.255' : normalizeMask(`/${prefixText}`)?.mask;
      if (address === null || !mask) throw new Error(`${fieldName} 에는 IPv4 주소를 씁니다. 예: ${fieldName} == 192.168.0.12`);
      return { kind: 'ip', address, mask: parseIpv4(mask) };
    }
    if (type === 'mac') {
      const mac = text.toLowerCase().replace(/-/g, ':');
      if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) throw new Error(`${fieldName} 에는 MAC 주소를 씁니다. 예: ${fieldName} == ff:ff:ff:ff:ff:ff`);
      return { kind: 'mac', value: mac };
    }
    if (type === 'proto') throw new Error(`${fieldName} 은(는) 값과 비교하지 않고 이름만 씁니다. 예: ${fieldName}`);
    return { kind: 'string', value: text };
  }

  function compareOne(actual, operator, literal) {
    if (literal.kind === 'ip') {
      const same = isSameNetwork(parseIpv4(actual), literal.address, literal.mask);
      if (operator === '==') return same;
      if (operator === '!=') return !same;
      throw new Error('IP 주소는 == 나 != 로만 비교합니다.');
    }
    const left = literal.kind === 'string' ? String(actual).toLowerCase() : actual;
    const right = literal.kind === 'string' ? literal.value.toLowerCase() : literal.value;
    switch (operator) {
      case '==': return left === right;
      case '!=': return left !== right;
      case '>': return left > right;
      case '<': return left < right;
      case '>=': return left >= right;
      default: return left <= right;
    }
  }

  // 문법: 식 = 그리고식 (|| 그리고식)*, 그리고식 = 부정식 (&& 부정식)*, 부정식 = ! 부정식 | ( 식 ) | 필드 [비교연산 값]
  function compileFilter(text) {
    const source = String(text ?? '').trim();
    if (!source) return { ok: true, empty: true, text: '', test: () => true };
    let tokens;
    try {
      tokens = tokenize(source);
    } catch (error) {
      return { ok: false, text: source, error: error.message };
    }
    let position = 0;
    const peek = () => tokens[position];
    const take = () => tokens[position++];
    const COMPARISONS = ['==', '!=', '>', '<', '>=', '<='];
    function parseOr() {
      let node = parseAnd();
      while (peek() === '||') { take(); const left = node; const right = parseAnd(); node = packet => left(packet) || right(packet); }
      return node;
    }
    function parseAnd() {
      let node = parseNot();
      while (peek() === '&&') { take(); const left = node; const right = parseNot(); node = packet => left(packet) && right(packet); }
      return node;
    }
    function parseNot() {
      if (peek() === '!') { take(); const inner = parseNot(); return packet => !inner(packet); }
      if (peek() === '(') {
        take();
        const inner = parseOr();
        if (take() !== ')') throw new Error('여는 괄호 ( 에 맞는 닫는 괄호 ) 가 없습니다.');
        return inner;
      }
      const name = take();
      if (name === undefined) throw new Error('식이 끝나지 않았습니다. 필드 이름이 더 있어야 합니다.');
      const fieldName = name.toLowerCase();
      if (!FIELD_TYPES[fieldName]) throw new Error(`"${name}" 은(는) 이 실습실에서 쓰지 않는 필드입니다. 예: arp, icmp, tcp.port == 80, ip.addr == 192.168.0.12`);
      if (!COMPARISONS.includes(peek())) return packet => (filterValues(packet)[fieldName] ?? []).length > 0;
      const operator = take();
      const raw = take();
      if (raw === undefined || ['&&', '||', ')', '('].includes(raw)) throw new Error(`${fieldName} ${operator} 다음에 비교할 값이 있어야 합니다.`);
      const literal = literalOf(fieldName, raw);
      // Wireshark 처럼 == 는 값 하나라도 맞으면, != 는 모든 값이 다르면 참
      return packet => {
        const actualValues = filterValues(packet)[fieldName] ?? [];
        if (operator === '!=') return actualValues.length > 0 && actualValues.every(actual => compareOne(actual, '!=', literal));
        return actualValues.some(actual => compareOne(actual, operator, literal));
      };
    }
    try {
      const test = parseOr();
      if (position < tokens.length) throw new Error(`"${tokens[position]}" 앞에서 식이 끝나야 합니다. 두 조건은 && 나 || 로 잇습니다.`);
      return { ok: true, text: source, test };
    } catch (error) {
      return { ok: false, text: source, error: error.message };
    }
  }

  const FILTER_EXAMPLES = [
    { text: 'arp', meaning: 'ARP 만 (IP 주소로 MAC 묻고 답하기)' },
    { text: 'icmp', meaning: 'ping (ICMP) 만' },
    { text: 'tcp.port == 80', meaning: '웹(HTTP) 포트 80 을 쓰는 TCP' },
    { text: 'http', meaning: 'HTTP 요청과 응답만' },
    { text: 'tcp.flags.reset == 1', meaning: 'RST(연결 거절, 끊기) 가 켜진 TCP' },
    { text: 'tcp.flags.syn == 1 && tcp.flags.ack == 0', meaning: '연결 요청(SYN) 첫 패킷만' },
    { text: 'ip.addr == 198.51.100.20', meaning: '출발지나 목적지가 이 주소' },
    { text: 'eth.dst == ff:ff:ff:ff:ff:ff', meaning: '브로드캐스트 프레임' },
  ];

  // 표시 필터를 적용함. 문법이 틀리면 이전 필터를 그대로 둠
  function applyFilter(world, lab, text) {
    const capture = ensureCapture(world, lab);
    const compiled = compileFilter(text);
    if (!compiled.ok) {
      recordEvent(world, 'capture-filter', { captureId: capture.id, text: compiled.text, ok: false });
      return { ok: false, message: `필터 문법 오류: ${compiled.error}` };
    }
    capture.filterText = compiled.text;
    const shown = capture.packets.filter(compiled.test).length;
    recordEvent(world, 'capture-filter', { captureId: capture.id, text: compiled.text, ok: true, shown });
    return { ok: true, message: compiled.empty ? '필터를 지웠습니다. 모든 패킷이 다시 보입니다.' : `필터 "${compiled.text}": 패킷 ${capture.packets.length}개 중 ${shown}개를 보여 줍니다.` };
  }

  function visiblePackets(world) {
    const capture = world.capture;
    if (!capture) return [];
    const compiled = compileFilter(capture.filterText);
    return compiled.ok ? capture.packets.filter(compiled.test) : capture.packets;
  }

  /* ---------- 4. 고르기, 증거, 답하기 ---------- */

  function packetOf(world, number) {
    return world.capture?.packets.find(packet => packet.number === Number(number)) ?? null;
  }

  function selectPacket(world, number) {
    const packet = packetOf(world, number);
    if (!packet) return null;
    const capture = world.capture;
    recordEvent(world, 'capture-select', { captureId: capture.id, number: packet.number, kind: packet.kind, filterText: capture.filterText, ...capture.point });
    return packet;
  }

  function fieldOf(world, packet, fieldId) {
    for (const layer of layersOf(world, world.capture, packet)) {
      const found = layer.fields.find(item => item.id === fieldId);
      if (found) return found;
    }
    return null;
  }

  // 필드를 눌러 읽음. 복습 모드에서는 이 필드가 증거 목록에 들어감
  function chooseField(world, number, fieldId, asEvidence = false) {
    const packet = packetOf(world, number);
    const found = packet && fieldOf(world, packet, fieldId);
    if (!found) return null;
    const capture = world.capture;
    const item = { captureId: capture.id, number: packet.number, kind: packet.kind, fieldId, value: found.value, text: found.text, ...capture.point };
    recordEvent(world, 'capture-field', item);
    if (asEvidence) {
      world.captureEvidence ??= [];
      if (!world.captureEvidence.some(entry => entry.captureId === item.captureId && entry.number === item.number && entry.fieldId === item.fieldId)) world.captureEvidence.push(item);
      world.captureEvidence = world.captureEvidence.slice(-6);
    }
    return item;
  }

  function removeEvidence(world, index) {
    world.captureEvidence?.splice(index, 1);
  }

  // 복습 답 판정. 원인이 맞아도 증거가 그 원인을 보여 주지 못하면 다시 캡처할 곳을 알려 줌
  function answerCause(world, lab, causeId) {
    const fault = (lab.faults ?? []).find(item => item.id === world.hiddenFault);
    const evidence = world.captureEvidence ?? [];
    let result;
    if (!fault) result = { correct: false, enough: false, message: '이 실습에는 숨긴 장애가 없습니다.' };
    else if (!evidence.length) result = { correct: false, enough: false, message: '증거로 고른 필드가 없습니다. 패킷을 고르고 상세 계층에서 근거가 되는 필드를 "증거로 담기" 하세요.' };
    else if (causeId !== fault.causeId) result = { correct: false, enough: false, message: `고른 원인은 맞지 않습니다. 담은 증거가 실제로 무엇을 보여 주는지 다시 읽어 보세요. ${fault.wrongHint ?? ''}`.trim() };
    else if (!fault.enough(evidence)) result = { correct: true, enough: false, message: `원인은 짐작했지만 담은 증거로는 아직 확정할 수 없습니다. ${fault.advice}` };
    else result = { correct: true, enough: true, message: `맞습니다. ${fault.explanation}` };
    recordEvent(world, 'capture-answer', { causeId, correct: result.correct, enough: result.enough, faultId: world.hiddenFault ?? null });
    world.captureAnswer = { causeId, ...result };
    return result;
  }

  /* ---------- 5. 단계 판정 도우미 ---------- */

  const currentPackets = context => context.capture()?.packets ?? [];
  const kindsInOrder = (items, kinds) => {
    let index = 0;
    for (const item of items) if (item.kind === kinds[index]) index += 1;
    return index >= kinds.length;
  };
  // 지금 캡처에서 이 단계 들어온 뒤 고른 행이 kinds 순서를 담고 있는지
  const selectedInOrder = (context, kinds) => {
    const captureId = context.capture()?.id;
    return kindsInOrder(context.eventsSinceStep('capture-select').filter(event => event.captureId === captureId), kinds);
  };
  const fieldChosen = (context, kind, fieldIds) => context.eventsSinceStep('capture-field').some(event => event.kind === kind && fieldIds.includes(event.fieldId));
  // 이 단계에서 적용했거나, 앞 단계에서 적용해 지금도 걸려 있는 필터면 인정함
  const filterUsed = (context, pattern) => pattern.test(context.capture()?.filterText ?? '') || context.eventsSinceStep('capture-filter').some(event => event.ok && pattern.test(event.text));
  const startedSinceStep = context => context.eventsSinceStep('capture-start').length > 0;

  // 정리 보고서의 "관찰한 패킷" 칸: 사용자가 실제로 읽은 필드를 번호와 함께 적음
  const observedText = (context, kinds) => {
    const seen = new Map();
    for (const event of context.eventsOfType('capture-select')) {
      if (kinds.includes(event.kind)) seen.set(`${event.captureId}-${event.number}`, `캡처 ${event.captureId} 의 ${event.number}번 ${KIND_LABELS[event.kind] ?? event.kind}`);
    }
    for (const event of context.eventsOfType('capture-field')) {
      if (kinds.includes(event.kind)) seen.set(`${event.captureId}-${event.number}`, `캡처 ${event.captureId} 의 ${event.number}번 ${KIND_LABELS[event.kind] ?? event.kind}: ${event.fieldId} = ${event.text}`);
    }
    return seen.size ? [...seen.values()].join(' / ') : '(고르거나 읽은 패킷이 없습니다)';
  };

  return {
    KIND_LABELS, FILTER_EXAMPLES, FIELD_TYPES,
    capturePoints, defaultPoint, ensureCapture, setPoint, startCapture, stopCapture,
    rowOf, layersOf, compileFilter, applyFilter, visiblePackets, packetOf, selectPacket, chooseField, removeEvidence, answerCause,
    helpers: { currentPackets, kindsInOrder, selectedInOrder, fieldChosen, filterUsed, startedSinceStep, observedText },
  };
})();

/* ---------- 패킷 분석 실습실 시작 구성과 실습 두 개 ---------- */

// 같은 네트워크의 PC 두 대와 스위치. ARP 캐시는 비어 있음. variant 'typo' 는 PC2 주소를 잘못 넣은 복습 장애
FreeLab.registerStart('pcap-pair', variant => {
  let world = FreeLab.emptyWorld();
  for (const kind of ['pc', 'pc', 'switch']) world = FreeLab.addDevice(world, kind).world;
  world = FreeLab.connectPorts(world, 'pc1', 'eth0', 'sw1', 'Fa0/1').world;
  world = FreeLab.connectPorts(world, 'pc2', 'eth0', 'sw1', 'Fa0/2').world;
  const api = NetEngine.createSetupApi(world);
  api.setIp('pc1', '192.168.0.11', '255.255.255.0');
  api.setIp('pc2', variant === 'typo' ? '192.168.0.21' : '192.168.0.12', '255.255.255.0');
  if (variant === 'typo') world.hiddenFault = 'pc2-address';
  NetEngine.refreshNetworkState(world);
  world.events = [];
  return world;
});

// 소규모 사무실 복제에서 외부 웹 서버의 웹 서비스만 끈 상태. variant 'review' 는 웹 서비스 꺼짐과 NAT 빠짐 중 하나를 숨겨서 냄
FreeLab.registerStart('pcap-web', variant => {
  const pick = variant === 'review' ? (Math.random() < 0.5 ? 'service-off' : 'nat-missing') : variant === 'review-nat' ? 'nat-missing' : variant === 'review-off' ? 'service-off' : null;
  const world = FreeLab.officeWorld({ withNat: pick !== 'nat-missing' });
  if (pick !== 'nat-missing') FreeLab.setWebService(world, 'web', false);
  if (pick) world.hiddenFault = pick;
  world.events = [];
  return world;
});

const PACKET_LAB_TERMS = [
  { term: '캡처 지점', english: 'capture point', meaning: '패킷을 엿보는 포트입니다. 그 포트를 실제로 지난 프레임만 보입니다. 다른 곳의 1:1 통신은 보이지 않습니다.' },
  { term: '표시 필터', english: 'display filter', meaning: '이미 잡은 패킷 중 보고 싶은 것만 보여 주는 조건입니다. 지우면 숨겼던 패킷이 다시 보입니다. 예: arp, icmp, tcp.port == 80' },
  { term: '브로드캐스트 MAC', english: 'ff:ff:ff:ff:ff:ff', meaning: '같은 네트워크의 모든 장비에게 보내는 목적지 주소입니다. ARP 요청이 이 주소를 씁니다.' },
  { term: 'ARP 캐시', english: 'ARP cache', meaning: 'ARP 로 알아낸 IP 와 MAC 짝을 잠시 적어 둔 표입니다. 남아 있으면 다시 묻지 않습니다. PC 에서 arp -a 로 봅니다.' },
  { term: 'TCP 플래그', english: 'SYN, ACK, RST', meaning: 'SYN 은 연결 요청, ACK 는 받았다는 확인, RST 는 연결 거절이나 강제 종료입니다.' },
  { term: '3-way handshake', english: 'SYN → SYN, ACK → ACK', meaning: 'TCP 연결을 여는 세 번의 주고받기입니다. 이것이 끝나야 HTTP 요청이 나갑니다.' },
];

const PACKET_HELPERS = PacketLab.helpers;
const PRIVATE_ADDRESS = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

const captureStartStep = {
  id: 'cap-start',
  instruction: '<strong>패킷 캡처</strong> 창에서 캡처 지점이 <strong>PC1 eth0</strong> 인지 확인하고 "캡처 시작"을 누르세요.',
  check: context => PACKET_HELPERS.startedSinceStep(context) && Boolean(context.capture()?.running),
  hints: ['3D 화면 아래쪽 "패킷 캡처" 창입니다. 닫혀 있으면 실습 안내 탭의 "캡처 창 열기"를 누릅니다.', '캡처 지점은 캡처 창의 목록이나 구성도 탭에서 포트 이름을 눌러 바꿉니다. 처음에는 클라이언트 PC1 eth0 이 골라져 있습니다.'],
  answer: '캡처 지점 PC1 eth0 → "캡처 시작"',
  explanation: '이제부터 PC1 eth0 을 지나는 프레임만 목록에 쌓입니다. 시작하기 전에 오간 트래픽은 기록되지 않습니다.',
};

const captureStopStep = {
  id: 'cap-stop',
  instruction: '"캡처 중지"를 누르세요. 멈춘 뒤의 트래픽은 목록에 더해지지 않아서 차분히 읽을 수 있습니다.',
  check: context => context.eventsSinceStep('capture-stop').length > 0 && PACKET_HELPERS.currentPackets(context).length >= 4,
  hints: ['캡처 창 맨 위 "캡처 중지" 버튼입니다.', '목록에 패킷이 네 개 이상 있어야 넘어갑니다. 없으면 다시 시작하고 트래픽을 만드세요.'],
  answer: '"캡처 중지"',
  explanation: '실무에서도 문제 상황을 재현한 직후 캡처를 멈추고 읽습니다.',
};

const answerStep = hints => ({
  id: 'r-answer',
  instruction: '근거가 되는 패킷 필드를 증거로 담으세요. 복습 모드에서는 상세 계층의 필드를 누르면 담깁니다. 그다음 캡처 창 아래 "원인 답하기"에서 원인을 고르고 "답하기"를 누릅니다. 증거가 부족하다고 나오면 알려 준 곳에서 다시 캡처하세요.',
  check: context => context.eventsSinceStep('capture-answer').some(event => event.correct && event.enough),
  hints,
  answer: '증거 패킷의 필드를 담고 원인을 골라 답합니다.',
  explanation: '패킷이 보여 주는 사실(관찰)과 그 사실에서 내린 결론(판단)을 나눠서 답했습니다.',
});

const PCAP_ARP_LAB = {
  id: 'pcap-arp',
  number: null,
  free: true,
  packet: true,
  start: 'pcap-pair',
  capturePoint: { deviceId: 'pc1', portName: 'eth0' },
  // 캡처 창 통신 버튼의 처음 출발지와 목적지. 장비에 없는 주소여도 목적지로 고를 수 있음
  trafficTarget: { sourceId: 'pc1', address: '192.168.0.12' },
  group: '패킷 분석 실습실',
  title: '패킷 분석 1: 처음 ping 을 보내면 왜 ARP 가 먼저 보일까요?',
  goal: 'PC1 포트에서 캡처하며 PC2 로 ping 을 보내고, ICMP 보다 먼저 오가는 ARP 요청과 응답의 필드를 읽습니다. ARP 캐시가 남아 있을 때 캡처가 어떻게 달라지는지 비교합니다.',
  situation: '같은 네트워크에 PC1(192.168.0.11)과 PC2(192.168.0.12)가 스위치로 연결되어 있습니다. 두 PC 모두 ARP 캐시가 비어 있습니다.',
  terms: PACKET_LAB_TERMS,
  steps: [
    captureStartStep,
    {
      id: 'cap-ping',
      instruction: 'PC1 에서 PC2(192.168.0.12)로 ping 을 보내세요. 캡처 창의 "ping 보내기"나 PC1 명령 프롬프트의 <code>ping 192.168.0.12</code> 둘 다 됩니다.',
      check: context => PACKET_HELPERS.kindsInOrder(PACKET_HELPERS.currentPackets(context), ['arp-request', 'arp-reply', 'icmp-echo', 'icmp-reply']),
      hints: ['캡처 창의 "ping 보내기"는 실습 안내 탭 통신 테스트의 출발지와 목적지를 씁니다.', '출발지 PC1, 목적지 PC2 (192.168.0.12) 입니다.'],
      answer: '캡처 창 "ping 보내기" 또는 PC1 명령 프롬프트 ping 192.168.0.12',
      explanation: '목록에 ARP 두 줄이 ICMP 보다 먼저 쌓였습니다. 왜 그런지 필드를 읽어 확인합니다.',
    },
    captureStopStep,
    {
      id: 'arp-filter',
      instruction: '표시 필터 칸에 <code>arp</code> 를 입력하고 "적용"을 누르세요.',
      check: context => PACKET_HELPERS.filterUsed(context, /^arp$/i),
      hints: ['캡처 창 가운데 "표시 필터" 칸입니다.', '예제 버튼 "arp"를 눌러도 칸에 들어갑니다. 적용을 눌러야 걸러집니다.'],
      answer: '표시 필터: arp → 적용',
      explanation: 'ARP 요청과 응답 두 줄만 남았습니다. 나머지는 지워진 게 아니라 숨겨진 것입니다.',
    },
    {
      id: 'arp-dst-mac',
      instruction: 'ARP 요청 행(Who has 192.168.0.12?)을 고르고, 아래 상세에서 <strong>Ethernet II</strong> 를 펼쳐 <strong>목적지 MAC (eth.dst)</strong> 필드를 누르세요.',
      check: context => PACKET_HELPERS.fieldChosen(context, 'arp-request', ['eth.dst']),
      hints: ['요약 열이 "Who has 192.168.0.12? Tell 192.168.0.11" 인 행입니다.', '상세의 두 번째 계층 Ethernet II 를 펼치면 맨 위가 목적지 MAC 입니다.'],
      answer: 'ARP 요청 행 → Ethernet II → eth.dst = ff:ff:ff:ff:ff:ff',
      explanation: 'ff:ff:ff:ff:ff:ff 는 브로드캐스트입니다. PC1 은 아직 PC2 의 MAC 을 몰라서 같은 네트워크 모두에게 "192.168.0.12 쓰는 장비, MAC 알려 주세요"라고 물었습니다. 바로 아래 ARP 응답의 보낸 장비 MAC(arp.src.hw_mac)이 PC2 의 MAC 입니다.',
    },
    {
      id: 'icmp-dst-ip',
      instruction: '필터를 <code>icmp</code> 로 바꿔 적용하고, ICMP 요청 행(Echo (ping) request)을 골라 <strong>Internet Protocol Version 4</strong> 의 <strong>목적지 IP (ip.dst)</strong> 를 누르세요.',
      check: context => PACKET_HELPERS.filterUsed(context, /^icmp$/i) && PACKET_HELPERS.fieldChosen(context, 'icmp-echo', ['ip.dst']),
      hints: ['예제 버튼 "icmp" → 적용 → request 행입니다.', 'IPv4 계층의 마지막 줄이 목적지 IP 입니다. 같은 패킷의 Ethernet 목적지 MAC 도 비교해 보세요.'],
      answer: '필터 icmp → Echo (ping) request 행 → IPv4 → ip.dst = 192.168.0.12',
      explanation: 'ICMP 요청의 목적지 IP 는 192.168.0.12 입니다. 같은 패킷의 Ethernet 목적지 MAC 은 이제 브로드캐스트가 아니라 PC2 의 MAC 입니다. ARP 로 알아낸 값을 그대로 쓴 것입니다.',
    },
    {
      id: 'order',
      instruction: '필터 칸을 비우고 적용(또는 "지우기")해서 숨겼던 패킷을 다시 보이게 한 뒤, ARP 요청 → ARP 응답 → ICMP 요청 → ICMP 응답 행을 차례로 고르세요.',
      check: context => context.eventsSinceStep('capture-filter').some(event => event.ok && event.text === '')
        && PACKET_HELPERS.selectedInOrder(context, ['arp-request', 'arp-reply', 'icmp-echo', 'icmp-reply']),
      hints: ['필터 칸 옆 "지우기" 버튼이 필터를 비우고 바로 적용합니다.', '번호 순서대로 위에서부터 고르면 됩니다. 상대 시간 열도 함께 보세요.'],
      answer: '지우기 → 1번 ARP 요청 → 2번 ARP 응답 → 3번 ICMP 요청 → 4번 ICMP 응답',
      explanation: 'ARP 가 끝나야 ICMP 가 나갑니다. 이더넷 프레임은 목적지 MAC 을 채워야 보낼 수 있는데, 그 값을 ARP 로 먼저 알아내야 하기 때문입니다.',
    },
    {
      id: 'recapture',
      instruction: '"캡처 시작"으로 새 캡처를 만들고, 바로 다시 PC1 에서 PC2 로 ping 을 보내세요.',
      check: context => PACKET_HELPERS.startedSinceStep(context)
        && PACKET_HELPERS.kindsInOrder(PACKET_HELPERS.currentPackets(context), ['icmp-echo', 'icmp-reply'])
        && !PACKET_HELPERS.currentPackets(context).some(packet => packet.kind.startsWith('arp')),
      hints: ['캡처를 다시 시작하면 번호가 1부터 새로 매겨집니다.', '같은 ping 을 한 번 더 보내면 됩니다.'],
      answer: '캡처 시작 → ping 보내기',
      explanation: '이번 캡처에는 ARP 가 없고 ICMP 만 있습니다.',
    },
    {
      id: 'arp-cache',
      instruction: '"ARP 가 안 보인다"는 것만으로 이유를 정하지 말고 확인합니다. PC1 명령 프롬프트에서 <code>arp -a</code> 로 ARP 캐시를 보세요.',
      check: context => context.eventsSinceStep('arp').some(event => event.deviceId === 'pc1' && event.option === 'a' && (event.entries ?? []).includes('192.168.0.12')),
      hints: ['실습 안내 탭 장비 칸의 PC1 "명령 프롬프트"입니다.', 'arp -a 를 입력합니다.'],
      answer: 'PC1 명령 프롬프트: arp -a',
      explanation: '캐시에 192.168.0.12 와 PC2 의 MAC 이 남아 있습니다. 그래서 두 번째 ping 은 묻지 않고 바로 보냈습니다. 캡처에서 무언가가 안 보이면 "보낼 필요가 없었는지"를 장비 상태로 확인하고 판단합니다. arp -d 로 캐시를 지우고 다시 캡처하면 ARP 가 다시 보입니다.',
    },
  ],
  summary: '처음 보내는 IP 패킷은 목적지 MAC 을 몰라서 ARP 브로드캐스트로 먼저 묻습니다. 응답으로 배운 MAC 은 ARP 캐시에 남아, 다음 ping 에서는 ARP 없이 바로 ICMP 가 나갑니다. 캡처에서 패킷이 안 보일 때는 장비 상태로 이유를 확인합니다.',
  reportLabels: { symptom: '질문', evidence: '관찰한 패킷 (번호, 필드, 값)', cause: '판단', fix: '비교와 확인' },
  report: {
    symptom: '처음 ping 을 보내면 ICMP 보다 ARP 가 먼저 보이는 이유',
    evidence: context => PACKET_HELPERS.observedText(context, ['arp-request', 'arp-reply', 'icmp-echo', 'icmp-reply']),
    cause: 'PC1 은 PC2 의 MAC 을 몰라서 ARP 브로드캐스트(eth.dst ff:ff:ff:ff:ff:ff)로 먼저 묻고, 응답에서 배운 MAC 을 ICMP 프레임의 목적지 MAC 으로 씀',
    fix: '두 번째 캡처에는 ARP 가 없었음. PC1 arp -a 로 캐시에 192.168.0.12 가 남아 있는 것을 확인한 뒤 "캐시 때문"이라고 판단함',
  },
  causes: [
    { id: 'pc2-address', label: 'PC2 의 IP 주소가 192.168.0.12 가 아님' },
    { id: 'pc2-link', label: 'PC2 의 랜선이 빠져 있음' },
    { id: 'pc1-arp', label: 'PC1 이 ARP 요청을 보내지 않음' },
    { id: 'switch-block', label: '스위치가 브로드캐스트를 막음' },
  ],
  faults: [
    {
      id: 'pc2-address',
      causeId: 'pc2-address',
      enough: evidence => evidence.some(item => ['arp.src.proto_ipv4', 'ip.src'].includes(item.fieldId) && item.value === '192.168.0.21'),
      advice: 'PC1 eth0 에서는 PC1 이 보낸 ARP 요청에 대답이 없다는 것만 보입니다. 대답이 없다는 사실만으로는 PC2 가 꺼졌는지, 주소가 다른지 가를 수 없습니다. PC2 쪽 포트(SW1 Fa0/2 나 PC2 eth0)에서 다시 캡처하고, PC2 가 직접 보내는 패킷(통신 테스트 출발지를 PC2 로 바꿔 PC1 으로 ping)을 잡아 PC2 가 실제로 쓰는 IP 를 증거로 담으세요.',
      explanation: 'PC2 가 보낸 ARP 요청의 보낸 장비 IP(arp.src.proto_ipv4)가 192.168.0.21 입니다. PC2 는 192.168.0.12 가 자기 주소가 아니라서 PC1 의 질문에 대답하지 않았습니다.',
    },
  ],
  review: {
    start: 'pcap-pair:typo',
    situation: 'PC1 에서 PC2(192.168.0.12)로 ping 이 되지 않는다는 연락이 왔습니다. 무엇이 잘못됐는지는 아직 모릅니다.',
    steps: [
      {
        id: 'r-capture',
        instruction: '캡처를 시작하고 PC1 에서 192.168.0.12 로 ping 을 보내 무엇이 보이는지 기록하세요.',
        check: context => PACKET_HELPERS.currentPackets(context).some(packet => packet.kind === 'arp-request'),
        hints: ['캡처 지점 PC1 eth0 → 캡처 시작 → ping 보내기', '대답이 오는지, 무엇이 반복되는지 보세요.'],
        answer: '캡처 시작 → ping 192.168.0.12',
        explanation: 'ARP 요청은 나갔지만 ARP 응답이 없습니다 (ping 을 더 보내면 요청만 계속 쌓입니다). 이것은 관찰입니다. 아직 원인은 모릅니다.',
      },
      answerStep(['PC1 쪽에는 대답 없는 ARP 요청만 보입니다. 이것만으로는 PC2 가 꺼졌는지, 주소가 다른지 알 수 없습니다.', 'PC2 가 직접 보내는 패킷을 잡아 보세요. 통신 테스트 출발지를 PC2 로 바꿔 PC1 으로 ping 하면, ARP 요청의 보낸 장비 IP(arp.src.proto_ipv4)에 PC2 가 실제로 쓰는 주소가 보입니다.']),
    ],
    summary: '대답이 없다는 관찰만으로는 원인을 정하지 않습니다. 상대가 직접 보내는 패킷을 잡아 실제 주소를 확인한 뒤 판단했습니다.',
    reportLabels: { symptom: '증상', evidence: '관찰한 패킷 (번호, 필드, 값)', cause: '판단', fix: '해결' },
    report: {
      symptom: 'PC1 에서 PC2(192.168.0.12)로 ping 실패',
      evidence: context => PACKET_HELPERS.observedText(context, ['arp-request', 'arp-reply', 'icmp-echo', 'icmp-reply']),
      cause: 'PC2 의 실제 IP 가 192.168.0.21 이라서 192.168.0.12 를 묻는 ARP 에 대답하지 않음',
      fix: 'PC2 의 IP 를 192.168.0.12 로 고친 뒤 다시 캡처해서 ARP 응답과 ICMP 응답을 확인함',
    },
  },
};

const PCAP_WEB_LAB = {
  id: 'pcap-web',
  number: null,
  free: true,
  packet: true,
  start: 'pcap-web',
  capturePoint: { deviceId: 'pc1', portName: 'eth0' },
  trafficTarget: { sourceId: 'pc1', address: '198.51.100.20' },
  group: '패킷 분석 실습실',
  title: '패킷 분석 2: ping 은 되는데 웹페이지가 안 열려요',
  goal: '같은 서버에 ping 과 웹 접속을 보내고 icmp, tcp.port == 80 필터로 나눠 봅니다. 서버에는 도달하지만 80번 포트가 닫혀 SYN 에 RST, ACK 가 오는 것을 찾고, 웹 서비스를 켠 뒤 3-way handshake 와 HTTP 요청, 응답을 확인합니다.',
  situation: '영업팀: "www.example.com(198.51.100.20)이 안 열려요. ping 은 잘 가요." 서버 담당자가 자리를 비워 패킷으로 원인을 찾아야 합니다.',
  terms: PACKET_LAB_TERMS,
  steps: [
    captureStartStep,
    {
      id: 'traffic',
      instruction: 'PC1 에서 외부 웹 서버(198.51.100.20)로 ping 을 한 번 보내고, 이어서 웹 접속을 하세요. 캡처 창의 "ping 보내기", "웹 접속" 버튼이나 PC1 명령 프롬프트, 웹 브라우저 어느 쪽이든 됩니다.',
      check: context => {
        const packets = PACKET_HELPERS.currentPackets(context);
        return packets.some(packet => packet.kind === 'icmp-reply') && packets.some(packet => packet.kind === 'tcp-syn');
      },
      hints: ['캡처 창의 두 버튼은 실습 안내 탭 통신 테스트의 출발지(PC1)와 목적지(외부 웹 서버)를 씁니다.', 'ping 한 번, 웹 접속 한 번이면 됩니다.'],
      answer: 'ping 보내기 → 웹 접속',
      explanation: 'ICMP 와 TCP 패킷이 섞여 쌓였습니다. 필터로 나눠 봅니다.',
    },
    captureStopStep,
    {
      id: 'icmp-reply',
      instruction: '필터 <code>icmp</code> 를 적용하고 Echo (ping) reply 행을 골라 IPv4 의 <strong>출발지 IP (ip.src)</strong> 를 누르세요.',
      check: context => PACKET_HELPERS.filterUsed(context, /^icmp$/i) && PACKET_HELPERS.fieldChosen(context, 'icmp-reply', ['ip.src']),
      hints: ['요약이 "Echo (ping) reply" 인 행입니다.', 'IPv4 계층의 출발지 IP 를 누릅니다.'],
      answer: '필터 icmp → Echo (ping) reply → ip.src = 198.51.100.20',
      explanation: '관찰: 198.51.100.20 이 보낸 Echo 응답이 PC1 포트에 도착했습니다. 판단: 서버까지 IP 로 가고 오는 길은 정상입니다. 하지만 이것이 웹 서비스가 살아 있다는 뜻은 아닙니다.',
    },
    {
      id: 'tcp-syn',
      instruction: '필터를 <code>tcp.port == 80</code> 으로 바꿔 적용하고 PC1 이 보낸 [SYN] 행을 고르세요.',
      check: context => PACKET_HELPERS.filterUsed(context, /^tcp\.port\s*==\s*80$/i) && context.eventsSinceStep('capture-select').some(event => event.kind === 'tcp-syn'),
      hints: ['예제 버튼 "tcp.port == 80" → 적용', '요약에 [SYN] 이 있는 행입니다. 목적지 포트가 80 입니다.'],
      answer: '필터 tcp.port == 80 → [SYN] 행',
      explanation: '관찰: PC1 이 서버의 80번 포트로 연결 요청(SYN)을 보냈습니다.',
    },
    {
      id: 'tcp-rst',
      instruction: '서버가 그 SYN 에 보낸 [RST, ACK] 행을 골라 TCP 의 <strong>플래그 (tcp.flags)</strong> 를 누르세요.',
      check: context => PACKET_HELPERS.fieldChosen(context, 'tcp-rst', ['tcp.flags', 'tcp.flags.reset']),
      hints: ['[SYN] 바로 아래 행입니다. 출발지가 198.51.100.20 입니다.', 'TCP 계층의 플래그 줄을 누릅니다. RST 와 ACK 가 함께 켜져 있습니다.'],
      answer: '[RST, ACK] 행 → TCP → tcp.flags = 0x014 (RST, ACK)',
      explanation: '관찰: 80번 포트로 보낸 SYN 에 서버가 RST, ACK 로 답했습니다. 판단: 서버에는 도착했지만 80번 포트에서 기다리는 프로그램(웹 서비스)이 없어 연결을 거절했습니다. 응답이 아예 없었다면 서버까지 못 간 것인지, 응답이 돌아오지 못한 것인지 알 수 없으니 서버 쪽 포트에서 다시 캡처해야 합니다.',
    },
    {
      id: 'service-on',
      instruction: '이제 고쳐 봅니다. 실습 안내 탭의 <strong>장비</strong> 칸에서 외부 웹 서버의 "웹 서비스 켜기"를 누르세요.',
      check: context => context.webServiceOf('web') === 'on',
      hints: ['실습 안내 탭 아래쪽 장비 목록입니다.', '외부 웹 서버 줄의 "웹 서비스 켜기" 버튼입니다.'],
      answer: '외부 웹 서버 → 웹 서비스 켜기',
      explanation: '서버의 80번 포트에서 웹 서비스가 다시 기다립니다.',
    },
    {
      id: 'recapture-web',
      instruction: '"캡처 시작"으로 새 캡처를 만들고 PC1 에서 웹 접속을 다시 하세요.',
      check: context => PACKET_HELPERS.startedSinceStep(context)
        && PACKET_HELPERS.kindsInOrder(PACKET_HELPERS.currentPackets(context), ['tcp-syn', 'tcp-syn-ack', 'tcp-ack', 'http-get', 'http-response']),
      hints: ['고친 뒤에는 반드시 새로 캡처해서 확인합니다.', '캡처 시작 → 웹 접속'],
      answer: '캡처 시작 → 웹 접속',
      explanation: '이번에는 TCP 연결이 열리고 HTTP 가 오갔습니다.',
    },
    {
      id: 'handshake',
      instruction: '필터 <code>tcp.port == 80</code> 에서 [SYN] → [SYN, ACK] → [ACK] 행을 차례로 고르세요.',
      check: context => PACKET_HELPERS.filterUsed(context, /^tcp\.port\s*==\s*80$/i) && PACKET_HELPERS.selectedInOrder(context, ['tcp-syn', 'tcp-syn-ack', 'tcp-ack']),
      hints: ['필터 칸 아래에 "적용된 필터 tcp.port == 80" 이 보이면 그대로 두면 됩니다. 다른 필터면 예제 버튼 tcp.port == 80 을 누르세요.', '위에서부터 세 줄입니다. Seq, Ack 값이 0 → 0, 1 → 1, 1 로 바뀌는 것도 보세요.'],
      answer: '[SYN] → [SYN, ACK] → [ACK]',
      explanation: '3-way handshake 입니다. 서버가 RST 대신 SYN, ACK 로 답해서 연결이 열렸습니다.',
    },
    {
      id: 'http',
      instruction: '필터를 <code>http</code> 로 바꿔 적용하고 HTTP 요청(GET / HTTP/1.1)과 응답(HTTP/1.1 200 OK) 행을 차례로 고른 뒤, 응답의 <strong>상태 코드 (http.response.code)</strong> 를 누르세요.',
      check: context => PACKET_HELPERS.filterUsed(context, /^http$/i) && PACKET_HELPERS.selectedInOrder(context, ['http-get', 'http-response']) && PACKET_HELPERS.fieldChosen(context, 'http-response', ['http.response.code']),
      hints: ['예제 버튼 "http" → 적용', '응답 행의 Hypertext Transfer Protocol 계층에 상태 코드가 있습니다.'],
      answer: '필터 http → GET 행 → 200 OK 행 → http.response.code = 200',
      explanation: '관찰: 서버가 200 OK 와 페이지를 보냈습니다. 판단: 웹 서비스가 정상으로 돌아왔습니다.',
    },
  ],
  summary: 'ping 성공은 IP 로 서버까지 갈 수 있다는 뜻일 뿐입니다. 웹이 안 되면 tcp.port == 80 으로 서버가 SYN 에 무엇으로 답하는지 봅니다. RST, ACK 는 "도착했지만 그 포트에 서비스가 없음", 응답 없음은 "어디서 막혔는지 아직 모름"이라 다른 지점에서 다시 캡처해야 합니다.',
  reportLabels: { symptom: '증상', evidence: '관찰한 패킷 (번호, 필드, 값)', cause: '판단', fix: '해결과 다시 관찰' },
  report: {
    symptom: 'ping 은 성공하는데 웹페이지가 열리지 않음',
    evidence: context => PACKET_HELPERS.observedText(context, ['icmp-reply', 'tcp-syn', 'tcp-rst']),
    cause: 'ICMP 응답이 왔으므로 서버까지 IP 통신은 됨. 80번 SYN 에 RST, ACK 가 왔으므로 서버의 웹 서비스(TCP 80)가 꺼져 있었음',
    fix: context => `웹 서비스를 켜고 새로 캡처함. ${PACKET_HELPERS.observedText(context, ['tcp-syn-ack', 'tcp-ack', 'http-get', 'http-response'])}`,
  },
  causes: [
    { id: 'web-service-off', label: '서버의 웹 서비스(TCP 80)가 꺼져 있음' },
    { id: 'nat-missing', label: '공유기가 사설 주소를 바꾸지 않고 내보냄 (NAT 없음)' },
    { id: 'server-down', label: '웹 서버가 꺼져 있거나 랜선이 빠짐' },
    { id: 'pc-gateway', label: 'PC1 의 기본 게이트웨이가 틀림' },
  ],
  faults: [
    {
      id: 'service-off',
      causeId: 'web-service-off',
      enough: evidence => evidence.some(item => item.kind === 'tcp-rst' && ['tcp.flags', 'tcp.flags.reset'].includes(item.fieldId)),
      advice: 'PC1 이 SYN 을 보냈다는 것만으로는 부족합니다. 서버가 그 SYN 에 무엇으로 답했는지 찾아 그 패킷의 TCP 플래그를 증거로 담으세요. 필터 tcp.port == 80 이 도움이 됩니다.',
      explanation: '서버가 SYN 에 RST, ACK 로 답했습니다. 서버까지 길은 열려 있고 80번 포트에서 기다리는 웹 서비스만 없습니다.',
    },
    {
      id: 'nat-missing',
      causeId: 'nat-missing',
      enough: evidence => evidence.some(item => (['web', 'isp'].includes(item.deviceId) || (item.deviceId === 'r1' && item.portName === 'Gi0/1'))
        && ['ip.src', 'ip.dst'].includes(item.fieldId) && PRIVATE_ADDRESS.test(String(item.value))),
      advice: 'PC1 eth0 에서는 요청만 있고 응답이 보이지 않습니다. 응답이 안 보인다는 것만으로는 서버가 꺼졌는지, 응답이 돌아오는 길이 끊겼는지 알 수 없습니다. 캡처를 멈추고 지점을 공유기 바깥(인터넷 공유기 R1 Gi0/1)이나 서버 쪽(외부 웹 서버 eth0)으로 바꿔 다시 캡처한 뒤, 그곳에서 보이는 요청의 출발지 IP 를 증거로 담으세요.',
      explanation: '공유기 바깥에서도 출발지가 사설 주소 192.168.0.11 그대로입니다. 서버는 응답했지만 통신사 라우터가 사설 주소로 돌아가는 길을 몰라 응답이 PC 까지 오지 못했습니다. 공유기에 NAT(PAT) 가 없습니다.',
    },
  ],
  review: {
    start: 'pcap-web:review',
    situation: '직원: "외부 웹 서버(198.51.100.20) 페이지가 안 열려요." 무엇이 고장 났는지는 알려지지 않았습니다.',
    steps: [
      {
        id: 'r-capture',
        instruction: '캡처를 시작하고 PC1 에서 198.51.100.20 으로 ping 과 웹 접속을 해 보세요.',
        check: context => {
          const packets = PACKET_HELPERS.currentPackets(context);
          return packets.some(packet => packet.kind === 'icmp-echo') && packets.some(packet => packet.kind === 'tcp-syn');
        },
        hints: ['캡처 시작 → ping 보내기 → 웹 접속', '요청마다 응답이 있는지 보세요.'],
        answer: '캡처 시작 → ping → 웹 접속',
        explanation: '요청과 응답을 나눠 보면 어디까지 됐는지 보입니다.',
      },
      answerStep(['응답이 있는지부터 봅니다. 필터 icmp, tcp.port == 80 으로 요청과 응답을 나눠 봅니다.', 'PC1 쪽에서 응답이 하나도 안 보이면 그것만으로는 원인을 정할 수 없습니다. 캡처를 멈추고 지점을 공유기 바깥(R1 Gi0/1)이나 서버 쪽(WEB eth0)으로 바꿔 다시 캡처하고, 요청이 어떤 출발지 IP 로 나가는지 보세요.']),
    ],
    summary: '응답이 있으면 그 응답의 내용(RST, ACK 같은 플래그)이 증거가 되고, 응답이 없으면 다른 지점에서 다시 캡처해 요청이 어떻게 나갔는지가 증거가 됩니다.',
    reportLabels: { symptom: '증상', evidence: '관찰한 패킷 (번호, 필드, 값)', cause: '판단', fix: '해결' },
    report: {
      symptom: '외부 웹 서버 페이지가 열리지 않음',
      evidence: context => PACKET_HELPERS.observedText(context, ['icmp-echo', 'icmp-reply', 'tcp-syn', 'tcp-syn-ack', 'tcp-rst']),
      cause: context => (context.hiddenFault?.() === 'nat-missing' ? '공유기 바깥에서도 출발지가 사설 주소라서 응답이 돌아오지 못함. 공유기 NAT 없음' : '서버가 80번 SYN 에 RST, ACK 로 답함. 웹 서비스 꺼짐'),
      fix: context => (context.hiddenFault?.() === 'nat-missing' ? '공유기에 PAT 를 넣고 다시 캡처해 응답을 확인함' : '웹 서비스를 켜고 다시 캡처해 SYN, ACK 와 HTTP 200 을 확인함'),
    },
  },
};

LAB_DEFINITIONS.push(PCAP_ARP_LAB, PCAP_WEB_LAB);
