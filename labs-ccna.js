'use strict';
// CCNA 준비 실습(12~20)과 시험 범위 연결 정보임. labs.js 의 장비 도우미와 LAB_DEFINITIONS 를 그대로 이어 씀.
// labs.js 다음, engine.js 앞에서 불러옴.
//
// labs.js 구조에 더해 쓰는 필드
//   group        : 실습 선택 목록의 묶음 이름
//   ccna         : [{ topic, v11, v20 }] 시험 항목 번호. 한쪽 버전에 없으면 null
//   support      : 시험 범위를 이해하기 위한 보조 실습이면 그 이유
//   situation    : 회사에서 들을 법한 시작 상황
//   reportLabels : 마친 뒤 정리 표의 칸 이름 (기본: 증상, 확인한 증거, 원인, 해결 방법)
//   report       : { symptom, evidence, cause, fix } 정리 내용. 문자열 또는 context 함수
//   review       : 같은 개념을 새 장애로 푸는 복습 모드 { situation, setup(api), steps, report, summary }
//   step.command : 처음 나오는 명령 안내 { where, os: 'pc' | 'ios', text, look }
//   topology.diagram : 구성도 탭의 장비 좌표 { width, height, nodes: { 장비 id: [x, y] } }
//   topology.docLinks: 문서(구성도)에 적힌 연결. 실제 배선과 다를 수 있음

/* ---------- 시험 범위 정보 (2026-12-07 Cisco 공식 자료로 확인) ---------- */

const CCNA_EXAM_INFO = {
  checkedOn: '2026-12-07',
  v11: { name: 'CCNA 200-301 v1.1', url: 'https://learningcontent.cisco.com/documents/marketing/exam-topics/200-301-CCNA-v1.1.pdf' },
  v20: { name: 'CCNA 200-301 v2.0', url: 'https://learningcontent.cisco.com/documents/marketing/exam-topics/200-301_CCNA_v2.0_Exam_Topics_PDF.pdf', firstTestDate: '2027-02-03' },
  note: '시험 날짜를 정하기 전까지는 두 버전에 함께 있는 항목을 먼저 합니다. v2.0 첫 응시일은 2027년 2월 3일입니다.',
};

// 기존 실습 1~11 의 시험 항목 연결
const CCNA_TOPICS_FOR_BASIC_LABS = {
  'lab1-cabling': [{ topic: '케이블과 인터페이스 종류, 연결 문제', v11: '1.3, 1.4', v20: '1.1' }],
  'lab2-ip-ping': [{ topic: 'IPv4 주소 설정과 확인', v11: '1.6, 1.10', v20: '1.3, 1.6' }],
  'lab3-troubleshooting': [{ topic: '인터페이스, 케이블 문제와 클라이언트 IP 확인', v11: '1.4, 1.10', v20: '1.1, 1.6, 2.4' }],
  'lab4-mac-table': [{ topic: '스위칭 개념: MAC 학습, 프레임 전달, MAC 주소 테이블', v11: '1.13', v20: '2.4' }],
  'lab5-router-gateway': [{ topic: '라우터 역할, 기본 게이트웨이, 클라이언트 IP 확인', v11: '1.1.a, 1.10', v20: '1.6, 3.1' }],
  'lab6-subnetting': [{ topic: 'IPv4 서브넷 나누기, 사설 주소', v11: '1.6, 1.7', v20: '1.3' }],
  'lab7-dhcp': [{ topic: 'DHCP 역할과 클라이언트', v11: '4.3, 4.6', v20: '1.7' }],
  'lab8-dns': [{ topic: 'DNS 역할과 이름 해석 문제', v11: '4.3', v20: '4.4' }],
  'lab9-vlan-trunk': [{ topic: 'VLAN, 802.1Q 트렁크', v11: '2.1, 2.2', v20: '2.1.b, 2.2' }],
  'lab10-static-routing': [{ topic: '정적 경로 설정과 확인', v11: '3.3', v20: '3.2' }],
  'lab11-troubleshooting': [{ topic: '종합 연결 문제 해결 (VLAN, DNS)', v11: '1.10, 2.1, 4.3', v20: '1.6, 2.4, 4.4' }],
};
for (const lab of LAB_DEFINITIONS) {
  lab.group ??= '기초 실습';
  lab.ccna ??= CCNA_TOPICS_FOR_BASIC_LABS[lab.id] ?? [];
}

/* ---------- 장비 도우미 ---------- */

const AP_PORT_ROLE = 'AP 의 유선 포트입니다. 스위치와 연결하고, PoE 스위치라면 이 랜선으로 전기도 받습니다.';
const RADIO_PORT_ROLE = '무선 전파(2.4GHz)로 노트북, 휴대폰과 연결되는 자리입니다. 실제 포트는 없고 안테나입니다.';

function makeAp(id, name, hostName, position, options) {
  const ports = [];
  if (options.wired !== false) ports.push({ name: 'Gi0', label: '유선 포트 (GigabitEthernet)', role: AP_PORT_ROLE });
  if (options.radio) ports.push({ name: 'Radio0', label: '무선 (2.4GHz)', role: RADIO_PORT_ROLE, wireless: true });
  return {
    id,
    kind: 'ap',
    name,
    hostName,
    mac: `00-1A-2B-AB-00-${options.macSuffix}`,
    description: options.description,
    position,
    ports,
    model: options.model,
    powerWatts: options.powerWatts,
    powerClass: options.powerClass,
    localPower: Boolean(options.localPower),
    managed: Boolean(options.managed),
    ssid: options.ssid,
    channel: options.channel,
    signal: options.signal,
    load: options.load,
  };
}

function makeRouterWithPorts(id, name, position, macSuffix, portNames) {
  return { ...makeRouter(id, name, position, macSuffix), ports: portNames.map(portName => ({ name: portName, label: `GigabitEthernet ${portName.slice(2)}`, role: ROUTER_PORT_ROLE })) };
}

const withMac = (device, mac) => ({ ...device, mac });

/* ---------- 판정 도우미 ---------- */

// 받은 응답 수가 보낸 수와 같아야 "정상"으로 봄. sent 가 없는 옛 이벤트는 성공 여부만 봄
const cleanPingSinceStep = (context, sourceId, target, minimumCount = 1) =>
  context.eventsSinceStep('ping').some(event => event.deviceId === sourceId && event.target === target && event.success
    && (event.sent ?? 4) >= minimumCount && (event.received ?? event.sent ?? 4) === (event.sent ?? 4));
const troubledPingSinceStep = (context, sourceId, target, minimumCount = 1) =>
  context.eventsSinceStep('ping').some(event => event.deviceId === sourceId && event.target === target && (event.sent ?? 4) >= minimumCount
    && (!event.success || event.received < event.sent || event.avgMs > 50));
const ranCli = (context, deviceIds, command, filter = () => true) =>
  context.eventsSinceStep('cli').some(event => deviceIds.includes(event.deviceId) && event.command === command && filter(event));
const ranCliOnAll = (context, deviceIds, command, filter = () => true) => deviceIds.every(deviceId => ranCli(context, [deviceId], command, filter));
const viewedDiagram = (context, filter = () => true) => context.eventsSinceStep('view-diagram').some(filter);
const pingSummary = event => `${event.sent}번 중 ${event.received}번 응답 (손실 ${Math.round(((event.sent - event.received) / event.sent) * 100)}%), 평균 ${event.avgMs}ms`;

const commandGuide = (where, os, text, look) => ({ where, os, text, look });

/* ---------- 토폴로지 ---------- */

const CDP_TOPOLOGY = {
  id: 'ccna-cdp',
  deskWidth: 3.5,
  boardLines: ['구성도: SW1 Fa0/1 ↔ SW2 Fa0/1 ?', 'show cdp neighbors 로 확인'],
  devices: [
    makePc('A', [-0.95, -0.12], -1), makePc('B', [0.95, -0.12], 1),
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01'), makeSwitch('sw2', '스위치 SW2', [0, -0.05, 1], '02'),
  ],
  cables: makeCables([[[-0.55, 0.42], [-0.25, 0.46]], [[0.25, 0.46], [0.55, 0.42]], [[-0.1, 0.5], [0.1, 0.5]]]),
  docLinks: [{ id: 'uplink', label: 'SW1 ↔ SW2 업링크', ends: [{ deviceId: 'sw1', portName: 'Fa0/1' }, { deviceId: 'sw2', portName: 'Fa0/1' }] }],
  diagram: { width: 640, height: 300, nodes: { pcA: [90, 230], sw1: [230, 110], sw2: [410, 110], pcB: [550, 230] } },
};

const DUPLEX_TOPOLOGY = {
  id: 'ccna-duplex',
  deskWidth: 3.5,
  boardLines: ['PC A → SW1 ══ SW2 → 파일 서버', '업링크 Fa0/8: 속도, 듀플렉스'],
  devices: [
    makePc('A', [-0.95, -0.12], -1),
    { ...makeServer('srv1', '파일 서버 SRV1', 'SRV1', [1.0, -0.1], {}), screenText: '파일 서버', description: '사내 파일 서버입니다. 직원들이 큰 파일을 주고받습니다.' },
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01'), makeSwitch('sw2', '스위치 SW2', [0, -0.05, 1], '02'),
  ],
  cables: makeCables([[[-0.55, 0.42], [-0.25, 0.46]], [[0.25, 0.46], [0.6, 0.42]], [[-0.1, 0.5], [0.1, 0.5]]]),
  diagram: { width: 640, height: 280, nodes: { pcA: [90, 210], sw1: [230, 110], sw2: [410, 110], srv1: [550, 210] } },
};

const POE_TOPOLOGY = {
  id: 'ccna-poe',
  deskWidth: 3.5,
  boardLines: ['SW1: PoE 30W (작은 스위치)', 'SW2: PoE+ 370W'],
  devices: [
    { ...makeSwitch('sw1', '스위치 SW1 (PoE 30W)', [-0.5, -0.05, 0], '01'), hostName: 'SW1', poeBudget: 30 },
    { ...makeSwitch('sw2', '스위치 SW2 (PoE+ 370W)', [0.5, -0.05, 1], '02'), hostName: 'SW2', poeBudget: 370 },
    makeAp('ap1', 'AP1 (복도)', 'AP1', [-1.4, -0.05, 0], {
      macSuffix: '01', model: 'AIR-AP1815I', powerWatts: 15.4, powerClass: 3,
      description: '복도 천장에 달린 무선 AP 입니다. PoE 로 15.4W 를 받습니다 (802.3af, Class 3).',
    }),
    makeAp('ap2', 'AP2 (회의실, 새 장비)', 'AP2', [1.4, -0.05, 0], {
      macSuffix: '02', model: 'AIR-AP2802I', powerWatts: 30, powerClass: 4,
      description: '새로 산 Wi-Fi AP 입니다. 전력을 많이 써서 PoE+ 로 30.0W 가 필요합니다 (802.3at, Class 4).',
    }),
  ],
  cables: makeCables([[[-1.1, 0.45], [-0.8, 0.5]], [[1.1, 0.45], [0.75, 0.5]], [[-0.15, 0.5], [0.15, 0.5]]]),
  diagram: { width: 640, height: 280, nodes: { ap1: [90, 210], sw1: [230, 110], sw2: [410, 110], ap2: [550, 210] } },
};

const ARP_TOPOLOGY = {
  id: 'ccna-arp',
  deskWidth: 5.1,
  boardLines: ['192.168.10.0/24 (PC A, B, C, R1)', 'SRV1 192.168.20.100 (R1 너머)'],
  devices: [
    makePc('A', [-1.95, -0.12], -1), makePc('B', [-0.95, -0.12], -1), makePc('C', [0.95, -0.12], 1),
    makeServer('srv1', '서버 SRV1', 'SRV1', [2.0, -0.1], WEB_AND_DNS_SERVICES),
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01'), makeRouter('r1', '라우터 R1', [0, -0.05, 1], '01'),
  ],
  cables: makeCables([[[-1.6, 0.45], [-1.3, 0.5]], [[-0.7, 0.45], [-0.4, 0.5]], [[0.4, 0.5], [0.7, 0.45]], [[-0.15, 0.5], [0.15, 0.5]], [[1.3, 0.5], [1.7, 0.45]]]),
  diagram: { width: 660, height: 300, nodes: { pcA: [80, 240], pcB: [210, 260], pcC: [340, 260], sw1: [210, 120], r1: [420, 120], srv1: [570, 120] } },
};

const STP_TOPOLOGY = {
  id: 'ccna-stp',
  deskWidth: 5.1,
  boardLines: ['SW1, SW2, SW3 삼각형 연결', 'show spanning-tree'],
  devices: [
    makePc('A', [-2.0, -0.12], -1), makePc('B', [2.0, -0.12], 1),
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 1], '01'),
    makeSwitch('sw2', '스위치 SW2', [-1.0, -0.05, 0], '02'),
    makeSwitch('sw3', '스위치 SW3', [1.0, -0.05, 0], '03'),
  ],
  cables: makeCables([[[-1.65, 0.45], [-1.3, 0.5]], [[1.3, 0.5], [1.65, 0.45]], [[-0.6, 0.5], [-0.3, 0.5]], [[0.3, 0.5], [0.6, 0.5]], [[-0.2, 0.55], [0.2, 0.55]]]),
  diagram: { width: 640, height: 320, nodes: { sw1: [320, 70], sw2: [170, 190], sw3: [470, 190], pcA: [70, 280], pcB: [570, 280] } },
};

const LACP_TOPOLOGY = {
  id: 'ccna-lacp',
  deskWidth: 3.5,
  boardLines: ['SW1 Fa0/7, Fa0/8 ══ SW2 Fa0/7, Fa0/8', '두 링크를 Po1 하나로'],
  devices: [
    makePc('A', [-0.95, -0.12], -1), makePc('B', [0.95, -0.12], 1),
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01'), makeSwitch('sw2', '스위치 SW2', [0, -0.05, 1], '02'),
  ],
  cables: makeCables([[[-0.55, 0.42], [-0.25, 0.46]], [[0.25, 0.46], [0.55, 0.42]], [[-0.15, 0.5], [0.0, 0.52]], [[0.05, 0.52], [0.2, 0.5]]]),
  diagram: { width: 640, height: 280, nodes: { pcA: [90, 210], sw1: [230, 110], sw2: [410, 110], pcB: [550, 210] } },
};

const LPM_TOPOLOGY = {
  id: 'ccna-lpm',
  deskWidth: 5.1,
  boardLines: ['R1: 10.20.0.0/16 → R2', 'R1: 10.20.30.0/24 → R3'],
  devices: [
    makePc('A', [-1.95, -0.12], -1),
    makeRouterWithPorts('r1', '라우터 R1', [-0.2, -0.05, 0], '01', ['Gi0/0', 'Gi0/1', 'Gi0/2']),
    makeRouterWithPorts('r2', '라우터 R2', [-0.2, -0.05, 1], '02', ['Gi0/0', 'Gi0/1']),
    makeRouterWithPorts('r3', '라우터 R3', [-0.2, -0.05, 2], '03', ['Gi0/0', 'Gi0/1']),
    { ...withMac(makeServer('srvA', '서버 SRV-A', 'SRV-A', [1.35, -0.1], {}), '00-1A-2B-3C-4D-65'), screenText: '10.20.30.50', description: '영업팀 서버입니다 (10.20.30.50). R3 뒤에 있습니다.' },
    { ...withMac(makeServer('srvB', '서버 SRV-B', 'SRV-B', [2.0, -0.1], {}), '00-1A-2B-3C-4D-66'), screenText: '10.20.40.50', description: '본사 공용 서버입니다 (10.20.40.50). R2 뒤에 있습니다.' },
  ],
  cables: makeCables([[[-1.6, 0.45], [-0.9, 0.5]], [[-0.35, 0.55], [-0.15, 0.55]], [[-0.25, 0.58], [-0.05, 0.58]], [[0.2, 0.55], [1.9, 0.45]], [[0.15, 0.5], [1.3, 0.45]]]),
  diagram: { width: 640, height: 320, nodes: { pcA: [70, 160], r1: [220, 160], r2: [380, 80], r3: [380, 240], srvB: [550, 80], srvA: [550, 240] } },
};

const WIRELESS_TOPOLOGY = {
  id: 'ccna-wireless',
  deskWidth: 5.1,
  boardLines: ['회의실 AP: NetLab-Office', '2.4GHz 채널 1 ~ 13'],
  devices: [
    {
      id: 'pcA', kind: 'pc', name: '회의실 PC (Wi-Fi)', hostName: 'MEET-PC', mac: '00-1A-2B-3C-4D-0A', wireless: true,
      description: '회의실 화상회의용 PC 입니다. 랜선 대신 Wi-Fi 로 AP-회의실에 붙어 있습니다.',
      position: [-1.95, -0.12], towerSide: -1,
      ports: [{ name: 'wlan0', label: '무선 랜카드 (Wi-Fi)', role: '무선 랜카드입니다. 랜선 대신 전파로 AP 와 연결됩니다.', wireless: true }],
    },
    makeAp('ap1', 'AP-회의실 (우리 회사)', 'AP-MEET', [-0.85, -0.05, 0], {
      macSuffix: '11', radio: true, localPower: true, managed: true, ssid: 'NetLab-Office', channel: 6, signal: 92, load: 0,
      description: '우리 회사가 관리하는 회의실 AP 입니다. 클릭하면 주변 채널 사용률을 보고 채널을 바꿀 수 있습니다.',
    }),
    makeSwitch('sw1', '스위치 SW1', [0.25, -0.05, 0], '01'),
    makeRouter('r1', '라우터 R1 (게이트웨이)', [0.25, -0.05, 1], '01'),
    makeAp('ap2', '로비 AP (건물 관리실)', 'LOBBY-AP', [1.45, -0.3, 0], {
      macSuffix: '21', wired: false, radio: true, localPower: true, ssid: 'Building-Lobby', channel: 6, signal: 70, load: 0.05,
      description: '건물 관리실이 운영하는 로비 AP 입니다. 우리가 설정을 바꿀 수 없습니다.',
    }),
    makeAp('ap3', '옆 회사 AP', 'NEXT-AP', [1.95, -0.3, 0], {
      macSuffix: '31', wired: false, radio: true, localPower: true, ssid: 'NEXTDOOR-5F', channel: 6, signal: 60, load: 0.05,
      description: '같은 층 옆 회사의 AP 입니다. 벽 너머에서 전파가 들어옵니다.',
    }),
    makeAp('ap4', '1층 카페 AP', 'CAFE-AP', [1.45, -0.3, 1], {
      macSuffix: '41', wired: false, radio: true, localPower: true, ssid: 'Cafe_Free', channel: 1, signal: 50, load: 0.4,
      description: '아래층 카페의 무료 Wi-Fi AP 입니다.',
    }),
    makeAp('ap5', '프린터 Wi-Fi Direct', 'PRINTER', [1.95, -0.3, 1], {
      macSuffix: '51', wired: false, radio: true, localPower: true, ssid: 'DIRECT-Printer', channel: 11, signal: 30, load: 0.1,
      description: '복도 프린터가 내보내는 약한 Wi-Fi 신호입니다.',
    }),
  ],
  cables: makeCables([[[-1.6, 0.45], [-1.2, 0.45]], [[-0.7, 0.5], [-0.2, 0.5]], [[0.2, 0.55], [0.5, 0.55]]]).map((cable, index) => (index === 0 ? { ...cable, name: '무선 연결', wireless: true } : cable)),
  diagram: { width: 680, height: 300, nodes: { pcA: [80, 230], ap1: [220, 150], sw1: [370, 150], r1: [520, 150], ap2: [250, 45], ap3: [380, 45], ap4: [510, 45], ap5: [630, 45] } },
};

const NTP_TOPOLOGY = {
  id: 'ccna-ntp',
  deskWidth: 3.5,
  boardLines: ['SRV1 192.168.10.100 (NTP, Syslog)', 'SW1 .2, SW2 .3'],
  devices: [
    { ...makeServer('srv1', '서버 SRV1 (NTP, Syslog)', 'SRV1', [-1.0, -0.1], { ntp: true, syslog: true }), screenText: 'NTP, Syslog', description: '시간 서버(NTP)이면서 모든 장비의 로그를 모으는 중앙 Syslog 서버입니다. 클릭하면 모인 로그가 보입니다.' },
    { ...makeSwitch('sw1', '스위치 SW1', [0.3, -0.05, 0], '01'), management: { address: '192.168.10.2', mask: '255.255.255.0' }, clockOffset: -240 },
    { ...makeSwitch('sw2', '스위치 SW2', [0.3, -0.05, 1], '02'), management: { address: '192.168.10.3', mask: '255.255.255.0' }, clockOffset: 35 },
  ],
  cables: makeCables([[[-0.7, 0.45], [-0.3, 0.5]], [[0.05, 0.5], [0.25, 0.52]], [[0.3, 0.52], [0.5, 0.5]]]),
  diagram: { width: 600, height: 280, nodes: { srv1: [100, 140], sw1: [300, 140], sw2: [500, 140] } },
};

/* ---------- CCNA 입문 (12~15) ---------- */

const CDP_LAB = {
  id: 'lab12-cdp-lldp',
  number: 12,
  group: 'CCNA 입문',
  title: '구성도와 실제 연결이 달라요 (CDP, LLDP)',
  goal: 'show cdp neighbors, show lldp neighbors 출력에서 이웃 장비 이름, 내 포트, 상대 포트를 찾아 틀린 구성도를 바로잡습니다.',
  ccna: [{ topic: 'CDP, LLDP 설정과 확인, 문서(구성도) 정확성 검증', v11: '2.3', v20: '2.3' }],
  situation: '동료: "구성도에 SW1 의 1번 포트(Fa0/1)가 SW2 로 가는 업링크라고 적혀 있어요. 점검하려고 그 포트를 잠깐 끄려고요."',
  terms: [
    { term: 'CDP', english: 'Cisco Discovery Protocol', meaning: '시스코 장비끼리 1분마다 "나는 누구고, 이 포트로 너와 연결돼 있어"를 알려 주는 기능입니다. 시스코 장비는 처음부터 켜져 있습니다.' },
    { term: 'LLDP', english: 'Link Layer Discovery Protocol', meaning: 'CDP 와 같은 일을 하는 표준 기능입니다. 다른 회사 장비와도 통합니다. 시스코 장비는 lldp run 으로 켜야 합니다.' },
    { term: '이웃 장비', english: 'Neighbor', meaning: '랜선 한 가닥으로 바로 연결된 장비입니다. PC 는 CDP 를 보내지 않으므로 스위치, 라우터, AP 만 보입니다.' },
    { term: '구성도', english: 'Network Diagram', meaning: '어느 장비의 몇 번 포트가 어디로 가는지 적은 문서입니다. 배선을 바꾸고 고치지 않으면 실제와 달라집니다.' },
  ],
  topology: CDP_TOPOLOGY,
  setup(api) {
    api.plug('cable1', 0, 'pcA', 'eth0');
    api.plug('cable1', 1, 'sw1', 'Fa0/1');
    api.plug('cable2', 0, 'pcB', 'eth0');
    api.plug('cable2', 1, 'sw2', 'Fa0/2');
    api.plug('cable3', 0, 'sw1', 'Fa0/6');
    api.plug('cable3', 1, 'sw2', 'Fa0/3');
    api.setIp('pcA', '192.168.10.10', '255.255.255.0');
    api.setIp('pcB', '192.168.10.20', '255.255.255.0');
  },
  steps: [
    {
      id: 'normal-ping',
      instruction: '<strong>정상 상태 보기.</strong> 지금은 모두 잘 됩니다. PC A 에서 <code>ping 192.168.10.20</code> 으로 PC B 까지 통신되는지 확인하세요.',
      command: commandGuide('PC A 명령 프롬프트', 'pc', 'ping 192.168.10.20', '"192.168.10.20의 응답: 바이트=32" 줄이 4번 나오면 정상입니다.'),
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
      hints: ['PC A 의 명령 프롬프트를 보세요.', 'PC A 모니터를 클릭하고 "명령 프롬프트"에서 ping 192.168.10.20 을 입력합니다.'],
      answer: 'PC A 명령 프롬프트: ping 192.168.10.20 → 응답 4개',
      explanation: '<code>PC A → SW1 → SW2 → PC B</code> 경로의 ping이 성공했습니다.',
    },
    {
      id: 'view-doc',
      instruction: '오른쪽 패널의 <strong>구성도 탭</strong>을 열어 SW1 ↔ SW2 업링크가 몇 번 포트로 적혀 있는지 보세요.',
      check: context => viewedDiagram(context),
      hints: ['오른쪽 패널 위쪽 탭을 보세요.', '"구성도" 탭을 누르면 장비 그림과 선 양 끝의 포트 이름이 보입니다.'],
      answer: '구성도 탭: SW1 Fa0/1 ↔ SW2 Fa0/1 로 적혀 있음',
      explanation: '구성도에는 업링크가 양쪽 모두 Fa0/1 이라고 적혀 있습니다. 그런데 PC A 도 SW1 Fa0/1 에 그려져 있습니다. 한 포트에 두 장비가 있을 수는 없으니 무언가 틀렸습니다.',
    },
    {
      id: 'symptom',
      onEnter(api) {
        api.setSwitchPort('sw1', 'Fa0/1', { shutdown: true });
      },
      instruction: '<strong>장애.</strong> 동료가 구성도만 믿고 SW1 Fa0/1 을 껐습니다. 곧 "PC A 가 갑자기 안 돼요" 연락이 옵니다. PC A 에서 <code>ping 192.168.10.20</code> 으로 증상을 확인하세요.',
      check: context => pingFailedSinceStep(context, 'pcA', '192.168.10.20'),
      hints: ['PC A 의 명령 프롬프트를 보세요.', 'ping 192.168.10.20 을 다시 입력하고 실패하는 것을 확인합니다.'],
      answer: 'PC A: ping 192.168.10.20 실패',
      explanation: '업링크를 껐다면 PC A 와 PC B 가 모두 영향을 받아야 하는데, PC A 쪽만 끊겼습니다. 꺼진 포트가 업링크가 아니었을 수 있습니다.',
    },
    {
      id: 'where-first',
      instruction: '어디부터 확인할지 고르세요.',
      quiz: {
        question: '구성도가 의심스러울 때 가장 먼저 할 일은?',
        options: ['PC A 의 IP 설정부터 다시 확인', 'SW1 에서 실제 이웃 장비와 포트를 확인 (CDP)', 'SW2 를 재부팅'],
        answer: 'SW1 에서 실제 이웃 장비와 포트를 확인 (CDP)',
      },
      hints: ['문서와 실제가 다를 때는 "실제"를 장비에게 직접 물어봅니다.', '스위치는 CDP 로 옆에 붙은 장비 이름과 포트를 알고 있습니다.'],
      answer: 'SW1 에서 실제 이웃 장비와 포트를 확인 (CDP)',
      explanation: 'IP 는 아까까지 잘 됐으니 바뀌지 않았습니다. 재부팅은 원인을 지웁니다. 장비가 알고 있는 실제 연결부터 봅니다.',
    },
    {
      id: 'cdp',
      instruction: 'SW1 콘솔에서 <code>show cdp neighbors</code> 를 실행하세요.',
      command: commandGuide('SW1 콘솔 (Cisco IOS)', 'ios', 'show cdp neighbors', 'Device ID(이웃 장비 이름), Local Intrfce(내 포트), Port ID(상대 장비 포트) 세 칸을 봅니다. Holdtme, Platform 은 지금은 넘어가도 됩니다.'),
      check: context => ranCli(context, ['sw1'], 'show cdp neighbors', event => event.neighborCount > 0),
      hints: ['SW1 을 클릭하고 "콘솔 열기"를 누르세요.', `${CLI_BASICS_HINT} enable 없이 사용자 모드(>)에서도 show cdp neighbors 를 쓸 수 있습니다.`],
      answer: 'SW1> show cdp neighbors → Device ID SW2, Local Intrfce Fas 0/6, Port ID Fas 0/3',
      explanation: 'CDP 는 랜선이 실제로 꽂힌 포트로만 오갑니다. 그래서 문서가 아니라 지금의 배선을 그대로 보여 줍니다.',
    },
    {
      id: 'local-port',
      instruction: '출력을 확인하세요.',
      quiz: { question: 'SW2 는 SW1 의 어느 포트에 연결돼 있나요? (Local Intrfce 칸)', options: ['Fa0/1', 'Fa0/6', 'Fa0/3'], answer: 'Fa0/6' },
      hints: ['Device ID 가 SW2 인 줄을 보세요.', '두 번째 칸 Local Intrfce 가 "내(SW1) 포트"입니다. Fas 0/6 은 FastEthernet0/6 입니다.'],
      answer: 'Fa0/6',
      explanation: '업링크는 Fa0/1 이 아니라 SW1 Fa0/6 이었습니다. 동료가 끈 Fa0/1 에는 PC A 가 있었습니다.',
    },
    {
      id: 'peer-port',
      instruction: '같은 줄의 마지막 칸을 보세요.',
      quiz: { question: 'SW2 쪽은 몇 번 포트인가요? (Port ID 칸)', options: ['Fa0/1', 'Fa0/6', 'Fa0/3'], answer: 'Fa0/3' },
      hints: ['Port ID 는 "상대 장비의 포트"입니다.', 'SW2 줄 맨 끝에 Fas 0/3 이 있습니다.'],
      answer: 'Fa0/3',
      explanation: '실제 업링크는 SW1 Fa0/6 ↔ SW2 Fa0/3 입니다. SW2 에서 show cdp neighbors 를 해도 반대 방향으로 같은 결과가 나옵니다.',
    },
    {
      id: 'fix-doc',
      live: true,
      instruction: '<strong>구성도 고치기.</strong> 구성도 탭 아래 "구성도 고치기"에서 업링크를 SW1 Fa0/6 ↔ SW2 Fa0/3 으로 바꾸고 반영하세요.',
      check: context => context.documentationMatches('uplink'),
      hints: ['구성도 탭 아래쪽 입력칸을 보세요.', '<code>show cdp neighbors</code>의 로컬 포트와 상대 포트를 구성도 입력값으로 쓰세요.'],
      answer: '구성도 업링크: SW1 Fa0/6 ↔ SW2 Fa0/3',
      explanation: '구성도 포트 번호와 실제 배선이 일치합니다.',
    },
    {
      id: 'restore',
      live: true,
      instruction: '<strong>장애 복구.</strong> SW1 Fa0/1 은 업링크가 아니라 PC A 자리였습니다. SW1 콘솔에서 이 포트를 다시 켜세요.',
      command: commandGuide('SW1 콘솔 (Cisco IOS)', 'ios', 'enable → configure terminal → interface fa0/1 → no shutdown → end', '"%LINK-3-UPDOWN: Interface FastEthernet0/1, changed state to up" 이 나오면 켜진 것입니다.'),
      check: context => !context.portShutdown('sw1', 'Fa0/1'),
      hints: ['SW1 콘솔에서 Fa0/1 인터페이스 설정으로 들어갑니다.', 'enable → conf t → int fa0/1 → no shutdown → end'],
      answer: 'SW1: interface fa0/1 → no shutdown',
      explanation: 'PC A 포트가 다시 켜졌습니다.',
    },
    {
      id: 'retest',
      instruction: '<strong>다시 테스트.</strong> PC A 에서 <code>ping 192.168.10.20</code>',
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
      hints: ['PC A 명령 프롬프트를 보세요.', 'ping 192.168.10.20 을 입력합니다.'],
      answer: 'PC A: ping 192.168.10.20 성공',
      explanation: '통신이 돌아왔습니다.',
    },
    {
      id: 'lldp',
      instruction: '<strong>LLDP 로도 확인.</strong> 다른 회사 장비와 섞인 곳에서는 표준인 LLDP 를 씁니다. SW1, SW2 <strong>둘 다</strong>에서 LLDP 를 켜고 <code>show lldp neighbors</code> 로 같은 연결이 보이는지 확인하세요.',
      command: commandGuide('SW1, SW2 콘솔 (Cisco IOS)', 'ios', 'configure terminal → lldp run → end → show lldp neighbors', '켜기 전에는 "% LLDP is not enabled" 가 나옵니다. 켠 뒤에는 Device ID, Local Intf, Port ID 칸을 봅니다.'),
      check: context => context.globalOf('sw1').lldp && context.globalOf('sw2').lldp && ranCli(context, ['sw1', 'sw2'], 'show lldp neighbors', event => event.neighborCount > 0),
      hints: ['LLDP 는 양쪽 장비가 모두 켜야 서로 보입니다.', '두 스위치에서 각각 conf t → lldp run → end, 그다음 한쪽에서 show lldp neighbors 를 입력합니다.'],
      answer: 'SW1, SW2: lldp run, show lldp neighbors → SW2 / Fa0/6 / Fa0/3',
      explanation: 'LLDP 도 같은 연결(SW1 Fa0/6 ↔ SW2 Fa0/3)을 보여 줍니다. 시스코끼리는 CDP, 다른 회사 장비가 섞이면 LLDP 를 씁니다.',
    },
  ],
  summary: '구성도는 사람이 적은 문서라 틀릴 수 있습니다. 포트를 끄거나 옮기기 전에 <strong>show cdp neighbors</strong>(또는 LLDP)로 실제 이웃과 포트를 확인하고, 다르면 문서부터 고칩니다.',
  report: {
    symptom: '구성도대로 SW1 Fa0/1(업링크라고 적힘)을 껐더니 PC A 만 통신이 끊김',
    evidence: 'SW1> show cdp neighbors: Device ID SW2, Local Intrfce Fas 0/6, Port ID Fas 0/3. Fa0/1 에는 PC A 가 있었음',
    cause: '구성도의 업링크 포트(Fa0/1 ↔ Fa0/1)가 실제 배선(Fa0/6 ↔ Fa0/3)과 달랐음',
    fix: '구성도를 SW1 Fa0/6 ↔ SW2 Fa0/3 으로 고치고, SW1 Fa0/1 no shutdown. 다음부터는 작업 전에 CDP/LLDP 로 확인',
  },
  review: {
    situation: '작업자: "구성도대로 SW2 Fa0/3 에 노트북을 꽂아 업링크를 점검하려는데, Fa0/3 에는 아무것도 없어요." 지난번에 고친 구성도가 또 틀린 것 같습니다.',
    setup(api) {
      api.unplug('cable3', 0);
      api.unplug('cable3', 1);
      api.plug('cable3', 0, 'sw1', 'Fa0/8');
      api.plug('cable3', 1, 'sw2', 'Fa0/5');
      api.setDocumentation('uplink', [{ deviceId: 'sw1', portName: 'Fa0/6' }, { deviceId: 'sw2', portName: 'Fa0/3' }]);
      api.setGlobal('sw2', { cdp: false });
    },
    steps: [
      {
        id: 'r-view',
        instruction: '구성도 탭에서 지금 문서에 적힌 업링크 포트를 확인하세요.',
        check: context => viewedDiagram(context),
        hints: ['오른쪽 패널의 구성도 탭입니다.', '업링크 선 양 끝의 포트 이름을 읽습니다.'],
        answer: '문서: SW1 Fa0/6 ↔ SW2 Fa0/3',
        explanation: '문서는 Fa0/6 ↔ Fa0/3 입니다. 실제를 장비에게 물어봅니다.',
      },
      {
        id: 'r-discover',
        instruction: '실제 업링크 포트를 장비에서 찾아내세요. 한 가지 방법이 안 되면 다른 방법을 씁니다.',
        check: context => ranCli(context, ['sw1', 'sw2'], 'show cdp neighbors', event => event.neighborCount > 0)
          || ranCli(context, ['sw1', 'sw2'], 'show lldp neighbors', event => event.neighborCount > 0),
        hints: ['<code>SW1</code>에서 <code>show cdp neighbors</code>를 실행해 인접 장비 목록을 확인하세요.', '두 스위치의 CDP·LLDP 설정과 <code>show lldp neighbors</code> 출력을 확인하세요.'],
        answer: 'SW1, SW2: lldp run → show lldp neighbors → SW1 Fa0/8 ↔ SW2 Fa0/5',
        explanation: '실제 업링크는 SW1 Fa0/8 ↔ SW2 Fa0/5 로 옮겨져 있었습니다.',
      },
      {
        id: 'r-fix-doc',
        live: true,
        instruction: '구성도 탭에서 업링크 포트를 실제와 같게 고치세요.',
        check: context => context.documentationMatches('uplink'),
        hints: ['구성도 탭 아래 "구성도 고치기"입니다.', 'SW1 Fa0/8, SW2 Fa0/5 로 고르고 반영합니다.'],
        answer: '구성도 업링크: SW1 Fa0/8 ↔ SW2 Fa0/5',
        explanation: '문서가 다시 실제와 같아졌습니다.',
      },
      {
        id: 'r-retest',
        instruction: '다시 테스트: PC A 에서 PC B(192.168.10.20)로 ping 하세요.',
        check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
        hints: ['PC A 명령 프롬프트입니다.', 'ping 192.168.10.20'],
        answer: 'PC A: ping 192.168.10.20 성공',
        explanation: '업링크가 실제로 이어져 있고 문서도 맞습니다.',
      },
    ],
    summary: '이웃 장비가 CDP 를 쓰지 않으면 CDP 결과에 보이지 않습니다. 그럴 때는 LLDP 를 양쪽에서 켜서 확인합니다.',
    report: {
      symptom: '구성도의 SW2 Fa0/3 에 업링크가 없음',
      evidence: 'SW1 의 CDP 결과에 SW2 가 없음(SW2 CDP 꺼짐). LLDP 를 켜자 SW1 Fa0/8 ↔ SW2 Fa0/5 로 보임',
      cause: '누군가 업링크를 다른 포트로 옮기고 구성도를 고치지 않았음. SW2 는 CDP 를 꺼 둬서 CDP 로는 안 보였음',
      fix: 'LLDP(또는 SW2 cdp run)로 실제 포트를 확인하고 구성도를 SW1 Fa0/8 ↔ SW2 Fa0/5 로 고침',
    },
  },
};

const DUPLEX_LAB = {
  id: 'lab13-speed-duplex',
  number: 13,
  group: 'CCNA 입문',
  title: '링크는 켜져 있는데 느려요 (속도, 듀플렉스)',
  goal: '양쪽 인터페이스의 속도, 듀플렉스, 오류 카운터를 비교해 듀플렉스 불일치를 찾고, 고친 뒤 새 오류가 생기지 않는지 확인합니다.',
  ccna: [
    { topic: '인터페이스, 케이블 문제 (충돌, 오류, 듀플렉스 불일치, 속도)', v11: '1.4', v20: '1.1' },
    { topic: 'show 명령으로 L2 연결 문제 해결', v11: null, v20: '2.4' },
  ],
  situation: '직원: "파일 서버에서 파일 받는 게 어제보다 훨씬 느려요. 랜선 불은 멀쩡히 켜져 있는데요."',
  terms: [
    { term: '듀플렉스', english: 'Duplex', meaning: 'full(전이중)은 보내기와 받기를 동시에, half(반이중)는 한 번에 한쪽만 합니다. 요즘 스위치 연결은 full 이 정상입니다.' },
    { term: '자동 협상', english: 'Auto-negotiation', meaning: '두 포트가 서로 가장 좋은 속도와 듀플렉스를 정하는 과정입니다. 한쪽만 값을 고정하면 협상이 깨집니다.' },
    { term: 'CRC 오류, runt', english: 'CRC errors, Runts', meaning: '받은 프레임이 깨졌거나(CRC) 너무 짧게 잘려(runt) 버린 횟수입니다. full 쪽에 쌓입니다.' },
    { term: 'late collision', english: 'Late collision', meaning: '보내는 도중 늦게 충돌을 감지한 횟수입니다. half 쪽에 쌓이고, 듀플렉스 불일치의 대표 증거입니다.' },
  ],
  topology: DUPLEX_TOPOLOGY,
  setup(api) {
    api.plug('cable1', 0, 'pcA', 'eth0');
    api.plug('cable1', 1, 'sw1', 'Fa0/1');
    api.plug('cable2', 0, 'srv1', 'eth0');
    api.plug('cable2', 1, 'sw2', 'Fa0/1');
    api.plug('cable3', 0, 'sw1', 'Fa0/8');
    api.plug('cable3', 1, 'sw2', 'Fa0/8');
    api.setIp('pcA', '192.168.10.10', '255.255.255.0');
    api.setIp('srv1', '192.168.10.100', '255.255.255.0');
  },
  steps: [
    {
      id: 'normal',
      instruction: '<strong>정상 상태 보기.</strong> PC A 에서 파일 서버로 ping 을 10번 보내 손실과 지연을 기억해 두세요.',
      command: commandGuide('PC A 명령 프롬프트', 'pc', 'ping -n 10 192.168.10.100', '-n 10 은 10번 보내라는 뜻입니다. 마지막 "손실 = 0 (0% 손실)" 과 "평균 = ?ms" 줄을 봅니다.'),
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.100', 10),
      hints: ['PC A 명령 프롬프트입니다.', 'ping -n 10 192.168.10.100 을 입력합니다.'],
      answer: 'PC A: ping -n 10 192.168.10.100 → 손실 0%, 평균 0ms',
      explanation: context => {
        const last = context.eventsOfType('ping').filter(event => event.deviceId === 'pcA').at(-1);
        return `정상일 때: ${last ? pingSummary(last) : '10번 모두 응답'}. 이 숫자를 기준선으로 삼습니다.`;
      },
    },
    {
      id: 'normal-int',
      instruction: '정상일 때 업링크 포트 상태도 봐 둡니다. SW1 콘솔에서 <code>show interfaces fa0/8</code>',
      command: commandGuide('SW1 콘솔 (Cisco IOS)', 'ios', 'show interfaces fa0/8', '4번째 줄 "Full-duplex, 100Mb/s" 와 아래쪽 "input errors, CRC", "late collision" 숫자를 봅니다.'),
      check: context => ranCli(context, ['sw1', 'sw2'], 'show interfaces', event => event.portName === 'Fa0/8'),
      hints: ['SW1 을 클릭하고 콘솔을 여세요.', 'show interfaces fa0/8 (줄여서 sh int fa0/8)'],
      answer: 'SW1# show interfaces fa0/8 → Full-duplex, 100Mb/s, 오류 0',
      explanation: '정상일 때는 Full-duplex, 100Mb/s 이고 CRC, late collision 이 0 입니다.',
    },
    {
      id: 'symptom',
      onEnter(api) {
        api.setSwitchPort('sw1', 'Fa0/8', { speed: '100', duplex: 'full' });
      },
      instruction: '<strong>장애.</strong> 밤사이 누군가 SW1 업링크 설정을 손댔습니다. "파일 서버가 느려요." PC A 에서 <code>ping -n 20 192.168.10.100</code> 으로 증상을 확인하세요.',
      check: context => troubledPingSinceStep(context, 'pcA', '192.168.10.100', 10),
      hints: ['PC A 명령 프롬프트입니다.', 'ping -n 20 192.168.10.100 을 입력하고 손실과 평균 시간을 아까와 비교합니다.'],
      answer: 'PC A: ping -n 20 → 일부 요청 시간 만료, 평균 시간 증가',
      explanation: context => {
        const last = context.eventsOfType('ping').filter(event => event.deviceId === 'pcA').at(-1);
        return `지금: ${last ? pingSummary(last) : '일부 손실'}. 링크가 끊긴 것이 아니라 "일부만" 잃고 느려졌습니다.`;
      },
    },
    {
      id: 'where-first',
      instruction: '어디부터 확인할지 고르세요.',
      quiz: {
        question: '링크 LED는 켜져 있고 일부 ping만 응답합니다. 먼저 확인할 항목을 고르세요.',
        options: ['랜선 LED 부터 (링크가 끊겼는지)', '양쪽 스위치 업링크 포트의 속도, 듀플렉스, 오류 카운터', 'PC A 의 IP 설정'],
        answer: '양쪽 스위치 업링크 포트의 속도, 듀플렉스, 오류 카운터',
      },
      hints: ['링크가 끊겼다면 ping 이 하나도 안 됩니다. IP 가 틀렸어도 마찬가지입니다.', '"가끔 잃고 느림"은 선 위에서 프레임이 깨지는 신호입니다. 포트 카운터를 봅니다.'],
      answer: '양쪽 스위치 업링크 포트의 속도, 듀플렉스, 오류 카운터',
      explanation: '일부 성공이면 링크와 IP 는 살아 있습니다. 프레임이 깨지는 원인을 포트 정보에서 찾습니다.',
    },
    {
      id: 'both-int',
      instruction: '<strong>증거 확인.</strong> SW1 과 SW2 <strong>양쪽</strong>에서 <code>show interfaces fa0/8</code> 을 보고 비교하세요.',
      check: context => ranCliOnAll(context, ['sw1', 'sw2'], 'show interfaces', event => event.portName === 'Fa0/8'),
      hints: ['한쪽만 봐서는 불일치를 알 수 없습니다.', 'SW1, SW2 콘솔에서 각각 show interfaces fa0/8 을 입력하고 4번째 줄(듀플렉스)과 오류 줄을 비교합니다.'],
      answer: 'SW1: Full-duplex, CRC/runt 증가 / SW2: Half-duplex, late collision 증가',
      explanation: '같은 랜선의 양 끝인데 한쪽은 Full, 한쪽은 Half 입니다.',
    },
    {
      id: 'which-half',
      instruction: '출력을 비교해 답하세요.',
      quiz: { question: 'Half-duplex 로 떨어져 late collision 이 늘고 있는 쪽은?', options: ['SW1 Fa0/8', 'SW2 Fa0/8'], answer: 'SW2 Fa0/8' },
      hints: ['4번째 줄이 Half-duplex 인 쪽입니다.', 'SW2 출력의 "late collision" 숫자가 0 이 아닙니다.'],
      answer: 'SW2 Fa0/8',
      explanation: 'SW2 는 half 라서 보내는 도중 상대가 보내면 충돌로 보고 late collision 을 셉니다. SW1 은 full 이라 그 깨진 프레임을 CRC 오류로 셉니다.',
    },
    {
      id: 'why',
      instruction: '원인을 고르세요.',
      quiz: {
        question: '아무도 SW2 를 건드리지 않았는데 왜 SW2 가 Half 가 됐을까요?',
        options: ['SW1 이 속도와 듀플렉스를 고정해 협상을 안 하니, 협상 상대가 없는 SW2 는 half 로 떨어졌다', 'SW2 랜선이 불량이다', 'SW2 는 원래 10Mb/s 장비다'],
        answer: 'SW1 이 속도와 듀플렉스를 고정해 협상을 안 하니, 협상 상대가 없는 SW2 는 half 로 떨어졌다',
      },
      hints: ['<code>SW1</code>의 콘솔에서 <code>show running-config</code>를 확인하세요.', '두 스위치의 연결 포트에서 <code>speed</code>와 <code>duplex</code> 설정을 비교하세요.'],
      answer: 'SW1 이 속도와 듀플렉스를 고정해 협상을 안 하니, 협상 상대가 없는 SW2 는 half 로 떨어졌다',
      explanation: '한쪽만 고정(hard-code)하면 다른 쪽 자동 협상이 실패해 half 로 떨어집니다. 그래서 "양쪽 모두 auto" 또는 "양쪽 모두 같은 값으로 고정"이 규칙입니다.',
    },
    {
      id: 'fix',
      live: true,
      instruction: '<strong>고치기.</strong> 양쪽 듀플렉스가 같아지도록 설정하세요.',
      command: commandGuide('SW1 콘솔 (Cisco IOS)', 'ios', 'configure terminal → interface fa0/8 → speed auto → duplex auto → end', '고친 뒤 show interfaces status 의 Duplex 칸이 양쪽 모두 a-full 이면 맞습니다.'),
      check: context => context.linkUp('sw1', 'Fa0/8') && context.mediaOf('sw1', 'Fa0/8').duplex === context.mediaOf('sw1', 'Fa0/8').peerDuplex,
      hints: ['방법은 두 가지입니다. SW1 을 auto 로 되돌리거나, SW2 도 같은 값으로 고정합니다.', 'SW1: conf t → int fa0/8 → speed auto → duplex auto → end (또는 SW2 에 speed 100, duplex full)'],
      answer: 'SW1 Fa0/8: speed auto, duplex auto',
      explanation: context => `양쪽 포트가 <code>${context.mediaOf('sw1', 'Fa0/8').duplex}-duplex</code>입니다.`,
    },
    {
      id: 'clear',
      instruction: '고친 뒤 새로 생기는 오류만 보려면 카운터를 비웁니다. SW1, SW2 <strong>양쪽</strong>에서 <code>clear counters</code>',
      command: commandGuide('SW1, SW2 콘솔 (Cisco IOS, # 모드)', 'ios', 'clear counters', '관리자 모드(#)에서 실행합니다. 이후 show interfaces 의 "Last clearing" 줄이 never 에서 시간으로 바뀝니다.'),
      check: context => ranCliOnAll(context, ['sw1', 'sw2'], 'clear counters'),
      hints: ['카운터는 장비를 켠 뒤로 계속 쌓이므로, 예전 오류와 새 오류가 섞여 있습니다.', '각 스위치에서 enable → clear counters'],
      answer: 'SW1#, SW2#: clear counters',
      explanation: '카운터에는 초기화 이후의 수치만 남습니다.',
    },
    {
      id: 'retest',
      instruction: '<strong>다시 테스트.</strong> PC A 에서 <code>ping -n 20 192.168.10.100</code>',
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.100', 10),
      hints: ['PC A 명령 프롬프트입니다.', 'ping -n 20 192.168.10.100'],
      answer: 'PC A: ping -n 20 → 손실 0%',
      explanation: context => {
        const pings = context.eventsOfType('ping').filter(event => event.deviceId === 'pcA' && event.sent >= 10);
        const worst = pings.reduce((bad, event) => (!bad || event.received / event.sent < bad.received / bad.sent ? event : bad), null);
        const last = pings.at(-1);
        return worst && last ? `고치기 전: ${pingSummary(worst)} / 고친 뒤: ${pingSummary(last)}` : '손실이 사라졌습니다.';
      },
    },
    {
      id: 'verify-counters',
      instruction: '<strong>새 오류 확인.</strong> 양쪽에서 다시 <code>show interfaces fa0/8</code> 을 보고 CRC, late collision 이 0 인지 확인하세요.',
      check: context => ranCliOnAll(context, ['sw1', 'sw2'], 'show interfaces', event => event.portName === 'Fa0/8')
        && ['sw1', 'sw2'].every(switchId => {
          const counters = context.countersOf(switchId, 'Fa0/8');
          return counters.input > 0 && counters.crc === 0 && counters.lateCollisions === 0;
        }),
      hints: ['clear counters 뒤에 ping 을 했으니 packets input 은 늘었어야 합니다.', '양쪽 show interfaces fa0/8 에서 "0 CRC", "0 late collision" 을 확인합니다. 오류가 남으면 <code>clear counters</code> 실행 후 <code>ping</code>을 다시 보내세요.'],
      answer: '양쪽: packets input 증가, CRC 0, late collision 0',
      explanation: '트래픽은 지나갔는데 새 오류는 0 입니다. 고친 것이 맞다는 증거입니다.',
    },
  ],
  summary: '"켜져 있는데 느리다, 가끔 끊긴다"면 <strong>양쪽</strong> 포트의 듀플렉스와 오류 카운터를 비교합니다. full 쪽 CRC/runt, half 쪽 late collision 은 듀플렉스 불일치의 신호입니다. 고친 뒤에는 clear counters 로 비우고 다시 트래픽을 보내 새 오류가 없는지 봅니다.',
  report: {
    symptom: '파일 서버 응답이 느리고 ping 일부가 시간 만료 (링크 LED 는 켜짐)',
    evidence: 'SW1 Fa0/8: Full-duplex, CRC/runt 증가 / SW2 Fa0/8: Half-duplex, late collision 증가',
    cause: 'SW1 Fa0/8 만 speed 100, duplex full 로 고정해 SW2 의 자동 협상이 실패, SW2 가 half 로 떨어짐 (듀플렉스 불일치)',
    fix: 'SW1 Fa0/8 을 speed auto, duplex auto 로 되돌림 → clear counters → ping -n 20 손실 0%, 새 오류 0',
  },
  review: {
    situation: '이번에는 "업링크 LED 가 아예 꺼졌어요." 누군가 두 스위치 업링크 포트를 둘 다 손댔다고 합니다.',
    setup(api) {
      api.setSwitchPort('sw1', 'Fa0/8', { speed: '100', duplex: 'full' });
      api.setSwitchPort('sw2', 'Fa0/8', { speed: '10', duplex: 'full' });
    },
    steps: [
      {
        id: 'r-symptom',
        instruction: '증상 확인: PC A 에서 파일 서버(192.168.10.100)로 ping 하세요.',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.10.100'),
        hints: ['PC A 명령 프롬프트입니다.', 'ping 192.168.10.100'],
        answer: 'ping 실패 (응답 없음)',
        explanation: '이번엔 하나도 응답이 없습니다. 아까와 다른 종류의 문제입니다.',
      },
      {
        id: 'r-evidence',
        instruction: '양쪽 업링크 포트의 설정과 상태를 비교하세요.',
        check: context => ['sw1', 'sw2'].every(switchId => ranCli(context, [switchId], 'show interfaces status') || ranCli(context, [switchId], 'show interfaces') || ranCli(context, [switchId], 'show running-config')),
        hints: ['양쪽 스위치에서 같은 명령을 봅니다.', 'show interfaces status 의 Status, Duplex, Speed 칸, 또는 show running-config 의 interface FastEthernet0/8 아래를 비교합니다.'],
        answer: 'SW1 Fa0/8: speed 100 / SW2 Fa0/8: speed 10 → 둘 다 notconnect',
        explanation: '양쪽 속도를 서로 다르게 고정하면 링크 자체가 올라오지 않습니다 (notconnect). 듀플렉스 불일치는 "켜져 있는데 느림", 속도 불일치는 "아예 꺼짐"입니다.',
      },
      {
        id: 'r-fix',
        live: true,
        instruction: '고치세요.',
        check: context => context.linkUp('sw1', 'Fa0/8') && context.mediaOf('sw1', 'Fa0/8').duplex === context.mediaOf('sw1', 'Fa0/8').peerDuplex,
        hints: ['양쪽 속도가 같아야 링크가 올라옵니다. 듀플렉스도 맞아야 합니다.', '두 스위치 모두 speed auto, duplex auto 로 되돌리거나, 둘 다 speed 100, duplex full 로 맞춥니다.'],
        answer: '양쪽 Fa0/8: speed auto, duplex auto (또는 둘 다 100/full)',
        explanation: '링크가 올라오고 듀플렉스도 같습니다.',
      },
      {
        id: 'r-retest',
        instruction: '다시 테스트: PC A 에서 ping -n 10 으로 손실이 없는지 보세요.',
        check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.100', 10),
        hints: ['PC A 명령 프롬프트입니다.', 'ping -n 10 192.168.10.100'],
        answer: 'ping -n 10 → 손실 0%',
        explanation: '정상으로 돌아왔습니다.',
      },
    ],
    summary: '속도 불일치는 링크가 아예 안 올라오고, 듀플렉스 불일치는 링크는 올라오지만 오류와 손실이 생깁니다.',
    report: {
      symptom: '업링크 LED 꺼짐, ping 응답 없음',
      evidence: 'show interfaces status: 양쪽 Fa0/8 notconnect, SW1 speed 100 / SW2 speed 10',
      cause: '두 포트의 속도를 서로 다르게 고정해 링크가 올라오지 않음',
      fix: '양쪽을 auto 로 되돌림 (또는 같은 값으로 고정) → ping -n 10 손실 0%',
    },
  },
};

const POE_LAB = {
  id: 'lab14-poe',
  number: 14,
  group: 'CCNA 입문',
  title: '새 AP 에 불이 안 들어와요 (PoE 전력 예산)',
  goal: 'show power inline 에서 스위치의 전체 전력, 사용 중인 전력, 장비가 필요한 전력을 읽고, 여유가 있는 PoE 스위치로 AP 를 옮깁니다.',
  ccna: [
    { topic: 'PoE (Power over Ethernet)', v11: '1.1.h', v20: '2.2' },
    { topic: '무선 AP 와 스위치 연결', v11: '2.7', v20: '2.2.b' },
  ],
  situation: '시설팀: "회의실에 새 Wi-Fi AP 를 달고 SW1 남는 포트에 꽂았어요. 근데 AP 에 불이 하나도 안 들어와요. 불량품인가요?"',
  terms: [
    { term: 'PoE', english: 'Power over Ethernet', meaning: '랜선 하나로 데이터와 전기를 같이 보내는 기능입니다. 천장 AP, IP 전화기, CCTV 는 전원 콘센트 없이 이것으로 켜집니다.' },
    { term: '전력 예산', english: 'PoE Budget', meaning: '스위치가 PoE 로 나눠 줄 수 있는 전체 전력(W)입니다. 이미 준 만큼 빼고 남은 전력보다 큰 장비는 켜 주지 않습니다.' },
    { term: 'PoE, PoE+', english: '802.3af, 802.3at', meaning: '표준에 따라 포트 하나에 줄 수 있는 최대 전력이 다릅니다. PoE 는 15.4W, PoE+ 는 30W 까지입니다.' },
    { term: '수전 장비', english: 'PD, Powered Device', meaning: '스위치에서 전기를 받아 켜지는 장비(AP 등)입니다. 스위치는 PSE(Power Sourcing Equipment) 라고 합니다.' },
  ],
  topology: POE_TOPOLOGY,
  setup(api) {
    api.plug('cable1', 0, 'ap1', 'Gi0');
    api.plug('cable1', 1, 'sw1', 'Fa0/1');
    api.plug('cable2', 0, 'ap2', 'Gi0');
    api.plug('cable3', 0, 'sw1', 'Fa0/8');
    api.plug('cable3', 1, 'sw2', 'Fa0/8');
  },
  steps: [
    {
      id: 'normal',
      instruction: '<strong>정상 상태 보기.</strong> 복도 AP1 은 SW1 에서 전기를 받아 잘 켜져 있습니다. SW1 콘솔에서 <code>show power inline</code> 으로 전력 사용량을 보세요.',
      command: commandGuide('SW1 콘솔 (Cisco IOS)', 'ios', 'show power inline', '맨 위 표의 Available(전체), Used(사용 중), Remaining(남음) 세 숫자와, 아래 표에서 Oper 가 on 인 포트의 Power(Watts) 를 봅니다.'),
      check: context => ranCli(context, ['sw1'], 'show power inline'),
      hints: ['SW1 을 클릭하고 콘솔을 여세요.', 'show power inline (줄여서 sh power inline) 을 입력합니다.'],
      answer: 'SW1> show power inline → Available 30.0, Used 15.4, Remaining 14.6, Fa0/1 on 15.4 AP1',
      explanation: 'SW1 은 작은 스위치라 PoE 로 줄 수 있는 전체 전력이 30W 입니다. AP1 이 15.4W 를 쓰고 14.6W 가 남았습니다.',
    },
    {
      id: 'symptom',
      onEnter(api) {
        api.plug('cable2', 1, 'sw1', 'Fa0/2');
      },
      instruction: '<strong>장애.</strong> 새 AP2 를 SW1 Fa0/2 에 꽂았습니다. AP2 를 클릭해 전원 상태를 확인하세요.',
      check: context => inspectedSinceStep(context, ['ap2']),
      hints: ['3D 화면이나 장비 탭에서 AP2 를 찾으세요.', 'AP2 를 클릭하면 장비 카드에 전원 상태가 나옵니다.'],
      answer: 'AP2: 전원 꺼짐 (PoE 받지 못함)',
      explanation: '랜선은 꽂혔는데 AP2 의 전원 LED 가 꺼져 있습니다.',
    },
    {
      id: 'where-first',
      instruction: '어디부터 확인할지 고르세요.',
      quiz: {
        question: '랜선은 연결됐지만 PoE 장비의 전원이 꺼져 있습니다. 먼저 확인할 항목을 고르세요.',
        options: ['AP2 가 불량이라 보고 바로 교체', 'SW1 이 줄 수 있는 PoE 전력과 이미 쓰는 전력', 'AP2 의 IP 주소'],
        answer: 'SW1 이 줄 수 있는 PoE 전력과 이미 쓰는 전력',
      },
      hints: ['전원이 아예 안 켜졌으니 IP 는 아직 상관없습니다.', 'AP 는 스위치에서 전기를 받습니다. 스위치 쪽 전력부터 봅니다.'],
      answer: 'SW1 이 줄 수 있는 PoE 전력과 이미 쓰는 전력',
      explanation: '교체 전에 "전기를 주는 쪽"을 먼저 봅니다. 새 장비가 불량인 경우보다 전력이 모자란 경우가 훨씬 흔합니다.',
    },
    {
      id: 'evidence',
      instruction: '<strong>증거 확인.</strong> SW1 콘솔에서 다시 <code>show power inline</code> 을 보세요. Fa0/2 줄과 맨 위 Remaining 을 봅니다.',
      check: context => ranCli(context, ['sw1'], 'show power inline'),
      hints: ['SW1 콘솔입니다.', '스위치 콘솔에서 <code>show power inline</code>의 <code>Fa0/2 Oper</code>와 <code>show logging</code>의 전원 로그를 확인하세요.'],
      answer: 'Fa0/2 Oper power-deny, Remaining 14.6',
      explanation: 'Fa0/2 는 power-deny(전력 거부) 상태입니다. show logging 에도 %ILPOWER-5-ILPOWER_POWER_DENY 로그가 남아 있습니다.',
    },
    {
      id: 'cause',
      instruction: '원인을 고르세요.',
      quiz: {
        question: '왜 SW1 은 AP2 에 전기를 주지 않았을까요?',
        options: ['남은 14.6W 로는 30.0W 가 필요한 AP2 를 켤 수 없어서', 'Fa0/2 포트가 꺼져(shutdown) 있어서', 'AP2 랜선이 불량이라서'],
        answer: '남은 14.6W 로는 30.0W 가 필요한 AP2 를 켤 수 없어서',
      },
      hints: ['AP2 장비 카드에 필요한 전력이 적혀 있습니다.', '필요 30.0W 와 Remaining 14.6W 를 비교합니다.'],
      answer: '남은 14.6W 로는 30.0W 가 필요한 AP2 를 켤 수 없어서',
      explanation: 'PoE 스위치는 남은 예산보다 큰 장비를 켜지 않습니다. 켜 주다가 전원 장치가 버티지 못하면 다른 장비까지 꺼지기 때문입니다.',
    },
    {
      id: 'fix',
      live: true,
      instruction: '<strong>고치기.</strong> AP1 은 그대로 두고, 전력에 여유가 있는 PoE+ 스위치 SW2 로 AP2 를 옮겨 두 AP 가 모두 켜지게 하세요.',
      check: context => context.powered('ap1') && context.powered('ap2') && (context.poeOf('sw2')?.grants ?? []).some(grant => grant.deviceId === 'ap2'),
      hints: ['장비 탭에서 AP2 랜선의 스위치 쪽 끝을 뽑아 다른 스위치에 꽂습니다.', 'AP2 랜선의 SW1 Fa0/2 쪽을 뽑고 SW2 의 빈 포트(예: Fa0/2)에 꽂습니다.'],
      answer: 'AP2 랜선을 SW1 Fa0/2 → SW2 Fa0/2 로 옮김',
      explanation: 'SW2 는 PoE+ 370W 스위치라 30W 를 줄 여유가 있습니다. AP2 가 켜졌습니다.',
    },
    {
      id: 'verify',
      instruction: '<strong>다시 확인.</strong> SW2 콘솔에서 <code>show power inline</code> 을 보고 AP2 가 받는 전력을 확인하세요.',
      check: context => ranCli(context, ['sw2'], 'show power inline'),
      hints: ['이번에는 SW2 콘솔입니다.', 'show power inline 에서 AP2 가 꽂힌 포트의 Oper 가 on, Power 가 30.0 인지 봅니다.'],
      answer: 'SW2> show power inline → AP2 포트 on 30.0, Remaining 340.0',
      explanation: context => {
        const status = context.poeOf('sw2');
        return status ? `SW2 는 전체 ${status.budget.toFixed(1)}W 중 ${status.used.toFixed(1)}W 를 쓰고 ${status.remaining.toFixed(1)}W 가 남았습니다.` : 'SW2 가 AP2 에 전기를 주고 있습니다.';
      },
    },
  ],
  summary: 'PoE 장비가 안 켜지면 <strong>show power inline</strong> 으로 Available, Used, Remaining 과 포트의 Oper 상태를 봅니다. 필요한 전력이 남은 전력보다 크면 power-deny 가 되고, 여유가 있는 스위치로 옮기거나 전력이 큰 스위치를 씁니다.',
  report: {
    symptom: '새 AP2 를 SW1 Fa0/2 에 꽂았는데 전원이 안 켜짐',
    evidence: 'SW1 show power inline: Available 30.0W, Used 15.4W(AP1), Remaining 14.6W, Fa0/2 power-deny. AP2 필요 전력 30.0W (Class 4)',
    cause: 'SW1 의 남은 PoE 전력(14.6W)이 AP2 가 필요한 전력(30.0W)보다 작음',
    fix: 'AP2 를 PoE+ 370W 인 SW2 로 옮김 → SW2 show power inline 에서 on 30.0W 확인',
  },
  review: {
    situation: '시설팀: "이번에는 SW2 에 꽂았어요. SW2 는 전력이 넉넉하다면서요? 그런데 AP2 가 또 안 켜져요."',
    setup(api) {
      api.plug('cable2', 1, 'sw2', 'Fa0/3');
      api.setSwitchPort('sw2', 'Fa0/3', { poe: 'never' });
    },
    steps: [
      {
        id: 'r-inspect',
        instruction: 'AP2 를 클릭해 전원 상태를 확인하세요.',
        check: context => inspectedSinceStep(context, ['ap2']),
        hints: ['AP2 를 찾아 클릭합니다.', '장비 카드의 전원 줄을 봅니다.'],
        answer: 'AP2 전원 꺼짐',
        explanation: '전력이 넉넉한 SW2 인데도 꺼져 있습니다.',
      },
      {
        id: 'r-evidence',
        instruction: 'AP2 가 꽂힌 스위치에서 PoE 상태를 확인하세요.',
        check: context => ranCli(context, ['sw2'], 'show power inline'),
        hints: ['SW2 콘솔입니다.', 'show power inline 에서 Remaining 과 Fa0/3 의 Admin, Oper 칸을 봅니다.'],
        answer: 'SW2: Remaining 370.0, Fa0/3 Admin off, Oper off',
        explanation: '전력은 남는데 Fa0/3 은 Admin 이 off 입니다. 이 포트는 처음부터 전기를 주지 않게 설정돼 있습니다.',
      },
      {
        id: 'r-cause',
        instruction: '원인을 고르세요.',
        quiz: {
          question: 'SW2 Fa0/3 에서 AP2 가 안 켜지는 이유는?',
          options: ['SW2 전력이 모자라서', 'Fa0/3 에 power inline never 가 설정돼 PoE 를 주지 않아서', 'AP2 가 불량이라서'],
          answer: 'Fa0/3 에 power inline never 가 설정돼 PoE 를 주지 않아서',
        },
        hints: ['Remaining 은 충분했습니다.', 'show running-config 의 interface FastEthernet0/3 아래를 보세요.'],
        answer: 'Fa0/3 에 power inline never 가 설정돼 PoE 를 주지 않아서',
        explanation: 'power inline never 는 "이 포트는 전기를 주지 마"라는 설정입니다. 일반 PC 자리에서 쓰는 설정입니다.',
      },
      {
        id: 'r-fix',
        live: true,
        instruction: 'AP2 가 켜지게 고치세요.',
        check: context => context.powered('ap2') && context.powered('ap1'),
        hints: ['포트 설정을 되돌리거나, PoE 를 주는 다른 포트로 옮깁니다.', 'SW2: conf t → int fa0/3 → power inline auto → end'],
        answer: 'SW2 Fa0/3: power inline auto',
        explanation: 'AP2 가 켜졌습니다.',
      },
      {
        id: 'r-verify',
        instruction: '다시 확인: SW2 에서 show power inline 으로 AP2 포트가 on 인지 보세요.',
        check: context => ranCli(context, ['sw2'], 'show power inline'),
        hints: ['SW2 콘솔입니다.', 'show power inline'],
        answer: 'AP2 포트 Oper on 30.0',
        explanation: '전기를 받고 있습니다.',
      },
    ],
    summary: '전력이 남아도 포트에 power inline never 가 있으면 PoE 를 주지 않습니다. show power inline 의 Admin 칸과 running-config 를 함께 봅니다.',
    report: {
      symptom: 'SW2 Fa0/3 에 꽂은 AP2 가 안 켜짐',
      evidence: 'SW2 show power inline: Remaining 370.0W 로 충분, Fa0/3 Admin off',
      cause: 'Fa0/3 에 power inline never 설정',
      fix: 'Fa0/3 에 power inline auto → AP2 켜짐 확인',
    },
  },
};

const ARP_LAB = {
  id: 'lab15-arp',
  number: 15,
  group: 'CCNA 입문',
  title: 'IP 주소만 알 때 MAC 주소 찾기 (ARP)',
  goal: 'ARP 요청(브로드캐스트)과 응답(유니캐스트)을 구성도에서 보고, arp -a 표가 어떻게 채워지는지, 다른 네트워크로 갈 때는 누구의 MAC 을 찾는지 확인합니다.',
  ccna: [
    { topic: 'IP 설정 확인 (보조: ARP 는 목록에 이름이 없음)', v11: '1.10', v20: '1.6' },
    { topic: '스위칭 개념, MAC 학습과 플러딩', v11: '1.13', v20: '2.4' },
  ],
  support: '보조 실습입니다. ARP 는 CCNA 200-301 v1.1, v2.0 시험 주제 목록에 따로 적힌 항목이 아닙니다. 하지만 같은 네트워크 통신, 기본 게이트웨이, 스위치의 MAC 학습과 플러딩을 이해하는 바탕이라 넣었습니다. (v2.0 4.7.b DAI 도 ARP 를 전제로 합니다.)',
  situation: '신입: "ping 192.168.10.20 하면 PC 가 어떻게 그 PC 를 찾아가요? 랜선은 MAC 주소로 보낸다던데, 저는 IP 만 입력했거든요."',
  reportLabels: { symptom: '예상', evidence: '관찰', cause: '설명', fix: '기억할 점' },
  terms: [
    { term: 'ARP', english: 'Address Resolution Protocol', meaning: '"이 IP 쓰는 사람, MAC 주소 알려 주세요"를 물어보는 기능입니다. 같은 네트워크 안에서만 씁니다.' },
    { term: 'ARP 요청', english: 'ARP Request', meaning: '모두에게(브로드캐스트, FF-FF-FF-FF-FF-FF) 보내는 질문입니다. 스위치는 모든 포트로 퍼뜨립니다.' },
    { term: 'ARP 응답', english: 'ARP Reply', meaning: '그 IP 의 주인만 질문한 PC 에게 1:1(유니캐스트)로 보내는 대답입니다.' },
    { term: 'ARP 표', english: 'ARP Cache', meaning: '알아낸 IP 와 MAC 짝을 잠시 적어 두는 표입니다. PC 에서는 arp -a, 라우터에서는 show ip arp 로 봅니다.' },
  ],
  topology: ARP_TOPOLOGY,
  setup(api) {
    api.plug('cable1', 0, 'pcA', 'eth0');
    api.plug('cable1', 1, 'sw1', 'Fa0/1');
    api.plug('cable2', 0, 'pcB', 'eth0');
    api.plug('cable2', 1, 'sw1', 'Fa0/2');
    api.plug('cable3', 0, 'pcC', 'eth0');
    api.plug('cable3', 1, 'sw1', 'Fa0/3');
    api.plug('cable4', 0, 'r1', 'Gi0/0');
    api.plug('cable4', 1, 'sw1', 'Fa0/8');
    api.plug('cable5', 0, 'r1', 'Gi0/1');
    api.plug('cable5', 1, 'srv1', 'eth0');
    api.setIp('pcA', '192.168.10.10', '255.255.255.0', { gateway: '192.168.10.1' });
    api.setIp('pcB', '192.168.10.20', '255.255.255.0', { gateway: '192.168.10.1' });
    api.setIp('pcC', '192.168.10.30', '255.255.255.0', { gateway: '192.168.10.1' });
    api.configureInterface('r1', 'Gi0/0', '192.168.10.1', '255.255.255.0');
    api.configureInterface('r1', 'Gi0/1', '192.168.20.1', '255.255.255.0');
    api.setIp('srv1', '192.168.20.100', '255.255.255.0', { gateway: '192.168.20.1' });
  },
  steps: [
    {
      id: 'predict-empty',
      instruction: '<strong>예상.</strong> PC A 는 방금 켜져서 아직 아무와도 통신하지 않았습니다.',
      quiz: { question: '지금 PC A 의 ARP 표에는 무엇이 있을까요?', options: ['PC B, PC C, R1 이 모두 있다', '아무것도 없다', 'PC B 만 있다'], answer: '아무것도 없다', acceptAny: true },
      hints: ['ARP 표는 통신하면서 채워집니다.', '아직 아무에게도 묻지 않았습니다.'],
      answer: '아무것도 없다',
      explanation: '예상을 기록했습니다.',
    },
    {
      id: 'observe-empty',
      instruction: '<strong>관찰.</strong> PC A 명령 프롬프트에서 <code>arp -a</code> 로 ARP 표를 보세요.',
      command: commandGuide('PC A 명령 프롬프트', 'pc', 'arp -a', '"인터넷 주소"(IP) 와 "물리적 주소"(MAC) 가 짝지어진 줄을 봅니다. "동적"은 ARP 로 알아낸 것, "정적"은 원래 정해진 것(브로드캐스트 등)입니다.'),
      check: context => context.eventsSinceStep('arp').some(event => event.deviceId === 'pcA' && event.option === 'a'),
      hints: ['PC A 모니터를 클릭하고 명령 프롬프트를 엽니다.', 'arp -a 를 입력합니다.'],
      answer: 'PC A: arp -a → 동적 항목 없음',
      explanation: '"동적" 줄이 하나도 없습니다. PC A 는 아직 아무의 MAC 도 모릅니다.',
    },
    {
      id: 'first-ping',
      instruction: '<code>PC A</code>에서 <code>ping 192.168.10.20</code>을 한 번 실행하세요.',
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
      hints: ['PC A 명령 프롬프트입니다.', 'ping 192.168.10.20'],
      answer: 'PC A: ping 192.168.10.20 성공',
      explanation: '응답이 왔습니다. 그 전에 무슨 일이 있었는지 구성도에서 봅니다.',
    },
    {
      id: 'view-arp',
      instruction: '<strong>구성도 탭</strong>에서 마지막 통신의 첫 프레임 종류와 도착 장비를 확인하세요.',
      check: context => viewedDiagram(context, event => (event.traceKinds ?? []).includes('arp-request')),
      hints: ['오른쪽 패널의 구성도 탭입니다.', '"마지막 통신" 목록의 1번(ARP 요청)을 누르면 퍼지는 경로가 그림에 표시됩니다.'],
      answer: '1. ARP 요청 (PC A → 모두) 2. ARP 응답 (PC B → PC A) 3. Echo 요청 4. Echo 응답',
      explanation: 'ping 보다 먼저 ARP 요청이 나갔습니다. 스위치는 받는 사람이 "모두"이니 PC B, PC C, R1 쪽 포트로 모두 퍼뜨렸습니다.',
    },
    {
      id: 'observe-filled',
      instruction: '<strong>관찰.</strong> PC A 에서 다시 <code>arp -a</code>',
      check: context => context.eventsSinceStep('arp').some(event => event.deviceId === 'pcA' && event.option === 'a' && event.entries.includes('192.168.10.20')),
      hints: ['PC A 명령 프롬프트입니다.', 'arp -a 를 다시 입력합니다.'],
      answer: '192.168.10.20  00-1a-2b-3c-4d-0b  동적',
      explanation: context => `PC A 는 192.168.10.20 의 MAC 이 ${context.macOf('pcB').toLowerCase()} 라는 것을 적어 두었습니다. 이 MAC 은 PC B 장비 카드의 MAC 과 같습니다.`,
    },
    {
      id: 'predict-second',
      instruction: '같은 주소로 <code>ping</code>을 다시 보낼 때 ARP 요청이 나오는지 고르세요.',
      quiz: { question: '두 번째 ping 에서도 ARP 요청이 나갈까요?', options: ['나간다 (ping 할 때마다 묻는다)', '안 나간다 (ARP 표에 이미 있다)'], answer: '안 나간다 (ARP 표에 이미 있다)', acceptAny: true },
      hints: ['방금 ARP 표에 무엇이 생겼나요?', '이미 아는 MAC 은 다시 묻지 않습니다.'],
      answer: '안 나간다 (ARP 표에 이미 있다)',
      explanation: '예상을 적었습니다.',
    },
    {
      id: 'second-ping',
      instruction: '<strong>관찰.</strong> PC A 에서 <code>ping 192.168.10.20</code> 을 다시 하고, 구성도 탭의 "마지막 통신"을 보세요.',
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.20')
        && viewedDiagram(context, event => event.traceAt > 0 && !(event.traceKinds ?? []).includes('arp-request')),
      hints: ['ping 을 한 뒤 구성도 탭을 엽니다.', '"마지막 통신" 목록이 몇 줄인지 첫 번째 ping 때와 비교합니다.'],
      answer: '두 번째: Echo 요청, Echo 응답만 있음 (ARP 없음)',
      explanation: '이번에는 ARP 없이 바로 Echo 요청이 나갔습니다. ARP 표 덕분입니다.',
    },
    {
      id: 'who-replied',
      instruction: '<strong>설명.</strong>',
      quiz: {
        question: 'ARP 요청은 PC B, PC C, R1 이 모두 받았습니다. PC C 와 R1 은 왜 대답하지 않았나요?',
        options: ['요청에 적힌 IP(192.168.10.20)가 자기 것이 아니라서', '스위치가 PC C 에게는 보내지 않아서', 'PC C 가 꺼져 있어서'],
        answer: '요청에 적힌 IP(192.168.10.20)가 자기 것이 아니라서',
      },
      hints: ['구성도에서 ARP 요청이 PC C 에게도 갔는지 다시 보세요.', 'ARP 요청에는 "192.168.10.20 쓰는 사람?" 이라고 적혀 있습니다.'],
      answer: '요청에 적힌 IP(192.168.10.20)가 자기 것이 아니라서',
      explanation: '모두 받지만, 묻는 IP 의 주인만 대답합니다. 나머지는 조용히 버립니다.',
    },
    {
      id: 'predict-gateway',
      instruction: '<strong>예상.</strong> 이번에는 다른 네트워크에 있는 서버(192.168.20.100)로 ping 합니다.',
      quiz: {
        question: '<code>PC A</code>가 ARP로 조회할 MAC 주소의 장비를 고르세요.',
        options: ['서버 192.168.20.100 의 MAC', '게이트웨이 R1(192.168.10.1)의 MAC', '아무에게도 묻지 않는다'],
        answer: '게이트웨이 R1(192.168.10.1)의 MAC',
        acceptAny: true,
      },
      hints: ['ARP 는 같은 네트워크 안에서만 닿습니다.', '서버는 다른 네트워크라서 일단 게이트웨이에게 맡깁니다.'],
      answer: '게이트웨이 R1(192.168.10.1)의 MAC',
      explanation: '예상을 적었습니다.',
    },
    {
      id: 'observe-gateway',
      instruction: '<strong>관찰.</strong> PC A 에서 <code>ping 192.168.20.100</code> 을 한 뒤 <code>arp -a</code> 를 보세요.',
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.20.100')
        && context.eventsSinceStep('arp').some(event => event.deviceId === 'pcA' && event.option === 'a' && event.entries.includes('192.168.10.1')),
      hints: ['ping 을 먼저 하고 arp -a 를 합니다.', 'ARP 표에 새로 생긴 줄의 IP 를 봅니다. 192.168.20.100 이 있나요?'],
      answer: 'arp -a 에 192.168.10.1 (R1) 이 생김. 192.168.20.100 은 없음',
      explanation: context => `ARP 표에 서버가 아니라 게이트웨이 192.168.10.1 (MAC ${context.arpCacheOf('pcA')['192.168.10.1']?.toLowerCase() ?? 'R1 Gi0/0'}) 이 생겼습니다. 서버의 MAC 은 PC A 가 알 필요가 없습니다.`,
    },
    {
      id: 'explain-gateway',
      instruction: '<strong>설명.</strong>',
      quiz: {
        question: '다른 네트워크로 보내는 프레임의 "받는 MAC" 은 누구의 것인가요?',
        options: ['최종 목적지(서버)의 MAC', '다음에 건네받을 장비(게이트웨이)의 MAC', '브로드캐스트 MAC'],
        answer: '다음에 건네받을 장비(게이트웨이)의 MAC',
      },
      hints: ['방금 ARP 표에 생긴 주소를 떠올리세요.', 'IP 는 끝까지 서버 주소지만, MAC 은 구간마다 바뀝니다.'],
      answer: '다음에 건네받을 장비(게이트웨이)의 MAC',
      explanation: '목적지 IP <code>192.168.20.100</code>은 그대로이고 목적지 MAC은 다음 홉에 맞춰 바뀝니다. <code>R1</code>의 <code>show ip arp</code>에 서버 MAC이 표시됩니다.',
    },
  ],
  summary: '같은 네트워크면 상대 IP 의 MAC 을, 다른 네트워크면 <strong>게이트웨이</strong>의 MAC 을 ARP 로 묻습니다. 요청은 모두에게(브로드캐스트), 응답은 주인만 1:1 로 보냅니다. 한 번 알아낸 MAC 은 ARP 표(arp -a)에 적어 두고 다시 묻지 않습니다.',
  report: {
    symptom: 'ARP 표는 처음에 비어 있고, 다른 네트워크로 갈 때는 서버의 MAC 을 묻는다고 예상',
    evidence: '첫 ping: ARP 요청(모두에게) → ARP 응답(PC B 만) → Echo. 두 번째 ping: ARP 없음. 192.168.20.100 ping 뒤 arp -a 에는 192.168.10.1 만 생김',
    cause: 'ARP 는 같은 네트워크 안에서 "다음 장비"의 MAC 을 찾는 기능임. 다른 네트워크 목적지는 게이트웨이에게 넘기므로 게이트웨이 MAC 을 물음',
    fix: 'IP 는 끝까지 같고 MAC 은 구간마다 바뀜. arp -a(PC), show ip arp(라우터)로 확인',
  },
  review: {
    situation: '직원: "같은 층 PC 끼리는 되는데, 서버(192.168.20.100)만 안 돼요." PC A 의 설정을 누군가 바꿨다고 합니다.',
    setup(api) {
      api.setIp('pcA', '192.168.10.10', '255.255.255.0', { gateway: '192.168.10.254' });
    },
    steps: [
      {
        id: 'r-symptom',
        instruction: '증상 확인: PC A 에서 서버(192.168.20.100)로 ping 하세요.',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.20.100'),
        hints: ['PC A 명령 프롬프트입니다.', 'ping 192.168.20.100'],
        answer: 'ping 실패',
        explanation: '서버로 가는 통신이 안 됩니다.',
      },
      {
        id: 'r-evidence',
        instruction: '구성도의 "마지막 통신"이나 PC A 의 설정에서 증거를 찾으세요.',
        check: context => viewedDiagram(context, event => event.unansweredArp) || ipconfigSinceStep(context, 'pcA'),
        hints: ['ARP 요청에 대답이 왔는지 보거나, PC A 의 기본 게이트웨이를 봅니다.', '구성도 탭의 마지막 통신에서 "대답 없음" ARP 를 찾거나, PC A 에서 ipconfig 를 입력합니다.'],
        answer: 'ARP 요청 "192.168.10.254 쓰는 사람?" 에 아무도 대답하지 않음. ipconfig 기본 게이트웨이 192.168.10.254',
        explanation: 'PC A 는 게이트웨이 192.168.10.254 의 MAC 을 물었지만 그 주소를 쓰는 장비가 없어 대답이 없습니다.',
      },
      {
        id: 'r-cause',
        instruction: '원인을 고르세요.',
        quiz: {
          question: '서버로만 안 되는 이유는?',
          options: ['서버가 꺼져서', 'PC A 의 기본 게이트웨이가 없는 주소(192.168.10.254)라서 ARP 응답이 없음', 'PC B 의 MAC 이 바뀌어서'],
          answer: 'PC A 의 기본 게이트웨이가 없는 주소(192.168.10.254)라서 ARP 응답이 없음',
        },
        hints: ['같은 층 통신은 됩니다. 다른 네트워크만 안 됩니다.', '다른 네트워크로 갈 때 누구의 MAC 을 묻는지 떠올리세요.'],
        answer: 'PC A 의 기본 게이트웨이가 없는 주소(192.168.10.254)라서 ARP 응답이 없음',
        explanation: 'R1 의 주소는 192.168.10.1 입니다.',
      },
      {
        id: 'r-fix',
        live: true,
        instruction: 'PC A 의 기본 게이트웨이를 고치세요.',
        check: context => context.ipOf('pcA').gateway === '192.168.10.1',
        hints: ['PC A 의 IP 설정 화면입니다.', '기본 게이트웨이를 192.168.10.1 로 바꾸고 적용합니다.'],
        answer: 'PC A 기본 게이트웨이 192.168.10.1',
        explanation: '<code>R1</code>이 ARP 요청에 응답합니다.',
      },
      {
        id: 'r-retest',
        instruction: '다시 테스트: PC A 에서 서버로 ping 하세요.',
        check: context => cleanPingSinceStep(context, 'pcA', '192.168.20.100'),
        hints: ['PC A 명령 프롬프트입니다.', 'ping 192.168.20.100'],
        answer: 'ping 성공',
        explanation: '서버와 통신됩니다.',
      },
    ],
    summary: '게이트웨이 주소가 틀리면 ARP 요청에 대답이 없어 다른 네트워크로 아무것도 못 보냅니다. 같은 네트워크 통신은 그대로 됩니다.',
    report: {
      symptom: '같은 층 PC 끼리는 되는데 서버(다른 네트워크)만 ping 실패',
      evidence: 'ARP 요청 "192.168.10.254?" 에 대답 없음, ipconfig 기본 게이트웨이 192.168.10.254',
      cause: 'PC A 의 기본 게이트웨이가 아무도 쓰지 않는 주소였음',
      fix: '기본 게이트웨이를 R1 주소 192.168.10.1 로 고침 → ping 성공',
    },
  },
};

/* ---------- CCNA 스위치와 라우터 (16~18) ---------- */

// 그룹 번호를 무엇으로 정했든 두 포트가 모두 P(묶여서 사용 중)인 EtherChannel 을 찾음
const bundledChannel = (context, switchId) => {
  for (let group = 1; group <= 48; group += 1) {
    const channel = context.etherChannel(switchId, group);
    if (channel && channel.members.filter(member => member.flag === 'P').length >= 2) return channel;
  }
  return null;
};
const configuredChannel = (context, switchId) => {
  for (let group = 1; group <= 48; group += 1) {
    const channel = context.etherChannel(switchId, group);
    if (channel && channel.members.length >= 2) return channel;
  }
  return null;
};

const STP_LAB = {
  id: 'lab16-stp',
  number: 16,
  group: 'CCNA 스위치와 라우터',
  title: '고리 모양 연결인데 왜 멀쩡할까요 (STP)',
  goal: 'show spanning-tree 에서 루트 브리지, 루트 포트, 막힌(Altn BLK) 포트를 찾고, 쓰던 링크가 끊기면 막혀 있던 포트가 대신 열리는 것을 확인합니다.',
  ccna: [
    { topic: 'Rapid PVST+ 스패닝 트리: 루트 포트, 루트 브리지, 포트 역할과 상태', v11: '2.5', v20: '2.5' },
  ],
  situation: '시설팀: "SW1 랜선이 끊기면 SW3 쪽 층이 통째로 먹통이 되니까, SW2 와 SW3 를 직접 잇는 랜선을 하나 더 꽂아 둘게요."',
  terms: [
    { term: '스위칭 루프', english: 'Switching Loop', meaning: '스위치들이 고리 모양으로 이어진 상태입니다. 브로드캐스트가 끝없이 돌아 네트워크가 멈춥니다 (브로드캐스트 폭풍).' },
    { term: 'STP', english: 'Spanning Tree Protocol', meaning: '고리가 생기면 포트 하나를 막아(BLK) 고리를 끊고, 쓰던 길이 끊기면 막았던 포트를 열어 주는 기능입니다. 시스코 스위치는 Rapid PVST+ 를 씁니다.' },
    { term: '루트 브리지', english: 'Root Bridge', meaning: '나무의 뿌리 역할을 하는 스위치입니다. 우선순위(priority)가 가장 낮고, 같으면 MAC 주소가 가장 낮은 스위치가 됩니다.' },
    { term: '포트 역할', english: 'Root, Desg, Altn', meaning: 'Root 는 루트로 가는 가장 가까운 포트, Desg(지정)는 그 구간에서 트래픽을 내보내는 포트, Altn(대체)는 예비로 막아 둔 포트입니다.' },
  ],
  topology: STP_TOPOLOGY,
  setup(api) {
    api.plug('cable1', 0, 'pcA', 'eth0');
    api.plug('cable1', 1, 'sw2', 'Fa0/1');
    api.plug('cable2', 0, 'pcB', 'eth0');
    api.plug('cable2', 1, 'sw3', 'Fa0/1');
    api.plug('cable3', 0, 'sw1', 'Fa0/7');
    api.plug('cable3', 1, 'sw2', 'Fa0/7');
    api.plug('cable4', 0, 'sw1', 'Fa0/8');
    api.plug('cable4', 1, 'sw3', 'Fa0/8');
    api.plug('cable5', 0, 'sw2', 'Fa0/8');
    api.setIp('pcA', '192.168.10.10', '255.255.255.0');
    api.setIp('pcB', '192.168.10.20', '255.255.255.0');
  },
  steps: [
    {
      id: 'normal',
      instruction: '<strong>정상 상태 보기.</strong> 지금은 SW1 이 가운데에서 SW2, SW3 를 잇고 있습니다. PC A 에서 <code>ping 192.168.10.20</code>',
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
      hints: ['PC A 명령 프롬프트입니다.', 'ping 192.168.10.20'],
      answer: 'PC A: ping 192.168.10.20 성공',
      explanation: 'PC A → SW2 → SW1 → SW3 → PC B 로 갑니다.',
    },
    {
      id: 'where-first',
      onEnter(api) {
        api.plug('cable5', 1, 'sw3', 'Fa0/7');
      },
      instruction: '<strong>변화.</strong> 시설팀이 SW2 Fa0/8 ↔ SW3 Fa0/7 랜선을 꽂았습니다. <code>SW1</code>, <code>SW2</code>, <code>SW3</code>가 물리적으로 고리를 이룹니다.',
      quiz: {
        question: '고리가 생긴 뒤에도 브로드캐스트 폭풍이 없습니다. 먼저 확인할 항목을 고르세요.',
        options: ['새 랜선을 바로 뽑는다', '스위치에서 show spanning-tree 로 막힌 포트가 있는지 본다', 'PC 의 IP 를 확인한다'],
        answer: '스위치에서 show spanning-tree 로 막힌 포트가 있는지 본다',
      },
      hints: ['고리를 끊어 주는 기능이 따로 있습니다.', 'STP 가 어느 포트를 막았는지 show spanning-tree 로 봅니다.'],
      answer: '스위치에서 show spanning-tree 로 막힌 포트가 있는지 본다',
      explanation: '뽑기 전에 STP 가 이미 무엇을 했는지 확인합니다.',
    },
    {
      id: 'show-stp',
      instruction: '<strong>증거 확인.</strong> SW3 콘솔에서 <code>show spanning-tree</code>',
      command: commandGuide('SW3 콘솔 (Cisco IOS)', 'ios', 'show spanning-tree', 'Root ID 의 Address(루트 스위치 MAC), "This bridge is the root" 줄이 있는지, 맨 아래 표의 Role(Root, Desg, Altn) 과 Sts(FWD, BLK) 칸을 봅니다.'),
      check: context => ranCli(context, ['sw3'], 'show spanning-tree'),
      hints: ['SW3 를 클릭하고 콘솔을 엽니다.', 'show spanning-tree (줄여서 sh span)'],
      answer: 'SW3# show spanning-tree → Fa0/8 Root FWD, Fa0/7 Altn BLK',
      explanation: '맨 아래 표에 포트마다 역할과 상태가 있습니다.',
    },
    {
      id: 'root',
      instruction: '두 스위치의 <code>show spanning-tree</code> 출력에서 <code>Root ID</code>를 비교하세요.',
      quiz: { question: '루트 브리지는 어느 스위치인가요?', options: ['SW1', 'SW2', 'SW3'], answer: 'SW1' },
      hints: ['Root ID 의 Address 가 어느 스위치 MAC 인지 봅니다. 장비 카드에 MAC 이 있습니다.', '우선순위가 모두 32769 로 같으니 MAC 이 가장 낮은 SW1 이 루트입니다. SW1 에서 보면 "This bridge is the root" 가 나옵니다.'],
      answer: 'SW1',
      explanation: '우선순위가 같으면 MAC 주소가 가장 낮은 스위치가 루트가 됩니다. 루트의 모든 포트는 Desg FWD 입니다.',
    },
    {
      id: 'role',
      instruction: 'SW3 출력의 표를 다시 보세요.',
      quiz: { question: 'SW3 Fa0/7 (SW2 와 새로 이은 포트)의 Role 과 Sts 는?', options: ['Root FWD', 'Desg FWD', 'Altn BLK'], answer: 'Altn BLK' },
      hints: ['Interface 칸에서 Fa0/7 줄을 찾습니다.', 'Role 칸 Altn, Sts 칸 BLK 입니다.'],
      answer: 'Altn BLK',
      explanation: 'SW3 Fa0/7 은 대체(Altn) 포트로 막혀(BLK) 있습니다. 데이터는 이 포트로 오가지 않습니다.',
    },
    {
      id: 'why',
      instruction: '<strong>설명.</strong>',
      quiz: {
        question: '왜 SW3 Fa0/7 을 막았을까요?',
        options: ['랜선이 불량이라서', '고리를 끊으려고. SW3 는 Fa0/8 로 루트(SW1)에 더 가깝게 가고, SW2 쪽 구간은 SW2 가 담당(Desg)함', 'Fa0/7 이 shutdown 이라서'],
        answer: '고리를 끊으려고. SW3 는 Fa0/8 로 루트(SW1)에 더 가깝게 가고, SW2 쪽 구간은 SW2 가 담당(Desg)함',
      },
      hints: ['SW3 가 루트까지 가는 길은 Fa0/8(바로 SW1)과 Fa0/7(SW2 거쳐 SW1) 두 가지입니다.', 'SW2 ↔ SW3 구간은 루트까지 거리가 같으니 브리지 ID 가 낮은 SW2 가 Desg 가 되고, SW3 쪽은 Altn 으로 막힙니다.'],
      answer: '고리를 끊으려고. SW3 는 Fa0/8 로 루트(SW1)에 더 가깝게 가고, SW2 쪽 구간은 SW2 가 담당(Desg)함',
      explanation: '모든 스위치가 루트로 가는 길을 하나씩만 남기면 고리가 없어집니다. 남는 포트 하나가 Altn BLK 입니다.',
    },
    {
      id: 'cut',
      instruction: '<strong>장애 재현.</strong> 쓰던 길 SW1 ↔ SW3 랜선(SW3 Fa0/8)을 뽑으세요.',
      check: context => !context.linkUp('sw3', 'Fa0/8'),
      hints: ['장비 탭이나 3D 화면에서 랜선을 뽑을 수 있습니다.', 'SW1 Fa0/8 ↔ SW3 Fa0/8 랜선의 한쪽 끝을 뽑습니다.'],
      answer: 'SW1 ↔ SW3 랜선 뽑음',
      explanation: 'SW3 는 루트로 가던 길(Root 포트)을 잃었습니다.',
    },
    {
      id: 'failover',
      instruction: '<strong>관찰.</strong> SW3 에서 다시 <code>show spanning-tree</code> 를 보고 Fa0/7 이 어떻게 바뀌었는지 확인하세요.',
      check: context => ranCli(context, ['sw3'], 'show spanning-tree') && context.stpRole('sw3', 'Fa0/7') === 'Root FWD',
      hints: ['SW3 콘솔입니다.', 'show spanning-tree 의 Fa0/7 줄을 봅니다.'],
      answer: 'SW3 Fa0/7: Altn BLK → Root FWD',
      explanation: '막혀 있던 Fa0/7 이 새 Root 포트가 되어 열렸습니다 (FWD). Rapid PVST+ 는 Altn 포트를 미리 정해 두기 때문에 곧바로 바뀝니다.',
    },
    {
      id: 'retest',
      instruction: '<strong>다시 테스트.</strong> PC A 에서 <code>ping 192.168.10.20</code>',
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
      hints: ['PC A 명령 프롬프트입니다.', 'ping 192.168.10.20'],
      answer: 'PC A: ping 성공 (PC A → SW2 → SW3 → PC B)',
      explanation: '프레임은 <code>SW2 ↔ SW3</code> 링크를 지납니다. 구성도에 이 경로가 표시됩니다.',
    },
    {
      id: 'restore',
      live: true,
      instruction: '<strong>원래대로.</strong> 뽑았던 SW1 ↔ SW3 랜선을 다시 꽂고, SW3 Fa0/7 이 다시 막히는지(Altn BLK) 확인하세요.',
      check: context => context.linkUp('sw3', 'Fa0/8') && context.stpRole('sw3', 'Fa0/7') === 'Altn BLK',
      hints: ['뽑았던 끝을 원래 포트에 다시 꽂습니다.', 'SW1 Fa0/8 ↔ SW3 Fa0/8 로 꽂고, SW3 에서 show spanning-tree 를 봅니다.'],
      answer: 'SW3: Fa0/8 Root FWD, Fa0/7 Altn BLK',
      explanation: '더 좋은 길이 돌아오자 STP 가 다시 Fa0/7 을 예비로 돌렸습니다.',
    },
  ],
  summary: 'STP 는 고리 모양 연결에서 포트 하나를 <strong>Altn BLK</strong> 로 막아 고리를 끊고, 쓰던 길이 끊기면 그 포트를 Root FWD 로 열어 줍니다. show spanning-tree 에서 루트 브리지(Root ID), 포트별 Role 과 Sts 를 읽습니다.',
  report: {
    symptom: 'SW1, SW2, SW3 가 삼각형(고리)으로 이어졌는데 브로드캐스트 폭풍 없이 정상',
    evidence: 'show spanning-tree: 루트 SW1, SW3 Fa0/8 Root FWD, SW3 Fa0/7 Altn BLK. Fa0/8 을 끊자 Fa0/7 이 Root FWD 로 바뀌고 ping 성공',
    cause: 'STP 가 고리 중 SW3 Fa0/7 을 예비(Altn)로 막아 두었음',
    fix: '추가 랜선은 그대로 두어도 됨 (예비 경로). 쓰던 길이 끊기면 자동으로 열림',
  },
  review: {
    situation: '네트워크 담당: "가장 구석에 있는 SW3 가 루트 브리지가 돼 버렸어요. 본사 중심 SW1 이 루트여야 하는데요." 누군가 SW3 설정을 바꿨습니다.',
    setup(api) {
      api.plug('cable5', 1, 'sw3', 'Fa0/7');
      api.setStpPriority('sw3', 8192);
    },
    steps: [
      {
        id: 'r-evidence',
        instruction: 'SW1 에서 STP 상태를 보세요.',
        check: context => ranCli(context, ['sw1'], 'show spanning-tree'),
        hints: ['SW1 콘솔입니다.', 'show spanning-tree 의 Root ID 와 "This bridge is the root" 줄이 있는지 봅니다.'],
        answer: 'SW1: Root ID priority 8193 (SW3), This bridge is the root 없음',
        explanation: 'SW1 은 루트가 아닙니다.',
      },
      {
        id: 'r-root',
        instruction: '루트 브리지를 찾으세요.',
        quiz: { question: '지금 루트 브리지는?', options: ['SW1', 'SW2', 'SW3'], answer: 'SW3' },
        hints: ['Root ID 의 Priority 와 Address 를 봅니다.', 'Priority 8193 = 8192 + VLAN 1. MAC 이 SW3 의 것입니다.'],
        answer: 'SW3',
        explanation: 'SW3 의 우선순위가 8192 로 낮아져 루트가 됐습니다. 우선순위가 MAC 보다 먼저 비교됩니다.',
      },
      {
        id: 'r-fix',
        live: true,
        instruction: 'SW1 이 루트 브리지가 되게 고치세요.',
        check: context => context.stpOf('sw1')?.isRoot === true,
        hints: ['SW1 의 우선순위를 SW3 보다 낮추거나, SW3 를 원래(32768)로 되돌립니다.', 'SW1: conf t → spanning-tree vlan 1 root primary → end (또는 spanning-tree vlan 1 priority 4096)'],
        answer: 'SW1: spanning-tree vlan 1 root primary',
        explanation: 'SW1 이 다시 루트가 됐습니다.',
      },
      {
        id: 'r-verify',
        instruction: '다시 확인: SW1 에서 show spanning-tree 로 "This bridge is the root" 를 보고, PC A 에서 PC B 로 ping 하세요.',
        check: context => ranCli(context, ['sw1'], 'show spanning-tree') && cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
        hints: ['두 가지를 모두 합니다.', 'SW1: show spanning-tree / PC A: ping 192.168.10.20'],
        answer: 'SW1: This bridge is the root, ping 성공',
        explanation: '루트가 제자리로 돌아왔습니다.',
      },
    ],
    summary: '루트 브리지는 우선순위가 가장 낮은 스위치이고, 같을 때만 MAC 을 비교합니다. 원하는 스위치를 루트로 만들려면 spanning-tree vlan 1 root primary 또는 priority 를 씁니다.',
    report: {
      symptom: '구석의 SW3 가 루트 브리지가 됨',
      evidence: 'show spanning-tree: Root ID priority 8193, Address 가 SW3 MAC',
      cause: 'SW3 의 STP 우선순위가 8192 로 바뀌어 SW1(32768)보다 낮았음',
      fix: 'SW1 에 spanning-tree vlan 1 root primary → SW1 이 루트 (This bridge is the root)',
    },
  },
};

const LACP_LAB = {
  id: 'lab17-lacp',
  number: 17,
  group: 'CCNA 스위치와 라우터',
  title: '랜선 두 개를 하나처럼 쓰기 (EtherChannel, LACP)',
  goal: '두 스위치 사이 링크 두 개를 LACP 로 Port-channel 하나로 묶고, show etherchannel summary 에서 묶임(P)을 확인하고, 한 가닥이 빠져도 통신이 되는지 봅니다.',
  ccna: [
    { topic: 'L2, L3 EtherChannel (LACP) 설정과 확인', v11: '2.4', v20: '2.1.c' },
    { topic: '스패닝 트리 포트 상태', v11: '2.5', v20: '2.5' },
  ],
  situation: '팀장: "SW1 과 SW2 사이에 랜선을 두 개나 꽂았는데 왜 속도는 한 개일 때랑 같아요? 하나는 노는 것 같은데요."',
  terms: [
    { term: 'EtherChannel', english: 'EtherChannel', meaning: '여러 물리 링크를 논리 링크 하나(Port-channel, Po)로 묶는 기능입니다. 대역폭이 합쳐지고, 한 가닥이 끊겨도 나머지로 계속 됩니다.' },
    { term: 'LACP', english: 'Link Aggregation Control Protocol', meaning: '양쪽 스위치가 "이 포트들을 같이 묶자"를 서로 확인하는 표준 기능입니다. active 는 먼저 묻고, passive 는 물어 오면 대답만 합니다.' },
    { term: 'Port-channel', english: 'Port-channel (Po)', meaning: '묶인 링크 전체를 가리키는 가상 인터페이스입니다. STP 는 이것을 포트 하나로 봅니다.' },
    { term: '상태 표시', english: 'Flags P, I, D, s', meaning: 'show etherchannel summary 에서 P 는 묶여서 사용 중, I 는 혼자 따로 동작, D 는 링크 down, s 는 설정 불일치로 보류입니다.' },
  ],
  topology: LACP_TOPOLOGY,
  setup(api) {
    api.plug('cable1', 0, 'pcA', 'eth0');
    api.plug('cable1', 1, 'sw1', 'Fa0/1');
    api.plug('cable2', 0, 'pcB', 'eth0');
    api.plug('cable2', 1, 'sw2', 'Fa0/1');
    api.plug('cable3', 0, 'sw1', 'Fa0/7');
    api.plug('cable3', 1, 'sw2', 'Fa0/7');
    api.plug('cable4', 0, 'sw1', 'Fa0/8');
    api.plug('cable4', 1, 'sw2', 'Fa0/8');
    api.setIp('pcA', '192.168.10.10', '255.255.255.0');
    api.setIp('pcB', '192.168.10.20', '255.255.255.0');
  },
  steps: [
    {
      id: 'normal',
      instruction: '<strong>정상 상태 보기.</strong> PC A 에서 <code>ping 192.168.10.20</code>',
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
      hints: ['PC A 명령 프롬프트입니다.', 'ping 192.168.10.20'],
      answer: 'ping 성공',
      explanation: '통신은 됩니다. 문제는 "두 랜선을 다 쓰고 있느냐"입니다.',
    },
    {
      id: 'evidence',
      instruction: '<strong>증거 확인.</strong> SW2 콘솔에서 <code>show spanning-tree</code> 로 Fa0/7, Fa0/8 의 상태를 보세요.',
      command: commandGuide('SW2 콘솔 (Cisco IOS)', 'ios', 'show spanning-tree', '맨 아래 표에서 Fa0/7, Fa0/8 줄의 Role 과 Sts 칸을 봅니다.'),
      check: context => ranCli(context, ['sw2'], 'show spanning-tree'),
      hints: ['SW2 를 클릭하고 콘솔을 엽니다.', 'show spanning-tree'],
      answer: 'SW2: Fa0/7 Root FWD, Fa0/8 Altn BLK',
      explanation: 'Fa0/8 은 Altn BLK 입니다. 랜선은 꽂혀 있지만 데이터는 Fa0/7 로만 다닙니다.',
    },
    {
      id: 'why',
      instruction: '원인을 고르세요.',
      quiz: {
        question: '왜 Fa0/8 은 막혀(BLK) 있을까요?',
        options: ['Fa0/8 랜선이 불량이라서', '두 스위치 사이 링크 두 개가 고리를 만들어 STP 가 하나를 막았기 때문', 'Fa0/8 이 shutdown 이라서'],
        answer: '두 스위치 사이 링크 두 개가 고리를 만들어 STP 가 하나를 막았기 때문',
      },
      hints: ['두 스위치를 두 가닥으로 이으면 SW1 → SW2 → SW1 로 도는 길이 생깁니다.', 'STP 는 고리를 끊으려고 한 가닥을 Altn BLK 로 둡니다.'],
      answer: '두 스위치 사이 링크 두 개가 고리를 만들어 STP 가 하나를 막았기 때문',
      explanation: '두 가닥을 모두 쓰려면 STP 가 "링크 하나"로 보도록 묶어야 합니다. 그것이 EtherChannel 입니다.',
    },
    {
      id: 'config-sw1',
      instruction: '<strong>설정 1.</strong> SW1 의 Fa0/7, Fa0/8 을 LACP active 로 그룹 1 에 넣으세요.',
      command: commandGuide('SW1 콘솔 (Cisco IOS)', 'ios', 'configure terminal → interface range fa0/7 - 8 → channel-group 1 mode active → end', '"Creating a port-channel interface Port-channel 1" 이 나오면 Po1 이 만들어진 것입니다. interface range 는 여러 포트를 한 번에 고르는 명령입니다.'),
      check: context => Boolean(configuredChannel(context, 'sw1')),
      hints: ['두 포트에 같은 그룹 번호와 모드를 넣습니다.', 'SW1: conf t → interface range fa0/7 - 8 → channel-group 1 mode active → end'],
      answer: 'SW1: interface range fa0/7 - 8 → channel-group 1 mode active',
      explanation: 'SW1 쪽은 준비됐습니다. 아직 SW2 가 대답하지 않으니 혼자(I) 상태입니다.',
    },
    {
      id: 'config-sw2',
      instruction: '<strong>설정 2.</strong> SW2 도 Fa0/7, Fa0/8 을 묶어 양쪽이 LACP 로 합의하게 하세요.',
      check: context => Boolean(bundledChannel(context, 'sw1') && bundledChannel(context, 'sw2')),
      hints: ['SW2 도 같은 명령을 넣습니다. 모드는 active 나 passive 중 하나면 됩니다 (SW1 이 active 이니까).', 'SW2: conf t → interface range fa0/7 - 8 → channel-group 1 mode active → end'],
      answer: 'SW2: interface range fa0/7 - 8 → channel-group 1 mode active',
      explanation: '양쪽이 LACP 로 합의해 두 포트가 묶였습니다.',
    },
    {
      id: 'summary',
      instruction: '<strong>확인.</strong> SW1 이나 SW2 에서 <code>show etherchannel summary</code>',
      command: commandGuide('SW1 또는 SW2 콘솔 (Cisco IOS)', 'ios', 'show etherchannel summary', '맨 아래 줄 "1  Po1(SU)  LACP  Fa0/7(P) Fa0/8(P)" 을 봅니다. SU 는 L2 로 사용 중, 포트 뒤 (P) 는 묶여서 사용 중이라는 뜻입니다.'),
      check: context => ranCli(context, ['sw1', 'sw2'], 'show etherchannel summary'),
      hints: ['스위치 콘솔입니다.', 'show etherchannel summary (줄여서 sh etherchannel sum)'],
      answer: 'Po1(SU) LACP Fa0/7(P) Fa0/8(P)',
      explanation: '두 포트 모두 (P) 입니다.',
    },
    {
      id: 'stp-po',
      instruction: '<strong>STP 다시 보기.</strong> SW2 에서 <code>show spanning-tree</code> 의 출력에서 논리 포트를 확인하세요.',
      check: context => ranCli(context, ['sw2'], 'show spanning-tree') && context.stpRole('sw2', 'Fa0/8') === 'Root FWD',
      hints: ['SW2 콘솔입니다.', '표에 Po1 한 줄만 있고 Root FWD 인지 봅니다.'],
      answer: 'SW2: Po1 Root FWD (막힌 포트 없음)',
      explanation: 'STP 는 Po1 을 포트 하나로 봅니다. 고리가 없으니 막을 것도 없고, 두 가닥을 모두 씁니다.',
    },
    {
      id: 'pull-one',
      instruction: '<strong>장애 재현.</strong> 이더채널의 물리 랜선 한 가닥을 뽑으세요.',
      check: context => context.linkUp('sw1', 'Fa0/7') !== context.linkUp('sw1', 'Fa0/8'),
      hints: ['장비 탭에서 랜선을 뽑습니다.', 'SW1 Fa0/7 ↔ SW2 Fa0/7 이나 Fa0/8 ↔ Fa0/8 중 한 가닥만 뽑습니다.'],
      answer: '한 가닥 뽑음',
      explanation: 'Po1 의 한 멤버가 D(down)가 됐습니다.',
    },
    {
      id: 'retest',
      instruction: '<strong>다시 테스트.</strong> PC A 에서 <code>ping 192.168.10.20</code>',
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
      hints: ['PC A 명령 프롬프트입니다.', 'ping 192.168.10.20'],
      answer: 'ping 성공',
      explanation: '한 가닥이 빠져도 Po1 은 남은 가닥으로 계속 동작합니다. STP 가 다시 계산할 필요도 없습니다.',
    },
  ],
  summary: '두 스위치를 여러 가닥으로 이으면 STP 가 하나만 남기고 막습니다. <strong>channel-group N mode active</strong> 로 묶으면 Po 하나가 되어 모두 쓰고, 한 가닥이 빠져도 계속 됩니다. 확인은 show etherchannel summary 의 (P) 입니다.',
  report: {
    symptom: '랜선 두 개로 이었는데 한 개 쓸 때와 속도가 같음',
    evidence: 'SW2 show spanning-tree: Fa0/7 Root FWD, Fa0/8 Altn BLK',
    cause: '두 링크가 고리를 만들어 STP 가 하나를 막았음',
    fix: '양쪽 Fa0/7-8 에 channel-group 1 mode active → Po1(SU) Fa0/7(P) Fa0/8(P), STP 는 Po1 Root FWD, 한 가닥 빠져도 ping 성공',
  },
  review: {
    situation: '다른 지점: "SW1, SW2 둘 다 channel-group 을 넣었다는데 Po1 이 안 올라와요."',
    setup(api) {
      for (const switchId of ['sw1', 'sw2']) {
        for (const portName of ['Fa0/7', 'Fa0/8']) api.setSwitchPort(switchId, portName, { channelGroup: { id: 1, mode: 'passive' } });
      }
    },
    steps: [
      {
        id: 'r-evidence',
        instruction: '묶음 상태를 확인하세요.',
        check: context => ranCli(context, ['sw1', 'sw2'], 'show etherchannel summary'),
        hints: ['스위치 콘솔입니다.', 'show etherchannel summary 에서 포트 뒤 글자를 봅니다.'],
        answer: 'Po1(SD) LACP Fa0/7(I) Fa0/8(I)',
        explanation: '두 포트 모두 (I) 혼자 동작입니다. 묶이지 않았습니다.',
      },
      {
        id: 'r-cause',
        instruction: '원인을 찾으세요. 필요하면 양쪽 show running-config 를 보세요.',
        quiz: {
          question: '왜 묶이지 않았을까요?',
          options: ['그룹 번호가 달라서', '양쪽 모두 passive 라서 아무도 먼저 묻지 않음', '케이블이 불량이라서'],
          answer: '양쪽 모두 passive 라서 아무도 먼저 묻지 않음',
        },
        hints: ['running-config 의 channel-group 줄 끝을 비교합니다.', 'passive 는 대답만 합니다. 둘 다 passive 면 대화가 시작되지 않습니다.'],
        answer: '양쪽 모두 passive 라서 아무도 먼저 묻지 않음',
        explanation: 'LACP 는 최소 한쪽이 active 여야 합니다.',
      },
      {
        id: 'r-fix',
        live: true,
        instruction: '고치세요.',
        check: context => Boolean(bundledChannel(context, 'sw1') && bundledChannel(context, 'sw2')),
        hints: ['한쪽(또는 양쪽)을 active 로 바꿉니다.', 'SW1: conf t → interface range fa0/7 - 8 → channel-group 1 mode active → end'],
        answer: 'SW1 Fa0/7-8: channel-group 1 mode active',
        explanation: '번들에 포함된 포트는 <code>P</code>로 표시됩니다.',
      },
      {
        id: 'r-retest',
        instruction: '다시 테스트: show etherchannel summary 로 (P) 를 확인하고 PC A 에서 PC B 로 ping 하세요.',
        check: context => ranCli(context, ['sw1', 'sw2'], 'show etherchannel summary') && cleanPingSinceStep(context, 'pcA', '192.168.10.20'),
        hints: ['두 가지를 모두 합니다.', 'show etherchannel summary / ping 192.168.10.20'],
        answer: 'Fa0/7(P) Fa0/8(P), ping 성공',
        explanation: '정상입니다.',
      },
    ],
    summary: 'LACP 모드 조합: active + active, active + passive 는 묶이고, passive + passive 는 묶이지 않습니다.',
    report: {
      symptom: 'channel-group 을 넣었는데 Po1 이 안 올라옴',
      evidence: 'show etherchannel summary: Po1(SD), Fa0/7(I) Fa0/8(I). 양쪽 running-config 모두 mode passive',
      cause: '양쪽 모두 passive 라 LACP 협상이 시작되지 않음',
      fix: '한쪽을 mode active 로 바꿈 → Fa0/7(P) Fa0/8(P), ping 성공',
    },
  },
};

const LPM_LAB = {
  id: 'lab18-longest-prefix',
  number: 18,
  group: 'CCNA 스위치와 라우터',
  title: '겹치는 경로 중 어느 쪽으로 갈까 (최장 일치)',
  goal: '라우팅 테이블에 10.20.0.0/16 과 10.20.30.0/24 가 함께 있을 때 목적지마다 어느 경로를 쓰는지 예상하고, show ip route 와 tracert 로 확인합니다.',
  ccna: [
    { topic: '라우팅 테이블 구성 요소 해석 (prefix, 넥스트홉)', v11: '3.1', v20: '3.1' },
    { topic: '라우터의 경로 선택: 최장 일치 (longest prefix match)', v11: '3.2.a', v20: '3.1' },
    { topic: 'IPv4 정적 경로 (네트워크 경로, 호스트 경로)', v11: '3.3', v20: '3.2' },
  ],
  situation: '네트워크 담당: "R1 에 10.20.0.0/16 은 본사(R2)로, 10.20.30.0/24 는 영업팀(R3)으로 보내라고 넣었어요. 10.20.30.50 은 둘 다에 해당하는데, 라우터는 어디로 보낼까요?"',
  terms: [
    { term: '접두사 길이', english: 'Prefix Length', meaning: '/16, /24 처럼 주소 앞에서 몇 비트가 네트워크 부분인지 나타냅니다. 클수록 더 좁고 구체적인 범위입니다.' },
    { term: '최장 일치', english: 'Longest Prefix Match', meaning: '목적지에 맞는 경로가 여럿이면 접두사 길이가 가장 긴(가장 구체적인) 경로를 씁니다.' },
    { term: '넥스트홉', english: 'Next Hop', meaning: '이 경로로 보낼 때 다음에 건네줄 라우터 주소입니다. show ip route 의 "via" 뒤에 나옵니다.' },
    { term: '호스트 경로', english: 'Host Route (/32)', meaning: '주소 하나만 가리키는 경로입니다. 접두사가 가장 길어서 다른 경로보다 항상 먼저 선택됩니다.' },
  ],
  topology: LPM_TOPOLOGY,
  setup(api) {
    api.plug('cable1', 0, 'pcA', 'eth0');
    api.plug('cable1', 1, 'r1', 'Gi0/0');
    api.plug('cable2', 0, 'r1', 'Gi0/1');
    api.plug('cable2', 1, 'r2', 'Gi0/0');
    api.plug('cable3', 0, 'r1', 'Gi0/2');
    api.plug('cable3', 1, 'r3', 'Gi0/0');
    api.plug('cable4', 0, 'r2', 'Gi0/1');
    api.plug('cable4', 1, 'srvB', 'eth0');
    api.plug('cable5', 0, 'r3', 'Gi0/1');
    api.plug('cable5', 1, 'srvA', 'eth0');
    api.setIp('pcA', '192.168.1.10', '255.255.255.0', { gateway: '192.168.1.1' });
    api.configureInterface('r1', 'Gi0/0', '192.168.1.1', '255.255.255.0');
    api.configureInterface('r1', 'Gi0/1', '10.0.12.1', '255.255.255.252');
    api.configureInterface('r1', 'Gi0/2', '10.0.13.1', '255.255.255.252');
    api.configureInterface('r2', 'Gi0/0', '10.0.12.2', '255.255.255.252');
    api.configureInterface('r2', 'Gi0/1', '10.20.40.1', '255.255.255.0');
    api.configureInterface('r3', 'Gi0/0', '10.0.13.2', '255.255.255.252');
    api.configureInterface('r3', 'Gi0/1', '10.20.30.1', '255.255.255.0');
    api.setIp('srvA', '10.20.30.50', '255.255.255.0', { gateway: '10.20.30.1' });
    api.setIp('srvB', '10.20.40.50', '255.255.255.0', { gateway: '10.20.40.1' });
    api.addStaticRoute('r1', '10.20.0.0', '255.255.0.0', '10.0.12.2');
    api.addStaticRoute('r1', '10.20.30.0', '255.255.255.0', '10.0.13.2');
    api.addStaticRoute('r2', '0.0.0.0', '0.0.0.0', '10.0.12.1');
    api.addStaticRoute('r3', '0.0.0.0', '0.0.0.0', '10.0.13.1');
  },
  steps: [
    {
      id: 'normal',
      instruction: '<strong>정상 상태 보기.</strong> PC A 에서 두 서버로 각각 ping 하세요: <code>ping 10.20.30.50</code>, <code>ping 10.20.40.50</code>',
      check: context => cleanPingSinceStep(context, 'pcA', '10.20.30.50') && cleanPingSinceStep(context, 'pcA', '10.20.40.50'),
      hints: ['PC A 명령 프롬프트입니다.', '두 주소로 한 번씩 ping 합니다.'],
      answer: '두 서버 모두 ping 성공',
      explanation: '두 서버가 모두 ping에 응답했습니다.',
    },
    {
      id: 'table',
      instruction: 'R1 콘솔에서 <code>show ip route</code> 로 라우팅 테이블을 보세요.',
      command: commandGuide('R1 콘솔 (Cisco IOS)', 'ios', 'show ip route', 'S 로 시작하는 줄(정적 경로)의 "목적지/접두사 길이"와 "via 넥스트홉" 을 봅니다. C 는 직접 연결, L 은 라우터 자기 주소입니다.'),
      check: context => ranCli(context, ['r1'], 'show ip route', event => !event.args?.length),
      hints: ['R1 을 클릭하고 콘솔을 엽니다.', 'show ip route'],
      answer: 'S 10.20.0.0/16 via 10.0.12.2 / S 10.20.30.0/24 via 10.0.13.2',
      explanation: '10.0.12.2 는 R2, 10.0.13.2 는 R3 입니다.',
    },
    {
      id: 'predict-30',
      instruction: '<strong>예상.</strong>',
      quiz: { question: '10.20.30.50 으로 가는 패킷은 어느 경로를 쓸까요?', options: ['10.20.0.0/16 → R2', '10.20.30.0/24 → R3', '둘로 나눠 보냄'], answer: '10.20.30.0/24 → R3', acceptAny: true },
      hints: ['10.20.30.50 은 두 경로 모두에 들어갑니다.', '/16 과 /24 중 어느 쪽이 더 구체적인가요?'],
      answer: '10.20.30.0/24 → R3',
      explanation: '예상을 적었습니다.',
    },
    {
      id: 'predict-40',
      instruction: '<strong>예상.</strong>',
      quiz: { question: '10.20.40.50 으로 가는 패킷은?', options: ['10.20.0.0/16 → R2', '10.20.30.0/24 → R3', '버림'], answer: '10.20.0.0/16 → R2', acceptAny: true },
      hints: ['10.20.40.50 이 10.20.30.0/24 범위(10.20.30.0 ~ 10.20.30.255)에 들어가나요?', '들어가는 경로가 /16 하나뿐입니다.'],
      answer: '10.20.0.0/16 → R2',
      explanation: '예상을 적었습니다.',
    },
    {
      id: 'observe',
      instruction: '<strong>관찰.</strong> PC A 에서 <code>tracert 10.20.30.50</code>, <code>tracert 10.20.40.50</code> 을 하고 두 번째 줄(R1 다음 라우터)의 주소를 비교하세요.',
      command: commandGuide('PC A 명령 프롬프트', 'pc', 'tracert 10.20.30.50', '1번 줄은 게이트웨이 R1, 2번 줄은 R1 이 넘겨준 다음 라우터입니다. 10.0.13.2 면 R3, 10.0.12.2 면 R2 입니다. 구성도 탭에서도 길을 볼 수 있습니다.'),
      check: context => ['10.20.30.50', '10.20.40.50'].every(target => context.eventsSinceStep('tracert').some(event => event.deviceId === 'pcA' && event.target === target)),
      hints: ['PC A 명령 프롬프트입니다. tracert 는 PC 명령입니다.', 'tracert 10.20.30.50 과 tracert 10.20.40.50 을 차례로 입력합니다.'],
      answer: '10.20.30.50: 192.168.1.1 → 10.0.13.2 (R3) / 10.20.40.50: 192.168.1.1 → 10.0.12.2 (R2)',
      explanation: '<code>10.20.30.50</code>의 경로는 <code>R3</code>, <code>10.20.40.50</code>의 경로는 <code>R2</code>를 지났습니다.',
    },
    {
      id: 'route-entry',
      instruction: 'R1 이 고른 경로를 직접 물어볼 수도 있습니다. R1 에서 <code>show ip route 10.20.30.50</code>',
      command: commandGuide('R1 콘솔 (Cisco IOS)', 'ios', 'show ip route 10.20.30.50', '"Routing entry for 10.20.30.0/24" 줄이 실제로 고른 경로입니다. 그 아래 via 가 넥스트홉입니다.'),
      check: context => ranCli(context, ['r1'], 'show ip route', event => (event.args ?? []).includes('10.20.30.50')),
      hints: ['R1 콘솔입니다.', 'show ip route 뒤에 목적지 주소를 붙입니다.'],
      answer: 'Routing entry for 10.20.30.0/24, via 10.0.13.2',
      explanation: '/16 도 맞지만 R1 은 /24 를 골랐습니다.',
    },
    {
      id: 'explain',
      instruction: '<strong>설명.</strong>',
      quiz: {
        question: '왜 10.20.30.50 은 /24 경로를 썼을까요?',
        options: ['나중에 넣은 경로라서', '맞는 경로 중 접두사 길이가 가장 긴(가장 구체적인) 경로를 쓰기 때문', '넥스트홉 주소가 더 커서'],
        answer: '맞는 경로 중 접두사 길이가 가장 긴(가장 구체적인) 경로를 쓰기 때문',
      },
      hints: ['/16 은 65,536 개 주소, /24 는 256 개 주소 범위입니다.', '더 좁게 가리키는 경로가 더 정확하다고 봅니다.'],
      answer: '맞는 경로 중 접두사 길이가 가장 긴(가장 구체적인) 경로를 쓰기 때문',
      explanation: '이것이 최장 일치(longest prefix match)입니다. 입력 순서, AD, 메트릭보다 먼저 따집니다 (AD, 메트릭은 접두사까지 똑같은 경로끼리 비교할 때 씁니다).',
    },
    {
      id: 'symptom',
      onEnter(api) {
        api.removeStaticRoute('r1', '10.20.30.0', '255.255.255.0');
      },
      instruction: '<strong>장애.</strong> 다른 작업자가 "경로 정리"를 하고 갔습니다. 영업팀이 "서버(10.20.30.50)가 안 돼요" 합니다. PC A 에서 <code>ping 10.20.30.50</code>',
      check: context => pingFailedSinceStep(context, 'pcA', '10.20.30.50'),
      hints: ['PC A 명령 프롬프트입니다.', 'ping 10.20.30.50'],
      answer: 'ping 실패',
      explanation: '영업팀 서버 경로를 삭제했습니다. 본사 서버의 경로는 남아 있습니다.',
    },
    {
      id: 'evidence',
      instruction: '<strong>증거 확인.</strong> R1 에서 <code>show ip route</code> 를 다시 보세요.',
      check: context => ranCli(context, ['r1'], 'show ip route'),
      hints: ['R1 콘솔입니다.', 'show ip route 의 S 줄이 몇 개인지 봅니다.'],
      answer: 'S 10.20.0.0/16 via 10.0.12.2 만 남음',
      explanation: '<code>10.20.30.0/24</code>가 삭제돼 <code>10.20.30.50</code>은 <code>/16</code> 경로의 <code>R2</code>로 갑니다.',
    },
    {
      id: 'loop-trace',
      instruction: 'PC A 에서 <code>tracert 10.20.30.50</code> 으로 패킷이 어디로 가는지 보세요.',
      check: context => context.eventsSinceStep('tracert').some(event => event.deviceId === 'pcA' && event.target === '10.20.30.50'),
      hints: ['PC A 명령 프롬프트입니다.', 'tracert 10.20.30.50 결과의 주소가 반복되는지 봅니다.'],
      answer: '192.168.1.1 → 10.0.12.2 → 10.0.12.1 → ... (R1 ↔ R2 반복)',
      explanation: 'R1 과 R2 사이를 왔다 갔다 합니다.',
    },
    {
      id: 'loop-why',
      instruction: '<strong>설명.</strong>',
      quiz: {
        question: 'R2 로 간 패킷은 왜 돌아올까요?',
        options: ['R2 가 R3 로 넘겨주려다 실패해서', 'R2 는 10.20.30.0 을 모르니 기본 경로(0.0.0.0/0)로 R1 에 돌려보내고, R1 은 다시 /16 으로 R2 에 보내서 (루프)', 'R2 가 꺼져서'],
        answer: 'R2 는 10.20.30.0 을 모르니 기본 경로(0.0.0.0/0)로 R1 에 돌려보내고, R1 은 다시 /16 으로 R2 에 보내서 (루프)',
      },
      hints: ['R2 의 정적 경로는 무엇이 있나요? (R2 에서 show ip route)', 'R2 의 경로는 기본 경로 0.0.0.0/0 → R1 하나뿐입니다.'],
      answer: 'R2 는 10.20.30.0 을 모르니 기본 경로(0.0.0.0/0)로 R1 에 돌려보내고, R1 은 다시 /16 으로 R2 에 보내서 (루프)',
      explanation: '두 라우터가 서로에게 미루다 TTL 이 다 떨어지면 버려집니다.',
    },
    {
      id: 'fix',
      live: true,
      instruction: '<strong>고치기.</strong> R1 에 영업팀 경로를 다시 넣으세요.',
      command: commandGuide('R1 콘솔 (Cisco IOS)', 'ios', 'configure terminal → ip route 10.20.30.0 255.255.255.0 10.0.13.2 → end', '고친 뒤 show ip route 에 "S 10.20.30.0/24 [1/0] via 10.0.13.2" 가 다시 생겨야 합니다.'),
      check: context => context.routeFor('r1', '10.20.30.50')?.nextHop === '10.0.13.2',
      hints: ['ip route <네트워크> <마스크> <넥스트홉> 형식입니다.', 'R1: conf t → ip route 10.20.30.0 255.255.255.0 10.0.13.2 → end'],
      answer: 'R1: ip route 10.20.30.0 255.255.255.0 10.0.13.2',
      explanation: '10.20.30.50 은 다시 /24 경로로 R3 에 갑니다.',
    },
    {
      id: 'retest',
      instruction: '<strong>다시 테스트.</strong> PC A 에서 두 서버로 다시 ping 하세요.',
      check: context => cleanPingSinceStep(context, 'pcA', '10.20.30.50') && cleanPingSinceStep(context, 'pcA', '10.20.40.50'),
      hints: ['PC A 명령 프롬프트입니다.', 'ping 10.20.30.50, ping 10.20.40.50'],
      answer: '두 서버 모두 ping 성공',
      explanation: '두 경로가 각자 할 일을 합니다.',
    },
  ],
  summary: '목적지에 맞는 경로가 여럿이면 <strong>접두사 길이가 가장 긴</strong> 경로를 씁니다. 큰 범위(/16) 경로 하나에 작은 범위(/24) 경로를 겹쳐 넣으면 일부만 다른 길로 보낼 수 있습니다. 확인은 show ip route <주소> 와 tracert 입니다.',
  report: {
    symptom: '영업팀 서버(10.20.30.50)만 ping 실패, 본사 서버(10.20.40.50)는 정상',
    evidence: 'R1 show ip route: S 10.20.0.0/16 via 10.0.12.2 만 있음. tracert 10.20.30.50 이 R1 ↔ R2 에서 반복',
    cause: '10.20.30.0/24 경로가 지워져 10.20.30.50 이 /16 경로로 R2 에 갔고, R2 는 기본 경로로 R1 에 돌려보내 루프',
    fix: 'R1 에 ip route 10.20.30.0 255.255.255.0 10.0.13.2 → 최장 일치로 다시 R3 로 감, 두 서버 ping 성공',
  },
  review: {
    situation: '본사 직원: "본사 서버(10.20.40.50)만 안 돼요. 다른 10.20.40.x 장비는 되는 것 같은데요." 누군가 R1 에 경로를 하나 넣었습니다.',
    setup(api) {
      api.addStaticRoute('r1', '10.20.40.50', '255.255.255.255', '10.0.13.2');
    },
    steps: [
      {
        id: 'r-symptom',
        instruction: '증상 확인: PC A 에서 10.20.40.50 으로 ping 하세요.',
        check: context => pingFailedSinceStep(context, 'pcA', '10.20.40.50'),
        hints: ['PC A 명령 프롬프트입니다.', 'ping 10.20.40.50'],
        answer: 'ping 실패',
        explanation: '본사 서버로 가지 않습니다.',
      },
      {
        id: 'r-evidence',
        instruction: 'R1 이 이 목적지에 어떤 경로를 쓰는지 확인하세요.',
        check: context => ranCli(context, ['r1'], 'show ip route'),
        hints: ['R1 콘솔입니다.', 'show ip route 또는 show ip route 10.20.40.50'],
        answer: 'S 10.20.40.50/32 via 10.0.13.2 (Routing entry for 10.20.40.50/32)',
        explanation: '/32 호스트 경로가 R3 쪽을 가리킵니다.',
      },
      {
        id: 'r-cause',
        instruction: '원인을 고르세요.',
        quiz: {
          question: '10.20.40.50 만 안 되는 이유는?',
          options: ['/16 경로가 지워져서', '/32 호스트 경로가 /16 보다 길어서 먼저 선택되는데, 넥스트홉이 R3(틀린 쪽)라서', 'R2 가 꺼져서'],
          answer: '/32 호스트 경로가 /16 보다 길어서 먼저 선택되는데, 넥스트홉이 R3(틀린 쪽)라서',
        },
        hints: ['/32 와 /16 중 어느 쪽이 더 깁니까?', '본사 서버는 R2 뒤에 있습니다.'],
        answer: '/32 호스트 경로가 /16 보다 길어서 먼저 선택되는데, 넥스트홉이 R3(틀린 쪽)라서',
        explanation: '/32 는 접두사가 가장 길어 항상 이깁니다. 그 주소 하나만 엉뚱한 곳으로 갑니다.',
      },
      {
        id: 'r-fix',
        live: true,
        instruction: '고치세요.',
        check: context => context.routeFor('r1', '10.20.40.50')?.nextHop === '10.0.12.2',
        hints: ['잘못된 호스트 경로를 지우거나 넥스트홉을 R2 로 고칩니다.', 'R1: conf t → no ip route 10.20.40.50 255.255.255.255 10.0.13.2 → end'],
        answer: 'R1: no ip route 10.20.40.50 255.255.255.255 10.0.13.2',
        explanation: '10.20.40.50 은 다시 /16 경로로 R2 에 갑니다.',
      },
      {
        id: 'r-retest',
        instruction: '다시 테스트: PC A 에서 10.20.40.50 으로 ping 하세요.',
        check: context => cleanPingSinceStep(context, 'pcA', '10.20.40.50'),
        hints: ['PC A 명령 프롬프트입니다.', 'ping 10.20.40.50'],
        answer: 'ping 성공',
        explanation: '정상입니다.',
      },
    ],
    summary: '/32 호스트 경로는 어떤 네트워크 경로보다 먼저 선택됩니다. 주소 하나만 안 될 때는 show ip route <주소> 로 실제 고른 경로를 봅니다.',
    report: {
      symptom: '본사 서버 10.20.40.50 하나만 ping 실패',
      evidence: 'R1 show ip route 10.20.40.50: Routing entry for 10.20.40.50/32, via 10.0.13.2',
      cause: '넥스트홉이 틀린 /32 호스트 경로가 최장 일치로 /16 보다 먼저 선택됨',
      fix: '잘못된 호스트 경로 삭제 → 10.20.0.0/16 via 10.0.12.2 로 감, ping 성공',
    },
  },
};

/* ---------- CCNA 회사 환경 문제 좁히기 (19~20) ---------- */

const NON_OVERLAPPING_CHANNELS = [1, 6, 11];
// 1, 6, 11 중 가장 한가한 채널. 같은 점유율이면 앞 번호
const quietestChannel = context => NON_OVERLAPPING_CHANNELS.reduce((best, channel) => (context.channelBusy('ap1', channel) < context.channelBusy('ap1', best) ? channel : best));
const busyPercent = (context, channel) => Math.round(context.channelBusy('ap1', channel) * 100);
const lastPingSummary = (context, target, minimumCount) => {
  const last = context.eventsOfType('ping').filter(event => event.deviceId === 'pcA' && event.target === target && event.sent >= minimumCount).at(-1);
  return last ? pingSummary(last) : '';
};
const surveyedSinceStep = context => context.eventsSinceStep('wlan-survey').some(event => event.deviceId === 'pcA') || inspectedSinceStep(context, ['ap1']);

const WIRELESS_LAB = {
  id: 'lab19-wireless-channel',
  number: 19,
  group: 'CCNA 회사 환경 문제 좁히기',
  title: '회의실 Wi-Fi 만 자꾸 끊겨요 (2.4GHz 채널)',
  goal: '주변 AP 들이 쓰는 채널과 사용률을 조사하고, 겹치지 않는 채널(1, 6, 11) 중 가장 한가한 채널로 옮긴 뒤 손실과 지연이 줄었는지 비교합니다.',
  ccna: [
    { topic: '무선 원리: 겹치지 않는 Wi-Fi 채널, SSID, RF', v11: '1.11.a, 1.11.c', v20: '1.5.a, 1.5.b, 1.5.d' },
  ],
  situation: '영업팀: "오후만 되면 회의실 화상회의가 끊기고 화면이 멈춰요. 아침에는 괜찮았는데요."',
  terms: [
    { term: '2.4GHz 채널', english: 'Channel 1 ~ 13', meaning: '2.4GHz Wi-Fi 는 1 ~ 13 번 채널을 씁니다. 바로 옆 채널끼리는 주파수가 겹쳐서 서로 방해합니다.' },
    { term: '겹치지 않는 채널', english: 'Non-overlapping Channels', meaning: '2.4GHz 에서 서로 겹치지 않는 채널은 1, 6, 11 세 개뿐입니다. AP 채널은 이 셋 중에서 고릅니다.' },
    { term: '채널 사용률', english: 'Channel Utilization', meaning: '그 채널의 전파를 다른 AP 와 기기들이 차지하고 있는 비율입니다. 높으면 내 차례를 기다려야 해서 느려지고 손실이 생깁니다.' },
    { term: 'SSID, BSSID', english: 'SSID, BSSID', meaning: 'SSID 는 Wi-Fi 이름, BSSID 는 그 AP 의 무선 MAC 주소입니다. 주변 조사 결과에 함께 나옵니다.' },
  ],
  topology: WIRELESS_TOPOLOGY,
  setup(api) {
    api.plug('cable1', 0, 'pcA', 'wlan0');
    api.plug('cable1', 1, 'ap1', 'Radio0');
    api.plug('cable2', 0, 'ap1', 'Gi0');
    api.plug('cable2', 1, 'sw1', 'Fa0/1');
    api.plug('cable3', 0, 'r1', 'Gi0/0');
    api.plug('cable3', 1, 'sw1', 'Fa0/8');
    api.setIp('pcA', '192.168.10.30', '255.255.255.0', { gateway: '192.168.10.1' });
    api.configureInterface('r1', 'Gi0/0', '192.168.10.1', '255.255.255.0');
  },
  steps: [
    {
      id: 'normal',
      instruction: '<strong>정상 상태 보기 (아침).</strong> 회의실 PC 에서 게이트웨이로 10번 ping 해서 기준선을 재세요.',
      command: commandGuide('회의실 PC 명령 프롬프트', 'pc', 'ping -n 10 192.168.10.1', '마지막 두 줄의 손실(%)과 평균(ms)을 기억합니다.'),
      check: context => cleanPingSinceStep(context, 'pcA', '192.168.10.1', 10),
      hints: ['회의실 PC 모니터를 클릭하고 명령 프롬프트를 엽니다.', 'ping -n 10 192.168.10.1'],
      answer: '손실 0%, 평균 10ms 안팎',
      explanation: context => `아침: ${lastPingSummary(context, '192.168.10.1', 10)}. 무선은 유선보다 조금 느리지만 손실은 없습니다.`,
    },
    {
      id: 'symptom',
      onEnter(api) {
        api.setDevice('ap2', { load: 0.6 });
        api.setDevice('ap3', { load: 0.5 });
      },
      instruction: '<strong>장애 (오후).</strong> 로비와 옆 회사에 사람이 몰렸습니다. 회의실 PC 에서 <code>ping -n 20 192.168.10.1</code> 로 증상을 확인하세요.',
      check: context => troubledPingSinceStep(context, 'pcA', '192.168.10.1', 10),
      hints: ['회의실 PC 명령 프롬프트입니다.', 'ping -n 20 192.168.10.1 을 입력하고 손실과 평균을 아침과 비교합니다.'],
      answer: '일부 요청 시간 만료, 평균 수십 ms',
      explanation: context => `오후: ${lastPingSummary(context, '192.168.10.1', 10)}. 선은 그대로인데 손실과 지연이 늘었습니다.`,
    },
    {
      id: 'where-first',
      instruction: '어디부터 확인할지 고르세요.',
      quiz: {
        question: '사람이 많은 시간에 Wi-Fi만 느립니다. 먼저 확인할 항목을 고르세요.',
        options: ['라우터 R1 을 재부팅', '주변 Wi-Fi 들이 어느 채널을 얼마나 쓰는지 조사', 'PC 의 IP 를 고정으로 바꿈'],
        answer: '주변 Wi-Fi 들이 어느 채널을 얼마나 쓰는지 조사',
      },
      hints: ['무선은 같은 공기를 여럿이 나눠 씁니다.', '같은 채널을 쓰는 이웃 AP 가 바빠지면 우리도 기다려야 합니다.'],
      answer: '주변 Wi-Fi 들이 어느 채널을 얼마나 쓰는지 조사',
      explanation: '무선은 "주변 전파 환경"부터 봅니다.',
    },
    {
      id: 'survey',
      instruction: '<strong>증거 확인.</strong> 회의실 PC 에서 주변 Wi-Fi 를 조사하거나, AP-회의실을 클릭해 채널 사용률을 보세요.',
      command: commandGuide('회의실 PC 명령 프롬프트', 'pc', 'netsh wlan show networks mode=bssid', 'SSID 마다 "신호"(%) 와 "채널" 줄을 봅니다. 우리 AP(NetLab-Office)와 같은 채널을 쓰는 AP 가 몇 개인지 셉니다.'),
      check: context => surveyedSinceStep(context),
      hints: ['PC의 조회 명령이나 AP 장비 카드에서 채널 정보를 확인하세요.', 'netsh wlan show networks mode=bssid 를 입력하거나 AP-회의실을 클릭합니다.'],
      answer: '채널 6: NetLab-Office(우리), Building-Lobby, NEXTDOOR-5F / 채널 1: Cafe_Free / 채널 11: DIRECT-Printer',
      explanation: context => `우리 채널 6 에 로비 AP 와 옆 회사 AP 가 함께 있습니다. 채널 사용률: 1번 ${busyPercent(context, 1)}%, 6번 ${busyPercent(context, 6)}%, 11번 ${busyPercent(context, 11)}%.`,
    },
    {
      id: 'non-overlap',
      instruction: '채널을 옮기기 전에 알아 둘 것이 있습니다.',
      quiz: { question: '2.4GHz 에서 서로 겹치지 않는 채널 세 개는?', options: ['1, 6, 11', '1, 5, 9', '3, 7, 13'], answer: '1, 6, 11' },
      hints: ['채널 하나는 옆 채널 2개씩까지 걸칩니다 (폭 약 22MHz, 간격 5MHz).', '5칸씩 떨어진 1, 6, 11 은 서로 겹치지 않습니다.'],
      answer: '1, 6, 11',
      explanation: '3번이나 8번처럼 사이 채널로 옮기면 양쪽 채널과 모두 겹쳐서 더 나빠질 수 있습니다.',
    },
    {
      id: 'best',
      instruction: '조사 결과를 보고 고르세요.',
      quiz: { question: '1, 6, 11 중 회의실 AP 를 옮기기에 가장 좋은 채널은?', options: ['1', '6', '11'], answer: '11' },
      hints: ['AP-회의실 카드의 채널 사용률 표를 봅니다.', '1번은 카페 AP(사용 많음), 11번은 약한 프린터 신호 하나뿐입니다.'],
      answer: '11',
      explanation: '11번은 프린터의 약한 신호만 있어 가장 한가합니다.',
    },
    {
      id: 'fix',
      live: true,
      instruction: '<strong>고치기.</strong> AP-회의실을 클릭하고 채널을 가장 한가한 채널로 바꾸세요.',
      check: context => context.apChannel('ap1') === quietestChannel(context)
        || context.channelBusy('ap1', context.apChannel('ap1')) <= context.channelBusy('ap1', quietestChannel(context)),
      hints: ['우리 회사가 관리하는 AP 는 AP-회의실뿐입니다. 남의 AP 는 바꿀 수 없습니다.', 'AP-회의실 장비 카드에서 채널을 11 로 고르고 적용합니다.'],
      answer: 'AP-회의실 채널 6 → 11',
      explanation: context => `채널 ${context.apChannel('ap1')} 의 사용률은 ${busyPercent(context, context.apChannel('ap1'))}% 입니다.`,
    },
    {
      id: 'retest',
      instruction: '<strong>다시 테스트.</strong> 회의실 PC 에서 <code>ping -n 20 192.168.10.1</code> 로 손실과 지연을 비교하세요.',
      check: context => context.eventsSinceStep('ping').some(event => event.deviceId === 'pcA' && event.target === '192.168.10.1' && event.sent >= 10 && event.received >= event.sent * 0.9),
      hints: ['회의실 PC 명령 프롬프트입니다.', 'ping -n 20 192.168.10.1'],
      answer: '손실 0%, 평균 한 자리 ms',
      explanation: context => {
        const pings = context.eventsOfType('ping').filter(event => event.deviceId === 'pcA' && event.sent >= 10);
        const worst = pings.reduce((bad, event) => (!bad || event.received / event.sent < bad.received / bad.sent ? event : bad), null);
        const last = pings.at(-1);
        return worst && last ? `바꾸기 전: ${pingSummary(worst)} / 바꾼 뒤: ${pingSummary(last)}` : '손실과 지연이 줄었습니다.';
      },
    },
  ],
  summary: 'Wi-Fi 만 느릴 때는 주변 AP 의 채널과 사용률을 먼저 조사합니다. 2.4GHz 는 <strong>1, 6, 11</strong> 만 서로 겹치지 않으므로, 그중 가장 한가한 채널로 옮기고 같은 ping 으로 전후를 비교합니다.',
  report: {
    symptom: '오후에 회의실 Wi-Fi 만 ping 손실과 지연 증가 (유선은 정상)',
    evidence: 'netsh wlan show networks / AP 채널 사용률: 채널 6 에 로비 AP, 옆 회사 AP 가 함께 있고 바빠짐. 11번은 약한 프린터 신호만 있음',
    cause: '같은 채널 6 을 쓰는 이웃 AP 들의 사용량이 늘어 전파를 나눠 쓰느라 손실과 지연이 생김 (채널 간섭)',
    fix: 'AP-회의실 채널을 6 → 11 로 옮김 → ping -n 20 손실 0%, 지연 감소',
  },
  review: {
    situation: '몇 달 뒤: "회의실 Wi-Fi 가 또 끊겨요." 그사이 옆 회사가 AP 채널을 바꿨다고 합니다.',
    setup(api) {
      api.setDevice('ap1', { channel: 11 });
      api.setDevice('ap3', { channel: 11, load: 0.5 });
      api.setDevice('ap2', { load: 0.6 });
      api.setDevice('ap4', { load: 0.3 });
    },
    steps: [
      {
        id: 'r-symptom',
        instruction: '증상 확인: 회의실 PC 에서 ping -n 20 192.168.10.1',
        check: context => troubledPingSinceStep(context, 'pcA', '192.168.10.1', 10),
        hints: ['회의실 PC 명령 프롬프트입니다.', 'ping -n 20 192.168.10.1'],
        answer: '일부 손실, 지연 증가',
        explanation: context => `지금: ${lastPingSummary(context, '192.168.10.1', 10)}.`,
      },
      {
        id: 'r-survey',
        instruction: '주변 Wi-Fi 를 다시 조사하세요.',
        check: context => surveyedSinceStep(context),
        hints: ['지난번과 같은 방법입니다.', 'netsh wlan show networks mode=bssid 또는 AP-회의실 클릭'],
        answer: '채널 11: NetLab-Office, NEXTDOOR-5F, DIRECT-Printer / 채널 6: Building-Lobby / 채널 1: Cafe_Free',
        explanation: context => `옆 회사가 11번으로 왔습니다. 사용률: 1번 ${busyPercent(context, 1)}%, 6번 ${busyPercent(context, 6)}%, 11번 ${busyPercent(context, 11)}%.`,
      },
      {
        id: 'r-fix',
        live: true,
        instruction: '가장 한가한 겹치지 않는 채널로 옮기세요.',
        check: context => context.channelBusy('ap1', context.apChannel('ap1')) <= context.channelBusy('ap1', quietestChannel(context)),
        hints: ['1, 6, 11 의 사용률을 비교합니다.', '이번에는 1번이 가장 한가합니다. AP-회의실 채널을 1 로 바꿉니다.'],
        answer: 'AP-회의실 채널 11 → 1',
        explanation: '가장 한가한 채널로 옮겼습니다.',
      },
      {
        id: 'r-retest',
        instruction: '다시 테스트: ping -n 20 192.168.10.1',
        check: context => context.eventsSinceStep('ping').some(event => event.deviceId === 'pcA' && event.target === '192.168.10.1' && event.sent >= 10 && event.received >= event.sent * 0.9),
        hints: ['회의실 PC 명령 프롬프트입니다.', 'ping -n 20 192.168.10.1'],
        answer: '손실 거의 없음',
        explanation: context => `바꾼 뒤: ${lastPingSummary(context, '192.168.10.1', 10)}.`,
      },
    ],
    summary: '가장 좋은 채널은 고정된 답이 아니라 주변 환경에 따라 바뀝니다. 매번 조사하고, 1, 6, 11 중에서 고릅니다.',
    report: {
      symptom: '회의실 Wi-Fi 손실과 지연이 다시 늘어남',
      evidence: '주변 조사: 옆 회사 AP 가 우리와 같은 채널 11 로 옮겨 옴. 채널 1 이 가장 한가함',
      cause: '이웃 AP 가 같은 채널로 와서 간섭',
      fix: 'AP-회의실 채널을 11 → 1 로 옮기고 ping 으로 전후 비교',
    },
  },
};

const NTP_LAB = {
  id: 'lab20-ntp-syslog',
  number: 20,
  group: 'CCNA 회사 환경 문제 좁히기',
  title: '로그 순서가 이상해요 (NTP, Syslog)',
  goal: '중앙 Syslog 서버에 모인 로그의 시각이 장비마다 틀려 사건 순서가 뒤집혀 보이는 것을 찾고, NTP 로 시계를 맞춘 뒤 같은 장애를 재현해 올바른 순서를 확인합니다.',
  ccna: [
    { topic: 'NTP 클라이언트, 서버 모드 설정과 확인', v11: '4.2', v20: null },
    { topic: 'Syslog 기능: 심각도(facility, level)', v11: '4.5', v20: '5.6' },
    { topic: 'show 명령과 로그로 L2 문제 확인', v11: null, v20: '2.4' },
  ],
  support: 'NTP 부분은 v1.1 (4.2) 에만 있고 v2.0 시험 주제 목록에는 빠졌습니다. Syslog 는 두 버전 모두에 있습니다. 시계가 틀리면 로그를 믿을 수 없다는 점은 버전과 상관없이 실무 기본이라 함께 묶었습니다.',
  situation: '팀장: "오늘 아침 8시 반쯤 SW1 과 SW2 사이 링크가 잠깐 끊겼어요. 중앙 로그를 보니 SW1 이 먼저 혼자 내려간 것 같은데, SW1 이 불량인가요?"',
  terms: [
    { term: 'Syslog', english: 'Syslog', meaning: '장비가 남기는 로그를 한 서버로 모으는 방식입니다. 장비마다 콘솔로 들어가지 않아도 한곳에서 순서대로 볼 수 있습니다.' },
    { term: '심각도', english: 'Severity 0 ~ 7', meaning: '%LINK-3-UPDOWN 의 3 처럼 로그 중요도입니다. 0(emergency)이 가장 심각하고 7(debug)이 가장 가볍습니다.' },
    { term: 'NTP', english: 'Network Time Protocol', meaning: '장비 시계를 기준 시간 서버에 맞추는 기능입니다. ntp server <주소> 로 설정합니다.' },
    { term: '* 표시', english: 'Unsynchronized Clock', meaning: 'IOS 로그와 show clock 앞의 * 는 "이 시계는 맞춰지지 않아 믿을 수 없음"이라는 뜻입니다.' },
  ],
  topology: NTP_TOPOLOGY,
  setup(api) {
    api.plug('cable1', 0, 'srv1', 'eth0');
    api.plug('cable1', 1, 'sw1', 'Fa0/1');
    api.plug('cable2', 0, 'sw1', 'Fa0/7');
    api.plug('cable2', 1, 'sw2', 'Fa0/7');
    api.plug('cable3', 0, 'sw1', 'Fa0/8');
    api.plug('cable3', 1, 'sw2', 'Fa0/8');
    api.setIp('srv1', '192.168.10.100', '255.255.255.0');
    api.setGlobal('sw1', { loggingHost: '192.168.10.100' });
    api.setGlobal('sw2', { loggingHost: '192.168.10.100' });
    // 아침 실제 순서: SW2 에서 누군가 Fa0/7 을 끔 → 1초 뒤 SW1 Fa0/7 이 내려감 → 5분 뒤 다시 켬
    api.addLog('sw2', 1500, '%LINK-5-CHANGED: Interface FastEthernet0/7, changed state to administratively down');
    api.addLog('sw1', 1499, '%LINK-3-UPDOWN: Interface FastEthernet0/7, changed state to down');
    api.addLog('sw2', 1200, '%LINK-3-UPDOWN: Interface FastEthernet0/7, changed state to up');
    api.addLog('sw1', 1199, '%LINK-3-UPDOWN: Interface FastEthernet0/7, changed state to up');
  },
  steps: [
    {
      id: 'read-log',
      instruction: '<strong>현재 상태 보기.</strong> 중앙 로그 서버 SRV1 을 클릭해 모인 로그를 보세요.',
      check: context => inspectedSinceStep(context, ['srv1']),
      hints: ['3D 화면이나 장비 탭에서 SRV1 을 찾습니다.', 'SRV1 을 클릭하면 장비 카드에 중앙 Syslog 표가 나옵니다.'],
      answer: 'SW1 Fa0/7 down 이 먼저, 약 4분 30초 뒤 SW2 Fa0/7 administratively down',
      explanation: '표는 장비가 찍은 시각 순서입니다. 보기에는 SW1 이 먼저 내려가고, 한참 뒤 누군가 SW2 를 끈 것 같습니다.',
    },
    {
      id: 'predict',
      instruction: '<strong>예상.</strong>',
      quiz: { question: '로그만 보면 누가 먼저 문제를 일으킨 것 같나요?', options: ['SW1 이 먼저 혼자 내려감', 'SW2 에서 누가 먼저 포트를 끔', '알 수 없음'], answer: 'SW2 에서 누가 먼저 포트를 끔', acceptAny: true },
      hints: ['로그 시각만 보면 SW1 이 먼저입니다.', '그런데 그 시각을 믿어도 될까요?'],
      answer: 'SW2 에서 누가 먼저 포트를 끔',
      explanation: '예상을 적었습니다. 로그 앞의 * 표시를 보셨나요?',
    },
    {
      id: 'clocks',
      instruction: '<strong>증거 확인.</strong> SW1, SW2 <strong>양쪽</strong>에서 <code>show clock</code> 을 보고 SRV1 의 기준 시각과 비교하세요.',
      command: commandGuide('SW1, SW2 콘솔 (Cisco IOS)', 'ios', 'show clock', '"*09:..:..  KST Mon Dec 7 2026" 처럼 나옵니다. 앞의 * 는 시계가 맞춰지지 않았다는 뜻입니다. SRV1 장비 카드의 기준 시각과 비교합니다.'),
      check: context => ranCliOnAll(context, ['sw1', 'sw2'], 'show clock'),
      hints: ['두 스위치 콘솔에서 각각 입력합니다.', 'show clock 결과를 SRV1 카드의 "기준 시각"과 비교합니다.'],
      answer: 'SW1: 기준보다 약 4분 느림 (*) / SW2: 기준보다 약 35초 빠름 (*)',
      explanation: '두 시계 모두 * 가 붙어 있고, 서로 4분 35초나 차이 납니다.',
    },
    {
      id: 'diff',
      instruction: '비교 결과를 고르세요.',
      quiz: {
        question: '시계가 이렇게 틀리면 로그 순서는 어떻게 보일까요?',
        options: ['순서는 그대로 맞게 보인다', 'SW1 은 4분 느리게 찍히므로 SW1 사건이 실제보다 먼저 일어난 것처럼 보인다', 'SW2 로그가 사라진다'],
        answer: 'SW1 은 4분 느리게 찍히므로 SW1 사건이 실제보다 먼저 일어난 것처럼 보인다',
      },
      hints: ['같은 순간에 SW1 은 09:00, SW2 는 09:04 라고 적습니다.', '느린 시계로 찍힌 로그는 실제보다 이른 시각으로 남습니다.'],
      answer: 'SW1 은 4분 느리게 찍히므로 SW1 사건이 실제보다 먼저 일어난 것처럼 보인다',
      explanation: '시계가 틀린 장비끼리 로그를 섞으면 순서를 믿을 수 없습니다. 그래서 먼저 시계부터 맞춥니다.',
    },
    {
      id: 'ntp',
      live: true,
      instruction: '<strong>고치기.</strong> 두 스위치가 SRV1(192.168.10.100)을 NTP 서버로 쓰게 하세요.',
      command: commandGuide('SW1, SW2 콘솔 (Cisco IOS)', 'ios', 'configure terminal → ntp server 192.168.10.100 → end', '맞춰지면 "%NTP-5-PEERSYNC: NTP synced to peer 192.168.10.100" 로그가 나옵니다.'),
      check: context => context.ntpSynced('sw1') && context.ntpSynced('sw2'),
      hints: ['두 스위치 모두 설정해야 합니다.', '각 스위치: conf t → ntp server 192.168.10.100 → end'],
      answer: 'SW1, SW2: ntp server 192.168.10.100',
      explanation: '두 시계가 같은 기준에 맞춰졌습니다.',
    },
    {
      id: 'ntp-status',
      instruction: '<strong>확인.</strong> 스위치 하나에서 <code>show ntp status</code>',
      command: commandGuide('SW1 또는 SW2 콘솔 (Cisco IOS)', 'ios', 'show ntp status', '첫 줄 "Clock is synchronized, stratum ..., reference is 192.168.10.100" 을 봅니다. unsynchronized 면 아직 안 맞은 것입니다.'),
      check: context => ranCli(context, ['sw1', 'sw2'], 'show ntp status'),
      hints: ['스위치 콘솔입니다.', 'show ntp status'],
      answer: 'Clock is synchronized, reference is 192.168.10.100',
      explanation: 'show clock 을 다시 보면 * 도 사라졌습니다.',
    },
    {
      id: 'reproduce',
      instruction: '<strong>장애 재현.</strong> 아침 일을 똑같이 해 봅니다. SW2 에서 Fa0/7 을 끄세요.',
      command: commandGuide('SW2 콘솔 (Cisco IOS)', 'ios', 'configure terminal → interface fa0/7 → shutdown → end', '"%LINK-5-CHANGED: Interface FastEthernet0/7, changed state to administratively down" 이 나옵니다. Fa0/8 이 있으니 통신은 계속됩니다.'),
      check: context => context.portShutdown('sw2', 'Fa0/7'),
      hints: ['SW2 콘솔입니다.', 'conf t → int fa0/7 → shutdown → end'],
      answer: 'SW2: interface fa0/7 → shutdown',
      explanation: 'SW2 Fa0/7 을 끄자 반대편 SW1 Fa0/7 도 내려갔습니다.',
    },
    {
      id: 'read-again',
      instruction: '<strong>관찰.</strong> SRV1 을 다시 클릭해 중앙 로그의 맨 아래(새 로그)를 보세요.',
      check: context => inspectedSinceStep(context, ['srv1']),
      hints: ['SRV1 을 클릭합니다.', '중앙 Syslog 표의 마지막 줄들을 봅니다.'],
      answer: 'SW2 administratively down → 1초 뒤 SW1 down (* 없음)',
      explanation: '이번에는 시각 앞에 * 가 없고, SW2 가 먼저입니다.',
    },
    {
      id: 'order',
      instruction: '<strong>설명.</strong>',
      quiz: {
        question: '그렇다면 아침 장애의 진짜 순서는?',
        options: ['SW1 이 먼저 혼자 내려감', 'SW2 에서 누군가 Fa0/7 을 끄고, 그 때문에 SW1 Fa0/7 이 내려감', '둘이 동시에 고장남'],
        answer: 'SW2 에서 누군가 Fa0/7 을 끄고, 그 때문에 SW1 Fa0/7 이 내려감',
      },
      hints: ['오늘 재현한 순서와 아침 로그 메시지를 비교합니다.', 'administratively down 은 사람이 shutdown 했다는 뜻입니다. SW1 쪽 down 은 그 결과입니다.'],
      answer: 'SW2 에서 누군가 Fa0/7 을 끄고, 그 때문에 SW1 Fa0/7 이 내려감',
      explanation: 'SW1 은 불량이 아니었습니다. 시계가 틀려 순서가 뒤집혀 보였을 뿐입니다.',
    },
    {
      id: 'restore',
      live: true,
      instruction: '<strong>원래대로.</strong> SW2 Fa0/7 을 다시 켜세요.',
      check: context => !context.portShutdown('sw2', 'Fa0/7'),
      hints: ['SW2 콘솔입니다.', 'conf t → int fa0/7 → no shutdown → end'],
      answer: 'SW2: interface fa0/7 → no shutdown',
      explanation: '링크가 돌아왔고, 그 로그도 올바른 시각으로 중앙 서버에 남았습니다.',
    },
  ],
  summary: '중앙 로그로 사건 순서를 따지기 전에 <strong>모든 장비의 시계</strong>부터 확인합니다. show clock 앞의 * 는 믿을 수 없는 시계라는 뜻이고, ntp server 로 같은 기준에 맞춘 뒤 show ntp status 로 synchronized 를 확인합니다.',
  report: {
    symptom: '중앙 로그상 SW1 Fa0/7 이 먼저 내려가고 4분 30초 뒤 SW2 가 꺼진 것처럼 보임',
    evidence: 'show clock: SW1 약 4분 느림(*), SW2 약 35초 빠름(*). NTP 동기화 뒤 재현하니 SW2 administratively down → 1초 뒤 SW1 down',
    cause: '두 스위치 시계가 맞춰지지 않아 로그 시각이 틀렸고, 그래서 순서가 뒤집혀 보였음. 실제로는 누군가 SW2 Fa0/7 을 shutdown 함',
    fix: '두 스위치에 ntp server 192.168.10.100 → show ntp status synchronized. 이후 로그는 올바른 순서로 남음',
  },
  review: {
    situation: '다음 날: "SW2 로그만 여전히 시각 앞에 * 가 붙어요. NTP 설정은 했다는데요."',
    setup(api) {
      api.setGlobal('sw1', { ntpServer: '192.168.10.100' });
      api.setGlobal('sw2', { ntpServer: '192.168.10.200' });
    },
    steps: [
      {
        id: 'r-status',
        instruction: 'SW2 의 NTP 상태를 확인하세요.',
        check: context => ranCli(context, ['sw2'], 'show ntp status'),
        hints: ['SW2 콘솔입니다.', 'show ntp status'],
        answer: 'Clock is unsynchronized',
        explanation: 'SW2 는 맞춰지지 않았습니다.',
      },
      {
        id: 'r-config',
        instruction: 'SW2 가 어느 서버에 맞추려 하는지 확인하세요.',
        check: context => ranCli(context, ['sw2'], 'show ntp associations') || ranCli(context, ['sw2'], 'show running-config'),
        hints: ['설정된 NTP 서버 주소를 봅니다.', 'show ntp associations 또는 show running-config 의 ntp server 줄'],
        answer: 'ntp server 192.168.10.200',
        explanation: 'SW2 는 192.168.10.200 을 보고 있습니다.',
      },
      {
        id: 'r-cause',
        instruction: '원인을 고르세요.',
        quiz: {
          question: 'SW2 만 동기화되지 않는 이유는?',
          options: ['NTP 서버가 꺼져서', 'SW2 에 NTP 서버 주소가 192.168.10.200 으로 잘못 들어가서', 'SW1 과 SW2 사이 링크가 끊겨서'],
          answer: 'SW2 에 NTP 서버 주소가 192.168.10.200 으로 잘못 들어가서',
        },
        hints: ['SW1 은 맞춰졌으니 서버는 살아 있습니다.', 'NTP 서버 SRV1 의 주소는 192.168.10.100 입니다.'],
        answer: 'SW2 에 NTP 서버 주소가 192.168.10.200 으로 잘못 들어가서',
        explanation: '그 주소에는 NTP 서버가 없습니다.',
      },
      {
        id: 'r-fix',
        live: true,
        instruction: '고치세요.',
        check: context => context.ntpSynced('sw2'),
        hints: ['틀린 서버를 지우고 맞는 서버를 넣습니다.', 'SW2: conf t → no ntp server 192.168.10.200 → ntp server 192.168.10.100 → end'],
        answer: 'SW2: no ntp server 192.168.10.200, ntp server 192.168.10.100',
        explanation: 'SW2 도 동기화됐습니다.',
      },
      {
        id: 'r-verify',
        instruction: '다시 확인: SW2 에서 show clock 으로 * 가 사라졌는지 보세요.',
        check: context => ranCli(context, ['sw2'], 'show clock'),
        hints: ['SW2 콘솔입니다.', 'show clock'],
        answer: '* 없는 시각',
        explanation: '두 스위치의 로그가 같은 시간 기준으로 기록됩니다.',
      },
    ],
    summary: 'NTP 를 설정했는데도 * 가 남으면 show ntp status, show ntp associations 로 서버 주소와 도달 여부를 확인합니다.',
    report: {
      symptom: 'SW2 로그만 시각 앞에 * (시계 미동기화)',
      evidence: 'SW2 show ntp status: unsynchronized, running-config: ntp server 192.168.10.200',
      cause: 'NTP 서버 주소를 잘못 입력함 (.200, 실제 서버는 .100)',
      fix: 'no ntp server 192.168.10.200 → ntp server 192.168.10.100 → synchronized, show clock 의 * 사라짐',
    },
  },
};

LAB_DEFINITIONS.push(CDP_LAB, DUPLEX_LAB, POE_LAB, ARP_LAB, STP_LAB, LACP_LAB, LPM_LAB, WIRELESS_LAB, NTP_LAB);

// 복습 모드 실습: 같은 토폴로지와 기본 설정 위에 새 장애를 얹음. 완료 기록은 "<id>#review" 로 따로 남김
function reviewLabOf(lab) {
  return {
    ...lab,
    id: `${lab.id}#review`,
    baseId: lab.id,
    isReview: true,
    situation: lab.review.situation,
    start: lab.review.start ?? lab.start,
    steps: lab.review.steps,
    summary: lab.review.summary,
    report: lab.review.report,
    reportLabels: lab.review.reportLabels,
    setup(api) {
      lab.setup(api);
      lab.review.setup(api);
    },
  };
}
